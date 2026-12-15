import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_EXTRACTED_NOTES,
  MAX_KIT_PADS,
  analyzeBandBalance,
  analyzeMixLocally,
  analyzeVideoAudioLocally,
  buildTimelineTrackFromExtractedMidi,
  decodeWavToMono,
  extractMidiLocally,
  isSafeThumbnailDataUrl,
  sanitizeAudioToMidiResult,
  sanitizeMixAssistResult,
  sanitizeVideoToKitResult,
} from './multimodal';

const SR = 44100;

function sine(freq: number, seconds: number, amp = 0.6, sampleRate = SR): Float32Array {
  const out = new Float32Array(Math.round(seconds * sampleRate));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  return out;
}

function silence(seconds: number, sampleRate = SR): Float32Array {
  return new Float32Array(Math.round(seconds * sampleRate));
}

function concat(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Decaying noise burst (deterministic LCG). */
function burst(seconds: number, amp: number, sampleRate = SR, seed = 7): Float32Array {
  const out = new Float32Array(Math.round(seconds * sampleRate));
  let s = seed >>> 0;
  for (let i = 0; i < out.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    out[i] = amp * Math.exp((-6 * i) / out.length) * ((s / 0xffffffff) * 2 - 1);
  }
  return out;
}

function encodeWav16(samples: Float32Array, sampleRate: number, channels = 1): Uint8Array {
  const dataLen = samples.length * channels * 2;
  const buf = new ArrayBuffer(44 + dataLen);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF');
  v.setUint32(4, 36 + dataLen, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  w(36, 'data');
  v.setUint32(40, dataLen, true);
  let o = 44;
  for (let i = 0; i < samples.length; i++) {
    for (let c = 0; c < channels; c++) {
      v.setInt16(o, Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), true);
      o += 2;
    }
  }
  return new Uint8Array(buf);
}

/* ---------------- thumbnails ---------------- */

test('isSafeThumbnailDataUrl accepts small jpeg/png/webp base64 and rejects everything else', () => {
  assert.equal(isSafeThumbnailDataUrl('data:image/jpeg;base64,/9j/4AAQ=='), true);
  assert.equal(isSafeThumbnailDataUrl('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(isSafeThumbnailDataUrl('data:image/webp;base64,UklGRg=='), true);
  assert.equal(isSafeThumbnailDataUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isSafeThumbnailDataUrl('data:image/gif;base64,R0lGOD=='), false);
  assert.equal(isSafeThumbnailDataUrl('data:text/html;base64,PGI+'), false);
  assert.equal(isSafeThumbnailDataUrl('https://example.com/a.png'), false);
  assert.equal(isSafeThumbnailDataUrl('data:image/png;base64,abc"onerror="x'), false);
  assert.equal(isSafeThumbnailDataUrl('data:image/png;base64,'), false);
  assert.equal(isSafeThumbnailDataUrl(42), false);
  assert.equal(isSafeThumbnailDataUrl(undefined), false);
  const prefix = 'data:image/png;base64,';
  assert.equal(isSafeThumbnailDataUrl(prefix + 'A'.repeat(32768 - prefix.length)), true);
  assert.equal(isSafeThumbnailDataUrl(prefix + 'A'.repeat(32768 - prefix.length + 1)), false);
});

/* ---------------- video -> kit ---------------- */

test('sanitizeVideoToKitResult clamps every pad field and caps at 16 pads', () => {
  const pads = Array.from({ length: 30 }, (_, i) => ({
    index: i,
    name: `Pad ${i}`,
    startNorm: -4,
    endNorm: 9,
    pitchSemitones: 99,
    decayMs: 1,
    cutoffHz: 5,
    gain: 7,
    pan: -3,
  }));
  const kit = sanitizeVideoToKitResult({ title: 'x', pads, bpm: 999 });
  assert.equal(kit.pads.length, MAX_KIT_PADS);
  assert.equal(kit.bpm, 240);
  for (const p of kit.pads) {
    assert.equal(p.pitchSemitones, 12);
    assert.equal(p.decayMs, 50);
    assert.equal(p.cutoffHz, 120);
    assert.equal(p.gain, 1.4);
    assert.equal(p.pan, -1);
    assert.equal(p.startNorm, 0);
    assert.equal(p.endNorm, 1);
  }
  const low = sanitizeVideoToKitResult({
    pads: [{ index: 0, pitchSemitones: -50, decayMs: 99999, cutoffHz: 1e9, gain: -1, pan: 5, startNorm: 0.9, endNorm: 0.2 }],
  }).pads[0];
  assert.equal(low.pitchSemitones, -12);
  assert.equal(low.decayMs, 2500);
  assert.equal(low.cutoffHz, 18000);
  assert.equal(low.gain, 0);
  assert.equal(low.pan, 1);
  assert.ok(low.endNorm > low.startNorm);
});

test('sanitizeVideoToKitResult tolerates garbage, dedupes indexes, validates thumbnails and pattern rows', () => {
  assert.deepEqual(sanitizeVideoToKitResult(null).pads, []);
  assert.deepEqual(sanitizeVideoToKitResult('nope').pads, []);
  const kit = sanitizeVideoToKitResult({
    pads: [
      { index: 3, name: 'A', thumbnailDataUrl: 'data:image/png;base64,iVBORw0KGgo=' },
      { index: 3, name: 'B', thumbnailDataUrl: 'javascript:alert(1)' },
      'junk',
      { index: 'x', pitchSemitones: 'NaN' },
    ],
    starterPattern: [
      { padIndex: 3, steps: [0, 4, 4, 99, -1, 8] },
      { padIndex: 15, steps: [0] }, // unknown pad
      { padIndex: 3, steps: [1] }, // duplicate row
    ],
  });
  const indexes = kit.pads.map((p) => p.index);
  assert.equal(new Set(indexes).size, indexes.length);
  assert.equal(kit.pads.find((p) => p.name === 'A')?.thumbnailDataUrl, 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(kit.pads.find((p) => p.name === 'B')?.thumbnailDataUrl, undefined);
  assert.deepEqual(kit.starterPattern, [{ padIndex: 3, steps: [0, 4, 8] }]);
});

test('analyzeVideoAudioLocally is deterministic and slices transients into valid pads', () => {
  const audio = concat(
    silence(0.1),
    burst(0.2, 0.9, SR, 1),
    silence(0.3),
    sine(80, 0.25, 0.8),
    silence(0.3),
    burst(0.15, 0.7, SR, 2),
    silence(0.2)
  );
  const a = analyzeVideoAudioLocally(audio, SR, { title: 'clip.mp4' });
  const b = analyzeVideoAudioLocally(audio, SR, { title: 'clip.mp4' });
  assert.deepEqual(a, b);
  assert.equal(a.source, 'local');
  assert.ok(a.pads.length >= 2 && a.pads.length <= MAX_KIT_PADS, `pads=${a.pads.length}`);
  for (const p of a.pads) {
    assert.ok(p.startNorm >= 0 && p.endNorm <= 1 && p.endNorm > p.startNorm);
    assert.ok(p.decayMs >= 50 && p.decayMs <= 2500);
  }
  // Re-sanitizing a local kit is a no-op: it already satisfies every bound.
  assert.deepEqual(sanitizeVideoToKitResult(a, 'local'), a);
  assert.ok(a.starterPattern && a.starterPattern.length > 0);
});

test('analyzeVideoAudioLocally handles silence and flat audio', () => {
  assert.equal(analyzeVideoAudioLocally(new Float32Array(0), SR).pads.length, 0);
  const flat = analyzeVideoAudioLocally(sine(220, 2, 0.5), SR);
  assert.ok(flat.pads.length >= 1);
  const quiet = analyzeVideoAudioLocally(silence(1), SR);
  assert.ok(quiet.pads.length >= 1 && quiet.pads.length <= 8);
});

/* ---------------- mix assist ---------------- */

test('sanitizeMixAssistResult clamps gain/pan/eq, filters unknown tracks, and dedupes', () => {
  const res = sanitizeMixAssistResult(
    {
      summary: 'ok',
      tracks: [
        { trackId: 't1', trackName: 'Lead', gain: 9, pan: -9, eqLowDb: -99, eqMidDb: 99, eqHighDb: 'x', reverbSend: 3, delaySend: -1, reason: 'r' },
        { trackId: 't1', gain: 0.1 },
        { trackId: 'ghost', gain: 0.5 },
        { gain: 0.5 },
        null,
      ],
    },
    'gemini',
    new Set(['t1', 't2'])
  );
  assert.equal(res.tracks.length, 1);
  const t = res.tracks[0];
  assert.equal(t.gain, 1.4);
  assert.equal(t.pan, -1);
  assert.equal(t.eqLowDb, -12);
  assert.equal(t.eqMidDb, 12);
  assert.equal(t.eqHighDb, 0);
  assert.equal(t.reverbSend, 1);
  assert.equal(t.delaySend, 0);
  assert.deepEqual(sanitizeMixAssistResult(undefined).tracks, []);
});

test('analyzeMixLocally is deterministic, role-aware and always within bounds', () => {
  const tracks = [
    { id: 'd', name: 'Drums', kind: 'drums' as const },
    { id: 'b', name: 'Bass', kind: 'bass' as const },
    { id: 'c', name: 'Chords', kind: 'chords' as const },
    { id: 'a', name: 'Arp', kind: 'arp' as const },
    { id: 'p', name: 'Pads', kind: 'pads' as const },
    { id: 'k1', name: 'Keys 1', kind: 'keys' as const },
    { id: 'k2', name: 'Keys 2', kind: 'keys' as const },
    { id: 'au', name: 'Audio', kind: 'audio' as const },
  ];
  const loop = concat(sine(60, 1, 0.99), sine(80, 1, 0.99));
  const a = analyzeMixLocally({ tracks, loop: { samples: loop, sampleRate: SR } });
  const b = analyzeMixLocally({ tracks, loop: { samples: loop, sampleRate: SR } });
  assert.deepEqual(a, b);
  assert.equal(a.source, 'local');
  assert.equal(a.tracks.length, tracks.length);
  assert.deepEqual(sanitizeMixAssistResult(a, 'local'), a);
  const bass = a.tracks.find((t) => t.trackId === 'b')!;
  const drums = a.tracks.find((t) => t.trackId === 'd')!;
  const chords = a.tracks.find((t) => t.trackId === 'c')!;
  assert.equal(bass.pan, 0);
  assert.equal(drums.pan, 0);
  assert.ok(chords.eqLowDb < 0, 'chords get a low cut');
  assert.ok(a.summary.includes('bass-heavy'));
  assert.ok(a.summary.includes('headroom'));
  const k1 = a.tracks.find((t) => t.trackId === 'k1')!;
  const k2 = a.tracks.find((t) => t.trackId === 'k2')!;
  assert.ok(k1.pan * k2.pan < 0, 'keys alternate sides');
});

test('analyzeMixLocally works without a loop and with no tracks', () => {
  const r = analyzeMixLocally({ tracks: [{ id: 'x', name: 'X', kind: 'drums' }] });
  assert.equal(r.tracks.length, 1);
  assert.equal(analyzeMixLocally({ tracks: [] }).tracks.length, 0);
});

test('analyzeBandBalance separates bass from treble', () => {
  const low = analyzeBandBalance(sine(60, 0.5), SR);
  const high = analyzeBandBalance(sine(9000, 0.5), SR);
  assert.ok(low.low > 0.8, `low=${low.low}`);
  assert.ok(high.high > 0.4, `high=${high.high}`);
  assert.ok(high.high > low.high * 10 && low.low > high.low * 10);
  assert.equal(analyzeBandBalance(new Float32Array(0), SR).rms, 0);
});

/* ---------------- audio -> midi ---------------- */

test('sanitizeAudioToMidiResult clamps pitch/start/duration/velocity and caps at 512 notes', () => {
  const res = sanitizeAudioToMidiResult({
    bpm: 5,
    notes: [
      { pitch: 5, startBeat: -3, duration: 0, velocity: 0 },
      { pitch: 200, startBeat: 1, duration: 999, velocity: 9 },
      { pitch: 'a', startBeat: 1 },
      { pitch: 60 },
      null,
    ],
  });
  assert.equal(res.bpm, 40);
  assert.equal(res.notes.length, 2);
  assert.deepEqual(res.notes[0], { pitch: 24, startBeat: 0, duration: 0.0625, velocity: 0.1 });
  assert.deepEqual(res.notes[1], { pitch: 108, startBeat: 1, duration: 16, velocity: 1 });

  const many = sanitizeAudioToMidiResult({
    notes: Array.from({ length: 2000 }, (_, i) => ({ pitch: 60, startBeat: i * 0.25, duration: 0.25, velocity: 0.8 })),
  });
  assert.equal(many.notes.length, MAX_EXTRACTED_NOTES);
});

test('extractMidiLocally tracks a melody of sine notes', () => {
  const audio = concat(sine(261.63, 0.5), silence(0.15), sine(329.63, 0.5), silence(0.15), sine(392.0, 0.5), silence(0.1));
  const res = extractMidiLocally(audio, SR, { bpm: 120 });
  assert.equal(res.source, 'local');
  assert.deepEqual(
    res.notes.map((n) => n.pitch),
    [60, 64, 67]
  );
  // 120 BPM = 2 beats/s, so the 2nd note starts ~0.65s -> ~1.3 beats.
  assert.ok(Math.abs(res.notes[1].startBeat - 1.3) < 0.2, `start=${res.notes[1].startBeat}`);
  assert.ok(Math.abs(res.notes[0].duration - 1) < 0.25, `dur=${res.notes[0].duration}`);
  assert.deepEqual(sanitizeAudioToMidiResult(res, 'local'), res);
});

test('extractMidiLocally returns no notes for silence, noise-free tiny clips and empty input', () => {
  assert.deepEqual(extractMidiLocally(silence(1), SR).notes, []);
  assert.deepEqual(extractMidiLocally(new Float32Array(100), SR).notes, []);
  assert.deepEqual(extractMidiLocally(new Float32Array(0), SR).notes, []);
  assert.deepEqual(extractMidiLocally(sine(440, 1), 0).notes, []);
});

test('buildTimelineTrackFromExtractedMidi creates a 480 PPQ keys track and a MIDI clip', () => {
  const { track, clip } = buildTimelineTrackFromExtractedMidi(
    {
      notes: [
        { pitch: 67, startBeat: 2, duration: 1, velocity: 0.5 },
        { pitch: 60, startBeat: 0, duration: 0.5, velocity: 0.9 },
        { pitch: 1000, startBeat: 5.5, duration: 0.25, velocity: 0.7 },
      ],
    },
    { name: 'Vocal MIDI', usedMidiChannels: [0, 1], startTick: 1920 }
  );
  assert.equal(track.kind, 'keys');
  assert.equal(track.instrument, 'synth');
  assert.equal(track.name, 'Vocal MIDI');
  assert.equal(track.midiChannel, 2);
  assert.equal(clip.trackId, track.id);
  assert.equal(clip.clipType, 'midi');
  assert.equal(clip.startTick, 1920);
  assert.equal(clip.notes.length, 3);
  assert.deepEqual(
    clip.notes.map((n) => [n.midi, n.startTick, n.durationTicks]),
    [
      [60, 0, 240],
      [67, 960, 480],
      [108, 2640, 120],
    ]
  );
  assert.ok(clip.notes.every((n) => n.rawStartTick === n.startTick && n.channel === 2));
  assert.equal(clip.lengthTicks % 1920, 0);
  assert.ok(clip.lengthTicks >= 2760);
  assert.equal(new Set(clip.notes.map((n) => n.id)).size, 3);

  const empty = buildTimelineTrackFromExtractedMidi({ notes: [] }, { instrument: 'keys' });
  assert.equal(empty.track.instrument, 'keys');
  assert.equal(empty.clip.lengthTicks, 1920);
  assert.equal(empty.clip.notes.length, 0);
});

/* ---------------- wav ---------------- */

test('decodeWavToMono decodes 16-bit PCM (mono and stereo) and rejects garbage', () => {
  const tone = sine(440, 0.1, 0.5);
  const mono = decodeWavToMono(encodeWav16(tone, SR, 1));
  assert.ok(mono);
  assert.equal(mono!.sampleRate, SR);
  assert.equal(mono!.samples.length, tone.length);
  assert.ok(Math.abs(mono!.samples[100] - tone[100]) < 1e-3);
  const stereo = decodeWavToMono(encodeWav16(tone, SR, 2));
  assert.ok(stereo);
  assert.equal(stereo!.channels, 2);
  assert.ok(Math.abs(stereo!.samples[100] - tone[100]) < 1e-3);
  assert.equal(decodeWavToMono(new Uint8Array(10)), null);
  assert.equal(decodeWavToMono(new TextEncoder().encode('x'.repeat(100))), null);
  const mp3ish = new Uint8Array(200);
  mp3ish.set(new TextEncoder().encode('ID3'));
  assert.equal(decodeWavToMono(mp3ish), null);
});
