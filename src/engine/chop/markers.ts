import type { AudioSample, BpmGridParams, SliceMarker } from './types';
import { MAX_SLICES } from './types';

/** Clamp trim to the invariant 0 <= start < end <= totalFrames (returns a new object). */
export function clampTrim(sample: AudioSample, start: number, end: number): AudioSample {
  const total = sample.totalFrames;
  let s = Math.round(Number.isFinite(start) ? start : 0);
  let e = Math.round(Number.isFinite(end) ? end : total);
  s = Math.max(0, Math.min(s, total - 1));
  e = Math.max(s + 1, Math.min(e, total));
  if (e > total) {
    e = total;
    s = Math.max(0, e - 1);
  }
  return { ...sample, channels: sample.channels.slice(), trimStartFrame: s, trimEndFrame: e };
}

/** Sort, clamp into [trimStart, trimEnd], drop zero-length / overlapping, cap at MAX_SLICES. */
export function normalizeMarkers(markers: SliceMarker[], trimStart: number, trimEnd: number): SliceMarker[] {
  const sorted = markers
    .map((m) => ({
      id: m.id,
      startFrame: Math.min(trimEnd, Math.max(trimStart, Math.round(m.startFrame))),
      endFrame: Math.min(trimEnd, Math.max(trimStart, Math.round(m.endFrame))),
    }))
    .filter((m) => m.endFrame > m.startFrame)
    .sort((a, b) => a.startFrame - b.startFrame || a.endFrame - b.endFrame);
  const out: SliceMarker[] = [];
  let prevEnd = trimStart;
  for (const m of sorted) {
    if (out.length >= MAX_SLICES) break;
    const start = Math.max(m.startFrame, prevEnd);
    if (m.endFrame <= start) continue;
    out.push({ id: m.id, startFrame: start, endFrame: m.endFrame });
    prevEnd = m.endFrame;
  }
  return out;
}

/** Build contiguous slices from boundary frames (start boundary implied at trimStart, end at trimEnd). */
export function slicesFromBoundaries(boundaries: number[], trimStart: number, trimEnd: number): SliceMarker[] {
  const inner = Array.from(
    new Set(boundaries.map((b) => Math.round(b)).filter((b) => b > trimStart && b < trimEnd)),
  ).sort((a, b) => a - b);
  const pts = [trimStart, ...inner, trimEnd];
  const out: SliceMarker[] = [];
  for (let i = 0; i < pts.length - 1 && out.length < MAX_SLICES; i++) {
    out.push({ id: makeId('slice'), startFrame: pts[i], endFrame: pts[i + 1] });
  }
  if (out.length === MAX_SLICES) out[out.length - 1].endFrame = trimEnd;
  return out;
}

/** Inner boundaries of a contiguous slice list (the start frames of slices 1..n-1). */
export function boundariesFromSlices(slices: SliceMarker[]): number[] {
  return slices.slice(1).map((s) => s.startFrame);
}

/** Insert a slice boundary at frame (splits the slice containing it). No-op if it lands on an existing boundary or outside. */
export function insertMarkerAt(slices: SliceMarker[], frame: number, trimStart: number, trimEnd: number): SliceMarker[] {
  const f = Math.round(frame);
  const base = slices.length === 0 ? [{ id: makeId('slice'), startFrame: trimStart, endFrame: trimEnd }] : slices;
  const copy = base.map((s) => ({ ...s }));
  if (f <= trimStart || f >= trimEnd || copy.length >= MAX_SLICES) return copy;
  if (copy.some((s) => s.startFrame === f || s.endFrame === f)) return copy;
  const idx = copy.findIndex((s) => f > s.startFrame && f < s.endFrame);
  if (idx < 0) return copy;
  const s = copy[idx];
  const right: SliceMarker = { id: makeId('slice'), startFrame: f, endFrame: s.endFrame };
  s.endFrame = f;
  copy.splice(idx + 1, 0, right);
  return copy;
}

/** Move the boundary between slice[i-1] and slice[i] (i >= 1) to frame, clamped between neighbours (min 1 frame each). */
export function moveBoundary(slices: SliceMarker[], sliceIndex: number, frame: number): SliceMarker[] {
  const copy = slices.map((s) => ({ ...s }));
  if (!Number.isInteger(sliceIndex) || sliceIndex < 1 || sliceIndex >= copy.length) return copy;
  const prev = copy[sliceIndex - 1];
  const cur = copy[sliceIndex];
  const lo = prev.startFrame + 1;
  const hi = cur.endFrame - 1;
  if (hi < lo) return copy;
  const f = Math.max(lo, Math.min(hi, Math.round(frame)));
  prev.endFrame = f;
  cur.startFrame = f;
  return copy;
}

/** Remove the boundary at the start of slice i (i >= 1), merging slice i into slice i-1. */
export function removeBoundary(slices: SliceMarker[], sliceIndex: number): SliceMarker[] {
  const copy = slices.map((s) => ({ ...s }));
  if (!Number.isInteger(sliceIndex) || sliceIndex < 1 || sliceIndex >= copy.length) return copy;
  copy[sliceIndex - 1].endFrame = copy[sliceIndex].endFrame;
  copy.splice(sliceIndex, 1);
  return copy;
}

/** Index of the slice containing frame, or -1. */
export function findSliceAt(slices: SliceMarker[], frame: number): number {
  return slices.findIndex((s) => frame >= s.startFrame && frame < s.endFrame);
}

function monoMix(channels: Float32Array[]): ArrayLike<number> {
  if (channels.length === 1) return channels[0];
  const len = channels[0].length;
  const out = new Float32Array(len);
  for (const ch of channels) for (let i = 0; i < len; i++) out[i] += ch[i];
  for (let i = 0; i < len; i++) out[i] /= channels.length;
  return out;
}

function snapOnMono(x: ArrayLike<number>, frame: number, windowFrames: number): number {
  const len = x.length;
  const ok = (i: number) => i >= 1 && i <= len - 1 && x[i - 1] * x[i] <= 0;
  for (let d = 0; d <= windowFrames; d++) {
    if (ok(frame - d)) return frame - d;
    if (d > 0 && ok(frame + d)) return frame + d;
  }
  return frame;
}

/** Nearest zero crossing (x[i-1]*x[i] <= 0, channel 0 or mono mix) within +/- windowFrames of frame; returns frame if none. */
export function snapToZeroCrossing(channels: Float32Array[], frame: number, windowFrames: number = 256): number {
  if (channels.length === 0 || channels[0].length === 0) return frame;
  return snapOnMono(monoMix(channels), frame, windowFrames);
}

/** Snap every inner boundary of the slice list to a zero crossing. */
export function snapAllToZeroCrossings(channels: Float32Array[], slices: SliceMarker[], windowFrames: number = 256): SliceMarker[] {
  const out = slices.map((s) => ({ ...s }));
  if (channels.length === 0 || channels[0].length === 0) return out;
  const x = monoMix(channels);
  for (let i = 1; i < out.length; i++) {
    let f = snapOnMono(x, out[i].startFrame, windowFrames);
    const lo = out[i - 1].startFrame + 1;
    const hi = out[i].endFrame - 1;
    f = Math.max(lo, Math.min(hi, f));
    out[i - 1].endFrame = f;
    out[i].startFrame = f;
  }
  return out;
}

/** Regions mode: N equal slices. start_k = trimStart + floor(k*L/N). */
export function chopRegions(trimStart: number, trimEnd: number, regions: number): SliceMarker[] {
  const L = trimEnd - trimStart;
  if (L <= 0) return [];
  let n = Math.round(Number.isFinite(regions) ? regions : 1);
  n = Math.max(1, Math.min(MAX_SLICES, n));
  if (L < n) n = L;
  const out: SliceMarker[] = [];
  for (let k = 0; k < n; k++) {
    out.push({
      id: makeId('slice'),
      startFrame: trimStart + Math.floor((k * L) / n),
      endFrame: k === n - 1 ? trimEnd : trimStart + Math.floor(((k + 1) * L) / n),
    });
  }
  return out;
}

/** BPM mode: N = bars * beatsPerBar * timeDivision/4 equal slices (capped at MAX_SLICES). */
export function chopBpmGrid(trimStart: number, trimEnd: number, params: BpmGridParams): SliceMarker[] {
  const n = Math.round(params.bars * params.beatsPerBar * (params.timeDivision / 4));
  return chopRegions(trimStart, trimEnd, Math.max(1, Math.min(MAX_SLICES, n || 1)));
}

let idCounter = 0;

/** Stable unique-ish id helper. */
export function makeId(prefix: string): string {
  idCounter++;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${idCounter}-${rand}`;
}
