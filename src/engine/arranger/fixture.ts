import type { TimelineSession } from '../timeline/model';
import { sessionFingerprint } from './apply';
import {
  ARRANGER_DRAFT_VERSION,
  ARRANGER_TICKS_PER_BAR,
  QUARTET_ROLES,
  selectionLength,
  type ArrangerDraft,
  type ArrangerRole,
  type ArrangerRunContext,
  type ArrangerSelection,
  type DraftNote,
  type DraftPart,
} from './types';

const Q = 480;
const H = 960;
const E = 240;

/** [midi | null (rest), duration]. Each bar sums to 1920 ticks. */
const MELODY_BARS: ReadonlyArray<ReadonlyArray<readonly [number | null, number]>> = [
  [[64, Q], [67, Q], [72, H]], // C
  [[69, Q], [72, Q], [69, E], [67, E], [64, Q]], // Am
  [[65, Q], [69, Q], [72, Q], [null, Q]], // F (rest)
  [[71, Q], [74, E], [71, E], [67, H]], // G
  [[72, H], [67, Q], [64, Q]], // C
  [[65, E], [69, E], [72, Q], [77, H]], // F
  [[74, Q], [71, Q], [67, Q], [62, Q]], // G
  [[64, Q], [67, Q], [72, H]], // C
];

function buildMelody(): DraftNote[] {
  const notes: DraftNote[] = [];
  MELODY_BARS.forEach((bar, b) => {
    let t = b * ARRANGER_TICKS_PER_BAR;
    for (const [midi, dur] of bar) {
      if (midi !== null) notes.push({ midi, startTick: t, durationTicks: dur, velocity: 0.8 });
      t += dur;
    }
  });
  return notes;
}

/** 8-bar C-major violin I melody, ticks relative to the selection start. */
export const FIXTURE_MELODY: DraftNote[] = buildMelody();

/** One root-position triad per bar: C, Am, F, G, C, F, G, C. */
export const FIXTURE_CHORDS: number[][] = [
  [60, 64, 67],
  [57, 60, 64],
  [53, 57, 60],
  [55, 59, 62],
  [60, 64, 67],
  [53, 57, 60],
  [55, 59, 62],
  [60, 64, 67],
];

function fit(midi: number, lo: number, hi: number): number {
  let m = midi;
  while (m < lo) m += 12;
  while (m > hi) m -= 12;
  return m;
}

/** Deterministic template quartet (no AI). Only unlocked, requested roles are emitted. */
export function buildQuartetFixtureDraft(context: ArrangerRunContext): ArrangerDraft {
  if (selectionLength(context.selection) !== 8 * ARRANGER_TICKS_PER_BAR) {
    throw new Error('The quartet fixture needs a selection of exactly 8 bars.');
  }
  const wanted = (r: ArrangerRole) => context.requestedRoles.includes(r) && !context.lockedRoles.includes(r);
  const parts: DraftPart[] = [];

  if (wanted('violin1')) {
    parts.push({ role: 'violin1', notes: FIXTURE_MELODY.map((n) => ({ ...n })) });
  }
  if (wanted('violin2')) {
    const notes: DraftNote[] = [];
    FIXTURE_CHORDS.forEach((c, b) => {
      for (let h = 0; h < 2; h++) {
        notes.push({ midi: fit(c[1], 60, 76), startTick: b * ARRANGER_TICKS_PER_BAR + h * H, durationTicks: H, velocity: 0.7 });
      }
    });
    parts.push({ role: 'violin2', notes });
  }
  if (wanted('viola')) {
    const notes: DraftNote[] = [];
    FIXTURE_CHORDS.forEach((c, b) => {
      for (let h = 0; h < 2; h++) {
        notes.push({ midi: fit(c[2], 52, 67), startTick: b * ARRANGER_TICKS_PER_BAR + h * H, durationTicks: H, velocity: 0.75 });
      }
    });
    parts.push({ role: 'viola', notes });
  }
  if (wanted('cello')) {
    const notes: DraftNote[] = FIXTURE_CHORDS.map((c, b) => ({
      midi: fit(c[0], 36, 55),
      startTick: b * ARRANGER_TICKS_PER_BAR,
      durationTicks: ARRANGER_TICKS_PER_BAR,
      velocity: 0.85,
    }));
    parts.push({ role: 'cello', notes, constraints: { minDurationTicks: 240 } });
  }

  return { version: ARRANGER_DRAFT_VERSION, context, parts };
}

let runCounter = 0;

export function makeRunContext(
  session: TimelineSession | null,
  selection: ArrangerSelection,
  opts: { runId?: string; requestedRoles?: ArrangerRole[]; lockedRoles?: ArrangerRole[]; bpm?: number } = {}
): ArrangerRunContext {
  runCounter += 1;
  return {
    runId: opts.runId ?? `run-${Date.now().toString(36)}-${runCounter.toString(36)}`,
    sessionId: session?.id ?? null,
    baseRevision: sessionFingerprint(session),
    bpm: session?.bpm ?? opts.bpm ?? 120,
    selection,
    requestedRoles: opts.requestedRoles ? [...opts.requestedRoles] : [...QUARTET_ROLES],
    lockedRoles: opts.lockedRoles ? [...opts.lockedRoles] : [],
  };
}
