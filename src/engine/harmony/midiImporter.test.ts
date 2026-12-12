import test from 'node:test';
import assert from 'node:assert/strict';
import { writeMidiFile, DEFAULT_PROGRAMS } from './midiFile';
import {
  extractChordRhythmFromMidi,
  extractDrumPatternFromMidi,
  parseMidiFile,
} from './midiImporter';
import {
  DATASET_CREDITS,
  HARMONY_PATTERN_MANIFEST,
  validateImportedPattern,
} from './patternManifest';
import { generateChordEvents } from './chordRhythms';
import { generateBass } from './bassline';
import { generateDrums, DRUM_MIDI } from './drums';
import { generateArp, getArpPattern } from './arpeggiator';
import { resolveToken } from './progressions';
import { voiceProgression } from './voicing';

const TEST_SOURCE = {
  dataset: 'Unit Test Dataset',
  url: 'https://example.com/test-pack',
  version: '1.0.0',
  item: 'test-clip.mid',
  license: 'CC BY 4.0' as const,
  attribution: 'Test Author (CC BY 4.0)',
  changes: 'Extracted 2-bar loop for unit testing.',
};

test('writeMidiFile -> parseMidiFile round-trip preserves timing, channels, simultaneous notes, note-offs and loop endpoints', () => {
  const chords = ['1', '6', '4', '5'].map((tok) => resolveToken(tok, 0, 'major', 'seventh'));
  const beats = [4, 4, 4, 4];
  const voiced = voiceProgression(chords, 'drop2', 60, true);

  const chordNotes = generateChordEvents(voiced, beats, 'cityPopChanks');
  const arpNotes = generateArp(voiced, beats, getArpPattern('risingTide'), { seed: 42 });
  const bassNotes = generateBass(chords, beats, 'cityPopPickup', { seed: 42 });
  const drumNotes = generateDrums(16, 'cityPopDisco', { seed: 42 });

  const bytes = writeMidiFile({
    bpm: 118,
    ppq: 480,
    timeSignature: [4, 4],
    tracks: [
      { name: 'Chords', channel: 0, program: DEFAULT_PROGRAMS.chords, notes: chordNotes },
      { name: 'Arp', channel: 1, program: DEFAULT_PROGRAMS.arp, notes: arpNotes },
      { name: 'Bass', channel: 2, program: DEFAULT_PROGRAMS.bass, notes: bassNotes },
      { name: 'Drums', channel: 9, program: DEFAULT_PROGRAMS.drums, notes: drumNotes },
    ],
  });

  const parsed = parseMidiFile(bytes);
  assert.equal(parsed.format, 1);
  assert.equal(parsed.ppq, 480);
  assert.ok(Math.abs(parsed.bpm - 118) < 0.05);
  assert.deepEqual(parsed.timeSignature, [4, 4]);

  const byName = new Map(parsed.tracks.map((t) => [t.name, t]));
  assert.equal(byName.get('Chords')?.notes.length, chordNotes.length);
  assert.equal(byName.get('Arp')?.notes.length, arpNotes.length);
  assert.equal(byName.get('Bass')?.notes.length, bassNotes.length);
  assert.equal(byName.get('Drums')?.notes.length, drumNotes.length);

  // Verify channel mapping (0, 1, 2, 9) and loop boundary endpoint <= 16 beats
  assert.ok(byName.get('Chords')!.notes.every((n) => n.channel === 0 && n.timeBeats + n.durationBeats <= 16 + 0.01));
  assert.ok(byName.get('Arp')!.notes.every((n) => n.channel === 1 && n.timeBeats + n.durationBeats <= 16 + 0.01));
  assert.ok(byName.get('Bass')!.notes.every((n) => n.channel === 2 && n.timeBeats + n.durationBeats <= 16 + 0.01));
  assert.ok(byName.get('Drums')!.notes.every((n) => n.channel === 9 && n.timeBeats + n.durationBeats <= 16 + 0.01));

  // Verify simultaneous chord notes survived round-trip at the exact same beat
  const firstChordBeat = byName.get('Chords')!.notes[0].timeBeats;
  const firstChordSimultaneous = byName.get('Chords')!.notes.filter((n) => Math.abs(n.timeBeats - firstChordBeat) < 0.005);
  assert.equal(firstChordSimultaneous.length, voiced[0].length);
});

test('parseMidiFile explicitly rejects SMPTE timecode division', () => {
  // Valid MThd header except division = 0xE728 (-25 fps SMPTE)
  const smpteMidi = Uint8Array.from([
    0x4d, 0x54, 0x68, 0x64,
    0x00, 0x00, 0x00, 0x06,
    0x00, 0x01,
    0x00, 0x01,
    0xe7, 0x28,
  ]);
  assert.throws(() => parseMidiFile(smpteMidi), /SMPTE/i);
});

test('extractDrumPatternFromMidi maps GM channel 10 lanes, resolves hat collisions, and documents dropped pitches', () => {
  const bytes = writeMidiFile({
    bpm: 100,
    tracks: [
      {
        name: 'Drums',
        channel: 9,
        program: 0,
        notes: [
          { midi: DRUM_MIDI.kick, time: 0, duration: 0.125, velocity: 0.9 },
          { midi: DRUM_MIDI.closedHat, time: 0.5, duration: 0.125, velocity: 0.7 },
          { midi: DRUM_MIDI.openHat, time: 0.5, duration: 0.25, velocity: 0.8 }, // collides with closedHat -> open wins
          { midi: DRUM_MIDI.snare, time: 1.0, duration: 0.125, velocity: 0.85 },
          { midi: 81, time: 1.5, duration: 0.125, velocity: 0.6 }, // GM Open Triangle -> unmapped, should be dropped & logged
        ],
      },
    ],
  });

  const parsed = parseMidiFile(bytes);
  const res = extractDrumPatternFromMidi(parsed, {
    id: 'testGroove',
    name: 'Test Groove',
    genre: 'Funk',
    loopBeats: 4,
    source: TEST_SOURCE,
  });

  assert.deepEqual(res.droppedPitches, [81]);
  assert.equal(res.droppedCount, 1);
  assert.deepEqual(validateImportedPattern(res.pattern), []);
  // At beat 0.5, openHat wins and closedHat is dropped
  const halfBeat = res.pattern.events.filter((e) => Math.abs(e.beat - 0.5) < 0.01);
  assert.equal(halfBeat.length, 1);
  assert.equal(halfBeat[0].lane, 'openHat');
});

test('extractChordRhythmFromMidi clusters near-simultaneous chord notes into a chord-agnostic mask', () => {
  const bytes = writeMidiFile({
    bpm: 120,
    tracks: [
      {
        name: 'Chords',
        channel: 0,
        program: 4,
        notes: [
          // Slightly strummed chord around beat 0
          { midi: 60, time: 0.0, duration: 0.75, velocity: 0.8 },
          { midi: 64, time: 0.015, duration: 0.75, velocity: 0.78 },
          { midi: 67, time: 0.03, duration: 0.75, velocity: 0.76 },
          // Second chord stab at beat 1.5
          { midi: 60, time: 1.5, duration: 0.5, velocity: 0.7 },
          { midi: 64, time: 1.51, duration: 0.5, velocity: 0.7 },
        ],
      },
    ],
  });

  const parsed = parseMidiFile(bytes);
  const res = extractChordRhythmFromMidi(parsed, {
    id: 'testComp',
    name: 'Test Comp',
    genre: 'House',
    loopBeats: 4,
    source: TEST_SOURCE,
  });

  assert.equal(res.pattern.events.length, 2);
  assert.equal(res.pattern.events[0].beat, 0);
  assert.equal(res.pattern.events[1].beat, 1.5);
  assert.ok(res.maxStrumSpreadBeats >= 0.025 && res.maxStrumSpreadBeats <= 0.04);
  assert.deepEqual(validateImportedPattern(res.pattern), []);
});

test('HARMONY_PATTERN_MANIFEST passes full validation with CC BY 4.0 provenance and zero GPL/AGPL entries', () => {
  assert.equal(HARMONY_PATTERN_MANIFEST.length, 28); // 16 Magenta + 12 WaivOps
  assert.equal(new Set(HARMONY_PATTERN_MANIFEST.map((p) => p.id)).size, 28);
  for (const pat of HARMONY_PATTERN_MANIFEST) {
    assert.deepEqual(validateImportedPattern(pat), [], `${pat.id} failed validation`);
    assert.equal(pat.source.license, 'CC BY 4.0');
  }
  assert.equal(DATASET_CREDITS.length, 2);
  assert.equal(DATASET_CREDITS.reduce((sum, c) => sum + c.patternCount, 0), 28);
});
