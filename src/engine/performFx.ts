/**
 * Performance FX strip: eight one-knob effects on the master output, played live.
 *
 *   input -> LPF -> HPF -> lo-fi (dry/wet waveshaper) -> stutter gate -> cutter gate -> output
 *                                                          gates -> reverb send -> output
 *                                                          gates -> dub delay send -> output
 *
 * Every knob is 0..1 and 0 means the effect is fully out of the way, so the chain is
 * transparent until a knob moves. Stutter and cutter are tempo-locked gates written as
 * gain automation on the audio clock (scheduleGates), never toggled from a JS timer, so they
 * stay sample-accurate. The same class runs inside an OfflineAudioContext for WAV renders.
 */

export type PerformFxId = 'lpf' | 'hpf' | 'stutter' | 'cutter' | 'reverb' | 'delay' | 'tapestop' | 'lofi';

export const PERFORM_FX: { id: PerformFxId; name: string; color: string }[] = [
  { id: 'lpf', name: 'LPF Sweep', color: '#ff4d5a' },
  { id: 'hpf', name: 'HPF Sweep', color: '#f97316' },
  { id: 'stutter', name: 'Stutter', color: '#f59e0b' },
  { id: 'cutter', name: 'Cutter', color: '#eab308' },
  { id: 'reverb', name: 'Reverb', color: '#14b8a6' },
  { id: 'delay', name: 'Dub Delay', color: '#06b6d4' },
  { id: 'tapestop', name: 'Tape Stop', color: '#a855f7' },
  { id: 'lofi', name: 'Lo-Fi', color: '#ec4899' },
];

export type PerformFxValues = Record<PerformFxId, number>;

export const EMPTY_PERFORM_FX: PerformFxValues = {
  lpf: 0,
  hpf: 0,
  stutter: 0,
  cutter: 0,
  reverb: 0,
  delay: 0,
  tapestop: 0,
  lofi: 0,
};

const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

/** Low-pass cutoff in Hz: 0 = fully open (20 kHz), 1 = 180 Hz, exponential in between. */
export function lpfCutoffHz(amount: number): number {
  return 20000 * Math.pow(180 / 20000, clamp01(amount));
}

/** High-pass cutoff in Hz: 0 = 20 Hz (open), 1 = 3.5 kHz. */
export function hpfCutoffHz(amount: number): number {
  return 20 * Math.pow(3500 / 20, clamp01(amount));
}

/** Dotted-eighth delay time in seconds for a tempo. */
export function dottedEighthSec(bpm: number): number {
  return (60 / Math.max(40, Math.min(240, bpm))) * 0.75;
}

/** Playback-rate multiplier for tape stop: 1 = normal speed, down to 0.06 at full. */
export function tapeStopRate(amount: number): number {
  return Math.max(0.06, 1 - clamp01(amount) * 0.94);
}

/** Stutter gate length in beats: 1/8 note, 1/16 note or 1/32 note as the knob rises. 0 = off. */
export function stutterPeriodBeats(amount: number): number {
  const a = clamp01(amount);
  if (a <= 0.05) return 0;
  return a < 0.4 ? 0.5 : a < 0.75 ? 0.25 : 0.125;
}

/** Cutter gate length in beats: 1/16 triplet, 1/32, 1/32 triplet, 1/64 as the knob rises. 0 = off. */
export function cutterPeriodBeats(amount: number): number {
  const a = clamp01(amount);
  if (a <= 0.05) return 0;
  return a < 0.3 ? 1 / 6 : a < 0.55 ? 1 / 8 : a < 0.8 ? 1 / 12 : 1 / 16;
}

/**
 * Gate edges between `from` and `to` (audio seconds) for a square gate of `periodBeats`,
 * phase-locked to `anchorTime` (the transport's beat 1). Each edge is {time, open}.
 */
export function gateEdges(
  from: number,
  to: number,
  anchorTime: number,
  bpm: number,
  periodBeats: number,
  duty: number
): { time: number; open: boolean }[] {
  if (periodBeats <= 0 || to <= from) return [];
  const period = (60 / Math.max(40, Math.min(240, bpm))) * periodBeats;
  const out: { time: number; open: boolean }[] = [];
  let k = Math.floor((from - anchorTime) / period);
  for (let guard = 0; guard < 20000; guard++, k++) {
    const start = anchorTime + k * period;
    if (start >= to) break;
    const closeAt = start + period * duty;
    if (start >= from) out.push({ time: start, open: true });
    if (closeAt >= from && closeAt < to) out.push({ time: closeAt, open: false });
  }
  return out;
}

function makeLofiCurve(amount: number): Float32Array<ArrayBuffer> {
  const n = 4096;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const steps = 24; // gentle bit-reduction feel on top of the saturation
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    const sat = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
    curve[i] = Math.round(sat * steps) / steps;
  }
  return curve;
}

function makeImpulse(ctx: BaseAudioContext, duration: number, decay: number): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * duration);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  let seed = 1234567;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      data[i] = (rand() * 2 - 1) * Math.pow(1 - i / length, decay);
    }
  }
  return impulse;
}

const STUTTER_LOW = 0.06;
const CUTTER_LOW = 0.02;
const GATE_RAMP = 0.003;

export class PerformFxChain {
  readonly input: GainNode;
  readonly output: GainNode;
  private readonly ctx: BaseAudioContext;
  private readonly lpf: BiquadFilterNode;
  private readonly hpf: BiquadFilterNode;
  private readonly lofiDry: GainNode;
  private readonly lofiWet: GainNode;
  private readonly stutterGain: GainNode;
  private readonly cutterGain: GainNode;
  private readonly reverbSend: GainNode;
  private readonly delaySend: GainNode;
  private readonly delayNode: DelayNode;
  private readonly delayFeedback: GainNode;
  private values: PerformFxValues = { ...EMPTY_PERFORM_FX };
  private bpm = 90;
  private anchorTime = 0;
  private stutterScheduledTo = 0;
  private cutterScheduledTo = 0;

  constructor(ctx: BaseAudioContext) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();

    this.lpf = ctx.createBiquadFilter();
    this.lpf.type = 'lowpass';
    this.lpf.frequency.value = 20000;
    this.lpf.Q.value = 0.7;

    this.hpf = ctx.createBiquadFilter();
    this.hpf.type = 'highpass';
    this.hpf.frequency.value = 20;
    this.hpf.Q.value = 0.7;

    this.lofiDry = ctx.createGain();
    this.lofiWet = ctx.createGain();
    this.lofiWet.gain.value = 0;
    const shaper = ctx.createWaveShaper();
    shaper.curve = makeLofiCurve(40);
    shaper.oversample = 'none';
    const lofiTone = ctx.createBiquadFilter();
    lofiTone.type = 'lowpass';
    lofiTone.frequency.value = 4200;

    this.stutterGain = ctx.createGain();
    this.cutterGain = ctx.createGain();

    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0;
    const reverb = ctx.createConvolver();
    reverb.buffer = makeImpulse(ctx, 2.4, 2.8);

    this.delaySend = ctx.createGain();
    this.delaySend.gain.value = 0;
    this.delayNode = ctx.createDelay(2.0);
    this.delayNode.delayTime.value = dottedEighthSec(this.bpm);
    this.delayFeedback = ctx.createGain();
    this.delayFeedback.gain.value = 0.3;
    const delayTone = ctx.createBiquadFilter();
    delayTone.type = 'lowpass';
    delayTone.frequency.value = 2400;

    this.input.connect(this.lpf);
    this.lpf.connect(this.hpf);
    this.hpf.connect(this.lofiDry);
    this.hpf.connect(shaper);
    shaper.connect(lofiTone);
    lofiTone.connect(this.lofiWet);
    this.lofiDry.connect(this.stutterGain);
    this.lofiWet.connect(this.stutterGain);
    this.stutterGain.connect(this.cutterGain);
    this.cutterGain.connect(this.output);

    this.cutterGain.connect(this.reverbSend);
    this.reverbSend.connect(reverb);
    reverb.connect(this.output);

    this.cutterGain.connect(this.delaySend);
    this.delaySend.connect(this.delayNode);
    this.delayNode.connect(delayTone);
    delayTone.connect(this.delayFeedback);
    this.delayFeedback.connect(this.delayNode);
    this.delayNode.connect(this.output);
  }

  getValues(): PerformFxValues {
    return { ...this.values };
  }

  get(id: PerformFxId): number {
    return this.values[id];
  }

  /** Tempo for the delay time and the gates. */
  setTempo(bpm: number, at = this.ctx.currentTime): void {
    this.bpm = Math.max(40, Math.min(240, bpm));
    this.delayNode.delayTime.setTargetAtTime(dottedEighthSec(this.bpm), at, 0.03);
    // Re-lay gate automation from now on with the new period
    this.restartGates(at);
  }

  /** Beat 1 of the transport, so stutter and cutter gates line up with the grid. */
  setAnchor(time: number): void {
    this.anchorTime = time;
    this.restartGates(this.ctx.currentTime);
  }

  set(id: PerformFxId, value: number, at = this.ctx.currentTime): void {
    const v = clamp01(value);
    this.values[id] = v;
    switch (id) {
      case 'lpf':
        this.lpf.frequency.setTargetAtTime(lpfCutoffHz(v), at, 0.02);
        this.lpf.Q.setTargetAtTime(0.7 + v * 6, at, 0.02);
        break;
      case 'hpf':
        this.hpf.frequency.setTargetAtTime(hpfCutoffHz(v), at, 0.02);
        this.hpf.Q.setTargetAtTime(0.7 + v * 4, at, 0.02);
        break;
      case 'reverb':
        this.reverbSend.gain.setTargetAtTime(v * 0.95, at, 0.02);
        break;
      case 'delay':
        this.delaySend.gain.setTargetAtTime(v * 0.85, at, 0.02);
        this.delayFeedback.gain.setTargetAtTime(0.3 + v * 0.45, at, 0.02);
        break;
      case 'lofi':
        this.lofiDry.gain.setTargetAtTime(1 - v * 0.7, at, 0.02);
        this.lofiWet.gain.setTargetAtTime(v * 0.9, at, 0.02);
        break;
      case 'stutter':
      case 'cutter':
        this.restartGates(at);
        break;
      case 'tapestop':
        // Applied by the engine to playing voices (it owns them); nothing in this chain.
        break;
    }
  }

  reset(at = this.ctx.currentTime): void {
    (Object.keys(this.values) as PerformFxId[]).forEach((id) => this.set(id, 0, at));
  }

  /** Clears future gate automation and lays it again from `at`. */
  private restartGates(at: number): void {
    for (const g of [this.stutterGain, this.cutterGain]) {
      g.gain.cancelScheduledValues(at);
      g.gain.setTargetAtTime(1, at, GATE_RAMP);
    }
    this.stutterScheduledTo = at;
    this.cutterScheduledTo = at;
  }

  /**
   * Writes gate automation up to audio time `until`. Call it often (live: every ~25 ms with a
   * lookahead; offline: once for the whole render).
   */
  scheduleGates(until: number): void {
    const sp = stutterPeriodBeats(this.values.stutter);
    if (sp > 0 && until > this.stutterScheduledTo) {
      for (const e of gateEdges(this.stutterScheduledTo, until, this.anchorTime, this.bpm, sp, 0.5)) {
        this.stutterGain.gain.setTargetAtTime(e.open ? 1 : STUTTER_LOW, e.time, GATE_RAMP);
      }
    }
    this.stutterScheduledTo = Math.max(this.stutterScheduledTo, until);

    const cp = cutterPeriodBeats(this.values.cutter);
    if (cp > 0 && until > this.cutterScheduledTo) {
      for (const e of gateEdges(this.cutterScheduledTo, until, this.anchorTime, this.bpm, cp, 0.45)) {
        this.cutterGain.gain.setTargetAtTime(e.open ? 1 : CUTTER_LOW, e.time, GATE_RAMP);
      }
    }
    this.cutterScheduledTo = Math.max(this.cutterScheduledTo, until);
  }

  /** True when a gate effect is on and needs scheduleGates calls. */
  needsGateScheduling(): boolean {
    return stutterPeriodBeats(this.values.stutter) > 0 || cutterPeriodBeats(this.values.cutter) > 0;
  }
}
