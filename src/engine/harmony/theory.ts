/**
 * Harmony Lab: keys, scales and chord construction.
 * Pitch classes are 0..11 (C = 0). Chords are root pitch class + interval stack.
 */

export const PITCH_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export const PITCH_NAMES_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

/** Keys that read better with flats. */
const FLAT_ROOTS = new Set([1, 3, 5, 8, 10]);

export function pitchName(pc: number, preferFlats = false): string {
  const p = ((pc % 12) + 12) % 12;
  return preferFlats ? PITCH_NAMES_FLAT[p] : PITCH_NAMES_SHARP[p];
}

export function keyPrefersFlats(rootPc: number, scaleId: string): boolean {
  const def = SCALES[scaleId];
  // Minor-ish keys borrow the flat spelling of their relative major.
  const relMajor = def && def.chordScale[2] === 3 ? (rootPc + 3) % 12 : rootPc;
  return FLAT_ROOTS.has(relMajor);
}

export interface ScaleDef {
  id: string;
  name: string;
  intervals: number[];
  /** 7-note scale that chords are stacked from (for pentatonic/blues etc.). */
  chordScale: number[];
  mood: string;
}

const IONIAN = [0, 2, 4, 5, 7, 9, 11];
const AEOLIAN = [0, 2, 3, 5, 7, 8, 10];

function scale(id: string, name: string, intervals: number[], mood: string, chordScale?: number[]): ScaleDef {
  return { id, name, intervals, chordScale: chordScale ?? intervals, mood };
}

export const SCALES: Record<string, ScaleDef> = {
  major: scale('major', 'Major (Ionian)', IONIAN, 'bright, open'),
  minor: scale('minor', 'Natural Minor (Aeolian)', AEOLIAN, 'moody, emotional'),
  dorian: scale('dorian', 'Dorian', [0, 2, 3, 5, 7, 9, 10], 'soulful minor, funky'),
  phrygian: scale('phrygian', 'Phrygian', [0, 1, 3, 5, 7, 8, 10], 'dark, Spanish, drill'),
  lydian: scale('lydian', 'Lydian', [0, 2, 4, 6, 7, 9, 11], 'dreamy, floating'),
  mixolydian: scale('mixolydian', 'Mixolydian', [0, 2, 4, 5, 7, 9, 10], 'bluesy major, rock'),
  locrian: scale('locrian', 'Locrian', [0, 1, 3, 5, 6, 8, 10], 'unstable, eerie'),
  harmonicMinor: scale('harmonicMinor', 'Harmonic Minor', [0, 2, 3, 5, 7, 8, 11], 'dramatic, classical, trap'),
  melodicMinor: scale('melodicMinor', 'Melodic Minor', [0, 2, 3, 5, 7, 9, 11], 'jazzy, sophisticated'),
  phrygianDominant: scale('phrygianDominant', 'Phrygian Dominant', [0, 1, 4, 5, 7, 8, 10], 'Middle-Eastern, flamenco'),
  hungarianMinor: scale('hungarianMinor', 'Hungarian Minor', [0, 2, 3, 6, 7, 8, 11], 'exotic, cinematic villain'),
  majorPentatonic: scale('majorPentatonic', 'Major Pentatonic', [0, 2, 4, 7, 9], 'happy, folk, afro-pop', IONIAN),
  minorPentatonic: scale('minorPentatonic', 'Minor Pentatonic', [0, 3, 5, 7, 10], 'hip-hop, rock riffs', AEOLIAN),
  blues: scale('blues', 'Blues', [0, 3, 5, 6, 7, 10], 'gritty, soulful', AEOLIAN),
  hirajoshi: scale('hirajoshi', 'Hirajoshi', [0, 2, 3, 7, 8], 'Japanese, sparse', AEOLIAN),
};

export const SCALE_LIST: ScaleDef[] = Object.values(SCALES);

export function scalePitchClasses(rootPc: number, scaleId: string): number[] {
  const def = SCALES[scaleId] ?? SCALES.major;
  return def.intervals.map((i) => (rootPc + i) % 12);
}

/** Does the key's scale sound "minor" (minor third above the tonic)? */
export function isMinorScale(scaleId: string): boolean {
  const def = SCALES[scaleId] ?? SCALES.major;
  return def.chordScale[2] === 3;
}

// ---------------------------------------------------------------------------
// Chord qualities
// ---------------------------------------------------------------------------

export interface ChordQuality {
  id: string;
  suffix: string;
  intervals: number[];
}

/** Ordered: the first exact match names a chord. */
export const CHORD_QUALITIES: ChordQuality[] = [
  { id: 'maj', suffix: '', intervals: [0, 4, 7] },
  { id: 'min', suffix: 'm', intervals: [0, 3, 7] },
  { id: 'dim', suffix: 'dim', intervals: [0, 3, 6] },
  { id: 'aug', suffix: 'aug', intervals: [0, 4, 8] },
  { id: 'sus2', suffix: 'sus2', intervals: [0, 2, 7] },
  { id: 'sus4', suffix: 'sus4', intervals: [0, 5, 7] },
  { id: 'add9', suffix: 'add9', intervals: [0, 4, 7, 14] },
  { id: 'madd9', suffix: 'm(add9)', intervals: [0, 3, 7, 14] },
  { id: '6', suffix: '6', intervals: [0, 4, 7, 9] },
  { id: 'm6', suffix: 'm6', intervals: [0, 3, 7, 9] },
  { id: 'maj7', suffix: 'maj7', intervals: [0, 4, 7, 11] },
  { id: 'm7', suffix: 'm7', intervals: [0, 3, 7, 10] },
  { id: '7', suffix: '7', intervals: [0, 4, 7, 10] },
  { id: 'm7b5', suffix: 'm7b5', intervals: [0, 3, 6, 10] },
  { id: 'dim7', suffix: 'dim7', intervals: [0, 3, 6, 9] },
  { id: 'mMaj7', suffix: 'm(maj7)', intervals: [0, 3, 7, 11] },
  { id: 'augMaj7', suffix: 'maj7#5', intervals: [0, 4, 8, 11] },
  { id: '7sus4', suffix: '7sus4', intervals: [0, 5, 7, 10] },
  { id: 'maj9', suffix: 'maj9', intervals: [0, 4, 7, 11, 14] },
  { id: 'm9', suffix: 'm9', intervals: [0, 3, 7, 10, 14] },
  { id: '9', suffix: '9', intervals: [0, 4, 7, 10, 14] },
  { id: '7b9', suffix: '7b9', intervals: [0, 4, 7, 10, 13] },
  { id: 'm7b5b9', suffix: 'm7b5b9', intervals: [0, 3, 6, 10, 13] },
  { id: 'm9b5', suffix: 'm9b5', intervals: [0, 3, 6, 10, 14] },
  { id: 'mMaj9', suffix: 'm(maj9)', intervals: [0, 3, 7, 11, 14] },
  { id: 'm7b9', suffix: 'm7b9', intervals: [0, 3, 7, 10, 13] },
  { id: 'maj7#11', suffix: 'maj7#11', intervals: [0, 4, 7, 11, 18] },
  { id: 'maj9#11', suffix: 'maj9#11', intervals: [0, 4, 7, 11, 14, 18] },
  { id: 'm11', suffix: 'm11', intervals: [0, 3, 7, 10, 14, 17] },
  { id: '11', suffix: '11', intervals: [0, 4, 7, 10, 14, 17] },
  { id: '13', suffix: '13', intervals: [0, 4, 7, 10, 14, 21] },
  { id: 'maj13', suffix: 'maj13', intervals: [0, 4, 7, 11, 14, 21] },
  { id: 'm13', suffix: 'm13', intervals: [0, 3, 7, 10, 14, 21] },
];

function sameSet(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
}

export function nameIntervals(intervals: number[]): string {
  const norm = [...intervals].sort((x, y) => x - y);
  const exact = CHORD_QUALITIES.find((q) => sameSet(q.intervals, norm));
  if (exact) return exact.suffix;
  // Fall back to matching by pitch class content.
  const pcs = [...new Set(norm.map((i) => i % 12))].sort((x, y) => x - y);
  const byPc = CHORD_QUALITIES.find((q) =>
    sameSet([...new Set(q.intervals.map((i) => i % 12))].sort((x, y) => x - y), pcs)
  );
  return byPc ? byPc.suffix : '(' + pcs.join(',') + ')';
}

export interface Chord {
  rootPc: number;
  /** Semitone stack above the root, starting with 0. May exceed 12 (extensions). */
  intervals: number[];
  symbol: string;
  roman: string;
  /** Optional slash bass pitch class. */
  bassPc?: number;
}

export type ChordExtension = 'triad' | 'seventh' | 'ninth' | 'eleventh' | 'sus2' | 'sus4' | 'add9';

export const EXTENSIONS: { id: ChordExtension; label: string }[] = [
  { id: 'triad', label: 'Triad' },
  { id: 'seventh', label: '7th' },
  { id: 'ninth', label: '9th' },
  { id: 'eleventh', label: '11th' },
  { id: 'sus2', label: 'sus2' },
  { id: 'sus4', label: 'sus4' },
  { id: 'add9', label: 'add9' },
];

const ROMANS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

export function romanFor(degree: number, intervals: number[], prefix = ''): string {
  const base = ROMANS[degree % 7];
  const third = intervals.find((i) => i % 12 === 3 || i % 12 === 4);
  const fifth = intervals.find((i) => i % 12 === 6 || i % 12 === 7 || i % 12 === 8);
  const isMinor = third === 3;
  let r = isMinor ? base.toLowerCase() : base;
  if (isMinor && fifth === 6) r += '°';
  else if (!isMinor && fifth === 8) r += '+';
  if (intervals.includes(10) || intervals.includes(11)) r += '7';
  return prefix + r;
}

export function makeChord(rootPc: number, intervals: number[], roman: string, preferFlats = false, bassPc?: number): Chord {
  const sorted = [...new Set(intervals)].sort((a, b) => a - b);
  let symbol = pitchName(rootPc, preferFlats) + nameIntervals(sorted);
  if (bassPc !== undefined && bassPc !== rootPc) symbol += '/' + pitchName(bassPc, preferFlats);
  return { rootPc: ((rootPc % 12) + 12) % 12, intervals: sorted, symbol, roman, bassPc };
}

/** Stack thirds inside a 7-note scale starting on `degree` (0-based). */
export function stackThirds(scaleIntervals: number[], degree: number, count: number): number[] {
  const n = scaleIntervals.length;
  const rootSemi = scaleIntervals[degree % n];
  const out: number[] = [];
  for (let k = 0; k < count; k++) {
    const idx = degree + k * 2;
    const octave = Math.floor(idx / n);
    out.push(scaleIntervals[idx % n] + 12 * octave - rootSemi);
  }
  return out;
}

/** Scale-step interval (in semitones) `steps` scale degrees above `degree`. */
function scaleStep(scaleIntervals: number[], degree: number, steps: number): number {
  const n = scaleIntervals.length;
  const idx = degree + steps;
  return scaleIntervals[idx % n] + 12 * Math.floor(idx / n) - scaleIntervals[degree % n];
}

export function diatonicChord(
  keyRootPc: number,
  scaleId: string,
  degree: number,
  extension: ChordExtension = 'triad'
): Chord {
  const def = SCALES[scaleId] ?? SCALES.major;
  const cs = def.chordScale;
  const rootPc = (keyRootPc + cs[degree % 7]) % 12;
  let intervals: number[];
  switch (extension) {
    case 'seventh':
      intervals = stackThirds(cs, degree, 4);
      break;
    case 'ninth':
      intervals = stackThirds(cs, degree, 5);
      break;
    case 'eleventh': {
      // Drop the 3rd->11th clash on major chords: use 9th + 11th only when the 3rd is minor.
      const st = stackThirds(cs, degree, 6);
      intervals = st[1] === 4 ? [st[0], st[1], st[2], st[3], st[4]] : st;
      break;
    }
    case 'sus2':
      intervals = [0, scaleStep(cs, degree, 1), scaleStep(cs, degree, 4)];
      break;
    case 'sus4':
      intervals = [0, scaleStep(cs, degree, 3), scaleStep(cs, degree, 4)];
      break;
    case 'add9': {
      const tri = stackThirds(cs, degree, 3);
      intervals = [...tri, scaleStep(cs, degree, 1) + 12];
      break;
    }
    default:
      intervals = stackThirds(cs, degree, 3);
  }
  // A diatonic flat-9 (e.g. iii in major, v in minor) clashes hard with the root: leave it out.
  if (extension === 'ninth' || extension === 'eleventh' || extension === 'add9') {
    intervals = intervals.filter((i) => i !== 13);
  }
  const flats = keyPrefersFlats(keyRootPc, scaleId);
  return makeChord(rootPc, intervals, romanFor(degree, intervals), flats);
}

export function diatonicChords(keyRootPc: number, scaleId: string, extension: ChordExtension): Chord[] {
  return [0, 1, 2, 3, 4, 5, 6].map((d) => diatonicChord(keyRootPc, scaleId, d, extension));
}

/** Upgrade a chord's interval stack to an extension while keeping its quality. */
export function extendIntervals(intervals: number[], extension: ChordExtension): number[] {
  const third = intervals.includes(3) ? 3 : 4;
  const fifth = intervals.includes(6) ? 6 : intervals.includes(8) ? 8 : 7;
  const sev = intervals.includes(10) ? 10 : intervals.includes(11) ? 11 : third === 3 ? 10 : fifth === 6 ? 10 : 11;
  switch (extension) {
    case 'triad':
      return [0, third, fifth];
    case 'seventh':
      return [0, third, fifth, sev];
    case 'ninth':
      return [0, third, fifth, sev, 14];
    case 'eleventh':
      return third === 3 ? [0, 3, fifth, sev, 14, 17] : [0, 4, fifth, sev, 14];
    case 'sus2':
      return [0, 2, 7];
    case 'sus4':
      return [0, 5, 7];
    case 'add9':
      return [0, third, fifth, 14];
  }
}
