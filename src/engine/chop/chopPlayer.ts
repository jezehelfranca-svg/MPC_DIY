/**
 * Chop Studio audio I/O on the app's AudioContext: decode files, preview regions,
 * play / render arrangements. Previews go through the drum bus so they get the
 * master FX and show up in master recordings.
 */
import { mpcAudio } from '../audioEngine';
import { encodeStereoPcmToWav } from '../wavExporter';
import type { ArrangeSlot } from './arrangement';
import { makeId } from './markers';
import type { AudioSample, SliceMarker } from './types';

export interface RegionPlayback {
  stop(): void;
  /** Current playhead as a frame index in the sample (updates while playing). */
  getPlayheadFrame(): number;
  isPlaying(): boolean;
}

export interface ArrangementPlayback {
  stop(): void;
}

// Keyed by the first channel array: trim edits keep the arrays, DSP edits make new ones.
const bufferCache = new WeakMap<Float32Array, AudioBuffer>();
let current: { stop: () => void } | null = null;

function getCtx(): AudioContext | null {
  mpcAudio.init();
  return mpcAudio.ctx;
}

function outputNode(ctx: AudioContext): AudioNode {
  return mpcAudio.getDrumInput() ?? ctx.destination;
}

/** AudioBuffer view of a sample (cached per channel data; channel arrays are never mutated). */
export function sampleToAudioBuffer(sample: AudioSample): AudioBuffer | null {
  const key = sample.channels[0];
  if (!key) return null;
  const cached = bufferCache.get(key);
  if (cached && cached.length === sample.totalFrames) return cached;
  const ctx = getCtx();
  if (!ctx || sample.totalFrames < 1) return null;
  const buf = ctx.createBuffer(Math.max(1, sample.channels.length), sample.totalFrames, sample.sampleRate);
  sample.channels.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
  bufferCache.set(key, buf);
  return buf;
}

const stripExt = (name: string) => name.replace(/\.[a-z0-9]{2,5}$/i, '');

/** Decode any browser-supported audio file (wav, mp3, ogg, flac, m4a...) into an AudioSample. */
export async function decodeFileToSample(file: File): Promise<AudioSample> {
  const ctx = getCtx();
  if (!ctx) throw new Error('Audio is not available in this browser.');
  const bytes = await file.arrayBuffer();
  const decoded = await ctx.decodeAudioData(bytes);
  const channels: Float32Array[] = [];
  for (let c = 0; c < Math.min(2, decoded.numberOfChannels); c++) channels.push(decoded.getChannelData(c).slice());
  const sample: AudioSample = {
    id: makeId('smp'),
    name: stripExt(file.name) || 'Sample',
    sampleRate: decoded.sampleRate,
    channels,
    totalFrames: decoded.length,
    trimStartFrame: 0,
    trimEndFrame: decoded.length,
  };
  if (decoded.numberOfChannels <= 2) bufferCache.set(channels[0], decoded);
  return sample;
}

export function stopChopPlayback(): void {
  const c = current;
  current = null;
  c?.stop();
}

function connectVoice(ctx: AudioContext, buf: AudioBuffer, gainValue: number) {
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const g = ctx.createGain();
  g.gain.value = gainValue;
  src.connect(g);
  g.connect(outputNode(ctx));
  return { src, g };
}

/** Play [startFrame, endFrame) once (or looped). Stops any other chop playback. Returns null if audio is unavailable. */
export function playSampleRegion(
  sample: AudioSample,
  startFrame: number,
  endFrame: number,
  opts: { loop?: boolean; onEnded?: () => void; gain?: number } = {}
): RegionPlayback | null {
  stopChopPlayback();
  const ctx = getCtx();
  const buf = sampleToAudioBuffer(sample);
  if (!ctx || !buf) return null;
  if (ctx.state === 'suspended') void ctx.resume();
  const sr = sample.sampleRate;
  const a = Math.max(0, Math.min(sample.totalFrames - 1, Math.floor(startFrame)));
  const b = Math.max(a + 1, Math.min(sample.totalFrames, Math.floor(endFrame)));
  const { src, g } = connectVoice(ctx, buf, opts.gain ?? 0.9);
  const t0 = ctx.currentTime + 0.01;
  const lenSec = (b - a) / sr;
  let playing = true;
  let stoppedByUser = false;
  if (opts.loop) {
    src.loop = true;
    src.loopStart = a / sr;
    src.loopEnd = b / sr;
    src.start(t0, a / sr);
  } else {
    src.start(t0, a / sr, lenSec);
  }
  // tiny fade-out at the end so previews don't click
  if (!opts.loop && lenSec > 0.01) {
    g.gain.setValueAtTime(opts.gain ?? 0.9, t0 + lenSec - 0.004);
    g.gain.linearRampToValueAtTime(0.0001, t0 + lenSec);
  }
  const handle: RegionPlayback & { stop: () => void } = {
    stop() {
      if (!playing) return;
      stoppedByUser = true;
      playing = false;
      try {
        g.gain.setTargetAtTime(0, ctx.currentTime, 0.004);
        src.stop(ctx.currentTime + 0.03);
      } catch {
        /* already stopped */
      }
    },
    getPlayheadFrame() {
      const elapsed = Math.max(0, ctx.currentTime - t0);
      const frames = Math.floor(elapsed * sr);
      if (opts.loop) return a + (frames % (b - a));
      return Math.min(b, a + frames);
    },
    isPlaying: () => playing,
  };
  src.onended = () => {
    playing = false;
    try {
      g.disconnect();
    } catch {
      /* ignore */
    }
    if (current === handle) current = null;
    if (!stoppedByUser) opts.onEnded?.();
  };
  current = handle;
  return handle;
}

/** Computes min/max peaks for frames [fromFrame, toFrame) into `buckets` columns (mono mix of the first two channels). */
export function computePeaks(
  sample: AudioSample,
  fromFrame: number,
  toFrame: number,
  buckets: number
): { min: Float32Array; max: Float32Array } {
  const n = Math.max(1, Math.floor(buckets));
  const min = new Float32Array(n);
  const max = new Float32Array(n);
  const a = Math.max(0, Math.floor(fromFrame));
  const b = Math.min(sample.totalFrames, Math.ceil(toFrame));
  const span = b - a;
  if (span <= 0 || sample.channels.length === 0) return { min, max };
  const ch0 = sample.channels[0];
  const ch1 = sample.channels[1] ?? ch0;
  const per = span / n;
  // Very zoomed-out views: sample at most ~2048 points per column.
  const stride = Math.max(1, Math.floor(per / 2048));
  for (let k = 0; k < n; k++) {
    const s = a + Math.floor(k * per);
    const e = Math.max(s + 1, Math.min(b, a + Math.floor((k + 1) * per)));
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = s; i < e; i += stride) {
      const v = (ch0[i] + ch1[i]) * 0.5;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    min[k] = lo === Infinity ? 0 : lo;
    max[k] = hi === -Infinity ? 0 : hi;
  }
  return { min, max };
}

/** Slot schedule shared by live playback and offline render. */
function slotPlan(slices: SliceMarker[], slots: ArrangeSlot[], stepsPerSlot: number, bpm: number, sr: number) {
  const slotSec = (60 / Math.max(30, Math.min(300, bpm)) / 4) * stepsPerSlot;
  const slotFrames = Math.max(1, Math.round(slotSec * sr));
  return {
    slotSec,
    slotFrames,
    items: slots.map((slot, k) => {
      const sl = slot.sliceIndex === null ? undefined : slices[slot.sliceIndex];
      return sl ? { k, start: sl.startFrame, frames: Math.min(sl.endFrame - sl.startFrame, slotFrames) } : { k, start: -1, frames: 0 };
    }),
  };
}

/**
 * Plays an arrangement: slot k starts at k * stepsPerSlot sixteenth notes at `bpm`,
 * each plays its slice (rests are silent), cut at the slot length. onStep(k) fires
 * when slot k starts (-1 when finished). Loops when opts.loop.
 */
export function playArrangement(
  sample: AudioSample,
  slices: SliceMarker[],
  slots: ArrangeSlot[],
  stepsPerSlot: 1 | 2 | 4,
  bpm: number,
  opts: { loop?: boolean; onStep?: (slotIndex: number) => void } = {}
): ArrangementPlayback | null {
  stopChopPlayback();
  const ctx = getCtx();
  const buf = sampleToAudioBuffer(sample);
  if (!ctx || !buf || slots.length === 0) return null;
  if (ctx.state === 'suspended') void ctx.resume();
  const sr = sample.sampleRate;
  const plan = slotPlan(slices, slots, stepsPerSlot, bpm, sr);
  const start = ctx.currentTime + 0.06;
  let nextSlot = 0; // absolute slot counter (keeps growing when looping)
  let active = true;
  let stopped = false;
  const voices = new Set<{ src: AudioBufferSourceNode; g: GainNode }>();
  const timeouts = new Set<number>();

  const schedule = () => {
    if (!active) return;
    const horizon = ctx.currentTime + 0.15;
    while (active) {
      const t = start + nextSlot * plan.slotSec;
      if (t > horizon) break;
      const idx = nextSlot % slots.length;
      if (!opts.loop && nextSlot >= slots.length) {
        const endDelay = Math.max(0, (t - ctx.currentTime) * 1000);
        const id = window.setTimeout(() => {
          timeouts.delete(id);
          if (!stopped) handle.stop();
        }, endDelay);
        timeouts.add(id);
        active = false; // nothing more to schedule; voices keep ringing until stop()
        break;
      }
      const item = plan.items[idx];
      if (item.frames > 0 && t >= ctx.currentTime) {
        const v = connectVoice(ctx, buf, 0.9);
        const dur = item.frames / sr;
        v.g.gain.setValueAtTime(0.0001, t);
        v.g.gain.linearRampToValueAtTime(0.9, t + 0.002);
        v.g.gain.setValueAtTime(0.9, Math.max(t + 0.002, t + dur - 0.004));
        v.g.gain.linearRampToValueAtTime(0.0001, t + dur);
        v.src.start(t, item.start / sr, dur);
        voices.add(v);
        v.src.onended = () => {
          voices.delete(v);
          try {
            v.g.disconnect();
          } catch {
            /* ignore */
          }
        };
      }
      const delay = Math.max(0, (t - ctx.currentTime) * 1000);
      const id = window.setTimeout(() => {
        timeouts.delete(id);
        opts.onStep?.(idx);
      }, delay);
      timeouts.add(id);
      nextSlot++;
    }
  };
  const timer = window.setInterval(schedule, 25);
  schedule();

  const handle = {
    stop() {
      if (stopped) return;
      stopped = true;
      active = false;
      window.clearInterval(timer);
      for (const id of timeouts) window.clearTimeout(id);
      timeouts.clear();
      for (const v of voices) {
        try {
          v.g.gain.cancelScheduledValues(ctx.currentTime);
          v.g.gain.setTargetAtTime(0, ctx.currentTime, 0.004);
          v.src.stop(ctx.currentTime + 0.03);
        } catch {
          /* ignore */
        }
      }
      voices.clear();
      if (current === handle) current = null;
      opts.onStep?.(-1);
    },
  };
  current = handle;
  return handle;
}

/** Mixes an arrangement into stereo PCM (pure; exported for tests). */
export function mixArrangement(
  sample: AudioSample,
  slices: SliceMarker[],
  slots: ArrangeSlot[],
  stepsPerSlot: 1 | 2 | 4,
  bpm: number
): { left: Float32Array; right: Float32Array } {
  const sr = sample.sampleRate;
  const plan = slotPlan(slices, slots, stepsPerSlot, bpm, sr);
  const total = plan.slotFrames * slots.length;
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const L = sample.channels[0];
  const R = sample.channels[1] ?? L;
  const fadeIn = Math.max(1, Math.round(sr * 0.002));
  const fadeOut = Math.max(1, Math.round(sr * 0.004));
  for (const item of plan.items) {
    if (item.frames <= 0) continue;
    const base = item.k * plan.slotFrames;
    for (let i = 0; i < item.frames; i++) {
      let w = 1;
      if (i < fadeIn) w = i / fadeIn;
      const fromEnd = item.frames - 1 - i;
      if (fromEnd < fadeOut) w = Math.min(w, fromEnd / fadeOut);
      left[base + i] += L[item.start + i] * w;
      right[base + i] += R[item.start + i] * w;
    }
  }
  return { left, right };
}

/** Offline render of an arrangement to a stereo 16-bit WAV blob + suggested filename. */
export async function renderArrangementWav(
  sample: AudioSample,
  slices: SliceMarker[],
  slots: ArrangeSlot[],
  stepsPerSlot: 1 | 2 | 4,
  bpm: number
): Promise<{ blob: Blob; filename: string }> {
  const { left, right } = mixArrangement(sample, slices, slots, stepsPerSlot, bpm);
  const wav = encodeStereoPcmToWav(left, right, sample.sampleRate);
  const slug = sample.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'chops';
  return {
    blob: new Blob([wav as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }),
    filename: `${slug}-rearranged-${Math.round(bpm)}bpm.wav`,
  };
}
