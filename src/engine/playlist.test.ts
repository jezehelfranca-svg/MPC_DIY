import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendSequenceClip,
  duplicateBlockClip,
  getPlaylistTotalBars,
  moveBlockOrder,
  removeBlockClip,
  setBlockRepeats,
  songBlocksToTimeline,
} from './playlist';
import { computeSongTotalBars, DEMO_SEQUENCES, setSequenceBarLength, type SongBlock } from './sequencerLogic';

const [boombap, neosoul, trap] = DEMO_SEQUENCES;
const sequences = [boombap, setSequenceBarLength(neosoul, 4), setSequenceBarLength(trap, 2)];

const blocks = (): SongBlock[] => [
  { id: 'a', seqId: boombap.id, repeats: 2 },
  { id: 'b', seqId: neosoul.id, repeats: 1 },
  { id: 'c', seqId: boombap.id, repeats: 3, layers: [{ seqId: trap.id, muted: false, volume: 0.8 }] },
];

test('songBlocksToTimeline accumulates start bars from length x repeats', () => {
  const clips = songBlocksToTimeline(blocks(), sequences);
  assert.deepEqual(
    clips.map((c) => [c.id, c.blockIndex, c.startBar, c.lengthBars, c.repeats, c.layerCount]),
    [
      ['a', 0, 0, 2, 2, 0],
      ['b', 1, 2, 4, 1, 0],
      ['c', 2, 6, 6, 3, 1], // the 2-bar layer stretches the 1-bar main sequence
    ]
  );
  assert.equal(getPlaylistTotalBars(blocks(), sequences), 12);
  assert.equal(getPlaylistTotalBars(blocks(), sequences), computeSongTotalBars(blocks(), sequences));
});

test('songBlocksToTimeline skips unresolvable blocks and ignores muted layers', () => {
  const list: SongBlock[] = [
    { id: 'gone', seqId: 'deleted', repeats: 2 },
    { id: 'ok', seqId: boombap.id, repeats: 99, layers: [{ seqId: trap.id, muted: true, volume: 1 }] },
  ];
  const clips = songBlocksToTimeline(list, sequences);
  assert.equal(clips.length, 1);
  assert.deepEqual(
    [clips[0].blockIndex, clips[0].startBar, clips[0].lengthBars, clips[0].repeats, clips[0].layerCount],
    [1, 0, 8, 8, 0]
  );
  assert.deepEqual(songBlocksToTimeline([], sequences), []);
  assert.equal(getPlaylistTotalBars([], sequences), 0);
});

test('appendSequenceClip adds a single-repeat block with a unique id', () => {
  const original = blocks();
  let next = original;
  for (let i = 0; i < 50; i++) next = appendSequenceClip(next, boombap.id);
  assert.equal(original.length, 3, 'input untouched');
  assert.equal(next.length, 53);
  assert.equal(new Set(next.map((b) => b.id)).size, 53);
  assert.equal(next[3].seqId, boombap.id);
  assert.equal(next[3].repeats, 1);
});

test('duplicateBlockClip inserts a deep copy with a unique id after the source', () => {
  const original = blocks();
  const once = duplicateBlockClip(original, 'c');
  const twice = duplicateBlockClip(once, 'c');
  assert.equal(original.length, 3);
  assert.equal(twice.length, 5);
  assert.equal(new Set(twice.map((b) => b.id)).size, 5);
  assert.deepEqual({ ...once[3], id: 'c' }, original[2]);
  assert.notEqual(once[3].layers, once[2].layers);
  assert.notEqual(once[3].layers![0], once[2].layers![0]);
  assert.equal(duplicateBlockClip(original, 'missing'), original);
});

test('setBlockRepeats clamps to 1..8', () => {
  const repeatsAfter = (value: number) => setBlockRepeats(blocks(), 'a', value)[0].repeats;
  assert.equal(repeatsAfter(0), 1);
  assert.equal(repeatsAfter(-4), 1);
  assert.equal(repeatsAfter(5), 5);
  assert.equal(repeatsAfter(3.7), 3);
  assert.equal(repeatsAfter(50), 8);
  assert.equal(repeatsAfter(NaN), 1);
  assert.equal(setBlockRepeats(blocks(), 'a', 4)[1].repeats, 1, 'other blocks untouched');
});

test('moveBlockOrder reorders without mutating the input', () => {
  const original = blocks();
  const ids = (list: SongBlock[]) => list.map((b) => b.id);
  assert.deepEqual(ids(moveBlockOrder(original, 0, 2)), ['b', 'c', 'a']);
  assert.deepEqual(ids(moveBlockOrder(original, 2, 0)), ['c', 'a', 'b']);
  assert.deepEqual(ids(moveBlockOrder(original, 0, 99)), ['b', 'c', 'a']);
  assert.equal(moveBlockOrder(original, 7, 0), original);
  assert.deepEqual(ids(original), ['a', 'b', 'c']);
});

test('removeBlockClip drops only the requested block', () => {
  const original = blocks();
  assert.deepEqual(removeBlockClip(original, 'b').map((b) => b.id), ['a', 'c']);
  assert.equal(removeBlockClip(original, 'missing').length, 3);
  assert.equal(original.length, 3);
});
