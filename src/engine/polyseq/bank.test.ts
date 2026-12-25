import test from 'node:test';
import assert from 'node:assert/strict';
import { addFamily, captureSnapshot, createBank, deleteSnapshot, editFamily, nextLetter, playFamily, recallSnapshot, removeFamily, setEditTarget, setPlayTarget, updateEditPattern } from './bank';
import { PolySeqDriver } from './driver';
import { sanitizePolyBank } from './persist';
import { createLane, createPattern, createStep } from './types';
import { createEvolve } from './evolve';

const mk = () => createPattern({ lanes: [createLane({ length: 4, steps: Array.from({ length: 4 }, (_, i) => createStep({ on: true, midi: 60 + i })) })] });

test('families A-Z, each with own key; edit and play targets are independent', () => {
  let b = createBank(mk());
  b = addFamily(b, b.families[0].id);
  assert.equal(b.families.map((f) => f.letter).join(''), 'AB');
  assert.equal(editFamily(b).letter, 'B');
  assert.equal(playFamily(b).letter, 'A');
  const pat = { ...editFamily(b).pattern, key: { root: 2, scaleId: 'dorian' } };
  b = updateEditPattern(b, pat);
  assert.equal(b.families[0].pattern.key, undefined);
  assert.equal(b.families[1].pattern.key?.scaleId, 'dorian');
  assert.notEqual(b.families[0].pattern.lanes[0].id, b.families[1].pattern.lanes[0].id);
  b = setPlayTarget(setEditTarget(b, b.families[0].id), b.families[1].id);
  assert.equal(editFamily(b).letter, 'A');
  assert.equal(playFamily(b).letter, 'B');
  b = removeFamily(b, b.families[1].id);
  assert.equal(b.families.length, 1);
  assert.equal(b.playId, b.families[0].id);
  assert.equal(removeFamily(b, b.families[0].id).families.length, 1);
  let big = createBank();
  for (let i = 0; i < 30; i++) big = addFamily(big);
  assert.equal(big.families.length, 26);
  assert.equal(nextLetter(big), undefined);
});

test('snapshot captures evolved lanes and recall restores them', () => {
  const evo = createEvolve({ enabled: { pitch: true } as never, amount: 1, bounds: { pitch: { min: 40, max: 90 } } as never });
  const pattern = createPattern({ bpm: 240, seed: 9, lanes: [{ ...mk().lanes[0], evolve: evo }] });
  let b = createBank(pattern);
  let t = 0;
  const d = new PolySeqDriver(() => playFamily(b).pattern, { now: () => t, onEvent: () => {}, setTimer: () => 0, clearTimer: () => {} });
  d.start();
  for (t = 0; t < 4; t += 0.1) d.tick();
  const lanes = d.snapshotLanes();
  assert.notDeepEqual(lanes[0].steps.map((s) => s.midi), [60, 61, 62, 63]);
  b = captureSnapshot(b, b.editId, lanes);
  const snap = b.families[0].snapshots[0];
  assert.equal(snap.name, 'A1');
  b = recallSnapshot(b, b.editId, snap.id);
  assert.deepEqual(b.families[0].pattern.lanes[0].steps.map((s) => s.midi), lanes[0].steps.map((s) => s.midi));
  b = deleteSnapshot(b, b.editId, snap.id);
  assert.equal(b.families[0].snapshots.length, 0);
});

test('bank persistence round-trips, wraps legacy patterns, rejects junk', () => {
  let b = addFamily(createBank(mk()));
  b = captureSnapshot(b, b.editId, mk().lanes, 'Peak');
  const back = sanitizePolyBank(JSON.parse(JSON.stringify(b)))!;
  assert.equal(back.families.length, 2);
  assert.equal(back.families[1].snapshots[0].name, 'Peak');
  assert.equal(back.editId, b.editId);
  const legacy = sanitizePolyBank(undefined, JSON.parse(JSON.stringify(mk())))!;
  assert.equal(legacy.families[0].letter, 'A');
  assert.equal(sanitizePolyBank({ families: [{ letter: 'Z' }] }), undefined);
  assert.equal(sanitizePolyBank('x'), undefined);
});
