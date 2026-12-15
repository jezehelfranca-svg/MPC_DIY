/**
 * Epic 3 — Multimodal AI helpers (Video -> Kit, AI Mix Coach, Audio -> MIDI).
 *
 * Everything in this module is pure and browser/Node safe:
 *  - strict sanitizers that clamp every field of an untrusted (Gemini / network) payload,
 *  - deterministic local DSP fallbacks used when Gemini is unavailable,
 *  - `buildTimelineTrackFromExtractedMidi` which turns extracted notes into a 480 PPQ
 *    `TimelineTrack` + `MidiClip` (`TimelineClip`) pair.
 */
import { createUniqueId, type PadAccentColor } from '../sequencerLogic';
import { detectSampleRootNote } from '../pitchDetect';
import { TICKS_PER_BAR, TICKS_PER_QUARTER } from '../flow/model';
import type { InstrumentId } from '../harmony/types';
import type { RecordedMidiNote, TimelineClip, TimelineTrack, TrackKind } from '../timeline/model';

/* ------------------------------------------------------------------ */
/* Limits                                                              */
/* ------------------------------------------------------------------ */

export const MAX_KIT_PADS = 16;
export const MAX_EXTRACTED_NOTES = 512;
export const MAX_MIX_TRACKS = 32;
export const MAX_AI_MEDIA_BYTES = 18 * 1024 * 1024;
export const MAX_THUMBNAIL_CHARS = 32768;

export const AI_VIDEO_AUDIO_MIME_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'audio/wav',
  'audio/mpeg',
  'audio/webm',
] as const;
export type AiVideoAudioMimeType = (typeof AI_VIDEO_AUDIO_MIME_TYPES)[number];

export const AI_WAV_MIME_TYPES = ['audio/wav', 'audio/x-wav', 'audio/wave'] as const;

export type AiSource = 'gemini' | 'local';

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export interface VideoToKitPad {
  /** Pad slot within the bank, 0..15 (0 = bottom-left Pad 1). Unique within a kit. */
  index: number;
  name: string;
  shortLabel: string;
  /** Slice region of the source audio, normalized 0..1 (`startNorm` 0..0.95, `endNorm` 0.05..1). */
  startNorm: number;
  endNorm: number;
  /** -12..12 */
  pitchSemitones: number;
  /** 50..2500 ms */
  decayMs: number;
  /** 120..18000 Hz */
  cutoffHz: number;
  /** 0..1.4 */
  gain: number;
  /** -1..1 */
  pan: number;
  /** Source-media time (s) of the most representative frame for this slice; used for thumbnails. */
  frameTimeSec?: number;
  /** Tiny (<= 32 KB) image data URL, only kept when `isSafeThumbnailDataUrl`. */
  thumbnailDataUrl?: string;
}

/** One row of the optional starter beat: pad slot + active 16th-note steps (0..15). */
export interface VideoToKitPatternRow {
  padIndex: number;
  steps: number[];
}

export interface VideoToKitResult {
  source: AiSource;
  title: string;
  summary: string;
  /** Optional detected tempo (40..240). */
  bpm?: number;
  pads: VideoToKitPad[];
  starterPattern?: VideoToKitPatternRow[];
}

export interface MixAssistTrackInfo {
  id: string;
  name: string;
  kind: TrackKind;
  gain?: number;
  pan?: number;
  eqLowDb?: number;
  eqMidDb?: number;
  eqHighDb?: number;
}

export interface MixAssistTrackRecommendation {
  /** Timeline track id this recommendation applies to. */
  trackId: string;
  trackName: string;
  /** 0..1.4 */
  gain: number;
  /** -1..1 */
  pan: number;
  /** -12..12 dB, low shelf @ 120 Hz */
  eqLowDb: number;
  /** -12..12 dB, peaking @ 1 kHz */
  eqMidDb: number;
  /** -12..12 dB, high shelf @ 8 kHz */
  eqHighDb: number;
  /** Optional aux sends 0..1. */
  reverbSend?: number;
  delaySend?: number;
  reason: string;
}

export interface MixAssistResult {
  source: AiSource;
  summary: string;
  tracks: MixAssistTrackRecommendation[];
}

export interface AudioToMidiNote {
  /** MIDI note number 24..108 */
  pitch: number;
  /** Beats (quarter notes) from the start of the audio, >= 0. */
  startBeat: number;
  /** Beats, 0.0625..16. */
  duration: number;
  /** 0.1..1 */
  velocity: number;
}

export interface AudioToMidiResult {
  source: AiSource;
  summary: string;
  /** Tempo the beat positions were computed at (40..240). */
  bpm: number;
  notes: AudioToMidiNote[];
}

/* ------------------------------------------------------------------ */
/* Primitive helpers                                                   */
/* ------------------------------------------------------------------ */

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function toFinite(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function num(v: unknown, lo: number, hi: number, fallback: number): number {
  const n = toFinite(v);
  return n === null ? clamp(fallback, lo, hi) : clamp(n, lo, hi);
}

function optNum(v: unknown, lo: number, hi: number): number | undefined {
  const n = toFinite(v);
  return n === null ? undefined : clamp(n, lo, hi);
}

function round(v: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** Strips control characters and clamps length. */
function cleanText(v: unknown, fallback: string, max: number): string {
  if (typeof v !== 'string') return fallback;
  // eslint-disable-next-line no-control-regex
  const t = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : fallback;
}

/* ------------------------------------------------------------------ */
/* Thumbnail validation                                                */
/* ------------------------------------------------------------------ */

const THUMBNAIL_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export function isSafeThumbnailDataUrl(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_THUMBNAIL_CHARS && THUMBNAIL_RE.test(value);
}

/* ------------------------------------------------------------------ */
/* Video -> Kit sanitizer                                              */
/* ------------------------------------------------------------------ */

export function sanitizeVideoToKitPad(raw: unknown, fallbackIndex: number): VideoToKitPad | null {
  if (!isRecord(raw)) return null;
  const startNorm = num(raw.startNorm, 0, 0.95, 0);
  let endNorm = num(raw.endNorm, 0.05, 1, 1);
  if (endNorm <= startNorm) endNorm = Math.min(1, startNorm + 0.05);
  const index = Math.round(num(raw.index, 0, MAX_KIT_PADS - 1, fallbackIndex));
  const name = cleanText(raw.name, `Slice ${index + 1}`, 40);
  const pad: VideoToKitPad = {
    index,
    name,
    shortLabel: cleanText(raw.shortLabel, name, 8).slice(0, 8),
    startNorm: round(startNorm, 5),
    endNorm: round(endNorm, 5),
    pitchSemitones: round(num(raw.pitchSemitones, -12, 12, 0), 2),
    decayMs: Math.round(num(raw.decayMs, 50, 2500, 400)),
    cutoffHz: Math.round(num(raw.cutoffHz, 120, 18000, 12000)),
    gain: round(num(raw.gain, 0, 1.4, 0.9), 3),
    pan: round(num(raw.pan, -1, 1, 0), 3),
  };
  const frameTimeSec = optNum(raw.frameTimeSec, 0, 36000);
  if (frameTimeSec !== undefined) pad.frameTimeSec = round(frameTimeSec, 3);
  if (isSafeThumbnailDataUrl(raw.thumbnailDataUrl)) pad.thumbnailDataUrl = raw.thumbnailDataUrl;
  return pad;
}

function sanitizeStarterPattern(raw: unknown, usedIndexes: ReadonlySet<number>): VideoToKitPatternRow[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const rows: VideoToKitPatternRow[] = [];
  const seen = new Set<number>();
  for (const r of raw) {
    if (!isRecord(r) || !Array.isArray(r.steps)) continue;
    const padIndex = toFinite(r.padIndex);
    if (padIndex === null) continue;
    const idx = Math.round(padIndex);
    if (!usedIndexes.has(idx) || seen.has(idx)) continue;
    const steps = new Set<number>();
    for (const s of r.steps) {
      const n = toFinite(s);
      if (n !== null && n >= 0 && n <= 15) steps.add(Math.round(n));
    }
    if (steps.size === 0) continue;
    seen.add(idx);
    rows.push({ padIndex: idx, steps: [...steps].sort((a, b) => a - b) });
    if (rows.length >= MAX_KIT_PADS) break;
  }
  return rows.length > 0 ? rows : undefined;
}

/** Clamps an untrusted kit payload; at most 16 pads, unique pad indexes. */
export function sanitizeVideoToKitResult(raw: unknown, source: AiSource = 'gemini'): VideoToKitResult {
  const obj = isRecord(raw) ? raw : {};
  const rawPads = Array.isArray(obj.pads) ? obj.pads : [];
  const pads: VideoToKitPad[] = [];
  const used = new Set<number>();
  for (let i = 0; i < rawPads.length && pads.length < MAX_KIT_PADS; i++) {
    const pad = sanitizeVideoToKitPad(rawPads[i], pads.length);
    if (!pad) continue;
    if (used.has(pad.index)) {
      let free = 0;
      while (free < MAX_KIT_PADS && used.has(free)) free++;
      if (free >= MAX_KIT_PADS) break;
      pad.index = free;
    }
    used.add(pad.index);
    pads.push(pad);
  }
  pads.sort((a, b) => a.index - b.index);
  const result: VideoToKitResult = {
    source,
    title: cleanText(obj.title, 'Video Kit', 60),
    summary: cleanText(obj.summary, '', 400),
    pads,
  };
  const bpm = optNum(obj.bpm, 40, 240);
  if (bpm !== undefined) result.bpm = round(bpm, 1);
  const pattern = sanitizeStarterPattern(obj.starterPattern, used);
  if (pattern) result.starterPattern = pattern;
  return result;
}

/* ------------------------------------------------------------------ */
/* Mix assist sanitizer                                                */
/* ------------------------------------------------------------------ */

export function sanitizeMixAssistTrack(raw: unknown): MixAssistTrackRecommendation | null {
  if (!isRecord(raw)) return null;
  const trackId = cleanText(raw.trackId, '', 80);
  if (!trackId) return null;
  const rec: MixAssistTrackRecommendation = {
    trackId,
    trackName: cleanText(raw.trackName, trackId, 60),
    gain: round(num(raw.gain, 0, 1.4, 0.9), 3),
    pan: round(num(raw.pan, -1, 1, 0), 3),
    eqLowDb: round(num(raw.eqLowDb, -12, 12, 0), 1),
    eqMidDb: round(num(raw.eqMidDb, -12, 12, 0), 1),
    eqHighDb: round(num(raw.eqHighDb, -12, 12, 0), 1),
    reason: cleanText(raw.reason, '', 240),
  };
  const reverbSend = optNum(raw.reverbSend, 0, 1);
  if (reverbSend !== undefined) rec.reverbSend = round(reverbSend, 3);
  const delaySend = optNum(raw.delaySend, 0, 1);
  if (delaySend !== undefined) rec.delaySend = round(delaySend, 3);
  return rec;
}

/**
 * Clamps an untrusted mix recommendation. When `validTrackIds` is given, recommendations for unknown
 * tracks are dropped; each track appears at most once.
 */
export function sanitizeMixAssistResult(
  raw: unknown,
  source: AiSource = 'gemini',
  validTrackIds?: ReadonlySet<string>
): MixAssistResult {
  const obj = isRecord(raw) ? raw : {};
  const rawTracks = Array.isArray(obj.tracks) ? obj.tracks : [];
  const tracks: MixAssistTrackRecommendation[] = [];
  const seen = new Set<string>();
  for (const r of rawTracks) {
    if (tracks.length >= MAX_MIX_TRACKS) break;
    const rec = sanitizeMixAssistTrack(r);
    if (!rec || seen.has(rec.trackId)) continue;
    if (validTrackIds && !validTrackIds.has(rec.trackId)) continue;
    seen.add(rec.trackId);
    tracks.push(rec);
  }
  return { source, summary: cleanText(obj.summary, '', 600), tracks };
}

/* ------------------------------------------------------------------ */
/* Audio -> MIDI sanitizer                                             */
/* ------------------------------------------------------------------ */

export function sanitizeAudioToMidiNote(raw: unknown): AudioToMidiNote | null {
  if (!isRecord(raw)) return null;
  const pitch = toFinite(raw.pitch);
  const startBeat = toFinite(raw.startBeat);
  if (pitch === null || startBeat === null) return null;
  return {
    pitch: Math.round(clamp(pitch, 24, 108)),
    startBeat: round(Math.max(0, startBeat), 4),
    duration: round(num(raw.duration, 0.0625, 16, 0.25), 4),
    velocity: round(num(raw.velocity, 0.1, 1, 0.8), 3),
  };
}

/** Clamps an untrusted transcription: max 512 notes, sorted by start time then pitch. */
export function sanitizeAudioToMidiResult(raw: unknown, source: AiSource = 'gemini'): AudioToMidiResult {
  const obj = isRecord(raw) ? raw : {};
  const rawNotes = Array.isArray(obj.notes) ? obj.notes : [];
  const notes: AudioToMidiNote[] = [];
  for (const r of rawNotes) {
    const n = sanitizeAudioToMidiNote(r);
    if (n) notes.push(n);
  }
  notes.sort((a, b) => a.startBeat - b.startBeat || a.pitch - b.pitch);
  return {
    source,
    summary: cleanText(obj.summary, '', 400),
    bpm: round(num(obj.bpm, 40, 240, 120), 1),
    notes: notes.slice(0, MAX_EXTRACTED_NOTES),
  };
}

/* ------------------------------------------------------------------ */
/* WAV decoding (server-side validation & local fallbacks)             */
/* ------------------------------------------------------------------ */

export interface DecodedWav {
  /** Mono mix-down, -1..1 */
  samples: Float32Array;
  sampleRate: number;
  channels: number;
  durationSec: number;
}

/** Decodes PCM 8/16/24/32-bit and IEEE float32 RIFF/WAVE into a mono Float32Array. Returns null if unsupported. */
export function decodeWavToMono(bytes: Uint8Array): DecodedWav | null {
  if (bytes.length < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;

  let fmt: { format: number; channels: number; sampleRate: number; bits: number } | null = null;
  let dataStart = -1;
  let dataLen = 0;
  let pos = 12;
  while (pos + 8 <= bytes.length) {
    const id = tag(pos);
    let size = view.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === 'fmt ' && body + 16 <= bytes.length) {
      let format = view.getUint16(body, true);
      if (format === 0xfffe && size >= 26 && body + 26 <= bytes.length) format = view.getUint16(body + 24, true);
      fmt = {
        format,
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      dataStart = body;
      if (body + size > bytes.length) size = bytes.length - body;
      dataLen = size;
      break;
    }
    pos = body + size + (size % 2);
  }
  if (!fmt || dataStart < 0) return null;
  const { format, channels, sampleRate, bits } = fmt;
  if (channels < 1 || channels > 8 || !(sampleRate >= 3000 && sampleRate <= 384000)) return null;
  const isFloat = format === 3 && bits === 32;
  const isPcm = format === 1 && (bits === 8 || bits === 16 || bits === 24 || bits === 32);
  if (!isFloat && !isPcm) return null;

  const bytesPer = bits / 8;
  const frames = Math.floor(dataLen / (bytesPer * channels));
  if (frames <= 0) return null;
  const samples = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let acc = 0;
    for (let c = 0; c < channels; c++) {
      const o = dataStart + (f * channels + c) * bytesPer;
      let v: number;
      if (isFloat) v = view.getFloat32(o, true);
      else if (bits === 16) v = view.getInt16(o, true) / 32768;
      else if (bits === 8) v = (bytes[o] - 128) / 128;
      else if (bits === 24) {
        let i = bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16);
        if (i & 0x800000) i |= ~0xffffff;
        v = i / 8388608;
      } else v = view.getInt32(o, true) / 2147483648;
      acc += Number.isFinite(v) ? v : 0;
    }
    samples[f] = acc / channels;
  }
  return { samples, sampleRate, channels, durationSec: frames / sampleRate };
}

/* ------------------------------------------------------------------ */
/* Shared DSP helpers                                                  */
/* ------------------------------------------------------------------ */

function onePoleCoef(cutoffHz: number, sampleRate: number): number {
  return 1 - Math.exp((-2 * Math.PI * cutoffHz) / sampleRate);
}

export interface BandBalance {
  rms: number;
  peak: number;
  /** Energy ratios (sum ~= 1): below 200 Hz, 200 Hz..4 kHz, above 4 kHz. */
  low: number;
  mid: number;
  high: number;
}

/** Cheap deterministic 3-band energy split using cascaded one-pole filters. */
export function analyzeBandBalance(samples: Float32Array, sampleRate: number): BandBalance {
  const n = samples.length;
  if (n === 0 || !(sampleRate > 0)) return { rms: 0, peak: 0, low: 0, mid: 0, high: 0 };
  const aLow = onePoleCoef(200, sampleRate);
  const aHigh = onePoleCoef(4000, sampleRate);
  let lp1 = 0;
  let lp2 = 0;
  let eAll = 0;
  let eLow = 0;
  let eHigh = 0;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const x = Number.isFinite(samples[i]) ? samples[i] : 0;
    const ax = Math.abs(x);
    if (ax > peak) peak = ax;
    lp1 += aLow * (x - lp1);
    lp2 += aHigh * (x - lp2);
    const hi = x - lp2;
    eAll += x * x;
    eLow += lp1 * lp1;
    eHigh += hi * hi;
  }
  const total = eLow + eHigh + Math.max(0, eAll - eLow - eHigh);
  const low = total > 0 ? eLow / total : 0;
  const high = total > 0 ? eHigh / total : 0;
  return { rms: Math.sqrt(eAll / n), peak, low, mid: Math.max(0, 1 - low - high), high };
}

/** Averages `factor` neighbouring samples (crude anti-alias decimation). */
function decimate(samples: Float32Array, factor: number): Float32Array {
  if (factor <= 1) return samples;
  const out = new Float32Array(Math.floor(samples.length / factor));
  for (let i = 0; i < out.length; i++) {
    let acc = 0;
    for (let k = 0; k < factor; k++) acc += samples[i * factor + k];
    out[i] = acc / factor;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Local fallback: video soundtrack -> kit                             */
/* ------------------------------------------------------------------ */

export interface AnalyzeVideoAudioOptions {
  /** Maximum pads to produce (1..16). */
  maxPads?: number;
  /** Optional title (e.g. the file name). */
  title?: string;
}

type SliceCategory = 'low' | 'mid' | 'high';
const CATEGORY_NAMES: Record<SliceCategory, string> = { low: 'Thud', mid: 'Hit', high: 'Tick' };

/**
 * Deterministic transient-slicing of a video's audio track into up to 16 pads. No network, no randomness:
 * the same samples always yield the same kit.
 */
export function analyzeVideoAudioLocally(
  samples: Float32Array,
  sampleRate: number,
  options: AnalyzeVideoAudioOptions = {}
): VideoToKitResult {
  const maxPads = Math.round(clamp(options.maxPads ?? MAX_KIT_PADS, 1, MAX_KIT_PADS));
  const title = cleanText(options.title, 'Video Kit', 60);
  const duration = sampleRate > 0 ? samples.length / sampleRate : 0;
  if (!(duration > 0.02)) {
    return { source: 'local', title, summary: 'No usable audio found in the clip.', pads: [] };
  }

  // 10 ms energy envelope -> positive flux onsets.
  const hop = Math.max(16, Math.round(sampleRate * 0.01));
  const frames = Math.floor(samples.length / hop);
  const env = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let e = 0;
    for (let i = 0; i < hop; i++) {
      const v = samples[f * hop + i];
      if (Number.isFinite(v)) e += v * v;
    }
    env[f] = Math.sqrt(e / hop);
  }
  let maxEnv = 0;
  for (let f = 0; f < frames; f++) if (env[f] > maxEnv) maxEnv = env[f];

  const candidates: { frame: number; strength: number }[] = [];
  if (maxEnv > 1e-4) {
    const minGap = Math.max(1, Math.round(0.08 / 0.01));
    for (let f = 1; f < frames; f++) {
      const prev = Math.max(env[f - 1], env[Math.max(0, f - 2)]);
      const flux = env[f] - prev;
      if (flux > maxEnv * 0.12 && env[f] >= env[Math.min(frames - 1, f + 1)] * 0.5) {
        const last = candidates[candidates.length - 1];
        if (last && f - last.frame < minGap) {
          if (flux > last.strength) candidates[candidates.length - 1] = { frame: f, strength: flux };
        } else {
          candidates.push({ frame: f, strength: flux });
        }
      }
    }
  }

  let onsets: number[]; // frames
  if (candidates.length === 0) {
    // Flat / ambient audio: evenly spaced slices.
    const count = Math.min(maxPads, 8);
    onsets = Array.from({ length: count }, (_, i) => Math.floor((i * frames) / count));
  } else {
    onsets = candidates
      .slice()
      .sort((a, b) => b.strength - a.strength || a.frame - b.frame)
      .slice(0, maxPads)
      .map((c) => c.frame)
      .sort((a, b) => a - b);
  }

  const pads: VideoToKitPad[] = [];
  const categories: SliceCategory[] = [];
  const counters: Record<SliceCategory, number> = { low: 0, mid: 0, high: 0 };
  for (let i = 0; i < onsets.length; i++) {
    const startSample = onsets[i] * hop;
    const nextSample = i + 1 < onsets.length ? onsets[i + 1] * hop : samples.length;
    const maxLen = Math.round(sampleRate * 1.5);
    const endSample = Math.min(nextSample, startSample + maxLen, samples.length);
    const slice = samples.subarray(startSample, Math.max(startSample + hop, endSample));
    const bands = analyzeBandBalance(slice, sampleRate);
    const category: SliceCategory =
      bands.low > 0.5 ? 'low' : bands.high > 0.35 ? 'high' : 'mid';
    counters[category] += 1;
    categories.push(category);
    const sliceSec = slice.length / sampleRate;
    const startNorm = startSample / samples.length;
    const endNorm = Math.max(startNorm + 0.05, endSample / samples.length);
    const gain = bands.peak > 0 ? clamp(0.85 / bands.peak, 0.5, 1.2) : 0.9;
    const cutoff = category === 'low' ? 3000 : category === 'mid' ? 9000 : 16000;
    const pad = sanitizeVideoToKitPad(
      {
        index: i,
        name: `${CATEGORY_NAMES[category]} ${counters[category]}`,
        shortLabel: `${CATEGORY_NAMES[category].slice(0, 3)}${counters[category]}`,
        startNorm,
        endNorm,
        pitchSemitones: 0,
        decayMs: Math.round(sliceSec * 1000 * 0.9),
        cutoffHz: cutoff,
        gain,
        pan: 0,
        frameTimeSec: startSample / sampleRate,
      },
      i
    );
    if (pad) pads.push(pad);
  }

  // Starter beat: lows on the downbeats, highs on the off-beats, mids on the "and" of 2/4.
  const rowSteps: Record<SliceCategory, number[]> = { low: [0, 8], mid: [4, 12], high: [2, 6, 10, 14] };
  const starterPattern: VideoToKitPatternRow[] = [];
  const firstByCategory = new Map<SliceCategory, number>();
  pads.forEach((p, i) => {
    const c = categories[i];
    if (!firstByCategory.has(c)) firstByCategory.set(c, p.index);
  });
  for (const c of ['low', 'mid', 'high'] as const) {
    const padIndex = firstByCategory.get(c);
    if (padIndex !== undefined) starterPattern.push({ padIndex, steps: rowSteps[c] });
  }

  const result: VideoToKitResult = {
    source: 'local',
    title,
    summary: `Local DSP found ${pads.length} transient slice${pads.length === 1 ? '' : 's'} in ${duration.toFixed(1)}s of audio.`,
    pads,
  };
  if (starterPattern.length > 0) result.starterPattern = starterPattern;
  return result;
}

/* ------------------------------------------------------------------ */
/* Local fallback: mix analysis                                        */
/* ------------------------------------------------------------------ */

export interface AnalyzeMixInput {
  tracks: MixAssistTrackInfo[];
  /** Mono bounced loop (optional; without it only track-role heuristics are used). */
  loop?: { samples: Float32Array; sampleRate: number };
}

const ROLE_PRESETS: Record<TrackKind, { gain: number; pan: number; low: number; mid: number; high: number; reverb: number; reason: string }> = {
  drums: { gain: 0.95, pan: 0, low: 1, mid: 0, high: 1.5, reverb: 0.08, reason: 'Drums anchor the mix: centered with a touch of punch and air.' },
  bass: { gain: 0.95, pan: 0, low: 1.5, mid: -1, high: -4, reverb: 0, reason: 'Bass stays centered; roll off highs so it does not fight the lead.' },
  chords: { gain: 0.8, pan: -0.25, low: -3, mid: -1, high: 0.5, reverb: 0.2, reason: 'Chords sit left with the lows trimmed to leave room for bass and kick.' },
  keys: { gain: 0.8, pan: 0.2, low: -2, mid: 0, high: 1, reverb: 0.15, reason: 'Keys sit slightly right with lows trimmed.' },
  pads: { gain: 0.7, pan: -0.15, low: -4, mid: -2, high: 1.5, reverb: 0.3, reason: 'Pads are tucked back: less low-mids, more air and space.' },
  arp: { gain: 0.75, pan: 0.35, low: -4, mid: 0.5, high: 2, reverb: 0.15, reason: 'Arps are panned right and brightened so they cut through without clutter.' },
  audio: { gain: 0.85, pan: 0, low: -1.5, mid: 0, high: 0.5, reverb: 0.1, reason: 'Audio take: gentle low cut to keep the bottom end clean.' },
};

/**
 * Deterministic mix suggestions from track roles plus (optionally) the bounced loop's tonal balance and
 * headroom. Same input -> same output.
 */
export function analyzeMixLocally(input: AnalyzeMixInput): MixAssistResult {
  const tracks = input.tracks.slice(0, MAX_MIX_TRACKS);
  const balance = input.loop ? analyzeBandBalance(input.loop.samples, input.loop.sampleRate) : null;

  let lowShift = 0;
  let highShift = 0;
  let gainScale = 1;
  const notes: string[] = [];
  if (balance && balance.rms > 1e-5) {
    if (balance.low > 0.6) {
      lowShift = -2;
      notes.push('The mix is bass-heavy, so low shelves are trimmed.');
    } else if (balance.low < 0.12) {
      lowShift = 1.5;
      notes.push('The mix is thin in the low end, so low shelves are lifted.');
    }
    if (balance.high < 0.03) {
      highShift = 2;
      notes.push('The top end is dull, so high shelves are lifted.');
    } else if (balance.high > 0.3) {
      highShift = -2;
      notes.push('The top end is harsh, so high shelves are softened.');
    }
    if (balance.peak > 0.98) {
      gainScale = 0.85;
      notes.push('The loop peaks at full scale, so levels are pulled down for headroom.');
    } else if (balance.peak < 0.3) {
      gainScale = 1.15;
      notes.push('The loop is quiet, so levels are raised.');
    }
  } else if (input.loop) {
    notes.push('The bounced loop is silent; using role-based defaults.');
  }

  const out: MixAssistTrackRecommendation[] = [];
  let panToggle = 1;
  for (const t of tracks) {
    const preset = ROLE_PRESETS[t.kind] ?? ROLE_PRESETS.audio;
    // Alternate hard-to-place audio/keys tracks deterministically left/right.
    let pan = preset.pan;
    if ((t.kind === 'audio' || t.kind === 'keys') && pan !== 0) {
      pan = Math.abs(pan) * panToggle;
      panToggle *= -1;
    }
    const rec = sanitizeMixAssistTrack({
      trackId: t.id,
      trackName: t.name,
      gain: preset.gain * gainScale,
      pan,
      eqLowDb: preset.low + (t.kind === 'bass' || t.kind === 'drums' ? Math.min(0, lowShift) * 0.5 + Math.max(0, lowShift) : lowShift),
      eqMidDb: preset.mid,
      eqHighDb: preset.high + highShift,
      reverbSend: preset.reverb,
      reason: preset.reason,
    });
    if (rec && !out.some((r) => r.trackId === rec.trackId)) out.push(rec);
  }

  const summary =
    (out.length === 0 ? 'No timeline tracks to mix.' : `Local DSP balanced ${out.length} track${out.length === 1 ? '' : 's'} by role.`) +
    (notes.length > 0 ? ` ${notes.join(' ')}` : '');
  return { source: 'local', summary: cleanText(summary, '', 600), tracks: out };
}

/* ------------------------------------------------------------------ */
/* Local fallback: audio -> MIDI (monophonic YIN)                      */
/* ------------------------------------------------------------------ */

export interface ExtractMidiOptions {
  /** Tempo used to convert seconds to beats (default 120). */
  bpm?: number;
  maxNotes?: number;
  /** Analysis is capped at this many seconds of audio (default 60). */
  maxSeconds?: number;
}

/**
 * Monophonic pitch tracker built on `detectSampleRootNote` (YIN). Silence and unpitched frames are rests;
 * consecutive frames of one pitch merge into a note; sharp level rises re-trigger repeated notes.
 */
export function extractMidiLocally(
  samples: Float32Array,
  sampleRate: number,
  options: ExtractMidiOptions = {}
): AudioToMidiResult {
  const bpm = round(num(options.bpm, 40, 240, 120), 1);
  const maxNotes = Math.round(clamp(options.maxNotes ?? MAX_EXTRACTED_NOTES, 1, MAX_EXTRACTED_NOTES));
  const maxSeconds = clamp(options.maxSeconds ?? 60, 1, 600);
  if (!(sampleRate > 0) || samples.length === 0) {
    return { source: 'local', summary: 'No audio to analyse.', bpm, notes: [] };
  }

  const factor = Math.max(1, Math.floor(sampleRate / 24000));
  const capped = samples.subarray(0, Math.min(samples.length, Math.floor(maxSeconds * sampleRate)));
  const x = decimate(capped, factor);
  const sr = sampleRate / factor;

  const FRAME = 2048;
  const HOP = 1024;
  const frameCount = x.length >= FRAME ? Math.floor((x.length - FRAME) / HOP) + 1 : 0;
  if (frameCount === 0) return { source: 'local', summary: 'Audio too short to analyse.', bpm, notes: [] };

  let globalPeak = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    if (a > globalPeak) globalPeak = a;
  }
  if (globalPeak < 0.005) return { source: 'local', summary: 'Audio is silent.', bpm, notes: [] };

  const pitches = new Int16Array(frameCount).fill(-1);
  const rmsArr = new Float32Array(frameCount);
  let maxRms = 0;
  for (let f = 0; f < frameCount; f++) {
    const start = f * HOP;
    let e = 0;
    for (let i = 0; i < FRAME; i++) e += x[start + i] * x[start + i];
    const rms = Math.sqrt(e / FRAME);
    rmsArr[f] = rms;
    if (rms > maxRms) maxRms = rms;
  }
  const gate = Math.max(0.004, maxRms * 0.08);
  for (let f = 0; f < frameCount; f++) {
    if (rmsArr[f] < gate) continue;
    const det = detectSampleRootNote(x.subarray(f * HOP, f * HOP + FRAME), sr);
    if (det) pitches[f] = det.midi;
  }
  // Median-style despeckle: an isolated odd frame between two identical neighbours takes their pitch.
  for (let f = 1; f < frameCount - 1; f++) {
    if (pitches[f - 1] === pitches[f + 1] && pitches[f] !== pitches[f - 1]) pitches[f] = pitches[f - 1];
  }

  interface Run { pitch: number; start: number; end: number; peakRms: number }
  const runs: Run[] = [];
  let cur: Run | null = null;
  for (let f = 0; f < frameCount; f++) {
    const p = pitches[f];
    if (p < 0) {
      if (cur) runs.push(cur);
      cur = null;
      continue;
    }
    const retrigger = cur !== null && cur.pitch === p && rmsArr[f] > rmsArr[f - 1] * 1.8 && rmsArr[f] > gate * 2;
    if (cur && cur.pitch === p && !retrigger) {
      cur.end = f + 1;
      if (rmsArr[f] > cur.peakRms) cur.peakRms = rmsArr[f];
    } else {
      if (cur) runs.push(cur);
      cur = { pitch: p, start: f, end: f + 1, peakRms: rmsArr[f] };
    }
  }
  if (cur) runs.push(cur);

  const secPerFrame = HOP / sr;
  const beatsPerSec = bpm / 60;
  const notes: AudioToMidiNote[] = [];
  for (const r of runs) {
    if (r.end - r.start < 2) continue; // < ~2 hops: too short to be a real note
    const startSec = r.start * secPerFrame;
    const durSec = (r.end - r.start) * secPerFrame + (FRAME - HOP) / sr / 2;
    const note = sanitizeAudioToMidiNote({
      pitch: r.pitch,
      startBeat: startSec * beatsPerSec,
      duration: durSec * beatsPerSec,
      velocity: 0.35 + 0.65 * (maxRms > 0 ? r.peakRms / maxRms : 1),
    });
    if (note) notes.push(note);
    if (notes.length >= maxNotes) break;
  }

  return {
    source: 'local',
    summary: notes.length === 0 ? 'No pitched notes detected.' : `Local YIN tracker found ${notes.length} note${notes.length === 1 ? '' : 's'}.`,
    bpm,
    notes,
  };
}

/* ------------------------------------------------------------------ */
/* Extracted MIDI -> timeline track + clip                             */
/* ------------------------------------------------------------------ */

export interface BuildExtractedTrackOptions {
  name?: string;
  /** 'synth' (default) or any Harmony Lab melodic `InstrumentId` (e.g. a keygroup/keys sound). */
  instrument?: InstrumentId | 'synth';
  /** Timeline tick where the clip begins (default 0). */
  startTick?: number;
  color?: PadAccentColor;
  /** Zero-based MIDI channels already used by other tracks (the new one avoids them and 9). */
  usedMidiChannels?: Iterable<number>;
  /** Clip display name. */
  clipName?: string;
}

export interface ExtractedMidiTimelineParts {
  track: TimelineTrack;
  /** The generated MIDI clip (a `TimelineClip` with `clipType: 'midi'`) on `track`. */
  clip: TimelineClip;
}

/** Builds a 480 PPQ keys track + one MIDI clip holding every extracted note. */
export function buildTimelineTrackFromExtractedMidi(
  result: Pick<AudioToMidiResult, 'notes'> & Partial<Pick<AudioToMidiResult, 'bpm'>>,
  options: BuildExtractedTrackOptions = {}
): ExtractedMidiTimelineParts {
  const used = new Set<number>(options.usedMidiChannels ?? []);
  let channel = 0;
  while ((used.has(channel) || channel === 9) && channel < 15) channel++;
  if (used.has(channel) || channel === 9) channel = 0;

  const trackId = createUniqueId('trk');
  const clipId = createUniqueId('clip');
  const startTick = Math.max(0, Math.round(options.startTick ?? 0));
  const name = cleanText(options.name, 'Extracted MIDI', 60);

  const track: TimelineTrack = {
    id: trackId,
    name,
    kind: 'keys',
    color: options.color ?? 'violet',
    inputSource: 'keys',
    armed: false,
    monitor: true,
    muted: false,
    solo: false,
    gain: 0.9,
    pan: 0,
    reverbSend: 0.15,
    delaySend: 0.08,
    instrument: options.instrument ?? 'synth',
    midiChannel: channel,
    midiProgram: 0,
  };

  const clean: AudioToMidiNote[] = [];
  for (const n of result.notes) {
    const s = sanitizeAudioToMidiNote(n);
    if (s) clean.push(s);
    if (clean.length >= MAX_EXTRACTED_NOTES) break;
  }
  clean.sort((a, b) => a.startBeat - b.startBeat || a.pitch - b.pitch);

  let endTick = 0;
  const notes: RecordedMidiNote[] = clean.map((n) => {
    const tick = Math.round(n.startBeat * TICKS_PER_QUARTER);
    const dur = Math.max(1, Math.round(n.duration * TICKS_PER_QUARTER));
    endTick = Math.max(endTick, tick + dur);
    return {
      id: createUniqueId('nt'),
      midi: n.pitch,
      rawStartTick: tick,
      startTick: tick,
      durationTicks: dur,
      velocity: n.velocity,
      channel,
    };
  });

  const lengthTicks = Math.max(TICKS_PER_BAR, Math.ceil(endTick / TICKS_PER_BAR) * TICKS_PER_BAR);
  const clip: TimelineClip = {
    id: clipId,
    trackId,
    name: cleanText(options.clipName, name, 60),
    clipType: 'midi',
    sourceRevision: 1,
    startTick,
    sourceOffsetTicks: 0,
    lengthTicks,
    gain: 1,
    muted: false,
    loop: false,
    loopLengthTicks: lengthTicks,
    quantizeGridTicks: 0,
    notes,
  };
  return { track, clip };
}
