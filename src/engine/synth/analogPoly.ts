export type AnalogWave = 'sawtooth' | 'square' | 'triangle';

export interface AnalogPolyPatch {
  name: string;
  // Oscillators
  osc1Wave: AnalogWave;
  osc2Wave: AnalogWave;
  osc2Semi: number;     // -12 to +12 semitones
  osc2Detune: number;   // 0 to 40 cents
  oscMix: number;       // 0 = Osc1, 1 = Osc2
  subLevel: number;     // 0 to 1
  slop: number;         // 0 to 1 (analog per-voice drift)

  // Filter & Filter Env
  cutoff: number;       // 120 - 12000 Hz
  reso: number;         // 0.5 - 15 Q
  filterEnvAmt: number; // 0 - 8000 Hz
  fAttack: number;      // seconds
  fDecay: number;       // seconds
  fSustain: number;     // 0 - 1
  fRelease: number;     // seconds

  // Amp Env
  aAttack: number;      // seconds
  aDecay: number;       // seconds
  aSustain: number;     // 0 - 1
  aRelease: number;     // seconds

  // Stereo Chorus & Width
  chorusMix: number;    // 0 - 1
  chorusRate: number;   // 0.2 - 3.5 Hz
  voiceSpread: number;  // 0 - 1 (Oberheim-style per-voice stereo panning)
}

export const ANALOG_PRESETS: AnalogPolyPatch[] = [
  {
    name: 'OB-8 Brass',
    osc1Wave: 'sawtooth',
    osc2Wave: 'sawtooth',
    osc2Semi: 0,
    osc2Detune: 14,
    oscMix: 0.5,
    subLevel: 0.2,
    slop: 0.35,
    cutoff: 850,
    reso: 2.2,
    filterEnvAmt: 4200,
    fAttack: 0.06,
    fDecay: 0.45,
    fSustain: 0.35,
    fRelease: 0.5,
    aAttack: 0.025,
    aDecay: 0.3,
    aSustain: 0.85,
    aRelease: 0.45,
    chorusMix: 0.38,
    chorusRate: 0.65,
    voiceSpread: 0.65,
  },
  {
    name: 'Prophet Lush Pad',
    osc1Wave: 'sawtooth',
    osc2Wave: 'triangle',
    osc2Semi: 12,
    osc2Detune: 18,
    oscMix: 0.45,
    subLevel: 0.35,
    slop: 0.45,
    cutoff: 520,
    reso: 1.8,
    filterEnvAmt: 2600,
    fAttack: 0.85,
    fDecay: 1.4,
    fSustain: 0.55,
    fRelease: 1.8,
    aAttack: 0.65,
    aDecay: 0.8,
    aSustain: 0.8,
    aRelease: 1.9,
    chorusMix: 0.65,
    chorusRate: 0.45,
    voiceSpread: 0.85,
  },
  {
    name: 'Warm Poly Keys',
    osc1Wave: 'square',
    osc2Wave: 'triangle',
    osc2Semi: 0,
    osc2Detune: 9,
    oscMix: 0.55,
    subLevel: 0.15,
    slop: 0.25,
    cutoff: 1100,
    reso: 1.4,
    filterEnvAmt: 3100,
    fAttack: 0.008,
    fDecay: 0.38,
    fSustain: 0.2,
    fRelease: 0.4,
    aAttack: 0.005,
    aDecay: 0.45,
    aSustain: 0.45,
    aRelease: 0.55,
    chorusMix: 0.3,
    chorusRate: 0.8,
    voiceSpread: 0.5,
  },
  {
    name: 'Sub Detune Pluck',
    osc1Wave: 'sawtooth',
    osc2Wave: 'square',
    osc2Semi: -12,
    osc2Detune: 12,
    oscMix: 0.4,
    subLevel: 0.45,
    slop: 0.2,
    cutoff: 320,
    reso: 4.5,
    filterEnvAmt: 5600,
    fAttack: 0.004,
    fDecay: 0.22,
    fSustain: 0.05,
    fRelease: 0.25,
    aAttack: 0.004,
    aDecay: 0.26,
    aSustain: 0.15,
    aRelease: 0.28,
    chorusMix: 0.25,
    chorusRate: 1.1,
    voiceSpread: 0.4,
  },
];

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Deterministic Oberheim-style per-voice stereo pan in [-voiceSpread, +voiceSpread]. */
export function computeVoicePan(voiceSlot: number, voiceSpread: number): number {
  const spread = clamp(voiceSpread, 0, 1);
  if (spread === 0) return 0;
  const pattern = [-0.9, 0.9, -0.55, 0.55, -0.25, 0.25, -0.75, 0.75];
  const base = pattern[Math.abs(voiceSlot) % pattern.length];
  return clamp(base * spread, -1, 1);
}

interface PolyVoice {
  midi: number;
  slot: number;
  osc1: OscillatorNode;
  osc2: OscillatorNode;
  subOsc: OscillatorNode;
  g1: GainNode;
  g2: GainNode;
  gSub: GainNode;
  filter: BiquadFilterNode;
  env: GainNode;
  pan: StereoPannerNode;
  cleanupTimer: number | null;
}

export class AnalogPolySynth {
  private ctx: AudioContext;
  private out: GainNode;
  private dryGain: GainNode;
  private wetGain: GainNode;
  private delayL: DelayNode;
  private delayR: DelayNode;
  private lfo: OscillatorNode;
  private lfoDepthL: GainNode;
  private lfoDepthR: GainNode;
  private patch: AnalogPolyPatch;
  private maxVoices = 8;
  private voices = new Map<number, PolyVoice>();
  private voiceCounter = 0;

  constructor(ctx: AudioContext, initial: AnalogPolyPatch = ANALOG_PRESETS[0], destination?: AudioNode) {
    this.ctx = ctx;
    this.patch = { ...initial };

    this.out = ctx.createGain();
    this.out.gain.value = 0.72;
    this.dryGain = ctx.createGain();
    this.wetGain = ctx.createGain();

    // Dual-tap stereo chorus
    this.delayL = ctx.createDelay(0.05);
    this.delayR = ctx.createDelay(0.05);
    this.delayL.delayTime.value = 0.016;
    this.delayR.delayTime.value = 0.022;

    const panL = ctx.createStereoPanner();
    panL.pan.value = -0.8;
    const panR = ctx.createStereoPanner();
    panR.pan.value = 0.8;

    this.lfo = ctx.createOscillator();
    this.lfo.type = 'sine';
    this.lfo.frequency.value = initial.chorusRate;
    this.lfoDepthL = ctx.createGain();
    this.lfoDepthR = ctx.createGain();
    this.lfoDepthL.gain.value = 0.004;
    this.lfoDepthR.gain.value = -0.004;
    this.lfo.connect(this.lfoDepthL).connect(this.delayL.delayTime);
    this.lfo.connect(this.lfoDepthR).connect(this.delayR.delayTime);
    this.lfo.start();

    this.dryGain.connect(this.out);
    this.delayL.connect(panL).connect(this.wetGain);
    this.delayR.connect(panR).connect(this.wetGain);
    this.wetGain.connect(this.out);
    this.out.connect(destination ?? ctx.destination);

    this.applyChorus(initial);
  }

  public setPatch(next: AnalogPolyPatch): void {
    this.patch = { ...next };
    this.applyChorus(next);
    const now = this.ctx.currentTime;
    for (const v of this.voices.values()) {
      v.osc1.type = next.osc1Wave;
      v.osc2.type = next.osc2Wave;
      v.osc2.detune.setTargetAtTime(next.osc2Detune, now, 0.02);
      v.g1.gain.setTargetAtTime(1 - next.oscMix, now, 0.02);
      v.g2.gain.setTargetAtTime(next.oscMix, now, 0.02);
      v.gSub.gain.setTargetAtTime(next.subLevel * 0.5, now, 0.02);
      v.filter.Q.setTargetAtTime(clamp(next.reso, 0.5, 15), now, 0.02);
      v.pan.pan.setTargetAtTime(computeVoicePan(v.slot, next.voiceSpread), now, 0.025);
    }
  }

  private applyChorus(p: AnalogPolyPatch): void {
    const now = this.ctx.currentTime;
    const mix = clamp(p.chorusMix, 0, 1);
    this.dryGain.gain.setTargetAtTime(1 - mix * 0.45, now, 0.03);
    this.wetGain.gain.setTargetAtTime(mix * 0.65, now, 0.03);
    this.lfo.frequency.setTargetAtTime(clamp(p.chorusRate, 0.2, 3.5), now, 0.03);
  }

  public noteOn(midi: number, velocity = 0.85): void {
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const note = Math.round(midi);
    this.noteOff(note, true);

    if (this.voices.size >= this.maxVoices) {
      const oldestKey = this.voices.keys().next().value;
      if (oldestKey !== undefined) this.noteOff(oldestKey, true);
    }

    const p = this.patch;
    const now = this.ctx.currentTime;
    const slot = this.voiceCounter++;
    const slopCents = (Math.random() * 2 - 1) * clamp(p.slop, 0, 1) * 14;
    const filterSlop = 1 + (Math.random() * 2 - 1) * clamp(p.slop, 0, 1) * 0.12;
    const f1 = midiToHz(note);
    const f2 = midiToHz(note + p.osc2Semi);

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const subOsc = this.ctx.createOscillator();
    osc1.type = p.osc1Wave;
    osc2.type = p.osc2Wave;
    subOsc.type = 'triangle';

    osc1.frequency.setValueAtTime(f1, now);
    osc2.frequency.setValueAtTime(f2, now);
    subOsc.frequency.setValueAtTime(f1 * 0.5, now);

    osc1.detune.setValueAtTime(slopCents, now);
    osc2.detune.setValueAtTime(p.osc2Detune + slopCents * 0.8, now);
    subOsc.detune.setValueAtTime(slopCents * 0.4, now);

    const g1 = this.ctx.createGain();
    const g2 = this.ctx.createGain();
    const gSub = this.ctx.createGain();
    const mix = clamp(p.oscMix, 0, 1);
    g1.gain.value = 1 - mix;
    g2.gain.value = mix;
    gSub.gain.value = clamp(p.subLevel, 0, 1) * 0.5;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = clamp(p.reso, 0.5, 15);
    const baseCut = clamp(p.cutoff * filterSlop, 80, 14000);
    const peakCut = clamp(baseCut + p.filterEnvAmt * velocity, 120, 16000);
    const susCut = clamp(baseCut + p.filterEnvAmt * velocity * clamp(p.fSustain, 0, 1), 80, 16000);
    filter.frequency.setValueAtTime(baseCut, now);
    filter.frequency.linearRampToValueAtTime(peakCut, now + Math.max(0.003, p.fAttack));
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(80, susCut),
      now + Math.max(0.003, p.fAttack) + Math.max(0.01, p.fDecay),
    );

    const env = this.ctx.createGain();
    const peakAmp = clamp(0.24 * velocity, 0.04, 0.3);
    const susAmp = Math.max(0.0001, peakAmp * clamp(p.aSustain, 0, 1));
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peakAmp, now + Math.max(0.003, p.aAttack));
    env.gain.exponentialRampToValueAtTime(
      susAmp,
      now + Math.max(0.003, p.aAttack) + Math.max(0.01, p.aDecay),
    );

    const pan = this.ctx.createStereoPanner();
    pan.pan.value = computeVoicePan(slot, p.voiceSpread);

    osc1.connect(g1).connect(filter);
    osc2.connect(g2).connect(filter);
    subOsc.connect(gSub).connect(filter);
    filter.connect(env).connect(pan);
    pan.connect(this.dryGain);
    pan.connect(this.delayL);
    pan.connect(this.delayR);

    osc1.start(now);
    osc2.start(now);
    subOsc.start(now);

    this.voices.set(note, {
      midi: note,
      slot,
      osc1,
      osc2,
      subOsc,
      g1,
      g2,
      gSub,
      filter,
      env,
      pan,
      cleanupTimer: null,
    });
  }

  public noteOff(midi: number, immediate = false): void {
    const note = Math.round(midi);
    const v = this.voices.get(note);
    if (!v) return;
    this.voices.delete(note);

    const now = this.ctx.currentTime;
    const rel = immediate ? 0.03 : Math.max(0.02, this.patch.aRelease);
    const fRel = immediate ? 0.03 : Math.max(0.02, this.patch.fRelease);
    try {
      v.env.gain.cancelScheduledValues(now);
      v.env.gain.setValueAtTime(Math.max(0.0001, v.env.gain.value), now);
      v.env.gain.exponentialRampToValueAtTime(0.0001, now + rel);

      v.filter.frequency.cancelScheduledValues(now);
      v.filter.frequency.setValueAtTime(Math.max(80, v.filter.frequency.value), now);
      v.filter.frequency.exponentialRampToValueAtTime(Math.max(80, this.patch.cutoff), now + fRel);

      const stopAt = now + rel + 0.04;
      v.osc1.stop(stopAt);
      v.osc2.stop(stopAt);
      v.subOsc.stop(stopAt);
    } catch {
      /* already stopped */
    }
    v.cleanupTimer = window.setTimeout(() => {
      try {
        v.osc1.disconnect();
        v.osc2.disconnect();
        v.subOsc.disconnect();
        v.g1.disconnect();
        v.g2.disconnect();
        v.gSub.disconnect();
        v.filter.disconnect();
        v.env.disconnect();
        v.pan.disconnect();
      } catch {
        /* already cleaned up */
      }
    }, Math.ceil((rel + 0.12) * 1000));
  }

  public stopAll(): void {
    for (const midi of [...this.voices.keys()]) {
      this.noteOff(midi, true);
    }
  }

  public dispose(): void {
    this.stopAll();
    try {
      this.lfo.stop();
      this.lfo.disconnect();
      this.lfoDepthL.disconnect();
      this.lfoDepthR.disconnect();
      this.delayL.disconnect();
      this.delayR.disconnect();
      this.dryGain.disconnect();
      this.wetGain.disconnect();
      this.out.disconnect();
    } catch {
      /* ignore disconnect errors */
    }
  }
}
