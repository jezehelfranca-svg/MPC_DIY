import test from 'node:test';
import assert from 'node:assert/strict';
import { listControls } from '../engine/polyseq/midiMap';
import { groupControls, formatBeats } from './polySeqMidiUi';

test('groupControls splits transport, lanes, families', () => {
  const g = groupControls(listControls(2, ['A', 'B']));
  assert.deepEqual(g.map((x) => x.id), ['transport', 'lanes', 'families']);
  assert.equal(g[0].controls.length, 3);
  assert.equal(g[1].controls.length, 6);
  assert.equal(g[2].controls.length, 2);
});

test('groupControls drops empty groups', () => {
  assert.deepEqual(groupControls(listControls(0, [])).map((x) => x.id), ['transport']);
});

test('formatBeats', () => {
  assert.equal(formatBeats(17.5, 2), '35 beats');
  assert.equal(formatBeats(4, 1), '4 beats');
});
