export interface SliceRegion {
  index: number;
  start: number; // seconds
  end: number;   // seconds
}

/**
 * Pure transient-weighted auto-chopper with even-grid fallback.
 * Picks strongest RMS-rise peaks separated by >= 120 ms.
 */
export function detectTransientSlices(
  ch: Float32Array,
  sampleRate: number,
  count = 16,
): SliceRegion[] {
  const safeCount = Math.max(1, Math.floor(count));
  const dur = sampleRate > 0 ? ch.length / sampleRate : 0;
  if (dur <= 0 || ch.length === 0) {
    return [{ index: 0, start: 0, end: 0 }];
  }

  const hop = Math.max(1, Math.floor(sampleRate * 0.02)); // 20ms analysis window
  const energies: { time: number; diff: number }[] = [];

  let prevRms = 0;
  for (let i = 0; i <= ch.length - hop; i += hop) {
    let sum = 0;
    for (let j = 0; j < hop; j++) {
      const s = ch[i + j];
      sum += s * s;
    }
    const rms = Math.sqrt(sum / hop);
    energies.push({ time: i / sampleRate, diff: Math.max(0, rms - prevRms) });
    prevRms = rms;
  }

  // Pick strongest transient peaks separated by at least 120ms
  const sorted = [...energies].sort((a, b) => b.diff - a.diff);
  const starts: number[] = [0];
  for (const p of sorted) {
    if (starts.length >= safeCount) break;
    if (p.diff <= 0) break;
    if (starts.every((t) => Math.abs(t - p.time) > 0.12)) {
      starts.push(p.time);
    }
  }

  // Pad remaining slices evenly if sample is smooth
  let fallbackIdx = 1;
  while (starts.length < safeCount) {
    const candidate = (fallbackIdx / safeCount) * dur;
    fallbackIdx++;
    if (fallbackIdx > safeCount * 4) {
      starts.push(Math.min(dur, (starts.length / safeCount) * dur));
    } else if (starts.every((t) => Math.abs(t - candidate) > 0.01)) {
      starts.push(candidate);
    }
  }
  starts.sort((a, b) => a - b);

  return starts.slice(0, safeCount).map((start, index, arr) => ({
    index,
    start,
    end: index < arr.length - 1 ? arr[index + 1] : dur,
  }));
}

/**
 * Pure one-click Scramble flip: builds a rhythmic chop pattern with 22% motif repeat bias.
 */
export function buildScrambleSequence(
  sliceCount: number,
  steps = 8,
  rng: () => number = Math.random,
): number[] {
  if (sliceCount <= 0) return [];
  const next: number[] = [];
  for (let i = 0; i < steps; i++) {
    if (i > 0 && rng() < 0.22) {
      next.push(next[i - 1]);
    } else {
      next.push(Math.floor(rng() * sliceCount));
    }
  }
  return next;
}

export class ChoppedEngine {
  private ctx: AudioContext;
  private out: GainNode;
  private buffer: AudioBuffer | null = null;
  public slices: SliceRegion[] = [];
  public sequence: number[] = [0, 1, 2, 3, 4, 5, 6, 7];
  public speedMultiplier: 0.5 | 1 | 2 = 1;

  private activeSource: AudioBufferSourceNode | null = null;
  private loopTimer: number | null = null;
  private stepIdx = 0;

  constructor(ctx: AudioContext, destination?: AudioNode) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0.9;
    this.out.connect(destination ?? ctx.destination);
  }

  public get outputNode(): AudioNode {
    return this.out;
  }

  public loadBuffer(buffer: AudioBuffer, padCount = 16): SliceRegion[] {
    this.buffer = buffer;
    this.slices = detectTransientSlices(buffer.getChannelData(0), buffer.sampleRate, padCount);
    this.sequence = Array.from({ length: 8 }, (_, i) => i % this.slices.length);
    return this.slices;
  }

  /** One-click Scramble flip: builds an 8-step rhythmic chop pattern */
  public scramble(steps = 8): number[] {
    this.sequence = buildScrambleSequence(this.slices.length, steps);
    return this.sequence;
  }

  public triggerPad(padIndex: number): void {
    if (!this.buffer || !this.slices[padIndex]) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();

    this.stopVoice();
    const slice = this.slices[padIndex];
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.playbackRate.setValueAtTime(this.speedMultiplier, now);

    const env = this.ctx.createGain();
    const rawDur = Math.max(0.02, slice.end - slice.start);
    const playDur = Math.max(0.04, rawDur / this.speedMultiplier);
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(1, now + 0.008);
    env.gain.setValueAtTime(1, now + Math.max(0.01, playDur - 0.015));
    env.gain.linearRampToValueAtTime(0.0001, now + playDur);

    src.connect(env);
    env.connect(this.out);
    src.start(now, slice.start, rawDur);
    src.onended = () => {
      if (this.activeSource === src) this.activeSource = null;
      try {
        src.disconnect();
        env.disconnect();
      } catch {
        /* already disconnected */
      }
    };
    this.activeSource = src;
  }

  /** DJ vinyl scratch gesture via rapid playbackRate pitch-envelope */
  public triggerScratch(): void {
    if (!this.activeSource) return;
    const now = this.ctx.currentTime;
    const rate = this.activeSource.playbackRate;
    rate.cancelScheduledValues(now);
    rate.setValueAtTime(this.speedMultiplier, now);
    rate.linearRampToValueAtTime(2.3, now + 0.05);
    rate.linearRampToValueAtTime(0.35, now + 0.11);
    rate.linearRampToValueAtTime(1.85, now + 0.16);
    rate.linearRampToValueAtTime(this.speedMultiplier, now + 0.22);
  }

  public startLoop(bpm: number, onStep?: (padIndex: number, step: number) => void): void {
    this.stopLoop();
    const stepMs = (60 / Math.max(40, bpm) / 2) * 1000; // eighth-note chops
    this.stepIdx = 0;
    const tick = () => {
      const idx = this.stepIdx % Math.max(1, this.sequence.length);
      const pad = this.sequence[idx] ?? 0;
      this.triggerPad(pad);
      onStep?.(pad, idx);
      this.stepIdx++;
    };
    tick();
    this.loopTimer = window.setInterval(tick, stepMs);
  }

  public stopLoop(): void {
    if (this.loopTimer !== null) {
      window.clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    this.stopVoice();
  }

  public dispose(): void {
    this.stopLoop();
    try {
      this.out.disconnect();
    } catch {
      /* ignore disconnect errors */
    }
  }

  private stopVoice(): void {
    if (this.activeSource) {
      try {
        this.activeSource.stop();
      } catch {
        /* already stopped */
      }
      this.activeSource = null;
    }
  }
}
