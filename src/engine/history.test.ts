import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canRedo,
  canUndo,
  clearHistory,
  createHistory,
  pushHistory,
  redoHistory,
  undoHistory,
} from './history';

test('createHistory starts with an empty past/future and the default cap of 40', () => {
  const h = createHistory({ bpm: 92 });
  assert.deepEqual(h.past, []);
  assert.deepEqual(h.future, []);
  assert.deepEqual(h.present, { bpm: 92 });
  assert.equal(h.maxEntries, 40);
  assert.equal(canUndo(h), false);
  assert.equal(canRedo(h), false);
  assert.equal(createHistory(0, 5).maxEntries, 5);
  assert.equal(createHistory(0, 0).maxEntries, 1);
});

test('pushHistory moves present into past without mutating the input', () => {
  const h0 = createHistory(1);
  const h1 = pushHistory(h0, 2);
  const h2 = pushHistory(h1, 3);
  assert.deepEqual(h0, { past: [], present: 1, future: [], maxEntries: 40 });
  assert.deepEqual(h1.past, [1]);
  assert.deepEqual(h2.past, [1, 2]);
  assert.equal(h2.present, 3);
  assert.equal(canUndo(h2), true);
});

test('undoHistory and redoHistory walk the stack both ways', () => {
  let h = createHistory('a');
  h = pushHistory(h, 'b');
  h = pushHistory(h, 'c');

  h = undoHistory(h);
  assert.equal(h.present, 'b');
  assert.deepEqual(h.past, ['a']);
  assert.deepEqual(h.future, ['c']);

  h = undoHistory(h);
  assert.equal(h.present, 'a');
  assert.deepEqual(h.future, ['b', 'c']);
  assert.equal(canUndo(h), false);
  assert.equal(undoHistory(h), h, 'undo at the start is a no-op');

  h = redoHistory(h);
  assert.equal(h.present, 'b');
  h = redoHistory(h);
  assert.equal(h.present, 'c');
  assert.deepEqual(h.past, ['a', 'b']);
  assert.equal(canRedo(h), false);
  assert.equal(redoHistory(h), h, 'redo at the end is a no-op');
});

test('a new push after undo clears the redo future', () => {
  let h = createHistory(1);
  h = pushHistory(h, 2);
  h = pushHistory(h, 3);
  h = undoHistory(h);
  assert.equal(canRedo(h), true);
  h = pushHistory(h, 99);
  assert.deepEqual(h.future, []);
  assert.deepEqual(h.past, [1, 2]);
  assert.equal(h.present, 99);
});

test('past is capped at maxEntries, dropping the oldest entries', () => {
  let h = createHistory(0, 3);
  for (let i = 1; i <= 10; i++) h = pushHistory(h, i);
  assert.deepEqual(h.past, [7, 8, 9]);
  assert.equal(h.present, 10);
  h = undoHistory(undoHistory(undoHistory(h)));
  assert.equal(h.present, 7);
  assert.equal(canUndo(h), false);
});

test('isEqual guard skips no-op pushes and keeps the redo future', () => {
  const sameBpm = (a: { bpm: number }, b: { bpm: number }) => a.bpm === b.bpm;
  let h = createHistory({ bpm: 90 });
  h = pushHistory(h, { bpm: 100 }, sameBpm);
  h = undoHistory(h);
  const before = h;
  h = pushHistory(h, { bpm: 90 }, sameBpm);
  assert.equal(h, before, 'equal push returns the same state object');
  assert.equal(canRedo(h), true);

  // Default comparison is reference identity.
  const obj = { bpm: 1 };
  const h2 = createHistory(obj);
  assert.equal(pushHistory(h2, obj), h2);
  assert.notEqual(pushHistory(h2, { bpm: 1 }), h2);
});

test('clearHistory empties past and future but keeps present and cap', () => {
  let h = createHistory('x', 7);
  h = pushHistory(h, 'y');
  h = pushHistory(h, 'z');
  h = undoHistory(h);
  const cleared = clearHistory(h);
  assert.deepEqual(cleared, { past: [], present: 'y', future: [], maxEntries: 7 });
  assert.equal(canUndo(cleared), false);
  assert.equal(canRedo(cleared), false);
});
