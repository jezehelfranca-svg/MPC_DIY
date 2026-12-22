/**
 * AI Arranger — Package 2: pure, immutable melody editing.
 *
 * Every operation returns a new array sorted by start tick, then pitch. Indices
 * refer to the array passed in; unknown indices are ignored.
 *
 * Quantize design: `raw` holds the unquantized timing and `current` is what the
 * musician sees. Changing only the grid recomputes `current` from `raw`, so
 * turning quantize off restores raw timing exactly. Editing while quantized
 * BAKES: the edited (quantized) notes become the new `raw` and the grid returns
 * to Off, so what is shown is what is kept.
 */
import type { DraftNote } from './types';

export type QuantizeGrid = 0 | 120 | 240 | 480;

export interface MelodyEditState {
  raw: DraftNote[];
  current: DraftNote[];
  quantizeGrid: QuantizeGrid;
}

export function sortNotes(notes: DraftNote[]): DraftNote[] {
  return notes.map((n) => ({ ...n })).sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
}

function validIndices(notes: DraftNote[], indices: number[]): Set<number> {
  return new Set(indices.filter((i) => Number.isInteger(i) && i >= 0 && i < notes.length));
}

export function deleteNotes(notes: DraftNote[], indices: number[]): DraftNote[] {
  const drop = validIndices(notes, indices);
  return sortNotes(notes.filter((_, i) => !drop.has(i)));
}

export function transposeNotes(notes: DraftNote[], indices: number[], semitones: number): DraftNote[] {
  const hit = validIndices(notes, indices);
  return sortNotes(
    notes.map((n, i) => (hit.has(i) ? { ...n, midi: Math.max(0, Math.min(127, n.midi + semitones)) } : n))
  );
}

/** Cut one note in two. `atTick` must fall strictly inside it, else nothing changes. */
export function splitNote(notes: DraftNote[], index: number, atTick: number): DraftNote[] {
  const n = notes[index];
  const end = n ? n.startTick + n.durationTicks : 0;
  if (!n || !Number.isInteger(atTick) || atTick <= n.startTick || atTick >= end) return sortNotes(notes);
  return sortNotes([
    ...notes.filter((_, i) => i !== index),
    { ...n, durationTicks: atTick - n.startTick },
    { ...n, startTick: atTick, durationTicks: end - atTick },
  ]);
}

/**
 * Join two or more notes into one, from the first start to the last end, with
 * the first note's pitch and the loudest velocity.
 */
export function mergeNotes(notes: DraftNote[], indices: number[]): DraftNote[] {
  const hit = validIndices(notes, indices);
  if (hit.size < 2) return sortNotes(notes);
  const picked = sortNotes(notes.filter((_, i) => hit.has(i)));
  const start = picked[0].startTick;
  const merged: DraftNote = {
    midi: picked[0].midi,
    startTick: start,
    durationTicks: Math.max(...picked.map((n) => n.startTick + n.durationTicks)) - start,
    velocity: Math.max(...picked.map((n) => n.velocity)),
  };
  return sortNotes([...notes.filter((_, i) => !hit.has(i)), merged]);
}

/**
 * Snap starts to the grid and keep lengths at least one grid step. With
 * `lengthTicks`, notes are also kept inside the selection.
 */
export function quantizeNotes(notes: DraftNote[], gridTicks: number, lengthTicks?: number): DraftNote[] {
  if (!(gridTicks > 0)) return sortNotes(notes);
  return sortNotes(
    notes.map((n) => {
      let start = Math.round(n.startTick / gridTicks) * gridTicks;
      let dur = Math.max(gridTicks, n.durationTicks);
      if (lengthTicks !== undefined) {
        start = Math.max(0, Math.min(start, lengthTicks - gridTicks));
        dur = Math.min(dur, lengthTicks - start);
      }
      return { ...n, startTick: start, durationTicks: dur };
    })
  );
}

export function createMelodyEditState(notes: DraftNote[]): MelodyEditState {
  return { raw: sortNotes(notes), current: sortNotes(notes), quantizeGrid: 0 };
}

export function setQuantize(state: MelodyEditState, grid: QuantizeGrid, lengthTicks?: number): MelodyEditState {
  return { raw: state.raw, current: quantizeNotes(state.raw, grid, lengthTicks), quantizeGrid: grid };
}

/** Commit an edit made on `current` (see the bake rule above). */
export function applyMelodyEdit(state: MelodyEditState, edited: DraftNote[]): MelodyEditState {
  const same =
    edited.length === state.current.length &&
    edited.every((n, i) => {
      const o = state.current[i];
      return n.midi === o.midi && n.startTick === o.startTick && n.durationTicks === o.durationTicks && n.velocity === o.velocity;
    });
  return same ? state : createMelodyEditState(edited);
}
