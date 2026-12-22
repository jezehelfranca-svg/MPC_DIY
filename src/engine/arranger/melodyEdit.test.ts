import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMelodyEdit,
  createMelodyEditState,
  deleteNotes,
  mergeNotes,
  quantizeNotes,
  setQuantize,
  splitNote,
  transposeNotes,
} from './melodyEdit';
import type { DraftNote } from './types';

const n = (midi: number, startTick: number, durationTicks = 480, velocity = 0.8): DraftNote => ({
  midi, startTick, durationTicks, velocity,
});
const NOTES = [n(60, 0), n(64, 480, 480, 0.5), n(67, 960, 960, 0.9)];
const freeze = () => NOTES.map((x) => Object.freeze({ ...x }));

test('deleteNotes drops the chosen notes and ignores bad indices', () => {
  const src = freeze();
  assert.deepEqual(deleteNotes(src, [1, 7, -1, 0.5]), [NOTES[0], NOTES[2]]);
  assert.equal(src.length, 3);
  assert.deepEqual(deleteNotes([], [0]), []);
  assert.deepEqual(deleteNotes(src, []), NOTES);
});

test('transposeNotes shifts and clamps to 0..127', () => {
  const src = freeze();
  assert.deepEqual(transposeNotes(src, [0, 9], 12).map((x) => x.midi), [72, 64, 67]);
  assert.equal(transposeNotes([n(125, 0)], [0], 12)[0].midi, 127);
  assert.equal(transposeNotes([n(3, 0)], [0], -12)[0].midi, 0);
  assert.equal(src[0].midi, 60);
  assert.deepEqual(transposeNotes([], [0], 12), []);
});

test('results are sorted by start then pitch', () => {
  const out = transposeNotes([n(67, 480), n(72, 0), n(60, 0)], [], 0);
  assert.deepEqual(out.map((x) => [x.startTick, x.midi]), [[0, 60], [0, 72], [480, 67]]);
});

test('splitNote cuts strictly inside a note only', () => {
  const out = splitNote(freeze(), 2, 1440);
  assert.deepEqual(out.slice(2), [n(67, 960, 480, 0.9), n(67, 1440, 480, 0.9)]);
  for (const tick of [960, 1920, 0, 5000, 1000.5]) assert.deepEqual(splitNote(freeze(), 2, tick), NOTES);
  assert.deepEqual(splitNote(freeze(), 9, 100), NOTES);
  assert.deepEqual(splitNote([], 0, 100), []);
});

test('mergeNotes spans first to last with first pitch and max velocity', () => {
  assert.deepEqual(mergeNotes(freeze(), [2, 1]), [NOTES[0], n(64, 480, 1440, 0.9)]);
  // A later, shorter note inside an earlier one does not shorten the result.
  assert.deepEqual(mergeNotes([n(60, 0, 1920), n(62, 480, 100)], [0, 1]), [n(60, 0, 1920)]);
  assert.deepEqual(mergeNotes(freeze(), [1]), NOTES);
  assert.deepEqual(mergeNotes(freeze(), [1, 1, 8]), NOTES);
  assert.deepEqual(mergeNotes([], [0, 1]), []);
});

test('quantizeNotes snaps starts, floors lengths and stays inside the range', () => {
  assert.deepEqual(quantizeNotes([n(60, 130, 50)], 240), [n(60, 240, 240)]);
  assert.deepEqual(quantizeNotes([n(60, 1900, 20)], 480, 1920), [n(60, 1440, 480)]);
  assert.deepEqual(quantizeNotes([n(60, 13, 57)], 0), [n(60, 13, 57)]);
  assert.deepEqual(quantizeNotes([], 480), []);
});

test('turning quantize off restores raw timing exactly', () => {
  const raw = [n(60, 17, 33), n(62, 499, 701), n(64, 1234, 111)];
  let state = createMelodyEditState(raw);
  for (const grid of [120, 480, 240] as const) state = setQuantize(state, grid);
  assert.notDeepEqual(state.current, raw);
  assert.deepEqual(setQuantize(state, 0).current, raw);
});

test('editing while quantized bakes; a no-op edit does not', () => {
  const state = setQuantize(createMelodyEditState([n(60, 17, 480), n(62, 499, 480)]), 480);
  assert.equal(applyMelodyEdit(state, splitNote(state.current, 0, 0)), state);
  const edited = applyMelodyEdit(state, deleteNotes(state.current, [1]));
  assert.equal(edited.quantizeGrid, 0);
  assert.deepEqual(edited.raw, [n(60, 0, 480)]);
  assert.deepEqual(edited.current, edited.raw);
});
