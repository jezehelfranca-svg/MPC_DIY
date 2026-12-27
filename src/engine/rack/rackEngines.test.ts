import test from 'node:test';
import assert from 'node:assert/strict';
import { buildScrambleSequence, detectTransientSlices } from '../chop/choppedEngine';
import { computeGritParams, makeGritDriveCurve } from '../fx/gritCompressor';
import { computeMadModFrequency, getCharacterDriveBoost, makeMadDriveCurve } from '../fx/madFilter';
import { CHORD_PLUG_GENRES, rollFourChords } from '../harmony/chordPlug';
import { ANALOG_PRESETS, computeVoicePan, midiToHz } from '../synth/analogPoly';

test('detectTransientSlices finds ordered non-overlapping regions covering duration', () => {
  const sr = 44100;
  const data = new Float32Array(sr * 2);
  // Inject sharp transient bursts every 0.5s
  for (const sec of [0.5, 1.0, 1.5]) {
    const idx = Math.floor(sec * sr);
    for (let i = 0; i < 600; i++) data[idx + i] = 0.9 * Math.sin(i * 0.2);
  }
  const slices = detectTransientSlices(data, sr, 8);
  assert.equal(slices.length, 8);
  assert.equal(slices[0].start, 0);
  for (let i = 0; i < slices.length; i++) {
    assert.ok(slices[i].end >= slices[i].start);
    if (i > 0) assert.ok(slices[i].start >= slices[i - 1].start);
  }
  assert.ok(Math.abs(slices[slices.length - 1].end - 2) < 1e-6);

  const seq = buildScrambleSequence(slices.length, 8, () => 0.5);
  assert.equal(seq.length, 8);
  for (const idx of seq) assert.ok(idx >= 0 && idx < slices.length);
});

test('MadFilter pure DSP helpers stay bounded across filter characters', () => {
  assert.ok(getCharacterDriveBoost('scream') > getCharacterDriveBoost('warm'));
  assert.ok(getCharacterDriveBoost('warm') > getCharacterDriveBoost('clean'));
  assert.ok(computeMadModFrequency(1000, 0) >= 80);
  assert.ok(computeMadModFrequency(16000, 1) <= 18000);
  const curve = makeMadDriveCurve(0.8);
  assert.equal(curve.length, 1024);
  for (const v of curve) assert.ok(v >= -1.001 && v <= 1.001);
});

test('GritCompressor scales threshold/ratio/makeup monotonically and keeps curve clean when off', () => {
  const light = computeGritParams(0.1, false);
  const heavy = computeGritParams(0.9, true);
  assert.ok(heavy.thresholdDb < light.thresholdDb);
  assert.ok(heavy.ratio > light.ratio);
  assert.ok(heavy.makeupGain > light.makeupGain);
  assert.equal(light.drive, 1);
  assert.ok(heavy.drive > 1);

  const cleanCurve = makeGritDriveCurve(0.6, false, 64);
  assert.ok(Math.abs(cleanCurve[32] - ((32 * 2) / 64 - 1)) < 1e-6);
  const gritCurve = makeGritDriveCurve(0.6, true, 64);
  for (const v of gritCurve) assert.ok(v >= -1.001 && v <= 1.001);
});

test('ChordPlug generates 4 valid chords per genre across triad/7th/9th richness', () => {
  for (const genre of CHORD_PLUG_GENRES) {
    for (const richness of [0, 1, 2] as const) {
      const chords = rollFourChords(genre, 2, richness, () => 0);
      assert.equal(chords.length, 4);
      for (const ch of chords) {
        assert.ok(ch.name.length >= 1);
        assert.equal(ch.midiNotes.length, richness === 0 ? 3 : richness === 1 ? 4 : 5);
      }
    }
  }
});

test('AnalogPoly presets and Oberheim voice spread pan stay in valid ranges', () => {
  assert.equal(ANALOG_PRESETS.length, 4);
  assert.ok(Math.abs(midiToHz(69) - 440) < 1e-9);
  for (let slot = 0; slot < 8; slot++) {
    const pan = computeVoicePan(slot, 1);
    assert.ok(pan >= -1 && pan <= 1);
    assert.equal(computeVoicePan(slot, 0), 0);
  }
});
