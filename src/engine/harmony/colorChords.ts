/** Harmony Lab: borrowed / secondary / substitute "color" chords. */
import { Chord, ChordExtension, SCALES, extendIntervals, isMinorScale, keyPrefersFlats, makeChord } from './theory';

export const COLOR_TOKENS = ['b3', '4m', 'b6', 'b7', 'V/V', 'V/vi', 'bII', 'SubV'] as const;
export type ColorToken = (typeof COLOR_TOKENS)[number];

export function isColorToken(t: string): t is ColorToken {
  return (COLOR_TOKENS as readonly string[]).includes(t);
}

function effective(ext: ChordExtension): ChordExtension {
  return ext === 'sus2' || ext === 'sus4' ? 'triad' : ext;
}

function dominantIntervals(ext: ChordExtension): number[] {
  return ext === 'ninth' || ext === 'eleventh' ? [0, 4, 7, 10, 14] : [0, 4, 7, 10];
}

/** Resolve a single color token against a key. */
export function colorChordByToken(
  token: ColorToken,
  keyRootPc: number,
  scaleId: string,
  extension: ChordExtension = 'triad'
): Chord {
  const cs = (SCALES[scaleId] ?? SCALES.major).chordScale;
  const minorKey = isMinorScale(scaleId);
  const ext = effective(extension);
  const maj = extendIntervals([0, 4, 7], ext);
  const min = extendIntervals([0, 3, 7], ext);
  const dom = dominantIntervals(ext);
  const keyFlats = keyPrefersFlats(keyRootPc, scaleId);
  const at = (off: number) => (keyRootPc + off + 120) % 12;
  switch (token) {
    case 'b3':
      return makeChord(at(3), maj, 'bIII', true);
    case '4m':
      return minorKey ? makeChord(at(5), maj, 'IV', keyFlats) : makeChord(at(5), min, 'iv', keyFlats);
    case 'b6':
      return makeChord(at(8), maj, 'bVI', true);
    case 'b7':
      return makeChord(at(10), maj, 'bVII', true);
    case 'V/V':
      return makeChord(at(cs[4] + 7), dom, 'V/V', keyFlats);
    case 'V/vi':
      return makeChord(at(cs[5] + 7), dom, 'V/vi', keyFlats);
    case 'bII':
      return makeChord(at(1), maj, 'bII', true);
    case 'SubV':
      return makeChord(at(cs[4] + 6), dom, 'SubV', true);
  }
}

/** All color chords for a key, in COLOR_TOKENS order. */
export function colorChords(keyRootPc: number, scaleId: string, extension: ChordExtension = 'triad'): Chord[] {
  return COLOR_TOKENS.map((t) => colorChordByToken(t, keyRootPc, scaleId, extension));
}
