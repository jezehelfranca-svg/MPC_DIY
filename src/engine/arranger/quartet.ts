/**
 * AI Arranger — Package 2: deterministic quartet from an approved melody.
 *
 * Violin I plays the approved melody (moved by whole octaves only if it sits
 * outside the violin range). The lower parts follow one triad per bar, chosen
 * from the melody's own pitch classes. Package 3 replaces this with real
 * arranging; the template stays as the offline fallback.
 */
import {
  ARRANGER_DRAFT_VERSION,
  ARRANGER_TICKS_PER_BAR,
  ROLE_SPECS,
  selectionLength,
  type ArrangerDraft,
  type ArrangerRole,
  type ArrangerRunContext,
  type DraftNote,
  type DraftPart,
} from './types';

export interface BarChord {
  /** Pitch class of the root, 0 = C. */
  root: number;
  quality: 'major' | 'minor';
}

const TRIAD = { major: [0, 4, 7], minor: [0, 3, 7] } as const;
/** Ticks a note may start before a bar line and still count as that bar's (a 32nd note). */
const ONSET_TOLERANCE = 60;

/**
 * Guess one major or minor triad per bar. Each candidate scores the time the
 * melody spends on its chord tones, with a bonus for the bar's first note and
 * for keeping the previous chord. Empty bars hold the previous chord.
 */
export function guessBarChords(melody: DraftNote[], barCount: number): BarChord[] {
  const chords: BarChord[] = [];
  let prev: BarChord = { root: 0, quality: 'major' };
  for (let b = 0; b < barCount; b++) {
    const lo = b * ARRANGER_TICKS_PER_BAR;
    const hi = lo + ARRANGER_TICKS_PER_BAR;
    const weight = new Array<number>(12).fill(0);
    let first: number | null = null;
    let firstOnset = Infinity;
    for (const n of melody) {
      // Sung notes land a little early; count one that starts just before the
      // bar line as part of the bar, so it can mark the bar's first chord tone.
      const onset = n.startTick + ONSET_TOLERANCE;
      const s = Math.max(lo, onset);
      const e = Math.min(hi, n.startTick + n.durationTicks + ONSET_TOLERANCE);
      if (e <= s) continue;
      const pc = ((n.midi % 12) + 12) % 12;
      weight[pc] += e - s;
      if (onset >= lo && onset < firstOnset) {
        firstOnset = onset;
        first = pc;
      }
    }
    if (weight.every((w) => w === 0)) {
      chords.push(prev);
      continue;
    }
    let best = prev;
    let bestScore = -Infinity;
    for (let root = 0; root < 12; root++) {
      for (const quality of ['major', 'minor'] as const) {
        const tones = TRIAD[quality].map((i) => (root + i) % 12);
        let score = 0;
        for (let pc = 0; pc < 12; pc++) score += tones.includes(pc) ? weight[pc] : -0.6 * weight[pc];
        if (first !== null && tones.includes(first)) score += 120;
        if (root === prev.root && quality === prev.quality) score += 60;
        if (quality === 'major') score += 1; // tie-break toward major
        if (score > bestScore) {
          bestScore = score;
          best = { root, quality };
        }
      }
    }
    chords.push(best);
    prev = best;
  }
  return chords;
}

function fit(midi: number, lo: number, hi: number): number {
  let m = midi;
  while (m < lo) m += 12;
  while (m > hi) m -= 12;
  return m;
}

/** Whole-octave shift that puts the melody inside a range, or null if it cannot fit. */
export function octaveShiftToFit(melody: DraftNote[], lo: number, hi: number): number | null {
  if (melody.length === 0) return 0;
  const min = Math.min(...melody.map((n) => n.midi));
  const max = Math.max(...melody.map((n) => n.midi));
  for (const shift of [0, 12, -12, 24, -24, 36]) {
    if (min + shift >= lo && max + shift <= hi) return shift;
  }
  return null;
}

export interface MelodyQuartetResult {
  draft: ArrangerDraft;
  chords: BarChord[];
  /** Semitones Violin I was moved (0 when the melody already fit). */
  octaveShift: number;
}

export function buildQuartetFromMelody(context: ArrangerRunContext, melody: DraftNote[]): MelodyQuartetResult {
  const len = selectionLength(context.selection);
  if (len % ARRANGER_TICKS_PER_BAR !== 0) throw new Error('Select whole bars.');
  if (melody.length === 0) throw new Error('The approved melody has no notes.');
  const bars = len / ARRANGER_TICKS_PER_BAR;
  const v1 = ROLE_SPECS.violin1;
  const shift = octaveShiftToFit(melody, v1.minMidi, v1.maxMidi);
  if (shift === null) {
    throw new Error('The melody spans more than the violin range. Fix stray octaves in the editor first.');
  }
  const chords = guessBarChords(melody, bars);
  const wanted = (r: ArrangerRole) => context.requestedRoles.includes(r) && !context.lockedRoles.includes(r);
  const half = ARRANGER_TICKS_PER_BAR / 2;
  const parts: DraftPart[] = [];

  if (wanted('violin1')) {
    parts.push({ role: 'violin1', notes: melody.map((n) => ({ ...n, midi: n.midi + shift })) });
  }
  const inner = (pick: number, lo: number, hi: number, vel: number): DraftNote[] => {
    const out: DraftNote[] = [];
    chords.forEach((c, b) => {
      const midi = fit(60 + c.root + TRIAD[c.quality][pick], lo, hi);
      for (let h = 0; h < 2; h++) {
        out.push({ midi, startTick: b * ARRANGER_TICKS_PER_BAR + h * half, durationTicks: half, velocity: vel });
      }
    });
    return out;
  };
  if (wanted('violin2')) parts.push({ role: 'violin2', notes: inner(1, 60, 76, 0.7) });
  if (wanted('viola')) parts.push({ role: 'viola', notes: inner(2, 52, 67, 0.72) });
  if (wanted('cello')) {
    parts.push({
      role: 'cello',
      notes: chords.map((c, b) => ({
        midi: fit(48 + c.root, 36, 55),
        startTick: b * ARRANGER_TICKS_PER_BAR,
        durationTicks: ARRANGER_TICKS_PER_BAR,
        velocity: 0.82,
      })),
      constraints: { minDurationTicks: 240 },
    });
  }
  return { draft: { version: ARRANGER_DRAFT_VERSION, context, parts }, chords, octaveShift: shift };
}
