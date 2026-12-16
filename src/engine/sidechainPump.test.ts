import assert from 'node:assert/strict';
import test from 'node:test';
import { computePumpBeatEvents } from './sidechainPump';

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);

test('returns nothing for zero depth or an empty / inverted window', () => {
  assert.deepEqual(computePumpBeatEvents(0, 4, 0, 120, 0), []);
  assert.deepEqual(computePumpBeatEvents(0, 4, 0, 120, 0.001), []);
  assert.deepEqual(computePumpBeatEvents(4, 4, 0, 120, 1), []);
  assert.deepEqual(computePumpBeatEvents(5, 4, 0, 120, 1), []);
  assert.deepEqual(computePumpBeatEvents(0, 4, 0, 120, NaN), []);
});

test('emits one event per quarter note on the anchor grid, [from, to) exclusive of the end', () => {
  const ev = computePumpBeatEvents(10, 12, 10, 120, 1); // 0.5 s beats
  assert.equal(ev.length, 4);
  [10, 10.5, 11, 11.5].forEach((t, i) => close(ev[i].beatTime, t));
});

test('starts at the first beat >= fromSec and extends the grid backwards from a future anchor', () => {
  const ev = computePumpBeatEvents(10.2, 11.6, 10, 120, 1);
  assert.deepEqual(ev.map((e) => e.beatTime), [10.5, 11, 11.5]);
  const before = computePumpBeatEvents(0, 1, 5, 120, 1);
  assert.deepEqual(before.map((e) => e.beatTime), [0, 0.5]);
});

test('envelope timing and duck depth', () => {
  const [e] = computePumpBeatEvents(0, 0.1, 0, 120, 1);
  close(e.attackEnd, 0.012);
  close(e.recoveryEnd, 0.5 * 0.85);
  close(e.duckGain, 0.12);
  const [half] = computePumpBeatEvents(0, 0.1, 0, 120, 0.5);
  close(half.duckGain, 0.56);
});

test('clamps depth to [0,1] and bpm to [40,240]', () => {
  const [over] = computePumpBeatEvents(0, 0.1, 0, 120, 5);
  close(over.duckGain, 0.12);
  assert.equal(computePumpBeatEvents(0, 1, 0, 1000, 1).length, 4); // 240 bpm => 0.25 s beats
  assert.equal(computePumpBeatEvents(0, 3, 0, 1, 1).length, 2); // 40 bpm => 1.5 s beats
});

test('adjacent windows neither drop nor duplicate beats', () => {
  const a = computePumpBeatEvents(0, 1.25, 0, 120, 1);
  const b = computePumpBeatEvents(1.25, 3, 0, 120, 1);
  const all = computePumpBeatEvents(0, 3, 0, 120, 1);
  assert.deepEqual([...a, ...b].map((e) => e.beatTime), all.map((e) => e.beatTime));
});
