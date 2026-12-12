/**
 * Harmony Lab: canonical intermediate pattern format and attributed CC BY 4.0 manifest.
 * Implements the Proposed Intermediate Format and provenance rules from docs/HARMONY_LAB_PATTERN_SOURCES.md.
 */
import type { BassRole } from './bassline';
import { MAGENTA_GROOVES, MAGENTA_LANE_ORDER, type PatternProvenance } from './magentaGrooves';
import { WAIVOPS_CHORD_RHYTHMS } from './waivopsRhythms';

export type DrumLaneName = 'kick' | 'rim' | 'snare' | 'clap' | 'closedHat' | 'openHat';

export interface PatternEvent {
  beat: number;
  duration: number;
  velocity: number;
  role?: BassRole;
  lane?: DrumLaneName;
  chord?: true;
  offsetBeats?: number;
}

export interface ImportedPattern {
  id: string;
  name: string;
  part: 'bass' | 'chords' | 'arp' | 'drums';
  genre: string;
  meter: readonly [number, number];
  loopBeats: number;
  events: readonly PatternEvent[];
  source: PatternProvenance;
}

export interface DatasetCredit {
  id: string;
  dataset: string;
  author: string;
  license: string;
  url: string;
  patternCount: number;
  part: 'drums' | 'chords';
  attribution: string;
  changes: string;
}

const DISALLOWED_LICENSES = /\b(a?gpl)\b/i;

/**
 * Validates an ImportedPattern against the Harmony Lab acceptance criteria:
 * - Non-empty id, valid meter and loopBeats, at least one event
 * - Exactly one pitch selector (role | lane | chord) per event
 * - Finite times in [0, loopBeats), positive durations clamped within loopBeats, velocity in (0, 1]
 * - Complete non-GPL/AGPL attribution metadata
 */
export function validateImportedPattern(pattern: ImportedPattern): string[] {
  const errors: string[] = [];
  if (!pattern.id.trim()) errors.push('missing id');
  if (!Number.isFinite(pattern.loopBeats) || pattern.loopBeats <= 0) errors.push('invalid loopBeats');
  if (pattern.meter[0] <= 0 || pattern.meter[1] <= 0) errors.push('invalid meter');
  if (pattern.events.length === 0) errors.push('pattern has no events');

  if (!pattern.source.url.startsWith('https://')) errors.push('source.url must be https');
  if (!pattern.source.license.trim()) errors.push('missing source.license');
  if (DISALLOWED_LICENSES.test(pattern.source.license)) errors.push(`disallowed license: ${pattern.source.license}`);
  if (!pattern.source.attribution.trim()) errors.push('missing source.attribution');
  if (!pattern.source.item.trim()) errors.push('missing source.item');

  pattern.events.forEach((ev, idx) => {
    const selectors = Number(ev.role !== undefined) + Number(ev.lane !== undefined) + Number(ev.chord === true);
    if (selectors !== 1) {
      errors.push(`event[${idx}] must define exactly one pitch selector (role, lane, or chord)`);
    }
    const time = ev.beat + (ev.offsetBeats ?? 0);
    if (!Number.isFinite(time) || time < 0 || time >= pattern.loopBeats) {
      errors.push(`event[${idx}] time ${time} out of [0, ${pattern.loopBeats})`);
    }
    if (!Number.isFinite(ev.duration) || ev.duration <= 0 || time + ev.duration > pattern.loopBeats + 1e-6) {
      errors.push(`event[${idx}] invalid duration ${ev.duration}`);
    }
    if (!Number.isFinite(ev.velocity) || ev.velocity <= 0 || ev.velocity > 1) {
      errors.push(`event[${idx}] invalid velocity ${ev.velocity}`);
    }
  });

  return errors;
}

/** Unified attributed pattern manifest covering all shipped external CC BY 4.0 datasets. */
export const HARMONY_PATTERN_MANIFEST: readonly ImportedPattern[] = [
  ...MAGENTA_GROOVES.map((g): ImportedPattern => ({
    id: g.id,
    name: g.name,
    part: 'drums',
    genre: g.name.replace(/^Magenta:\s*/, ''),
    meter: [4, 4],
    loopBeats: g.loopBeats,
    events: g.events.map(([beat, laneIdx, velocity]) => ({
      beat,
      duration: Math.min(0.125, Math.max(0.01, g.loopBeats - beat)),
      velocity,
      lane: MAGENTA_LANE_ORDER[laneIdx],
    })),
    source: g.source,
  })),
  ...WAIVOPS_CHORD_RHYTHMS.map((w): ImportedPattern => ({
    id: w.id,
    name: w.name,
    part: 'chords',
    genre: w.name.replace(/^NRG:\s*/, ''),
    meter: [4, 4],
    loopBeats: w.loopBeats,
    events: w.hits.map(([beat, duration, velocity]) => ({
      beat,
      duration: Math.min(duration, Math.max(0.01, w.loopBeats - beat)),
      velocity,
      chord: true,
    })),
    source: w.source,
  })),
];

export const DATASET_CREDITS: readonly DatasetCredit[] = [
  {
    id: 'magenta-gmd-v1',
    dataset: 'Google Magenta Groove MIDI Dataset (v1.0.0)',
    author: 'Google LLC',
    license: 'CC BY 4.0',
    url: 'https://magenta.withgoogle.com/datasets/groove',
    patternCount: MAGENTA_GROOVES.length,
    part: 'drums',
    attribution: 'Groove MIDI Dataset v1.0.0 by Google LLC (CC BY 4.0).',
    changes: 'Extracted 2-bar (8-beat) windows, mapped GM drum pitches to 6 lanes, resolved hat collisions, retained native human microtiming.',
  },
  {
    id: 'waivops-nrg-cp-v1',
    dataset: 'WaivOps NRG-CP MIDI Chord Progressions',
    author: 'WaivOps / Patchbanks',
    license: 'CC BY 4.0',
    url: 'https://doi.org/10.5281/zenodo.15304989',
    patternCount: WAIVOPS_CHORD_RHYTHMS.length,
    part: 'chords',
    attribution: 'WaivOps NRG-CP by WaivOps / Patchbanks (CC BY 4.0).',
    changes: 'Grouped chord onsets into 2-bar chord-agnostic rhythmic masks (onset, duration, velocity); stripped original pitches.',
  },
];
