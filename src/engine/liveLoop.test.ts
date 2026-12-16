import assert from 'node:assert/strict';
import test from 'node:test';
import {
  barDurationSec,
  computeBarProgress,
  computeExactLoopFrames,
  getLoopPadLedVelocity,
  nextBarBoundaryTime,
  overdubLoopPcm,
  quantizeLoopPcm,
  resolveLiveLoopTapAction,
  softLimitSample,
  type LiveLoopPadStatus,
} from './liveLoop';

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);

test('barDurationSec follows bpm and meter', () => {
  close(barDurationSec(120), 2);
  close(barDurationSec(90), 2.6666666667, 1e-6);
  close(barDurationSec(120, 3), 1.5);
  close(barDurationSec(0), 2, 1e-9); // invalid bpm falls back to 120
});

test('nextBarBoundaryTime snaps to the next bar line with a minimum lead', () => {
  // 120 bpm: bars every 2 s from anchor 10
  assert.equal(nextBarBoundaryTime(5, 10, 120), 10, 'before the anchor returns the anchor');
  assert.equal(nextBarBoundaryTime(10.5, 10, 120), 12);
  close(nextBarBoundaryTime(11.99, 10, 120), 14, 1e-9); // 11.99 + 15 ms lead passes the bar at 12
  close(nextBarBoundaryTime(11.9, 10, 120), 12, 1e-9);
  assert.equal(nextBarBoundaryTime(12, 10, 120, 4, 0), 12, 'exactly on a boundary with no lead stays put');
  close(nextBarBoundaryTime(12, 10, 120), 14, 1e-9);
  close(nextBarBoundaryTime(100, 0, 120, 4, 0.5), 102, 1e-9);
});

test('computeBarProgress wraps through the loop as 0..1', () => {
  assert.equal(computeBarProgress(9, 10, 2, 4), 0, 'before start');
  close(computeBarProgress(14, 10, 2, 4), 0.5);
  close(computeBarProgress(18, 10, 2, 4), 0); // wrapped exactly one pass (8 s)
  close(computeBarProgress(19, 10, 2, 4), 0.125);
  assert.equal(computeBarProgress(11, 10, 2, 0), 0, 'zero bars is safe');
});

test('computeExactLoopFrames rounds the total, not per-bar frames', () => {
  assert.equal(computeExactLoopFrames(48000, 120, 1), 96000);
  assert.equal(computeExactLoopFrames(44100, 93, 1), Math.round((4 * 60 * 44100) / 93));
  // 44100 @ 93 bpm: one bar = 113806.45...; 8 bars must be round(910451.6...), not 8 * 113806
  const perBar = computeExactLoopFrames(44100, 93, 1);
  const eight = computeExactLoopFrames(44100, 93, 8);
  assert.equal(eight, Math.round((8 * 4 * 60 * 44100) / 93));
  assert.notEqual(eight, perBar * 8, 'per-bar rounding would drift');
  assert.equal(computeExactLoopFrames(48000, 0, 1), 0);
});

function ramp(length: number, value: number): Float32Array {
  return new Float32Array(length).fill(value);
}

test('quantizeLoopPcm cuts exactly the bar length across chunk boundaries', () => {
  const sr = 8000;
  const bpm = 120; // 1 bar = 16000 frames
  const left = [ramp(5000, 0.5), ramp(20000, 0.5)];
  const right = [ramp(5000, 0.25), ramp(20000, 0.25)];
  const out = quantizeLoopPcm(left, right, sr, bpm, 1);
  assert.equal(out.bars, 1);
  assert.equal(out.totalFrames, 16000);
  assert.equal(out.left.length, 16000);
  assert.equal(out.right.length, 16000);
  assert.equal(out.left[8000], 0.5, 'mid-loop is untouched');
  assert.equal(out.right[8000], 0.25);
});

test('quantizeLoopPcm honours the start offset and zero-pads short captures', () => {
  const sr = 8000;
  const src = new Float32Array(10000);
  for (let i = 0; i < src.length; i++) src[i] = i / 10000;
  const out = quantizeLoopPcm([src], [src], sr, 120, 1, 4, 2000);
  assert.equal(out.left.length, 16000);
  assert.equal(out.left[100], src[2100]); // starts at frame 2000 (past the <= 1 ms seam fade)
  assert.equal(out.left[7999], src[9999]);
  assert.equal(out.left[8000], 0, 'beyond the capture is silence');
});

test('quantizeLoopPcm overlap-adds the tail past the loop end onto the loop start', () => {
  const sr = 8000;
  const loop = 16000;
  const tail = Math.round(0.06 * sr); // 480
  const src = new Float32Array(loop + tail + 1000); // extra beyond the 60 ms window is ignored
  src.fill(0.1, 0, loop);
  src.fill(0.3, loop, loop + tail);
  src.fill(0.9, loop + tail); // must NOT be wrapped
  const out = quantizeLoopPcm([src], [src], sr, 120, 1);
  // The seam jumps (0.4 -> 0.1), so a <= 1 ms (8 frame) fade touches the edges only.
  assert.ok(out.left[0] > 0 && out.left[0] < 0.4, 'first frame is faded but the tail was wrapped in');
  close(out.left[8], 0.4, 1e-6);
  close(out.left[100], 0.4, 1e-6);
  close(out.left[tail - 1 - 20], 0.4, 1e-6);
  close(out.left[tail + 10], 0.1, 1e-6);
  assert.ok(out.left.every((v) => v <= 0.4 + 1e-6), 'the 0.9 region past the window never leaks in');
});

test('quantizeLoopPcm applies a <= 1 ms fade only when the seam jumps', () => {
  const sr = 48000;
  const bpm = 120;
  const loop = computeExactLoopFrames(sr, bpm, 1);
  const flat = ramp(loop, 0.5);
  const out = quantizeLoopPcm([flat], [flat], sr, bpm, 1);
  // end == start (0.5 -> 0.5): no discontinuity, no fade at all
  assert.equal(out.left[0], 0.5);
  assert.equal(out.left[loop - 1], 0.5);

  const jumpy = new Float32Array(loop);
  jumpy[0] = 0.8;
  jumpy[loop - 1] = -0.8;
  const faded = quantizeLoopPcm([jumpy], [jumpy], sr, bpm, 1);
  assert.ok(Math.abs(faded.left[0]) < 0.8, 'start is faded in');
  assert.ok(Math.abs(faded.left[loop - 1]) < 0.8, 'end is faded out');
  // fade length never exceeds 1 ms
  const fadeFrames = Math.floor(0.001 * sr);
  assert.equal(faded.left[fadeFrames + 1], jumpy[fadeFrames + 1]);
});

test('quantizeLoopPcm free mode rounds to the nearest whole bar (min 1)', () => {
  const sr = 8000; // 1 bar @120 = 16000
  const mk = (frames: number) => [ramp(frames, 0.1)];
  assert.equal(quantizeLoopPcm(mk(3000), mk(3000), sr, 120, 0).bars, 1, 'under a bar still yields 1');
  assert.equal(quantizeLoopPcm(mk(16000 * 2 + 3000), mk(16000 * 2 + 3000), sr, 120, 0).bars, 2);
  const three = quantizeLoopPcm(mk(16000 * 3 - 3000), mk(16000 * 3 - 3000), sr, 120, 0);
  assert.equal(three.bars, 3);
  assert.equal(three.totalFrames, 48000);
});

test('quantizeLoopPcm mirrors a missing right channel from the left', () => {
  const src = ramp(20000, 0.2);
  const out = quantizeLoopPcm([src], [], 8000, 120, 1);
  assert.equal(out.right[500], out.left[500]);
});

test('resolveLiveLoopTapAction maps every pad status', () => {
  const cases: Array<[LiveLoopPadStatus, boolean, string]> = [
    ['empty', false, 'arm-record'],
    ['armed', false, 'cancel-arm'],
    ['recording', false, 'queue-stop-record'],
    ['playing', true, 'queue-stop'],
    ['stopped', true, 'queue-start'],
    ['stopped', false, 'arm-record'],
    ['queued-start', true, 'cancel-queue'],
    ['queued-stop', true, 'cancel-queue'],
  ];
  for (const [status, hasAudio, expected] of cases) {
    assert.equal(resolveLiveLoopTapAction(status, hasAudio), expected, `${status}/${hasAudio}`);
  }
});

test('getLoopPadLedVelocity returns the LED palette per status', () => {
  assert.equal(getLoopPadLedVelocity('empty', false), 0);
  assert.equal(getLoopPadLedVelocity('stopped', true), 1);
  assert.equal(getLoopPadLedVelocity('stopped', false), 0);
  assert.equal(getLoopPadLedVelocity('playing', true), 21);
  assert.equal(getLoopPadLedVelocity('armed', false), 5);
  assert.equal(getLoopPadLedVelocity('recording', false), 5);
  assert.equal(getLoopPadLedVelocity('queued-start', true), 9);
  assert.equal(getLoopPadLedVelocity('queued-stop', true), 9);
});

test('softLimitSample is linear to 0.9, soft above, and clamped to 0.995', () => {
  assert.equal(softLimitSample(0), 0);
  assert.equal(softLimitSample(0.5), 0.5);
  assert.equal(softLimitSample(-0.9), -0.9);
  const above = softLimitSample(1.2);
  assert.ok(above > 0.9 && above <= 0.995, `${above}`);
  assert.ok(softLimitSample(1.0) < softLimitSample(1.2), 'monotonic above the knee');
  assert.equal(softLimitSample(-1.2), -above, 'odd symmetric');
  assert.ok(softLimitSample(100) <= 0.995);
  assert.ok(softLimitSample(-100) >= -0.995);
  assert.equal(softLimitSample(NaN), 0);
});

test('overdubLoopPcm preserves loop length and sums through the soft limiter', () => {
  const exL = new Float32Array([0.1, 0.2, 0.3, 0.4]);
  const exR = new Float32Array([0.4, 0.3, 0.2, 0.1]);
  const nwL = new Float32Array([0.1, 0.1, 0.1, 0.1]);
  const nwR = new Float32Array([0.2, 0.2, 0.2, 0.2]);
  const out = overdubLoopPcm(exL, exR, nwL, nwR);
  assert.equal(out.left.length, 4);
  assert.equal(out.right.length, 4);
  close(out.left[2], 0.4, 1e-6);
  close(out.right[0], 0.6, 1e-6);
});

test('overdubLoopPcm wraps a shorter new pass and truncates a longer one', () => {
  const ex = new Float32Array(6);
  const short = overdubLoopPcm(ex, ex, new Float32Array([0.1, 0.2]), new Float32Array([0.1, 0.2]));
  assert.equal(short.left.length, 6);
  close(short.left[0], 0.1, 1e-6);
  close(short.left[3], 0.2, 1e-6);
  close(short.left[4], 0.1, 1e-6);
  const long = overdubLoopPcm(ex, ex, new Float32Array(10).fill(0.25), new Float32Array(10).fill(0.25));
  assert.equal(long.left.length, 6);
  assert.equal(long.right.length, 6);
});

test('overdubLoopPcm applies gains and limits hot sums', () => {
  const ex = new Float32Array([0.8]);
  const nw = new Float32Array([0.8]);
  const out = overdubLoopPcm(ex, ex, nw, nw, { existingGain: 0.5, newGain: 0.5 });
  close(out.left[0], 0.8, 1e-6);
  const hot = overdubLoopPcm(ex, ex, nw, nw);
  assert.ok(hot.left[0] > 0.9 && hot.left[0] <= 0.995);
  const empty = overdubLoopPcm(ex, ex, new Float32Array(0), new Float32Array(0));
  close(empty.left[0], 0.8, 1e-6);
});

test('resolveLiveLoopTapAction arms an overdub only for a playing pad in overdub mode', () => {
  assert.equal(resolveLiveLoopTapAction('playing', true, 'overdub'), 'arm-overdub');
  assert.equal(resolveLiveLoopTapAction('playing', true, 'replace'), 'queue-stop');
  assert.equal(resolveLiveLoopTapAction('playing', true), 'queue-stop');
  assert.equal(resolveLiveLoopTapAction('recording', true, 'overdub'), 'queue-stop-record');
  assert.equal(resolveLiveLoopTapAction('stopped', true, 'overdub'), 'queue-start');
  assert.equal(resolveLiveLoopTapAction('empty', false, 'overdub'), 'arm-record');
  assert.equal(resolveLiveLoopTapAction('armed', false, 'overdub'), 'cancel-arm');
  assert.equal(resolveLiveLoopTapAction('queued-start', true, 'overdub'), 'cancel-queue');
});
