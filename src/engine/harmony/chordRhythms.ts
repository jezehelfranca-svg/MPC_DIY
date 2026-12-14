/**
 * Harmony Lab: dedicated chord comping rhythm engine.
 * Preserves sustained block chords as default ('sustain'), adds studio comping rhythms,
 * and integrates curated CC BY 4.0 rhythmic masks from WaivOps NRG-CP.
 */
import type { NoteEvent } from './types';
import type { PatternProvenance } from './magentaGrooves';
import type { ImportedPattern } from './patternManifest';
import { WAIVOPS_CHORD_RHYTHMS, type ChordRhythmHit, type WaivopsRhythmId } from './waivopsRhythms';

export type ChordRhythmCategory = 'Default' | 'Studio Comping' | 'WaivOps NRG-CP (CC BY)';

export const CHORD_RHYTHM_CATEGORIES: readonly ChordRhythmCategory[] = [
  'Default',
  'Studio Comping',
  'WaivOps NRG-CP (CC BY)',
];

export type StudioChordRhythmId =
  | 'sustain'
  | 'cityPopChanks'
  | 'charlestonComp'
  | 'dubSkank'
  | 'gatedHouseKeys'
  | 'bossaComp'
  | 'neoSoulPush'
  | 'pianoHouseOffbeat'
  | 'quarterPulse';

export type ChordRhythmId = StudioChordRhythmId | WaivopsRhythmId;

export interface ChordRhythmDef {
  id: ChordRhythmId;
  name: string;
  category: ChordRhythmCategory;
  description: string;
  loopBeats: number;
  hits: readonly ChordRhythmHit[];
  source?: PatternProvenance;
}

const STUDIO_CHORD_RHYTHMS: readonly ChordRhythmDef[] = [
  {
    id: 'sustain',
    name: 'Sustain (Block)',
    category: 'Default',
    description: 'Full sustained block chords held across each chord slot.',
    loopBeats: 4,
    hits: [[0, 4, 0.6]],
  },
  {
    id: 'cityPopChanks',
    name: 'City Pop Chanks',
    category: 'Studio Comping',
    description: 'Crisp off-beat 16th guitar/keys chanks for funk and city pop.',
    loopBeats: 4,
    hits: [
      [0.5, 0.2, 0.78],
      [0.75, 0.2, 0.62],
      [1.5, 0.2, 0.64],
      [2.5, 0.2, 0.78],
      [2.75, 0.2, 0.62],
      [3.5, 0.2, 0.64],
    ],
  },
  {
    id: 'charlestonComp',
    name: 'Charleston Comp',
    category: 'Studio Comping',
    description: 'Classic jazz Charleston comping figure (beat 1 and the "and" of 2).',
    loopBeats: 4,
    hits: [
      [0, 0.85, 0.76],
      [1.5, 1.25, 0.66],
    ],
  },
  {
    id: 'dubSkank',
    name: 'Dub Skank',
    category: 'Studio Comping',
    description: 'Tight reggae/dub off-beat skank stabs on the "and" of every beat.',
    loopBeats: 4,
    hits: [
      [0.5, 0.2, 0.76],
      [1.5, 0.2, 0.66],
      [2.5, 0.2, 0.76],
      [3.5, 0.2, 0.66],
    ],
  },
  {
    id: 'gatedHouseKeys',
    name: 'Gated House Keys',
    category: 'Studio Comping',
    description: 'Classic syncopated piano-house stabs with tied downbeat lift.',
    loopBeats: 4,
    hits: [
      [0, 0.65, 0.8],
      [1.5, 0.35, 0.68],
      [2.0, 0.4, 0.76],
      [2.75, 0.35, 0.66],
      [3.5, 0.35, 0.7],
    ],
  },
  {
    id: 'bossaComp',
    name: 'Bossa Nova Comp',
    category: 'Studio Comping',
    description: 'Two-bar syncopated Brazilian bossa nova piano comping pattern.',
    loopBeats: 8,
    hits: [
      [0, 0.8, 0.74],
      [1.5, 0.8, 0.64],
      [3.0, 0.75, 0.68],
      [4.5, 0.8, 0.72],
      [6.0, 0.8, 0.64],
      [7.0, 0.75, 0.68],
    ],
  },
  {
    id: 'neoSoulPush',
    name: 'Neo-Soul Push',
    category: 'Studio Comping',
    description: 'Laid-back R&B swell with warm beat-3 anticipation push.',
    loopBeats: 4,
    hits: [
      [0, 1.75, 0.72],
      [2.25, 0.65, 0.62],
      [3.0, 0.85, 0.68],
    ],
  },
  {
    id: 'pianoHouseOffbeat',
    name: 'Piano House Stabs',
    category: 'Studio Comping',
    description: 'Punchy 90s warehouse piano-house comping with dotted-8th push.',
    loopBeats: 4,
    hits: [
      [0, 0.45, 0.82],
      [0.75, 0.45, 0.72],
      [1.5, 0.45, 0.74],
      [2.5, 0.45, 0.78],
      [3.25, 0.45, 0.68],
    ],
  },
  {
    id: 'quarterPulse',
    name: 'Quarter Pulse',
    category: 'Studio Comping',
    description: 'Steady driving quarter-note chord pulse with downbeat accents.',
    loopBeats: 4,
    hits: [
      [0, 0.8, 0.78],
      [1, 0.8, 0.64],
      [2, 0.8, 0.7],
      [3, 0.8, 0.64],
    ],
  },
];

export const CHORD_RHYTHMS: readonly ChordRhythmDef[] = [
  ...STUDIO_CHORD_RHYTHMS,
  ...WAIVOPS_CHORD_RHYTHMS.map((w) => ({
    id: w.id,
    name: w.name,
    category: 'WaivOps NRG-CP (CC BY)' as const,
    description: w.description,
    loopBeats: w.loopBeats,
    hits: w.hits,
    source: w.source,
  })),
];

const RHYTHM_BY_ID = new Map<ChordRhythmId, ChordRhythmDef>(CHORD_RHYTHMS.map((r) => [r.id, r]));

export function getChordRhythm(id: ChordRhythmId): ChordRhythmDef {
  return RHYTHM_BY_ID.get(id) ?? STUDIO_CHORD_RHYTHMS[0];
}

export interface ChordRhythmOptions {
  /** Swing amount 0..0.5 applied to odd 16th-note onsets. */
  swing?: number;
}

const STEP_16TH = 0.25;

/** Delays hits seated on an odd 16th-note grid position by `swing` of a 16th. Off-grid (humanized) hits are untouched. */
export function applySwingToBeat(beat: number, swing: number): number {
  if (swing <= 0) return beat;
  const stepIndex = Math.round(beat / STEP_16TH);
  // Only swing hits seated near an odd 16th grid position.
  if (stepIndex % 2 === 1 && Math.abs(beat - stepIndex * STEP_16TH) < 0.02) {
    return beat + swing * STEP_16TH;
  }
  return beat;
}

/** Legacy exact sustained block chords (one full-length chord per slot). */
function sustainChordEvents(voiced: number[][], beats: number[], count: number): NoteEvent[] {
  const out: NoteEvent[] = [];
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    const dur = beats[i];
    if (dur > 0 && Number.isFinite(dur)) {
      for (const midi of voiced[i]) {
        out.push({ midi, time: cursor, duration: dur, velocity: 0.6 });
      }
      cursor += dur;
    }
  }
  return out.sort((a, b) => a.time - b.time || a.midi - b.midi);
}

/** Hard caps guaranteeing bounded time/memory when a tiny loop is tiled across very long progressions. */
const MAX_CHORD_CYCLES = 4096;
const MAX_CHORD_EVENTS = 4096;

/**
 * Shared loop scheduler: tiles a rhythm mask of [beat, duration, velocity] hits across a voiced progression.
 * Preserves global loop phase across chords, applies swing, clamps durations at chord and next-hit
 * boundaries, and guarantees no chord slot is left silent.
 */
function scheduleChordHits(
  voiced: number[][],
  beats: number[],
  count: number,
  loopBeats: number,
  hits: readonly ChordRhythmHit[],
  options: ChordRhythmOptions,
  maxEvents: number = Infinity,
): NoteEvent[] {
  if (!(loopBeats > 0) || !Number.isFinite(loopBeats) || hits.length === 0) {
    return sustainChordEvents(voiced, beats, count);
  }
  const capped = Number.isFinite(maxEvents);
  const swing = Math.min(0.5, Math.max(0, options.swing ?? 0));
  const out: NoteEvent[] = [];
  let cursor = 0;

  for (let i = 0; i < count; i++) {
    if (capped && out.length >= maxEvents) break;
    const chordDur = beats[i];
    if (!(chordDur > 0) || !Number.isFinite(chordDur)) continue;
    const chordStart = cursor;
    const chordEnd = cursor + chordDur;
    const pitches = [...new Set(voiced[i])].sort((a, b) => a - b);
    cursor = chordEnd;
    if (pitches.length === 0) continue;

    // Gather pattern hits falling inside [chordStart, chordEnd) preserving global loop phase.
    const firstCycle = Math.floor(chordStart / loopBeats);
    const lastCycle = Math.floor((chordEnd - 1e-6) / loopBeats);
    // Zero-based integer counter: immune to IEEE-754 precision loss at huge firstCycle (cycle++ could stall).
    // The cycle cap applies only when an event cap is requested; built-in rhythms are never truncated.
    const rawCycleCount = Math.max(0, lastCycle - firstCycle + 1);
    const cycleCount = capped ? Math.min(MAX_CHORD_CYCLES, rawCycleCount) : rawCycleCount;
    const scheduled: { time: number; duration: number; velocity: number }[] = [];

    cycles: for (let c = 0; c < cycleCount; c++) {
      const cycle = firstCycle + c;
      const cycleStart = cycle * loopBeats;
      for (const [beatOffset, rawDur, velocity] of hits) {
        if (capped && scheduled.length >= maxEvents) break cycles;
        const rawTime = cycleStart + beatOffset;
        if (rawTime < chordStart - 1e-6 || rawTime >= chordEnd - 1e-6) continue;
        const swungTime = Math.min(chordEnd - 0.02, Math.max(chordStart, applySwingToBeat(rawTime, swing)));
        scheduled.push({
          time: swungTime,
          duration: rawDur,
          velocity: Math.min(1, Math.max(0.05, velocity)),
        });
      }
    }

    // Ensure short chord slots never fall completely silent in sparse comping rhythms.
    if (scheduled.length === 0) {
      scheduled.push({
        time: chordStart,
        duration: Math.min(chordDur * 0.85, 0.75),
        velocity: 0.58,
      });
    }

    scheduled.sort((a, b) => a.time - b.time);

    for (let h = 0; h < scheduled.length; h++) {
      const hit = scheduled[h];
      const nextTime = h + 1 < scheduled.length ? scheduled[h + 1].time : chordEnd;
      const gapLimit = h + 1 < scheduled.length ? Math.max(0.03, nextTime - hit.time - 0.01) : chordEnd - hit.time;
      const clampedDur = Math.min(hit.duration, chordEnd - hit.time, gapLimit);
      if (clampedDur <= 0.005) continue;
      for (const midi of pitches) {
        if (capped && out.length >= maxEvents) break;
        out.push({
          midi,
          time: hit.time,
          duration: clampedDur,
          velocity: hit.velocity,
        });
      }
    }
  }

  return out.sort((a, b) => a.time - b.time || a.midi - b.midi);
}

/**
 * Generates timed chord NoteEvents across a voiced progression using the selected chord rhythm.
 * Preserves global 2-bar phase across chords, clamps durations at chord and next-hit boundaries,
 * and falls back to exact legacy sustained chords for 'sustain'.
 */
export function generateChordEvents(
  voiced: number[][],
  beats: number[],
  rhythmId: ChordRhythmId = 'sustain',
  options: ChordRhythmOptions = {},
): NoteEvent[] {
  const count = Math.min(voiced.length, beats.length);
  if (count === 0) return [];
  if (rhythmId === 'sustain') return sustainChordEvents(voiced, beats, count);

  const pattern = getChordRhythm(rhythmId);
  return scheduleChordHits(voiced, beats, count, pattern.loopBeats, pattern.hits, options);
}

/**
 * Drives a voiced progression with an imported chord rhythm mask (e.g. extracted from a user MIDI file).
 * Uses the same loop scheduling, swing and clamping as built-in rhythms. Falls back to sustained block
 * chords when the pattern is not a usable chords pattern (wrong part, invalid loop, or no valid events).
 */
export function generateChordEventsFromPattern(
  voiced: number[][],
  beats: number[],
  pattern: ImportedPattern,
  options: ChordRhythmOptions = {},
): NoteEvent[] {
  const count = Math.min(voiced.length, beats.length);
  if (count === 0) return [];

  const loopBeats = pattern.loopBeats;
  const hits: ChordRhythmHit[] = [];
  if (pattern.part === 'chords' && Number.isFinite(loopBeats) && loopBeats > 0) {
    for (const ev of pattern.events) {
      const beat = ev.beat + (ev.offsetBeats ?? 0);
      if (!Number.isFinite(beat) || beat < 0 || beat >= loopBeats) continue;
      if (!Number.isFinite(ev.duration) || ev.duration <= 0) continue;
      hits.push([beat, ev.duration, Number.isFinite(ev.velocity) ? ev.velocity : 0.6]);
    }
  }
  if (hits.length === 0) return sustainChordEvents(voiced, beats, count);

  return scheduleChordHits(voiced, beats, count, loopBeats, hits, options, MAX_CHORD_EVENTS);
}
