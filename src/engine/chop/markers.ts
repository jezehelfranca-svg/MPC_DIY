// CONTRACT STUB — implemented by the engine task. Keep these exact signatures.
import type { AudioSample, BpmGridParams, SliceMarker } from './types';

/** Clamp trim to the invariant 0 <= start < end <= totalFrames (returns a new object). */
export function clampTrim(sample: AudioSample, start: number, end: number): AudioSample {
  throw new Error('not implemented');
}

/** Sort, clamp into [trimStart, trimEnd], drop zero-length / overlapping, cap at MAX_SLICES. */
export function normalizeMarkers(markers: SliceMarker[], trimStart: number, trimEnd: number): SliceMarker[] {
  throw new Error('not implemented');
}

/** Build contiguous slices from boundary frames (start boundary implied at trimStart, end at trimEnd). */
export function slicesFromBoundaries(boundaries: number[], trimStart: number, trimEnd: number): SliceMarker[] {
  throw new Error('not implemented');
}

/** Inner boundaries of a contiguous slice list (the start frames of slices 1..n-1). */
export function boundariesFromSlices(slices: SliceMarker[]): number[] {
  throw new Error('not implemented');
}

/** Insert a slice boundary at frame (splits the slice containing it). No-op if it lands on an existing boundary or outside. */
export function insertMarkerAt(slices: SliceMarker[], frame: number, trimStart: number, trimEnd: number): SliceMarker[] {
  throw new Error('not implemented');
}

/** Move the boundary between slice[i-1] and slice[i] (i >= 1) to frame, clamped between neighbours (min 1 frame each). */
export function moveBoundary(slices: SliceMarker[], sliceIndex: number, frame: number): SliceMarker[] {
  throw new Error('not implemented');
}

/** Remove the boundary at the start of slice i (i >= 1), merging slice i into slice i-1. */
export function removeBoundary(slices: SliceMarker[], sliceIndex: number): SliceMarker[] {
  throw new Error('not implemented');
}

/** Index of the slice containing frame, or -1. */
export function findSliceAt(slices: SliceMarker[], frame: number): number {
  throw new Error('not implemented');
}

/** Nearest zero crossing (x[i-1]*x[i] <= 0, channel 0 or mono mix) within +/- windowFrames of frame; returns frame if none. */
export function snapToZeroCrossing(channels: Float32Array[], frame: number, windowFrames?: number): number {
  throw new Error('not implemented');
}

/** Snap every inner boundary of the slice list to a zero crossing. */
export function snapAllToZeroCrossings(channels: Float32Array[], slices: SliceMarker[], windowFrames?: number): SliceMarker[] {
  throw new Error('not implemented');
}

/** Regions mode: N equal slices. start_k = trimStart + floor(k*L/N). */
export function chopRegions(trimStart: number, trimEnd: number, regions: number): SliceMarker[] {
  throw new Error('not implemented');
}

/** BPM mode: N = bars * beatsPerBar * timeDivision/4 equal slices (capped at MAX_SLICES). */
export function chopBpmGrid(trimStart: number, trimEnd: number, params: BpmGridParams): SliceMarker[] {
  throw new Error('not implemented');
}

/** Stable unique-ish id helper. */
export function makeId(prefix: string): string {
  throw new Error('not implemented');
}
