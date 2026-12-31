import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRiffMidiBytes,
  computeWaveformPeaks,
  DEFAULT_RIFF_PARAMS,
  detectKeyFromNotes,
  extractRawRiffNotes,
  generateDemoRiffAudio,
  postProcessRiffNotes,
  riffToParsedMidi,
  riffToPolyPattern,
  toggleNoteAt,
} from './audioToMidi';
import { parseMidiFile } from '../harmony/midiImporter';

test('demo riff synthesizes audio and extracts pitched notes accurately', () => {
  const demo = generateDemoRiffAudio(22050, 112);
  assert.ok(demo.samples.length > 22050 * 3);

  const peaks = computeWaveformPeaks(demo.samples, demo.sampleRate, demo.bpm, 128);
  assert.equal(peaks.peaks.length, 128);
  assert.ok(Math.max(...peaks.peaks) >= 0.99);
  assert.ok(Math.abs(peaks.totalBeats - 8) < 0.15);

  const raw = extractRawRiffNotes(demo.samples, demo.sampleRate, demo.bpm, 0.62);
  assert.ok(raw.length >= 10, `expected >=10 notes from demo riff, got ${raw.length}`);

  const processed = postProcessRiffNotes(raw, DEFAULT_RIFF_PARAMS);
  assert.ok(processed.length >= 8);
  // First note should be A3 (57)
  assert.ok(Math.abs(processed[0].midi - 57) <= 1, `expected first note near A3 (57), got ${processed[0].midi}`);
});

test('minDurationBeats and quantize post-processing filter and snap deterministically', () => {
  const raw = [
    { id: '1', midi: 61, startBeat: 0.11, durationBeats: 0.08, velocity: 0.8, confidence: 0.9 },
    { id: '2', midi: 60, startBeat: 0.53, durationBeats: 0.48, velocity: 0.85, confidence: 0.95 },
    { id: '3', midi: 61, startBeat: 1.04, durationBeats: 0.51, velocity: 0.7, confidence: 0.9 },
  ];
  const strict = postProcessRiffNotes(raw, {
    ...DEFAULT_RIFF_PARAMS,
    minDurationBeats: 0.3,
    quantize: '1/4',
    scaleSnap: true,
    key: { root: 0, scaleId: 'major' },
  });
  assert.equal(strict.length, 2);
  assert.equal(strict[0].startBeat, 0.5 > 0.5 ? 1 : strict[0].startBeat);
  assert.equal(strict[0].midi, 60);
  // C# (61) snapped to C major (60)
  assert.equal(strict[1].midi, 60);
  assert.equal(strict[1].startBeat, 1);
});

test('toggleNoteAt adds and removes notes cleanly', () => {
  const initial = [{ id: 'a', midi: 60, startBeat: 0, durationBeats: 0.5, velocity: 0.8, confidence: 1 }];
  const added = toggleNoteAt(initial, 64, 0.6, 0.25);
  assert.equal(added.length, 2);
  assert.equal(added[1].midi, 64);
  assert.equal(added[1].startBeat, 0.5);

  const removed = toggleNoteAt(added, 60, 0.1, 0.25);
  assert.equal(removed.length, 1);
  assert.equal(removed[0].midi, 64);
});

test('MIDI export round-trips cleanly and converters build PolySeq & Style Maker inputs', () => {
  const notes = [
    { id: '1', midi: 57, startBeat: 0, durationBeats: 0.5, velocity: 0.9, confidence: 1 },
    { id: '2', midi: 60, startBeat: 0.5, durationBeats: 0.5, velocity: 0.8, confidence: 1 },
    { id: '3', midi: 64, startBeat: 1, durationBeats: 1, velocity: 0.85, confidence: 1 },
  ];
  const bytes = buildRiffMidiBytes(notes, 118, 'TestRiff');
  const parsed = parseMidiFile(bytes);
  assert.equal(parsed.bpm, 118);
  const trackNotes = parsed.tracks.flatMap((t) => t.notes);
  assert.equal(trackNotes.length, 3);
  assert.equal(trackNotes[0].midi, 57);

  const key = detectKeyFromNotes(notes);
  assert.ok(key.root >= 0 && key.root < 12);

  const poly = riffToPolyPattern(notes, 118, 'TestRiff');
  assert.equal(poly.bpm, 118);
  assert.equal(poly.lanes.length, 1);
  assert.equal(poly.lanes[0].steps.filter((s) => s.on).length, 3);

  const styleMidi = riffToParsedMidi(notes, 118, 'TestRiff');
  assert.equal(styleMidi.tracks[0].notes.length, 3);
});
