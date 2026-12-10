import test from 'node:test';
import assert from 'node:assert/strict';
import { DRUM_MIDI, DRUM_STYLES, generateDrums } from './drums';
import * as harmony from './index';
import type { NoteEvent } from './types';

const KNOWN_MIDI = new Set<number>(Object.values(DRUM_MIDI));

function assertValid(notes: NoteEvent[], loopBeats: number, label: string) {
  assert.ok(notes.length > 0, `${label}: empty`);
  const seen = new Set<string>();
  let previous = 0;
  for (const n of notes) {
    assert.ok(KNOWN_MIDI.has(n.midi), `${label}: midi ${n.midi}`);
    assert.ok(n.time >= 0 && n.time < loopBeats, `${label}: time ${n.time}`);
    assert.ok(n.time >= previous, `${label}: unsorted at ${n.time}`);
    assert.ok(n.velocity > 0 && n.velocity <= 1, `${label}: velocity ${n.velocity}`);
    assert.ok(n.duration > 0 && n.time + n.duration <= loopBeats + 1e-9, `${label}: duration ${n.duration}`);
    const key = `${n.midi}@${n.time}`;
    assert.ok(!seen.has(key), `${label}: duplicate ${key}`);
    seen.add(key);
    previous = n.time;
  }
}

test('DRUM_STYLES lists 36 unique categorized styles and is re-exported from the index', () => {
  assert.equal(DRUM_STYLES.length, 36);
  assert.equal(new Set(DRUM_STYLES.map((s) => s.id)).size, 36);
  assert.ok(DRUM_STYLES.every((s) => s.name && s.description && s.category));
  assert.equal(harmony.generateDrums, generateDrums);
  assert.equal(harmony.DRUM_STYLES, DRUM_STYLES);
  assert.equal(harmony.DRUM_MIDI, DRUM_MIDI);
});

test('every style produces valid notes using all six drum voices', () => {
  for (const { id } of DRUM_STYLES) {
    for (const loopBeats of [4, 8, 16]) {
      const notes = generateDrums(loopBeats, id, { swing: 0.5 });
      assertValid(notes, loopBeats, `${id}/${loopBeats}`);
      assert.deepEqual(new Set(notes.map((n) => n.midi)), KNOWN_MIDI, `${id}/${loopBeats}`);
    }
  }
});

test('fractional, partial-bar and long loop lengths stay in range', () => {
  for (const { id } of DRUM_STYLES) {
    for (const loopBeats of [0.1, 0.3, 1, 3.5, 6, 7.9, 8.1, 10.26, 13, 32]) {
      for (const swing of [0, 0.5]) {
        assertValid(generateDrums(loopBeats, id, { swing }), loopBeats, `${id}/${loopBeats}/${swing}`);
      }
    }
  }
});

test('invalid loop lengths produce no notes', () => {
  for (const loopBeats of [0, -4, NaN, Infinity]) {
    assert.deepEqual(generateDrums(loopBeats, 'boomBap'), []);
  }
});

test('the groove repeats bar by bar, apart from the turnaround', () => {
  const bar = (notes: NoteEvent[], index: number) =>
    notes
      .filter((n) => n.time >= index * 4 && n.time < (index + 1) * 4)
      .map((n) => [n.midi, n.time - index * 4, n.velocity]);
  for (const { id } of DRUM_STYLES) {
    const notes = generateDrums(16, id);
    const oneBar = bar(generateDrums(4, id), 0);
    for (const index of [0, 1, 2]) assert.deepEqual(bar(notes, index), oneBar, `${id} bar ${index}`);
  }
});

test('turnaround changes only the last beat of loops of 8 beats or more', () => {
  for (const { id } of DRUM_STYLES) {
    const plain = generateDrums(4, id);
    const tiled = [...plain, ...plain.map((n) => ({ ...n, time: n.time + 4 }))];
    const filled = generateDrums(8, id, { seed: 3 });
    assert.notDeepEqual(filled, tiled, id);
    assert.deepEqual(filled.filter((n) => n.time < 7), tiled.filter((n) => n.time < 7), id);
  }
});

test('perc: false omits rim hits and leaves everything else unchanged', () => {
  for (const { id } of DRUM_STYLES) {
    for (const seed of [1, 2, 3, 4, 5]) {
      const withPerc = generateDrums(8, id, { seed });
      const without = generateDrums(8, id, { seed, perc: false });
      assert.ok(withPerc.some((n) => n.midi === DRUM_MIDI.rim), id);
      assert.deepEqual(without, withPerc.filter((n) => n.midi !== DRUM_MIDI.rim), id);
    }
  }
});

test('swing delays odd 16ths only', () => {
  const key = (n: NoteEvent) => `${n.midi}@${n.time}`;
  for (const { id } of DRUM_STYLES) {
    const straight = generateDrums(4, id);
    const swung = generateDrums(4, id, { swing: 0.4 });
    const isOdd = (n: NoteEvent) => Math.round(n.time / 0.25) % 2 === 1;
    assert.ok(straight.some(isOdd), `${id} has no odd 16ths to swing`);
    const expected = straight.map((n) => (isOdd(n) ? { ...n, time: n.time + 0.1 } : n));
    assert.deepEqual(swung.map(key).sort(), expected.map(key).sort(), id);
  }
});

test('swing is clamped to 0..0.5', () => {
  assert.deepEqual(generateDrums(8, 'trap', { swing: 5 }), generateDrums(8, 'trap', { swing: 0.5 }));
  assert.deepEqual(generateDrums(8, 'trap', { swing: -1 }), generateDrums(8, 'trap', { swing: 0 }));
});

test('same seed is deterministic and different seeds vary the turnaround', () => {
  for (const { id } of DRUM_STYLES) {
    assert.deepEqual(generateDrums(8, id, { seed: 42 }), generateDrums(8, id, { seed: 42 }), id);
    const variants = new Set(
      Array.from({ length: 10 }, (_, seed) => JSON.stringify(generateDrums(8, id, { seed }))),
    );
    assert.ok(variants.size > 1, id);
  }
});
