import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeMarkers, slicesFromBoundaries, boundariesFromSlices, insertMarkerAt, moveBoundary,
  removeBoundary, findSliceAt, snapToZeroCrossing, snapAllToZeroCrossings, chopRegions, chopBpmGrid, makeId,
} from './markers';
import {
  cloneSample, normalizeRegion, reverseRegion, fadeRegion, cropToTrim, replaceRegion, regionPeak,
} from './regionDsp';
import { slicesToDrumProgram } from './drumProgram';
import { bankForSliceCount, cropSampleToTrimWithSlices, programToPadPatches } from './programBridge';
import {
  MAX_UNDO_BYTES, addSamples, commitSampleEdit, estimateSampleBytes, getChopState, removeSample, undoSampleEdit,
} from './chopStore';
import type { AudioSample, SliceMarker } from './types';
import { MAX_SLICES } from './types';

function mk(data: number[][], s = 0, e = data[0].length): AudioSample {
  return {
    id: 'a', name: 'A', sampleRate: 44100,
    channels: data.map((d) => new Float32Array(d)),
    totalFrames: data[0].length, trimStartFrame: s, trimEndFrame: e,
  };
}
function contiguous(sl: SliceMarker[], s: number, e: number) {
  assert.equal(sl[0].startFrame, s);
  assert.equal(sl[sl.length - 1].endFrame, e);
  for (let i = 0; i < sl.length; i++) {
    assert.ok(sl[i].endFrame > sl[i].startFrame);
    if (i > 0) assert.equal(sl[i - 1].endFrame, sl[i].startFrame);
  }
}

test('makeId is unique', () => {
  const ids = new Set(Array.from({ length: 500 }, () => makeId('x')));
  assert.equal(ids.size, 500);
});

test('normalizeMarkers sorts, clamps, drops overlap, caps', () => {
  const r = normalizeMarkers([
    { id: 'b', startFrame: 50, endFrame: 120 },
    { id: 'a', startFrame: -10, endFrame: 60 },
    { id: 'z', startFrame: 70, endFrame: 70 },
  ], 0, 100);
  assert.deepEqual(r, [
    { id: 'a', startFrame: 0, endFrame: 60 },
    { id: 'b', startFrame: 60, endFrame: 100 },
  ]);
  const many = Array.from({ length: 100 }, (_, i) => ({ id: `s${i}`, startFrame: i * 10, endFrame: i * 10 + 10 }));
  assert.equal(normalizeMarkers(many, 0, 1000).length, MAX_SLICES);
});

test('slicesFromBoundaries dedupes and drops edges', () => {
  const sl = slicesFromBoundaries([50, 50, 0, 100, 20, 200], 0, 100);
  assert.deepEqual(sl.map((s) => [s.startFrame, s.endFrame]), [[0, 20], [20, 50], [50, 100]]);
  contiguous(sl, 0, 100);
  assert.deepEqual(boundariesFromSlices(sl), [20, 50]);
});

test('insert, move, remove, findSliceAt', () => {
  let sl = insertMarkerAt([], 40, 0, 100);
  assert.equal(sl.length, 2);
  const leftId = sl[0].id;
  sl = insertMarkerAt(sl, 70, 0, 100);
  contiguous(sl, 0, 100);
  assert.equal(sl[0].id, leftId);
  assert.equal(insertMarkerAt(sl, 40, 0, 100).length, 3);
  assert.equal(insertMarkerAt(sl, 0, 0, 100).length, 3);
  assert.equal(insertMarkerAt(sl, 100, 0, 100).length, 3);
  assert.equal(findSliceAt(sl, 0), 0);
  assert.equal(findSliceAt(sl, 40), 1);
  assert.equal(findSliceAt(sl, 99), 2);
  assert.equal(findSliceAt(sl, 100), -1);
  const m = moveBoundary(sl, 1, 500);
  assert.equal(m[1].startFrame, 69);
  assert.equal(m[0].endFrame, 69);
  assert.equal(moveBoundary(sl, 1, -5)[1].startFrame, 1);
  assert.deepEqual(moveBoundary(sl, 0, 10), sl);
  const r = removeBoundary(sl, 1);
  assert.equal(r.length, 2);
  assert.equal(r[0].id, leftId);
  assert.equal(r[0].endFrame, 70);
  contiguous(r, 0, 100);
  const full = chopRegions(0, 10000, MAX_SLICES);
  assert.equal(insertMarkerAt(full, 5, 0, 10000).length, MAX_SLICES);
});

test('zero crossing snap on sine', () => {
  const n = 2000;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = Math.sin((2 * Math.PI * i) / 100 + 0.3);
  const f = snapToZeroCrossing([x], 520);
  assert.ok(Math.abs(f - 520) <= 50);
  assert.ok(x[f - 1] * x[f] <= 0);
  assert.equal(snapToZeroCrossing([new Float32Array(100).fill(1)], 50), 50);
  const sl = snapAllToZeroCrossings([x], slicesFromBoundaries([520, 1020], 0, n));
  contiguous(sl, 0, n);
  assert.equal(sl.length, 3);
  for (const b of boundariesFromSlices(sl)) assert.ok(x[b - 1] * x[b] <= 0);
});

test('chopRegions equal and non-divisible', () => {
  const a = chopRegions(0, 1000, 8);
  assert.equal(a.length, 8);
  assert.ok(a.every((s) => s.endFrame - s.startFrame === 125));
  contiguous(a, 0, 1000);
  const b = chopRegions(10, 110, 3);
  contiguous(b, 10, 110);
  assert.deepEqual(b.map((s) => s.startFrame), [10, 43, 76]);
  const c = chopRegions(0, 5, 20);
  assert.equal(c.length, 5);
  assert.equal(chopRegions(0, 1000, 1000).length, MAX_SLICES);
});

test('chopBpmGrid count', () => {
  const g = chopBpmGrid(0, 88200, { bars: 2, beatsPerBar: 4, timeDivision: 16 });
  assert.equal(g.length, 32);
  contiguous(g, 0, 88200);
  assert.equal(chopBpmGrid(0, 100000, { bars: 8, beatsPerBar: 4, timeDivision: 32 }).length, MAX_SLICES);
});

test('normalize only inside region', () => {
  const s = mk([[0.1, 0.2, -0.25, 0.1, 0.9], [0, 0.1, 0.05, 0, 0.5]], 1, 4);
  const n = normalizeRegion(s);
  assert.ok(Math.abs(regionPeak(n) - 1) < 1e-6);
  assert.equal(n.channels[0][0], s.channels[0][0]);
  assert.equal(n.channels[0][4], s.channels[0][4]);
  assert.equal(s.channels[0][2], -0.25);
  const silent = normalizeRegion(mk([[0, 0, 0]]));
  assert.ok(silent.channels[0].every((v) => v === 0));
});

test('reverse only in region', () => {
  const s = mk([[1, 2, 3, 4, 5]], 1, 4);
  const r = reverseRegion(s);
  assert.deepEqual(Array.from(r.channels[0]), [1, 4, 3, 2, 5]);
  assert.deepEqual(Array.from(s.channels[0]), [1, 2, 3, 4, 5]);
});

test('fades', () => {
  const s = mk([[1, 1, 1, 1, 1]], 0, 5);
  const li = fadeRegion(s, 'in', 'linear').channels[0];
  assert.deepEqual(Array.from(li), [0, 0.25, 0.5, 0.75, 1]);
  const lo = fadeRegion(s, 'out', 'linear').channels[0];
  assert.deepEqual(Array.from(lo), [1, 0.75, 0.5, 0.25, 0]);
  const ei = fadeRegion(s, 'in', 'exponential').channels[0];
  assert.ok(Math.abs(ei[2] - 0.25) < 1e-6);
  const eo = fadeRegion(s, 'out', 'exponential', 3).channels[0];
  assert.ok(Math.abs(eo[1] - 0.75 ** 3) < 1e-6);
  const one = fadeRegion(mk([[1, 1]], 0, 1), 'in', 'linear').channels[0];
  assert.equal(one[0], 0);
  assert.equal(one[1], 1);
});

test('clone independence', () => {
  const s = mk([[1, 2, 3]]);
  const c = cloneSample(s, 'new');
  assert.equal(c.id, 'new');
  assert.equal(c.name, 'A Copy');
  c.channels[0][0] = 99;
  assert.equal(s.channels[0][0], 1);
  assert.equal(cloneSample(s, 'n2', 'X').name, 'X');
});

test('crop and replaceRegion', () => {
  const s = mk([[1, 2, 3, 4, 5, 6]], 2, 4);
  const c = cropToTrim(s);
  assert.deepEqual(Array.from(c.channels[0]), [3, 4]);
  assert.equal(c.totalFrames, 2);
  assert.equal(c.trimStartFrame, 0);
  assert.equal(c.trimEndFrame, 2);
  const st = mk([[1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5, 6]], 2, 4);
  const r = replaceRegion(st, [new Float32Array([9, 9, 9])]);
  assert.equal(r.totalFrames, 7);
  assert.equal(r.trimEndFrame, 5);
  assert.deepEqual(Array.from(r.channels[1]), [1, 2, 9, 9, 9, 5, 6]);
  assert.equal(r.channels[0].length, 7);
  assert.equal(st.totalFrames, 6);
});

// ---- Milestone 2: choke group, auto-crop, undo byte budget ----
test('programToPadPatches honors custom chokeGroup (0, clamp, default)', () => {
  const s = mk([Array.from({ length: 100 }, (_, i) => i / 100)]);
  const slices = [{ id: 'a', startFrame: 0, endFrame: 50 }, { id: 'b', startFrame: 50, endFrame: 100 }];
  const prog = slicesToDrumProgram(s, slices);
  const groups = (opts?: { chokeGroup?: number }) =>
    programToPadPatches(s, prog, 'C', opts).map((p) => p.patch.chokeGroup);
  assert.deepEqual(groups(), [3, 3]);
  assert.deepEqual(groups({ chokeGroup: 0 }), [0, 0]);
  assert.deepEqual(groups({ chokeGroup: 2 }), [2, 2]);
  assert.deepEqual(groups({ chokeGroup: 9 }), [4, 4]);
  assert.deepEqual(groups({ chokeGroup: -3 }), [0, 0]);
  assert.deepEqual(groups({ chokeGroup: 1.6 }), [2, 2]);
});

test('cropSampleToTrimWithSlices leaves untrimmed samples unchanged', () => {
  const s = mk([[1, 2, 3, 4, 5, 6, 7, 8]]);
  const slices = [{ id: 'a', startFrame: 0, endFrame: 8 }];
  const r = cropSampleToTrimWithSlices(s, slices);
  assert.equal(r.sample, s);
  assert.equal(r.slices, slices);
});

test('cropSampleToTrimWithSlices crops audio and shifts slices', () => {
  const s = mk([[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]], 2, 8);
  const slices = [
    { id: 'a', startFrame: 2, endFrame: 5 },
    { id: 'b', startFrame: 5, endFrame: 8 },
  ];
  const r = cropSampleToTrimWithSlices(s, slices);
  assert.equal(r.sample.totalFrames, 6);
  assert.equal(r.sample.trimStartFrame, 0);
  assert.equal(r.sample.trimEndFrame, 6);
  assert.deepEqual(Array.from(r.sample.channels[0]), [2, 3, 4, 5, 6, 7]);
  assert.deepEqual(r.slices, [
    { id: 'a', startFrame: 0, endFrame: 3 },
    { id: 'b', startFrame: 3, endFrame: 6 },
  ]);
  // slices outside the trim region are clamped / dropped
  const r2 = cropSampleToTrimWithSlices(s, [
    { id: 'x', startFrame: 0, endFrame: 4 },
    { id: 'y', startFrame: 8, endFrame: 10 },
  ]);
  assert.deepEqual(r2.slices, [{ id: 'x', startFrame: 0, endFrame: 2 }]);
});

test('chopStore undo is capped by byte budget but keeps the latest state', () => {
  assert.equal(MAX_UNDO_BYTES, 256 * 1024 * 1024);
  assert.equal(estimateSampleBytes(mk([[0, 0, 0], [0, 0, 0]])), 24);

  // "Large" samples: tiny real buffers that claim 40M frames (~160MB mono each).
  const big = (name: string): AudioSample => ({
    id: 'bytes-test', name, sampleRate: 44100,
    channels: [new Float32Array(4)],
    totalFrames: 40_000_000, trimStartFrame: 0, trimEndFrame: 40_000_000,
  });
  try {
    addSamples([big('v-base')]);
    for (let i = 0; i < 5; i++) commitSampleEdit('bytes-test', big(`v${i}`));
    let entry = getChopState().pool.find((e) => e.sample.id === 'bytes-test')!;
    assert.equal(entry.undo.length, 1); // 2 x 160MB > 256MB -> only the newest survives
    assert.equal(entry.undo[0].name, 'v3');
    assert.ok(undoSampleEdit('bytes-test'));
    entry = getChopState().pool.find((e) => e.sample.id === 'bytes-test')!;
    assert.equal(entry.sample.name, 'v3');
    removeSample('bytes-test');

    // Small samples still obey the 10-entry count cap.
    addSamples([mk([[1, 2, 3, 4]])]);
    for (let i = 0; i < 15; i++) commitSampleEdit('a', { ...mk([[1, 2, 3, 4]]), name: `s${i}` });
    assert.equal(getChopState().pool.find((e) => e.sample.id === 'a')!.undo.length, 10);
  } finally {
    // Always clean shared store state, even when an assertion above throws.
    removeSample('bytes-test');
    removeSample('a');
  }
});

test('bankForSliceCount shifts Bank D to Bank C when 17+ slices need two banks', () => {
  assert.equal(bankForSliceCount(16, 'D'), 'D');
  assert.equal(bankForSliceCount(17, 'D'), 'C');
});
