/**
 * Pattern families (7.5): A–Z families, each its own pattern with its own key and scale, plus
 * sub-pattern snapshots of strong generative moments. The edit target and the play target are
 * separate, so one family can be edited in the background while another keeps playing.
 */
import { createLane, createPattern, polyId, type PolyLane, type PolyPattern } from './types';

export const FAMILY_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
export const MAX_SNAPSHOTS_PER_FAMILY = 64;

export interface PolySnapshot {
  id: string;
  name: string;
  /** Frozen lanes, with evolved steps and CC baked in as written. */
  lanes: PolyLane[];
  /** Seed in use when captured. */
  seed: number;
}

export interface PolyFamily {
  id: string;
  /** A..Z */
  letter: string;
  pattern: PolyPattern;
  snapshots: PolySnapshot[];
}

export interface PolyBank {
  families: PolyFamily[];
  /** Family that is sounding. */
  playId: string;
  /** Family shown in the editor. May differ from playId. */
  editId: string;
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function createFamily(letter: string, pattern?: PolyPattern): PolyFamily {
  return {
    id: polyId('fam'),
    letter,
    pattern: pattern ?? createPattern({ name: `Family ${letter}`, lanes: [] }),
    snapshots: [],
  };
}

export function createBank(pattern?: PolyPattern): PolyBank {
  const a = createFamily('A', pattern);
  return { families: [a], playId: a.id, editId: a.id };
}

export function findFamily(bank: PolyBank, id: string): PolyFamily {
  return bank.families.find((f) => f.id === id) ?? bank.families[0];
}
export const editFamily = (bank: PolyBank): PolyFamily => findFamily(bank, bank.editId);
export const playFamily = (bank: PolyBank): PolyFamily => findFamily(bank, bank.playId);

/** Next unused letter, or undefined when all 26 are taken. */
export function nextLetter(bank: PolyBank): string | undefined {
  const used = new Set(bank.families.map((f) => f.letter));
  return FAMILY_LETTERS.find((l) => !used.has(l));
}

/** Add a family; `copyFrom` duplicates that family's pattern (new ids, no snapshots). The new family becomes the edit target. */
export function addFamily(bank: PolyBank, copyFrom?: string): PolyBank {
  const letter = nextLetter(bank);
  if (!letter) return bank;
  const src = copyFrom ? bank.families.find((f) => f.id === copyFrom) : undefined;
  const pattern = src
    ? createPattern({ ...clone(src.pattern), id: polyId('poly'), name: `Family ${letter}`, lanes: clone(src.pattern.lanes).map((l) => ({ ...l, id: polyId('lane') })) })
    : undefined;
  const fam = createFamily(letter, pattern);
  const families = [...bank.families, fam].sort((a, b) => a.letter.localeCompare(b.letter));
  return { ...bank, families, editId: fam.id };
}

export function removeFamily(bank: PolyBank, id: string): PolyBank {
  if (bank.families.length <= 1) return bank;
  const families = bank.families.filter((f) => f.id !== id);
  const first = families[0].id;
  return {
    families,
    playId: bank.playId === id ? first : bank.playId,
    editId: bank.editId === id ? first : bank.editId,
  };
}

export const setEditTarget = (bank: PolyBank, id: string): PolyBank =>
  bank.families.some((f) => f.id === id) ? { ...bank, editId: id } : bank;
export const setPlayTarget = (bank: PolyBank, id: string): PolyBank =>
  bank.families.some((f) => f.id === id) ? { ...bank, playId: id } : bank;

/** Replace the pattern of the family being edited (this never touches what is playing unless they are the same). */
export function updateEditPattern(bank: PolyBank, pattern: PolyPattern): PolyBank {
  return {
    ...bank,
    families: bank.families.map((f) => (f.id === bank.editId ? { ...f, pattern } : f)),
  };
}

/** Capture a snapshot of `lanes` (usually the live evolved lanes) into a family. */
export function captureSnapshot(bank: PolyBank, familyId: string, lanes: PolyLane[], name?: string): PolyBank {
  return {
    ...bank,
    families: bank.families.map((f) => {
      if (f.id !== familyId) return f;
      const n = f.snapshots.length + 1;
      const snap: PolySnapshot = {
        id: polyId('snap'),
        name: name?.trim() || `${f.letter}${n}`,
        lanes: clone(lanes),
        seed: f.pattern.seed,
      };
      return { ...f, snapshots: [...f.snapshots, snap].slice(-MAX_SNAPSHOTS_PER_FAMILY) };
    }),
  };
}

/**
 * Load a snapshot's lanes into a family's pattern (a sub-pattern recall). Lanes get fresh arrays, so
 * live evolution restarts from the snapshot. Pass the play family id to make it sound at once.
 */
export function recallSnapshot(bank: PolyBank, familyId: string, snapshotId: string): PolyBank {
  const fam = bank.families.find((f) => f.id === familyId);
  const snap = fam?.snapshots.find((s) => s.id === snapshotId);
  if (!fam || !snap) return bank;
  const lanes = clone(snap.lanes).map((l) => createLane(l));
  return {
    ...bank,
    families: bank.families.map((f) =>
      f.id === familyId ? { ...f, pattern: { ...f.pattern, lanes, seed: snap.seed } } : f
    ),
  };
}

export function deleteSnapshot(bank: PolyBank, familyId: string, snapshotId: string): PolyBank {
  return {
    ...bank,
    families: bank.families.map((f) =>
      f.id === familyId ? { ...f, snapshots: f.snapshots.filter((s) => s.id !== snapshotId) } : f
    ),
  };
}

export function renameSnapshot(bank: PolyBank, familyId: string, snapshotId: string, name: string): PolyBank {
  const nm = name.slice(0, 40);
  return {
    ...bank,
    families: bank.families.map((f) =>
      f.id === familyId
        ? { ...f, snapshots: f.snapshots.map((s) => (s.id === snapshotId ? { ...s, name: nm } : s)) }
        : f
    ),
  };
}
