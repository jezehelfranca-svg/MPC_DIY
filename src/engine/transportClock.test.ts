import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectDueSteps,
  isDue,
  nearestStep,
  pruneTimeline,
  stepDurationSec,
  stepPlayTime,
  swingOffsetSec,
} from './transportClock';

test('step length at 120 BPM is a 16th note (0.125 s)', () => {
  assert.equal(stepDurationSec(120), 0.125);
});

test('swing delays only odd steps and 50% is straight', () => {
  assert.equal(swingOffsetSec(0, 90, 66), 0);
  assert.ok(swingOffsetSec(1, 90, 66) > 0);
  assert.equal(swingOffsetSec(1, 90, 50), 0);
  assert.equal(stepPlayTime(2, 0, 90, 66), 2);
  assert.ok(stepPlayTime(2, 1, 90, 66) > 2);
});

test('isDue uses the lookahead window', () => {
  assert.equal(isDue(1.05, 1.0, 0.1), true);
  assert.equal(isDue(1.1, 1.0, 0.1), false);
});

test('collectDueSteps schedules every step inside the window at exact times and wraps', () => {
  const r = collectDueSteps({ nextGridTime: 1.0, nextStep: 14, now: 1.0, bpm: 120, swing: 50, wrapAt: 16, lookahead: 0.3 });
  assert.deepEqual(r.due.map((d) => d.step), [14, 15, 0]);
  assert.deepEqual(r.due.map((d) => d.time), [1.0, 1.125, 1.25]);
  assert.equal(r.nextStep, 1);
  assert.equal(r.nextGridTime, 1.375);
});

test('collectDueSteps drops steps that are far too late instead of bursting them', () => {
  const r = collectDueSteps({ nextGridTime: 0, nextStep: 0, now: 2, bpm: 120, swing: 50, wrapAt: 16 });
  assert.ok(r.due.every((d) => d.time >= 2 - 0.25));
  assert.ok(r.nextGridTime >= 2);
});

test('nearestStep snaps a slightly early hit forward to the coming step', () => {
  const tl = [
    { time: 1.0, localStep: 3 },
    { time: 1.125, localStep: 4 },
  ];
  assert.equal(nearestStep(tl, 1.11), 4); // 15 ms early -> step 4, not 3
  assert.equal(nearestStep(tl, 1.03), 3); // 30 ms late -> stays on 3
  assert.equal(nearestStep([], 1), null);
});

test('pruneTimeline keeps only recent entries', () => {
  const tl = [
    { time: 0, localStep: 0 },
    { time: 5, localStep: 1 },
  ];
  assert.deepEqual(pruneTimeline(tl, 6, 2), [{ time: 5, localStep: 1 }]);
});

import { cutterPeriodBeats, dottedEighthSec, gateEdges, hpfCutoffHz, lpfCutoffHz, stutterPeriodBeats, tapeStopRate } from './performFx';

test('perform FX knobs at 0 are transparent', () => {
  assert.equal(lpfCutoffHz(0), 20000);
  assert.equal(hpfCutoffHz(0), 20);
  assert.equal(tapeStopRate(0), 1);
  assert.equal(stutterPeriodBeats(0), 0);
  assert.equal(cutterPeriodBeats(0), 0);
});

test('dub delay is a dotted eighth of the tempo', () => {
  assert.equal(dottedEighthSec(120), 0.375);
  assert.equal(dottedEighthSec(80), 0.5625);
});

test('stutter gate edges are locked to the transport anchor', () => {
  // 120 BPM, 1/8 note gate (0.25 s), anchor at t=1
  const edges = gateEdges(1, 1.5, 1, 120, 0.5, 0.5);
  assert.deepEqual(edges, [
    { time: 1, open: true },
    { time: 1.125, open: false },
    { time: 1.25, open: true },
    { time: 1.375, open: false },
  ]);
  // Next window continues without duplicates
  assert.deepEqual(gateEdges(1.5, 1.6, 1, 120, 0.5, 0.5), [{ time: 1.5, open: true }]);
});
