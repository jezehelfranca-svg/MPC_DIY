import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BUNDLED_MIDI_PATTERNS, importBundledMidiBytes } from './bundledMidi';
import { extractDrumPatternFromMidi, parseMidiFile } from './midiImporter';
import { validateImportedPattern } from './patternManifest';

const TRACK_01 = BUNDLED_MIDI_PATTERNS[0];
const TRACK_01_PATH = path.resolve(process.cwd(), 'public', TRACK_01.url.replace(/^\//, ''));

test('Track 01 bundled MIDI exists on disk and imports all 70 notes at 960 PPQ', () => {
  assert.ok(fs.existsSync(TRACK_01_PATH), `Missing bundled MIDI at ${TRACK_01_PATH}`);
  const bytes = new Uint8Array(fs.readFileSync(TRACK_01_PATH));
  const result = importBundledMidiBytes(bytes, TRACK_01);

  assert.equal(result.trackName, 'Trap-Kit-Default');
  assert.equal(result.ppq, 960);
  assert.equal(result.loopBeats, 8);
  assert.equal(result.usedFallbackDrumChannel, true);
  assert.equal(result.fullNotes.length, 70);

  for (const n of result.fullNotes) {
    assert.ok(n.midi >= 36 && n.midi <= 67, `unexpected pitch ${n.midi}`);
    assert.ok(n.time >= 0 && n.time < 8, `onset out of 2-bar loop: ${n.time}`);
    assert.ok(n.duration > 0 && n.time + n.duration <= 8 + 1e-6, `note overflows 2-bar loop: ${n.time} + ${n.duration}`);
    assert.ok(n.velocity >= 0.05 && n.velocity <= 1, `velocity out of range: ${n.velocity}`);
  }

  assert.ok(result.drums, 'expected extracted drum groove');
  assert.deepEqual(validateImportedPattern(result.drums), []);
  const lanes = new Set(result.drums.events.map((e) => e.lane));
  assert.ok(lanes.has('kick'));
  assert.ok(lanes.has('rim'));
  assert.ok(lanes.has('snare'));

  assert.ok(result.chords, 'expected extracted chord rhythm from remaining non-drum notes');
  assert.deepEqual(validateImportedPattern(result.chords), []);
});

test('extractDrumPatternFromMidi keeps strict GM channel-10 filtering by default', () => {
  const bytes = new Uint8Array(fs.readFileSync(TRACK_01_PATH));
  const parsed = parseMidiFile(bytes);
  const strict = extractDrumPatternFromMidi(parsed, {
    id: 'strict-test',
    name: 'Strict Test',
    genre: 'Test',
    loopBeats: 8,
    source: {
      dataset: 'Test',
      url: 'https://example.com',
      version: '1.0',
      item: 'Track 01.mid',
      license: 'User Import',
      attribution: 'Test',
      changes: 'None',
    },
  });
  assert.equal(strict.pattern.events.length, 0);
  assert.equal(strict.usedFallbackChannel, undefined);
});
