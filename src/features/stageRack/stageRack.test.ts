import test from 'node:test';
import assert from 'node:assert/strict';
import { cloneStageProgram, DRAWBAR_HARMONICS, DRAWBAR_LABELS, STAGE_PROGRAMS } from './types';
import { getRotaryTargetHz, makeTubeDrive } from './rotarySpeaker';
import { computeCompSettings, computeReverbDecay, isLayerCompressed } from './stageEffects';
import { buildOrganHarmonics, midiToFreq } from './StageRackEngine';

test('STAGE_PROGRAMS contains 4 well-formed live presets with 9 drawbars each', () => {
  assert.equal(STAGE_PROGRAMS.length, 4);
  assert.equal(DRAWBAR_HARMONICS.length, 9);
  assert.equal(DRAWBAR_LABELS.length, 9);

  for (const prog of STAGE_PROGRAMS) {
    assert.ok(prog.name.length > 0);
    assert.equal(prog.organ.drawbars.length, 9);
    for (const d of prog.organ.drawbars) {
      assert.ok(d >= 0 && d <= 8, `drawbar ${d} out of range`);
    }
    assert.ok(prog.pianoA.volume >= 0 && prog.pianoA.volume <= 1);
    assert.ok(prog.synth.cutoff >= 200 && prog.synth.cutoff <= 12000);
    assert.ok(prog.fx.delayTime >= 0.08 && prog.fx.delayTime <= 0.75);
    assert.ok(prog.fx.reverbSize >= 0.5 && prog.fx.reverbSize <= 4.5);
  }
});

test('cloneStageProgram performs a deep copy of nested configs and drawbars', () => {
  const copy = cloneStageProgram(STAGE_PROGRAMS[0]);
  copy.organ.drawbars[0] = 0;
  copy.pianoA.volume = 0.1;
  assert.equal(STAGE_PROGRAMS[0].organ.drawbars[0], 8);
  assert.equal(STAGE_PROGRAMS[0].pianoA.volume, 0.85);
});

test('makeTubeDrive produces odd-symmetric normalized waveshaper curve', () => {
  const clean = makeTubeDrive(0);
  const driven = makeTubeDrive(1);

  assert.equal(clean.length, 512);
  assert.equal(driven.length, 512);
  assert.ok(Math.abs(clean[0] + 1) < 1e-5);
  assert.ok(Math.abs(clean[511] - 1) < 1e-5);
  assert.ok(Math.abs(driven[0] + 1) < 1e-5);
  assert.ok(Math.abs(driven[511] - 1) < 1e-5);

  // Monotonically non-decreasing
  for (let i = 1; i < driven.length; i++) {
    assert.ok(driven[i] >= driven[i - 1]);
  }
  // Higher drive saturates mid-level input more strongly
  const idx75 = Math.floor(512 * 0.75);
  assert.ok(driven[idx75] > clean[idx75]);
});

test('getRotaryTargetHz maps slow, fast, and stop speeds accurately', () => {
  assert.equal(getRotaryTargetHz('slow'), 0.85);
  assert.equal(getRotaryTargetHz('fast'), 6.2);
  assert.equal(getRotaryTargetHz('stop'), 0.001);
});

test('computeCompSettings and isLayerCompressed route compression per target', () => {
  assert.deepEqual(computeCompSettings(false, 0.8), { threshold: 0, ratio: 1 });
  const active = computeCompSettings(true, 0.5);
  assert.equal(active.threshold, -20);
  assert.equal(active.ratio, 5);

  assert.equal(isLayerCompressed(false, 'master', 'piano'), false);
  assert.equal(isLayerCompressed(true, 'master', 'piano'), true);
  assert.equal(isLayerCompressed(true, 'master', 'organ'), true);
  assert.equal(isLayerCompressed(true, 'piano', 'piano'), true);
  assert.equal(isLayerCompressed(true, 'piano', 'synth'), false);
  assert.equal(isLayerCompressed(true, 'organ', 'organ'), true);
});

test('computeReverbDecay starts at 1 and decays monotonically toward 0', () => {
  const d0 = computeReverbDecay(0, 1000);
  const dMid = computeReverbDecay(500, 1000);
  const dEnd = computeReverbDecay(999, 1000);
  assert.equal(d0, 1);
  assert.ok(dMid > 0 && dMid < 0.25);
  assert.ok(dEnd < dMid && dEnd > 0);
});

test('buildOrganHarmonics maps Hammond drawbars to expected harmonic slots', () => {
  const { real, imag } = buildOrganHarmonics([8, 8, 8, 0, 0, 0, 0, 0, 4]);
  assert.equal(real.length, 17);
  assert.equal(imag.length, 17);
  // Real part is all zeros; imag holds drawbar weights at harmonics 1 (16'), 3 (5 1/3'), 2 (8'), and 16 (1')
  assert.ok(real.every((v) => v === 0));
  assert.ok(Math.abs(imag[1] - 0.45) < 1e-6);
  assert.ok(Math.abs(imag[3] - 0.45) < 1e-6);
  assert.ok(Math.abs(imag[2] - 0.45) < 1e-6);
  assert.equal(imag[4], 0);
  assert.ok(Math.abs(imag[16] - 0.225) < 1e-6);
});

test('midiToFreq computes equal-temperament A440 and middle C accurately', () => {
  assert.equal(midiToFreq(69), 440);
  assert.ok(Math.abs(midiToFreq(60) - 261.625565) < 1e-4);
  assert.equal(midiToFreq(81), 880);
});
