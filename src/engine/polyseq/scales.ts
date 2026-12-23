/** Scale quantizing for Poly Seq (7.3). Intervals are semitones above the root, ascending, 0..11. */
export interface ScaleDef {
  id: string;
  name: string;
  intervals: number[];
}

export const BUILTIN_SCALES: readonly ScaleDef[] = [
  { id: 'chromatic', name: 'Chromatic', intervals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  { id: 'major', name: 'Major', intervals: [0, 2, 4, 5, 7, 9, 11] },
  { id: 'minor', name: 'Natural minor', intervals: [0, 2, 3, 5, 7, 8, 10] },
  { id: 'harmonic-minor', name: 'Harmonic minor', intervals: [0, 2, 3, 5, 7, 8, 11] },
  { id: 'melodic-minor', name: 'Melodic minor', intervals: [0, 2, 3, 5, 7, 9, 11] },
  { id: 'dorian', name: 'Dorian', intervals: [0, 2, 3, 5, 7, 9, 10] },
  { id: 'phrygian', name: 'Phrygian', intervals: [0, 1, 3, 5, 7, 8, 10] },
  { id: 'lydian', name: 'Lydian', intervals: [0, 2, 4, 6, 7, 9, 11] },
  { id: 'mixolydian', name: 'Mixolydian', intervals: [0, 2, 4, 5, 7, 9, 10] },
  { id: 'locrian', name: 'Locrian', intervals: [0, 1, 3, 5, 6, 8, 10] },
  { id: 'pentatonic-major', name: 'Major pentatonic', intervals: [0, 2, 4, 7, 9] },
  { id: 'pentatonic-minor', name: 'Minor pentatonic', intervals: [0, 3, 5, 7, 10] },
  { id: 'blues', name: 'Blues', intervals: [0, 3, 5, 6, 7, 10] },
  { id: 'whole-tone', name: 'Whole tone', intervals: [0, 2, 4, 6, 8, 10] },
  { id: 'hirajoshi', name: 'Hirajoshi', intervals: [0, 2, 3, 7, 8] },
];

export interface ScaleKey {
  /** Root pitch class 0..11 (0 = C). */
  root: number;
  /** Built-in or custom scale id. */
  scaleId: string;
}

export const DEFAULT_KEY: ScaleKey = { root: 0, scaleId: 'chromatic' };

/** Clean a user-defined interval list: integers 0..11, unique, sorted, always containing the root (0). */
export function sanitizeIntervals(raw: unknown): number[] {
  const set = new Set<number>([0]);
  if (Array.isArray(raw)) {
    for (const v of raw) {
      if (typeof v === 'number' && Number.isFinite(v)) set.add(((Math.round(v) % 12) + 12) % 12);
    }
  }
  return [...set].sort((a, b) => a - b);
}

export function findScale(scaleId: string, custom: readonly ScaleDef[] = []): ScaleDef {
  return (
    custom.find((s) => s.id === scaleId) ??
    BUILTIN_SCALES.find((s) => s.id === scaleId) ??
    BUILTIN_SCALES[0]
  );
}

/** Pitch classes (0..11) that are in the key. */
export function keyPitchClasses(key: ScaleKey, custom: readonly ScaleDef[] = []): number[] {
  const root = ((Math.round(key.root) % 12) + 12) % 12;
  return findScale(key.scaleId, custom).intervals.map((i) => (i + root) % 12);
}

export function isInKey(midi: number, key: ScaleKey, custom: readonly ScaleDef[] = []): boolean {
  return keyPitchClasses(key, custom).includes(((midi % 12) + 12) % 12);
}

/** Snap a MIDI note to the nearest in-key note (ties go down). Result is clamped to 0..127. */
export function quantizeMidi(midi: number, key: ScaleKey, custom: readonly ScaleDef[] = []): number {
  const m = Math.min(127, Math.max(0, Math.round(midi)));
  const pcs = new Set(keyPitchClasses(key, custom));
  for (let d = 0; d <= 6; d++) {
    if (m - d >= 0 && pcs.has((m - d) % 12)) return m - d;
    if (m + d <= 127 && pcs.has((m + d) % 12)) return m + d;
  }
  return m;
}

/** Move `steps` scale degrees up (positive) or down from an in-key note. */
export function stepInKey(midi: number, steps: number, key: ScaleKey, custom: readonly ScaleDef[] = []): number {
  let m = quantizeMidi(midi, key, custom);
  const pcs = new Set(keyPitchClasses(key, custom));
  const dir = steps >= 0 ? 1 : -1;
  for (let n = Math.abs(steps); n > 0; n--) {
    let next = m + dir;
    while (next >= 0 && next <= 127 && !pcs.has(next % 12)) next += dir;
    if (next < 0 || next > 127) break;
    m = next;
  }
  return m;
}
