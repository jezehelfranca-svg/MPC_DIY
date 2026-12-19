/**
 * Harmony Lab: bundled reference MIDI files shipped in /public/assets/aistudio/.
 */
import type { PatternProvenance } from './magentaGrooves';
import {
  deriveImportLoopBeats,
  extractAllMidiNotes,
  extractChordRhythmFromMidi,
  extractDrumPatternFromMidi,
  parseMidiFile,
} from './midiImporter';
import type { ImportedPattern } from './patternManifest';
import type { NoteEvent } from './types';

export interface BundledMidiPattern {
  id: string;
  name: string;
  fileName: string;
  /** Served directly from /public so the browser fetches the original uploaded MIDI file. */
  url: string;
  description: string;
  ppq: number;
  bars: number;
  /** Canonical loop length in quarter-note beats used when importing onset-aligned clips. */
  loopBeats: number;
}

export const BUNDLED_MIDI_PATTERNS: readonly BundledMidiPattern[] = [
  {
    id: 'track-01-trap-kit-default',
    name: 'Track 01 · Trap-Kit-Default',
    fileName: 'Track 01.mid',
    url: '/assets/aistudio/Track_01_96ae53be.mid',
    description:
      '2-bar 960 PPQ MPC Trap-Kit-Default sequence (70 notes, pitches 36–67 on channel 1).',
    ppq: 960,
    bars: 2,
    loopBeats: 8,
  },
];

export interface BundledMidiImportResult {
  entry: BundledMidiPattern;
  trackName: string;
  ppq: number;
  loopBeats: number;
  drums: ImportedPattern | null;
  chords: ImportedPattern | null;
  fullNotes: NoteEvent[];
  droppedDrumCount: number;
  usedFallbackDrumChannel: boolean;
}

export function bundledMidiSource(entry: BundledMidiPattern): PatternProvenance {
  return {
    dataset: 'Bundled user MIDI',
    url: 'https://local.invalid/bundled-midi',
    version: '1.0',
    item: entry.fileName,
    license: 'User Import',
    attribution: `${entry.name} (${entry.fileName})`,
    changes: 'Parsed locally at native PPQ; GM-mapped lanes extracted for drums, remaining notes clustered for chord rhythm, full notes preserved verbatim for Piano Roll.',
  };
}

/**
 * Parses a bundled Standard MIDI File into:
 * - a 6-lane drum groove (with non-GM channel fallback for MPC Beats channel-1 exports),
 * - a chord rhythm mask over the remaining non-drum-mapped notes, and
 * - all verbatim NoteEvents clamped to the entry's canonical loop length.
 */
export function importBundledMidiBytes(
  bytes: Uint8Array,
  entry: BundledMidiPattern,
): BundledMidiImportResult {
  const parsed = parseMidiFile(bytes);
  const loopBeats = entry.loopBeats > 0 ? entry.loopBeats : deriveImportLoopBeats(parsed);
  const source = bundledMidiSource(entry);
  const baseName = entry.name;

  const drumResult = extractDrumPatternFromMidi(parsed, {
    id: `bundled:${entry.id}:drums`,
    name: `${baseName} (drums)`,
    genre: 'Imported',
    loopBeats,
    allowNonGmChannelFallback: true,
    source,
  });

  const chordResult = extractChordRhythmFromMidi(parsed, {
    id: `bundled:${entry.id}:chords`,
    name: `${baseName} (chords)`,
    genre: 'Imported',
    loopBeats,
    excludeDrumMapped: drumResult.usedFallbackChannel === true,
    source,
  });

  const fullNotes = extractAllMidiNotes(parsed, { loopBeats });
  const trackName = parsed.tracks.find((t) => t.notes.length > 0)?.name ?? entry.name;

  return {
    entry,
    trackName,
    ppq: parsed.ppq,
    loopBeats,
    drums: drumResult.pattern.events.length > 0 ? drumResult.pattern : null,
    chords: chordResult.pattern.events.length > 0 ? chordResult.pattern : null,
    fullNotes,
    droppedDrumCount: drumResult.droppedCount,
    usedFallbackDrumChannel: drumResult.usedFallbackChannel === true,
  };
}
