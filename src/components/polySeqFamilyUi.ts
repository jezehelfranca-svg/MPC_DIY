import { findScale } from '../engine/polyseq/scales';
import type { PolyBank } from '../engine/polyseq/bank';
import type { PolyPattern } from '../engine/polyseq/types';
import { DEFAULT_KEY } from '../engine/polyseq/scales';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** e.g. "D Dorian" for a pattern's key + scale (custom scales resolved). */
export function keyLabel(pattern: PolyPattern): string {
  const key = pattern.key ?? DEFAULT_KEY;
  const root = NOTE_NAMES[((Math.round(key.root) % 12) + 12) % 12];
  const scale = findScale(key.scaleId, pattern.customScales ?? []);
  return `${root} ${scale.name}`;
}

/** "Editing B · Playing A (background edit)" */
export function targetStatus(bank: PolyBank): string {
  const e = bank.families.find((f) => f.id === bank.editId) ?? bank.families[0];
  const p = bank.families.find((f) => f.id === bank.playId) ?? bank.families[0];
  const base = `Editing ${e.letter} · Playing ${p.letter}`;
  return e.id === p.id ? base : `${base} (background edit)`;
}
