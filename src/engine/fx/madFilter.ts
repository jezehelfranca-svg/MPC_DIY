export type FilterCharacter = 'clean' | 'warm' | 'scream' | 'vowel';
export type ModMode = 'flow' | 'step';

export interface MadFilterParams {
  cutoff: number;            // 80 - 16000 Hz
  reso: number;              // 0.5 - 18 Q
  type: BiquadFilterType;    // 'lowpass' | 'bandpass' | 'highpass'
  drive: number;             // 0 - 1
  mix: number;               // 0 - 1
  character: FilterCharacter;
  modMode: ModMode;
  rateHz: number;            // 0.2 - 12 Hz
  steps: number[];           // 16 values (0..1)
}

export const DEFAULT_MAD_FILTER_PARAMS: MadFilterParams = {
  cutoff: 2200,
  reso: 2.2,
  type: 'lowpass',
  drive: 0.2,
  mix: 0,
  character: 'warm',
  modMode: 'flow',
  rateHz: 0.8,
  steps: [0.2, 0.75, 0.4, 0.9, 0.3, 0.65, 0.5, 1.0, 0.25, 0.8, 0.45, 0.7, 0.35, 0.95, 0.55, 0.3],
};

export function getCharacterDriveBoost(character: FilterCharacter): number {
  if (character === 'clean') return 0.1;
  if (character === 'warm') return 0.45;
  if (character === 'scream') return 1.0;
  return 0.35;
}

export function makeMadDriveCurve(amount: number, n = 1024): Float32Array<ArrayBuffer> {
  const buf = new ArrayBuffer(n * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(buf);
  const k = 1 + Math.max(0, Math.min(1, amount)) * 45;
  const norm = Math.tanh(k) || 1;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = Math.tanh(x * k) / norm;
  }
  return curve;
}

export function computeMadModFrequency(cutoffHz: number, modNorm: number): number {
  const m = Math.max(0, Math.min(1, modNorm));
  return Math.min(18000, Math.max(80, cutoffHz * (0.25 + m * 1.75)));
}

export class MadFilterNode {
  public input: GainNode;
  public output: GainNode;

  private dryGain: GainNode;
  private wetGain: GainNode;
  private shaper: WaveShaperNode;
  private filter: BiquadFilterNode;
  private vowelPeak: BiquadFilterNode;

  private ctx: AudioContext;
  private params: MadFilterParams;
  private timer: number | null = null;
  private phase = 0;
  private stepIndex = 0;

  constructor(ctx: AudioContext, initial: MadFilterParams = DEFAULT_MAD_FILTER_PARAMS) {
    this.ctx = ctx;
    this.params = initial;

    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dryGain = ctx.createGain();
    this.wetGain = ctx.createGain();

    this.shaper = ctx.createWaveShaper();
    this.shaper.oversample = '2x';

    this.filter = ctx.createBiquadFilter();
    this.vowelPeak = ctx.createBiquadFilter();
    this.vowelPeak.type = 'peaking';
    this.vowelPeak.frequency.value = 1100;
    this.vowelPeak.Q.value = 3.5;

    // Parallel Dry / Wet routing
    this.input.connect(this.dryGain);
    this.dryGain.connect(this.output);

    this.input.connect(this.shaper);
    this.shaper.connect(this.filter);
    this.filter.connect(this.vowelPeak);
    this.vowelPeak.connect(this.wetGain);
    this.wetGain.connect(this.output);

    this.update(initial);
    this.startModulator();
  }

  public update(next: MadFilterParams): void {
    this.params = next;
    const now = this.ctx.currentTime;

    this.filter.type = next.type;
    this.filter.Q.setTargetAtTime(Math.max(0.5, Math.min(18, next.reso)), now, 0.02);

    const mix = Math.max(0, Math.min(1, next.mix));
    this.dryGain.gain.setTargetAtTime(1 - mix, now, 0.02);
    this.wetGain.gain.setTargetAtTime(mix, now, 0.02);

    const driveBoost = getCharacterDriveBoost(next.character);
    this.shaper.curve = makeMadDriveCurve(next.drive * driveBoost);
    this.vowelPeak.gain.setTargetAtTime(next.character === 'vowel' ? 12 : 0, now, 0.03);
  }

  private startModulator(): void {
    this.timer = window.setInterval(() => {
      const p = this.params;
      if (p.mix <= 0.001) return;
      const now = this.ctx.currentTime;
      let mod = 0.5;

      if (p.modMode === 'flow') {
        this.phase += p.rateHz * 0.03 * Math.PI * 2;
        mod = 0.5 + 0.5 * Math.sin(this.phase);
      } else if (p.steps.length > 0) {
        this.stepIndex = (this.stepIndex + 1) % p.steps.length;
        mod = p.steps[this.stepIndex];
      }

      const targetHz = computeMadModFrequency(p.cutoff, mod);
      this.filter.frequency.setTargetAtTime(targetHz, now, 0.025);
      if (p.character === 'vowel') {
        this.vowelPeak.frequency.setTargetAtTime(450 + mod * 1800, now, 0.03);
      }
    }, 60);
  }

  public dispose(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    try {
      this.input.disconnect();
      this.dryGain.disconnect();
      this.shaper.disconnect();
      this.filter.disconnect();
      this.vowelPeak.disconnect();
      this.wetGain.disconnect();
      this.output.disconnect();
    } catch {
      /* ignore disconnect errors */
    }
  }
}
