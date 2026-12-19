/**
 * Real-time Web Audio multi-sample granular synthesizer for Tier 3 CRTE Granular.
 *
 * Spawns overlapping Hann-windowed grains from pitch-locked tonal samples weighted by
 * Circles A & B on the 2D sonic similarity map, plus an OfflineAudioContext renderer
 * to bounce evolving 2–4 bar textures back into MPC pads (`audioAssets`) or WAV files.
 */
import {
  computeCircleWeights,
  computeGrainPlaybackRate,
  type CrteCircle,
  type CrteGrainParams,
  type CrteSampleNode,
} from './crteEngine';

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function buildHannCurve(length = 64): Float32Array {
  const curve = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    curve[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (length - 1));
  }
  return curve;
}

const HANN_CURVE = buildHannCurve(64);

function makeReversedBuffer(ctx: BaseAudioContext, source: AudioBuffer): AudioBuffer {
  const rev = ctx.createBuffer(source.numberOfChannels, source.length, source.sampleRate);
  for (let ch = 0; ch < source.numberOfChannels; ch++) {
    const src = source.getChannelData(ch);
    const dst = rev.getChannelData(ch);
    for (let i = 0, j = src.length - 1; i < src.length; i++, j--) {
      dst[i] = src[j];
    }
  }
  return rev;
}

function weightedPick(
  weights: { id: string; total: number }[],
  randVal: number,
): string | null {
  if (weights.length === 0) return null;
  const total = weights.reduce((s, e) => s + e.total, 0);
  if (total <= 0) return weights[0].id;
  let target = randVal * total;
  for (const entry of weights) {
    target -= entry.total;
    if (target <= 0) return entry.id;
  }
  return weights[weights.length - 1].id;
}

export interface CrteRuntimeState {
  nodes: CrteSampleNode[];
  circleA: CrteCircle;
  circleB: CrteCircle;
  params: CrteGrainParams;
}

export class CrteGranularSynth {
  private ctx: AudioContext | null = null;
  private filter: BiquadFilterNode | null = null;
  private masterGain: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private reversedBuffers = new Map<string, AudioBuffer>();
  private heldNotes = new Set<number>();
  private timerId: number | null = null;
  private activeVoiceIds = new Set<AudioBufferSourceNode>();
  private state: CrteRuntimeState = {
    nodes: [],
    circleA: { x: 0.34, y: 0.48, radius: 0.24, enabled: true, gain: 0.85 },
    circleB: { x: 0.72, y: 0.44, radius: 0.2, enabled: false, gain: 0.65 },
    params: { grainSizeMs: 165, densityHz: 14, position: 0.28, spray: 0.24, reverseProb: 0.12, cutoffHz: 9500 },
  };
  private onGrainSpawn?: (sampleId: string, circle: 'A' | 'B') => void;

  public attach(ctx: AudioContext, destination: AudioNode): void {
    if (this.ctx === ctx && this.masterGain) {
      try {
        this.masterGain.disconnect();
        this.masterGain.connect(destination);
      } catch {
        /* ignore reconnect race */
      }
      return;
    }
    this.dispose();
    this.ctx = ctx;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = this.state.params.cutoffHz;
    this.filter.Q.value = 0.7;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.7;

    this.filter.connect(this.masterGain);
    this.masterGain.connect(destination);
  }

  public setOnGrainSpawn(cb?: (sampleId: string, circle: 'A' | 'B') => void): void {
    this.onGrainSpawn = cb;
  }

  public setBuffer(id: string, buffer: AudioBuffer): void {
    this.buffers.set(id, buffer);
    this.reversedBuffers.delete(id);
  }

  public removeBuffer(id: string): void {
    this.buffers.delete(id);
    this.reversedBuffers.delete(id);
  }

  public clearBuffers(): void {
    this.buffers.clear();
    this.reversedBuffers.clear();
  }

  public getBuffer(id: string): AudioBuffer | undefined {
    return this.buffers.get(id);
  }

  public updateState(next: CrteRuntimeState): void {
    this.state = next;
    if (this.ctx && this.filter) {
      this.filter.frequency.setTargetAtTime(
        clamp(next.params.cutoffHz, 200, 16000),
        this.ctx.currentTime,
        0.025,
      );
    }
  }

  /** Dry one-shot audition when a user clicks a dot or list entry. */
  public auditionSample(id: string): void {
    if (!this.ctx || !this.masterGain) return;
    const buf = this.buffers.get(id);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    const now = this.ctx.currentTime;
    const dur = Math.min(buf.duration, 1.5);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.55, now + 0.015);
    g.gain.setValueAtTime(0.55, Math.max(now + 0.02, now + dur - 0.06));
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    src.connect(g).connect(this.masterGain);
    src.start(now);
    src.stop(now + dur + 0.02);
  }

  public noteOn(midi: number): void {
    this.heldNotes.add(Math.round(midi));
    this.ensureRunning();
  }

  public noteOff(midi: number): void {
    this.heldNotes.delete(Math.round(midi));
    if (this.heldNotes.size === 0) {
      this.stopScheduler();
    }
  }

  public setHeldNotes(midis: readonly number[]): void {
    this.heldNotes = new Set(midis.map((m) => Math.round(m)));
    if (this.heldNotes.size > 0) this.ensureRunning();
    else this.stopScheduler();
  }

  public stopAll(): void {
    this.heldNotes.clear();
    this.stopScheduler();
    for (const src of this.activeVoiceIds) {
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
    }
    this.activeVoiceIds.clear();
  }

  public dispose(): void {
    this.stopAll();
    try {
      this.filter?.disconnect();
      this.masterGain?.disconnect();
    } catch {
      /* ignore disconnect errors */
    }
    this.filter = null;
    this.masterGain = null;
    this.ctx = null;
  }

  private ensureRunning(): void {
    if (this.timerId !== null) return;
    const tick = () => {
      if (!this.ctx || !this.filter || this.heldNotes.size === 0) {
        this.stopScheduler();
        return;
      }
      this.spawnTick();
      const density = clamp(this.state.params.densityHz, 4, 32);
      const nextMs = clamp((1000 / density) * (0.8 + Math.random() * 0.4), 22, 260);
      this.timerId = window.setTimeout(tick, nextMs);
    };
    tick();
  }

  private stopScheduler(): void {
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
  }

  private spawnTick(): void {
    if (!this.ctx || !this.filter || this.activeVoiceIds.size > 48) return;
    const { nodes, circleA, circleB, params } = this.state;
    const weights = computeCircleWeights(nodes, circleA, circleB);
    if (weights.combined.length === 0) return;

    const noteArray = [...this.heldNotes];
    const targetMidi = noteArray[Math.floor(Math.random() * noteArray.length)];

    const chosen = weightedPick(weights.combined, Math.random());
    if (!chosen) return;
    const node = nodes.find((n) => n.id === chosen);
    const rawBuf = this.buffers.get(chosen);
    if (!node || !rawBuf) return;

    const isRev = Math.random() < clamp(params.reverseProb, 0, 1);
    let buf = rawBuf;
    if (isRev) {
      let cached = this.reversedBuffers.get(chosen);
      if (!cached) {
        cached = makeReversedBuffer(this.ctx, rawBuf);
        this.reversedBuffers.set(chosen, cached);
      }
      buf = cached;
    }

    const rate = computeGrainPlaybackRate(targetMidi, node.detectedMidi, node.centsOffset);
    const grainSec = clamp(params.grainSizeMs / 1000, 0.03, 0.45);
    const maxOffset = Math.max(0.01, buf.duration - grainSec * Math.max(0.5, Math.min(rate, 2)));
    const sprayJitter = (Math.random() * 2 - 1) * clamp(params.spray, 0, 1) * 0.4;
    const offsetNorm = clamp(params.position + sprayJitter, 0, 1);
    const startOffset = offsetNorm * maxOffset;

    const polyScale = 1 / Math.sqrt(Math.max(1, noteArray.length));
    const entry = weights.combined.find((e) => e.id === chosen);
    const circleTag: 'A' | 'B' = entry && entry.weightB > entry.weightA ? 'B' : 'A';
    const layerAmp = entry ? clamp(entry.weightA + entry.weightB, 0.15, 1.3) : 0.7;

    const now = this.ctx.currentTime + 0.005;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;

    const env = this.ctx.createGain();
    const peakGain = clamp(0.28 * polyScale * layerAmp, 0.02, 0.42);
    const scaledCurve = new Float32Array(HANN_CURVE.length);
    for (let i = 0; i < HANN_CURVE.length; i++) scaledCurve[i] = HANN_CURVE[i] * peakGain;
    env.gain.setValueCurveAtTime(scaledCurve, now, grainSec);

    const pan = this.ctx.createStereoPanner();
    pan.pan.value = (Math.random() * 2 - 1) * 0.45;

    src.connect(env).connect(pan).connect(this.filter);
    this.activeVoiceIds.add(src);
    src.onended = () => {
      this.activeVoiceIds.delete(src);
      try {
        src.disconnect();
        env.disconnect();
        pan.disconnect();
      } catch {
        /* already cleaned up */
      }
    };

    try {
      src.start(now, startOffset, grainSec * Math.min(rate, 4) + 0.02);
      this.onGrainSpawn?.(chosen, circleTag);
    } catch {
      this.activeVoiceIds.delete(src);
    }
  }

  /**
   * Renders an evolving 2- or 4-bar granular texture offline so users can bounce
   * Tier 3 CRTE output directly into an MPC Bank C pad (`audioAssets`) or WAV download.
   */
  public async renderOfflineTexture(opts: {
    bpm: number;
    bars: 2 | 4;
    heldMidis: readonly number[];
    sampleRate?: number;
  }): Promise<AudioBuffer | null> {
    const { nodes, circleA, circleB, params } = this.state;
    const weights = computeCircleWeights(nodes, circleA, circleB);
    if (weights.combined.length === 0) return null;

    const midis = opts.heldMidis.length > 0 ? opts.heldMidis : [48, 55, 60, 63];
    const sr = opts.sampleRate ?? 44100;
    const durationSec = clamp((opts.bars * 4 * 60) / Math.max(40, opts.bpm), 1.5, 16);
    const totalFrames = Math.ceil(durationSec * sr);

    const offline = new OfflineAudioContext(2, totalFrames, sr);
    const filter = offline.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = clamp(params.cutoffHz, 200, 16000);
    filter.Q.value = 0.7;

    const master = offline.createGain();
    master.gain.value = 0.8;
    filter.connect(master).connect(offline.destination);

    const density = clamp(params.densityHz, 4, 32);
    const stepSec = 1 / density;
    const grainSec = clamp(params.grainSizeMs / 1000, 0.03, 0.45);
    const polyScale = 1 / Math.sqrt(Math.max(1, midis.length));

    // Gentle stereo copy map into offline context
    const revCache = new Map<string, AudioBuffer>();
    let t = 0;
    let idx = 0;
    while (t < durationSec - 0.02) {
      const targetMidi = midis[idx % midis.length];
      idx++;
      const chosen = weightedPick(weights.combined, Math.random());
      if (!chosen) {
        t += stepSec;
        continue;
      }
      const node = nodes.find((n) => n.id === chosen);
      const rawBuf = this.buffers.get(chosen);
      if (!node || !rawBuf) {
        t += stepSec;
        continue;
      }
      let buf = rawBuf;
      if (Math.random() < clamp(params.reverseProb, 0, 1)) {
        let rev = revCache.get(chosen);
        if (!rev) {
          rev = makeReversedBuffer(offline, rawBuf);
          revCache.set(chosen, rev);
        }
        buf = rev;
      }
      const rate = computeGrainPlaybackRate(targetMidi, node.detectedMidi, node.centsOffset);
      const maxOffset = Math.max(0.01, buf.duration - grainSec * Math.max(0.5, Math.min(rate, 2)));
      const offsetNorm = clamp(
        params.position + (Math.random() * 2 - 1) * clamp(params.spray, 0, 1) * 0.4,
        0,
        1,
      );
      const src = offline.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate;

      const env = offline.createGain();
      const peak = clamp(0.28 * polyScale, 0.04, 0.4);
      const scaled = new Float32Array(HANN_CURVE.length);
      for (let i = 0; i < HANN_CURVE.length; i++) scaled[i] = HANN_CURVE[i] * peak;
      const gDur = Math.min(grainSec, Math.max(0.03, durationSec - t));
      env.gain.setValueCurveAtTime(scaled, t, gDur);

      const pan = offline.createStereoPanner();
      pan.pan.value = (Math.random() * 2 - 1) * 0.45;
      src.connect(env).connect(pan).connect(filter);
      src.start(t, offsetNorm * maxOffset, gDur * Math.min(rate, 4) + 0.02);

      t += stepSec * (0.85 + Math.random() * 0.3);
    }

    const rendered = await offline.startRendering();
    // Apply gentle 25 ms fade in/out for seamless loop boundaries
    const fadeLen = Math.min(Math.floor(sr * 0.025), Math.floor(rendered.length / 8));
    for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
      const data = rendered.getChannelData(ch);
      for (let i = 0; i < fadeLen; i++) {
        const ramp = i / Math.max(1, fadeLen);
        data[i] *= ramp;
        data[data.length - 1 - i] *= ramp;
      }
    }
    return rendered;
  }
}

/** Singleton instance for the CRTE Granular screen. */
export const crteSynth = new CrteGranularSynth();
