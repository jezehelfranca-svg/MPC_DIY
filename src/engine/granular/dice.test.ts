import test from 'node:test';
import assert from 'node:assert/strict';
import { extractHarmonics } from './analyze';
import { MODES, MUSICAL_PITCHES, createDefaultPatch, rollCrtePatch } from './dice';
import {
  computeEqualPowerBlend,
  createInitialPlayhead,
  makeDriveCurve,
  selectNearestCell,
  stepPlayhead,
} from './playhead';
import { GRAINS_BOUNDS, SYNTH_BOUNDS, paramToSlider, sliderToParam } from './types';

function makeRng(seq: number[]): () => number {
  let i = 0;
  return () => seq[i++ % seq.length];
}

test('createDefaultPatch returns values inside hardware bounds', () => {
  const p = createDefaultPatch();
  assert.ok(MODES.includes(p.mode));
  assert.ok(p.blend >= 0 && p.blend <= 1);
  for (const [k, b] of Object.entries(GRAINS_BOUNDS)) {
    const v = p.grains[k as keyof typeof GRAINS_BOUNDS];
    assert.ok(v >= b.min && v <= b.max, `grains.${k}=${v} out of [${b.min}, ${b.max}]`);
  }
  for (const [k, b] of Object.entries(SYNTH_BOUNDS)) {
    const v = p.synth[k as keyof typeof SYNTH_BOUNDS];
    assert.ok(v >= b.min && v <= b.max, `synth.${k}=${v} out of [${b.min}, ${b.max}]`);
  }
});

test('rollCrtePatch keeps unlocked params inside safeMin..safeMax and blend in 0.2..0.8', () => {
  const base = createDefaultPatch();
  for (const r of [0, 0.25, 0.5, 0.75, 0.999]) {
    const next = rollCrtePatch(base, { grains: false, synth: false, map: false }, makeRng([r]));
    assert.ok(next.blend >= 0.2 && next.blend <= 0.8);
    assert.ok(MUSICAL_PITCHES.includes(next.grains.pitch));
    assert.ok(MODES.includes(next.mode));

    for (const [k, b] of Object.entries(GRAINS_BOUNDS)) {
      if (k === 'pitch') continue;
      const v = next.grains[k as keyof typeof GRAINS_BOUNDS];
      assert.ok(v >= b.safeMin - 1e-9 && v <= b.safeMax + 1e-9, `grains.${k}=${v} outside safe [${b.safeMin}, ${b.safeMax}]`);
    }
    for (const [k, b] of Object.entries(SYNTH_BOUNDS)) {
      const v = next.synth[k as keyof typeof SYNTH_BOUNDS];
      assert.ok(v >= b.safeMin - 1e-9 && v <= b.safeMax + 1e-9, `synth.${k}=${v} outside safe [${b.safeMin}, ${b.safeMax}]`);
    }
  }
});

test('rollCrtePatch respects independent grains, synth, and map locks', () => {
  const base = createDefaultPatch();
  const lockedGrains = rollCrtePatch(base, { grains: true, synth: false, map: false }, makeRng([0.9]));
  assert.deepEqual(lockedGrains.grains, base.grains);
  assert.notDeepEqual(lockedGrains.synth, base.synth);

  const lockedSynth = rollCrtePatch(base, { grains: false, synth: true, map: false }, makeRng([0.9]));
  assert.deepEqual(lockedSynth.synth, base.synth);
  assert.notDeepEqual(lockedSynth.grains, base.grains);

  const lockedMap = rollCrtePatch(base, { grains: false, synth: false, map: true }, makeRng([0.9]));
  assert.equal(lockedMap.mode, base.mode);

  const lockedBoth = rollCrtePatch(base, { grains: true, synth: true, map: true }, makeRng([0.9]));
  assert.deepEqual(lockedBoth, base);
});

test('paramToSlider and sliderToParam round-trip for linear and exp curves', () => {
  for (const bound of [...Object.values(GRAINS_BOUNDS), ...Object.values(SYNTH_BOUNDS)]) {
    for (const norm of [0, 0.25, 0.5, 0.75, 1]) {
      const val = sliderToParam(norm, bound);
      const back = paramToSlider(val, bound);
      assert.ok(Math.abs(back - norm) < 1e-6, `round-trip failed for norm=${norm}, back=${back}`);
    }
  }
});

test('extractHarmonics returns 32 finite Hann-windowed harmonics with zero DC', () => {
  const data = new Float32Array(1024);
  for (let i = 0; i < data.length; i++) {
    data[i] = Math.sin((2 * Math.PI * 4 * i) / 256);
  }
  const { real, imag } = extractHarmonics(data, 0.25, 256, 32);
  assert.equal(real.length, 33);
  assert.equal(imag.length, 33);
  assert.equal(real[0], 0);
  assert.equal(imag[0], 0);
  for (let k = 1; k <= 32; k++) {
    assert.ok(Number.isFinite(real[k]) && Number.isFinite(imag[k]));
  }
  // Harmonic 4 should dominate energy for a 4-cycle sine inside 256 samples
  const mag = (k: number) => Math.hypot(real[k], imag[k]);
  assert.ok(mag(4) > mag(10) * 5, `expected k=4 (${mag(4)}) to dominate k=10 (${mag(10)})`);
});

test('stepPlayhead keeps coordinates inside [0.05, 0.95] across all 4 play modes', () => {
  const cells = [
    { id: 'a', x: 0.2, y: 0.3 },
    { id: 'b', x: 0.8, y: 0.7 },
  ];
  for (const mode of MODES) {
    let s = createInitialPlayhead(0.5, 0.5);
    for (let i = 0; i < 20; i++) {
      s = stepPlayhead(s, mode, cells, i * 250, makeRng([(i * 0.37) % 1]));
      assert.ok(s.x >= 0.05 && s.x <= 0.95, `${mode} x out of bounds: ${s.x}`);
      assert.ok(s.y >= 0.05 && s.y <= 0.95, `${mode} y out of bounds: ${s.y}`);
    }
  }
  assert.equal(selectNearestCell(cells, { x: 0.22, y: 0.28 })?.id, 'a');
  assert.equal(selectNearestCell(cells, { x: 0.79, y: 0.71 })?.id, 'b');
});

test('equal-power blend preserves unity power and drive curve stays bounded', () => {
  for (const b of [0, 0.25, 0.5, 0.75, 1]) {
    const { grains, synth } = computeEqualPowerBlend(b);
    assert.ok(Math.abs(grains * grains + synth * synth - 1) < 1e-9);
  }
  const curve = makeDriveCurve(0.8, 256);
  assert.equal(curve.length, 256);
  for (const v of curve) assert.ok(v >= -1.001 && v <= 1.001);
});
