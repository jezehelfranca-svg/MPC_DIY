/**
 * AI Arranger — Package 1 data model.
 *
 * A draft is a self-contained proposal that lives outside project history and
 * autosave. It only becomes part of the project when `applyDraft` turns it into
 * ordinary timeline tracks and clips in one update.
 *
 * Timing uses the timeline's 480 PPQ grid. Draft note positions are relative to
 * the selection start, so a draft for bars 9–16 places a note at tick 0 on the
 * first downbeat of bar 9 (project tick 15,360).
 */
import type { InstrumentId } from '../harmony/types';

export const ARRANGER_PPQ = 480;
export const ARRANGER_TICKS_PER_BAR = ARRANGER_PPQ * 4; // 4/4 only in the first release
export const ARRANGER_DRAFT_VERSION = 1 as const;
/** Zero-based MIDI channel reserved for GM drums; never allocated to arranger parts. */
export const DRUM_CHANNEL = 9;

export type ArrangerRole = 'violin1' | 'violin2' | 'viola' | 'cello';

export const QUARTET_ROLES: readonly ArrangerRole[] = ['violin1', 'violin2', 'viola', 'cello'];

export interface RoleSpec {
  label: string;
  /** Lowest and highest playable MIDI pitch (inclusive). */
  minMidi: number;
  maxMidi: number;
  /** General MIDI program used for export (0-based). */
  midiProgram: number;
  /** Built-in substitute sound used for preview until a real instrument is assigned. */
  previewInstrument: InstrumentId;
}

export const ROLE_SPECS: Record<ArrangerRole, RoleSpec> = {
  violin1: { label: 'Violin I', minMidi: 55, maxMidi: 103, midiProgram: 40, previewInstrument: 'keys' },
  violin2: { label: 'Violin II', minMidi: 55, maxMidi: 103, midiProgram: 40, previewInstrument: 'keys' },
  viola: { label: 'Viola', minMidi: 48, maxMidi: 91, midiProgram: 41, previewInstrument: 'pad' },
  cello: { label: 'Cello', minMidi: 36, maxMidi: 84, midiProgram: 42, previewInstrument: 'subBass' },
};

/** Half-open project tick range `[startTick, endTickExclusive)`. */
export interface ArrangerSelection {
  startTick: number;
  endTickExclusive: number;
}

export interface DraftNote {
  midi: number;
  /** Ticks relative to the selection start. */
  startTick: number;
  durationTicks: number;
  /** Normalized velocity (0, 1]. */
  velocity: number;
}

export interface PartConstraints {
  /** Shortest allowed note, in ticks (e.g. 240 = eighth note). */
  minDurationTicks?: number;
}

export interface DraftPart {
  role: ArrangerRole;
  notes: DraftNote[];
  constraints?: PartConstraints;
}

/** Everything captured when a run starts; used to detect stale drafts. */
export interface ArrangerRunContext {
  runId: string;
  /** Timeline session the draft targets, or null when the project has no timeline yet. */
  sessionId: string | null;
  /** Fingerprint of the session at run start (see `sessionFingerprint`). */
  baseRevision: string;
  bpm: number;
  selection: ArrangerSelection;
  requestedRoles: ArrangerRole[];
  lockedRoles: ArrangerRole[];
}

export interface ArrangerDraft {
  version: typeof ARRANGER_DRAFT_VERSION;
  context: ArrangerRunContext;
  parts: DraftPart[];
}

export type ValidationResult = { ok: true } | { ok: false; errors: string[] };

/** Bars are 1-based, end bar inclusive: bars 9..16 → [15360, 30720). */
export function barsToSelection(firstBar: number, lastBar: number): ArrangerSelection {
  return {
    startTick: (firstBar - 1) * ARRANGER_TICKS_PER_BAR,
    endTickExclusive: lastBar * ARRANGER_TICKS_PER_BAR,
  };
}

export function selectionLength(sel: ArrangerSelection): number {
  return sel.endTickExclusive - sel.startTick;
}
