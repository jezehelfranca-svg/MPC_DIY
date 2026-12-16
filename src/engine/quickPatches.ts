/**
 * Quick Patch Store: 8 performance slots that each point at a SOUND_DESIGN_CATALOG entry.
 * Persistence is injectable (`storage` args) so everything is testable without a DOM.
 */
import { SOUND_DESIGN_CATALOG } from './soundDesignCatalog';

export const QUICK_PATCH_SLOT_COUNT = 8;
export const QUICK_PATCH_STORAGE_KEY = 'mpc_quick_patch_slots_v1';

export type QuickPatchSlot = { slotIndex: number; label: string; catalogId: string };

/** Preferred catalog entries (handcrafted, cover-ready presets) in slot order. */
const DEFAULT_PICKS: ReadonlyArray<{ label: string; id: string }> = [
  { label: 'Bass', id: 'sd:dark-acid-synth-bass' },
  { label: 'Pluck', id: 'sd:crystal-glass-pluck' },
  { label: 'Pad', id: 'sd:warm-80s-analog-pad' },
  { label: 'Lead', id: 'sd:coin-sweeper' },
  { label: 'E. Piano', id: 'sd:rhodes-mk1' },
  { label: 'Acid', id: 'sd:acid-party' },
  { label: 'Brass', id: 'sd:vintage-poly-brass' },
  { label: '8-Bit', id: 'sd:retro-8-bit-square-lead' },
];

const MAX_LABEL_LENGTH = 24;

export function getDefaultQuickPatchSlots(): QuickPatchSlot[] {
  const used = new Set<string>();
  const n = SOUND_DESIGN_CATALOG.length;
  return DEFAULT_PICKS.map((pick, slotIndex) => {
    let entry = SOUND_DESIGN_CATALOG.find((e) => e.id === pick.id);
    if (!entry || used.has(entry.id)) {
      // Safe fallback: first unused catalog entry at or after a spread-out index (wrapping).
      const start = n > 0 ? Math.floor((slotIndex * n) / QUICK_PATCH_SLOT_COUNT) : 0;
      for (let step = 0; step < n; step++) {
        const candidate = SOUND_DESIGN_CATALOG[(start + step) % n];
        if (!used.has(candidate.id)) {
          entry = candidate;
          break;
        }
      }
    }
    const catalogId = entry?.id ?? pick.id;
    used.add(catalogId);
    return { slotIndex, label: pick.label, catalogId };
  });
}

const KNOWN_IDS = new Set<string>(SOUND_DESIGN_CATALOG.map((e) => e.id));

function cleanLabel(label: unknown, fallback: string): string {
  return typeof label === 'string' && label.trim() ? label.trim().slice(0, MAX_LABEL_LENGTH) : fallback;
}

function isValidSlotIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < QUICK_PATCH_SLOT_COUNT;
}

function sanitizeSlots(raw: unknown): QuickPatchSlot[] {
  const slots = getDefaultQuickPatchSlots();
  if (!Array.isArray(raw)) return slots;
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { slotIndex, label, catalogId } = item as Record<string, unknown>;
    if (!isValidSlotIndex(slotIndex)) continue;
    if (typeof catalogId !== 'string' || !KNOWN_IDS.has(catalogId)) continue;
    slots[slotIndex] = { slotIndex, label: cleanLabel(label, slots[slotIndex].label), catalogId };
  }
  return slots;
}

function defaultStorage<T>(): T | undefined {
  try {
    return typeof localStorage !== 'undefined' ? (localStorage as unknown as T) : undefined;
  } catch {
    return undefined;
  }
}

/** Always returns exactly 8 valid slots; bad / missing / unknown-id data falls back to defaults per slot. */
export function loadQuickPatchSlots(storage?: Pick<Storage, 'getItem'>): QuickPatchSlot[] {
  const store = storage ?? defaultStorage<Pick<Storage, 'getItem'>>();
  if (!store) return getDefaultQuickPatchSlots();
  try {
    const text = store.getItem(QUICK_PATCH_STORAGE_KEY);
    return text ? sanitizeSlots(JSON.parse(text)) : getDefaultQuickPatchSlots();
  } catch {
    return getDefaultQuickPatchSlots();
  }
}

/** Returns `true` when persisted; `false` when storage is unavailable or the write throws. */
export function saveQuickPatchSlots(slots: readonly QuickPatchSlot[], storage?: Pick<Storage, 'setItem'>): boolean {
  const store = storage ?? defaultStorage<Pick<Storage, 'setItem'>>();
  if (!store) return false;
  try {
    store.setItem(QUICK_PATCH_STORAGE_KEY, JSON.stringify(sanitizeSlots(slots)));
    return true;
  } catch {
    // Quota / privacy-mode failures must never break performance.
    return false;
  }
}

/** Returns a new slot array with `slotIndex` re-pointed; out-of-range indices leave it unchanged. */
export function assignQuickPatchSlot(
  slots: readonly QuickPatchSlot[],
  slotIndex: number,
  catalogId: string,
  label: string
): QuickPatchSlot[] {
  const next = sanitizeSlots(slots);
  if (!isValidSlotIndex(slotIndex)) return next;
  next[slotIndex] = { slotIndex, label: cleanLabel(label, next[slotIndex].label), catalogId };
  return next;
}

/** Clears persisted slots. Returns `true` on success, `false` when storage is unavailable or throws. Callers use `getDefaultQuickPatchSlots()` for the in-memory defaults. */
export function resetQuickPatchSlots(storage?: Pick<Storage, 'removeItem'>): boolean {
  const store = storage ?? defaultStorage<Pick<Storage, 'removeItem'>>();
  if (!store) return false;
  try {
    store.removeItem(QUICK_PATCH_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}
