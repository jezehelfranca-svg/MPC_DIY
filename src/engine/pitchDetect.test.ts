import test from 'node:test';
import assert from 'node:assert/strict';
import { detectSampleRootNote, getKeygroupSemitoneOffset } from './pitchDetect';
import { synthesizePadBuffer } from './sampleFactory';
import { createDefaultPadConfigs, isValidRootNote, PAD_ROOT_NOTE_OPTIONS } from './sequencerLogic';

const SR = 44100;

function sine(freq: number, seconds: number, amp = 0.6, sampleRate = SR): Float32Array {
  const out = new Float32Array(Math.round(seconds * sampleRate));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  return out;
}

/** Deterministic white noise (LCG) in [-amp, amp]. */
function noise(length: number, amp = 0.5, seed = 12345): Float32Array {
  const out = new Float32Array(length);
  let s = seed >>> 0;
  for (let i = 0; i < length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    out[i] = amp * ((s / 0xffffffff) * 2 - 1);
  }
  return out;
}

function concat(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function assertNote(result: ReturnType<typeof detectSampleRootNote>, note: string, midi: number, hz: number) {
  assert.ok(result, `expected ${note}, got null`);
  assert.equal(result.noteName, note);
  assert.equal(result.midi, midi);
  assert.ok(Math.abs(result.frequencyHz - hz) / hz < 0.003, `frequency ${result.frequencyHz} vs ${hz}`);
  assert.ok(Math.abs(result.centsOffset) <= 5, `cents ${result.centsOffset}`);
  assert.ok(result.confidence > 0.9 && result.confidence <= 1, `confidence ${result.confidence}`);
}

test('detects sine fundamentals across the keynote range', () => {
  assertNote(detectSampleRootNote(sine(440, 1), SR), 'A4', 69, 440);
  assertNote(detectSampleRootNote(sine(130.81, 1), SR), 'C3', 48, 130.81);
  assertNote(detectSampleRootNote(sine(185.0, 1), SR), 'F#3', 54, 185.0);
  assertNote(detectSampleRootNote(sine(65.41, 1), SR), 'C2', 36, 65.41);
});

test('reports cents offset for slightly detuned input', () => {
  const sharp = 440 * Math.pow(2, 20 / 1200); // A4 + 20 cents
  const result = detectSampleRootNote(sine(sharp, 1), SR);
  assert.ok(result);
  assert.equal(result.noteName, 'A4');
  assert.ok(Math.abs(result.centsOffset - 20) < 3, `cents ${result.centsOffset}`);
});

test('detects a harmonic-rich tone by its fundamental, after a silent lead-in', () => {
  const f = 110;
  const tone = new Float32Array(SR);
  for (let i = 0; i < tone.length; i++) {
    const t = i / SR;
    tone[i] = 0.4 * Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(2 * Math.PI * 2 * f * t) + 0.2 * Math.sin(2 * Math.PI * 3 * f * t);
  }
  const result = detectSampleRootNote(concat(new Float32Array(SR / 2), tone), SR);
  assertNote(result, 'A2', 45, 110);
});

test('analyses only the trimmed startNorm..endNorm region', () => {
  const buf = concat(sine(130.81, 1), sine(440, 1));
  assertNote(detectSampleRootNote(buf, SR, 0, 0.5), 'C3', 48, 130.81);
  assertNote(detectSampleRootNote(buf, SR, 0.5, 1), 'A4', 69, 440);

  const withNoise = concat(noise(SR), sine(185, 1));
  assert.equal(detectSampleRootNote(withNoise, SR, 0, 0.5), null);
  assertNote(detectSampleRootNote(withNoise, SR, 0.5, 1), 'F#3', 54, 185);

  // Out-of-range / swapped bounds are clamped rather than throwing.
  assertNote(detectSampleRootNote(buf, SR, 1.5, 0.5), 'A4', 69, 440);
  assertNote(detectSampleRootNote(buf, SR, -1, 0.5), 'C3', 48, 130.81);
});

test('returns null for silence, noise and degenerate input', () => {
  assert.equal(detectSampleRootNote(new Float32Array(SR), SR), null);
  assert.equal(detectSampleRootNote(new Float32Array(0), SR), null);
  assert.equal(detectSampleRootNote(noise(SR), SR), null);
  assert.equal(detectSampleRootNote(noise(SR, 0.9, 987654321), SR), null);
  assert.equal(detectSampleRootNote(sine(440, 1), 0), null);
  assert.equal(detectSampleRootNote(sine(440, 0.0005), SR), null, 'too short to analyse');
  assert.equal(detectSampleRootNote(sine(440, 1), SR, 0.5, 0.5), null, 'empty region');
});

test('getKeygroupSemitoneOffset is relative to the pad keynote, defaulting to C4', () => {
  assert.equal(getKeygroupSemitoneOffset('C4'), 0);
  assert.equal(getKeygroupSemitoneOffset('D4'), 2);
  assert.equal(getKeygroupSemitoneOffset('C3', undefined), -12);
  assert.equal(getKeygroupSemitoneOffset('A2', 'A2'), 0);
  assert.equal(getKeygroupSemitoneOffset('C3', 'A2'), 3);
  assert.equal(getKeygroupSemitoneOffset('F#4', 'C5'), -6);
  assert.equal(getKeygroupSemitoneOffset('E4', 'bogus'), 4, 'invalid keynote falls back to C4');
  assert.equal(getKeygroupSemitoneOffset('E4', 'C7'), 4, 'out-of-range keynote falls back to C4');
});

test('PAD_ROOT_NOTE_OPTIONS spans C1..C6 chromatically with sharps', () => {
  assert.equal(PAD_ROOT_NOTE_OPTIONS.length, 61);
  assert.equal(PAD_ROOT_NOTE_OPTIONS[0], 'C1');
  assert.equal(PAD_ROOT_NOTE_OPTIONS[1], 'C#1');
  assert.equal(PAD_ROOT_NOTE_OPTIONS[60], 'C6');
  assert.ok(isValidRootNote('F#3'));
  assert.ok(!isValidRootNote('Gb3'), 'flats are not keynote options');
  assert.ok(!isValidRootNote('B0'));
  assert.ok(!isValidRootNote('C#6'));
  assert.ok(!isValidRootNote(60));
  assert.ok(!isValidRootNote(null));
});

test('factory keynotes are valid and set only on pitched pads', () => {
  const banks = createDefaultPadConfigs();
  for (const pad of Object.values(banks).flat()) {
    if (pad.rootNote !== undefined) assert.ok(isValidRootNote(pad.rootNote), pad.id);
  }
  assert.equal(banks.B[8].rootNote, 'C5'); // BELL C
  assert.equal(banks.B[9].rootNote, 'F#4'); // BELL F#
  assert.equal(banks.B[11].rootNote, 'A2'); // BASS PLK (110 Hz)
  assert.equal(banks.B[14].rootNote, 'C4'); // CHORD LP
  assert.equal(banks.A[0].rootNote, 'F#1'); // 808 settles at 46 Hz
  for (const i of [2, 3, 4, 5, 6, 7, 11]) assert.equal(banks.A[i].rootNote, undefined, banks.A[i].id);
  assert.ok(banks.D.every((p) => p.rootNote === undefined));
});

test('detector agrees with the factory keynote of the single-note bass pluck', () => {
  const ctx = {
    sampleRate: SR,
    createBuffer(channels: number, length: number, sampleRate: number) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { sampleRate, length, numberOfChannels: channels, getChannelData: (c: number) => data[c] };
    },
  } as unknown as BaseAudioContext;
  const pad = createDefaultPadConfigs().B[11];
  const buffer = synthesizePadBuffer(ctx, pad.recipeId);
  assert.ok(buffer);
  const result = detectSampleRootNote(buffer.getChannelData(0), buffer.sampleRate, pad.startNorm, pad.endNorm);
  assert.equal(result?.noteName, pad.rootNote);
});
