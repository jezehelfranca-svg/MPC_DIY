import test from 'node:test';
import assert from 'node:assert/strict';
import { writeMidiFile, DEFAULT_PROGRAMS } from './midiFile';
import {
  deriveImportLoopBeats,
  extractChordRhythmFromMidi,
  extractDrumPatternFromMidi,
  parseMidiFile,
  type ParsedMidiFile,
  type ParsedMidiNote,
} from './midiImporter';
import {
  type ImportedPattern,
  DATASET_CREDITS,
  HARMONY_PATTERN_MANIFEST,
  validateImportedPattern,
} from './patternManifest';
import { generateChordEvents } from './chordRhythms';
import { generateBass } from './bassline';
import { generateDrums, renderImportedDrumPattern, DRUM_MIDI } from './drums';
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

test('deriveImportLoopBeats uses note end so sustained chords keep their length, with 1-bar fallback and cap', () => {
  const note = (timeBeats: number, durationBeats: number): ParsedMidiNote => ({
    trackIndex: 0, trackName: 't', channel: 0, midi: 60, startTick: 0, durationTicks: 0,
    timeBeats, durationBeats, velocity: 0.8,
  });
  const file = (notes: ParsedMidiNote[], timeSignature: [number, number] = [4, 4]): ParsedMidiFile => ({
    format: 1, ppq: 480, bpm: 120, timeSignature, tracks: [{ index: 0, name: 't', notes }],
  });

  // Sustained 2-bar chord from beat 0: onset-only logic would give 4.
  assert.equal(deriveImportLoopBeats(file([note(0, 8)])), 8);
  // Note ending just past a bar line rounds up to the next bar.
  assert.equal(deriveImportLoopBeats(file([note(0, 4.5)])), 8);
  // 1-bar and empty fallbacks.
  assert.equal(deriveImportLoopBeats(file([note(0, 1)])), 4);
  assert.equal(deriveImportLoopBeats(file([])), 4);
  // 3/4 meter uses 3-beat bars; maxBars caps the result.
  assert.equal(deriveImportLoopBeats(file([note(0, 6)], [3, 4])), 6);
  assert.equal(deriveImportLoopBeats(file([note(0, 100)])), 32);
  assert.equal(deriveImportLoopBeats(file([note(0, 100)]), 2), 8);
});

test('deriveImportLoopBeats honours End-of-Track so trailing silence keeps its bars', () => {
  const note: ParsedMidiNote = {
    trackIndex: 0, trackName: 't', channel: 0, midi: 60, startTick: 0, durationTicks: 480,
    timeBeats: 0, durationBeats: 1, velocity: 0.8,
  };
  const file = (endBeats?: number): ParsedMidiFile => ({
    format: 1, ppq: 480, bpm: 120, timeSignature: [4, 4],
    tracks: [{ index: 0, name: 't', notes: [note], endTick: endBeats === undefined ? undefined : endBeats * 480, endBeats }],
  });
  // Notes only in bar 1, End-of-Track at beat 8 -> 2 bars.
  assert.equal(deriveImportLoopBeats(file(8)), 8);
  // Without an end marker the note end alone decides (1 bar).
  assert.equal(deriveImportLoopBeats(file()), 4);
  // End-of-Track exactly on a bar line does not spill into an extra bar.
  assert.equal(deriveImportLoopBeats(file(4)), 4);
});

test('parseMidiFile records the End-of-Track tick and beats on each track', () => {
  // Note On at tick 0, Note Off 96 ticks later, End-of-Track with delta 0 => end tick 96.
  const parsed = parseMidiFile(rawMidi([0x00, 0x90, 60, 100, 0x60, 0x80, 60, 0], 0, 480));
  assert.equal(parsed.tracks[0].endTick, 96);
  assert.equal(parsed.tracks[0].endBeats, 96 / 480);
});

test('unclosed drum hit just before End-of-Track is capped at the track end so a 1-bar groove stays 1 bar', () => {
  // Note On (ch 10, kick) at tick 1896 (beat 3.95), no Note Off; End-of-Track 24 ticks later at tick 1920 (beat 4.0).
  const parsed = parseMidiFile(rawMidi([0x8e, 0x68, 0x99, 36, 100], 24, 480));
  assert.equal(parsed.tracks[0].endTick, 1920);
  assert.equal(parsed.tracks[0].notes.length, 1);
  assert.equal(parsed.tracks[0].notes[0].timeBeats, 1896 / 480);
  assert.equal(parsed.tracks[0].notes[0].durationBeats, 24 / 480);
  assert.equal(deriveImportLoopBeats(parsed), 4);
});

test('unclosed hit starting exactly at End-of-Track does not push a bar-aligned track into an extra bar', () => {
  // Note On (ch 10, kick) at tick 1920 (beat 4.0), no Note Off; End-of-Track at the same tick (delta 0).
  const parsed = parseMidiFile(rawMidi([0x8f, 0x00, 0x99, 36, 100], 0, 480));
  assert.equal(parsed.tracks[0].endTick, 1920);
  assert.equal(parsed.tracks[0].notes.length, 1);
  assert.equal(parsed.tracks[0].notes[0].timeBeats, 4);
  assert.equal(deriveImportLoopBeats(parsed), 4);
});

/** Builds a minimal single-track format-0 SMF from raw track-event bytes (EOT appended with `eotDelta`). */
function rawMidi(events: number[], eotDelta = 0, ppq = 480): Uint8Array {
  const track = [...events, eotDelta, 0xff, 0x2f, 0x00];
  return Uint8Array.from([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (ppq >> 8) & 0xff, ppq & 0xff,
    0x4d, 0x54, 0x72, 0x6b, (track.length >>> 24) & 0xff, (track.length >>> 16) & 0xff,
    (track.length >>> 8) & 0xff, track.length & 0xff,
    ...track,
  ]);
}

test('deriveImportLoopBeats handles 1/8 time signature (0.5 beats per bar) accurately', () => {
  const note = (timeBeats: number, durationBeats: number): ParsedMidiNote => ({
    trackIndex: 0, trackName: 't', channel: 0, midi: 60, startTick: 0, durationTicks: 0,
    timeBeats, durationBeats, velocity: 0.8,
  });
  const file = (notes: ParsedMidiNote[]): ParsedMidiFile => ({
    format: 1, ppq: 480, bpm: 120, timeSignature: [1, 8], tracks: [{ index: 0, name: 't', notes }],
  });
  assert.equal(deriveImportLoopBeats(file([])), 0.5);
  assert.equal(deriveImportLoopBeats(file([note(0, 0.25)])), 0.5);
  assert.equal(deriveImportLoopBeats(file([note(0, 1)])), 1);
  assert.equal(deriveImportLoopBeats(file([note(0, 100)])), 4); // capped at 8 bars * 0.5
});

test('parseMidiFile rejects oversized time-signature denominator exponent', () => {
  // FF 58 04 nn dd cc bb with dd = 31 is far beyond any sane denominator.
  const bytes = rawMidi([0x00, 0xff, 0x58, 0x04, 0x03, 31, 24, 8]);
  assert.throws(() => parseMidiFile(bytes), /Unsupported MIDI time signature denominator/);
  // dd = 7 (3/128) is valid and must not be clamped.
  const ok = rawMidi([0x00, 0xff, 0x58, 0x04, 0x03, 7, 24, 8]);
  assert.deepEqual(parseMidiFile(ok).timeSignature, [3, 128]);
});

test('parseMidiFile aborts early once maxNotes is exceeded', () => {
  const events: number[] = [];
  for (let i = 0; i < 3; i++) {
    events.push(0x00, 0x99, 36 + i, 100); // note on
    events.push(0x10, 0x89, 36 + i, 0); // note off
  }
  const bytes = rawMidi(events);
  assert.equal(parseMidiFile(bytes, { maxNotes: 3 }).tracks[0].notes.length, 3);
  assert.throws(() => parseMidiFile(bytes, { maxNotes: 2 }), /too dense \(>2 notes\)/);
  assert.equal(parseMidiFile(bytes).tracks[0].notes.length, 3); // unlimited by default
});

test('parseMidiFile enforces maxNotes on Note On for unclosed notes', () => {
  const events: number[] = [];
  for (let i = 0; i < 3; i++) events.push(0x00, 0x99, 36 + i, 100); // 3 note-ons, no note-offs
  const bytes = rawMidi(events);
  assert.throws(() => parseMidiFile(bytes, { maxNotes: 2 }), /too dense \(>2 notes\)/);
  assert.equal(parseMidiFile(bytes, { maxNotes: 3 }).tracks[0].notes.length, 3);
});

test('parseMidiFile closes notes left open at track end at the End-of-Track tick', () => {
  // Two GM drum hits with no Note Off; EOT only 10 ticks after the second one.
  const bytes = rawMidi(
    [0x00, 0x99, 36, 100, 0x81, 0x70, 0x99, 38, 90], // second hit at tick 240
    10,
  );
  const notes = parseMidiFile(bytes).tracks[0].notes;
  assert.equal(notes.length, 2);
  // First hit stays open until the end of the track (tick 250).
  assert.equal(notes[0].startTick, 0);
  assert.equal(notes[0].durationTicks, 250);
  // Second hit is capped at the track end (250), not extended past it by a default duration.
  assert.equal(notes[1].startTick, 240);
  assert.equal(notes[1].durationTicks, 10);
  assert.ok(notes.every((n) => n.channel === 9 && n.durationBeats > 0));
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

const DRUM_PATTERN: ImportedPattern = {
  id: 'imported-drums-test',
  name: 'Imported Drums Test',
  part: 'drums',
  genre: 'test',
  meter: [4, 4],
  loopBeats: 4,
  events: [
    { beat: 0, duration: 0.125, velocity: 0.9, lane: 'kick' },
    { beat: 1, duration: 0.125, velocity: 0.8, lane: 'snare' },
    { beat: 1.5, duration: 0.125, velocity: 0.5, lane: 'rim' },
    { beat: 0.25, duration: 0.125, velocity: 0.6, lane: 'closedHat' },
    { beat: 2, duration: 0.125, velocity: 0.7, lane: 'openHat' },
    { beat: 2.5, duration: 0.125, velocity: 0.6, lane: 'closedHat' },
  ],
  source: TEST_SOURCE,
};

test('renderImportedDrumPattern tiles the imported loop across loopBeats and maps lanes via DRUM_MIDI', () => {
  const notes = renderImportedDrumPattern(DRUM_PATTERN, 8);
  assert.equal(notes.length, DRUM_PATTERN.events.length * 2);
  assert.deepEqual(notes.filter((n) => n.midi === DRUM_MIDI.kick).map((n) => n.time), [0, 4]);
  assert.deepEqual(notes.filter((n) => n.midi === DRUM_MIDI.snare).map((n) => n.time), [1, 5]);
  // A 6-beat loop truncates the second cycle instead of overflowing.
  const short = renderImportedDrumPattern(DRUM_PATTERN, 6);
  assert.ok(short.every((n) => n.time < 6));
  assert.deepEqual(short.filter((n) => n.midi === DRUM_MIDI.kick).map((n) => n.time), [0, 4]);
});

test('renderImportedDrumPattern drops rim hits when perc is false and keeps them by default', () => {
  const rimCount = (perc?: boolean) =>
    renderImportedDrumPattern(DRUM_PATTERN, 4, perc === undefined ? {} : { perc }).filter((n) => n.midi === DRUM_MIDI.rim).length;
  assert.equal(rimCount(), 1);
  assert.equal(rimCount(true), 1);
  assert.equal(rimCount(false), 0);
});

test('renderImportedDrumPattern chokes open hats and lets open win over simultaneous closed hats', () => {
  const pattern: ImportedPattern = {
    ...DRUM_PATTERN,
    events: [
      { beat: 1, duration: 0.125, velocity: 0.7, lane: 'openHat' },
      { beat: 1, duration: 0.125, velocity: 0.7, lane: 'closedHat' },
      { beat: 2, duration: 0.125, velocity: 0.7, lane: 'openHat' },
      { beat: 2.25, duration: 0.125, velocity: 0.7, lane: 'closedHat' },
    ],
  };
  const notes = renderImportedDrumPattern(pattern, 4);
  assert.equal(notes.filter((n) => n.midi === DRUM_MIDI.closedHat && n.time === 1).length, 0);
  const open1 = notes.find((n) => n.midi === DRUM_MIDI.openHat && n.time === 1)!;
  assert.ok(open1.duration >= 0.2 && open1.duration <= 0.3 + 1e-9, 'unchoked open hat rings');
  const open2 = notes.find((n) => n.midi === DRUM_MIDI.openHat && n.time === 2)!;
  assert.ok(open2.duration < 0.25, 'closed hat at 2.25 chokes the open hat');
});

test('renderImportedDrumPattern swings only grid-seated odd 16ths and preserves off-grid microtiming', () => {
  const pattern: ImportedPattern = {
    ...DRUM_PATTERN,
    events: [
      { beat: 0.25, duration: 0.125, velocity: 0.7, lane: 'closedHat' },
      { beat: 0.5, duration: 0.125, velocity: 0.7, lane: 'closedHat' },
      { beat: 0.78, duration: 0.125, velocity: 0.7, lane: 'closedHat' },
    ],
  };
  const times = renderImportedDrumPattern(pattern, 4, { swing: 0.4 }).map((n) => n.time);
  assert.ok(Math.abs(times[0] - 0.35) < 1e-9);
  assert.equal(times[1], 0.5);
  assert.equal(times[2], 0.78);
});

test('renderImportedDrumPattern swings odd-meter cycles on the global 16th grid (3/16 loop)', () => {
  const pattern: ImportedPattern = {
    ...DRUM_PATTERN,
    meter: [3, 16],
    loopBeats: 0.75,
    events: [{ beat: 0, duration: 0.125, velocity: 0.9, lane: 'kick' }],
  };
  const times = renderImportedDrumPattern(pattern, 1.5, { swing: 0.5 }).map((n) => n.time);
  assert.equal(times.length, 2);
  assert.ok(Math.abs(times[0] - 0) < 1e-9, 'cycle 1 downbeat stays on grid');
  assert.ok(Math.abs(times[1] - 0.875) < 1e-9, 'cycle 2 starts on an odd 16th (0.75) and swings to 0.875');
});

test('renderImportedDrumPattern caps output at 4096 notes when tiling a dense tiny loop', () => {
  const dense: ImportedPattern = {
    ...DRUM_PATTERN,
    loopBeats: 0.01,
    events: [
      { beat: 0, duration: 0.005, velocity: 0.9, lane: 'kick' },
      { beat: 0.005, duration: 0.005, velocity: 0.8, lane: 'snare' },
    ],
  };
  // 32 beats / 0.01 = 3200 cycles x 2 events = 6400 uncapped notes.
  const notes = renderImportedDrumPattern(dense, 32);
  assert.ok(notes.length > 0);
  assert.ok(notes.length <= 4096);
  // Pathologically tiny loop must return promptly with bounded output.
  const tinyNotes = renderImportedDrumPattern({ ...dense, loopBeats: 1e-9 }, 32);
  assert.ok(tinyNotes.length > 0 && tinyNotes.length <= 4096);
});

test('renderImportedDrumPattern returns [] cleanly for a rim-only pattern when perc is false', () => {
  const rimOnly: ImportedPattern = {
    ...DRUM_PATTERN,
    loopBeats: 1e-9,
    events: [
      { beat: 0, duration: 0.005, velocity: 0.9, lane: 'rim' },
      { beat: 0, duration: 0.005, velocity: 0.8, lane: 'rim' },
    ],
  };
  assert.deepEqual(renderImportedDrumPattern(rimOnly, 1e6, { perc: false }), []);
  assert.deepEqual(renderImportedDrumPattern({ ...rimOnly, loopBeats: 4 }, 16, { perc: false }), []);
  // With perc enabled the same pattern still renders (bounded).
  const withPerc = renderImportedDrumPattern({ ...rimOnly, loopBeats: 4 }, 16);
  assert.ok(withPerc.length > 0 && withPerc.length <= 4096);
});

test('renderImportedDrumPattern returns [] for invalid input and renders MIDI-extracted patterns', () => {
  assert.deepEqual(renderImportedDrumPattern({ ...DRUM_PATTERN, part: 'chords' }, 4), []);
  assert.deepEqual(renderImportedDrumPattern(DRUM_PATTERN, 0), []);
  assert.deepEqual(renderImportedDrumPattern({ ...DRUM_PATTERN, loopBeats: 0 }, 4), []);

  const drumNotes = generateDrums(8, 'boomBap', { seed: 3, fills: false });
  const parsed = parseMidiFile(
    writeMidiFile({ bpm: 100, ppq: 480, tracks: [{ name: 'Drums', channel: 9, program: 0, notes: drumNotes }] }),
  );
  const { pattern } = extractDrumPatternFromMidi(parsed, {
    id: 'imp',
    name: 'imp',
    genre: 'x',
    loopBeats: 8,
    source: TEST_SOURCE,
  });
  const rendered = renderImportedDrumPattern(pattern, 16);
  assert.ok(rendered.length > 0);
  assert.ok(rendered.every((n) => n.time >= 0 && n.time < 16));
});
