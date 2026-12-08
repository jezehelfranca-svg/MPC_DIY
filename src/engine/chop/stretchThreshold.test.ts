import test from 'node:test';
import assert from 'node:assert/strict';
import { timeStretchChannels } from './timeStretch';
import { detectOnsetFrames, chopThreshold } from './threshold';
import { applyDspOp, resolveStretchRatio } from './dspCore';
import { slicesToDrumProgram, programPadId } from './drumProgram';
import type { AudioSample } from './types';

const SR = 44100;
function mk(channels: Float32Array[], trim?: [number, number]): AudioSample {
  const n = channels[0].length;
  return { id: 's', name: 'Loop', sampleRate: SR, channels, totalFrames: n, trimStartFrame: trim?.[0] ?? 0, trimEndFrame: trim?.[1] ?? n };
}
function sine(freq: number, frames: number, amp = 0.5) {
  const a = new Float32Array(frames);
  for (let i = 0; i < frames; i++) a[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return a;
}
/** Dominant period by autocorrelation in a window, in frames. */
function period(x: Float32Array, from: number, len: number) {
  let best = 0, bestLag = 0;
  for (let lag = 40; lag < 400; lag++) {
    let acc = 0;
    for (let i = from; i < from + len; i++) acc += x[i] * x[i + lag];
    if (acc > best) { best = acc; bestLag = lag; }
  }
  return bestLag;
}
/** Decaying noise bursts ("drum hits") at given frames. */
function hits(frames: number, at: number[], amps?: number[]) {
  const a = new Float32Array(frames);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  at.forEach((p, n) => {
    for (let i = 0; i < SR * 0.08 && p + i < frames; i++) a[p + i] += (amps?.[n] ?? 0.8) * rnd() * Math.exp(-i / (SR * 0.015));
  });
  return a;
}

test('time stretch changes length but keeps pitch', () => {
  const x = sine(220, SR); // 1 s, period ~200.45 frames
  for (const ratio of [0.5, 1.5, 2]) {
    const [y] = timeStretchChannels([x], SR, ratio);
    assert.equal(y.length, Math.round(SR * ratio));
    const p = period(y, Math.floor(y.length / 3), 4000);
    assert.ok(Math.abs(p - 200) <= 2, `ratio ${ratio}: period ${p}`);
    // level preserved (no big gain change): RMS of middle section ~ 0.5/sqrt2
    let acc = 0; const m = Math.floor(y.length / 2);
    for (let i = m; i < m + 8000; i++) acc += y[i] * y[i];
    const rms = Math.sqrt(acc / 8000);
    assert.ok(rms > 0.3 && rms < 0.42, `ratio ${ratio}: rms ${rms}`);
  }
});

test('time stretch is stereo-consistent and ratio 1 is identity', () => {
  const l = sine(330, 8000), r = sine(330, 8000, 0.25);
  const [yl, yr] = timeStretchChannels([l, r], SR, 1.25);
  assert.equal(yl.length, yr.length);
  const [id] = timeStretchChannels([l], SR, 1);
  assert.deepEqual(Array.from(id.slice(0, 50)), Array.from(l.slice(0, 50)));
});

test('stretch op only touches the trim region and updates totals', () => {
  const x = new Float32Array(SR * 2).fill(0.1);
  x.set(sine(220, SR), SR / 2);
  const s = mk([x], [SR / 2, SR / 2 + SR]);
  const out = applyDspOp(s, { type: 'stretch', request: { mode: 'bpm', originalBpm: 90, newBpm: 120 } });
  const ratio = 90 / 120;
  assert.equal(out.trimEndFrame - out.trimStartFrame, Math.round(SR * ratio));
  assert.equal(out.totalFrames, SR * 2 - SR + Math.round(SR * ratio));
  assert.equal(out.channels[0][100], x[100]); // before region untouched
  assert.equal(out.channels[0][out.totalFrames - 1], x[x.length - 1]); // after region untouched
  assert.ok(Math.abs(x[0] - 0.1) < 1e-6);
});

test('stretch ratio modes', () => {
  assert.equal(resolveStretchRatio({ mode: 'bpm', originalBpm: 100, newBpm: 50 }, SR, SR), 2);
  // 4 beats at 120 BPM = 2 s; region 1 s -> ratio 2
  assert.equal(resolveStretchRatio({ mode: 'beats', beats: 4, projectBpm: 120 }, SR, SR), 2);
  assert.equal(resolveStretchRatio({ mode: 'ratio', ratio: 0.75 }, SR, SR), 0.75);
  assert.equal(resolveStretchRatio({ mode: 'bpm', originalBpm: 0, newBpm: 50 }, SR, SR), 1);
});

test('threshold finds hits, respects minTime, and quiet hits need sensitivity', () => {
  const at = [0, 11025, 22050, 33075];
  const s = mk([hits(SR, at, [0.9, 0.9, 0.15, 0.9])]);
  const loose = detectOnsetFrames(s, { threshold: 0.9, minTimeMs: 50 });
  assert.equal(loose.length, 3, `got ${loose}`); // region start covers the hit at 0
  for (const [i, want] of [11025, 22050, 33075].entries()) assert.ok(Math.abs(loose[i] - want) < SR * 0.006, `onset ${loose[i]} vs ${want}`);
  const strict = detectOnsetFrames(s, { threshold: 0.2, minTimeMs: 50 });
  assert.ok(strict.length < loose.length, 'lower threshold skips the quiet hit');
  // minTime 300 ms > 250 ms spacing: no two markers closer than 300 ms
  const spaced = detectOnsetFrames(s, { threshold: 0.9, minTimeMs: 300 });
  let last = 0;
  for (const f of spaced) { assert.ok(f - last >= Math.floor(0.3 * SR)); last = f; }
});

test('threshold does not double-trigger on one fast transient and silence gives one slice', () => {
  const s = mk([hits(SR, [5000])]);
  assert.equal(detectOnsetFrames(s, { threshold: 1, minTimeMs: 10 }).length, 1);
  const silent = chopThreshold(mk([new Float32Array(SR)], [100, 2000]), { threshold: 0.8, minTimeMs: 50 });
  assert.equal(silent.length, 1);
  assert.equal(silent[0].startFrame, 100);
  assert.equal(silent[0].endFrame, 2000);
});

test('slices to drum program map sequentially across banks', () => {
  const s = mk([new Float32Array(2000)]);
  const slices = Array.from({ length: 20 }, (_, i) => ({ id: `x${i}`, startFrame: i * 100, endFrame: i * 100 + 100 }));
  const prog = slicesToDrumProgram(s, slices.reverse(), { name: 'Break' });
  assert.equal(prog.pads.length, 20);
  assert.equal(prog.name, 'Break');
  assert.deepEqual(prog.pads.map((p) => p.padIndex), Array.from({ length: 20 }, (_, i) => i));
  assert.equal(prog.pads[0].startFrame, 0);
  assert.equal(prog.pads[19].endFrame, 2000);
  assert.ok(prog.pads.every((p) => p.attackMs === 2 && p.releaseMs === 3 && p.sampleId === 's'));
  assert.equal(programPadId('C', 0), 'C01');
  assert.equal(programPadId('C', 17), 'D02');
  assert.equal(programPadId('D', 16), null);
});

import { programToPadPatches, arrangementToSequence, addProgramTracks, arrangementToSequences, bankForSliceCount, clipSlicesToSlot } from './programBridge';

test('program pads become pad patches across banks with envelopes', () => {
  const s = mk([new Float32Array(4000)]);
  const slices = Array.from({ length: 18 }, (_, i) => ({ id: `x${i}`, startFrame: i * 200, endFrame: i * 200 + 200 }));
  const prog = slicesToDrumProgram(s, slices, { name: 'Brk', attackMs: 2, releaseMs: 3 });
  const patches = programToPadPatches(s, prog, 'C');
  assert.equal(patches.length, 18);
  assert.equal(patches[0].padId, 'C01');
  assert.equal(patches[17].padId, 'D02');
  assert.equal(patches[1].patch.startNorm, 200 / 4000);
  assert.equal(patches[1].patch.endNorm, 400 / 4000);
  assert.equal(patches[0].patch.attack, 0.002);
  assert.equal(patches[0].patch.release, 0.003);
  assert.equal(programToPadPatches(s, prog, 'D').length, 16); // past bank D dropped
});

test('arrangement becomes a sequence and program tracks are added once', () => {
  const slots = [0, 1, null, 1, 2, 0].map((sliceIndex, i) => ({ id: `s${i}`, sliceIndex }));
  const seq = arrangementToSequence(slots, 4, ['C01', 'C02', 'C03'], { id: 'q', name: 'Arr', bpm: 90, swing: 50 });
  assert.equal(seq.stepsCount, 32);
  const c02 = seq.tracks.find((t) => t.padId === 'C02')!;
  assert.deepEqual(c02.steps.map((v, i) => (v > 0 ? i : -1)).filter((i) => i >= 0), [4, 12]);
  assert.equal(seq.tracks.length, 3);
  const withTracks = addProgramTracks(seq, ['C01', 'C04'], 'P');
  assert.equal(withTracks.tracks.length, 4);
  assert.equal(withTracks.tracks[3].steps.length, 32);
});

test('long arrangements split into 4-bar sequences without losing hits', () => {
  const slots = Array.from({ length: 64 }, (_, i) => ({ id: `s${i}`, sliceIndex: i % 4 }));
  const seqs = arrangementToSequences(slots, 4, ['A01', 'A02', 'A03', 'A04'], { id: 'q', name: 'Arr', bpm: 90, swing: 50 });
  assert.equal(seqs.length, 4);
  const hits = seqs.reduce((n, sq) => n + sq.tracks.reduce((m, t) => m + t.steps.filter((v) => v > 0).length, 0), 0);
  assert.equal(hits, 64);
  assert.ok(seqs.every((sq) => sq.stepsCount === 64));
  assert.equal(arrangementToSequences(slots.slice(0, 16), 1, ['A01', 'A02', 'A03', 'A04'], { id: 'q', name: 'A', bpm: 90, swing: 50 }).length, 1);
});

test('bank choice fits every slice and slices clip to the slot length', () => {
  assert.equal(bankForSliceCount(20, 'C'), 'C');
  assert.equal(bankForSliceCount(40, 'C'), 'B');
  assert.equal(bankForSliceCount(64, 'C'), 'A');
  // 120 BPM, 1 step = 0.125 s = 5512.5 -> 5513 frames
  const clipped = clipSlicesToSlot([{ startFrame: 0, endFrame: 20000 }, { startFrame: 20000, endFrame: 21000 }], 1, 120, SR);
  assert.equal(clipped[0].endFrame, 5513);
  assert.equal(clipped[1].endFrame, 21000);
});
