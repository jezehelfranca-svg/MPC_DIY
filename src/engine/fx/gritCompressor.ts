export interface GritCompressorParams {
  thresholdDb: number;
  ratio: number;
  makeupGain: number;
  drive: number;
}

export function computeGritParams(depth: number, gritMode: boolean): GritCompressorParams {
  const d = Math.max(0, Math.min(1, depth));
  return {
    thresholdDb: -6 - d * 32,   // -6dB down to -38dB
    ratio: 1.5 + d * 10.5,      // 1.5:1 up to 12:1
    makeupGain: 1 + d * 1.15,   // auto makeup gain
    drive: gritMode ? 1 + d * 14 : 1,
  };
}

export function makeGritDriveCurve(
  depth: number,
  gritMode: boolean,
  n = 512,
): Float32Array<ArrayBuffer> {
  const buf = new ArrayBuffer(n * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(buf);
  const { drive } = computeGritParams(depth, gritMode);
  const norm = Math.tanh(drive) || 1;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = gritMode ? Math.tanh(x * drive) / norm : x;
  }
  return curve;
}

export class GritCompressor {
  public input: GainNode;
  public output: GainNode;

  private lowFilter: BiquadFilterNode;
  private midLow: BiquadFilterNode;
  private midHigh: BiquadFilterNode;
  private highFilter: BiquadFilterNode;
  private lowComp: DynamicsCompressorNode;
  private midComp: DynamicsCompressorNode;
  private highComp: DynamicsCompressorNode;
  private makeup: GainNode;
  private gritShaper: WaveShaperNode;
  private ctx: AudioContext;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.makeup = ctx.createGain();
    this.gritShaper = ctx.createWaveShaper();

    // 3-band crossover filters (220 Hz / 2800 Hz)
    this.lowFilter = ctx.createBiquadFilter();
    this.lowFilter.type = 'lowpass';
    this.lowFilter.frequency.value = 220;

    this.midLow = ctx.createBiquadFilter();
    this.midLow.type = 'highpass';
    this.midLow.frequency.value = 220;
    this.midHigh = ctx.createBiquadFilter();
    this.midHigh.type = 'lowpass';
    this.midHigh.frequency.value = 2800;

    this.highFilter = ctx.createBiquadFilter();
    this.highFilter.type = 'highpass';
    this.highFilter.frequency.value = 2800;

    this.lowComp = ctx.createDynamicsCompressor();
    this.midComp = ctx.createDynamicsCompressor();
    this.highComp = ctx.createDynamicsCompressor();

    this.input.connect(this.lowFilter).connect(this.lowComp).connect(this.makeup);
    this.input.connect(this.midLow).connect(this.midHigh).connect(this.midComp).connect(this.makeup);
    this.input.connect(this.highFilter).connect(this.highComp).connect(this.makeup);

    this.makeup.connect(this.gritShaper).connect(this.output);
    this.setDepth(0.35, false);
  }

  /** One-knob Depth (0..1) + optional Grit saturation toggle */
  public setDepth(depth: number, gritMode: boolean): void {
    const now = this.ctx.currentTime;
    const { thresholdDb, ratio, makeupGain } = computeGritParams(depth, gritMode);

    for (const c of [this.lowComp, this.midComp, this.highComp]) {
      c.threshold.setTargetAtTime(thresholdDb, now, 0.02);
      c.ratio.setTargetAtTime(ratio, now, 0.02);
      c.attack.value = 0.008;
      c.release.value = 0.14;
    }

    // Auto makeup gain
    this.makeup.gain.setTargetAtTime(makeupGain, now, 0.02);

    // Optional Grit waveshaper
    this.gritShaper.curve = makeGritDriveCurve(depth, gritMode);
  }

  /** Returns live dB gain reduction for the 3 VU meters */
  public getMeters(): { low: number; mid: number; high: number } {
    return {
      low: this.lowComp.reduction,
      mid: this.midComp.reduction,
      high: this.highComp.reduction,
    };
  }

  public dispose(): void {
    try {
      this.input.disconnect();
      this.lowFilter.disconnect();
      this.midLow.disconnect();
      this.midHigh.disconnect();
      this.highFilter.disconnect();
      this.lowComp.disconnect();
      this.midComp.disconnect();
      this.highComp.disconnect();
      this.makeup.disconnect();
      this.gritShaper.disconnect();
      this.output.disconnect();
    } catch {
      /* ignore disconnect errors */
    }
  }
}
