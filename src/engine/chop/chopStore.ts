import { useSyncExternalStore } from 'react';
import type { AudioSample, SliceMarker } from './types';
import { clampTrim, makeId, normalizeMarkers } from './markers';
import { clampArrangement, createLinearArrangement, type ArrangeLength, type ArrangeSlot } from './arrangement';

export interface PoolEntry {
  sample: AudioSample;
  slices: SliceMarker[];
  undo: AudioSample[];
  arrangement: ArrangeSlot[];
  arrangeLength: ArrangeLength;
  stepsPerSlot: 1 | 2 | 4;
}

export interface ChopState {
  pool: PoolEntry[];
  selectedId: string | null;
}

const MAX_UNDO = 10;
export const MAX_UNDO_BYTES = 256 * 1024 * 1024;

/** Approximate heap bytes held by a sample's Float32 channel data. */
export function estimateSampleBytes(sample: AudioSample): number {
  return sample.channels.length * sample.totalFrames * 4;
}

/** Keeps at most MAX_UNDO entries within MAX_UNDO_BYTES, always retaining the newest one. */
function capUndo(undo: AudioSample[]): AudioSample[] {
  let out = undo.slice(-MAX_UNDO);
  let bytes = out.reduce((n, s) => n + estimateSampleBytes(s), 0);
  while (out.length > 1 && bytes > MAX_UNDO_BYTES) {
    bytes -= estimateSampleBytes(out[0]);
    out = out.slice(1);
  }
  return out;
}

let state: ChopState = { pool: [], selectedId: null };
const listeners = new Set<() => void>();

function set(next: ChopState): void {
  state = next;
  listeners.forEach((l) => l());
}

export function getChopState(): ChopState {
  return state;
}

export function subscribeChop(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useChopStore(): ChopState {
  return useSyncExternalStore(subscribeChop, getChopState, getChopState);
}

function fullSlice(s: AudioSample): SliceMarker[] {
  return [{ id: makeId('slice'), startFrame: s.trimStartFrame, endFrame: s.trimEndFrame }];
}

function newEntry(sample: AudioSample): PoolEntry {
  return {
    sample,
    slices: fullSlice(sample),
    undo: [],
    arrangement: createLinearArrangement(1, 16),
    arrangeLength: 16,
    stepsPerSlot: 1,
  };
}

function mapEntry(id: string, fn: (e: PoolEntry) => PoolEntry): void {
  let changed = false;
  const pool = state.pool.map((e) => {
    if (e.sample.id !== id) return e;
    changed = true;
    return fn(e);
  });
  if (changed) set({ ...state, pool });
}

export function addSamples(samples: AudioSample[]): void {
  if (samples.length === 0) return;
  set({
    pool: [...state.pool, ...samples.map(newEntry)],
    selectedId: samples[0].id,
  });
}

export function selectSample(id: string): void {
  if (state.selectedId === id) return;
  set({ ...state, selectedId: id });
}

export function removeSample(id: string): void {
  const pool = state.pool.filter((e) => e.sample.id !== id);
  let selectedId = state.selectedId;
  if (selectedId === id) selectedId = pool.length > 0 ? pool[0].sample.id : null;
  set({ pool, selectedId });
}

export function updateEntry(id: string, patch: Partial<Omit<PoolEntry, 'sample'>>): void {
  mapEntry(id, (e) => ({ ...e, ...patch }));
}

function renormalize(slices: SliceMarker[], s: AudioSample): SliceMarker[] {
  const n = normalizeMarkers(slices, s.trimStartFrame, s.trimEndFrame);
  return n.length > 0 ? n : fullSlice(s);
}

export function commitSampleEdit(id: string, next: AudioSample, opts?: { pushUndo?: boolean }): void {
  const push = opts?.pushUndo !== false;
  mapEntry(id, (e) => {
    const prev = e.sample;
    const lengthChanged = prev.totalFrames !== next.totalFrames;
    const slices = lengthChanged ? fullSlice(next) : renormalize(e.slices, next);
    const undo = push ? capUndo([...e.undo, prev]) : e.undo;
    return {
      ...e,
      sample: next,
      slices,
      undo,
      arrangement: clampArrangement(e.arrangement, slices.length),
    };
  });
}

export function undoSampleEdit(id: string): boolean {
  const entry = state.pool.find((e) => e.sample.id === id);
  if (!entry || entry.undo.length === 0) return false;
  mapEntry(id, (e) => {
    const prev = e.undo[e.undo.length - 1];
    const lengthChanged = prev.totalFrames !== e.sample.totalFrames;
    const slices = lengthChanged ? fullSlice(prev) : renormalize(e.slices, prev);
    return {
      ...e,
      sample: prev,
      slices,
      undo: e.undo.slice(0, -1),
      arrangement: clampArrangement(e.arrangement, slices.length),
    };
  });
  return true;
}

export function setTrim(id: string, start: number, end: number): void {
  mapEntry(id, (e) => {
    const sample = clampTrim(e.sample, start, end);
    const slices = renormalize(e.slices, sample);
    return { ...e, sample, slices, arrangement: clampArrangement(e.arrangement, slices.length) };
  });
}

/** True when the arrangement is still the untouched 1,2,3... order for `count` slices. */
function isLinear(arr: ArrangeSlot[], count: number): boolean {
  return arr.every((s, k) => s.sliceIndex === (count > 0 ? k % count : null));
}

export function setSlices(id: string, slices: SliceMarker[]): void {
  mapEntry(id, (e) => {
    const next = renormalize(slices, e.sample);
    // Follow the new chops while the user hasn't rearranged anything yet.
    const arrangement =
      next.length !== e.slices.length && isLinear(e.arrangement, e.slices.length)
        ? createLinearArrangement(next.length, e.arrangeLength)
        : clampArrangement(e.arrangement, next.length);
    return { ...e, slices: next, arrangement };
  });
}
