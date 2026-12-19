import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CIRCLE_A,
  DEFAULT_CIRCLE_B,
  analyzeGranularSample,
  buildStarterGranularPool,
  computeCircleWeights,
  computeGrainPlaybackRate,
  encodePcm16Wav,
  layoutSonicMap,
  summarizePool,
} from './crteEngine';

test('starter pool separates pitched tonal stems from drums/noise automatically', () => {
  const raw = buildStarterGranularPool(44100);
  const analyzed = layoutSonicMap(
    raw.map((s) => analyzeGranularSample(s.samples, s.sampleRate, s.id, s.name)),
  );
  const summary = summarizePool(analyzed);

  assert.equal(analyzed.length, 8);
  assert.ok(summary.tonalCount >= 5, `expected >= 5 tonal samples, got ${summary.tonalCount}`);
  assert.ok(summary.drumsNoiseCount >= 1, `expected >= 1 drums/noise sample, got ${summary.drumsNoiseCount}`);

  const hat = analyzed.find((n) => n.id === 'starter-hat-noise');
  assert.equal(hat?.autoBucket, 'drums_noise');
  const kick = analyzed.find((n) => n.id === 'starter-kick-hit');
  assert.equal(kick?.autoBucket, 'drums_noise');

  const bass = analyzed.find((n) => n.id === 'starter-sub-bass');
  assert.equal(bass?.bucket, 'tonal');
  assert.ok(bass?.detectedMidi !== null && Math.abs(bass.detectedMidi - 41) <= 1);
});

test('layoutSonicMap clusters low bass tones away from bright high tones inside bounds', () => {
  const raw = buildStarterGranularPool(44100);
  const nodes = layoutSonicMap(
    raw.map((s) => analyzeGranularSample(s.samples, s.sampleRate, s.id, s.name)),
  );
  const tonal = nodes.filter((n) => n.bucket === 'tonal');
  for (const n of tonal) {
    assert.ok(n.x >= 0.08 && n.x <= 0.92, `${n.id} x out of bounds: ${n.x}`);
    assert.ok(n.y >= 0.08 && n.y <= 0.92, `${n.id} y out of bounds: ${n.y}`);
  }
  const sub = tonal.find((n) => n.id === 'starter-sub-bass')!;
  const fret = tonal.find((n) => n.id === 'starter-fretless')!;
  const glass = tonal.find((n) => n.id === 'starter-glass-air')!;
  const distBassPair = Math.hypot(sub.x - fret.x, sub.y - fret.y);
  const distBassToGlass = Math.hypot(sub.x - glass.x, sub.y - glass.y);
  assert.ok(distBassPair < distBassToGlass, `expected basses (${distBassPair.toFixed(3)}) closer than bass→glass (${distBassToGlass.toFixed(3)})`);
});

test('computeCircleWeights blends more samples when radius widens and layers Circle B', () => {
  const raw = buildStarterGranularPool(44100);
  const nodes = layoutSonicMap(
    raw.map((s) => analyzeGranularSample(s.samples, s.sampleRate, s.id, s.name)),
  );
  const narrow = computeCircleWeights(
    nodes,
    { ...DEFAULT_CIRCLE_A, x: 0.5, y: 0.5, radius: 0.08, enabled: true, gain: 1 },
    { ...DEFAULT_CIRCLE_B, enabled: false },
  );
  const wide = computeCircleWeights(
    nodes,
    { ...DEFAULT_CIRCLE_A, x: 0.5, y: 0.5, radius: 0.55, enabled: true, gain: 1 },
    { ...DEFAULT_CIRCLE_B, enabled: false },
  );
  assert.ok(wide.activeAIds.length >= narrow.activeAIds.length);
  const sumA = [...wide.weightsA.values()].reduce((s, w) => s + w, 0);
  assert.ok(Math.abs(sumA - 1) < 1e-6);

  const dual = computeCircleWeights(
    nodes,
    { x: 0.25, y: 0.5, radius: 0.25, enabled: true, gain: 0.8 },
    { x: 0.8, y: 0.5, radius: 0.25, enabled: true, gain: 0.6 },
  );
  assert.ok(dual.activeAIds.length >= 1);
  assert.ok(dual.activeBIds.length >= 1);
  assert.ok(dual.combined.length >= 1);
});

test('computeGrainPlaybackRate tunes every MIDI key accurately with cents compensation', () => {
  assert.ok(Math.abs(computeGrainPlaybackRate(69, 57, 0) - 2) < 1e-9); // A4 from A3 = octave up
  assert.ok(Math.abs(computeGrainPlaybackRate(48, 60, 0) - 0.5) < 1e-9); // C3 from C4 = octave down
  assert.ok(Math.abs(computeGrainPlaybackRate(60, 60, 0) - 1) < 1e-9);
  // If sample is sharp (+50 cents), playback rate drops slightly to hit concert pitch
  assert.ok(computeGrainPlaybackRate(60, 60, 50) < 1);
});

test('encodePcm16Wav produces valid RIFF/WAVE header and expected byte length', () => {
  const wav = encodePcm16Wav([new Float32Array(100), new Float32Array(100)], 44100);
  assert.equal(wav.byteLength, 44 + 100 * 2 * 2);
  assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), 'RIFF');
  assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), 'WAVE');
});
