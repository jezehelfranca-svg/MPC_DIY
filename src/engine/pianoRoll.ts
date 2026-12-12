/**
 * Piano-roll data engine. Every function is pure: inputs are never mutated, and
 * an operation that changes nothing may return the input array itself.
 *
 * Positions and lengths are in 16th-note steps.
 */
import { createUniqueId, type PianoRollNote } from './sequencerLogic';

export type { PianoRollNote };

export const PIANO_ROLL_MIN_MIDI = 24; // C1
export const PIANO_ROLL_MAX_MIDI = 96; // C7

const STEPS_PER_BAR = 16;
const STEPS_PER_BEAT = 4;
const DEFAULT_VELOCITY = 0.8;

export type PianoRollScaleId =
  | 'off'
  | 'major'
  | 'minor'
  | 'pentatonic'
  | 'dorian'
  | 'phrygian'
  | 'harmonicMinor';

export const PIANO_ROLL_SCALES: Readonly<
  Record<PianoRollScaleId, { label: string; intervals: readonly number[] }>
> = {
  off: { label: 'Off', intervals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  major: { label: 'Major', intervals: [0, 2, 4, 5, 7, 9, 11] },
  minor: { label: 'Minor', intervals: [0, 2, 3, 5, 7, 8, 10] },
  pentatonic: { label: 'Pentatonic', intervals: [0, 2, 4, 7, 9] },
  dorian: { label: 'Dorian', intervals: [0, 2, 3, 5, 7, 9, 10] },
  phrygian: { label: 'Phrygian', intervals: [0, 1, 3, 5, 7, 8, 10] },
  harmonicMinor: { label: 'Harmonic Minor', intervals: [0, 2, 3, 5, 7, 8, 11] },
};

export function isMidiInScale(midi: number, rootPc: number, scaleId: PianoRollScaleId): boolean {
  const degree = (((Math.round(midi) - Math.round(rootPc)) % 12) + 12) % 12;
  return PIANO_ROLL_SCALES[scaleId].intervals.includes(degree);
}

function clampInt(value: number, min: number, max: number, fallback = min): number {
  const n = Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.max(min, Math.min(max, n));
}

function clampVelocity(velocity: number): number {
  if (!Number.isFinite(velocity)) return DEFAULT_VELOCITY;
  return Math.max(0.01, Math.min(1, velocity));
}

const positionKey = (n: { midi: number; step: number }): string => `${n.midi}:${n.step}`;

export function addPianoNote(
  notes: PianoRollNote[],
  draft: Omit<PianoRollNote, 'id'> & { id?: string },
  stepsCount: number
): PianoRollNote[] {
  const total = Math.max(1, Math.floor(stepsCount));
  const midi = clampInt(draft.midi, PIANO_ROLL_MIN_MIDI, PIANO_ROLL_MAX_MIDI, 60);
  const step = clampInt(draft.step, 0, total - 1);
  if (notes.some((n) => n.midi === midi && n.step === step)) return notes;
  const id = draft.id && !notes.some((n) => n.id === draft.id) ? draft.id : createUniqueId('pn');
  return [
    ...notes,
    {
      id,
      midi,
      step,
      durationSteps: clampInt(draft.durationSteps, 1, total - step),
      velocity: clampVelocity(draft.velocity),
    },
  ];
}

export function removePianoNotes(notes: PianoRollNote[], ids: Iterable<string>): PianoRollNote[] {
  const drop = new Set(ids);
  return notes.filter((n) => !drop.has(n.id));
}

/**
 * Moves the selection as one block: the delta is limited so that every selected
 * note stays on the grid, which keeps the shape and note lengths intact.
 */
export function movePianoNotes(
  notes: PianoRollNote[],
  ids: Iterable<string>,
  deltaStep: number,
  deltaMidi: number,
  stepsCount: number
): PianoRollNote[] {
  const selected = new Set(ids);
  const moving = notes.filter((n) => selected.has(n.id));
  if (moving.length === 0) return notes;

  // Zero is always inside both ranges, even for notes already off the grid.
  const minStep = -Math.min(...moving.map((n) => n.step));
  const maxStep = Math.max(0, Math.min(...moving.map((n) => stepsCount - n.step - n.durationSteps)));
  const minMidi = Math.min(0, PIANO_ROLL_MIN_MIDI - Math.min(...moving.map((n) => n.midi)));
  const maxMidi = Math.max(0, PIANO_ROLL_MAX_MIDI - Math.max(...moving.map((n) => n.midi)));
  const dStep = clampInt(deltaStep, minStep, maxStep, 0);
  const dMidi = clampInt(deltaMidi, minMidi, maxMidi, 0);
  if (dStep === 0 && dMidi === 0) return notes;

  return notes.map((n) => (selected.has(n.id) ? { ...n, step: n.step + dStep, midi: n.midi + dMidi } : n));
}

export function resizePianoNote(
  notes: PianoRollNote[],
  id: string,
  nextDurationSteps: number,
  stepsCount: number
): PianoRollNote[] {
  return notes.map((n) =>
    n.id === id
      ? {
          ...n,
          durationSteps: clampInt(nextDurationSteps, 1, Math.max(1, stepsCount - n.step), n.durationSteps),
        }
      : n
  );
}

export function setPianoNoteVelocity(notes: PianoRollNote[], id: string, velocity: number): PianoRollNote[] {
  if (!Number.isFinite(velocity)) return notes;
  return notes.map((n) => (n.id === id ? { ...n, velocity: clampVelocity(velocity) } : n));
}

/**
 * Ctrl+B: repeats the selection (or every note when nothing is selected) right
 * after the whole bars it occupies, keeping each note's position within the bar.
 * Clones that start past `stepsCount` or land on an existing note are skipped.
 */
export function duplicateSelectionNextBar(
  notes: PianoRollNote[],
  selectedIds: Iterable<string>,
  stepsCount: number
): { notes: PianoRollNote[]; newIds: string[] } {
  const selected = new Set(selectedIds);
  const source = selected.size > 0 ? notes.filter((n) => selected.has(n.id)) : notes;
  if (source.length === 0) return { notes, newIds: [] };

  const firstBar = Math.floor(Math.min(...source.map((n) => n.step)) / STEPS_PER_BAR);
  const endBar = Math.ceil(Math.max(...source.map((n) => n.step + n.durationSteps)) / STEPS_PER_BAR);
  const offset = (endBar - firstBar) * STEPS_PER_BAR;

  const occupied = new Set(notes.map(positionKey));
  const clones: PianoRollNote[] = [];
  for (const n of source) {
    const step = n.step + offset;
    if (step >= stepsCount || occupied.has(positionKey({ midi: n.midi, step }))) continue;
    occupied.add(positionKey({ midi: n.midi, step }));
    clones.push({
      ...n,
      id: createUniqueId('pn'),
      step,
      durationSteps: Math.min(n.durationSteps, stepsCount - step),
    });
  }
  if (clones.length === 0) return { notes, newIds: [] };
  return { notes: [...notes, ...clones], newIds: clones.map((n) => n.id) };
}

/** Transposes the selection as one block, so intervals survive hitting the range limits. */
export function transposePianoNotes(
  notes: PianoRollNote[],
  ids: Iterable<string>,
  semitones: number
): PianoRollNote[] {
  return movePianoNotes(notes, ids, 0, semitones, Number.MAX_SAFE_INTEGER);
}

/** Snaps note starts to the nearest grid line; lengths are kept (trimmed at the end of the pattern). */
export function quantizePianoNotes(
  notes: PianoRollNote[],
  ids: Iterable<string>,
  gridSteps: number,
  stepsCount: number
): PianoRollNote[] {
  const selected = new Set(ids);
  const grid = Number.isFinite(gridSteps) ? Math.max(1, Math.round(gridSteps)) : 1;
  const lastLine = Math.floor(Math.max(0, stepsCount - 1) / grid) * grid;
  return notes.map((n) => {
    if (!selected.has(n.id)) return n;
    const step = Math.max(0, Math.min(lastLine, Math.round(n.step / grid) * grid));
    return { ...n, step, durationSteps: Math.max(1, Math.min(n.durationSteps, stepsCount - step)) };
  });
}

/**
 * Converts Harmony Lab events (times in beats) to piano-roll notes.
 * `truncatedCount` is the number of events that start past the pattern end.
 */
export function importHarmonyEventsToPianoRoll(
  events: { midi: number; time: number; duration: number; velocity: number }[],
  stepsCount: number
): { notes: PianoRollNote[]; truncatedCount: number } {
  let notes: PianoRollNote[] = [];
  let truncatedCount = 0;
  for (const ev of events) {
    if (!Number.isFinite(ev.midi) || !Number.isFinite(ev.time)) continue;
    const step = Math.max(0, Math.round(ev.time * STEPS_PER_BEAT));
    if (step >= stepsCount) {
      truncatedCount++;
      continue;
    }
    notes = addPianoNote(
      notes,
      { midi: ev.midi, step, durationSteps: Math.round(ev.duration * STEPS_PER_BEAT), velocity: ev.velocity },
      stepsCount
    );
  }
  return { notes, truncatedCount };
}

const stepMapCache = new WeakMap<PianoRollNote[], Map<number, PianoRollNote[]>>();

/**
 * Notes grouped by start step, for O(1) lookup in the scheduler. Cached per
 * array instance, so note arrays must be replaced rather than mutated.
 */
export function buildPianoRollStepMap(notes: PianoRollNote[]): Map<number, PianoRollNote[]> {
  const cached = stepMapCache.get(notes);
  if (cached) return cached;
  const map = new Map<number, PianoRollNote[]>();
  for (const note of notes) {
    // Harmony Lab emits fractional steps. The transport only visits integers.
    const step = Math.floor(note.step);
    const bucket = map.get(step);
    if (bucket) bucket.push(note);
    else map.set(step, [note]);
  }
  stepMapCache.set(notes, map);
  return map;
}

/** Preserve microtiming between consecutive swung grid positions. */
export function pianoRollOnsetSec(step: number, gridTime: number, windowSec: number): number {
  return gridTime + (step - Math.floor(step)) * windowSec;
}

export interface KeygroupGateEnvelope {
  attackEndSec: number; // all times are relative to the note start
  peakGain: number;
  fadeStartSec: number;
  endSec: number; // silent from here on
  stopSec: number; // gate length: when the source is stopped
}

const KEYGROUP_GATE_FADE_SEC = 0.02;

/**
 * Amp envelope of a gated keygroup note, shared by live playback and the WAV
 * bounce: attack, hold, then a short fade that reaches silence at the gate end
 * (or at the end of the sample region, whichever comes first).
 */
export function computeKeygroupGateEnvelope(params: {
  gateSec: number;
  regionSec: number; // playable length of the sample at the note's pitch
  attackSec: number;
  targetGain: number;
  releaseSec?: number; // pad release, used when the sample ends before the gate
}): KeygroupGateEnvelope {
  const stopSec = Math.max(0.03, params.gateSec);
  const endsWithSample = params.regionSec < stopSec;
  const endSec = endsWithSample ? params.regionSec : stopSec;
  const wantedFade = Math.max(KEYGROUP_GATE_FADE_SEC, endsWithSample ? params.releaseSec ?? 0 : 0);
  const fadeStartSec = endSec - Math.min(wantedFade, endSec * 0.5);
  const attack = Math.max(0.001, params.attackSec);
  const attackEndSec = Math.min(attack, fadeStartSec);
  return {
    attackEndSec,
    peakGain: params.targetGain * (attackEndSec / attack),
    fadeStartSec,
    endSec,
    stopSec,
  };
}
