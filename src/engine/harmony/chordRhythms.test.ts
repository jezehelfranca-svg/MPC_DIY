import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHORD_RHYTHMS,
  CHORD_RHYTHM_CATEGORIES,
  generateChordEvents,
  generateChordEventsFromPattern,
  getChordRhythm,
} from './chordRhythms';
import type { ImportedPattern } from './patternManifest';
import { WAIVOPS_CHORD_RHYTHMS } from './waivopsRhythms';
import { writeMidiFile } from './midiFile';
import * as harmony from './index';

const SAMPLE_VOICED = [
  [60, 64, 67, 71],
  [57, 60, 64, 67],
  [62, 65, 69, 72],
  [55, 59, 62, 67],
];

test('CHORD_RHYTHMS exposes 21 unique categorized presets (1 default + 8 studio + 12 WaivOps NRG-CP)', () => {
  assert.equal(CHORD_RHYTHMS.length, 21);
  assert.equal(WAIVOPS_CHORD_RHYTHMS.length, 12);
  assert.equal(new Set(CHORD_RHYTHMS.map((r) => r.id)).size, 21);
  assert.ok(CHORD_RHYTHM_CATEGORIES.includes('WaivOps NRG-CP (CC BY)'));
  assert.equal(harmony.CHORD_RHYTHMS, CHORD_RHYTHMS);
  assert.equal(harmony.generateChordEvents, generateChordEvents);

  for (const w of WAIVOPS_CHORD_RHYTHMS) {
    assert.equal(w.source.license, 'CC BY 4.0');
    assert.ok(w.source.attribution.includes('WaivOps'), w.id);
    assert.ok(w.source.url.includes('zenodo.15304989'), w.id);
    assert.ok(w.hits.length >= 6, `${w.id}: expected rhythmic hits`);
  }
});

test('sustain default matches exact legacy sustained block chord output', () => {
  const beats = [4, 4, 2, 2];
  const notes = generateChordEvents(SAMPLE_VOICED, beats, 'sustain');
  assert.equal(notes.length, SAMPLE_VOICED.reduce((acc, v) => acc + v.length, 0));
  const firstChord = notes.filter((n) => n.time === 0);
  assert.deepEqual(firstChord.map((n) => n.midi), [60, 64, 67, 71]);
  assert.ok(firstChord.every((n) => n.duration === 4 && n.velocity === 0.6));
});

test('every chord rhythm generates valid, sorted, non-overlapping notes across varied chord lengths', () => {
  const beatConfigs = [
    [4, 4, 4, 4],
    [2, 2, 4, 8],
    [1, 1, 2, 4],
    [1.5, 2.5, 3, 1],
  ];

  for (const rhythm of CHORD_RHYTHMS) {
    for (const beats of beatConfigs) {
      const loopBeats = beats.reduce((a, b) => a + b, 0);
      for (const swing of [0, 0.35]) {
        const notes = generateChordEvents(SAMPLE_VOICED, beats, rhythm.id, { swing });
        assert.ok(notes.length > 0, `${rhythm.id} [${beats}] empty`);

        const lastEndByPitch = new Map<number, number>();
        let prevTime = 0;
        for (const n of notes) {
          assert.ok(Number.isInteger(n.midi) && n.midi >= 0 && n.midi <= 127, `${rhythm.id}: bad midi`);
          assert.ok(Number.isFinite(n.time) && n.time >= 0 && n.time < loopBeats, `${rhythm.id}: bad time ${n.time}`);
          assert.ok(n.time >= prevTime - 1e-9, `${rhythm.id}: unsorted`);
          assert.ok(n.duration > 0 && n.time + n.duration <= loopBeats + 1e-6, `${rhythm.id}: overruns loop`);
          assert.ok(n.velocity > 0 && n.velocity <= 1, `${rhythm.id}: bad velocity ${n.velocity}`);

          const prevEnd = lastEndByPitch.get(n.midi);
          if (prevEnd !== undefined) {
            assert.ok(n.time >= prevEnd - 1e-6, `${rhythm.id}: overlap on midi ${n.midi} (${prevEnd} > ${n.time})`);
          }
          lastEndByPitch.set(n.midi, n.time + n.duration);
          prevTime = n.time;
        }
      }
    }
  }
});

test('2-bar WaivOps rhythms preserve global phase across chord boundaries', () => {
  // waivElectroShuffle has a distinct 6.00 / 6.25 / 6.50 bar-2 stutter
  const notes = generateChordEvents(SAMPLE_VOICED.slice(0, 2), [4, 4], 'waivElectroShuffle');
  const bar2Times = [...new Set(notes.filter((n) => n.time >= 4).map((n) => n.time))];
  assert.ok(bar2Times.includes(6) && bar2Times.includes(6.25) && bar2Times.includes(6.5), 'expected bar-2 phase hits');
});

test('getChordRhythm falls back cleanly and rhythms export valid MIDI bytes', () => {
  assert.equal(getChordRhythm('sustain').id, 'sustain');
  const notes = generateChordEvents(SAMPLE_VOICED, [4, 4, 4, 4], 'waivTresilloStabs');
  const bytes = writeMidiFile({
    bpm: 120,
    tracks: [{ name: 'Chords', channel: 0, program: 4, notes }],
  });
  assert.ok(bytes.length > 64);
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'MThd');
});

const CHORD_MASK: ImportedPattern = {
  id: 'imported-chords-test',
  name: 'Imported Chords Test',
  part: 'chords',
  genre: 'test',
  meter: [4, 4],
  loopBeats: 4,
  events: [
    { beat: 0, duration: 0.5, velocity: 0.8, chord: true },
    { beat: 1.75, duration: 0.5, velocity: 0.6, chord: true },
    { beat: 2.5, duration: 5, velocity: 0.7, chord: true },
  ],
  source: {
    dataset: 'Unit Test',
    url: 'https://example.com',
    version: '1',
    item: 'x.mid',
    license: 'CC BY 4.0',
    attribution: 'test',
    changes: 'none',
  },
};

test('generateChordEventsFromPattern stays bounded for a tiny dense loop over long beats', () => {
  const dense: ImportedPattern = {
    ...CHORD_MASK,
    loopBeats: 0.01,
    events: [
      { beat: 0, duration: 0.05, velocity: 0.8, chord: true },
      { beat: 0.005, duration: 0.05, velocity: 0.7, chord: true },
    ],
  };
  const notes = generateChordEventsFromPattern([[60, 64, 67]], [1000], dense);
  assert.ok(notes.length > 0);
  assert.ok(notes.length <= 4096);
  // Pathologically tiny loop must also return promptly with bounded output.
  const tiny = generateChordEventsFromPattern([[60, 64, 67]], [1000], { ...dense, loopBeats: 1e-9, events: [{ beat: 0, duration: 0.05, velocity: 0.8, chord: true }] });
  assert.ok(tiny.length <= 4096);
});

test('generateChordEventsFromPattern applies the imported mask, tiles the loop and clamps durations', () => {
  const voiced = SAMPLE_VOICED.slice(0, 2);
  const notes = generateChordEventsFromPattern(voiced, [4, 4], CHORD_MASK);
  const times = [...new Set(notes.map((n) => n.time))];
  assert.deepEqual(times, [0, 1.75, 2.5, 4, 5.75, 6.5]);
  assert.equal(notes.length, 6 * 4);
  for (const n of notes) {
    const slotEnd = n.time < 4 ? 4 : 8;
    assert.ok(n.time + n.duration <= slotEnd + 1e-9);
  }
  const long = notes.find((n) => n.time === 2.5)!;
  assert.ok(long.duration <= 1.5 + 1e-9);
});

test('generateChordEventsFromPattern matches generateChordEvents for an equivalent built-in rhythm', () => {
  const builtin = getChordRhythm('charlestonComp');
  const asPattern: ImportedPattern = {
    ...CHORD_MASK,
    loopBeats: builtin.loopBeats,
    events: builtin.hits.map(([beat, duration, velocity]) => ({ beat, duration, velocity, chord: true as const })),
  };
  assert.deepEqual(
    generateChordEventsFromPattern(SAMPLE_VOICED, [4, 4, 4, 4], asPattern, { swing: 0.2 }),
    generateChordEvents(SAMPLE_VOICED, [4, 4, 4, 4], 'charlestonComp', { swing: 0.2 }),
  );
});

test('generateChordEventsFromPattern swings odd-16th hits only', () => {
  const pattern: ImportedPattern = {
    ...CHORD_MASK,
    events: [
      { beat: 0, duration: 0.2, velocity: 0.8, chord: true },
      { beat: 0.25, duration: 0.2, velocity: 0.8, chord: true },
    ],
  };
  const straight = generateChordEventsFromPattern([[60]], [4], pattern, { swing: 0 });
  const swung = generateChordEventsFromPattern([[60]], [4], pattern, { swing: 0.4 });
  assert.deepEqual(straight.map((n) => n.time), [0, 0.25]);
  assert.equal(swung[0].time, 0);
  assert.ok(Math.abs(swung[1].time - 0.35) < 1e-9);
});

test('generateChordEventsFromPattern falls back to sustained chords for empty, invalid or non-chord patterns', () => {
  const voiced = SAMPLE_VOICED.slice(0, 2);
  const sustain = generateChordEvents(voiced, [4, 4], 'sustain');
  assert.ok(sustain.length > 0);
  assert.deepEqual(generateChordEventsFromPattern(voiced, [4, 4], { ...CHORD_MASK, events: [] }), sustain);
  assert.deepEqual(generateChordEventsFromPattern(voiced, [4, 4], { ...CHORD_MASK, loopBeats: 0 }), sustain);
  assert.deepEqual(generateChordEventsFromPattern(voiced, [4, 4], { ...CHORD_MASK, part: 'drums' }), sustain);
  assert.deepEqual(generateChordEventsFromPattern([], [], CHORD_MASK), []);
});

test('generateChordEventsFromPattern never leaves a chord slot silent', () => {
  const sparse: ImportedPattern = {
    ...CHORD_MASK,
    loopBeats: 8,
    events: [{ beat: 6, duration: 1, velocity: 0.7, chord: true }],
  };
  const notes = generateChordEventsFromPattern([[60, 64], [62, 65]], [2, 2], sparse);
  assert.deepEqual([...new Set(notes.map((n) => n.time))], [0, 2]);
});

test('imported-pattern helpers are exported from the harmony barrel', () => {
  assert.equal(harmony.generateChordEventsFromPattern, generateChordEventsFromPattern);
  assert.equal(typeof harmony.renderImportedDrumPattern, 'function');
});
