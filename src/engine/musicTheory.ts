export type MirrorMode = 'off' | 'mirror' | 'dual';
export type ArpPattern =
  | 'up'
  | 'down'
  | 'updown'
  | 'downup'
  | 'updownRepeat'
  | 'converge'
  | 'diverge'
  | 'thumb'
  | 'pinky'
  | 'brokenThirds'
  | 'stepBack'
  | 'doubleTap'
  | 'random';
export type ArpRate = '4n' | '8n' | '16n';
export type SixteenLevelsMode = 'tune' | 'velocity' | 'filter';

export interface ChordVoicing {
  id: number;
  label: string;
  symbol: string;
  notes: string[];
}

const NOTE_SEMITONES: Record<string, number> = {
  C: 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  F: 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
};

const MIDI_NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export const TORUS_FIFTHS_ORDER = ['D', 'A', 'E', 'B', 'F#', 'C#', 'G#', 'D#', 'A#', 'F', 'C', 'G'] as const;
export const TORUS_CHROMATIC_ORDER = ['D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B', 'C', 'C#'] as const;
export const TORUS_DISPLAY_LABELS: Record<string, string> = {
  'C#': 'D♭',
  'D#': 'E♭',
  'F#': 'F♯',
  'G#': 'A♭',
  'A#': 'B♭',
};

export const LYDIAN_PROGRESSION: { name: string; notes: string[] }[] = [
  { name: 'Cmaj7#11', notes: ['C3', 'G3', 'B3', 'E4', 'F#4'] },
  { name: 'D/C (II/I)', notes: ['C3', 'F#3', 'A3', 'D4', 'E4'] },
  { name: 'Em9', notes: ['E3', 'B3', 'D4', 'F#4', 'G4'] },
  { name: 'Dadd9', notes: ['D3', 'A3', 'E4', 'F#4', 'A4'] },
];

// 16 MPC Pad Perform Chord Voicings (Neo-Soul / Lydian / Boom-Bap)
export const CHORD_PAD_BANK: ChordVoicing[] = [
  { id: 0, label: 'C Maj9', symbol: 'Cmaj9', notes: ['C3', 'E3', 'G3', 'B3', 'D4'] },
  { id: 1, label: 'D9/C', symbol: 'D/C', notes: ['C3', 'F#3', 'A3', 'D4', 'E4'] },
  { id: 2, label: 'E Min9', symbol: 'Em9', notes: ['E3', 'G3', 'B3', 'D4', 'F#4'] },
  { id: 3, label: 'F# Min7b5', symbol: 'F#m7b5', notes: ['F#3', 'A3', 'C4', 'E4'] },
  { id: 4, label: 'G Maj9', symbol: 'Gmaj9', notes: ['G2', 'B2', 'D3', 'F#3', 'A3'] },
  { id: 5, label: 'A Min11', symbol: 'Am11', notes: ['A2', 'G3', 'C4', 'D4', 'E4'] },
  { id: 6, label: 'B Min7', symbol: 'Bm7', notes: ['B2', 'D3', 'F#3', 'A3', 'C#4'] },
  { id: 7, label: 'C Lydian', symbol: 'Cmaj7#11', notes: ['C3', 'G3', 'B3', 'E4', 'F#4'] },
  { id: 8, label: 'D Min9', symbol: 'Dm9', notes: ['D3', 'F3', 'A3', 'C4', 'E4'] },
  { id: 9, label: 'G13', symbol: 'G13', notes: ['G2', 'F3', 'B3', 'E4', 'A4'] },
  { id: 10, label: 'F Maj9', symbol: 'Fmaj9', notes: ['F2', 'A2', 'C3', 'E3', 'G3'] },
  { id: 11, label: 'Bb Maj7#11', symbol: 'Bbmaj7#11', notes: ['A#2', 'D3', 'F3', 'A3', 'E4'] },
  { id: 12, label: 'Eb Maj9', symbol: 'Ebmaj9', notes: ['D#3', 'G3', 'A#3', 'D4', 'F4'] },
  { id: 13, label: 'Ab Maj7', symbol: 'Abmaj7', notes: ['G#2', 'C3', 'D#3', 'G3', 'C4'] },
  { id: 14, label: 'Db Maj9', symbol: 'Dbmaj9', notes: ['C#3', 'F3', 'G#3', 'C4', 'D#4'] },
  { id: 15, label: 'D7 alt', symbol: 'D7#9', notes: ['D3', 'F#3', 'C4', 'F4', 'A#4'] },
];

export function noteNameToMidi(noteName: string): number {
  const match = /^([A-G][#b]?)(-?\d+)$/.exec(noteName.trim());
  if (!match) return 60;
  const semitone = NOTE_SEMITONES[match[1]] ?? 0;
  const octave = parseInt(match[2], 10);
  return (octave + 1) * 12 + semitone;
}

export function midiNumberToNoteName(midiNum: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(midiNum)));
  const octave = Math.floor(clamped / 12) - 1;
  return `${MIDI_NOTE_NAMES[clamped % 12]}${octave}`;
}

export function noteNameToFreq(noteName: string): number {
  const midi = noteNameToMidi(noteName);
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function transposeNoteName(noteName: string, semitones: number): string {
  const midi = Math.max(24, Math.min(96, noteNameToMidi(noteName) + semitones));
  return midiNumberToNoteName(midi);
}

/**
 * D–A♭ Mirror Reflection Formula:
 * Reflects a pitch around D4 (MIDI 62) so fifths invert to fourths and major flips to minor.
 */
export function mirrorNoteDAFlat(noteName: string, pivotMidi = 62): string {
  const midi = noteNameToMidi(noteName);
  const mirrored = Math.max(24, Math.min(96, 2 * pivotMidi - midi));
  return midiNumberToNoteName(mirrored);
}

export function resolveMirroredNotes(noteName: string, mode: MirrorMode): string[] {
  if (mode === 'off') return [noteName];
  const mirrored = mirrorNoteDAFlat(noteName);
  if (mode === 'mirror') return [mirrored];
  return mirrored === noteName ? [noteName] : [noteName, mirrored];
}

export function semitonesToPlaybackRate(semitones: number, fineCents = 0): number {
  const totalSemitones = semitones + fineCents / 100;
  return Math.pow(2, totalSemitones / 12);
}

export function getArpPoolForChord(notes: string[], octaves: 1 | 2): string[] {
  const base = notes.slice();
  if (octaves >= 2) {
    return base.concat(base.map((n) => transposeNoteName(n, 12)));
  }
  return base;
}

export function getArpTiming(bpm: number, rate: ArpRate): { stepMs: number; stepsPerBar: number } {
  const beatMs = 60000 / Math.max(40, bpm);
  if (rate === '4n') return { stepMs: beatMs, stepsPerBar: 4 };
  if (rate === '16n') return { stepMs: beatMs / 4, stepsPerBar: 16 };
  return { stepMs: beatMs / 2, stepsPerBar: 8 };
}

export function pickArpNote(pool: string[], cursor: number, pattern: ArpPattern, rng = Math.random): string {
  const len = pool.length;
  if (len === 0) return 'C4';
  if (len === 1) return pool[0];

  if (pattern === 'random') {
    return pool[Math.floor(rng() * len)];
  }
  if (pattern === 'down') {
    return pool[len - 1 - (cursor % len)];
  }
  if (pattern === 'updown') {
    const cycle = 2 * len - 2;
    const pos = cursor % cycle;
    const idx = pos < len ? pos : cycle - pos;
    return pool[idx];
  }
  if (pattern === 'downup') {
    const cycle = 2 * len - 2;
    const pos = cursor % cycle;
    const idx = pos < len ? len - 1 - pos : pos - (len - 1);
    return pool[idx];
  }
  if (pattern === 'updownRepeat') {
    const cycle = 2 * len;
    const pos = cursor % cycle;
    const idx = pos < len ? pos : cycle - 1 - pos;
    return pool[idx];
  }
  if (pattern === 'converge' || pattern === 'diverge') {
    const order: number[] = [];
    let lo = 0;
    let hi = len - 1;
    while (lo <= hi) {
      order.push(lo++);
      if (lo <= hi) order.push(hi--);
    }
    if (pattern === 'diverge') order.reverse();
    return pool[order[cursor % order.length]];
  }
  if (pattern === 'thumb') {
    const order: number[] = [];
    for (let i = 1; i < len; i++) order.push(0, i);
    return pool[order[cursor % order.length]];
  }
  if (pattern === 'pinky') {
    const order: number[] = [];
    for (let i = 0; i < len - 1; i++) order.push(i, len - 1);
    return pool[order[cursor % order.length]];
  }
  if (pattern === 'brokenThirds') {
    if (len < 3) return pool[cursor % len];
    const order: number[] = [];
    for (let i = 0; i + 2 < len; i++) order.push(i, i + 2);
    return pool[order[cursor % order.length]];
  }
  if (pattern === 'stepBack') {
    if (len < 3) return pool[cursor % len];
    const order: number[] = [];
    for (let i = 0; i + 2 < len; i++) order.push(i, i + 1, i + 2);
    return pool[order[cursor % order.length]];
  }
  if (pattern === 'doubleTap') {
    return pool[Math.floor(cursor / 2) % len];
  }
  return pool[cursor % len];
}

export interface SixteenLevelsResult {
  tuneSemitones: number;
  velocity: number;
  filterCutoff: number;
  displayValue: string;
}

/**
 * Iconic Akai MPC 16-Levels mapping across pads 0..15:
 * - tune: spans -7 to +8 semitones (with pad index 7 = original pitch 0 st)
 * - velocity: linearly scales from 15% to 100%
 * - filter: sweeps exponentially from 280 Hz to 14,000 Hz
 */
export function getSixteenLevelsOverride(
  padIndex: number,
  mode: SixteenLevelsMode,
  baseTune: number,
  baseVelocity: number,
  baseCutoff: number
): SixteenLevelsResult {
  const clampedIndex = Math.max(0, Math.min(15, Math.floor(padIndex)));

  if (mode === 'tune') {
    const offset = clampedIndex - 7;
    const tuneSemitones = Math.max(-24, Math.min(24, baseTune + offset));
    return {
      tuneSemitones,
      velocity: baseVelocity,
      filterCutoff: baseCutoff,
      displayValue: `${offset >= 0 ? '+' : ''}${offset} st`,
    };
  }

  if (mode === 'velocity') {
    const vel = Number((0.15 + (clampedIndex / 15) * 0.85).toFixed(2));
    return {
      tuneSemitones: baseTune,
      velocity: vel,
      filterCutoff: baseCutoff,
      displayValue: `${Math.round(vel * 127)} vel`,
    };
  }

  // Filter cutoff sweep
  const ratio = clampedIndex / 15;
  const cutoff = Math.round(280 * Math.pow(14000 / 280, ratio));
  return {
    tuneSemitones: baseTune,
    velocity: baseVelocity,
    filterCutoff: cutoff,
    displayValue: cutoff >= 1000 ? `${(cutoff / 1000).toFixed(1)}k` : `${cutoff}Hz`,
  };
}
