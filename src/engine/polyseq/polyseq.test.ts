import test from 'node:test';
import assert from 'node:assert/strict';
import { collectEvents, createPlayerState } from './player';
import { audibleLanes, createLane, createPattern, createStep, realignSteps, reorderLane, setLaneLength } from './types';

const on = (p: Partial<ReturnType<typeof createStep>> = {}) => createStep({ on: true, ...p });
function lane(len: number, division: '1/16' | '1/8' = '1/16', extra: object = {}) {
  return createLane({ length: len, division, steps: Array.from({ length: len }, () => on()), ...extra });
}
function notes(p: ReturnType<typeof createPattern>, secs: number) {
  const st = createPlayerState(0);
  return collectEvents(st, p, secs).filter((e) => e.type === 'note');
}

test('lane lengths are clamped to 1..64 and steps follow', () => {
  assert.equal(createLane({ length: 99 }).length, 64);
  assert.equal(createLane({ length: 0 }).steps.length, 1);
  const l = setLaneLength(lane(8), 12);
  assert.equal(l.steps.length, 12);
  assert.equal(l.steps[8].on, false);
});

test('lanes of 5 and 7 steps realign after 35 steps', () => {
  const a = lane(5), b = lane(7);
  assert.equal(realignSteps([a, b]), 35 / 4);
  const p = createPattern({ bpm: 60, lanes: [a, b] });
  const ev = notes(p, 35 / 4 + 0.01);
  const firstA = ev.filter((e) => e.laneId === a.id && e.step === 0).map((e) => e.time);
  const firstB = ev.filter((e) => e.laneId === b.id && e.step === 0).map((e) => e.time);
  assert.equal(firstA[0], 0);
  assert.equal(firstB[0], 0);
  assert.ok(Math.abs(firstA[7] - 35 / 4) < 1e-9 && Math.abs(firstB[5] - 35 / 4) < 1e-9);
});

test('division sets the lane clock rate', () => {
  const p = createPattern({ bpm: 120, lanes: [lane(4, '1/8')] });
  const ev = notes(p, 1.01);
  assert.deepEqual(ev.map((e) => e.time), [0, 0.25, 0.5, 0.75, 1.0]);
});

test('mute and solo', () => {
  const a = lane(4, '1/16', { solo: true }), b = lane(4, '1/16', { mute: true }), c = lane(4);
  assert.deepEqual(audibleLanes([a, b, c]).map((l) => l.id), [a.id]);
  assert.deepEqual(audibleLanes([b, c]).map((l) => l.id), [c.id]);
});

test('reorder lanes', () => {
  const [a, b, c] = [lane(2), lane(2), lane(2)];
  assert.deepEqual(reorderLane([a, b, c], 0, 2).map((l) => l.id), [b.id, c.id, a.id]);
});

test('ratchets split a step, ties extend the note and skip retrigger', () => {
  const l = createLane({ length: 4, steps: [on({ ratchets: 4 }), createStep(), createStep(), createStep()] });
  const ev = notes(createPattern({ bpm: 60, lanes: [l] }), 0.25);
  assert.equal(ev.length, 4);
  const t = createLane({ length: 4, steps: [on({ gate: 1 }), on({ tie: true, gate: 0.5 }), createStep(), createStep()] });
  const te = notes(createPattern({ bpm: 60, lanes: [t] }), 1);
  assert.equal(te.length, 1);
  assert.ok(Math.abs((te[0] as { durationSec: number }).durationSec - 0.375) < 1e-9);
});

test('loop condition 2 of 4 and seeded probability are deterministic', () => {
  const l = createLane({ length: 1, steps: [on({ loop: { n: 2, m: 4 } })] });
  const ev = notes(createPattern({ bpm: 240, lanes: [l] }), 8 * 0.0625 - 0.001);
  assert.deepEqual(ev.map((e) => Math.round(e.time / 0.0625)), [1, 5]);
  const pl = createLane({ length: 16, steps: Array.from({ length: 16 }, () => on({ probability: 0.5 })) });
  const p = createPattern({ bpm: 120, seed: 7, lanes: [pl] });
  assert.deepEqual(notes(p, 2).map((e) => e.time), notes(p, 2).map((e) => e.time));
  assert.ok(notes(p, 2).length > 0 && notes(p, 2).length < 16);
});

test('cc lane emits values on their steps', () => {
  const l = createLane({ length: 4, ccLanes: [{ id: 'c', cc: 74, values: [10, null, 90, null] }] });
  const ev = collectEvents(createPlayerState(0), createPattern({ bpm: 60, lanes: [l] }), 1).filter((e) => e.type === 'cc');
  assert.deepEqual(ev.map((e) => (e.type === 'cc' ? e.value : -1)), [10, 90]);
});

import { PolySeqDriver } from './driver';
test('driver schedules ahead, reads live edits, and stops', () => {
  let t = 0;
  const p = createPattern({ bpm: 60, lanes: [lane(4, '1/16')] });
  const got: number[] = [];
  const d = new PolySeqDriver(() => p, {
    now: () => t,
    onEvent: (e) => { if (e.type === 'note') got.push(e.time); },
    setTimer: () => 0,
    clearTimer: () => {},
  });
  d.start();
  assert.ok(d.running);
  t = 1;
  d.tick();
  assert.ok(got.length >= 4);
  d.stop();
  assert.equal(d.running, false);
  const n = got.length;
  d.tick();
  assert.equal(got.length, n);
});

import { sanitizePolyPattern } from './persist';
test('persist round-trips and rejects junk', () => {
  const p = createPattern({ bpm: 90, seed: 5, lanes: [lane(7, '1/8', { ccLanes: [{ id: 'c', cc: 74, values: [1, null, 3] }] })] });
  const back = sanitizePolyPattern(JSON.parse(JSON.stringify(p)))!;
  assert.equal(back.lanes[0].length, 7);
  assert.equal(back.lanes[0].division, '1/8');
  assert.deepEqual(back.lanes[0].ccLanes[0].values.slice(0, 3), [1, null, 3]);
  assert.equal(sanitizePolyPattern('x'), undefined);
  assert.equal(sanitizePolyPattern({ lanes: [{ length: 500, steps: [{ midi: 9999 }] }] })!.lanes[0].length, 64);
});

test('lane added mid-play joins at the frontier without a backlog', () => {
  const a = lane(4);
  const p = createPattern({ bpm: 60, lanes: [a] });
  const st = createPlayerState(0);
  collectEvents(st, p, 10);
  p.lanes = [a, createLane({ length: 1, steps: [on()] })];
  const ev = collectEvents(st, p, 10.5).filter((e) => e.type === 'note' && e.laneId === p.lanes[1].id);
  assert.ok(ev.length <= 3 && ev[0].time >= 9.9);
});

import { BUILTIN_SCALES, isInKey, quantizeMidi, sanitizeIntervals, stepInKey } from './scales';
import { createEvolve, evolveLane } from './evolve';

test('quantizer snaps to key, custom scales work, ties go down', () => {
  const cMaj = { root: 0, scaleId: 'major' };
  assert.equal(quantizeMidi(61, cMaj), 60); // C# between C and D: tie goes down
  assert.equal(quantizeMidi(66, cMaj), 65);
  const custom = [{ id: 'x', name: 'X', intervals: sanitizeIntervals([0, 4, 7, 15, -1]) }];
  assert.deepEqual(custom[0].intervals, [0, 3, 4, 7, 11]);
  assert.ok(isInKey(64, { root: 0, scaleId: 'x' }, custom));
  assert.equal(stepInKey(60, 2, cMaj), 64);
  assert.equal(stepInKey(60, -1, cMaj), 59);
  assert.ok(BUILTIN_SCALES.every((s) => s.intervals[0] === 0));
});

test('evolution stays inside bounds and key, is deterministic, and freezes', () => {
  const key = { root: 0, scaleId: 'pentatonic-minor' };
  const l = createLane({
    length: 8,
    steps: Array.from({ length: 8 }, (_, i) => on({ midi: 60 + i })),
    evolve: createEvolve({
      enabled: { pitch: true, octave: true, velocity: true, probability: true, gate: true, ratchets: true, glide: true, cc: false },
      bounds: { pitch: { min: 55, max: 72 }, velocity: { min: 0.5, max: 0.7 }, ratchets: { min: 1, max: 2 } } as never,
      amount: 1,
    }),
  });
  const p = createPattern({ bpm: 240, seed: 3, key, lanes: [l] });
  const run = () => {
    const st = createPlayerState(0);
    return collectEvents(st, p, 0.0625 * 8 * 40 + 0.001).filter((e) => e.type === 'note') as Extract<ReturnType<typeof collectEvents>[number], { type: 'note' }>[];
  };
  const a = run();
  assert.deepEqual(a.map((e) => e.midi), run().map((e) => e.midi));
  for (const e of a) {
    assert.ok(isInKey(e.midi, key));
    assert.ok(e.midi >= 55 && e.midi <= 72, `midi ${e.midi}`);
    assert.ok(e.velocity >= 0.5 - 1e-9 && e.velocity <= 0.7 + 1e-9 || e.time < 0.0625 * 8);
  }
  assert.ok(new Set(a.map((e) => e.midi)).size > 3);
  // frozen: generative=false keeps the written (quantized) pattern forever
  const frozen = { ...p, generative: false };
  const st = createPlayerState(0);
  const f = collectEvents(st, frozen, 0.0625 * 8 * 10).filter((e) => e.type === 'note') as { midi: number; step: number }[];
  const first = f.filter((e) => e.step === 2).map((e) => e.midi);
  assert.ok(first.length > 3 && new Set(first).size === 1);
  // direct call
  const out = evolveLane(l, { steps: l.steps, cc: [] }, l.evolve!, key, [], 1, 0, 1);
  assert.equal(out.steps.length, 8);
});
