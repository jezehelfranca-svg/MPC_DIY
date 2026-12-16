import assert from 'node:assert/strict';
import test from 'node:test';
import {
  QUICK_PATCH_SLOT_COUNT,
  QUICK_PATCH_STORAGE_KEY,
  assignQuickPatchSlot,
  getDefaultQuickPatchSlots,
  loadQuickPatchSlots,
  resetQuickPatchSlots,
  saveQuickPatchSlots,
} from './quickPatches';
import { SOUND_DESIGN_CATALOG } from './soundDesignCatalog';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

test('defaults are 8 distinct real catalog entries', () => {
  const slots = getDefaultQuickPatchSlots();
  assert.equal(slots.length, QUICK_PATCH_SLOT_COUNT);
  slots.forEach((s, i) => {
    assert.equal(s.slotIndex, i);
    assert.ok(s.label.length > 0);
    assert.ok(
      SOUND_DESIGN_CATALOG.some((e) => e.id === s.catalogId),
      `${s.catalogId} missing from catalog`
    );
  });
  assert.equal(new Set(slots.map((s) => s.catalogId)).size, QUICK_PATCH_SLOT_COUNT);
});

test('assignQuickPatchSlot is immutable and ignores bad indices', () => {
  const base = getDefaultQuickPatchSlots();
  const id = SOUND_DESIGN_CATALOG[0].id;
  const next = assignQuickPatchSlot(base, 3, id, '  My Lead  ');
  assert.equal(next[3].catalogId, id);
  assert.equal(next[3].label, 'My Lead');
  assert.notEqual(base[3].catalogId, id, 'input not mutated');
  assert.deepEqual(assignQuickPatchSlot(base, 99, id, 'x'), base);
  assert.deepEqual(assignQuickPatchSlot(base, -1, id, 'x'), base);
});

test('save then load round-trips', () => {
  const store = memoryStorage();
  const slots = assignQuickPatchSlot(getDefaultQuickPatchSlots(), 0, SOUND_DESIGN_CATALOG[5].id, 'Sub');
  saveQuickPatchSlots(slots, store);
  assert.ok(store.data.has(QUICK_PATCH_STORAGE_KEY));
  assert.deepEqual(loadQuickPatchSlots(store), slots);
});

test('load sanitizes corrupt / partial / unknown data', () => {
  const defaults = getDefaultQuickPatchSlots();
  assert.deepEqual(loadQuickPatchSlots({ getItem: () => null }), defaults);
  assert.deepEqual(loadQuickPatchSlots({ getItem: () => 'not json' }), defaults);
  assert.deepEqual(loadQuickPatchSlots({ getItem: () => '[1,2,3]' }), defaults);
  const dirty = JSON.stringify([
    { slotIndex: 1, label: 'Good', catalogId: SOUND_DESIGN_CATALOG[2].id },
    { slotIndex: 2, label: 'Bad id', catalogId: 'sd:does-not-exist' },
    { slotIndex: 42, label: 'Out of range', catalogId: SOUND_DESIGN_CATALOG[3].id },
    { slotIndex: 'x', label: 'NaN', catalogId: SOUND_DESIGN_CATALOG[3].id },
    null,
  ]);
  const loaded = loadQuickPatchSlots({ getItem: () => dirty });
  assert.equal(loaded.length, QUICK_PATCH_SLOT_COUNT);
  assert.equal(loaded[1].label, 'Good');
  assert.equal(loaded[1].catalogId, SOUND_DESIGN_CATALOG[2].id);
  assert.deepEqual(loaded[2], defaults[2]);
});

test('storage failures never throw', () => {
  const boom = () => {
    throw new Error('denied');
  };
  assert.deepEqual(loadQuickPatchSlots({ getItem: boom }), getDefaultQuickPatchSlots());
  assert.doesNotThrow(() => saveQuickPatchSlots(getDefaultQuickPatchSlots(), { setItem: boom }));
  assert.doesNotThrow(() => resetQuickPatchSlots({ removeItem: boom }));
});

test('save / reset return false when storage throws, true on success', () => {
  const boom = () => {
    throw new Error('denied');
  };
  const slots = getDefaultQuickPatchSlots();
  assert.equal(saveQuickPatchSlots(slots, { setItem: boom }), false);
  assert.equal(resetQuickPatchSlots({ removeItem: boom }), false);
  const store = memoryStorage();
  assert.equal(saveQuickPatchSlots(slots, store), true);
  assert.equal(resetQuickPatchSlots(store), true);
});

test('reset clears storage', () => {
  const store = memoryStorage();
  saveQuickPatchSlots(getDefaultQuickPatchSlots(), store);
  assert.equal(resetQuickPatchSlots(store), true);
  assert.equal(store.data.has(QUICK_PATCH_STORAGE_KEY), false);
  assert.deepEqual(loadQuickPatchSlots(store), getDefaultQuickPatchSlots());
});
