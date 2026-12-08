import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createLinearArrangement,
  resizeArrangement,
  moveSlot,
  insertSlotAt,
  duplicateSlot,
  removeSlot,
  setSlotSlice,
  clampArrangement,
  shuffleArrangement,
} from './arrangement';

const idx = (s: { sliceIndex: number | null }[]) => s.map((x) => x.sliceIndex);

test('createLinearArrangement wraps and handles zero slices', () => {
  assert.deepEqual(idx(createLinearArrangement(3, 8)), [0, 1, 2, 0, 1, 2, 0, 1]);
  assert.deepEqual(idx(createLinearArrangement(0, 8)), Array(8).fill(null));
  const ids = new Set(createLinearArrangement(4, 16).map((s) => s.id));
  assert.equal(ids.size, 16);
});

test('resizeArrangement pads and truncates', () => {
  const a = createLinearArrangement(4, 8);
  const big = resizeArrangement(a, 16);
  assert.equal(big.length, 16);
  assert.deepEqual(idx(big).slice(0, 8), idx(a));
  assert.equal(big[10].sliceIndex, null);
  assert.deepEqual(idx(resizeArrangement(big, 8)), idx(a));
});

test('moveSlot reorders keeping length', () => {
  const a = createLinearArrangement(8, 8);
  assert.deepEqual(idx(moveSlot(a, 0, 3)), [1, 2, 3, 0, 4, 5, 6, 7]);
  assert.deepEqual(idx(moveSlot(a, 5, 1)), [0, 5, 1, 2, 3, 4, 6, 7]);
  assert.deepEqual(idx(a), [0, 1, 2, 3, 4, 5, 6, 7]);
});

test('insert, duplicate, remove keep length', () => {
  const a = createLinearArrangement(8, 8);
  const ins = insertSlotAt(a, 2, 7);
  assert.deepEqual(idx(ins), [0, 1, 7, 2, 3, 4, 5, 6]);
  const dup = duplicateSlot(a, 1);
  assert.deepEqual(idx(dup), [0, 1, 1, 2, 3, 4, 5, 6]);
  assert.notEqual(dup[1].id, dup[2].id);
  const rem = removeSlot(a, 0);
  assert.deepEqual(idx(rem), [1, 2, 3, 4, 5, 6, 7, null]);
});

test('setSlotSlice, clamp, shuffle', () => {
  const a = createLinearArrangement(4, 8);
  assert.equal(setSlotSlice(a, 2, null)[2].sliceIndex, null);
  assert.deepEqual(idx(clampArrangement(a, 2)), [0, 1, null, null, 0, 1, null, null]);
  const withRest = setSlotSlice(a, 0, null);
  const sh = shuffleArrangement(withRest, 4, () => 0.99);
  assert.equal(sh[0].sliceIndex, null);
  assert.ok(sh.slice(1).every((s) => s.sliceIndex === 3));
});
