/**
 * Pure Scale-to-Pads engine: maps a synth patch across MPC pads as a playable scale.
 * No Web Audio here; rendering the notes lives in wavExporter.
 */
import { midiNumberToNoteName } from './musicTheory';
import type { PadConfig } from './sequencerLogic';

export type SynthPadScaleId = 'major' | 'minor' | 'pentatonic' | 'chromatic';

export const SYNTH_PAD_SCALES: { id: SynthPadScaleId; label: string; intervals: readonly number[] }[] = [
  { id: 'major', label: 'Major (C-D-E-F-G-A-B-C)', intervals: [0, 2, 4, 5, 7, 9, 11] },
  { id: 'minor', label: 'Natural Minor', intervals: [0, 2, 3, 5, 7, 8, 10] },
  { id: 'pentatonic', label: 'Pentatonic', intervals: [0, 2, 4, 7, 9] },
  { id: 'chromatic', label: 'Chromatic', intervals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
];

export const PITCH_CLASSES: readonly string[] = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const MIN_MIDI = 24; // C1
const MAX_MIDI = 84; // C6
const SHORT_LABEL_MAX = 10;

/**
 * Returns `count` note names climbing the scale from the root. Notes that fall outside
 * C1..C6 are pinned to the nearest limit, so pads past the top all play C6.
 */
export function buildPadScaleNotes(options: {
  rootPitchClass: string;
  startOctave: number;
  scale: SynthPadScaleId;
  count: 1 | 8 | 16;
}): string[] {
  const { rootPitchClass, startOctave, scale, count } = options;
  const { intervals } = SYNTH_PAD_SCALES.find((s) => s.id === scale) ?? SYNTH_PAD_SCALES[0];
  const rootMidi = (Math.round(startOctave) + 1) * 12 + Math.max(0, PITCH_CLASSES.indexOf(rootPitchClass));

  return Array.from({ length: count }, (_, i) => {
    const midi = rootMidi + 12 * Math.floor(i / intervals.length) + intervals[i % intervals.length];
    return midiNumberToNoteName(Math.max(MIN_MIDI, Math.min(MAX_MIDI, midi)));
  });
}

/** Builds the pad config for one rendered synth note, keeping the target pad's slot and color. */
export function buildSynthPadPatch(targetPad: PadConfig, patchName: string, noteName: string): PadConfig {
  const { sourcePadId: _sourcePadId, chopSampleId: _chopSampleId, ...pad } = targetPad;
  const prefixLength = Math.max(0, Math.min(4, SHORT_LABEL_MAX - noteName.length - 1));
  const prefix = (patchName.toUpperCase().replace(/[^A-Z0-9]/g, '') || 'SYN').slice(0, prefixLength);

  return {
    ...pad,
    name: `${patchName} ${noteName}`.slice(0, 28),
    shortLabel: `${prefix} ${noteName}`.trim().slice(0, SHORT_LABEL_MAX),
    recipeId: 'custom',
    hasCustomSample: true,
    rootNote: noteName,
    tune: 0,
    fineTune: 0,
    gain: 0.92,
    pan: 0,
    filterCutoff: 18000,
    filterQ: 1.0,
    startNorm: 0,
    endNorm: 1,
    attack: 0.002,
    decay: 2.2,
    release: 0.03,
    reverse: false,
    triggerMode: 'oneshot',
    chokeGroup: 0,
    muted: false,
    solo: false,
  };
}
