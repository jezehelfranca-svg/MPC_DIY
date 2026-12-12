import test from 'node:test';
import assert from 'node:assert/strict';
import { DRUM_CATEGORIES, DRUM_MIDI, DRUM_STYLES, generateDrums, isMagentaDrumStyle } from './drums';
import { MAGENTA_GROOVES } from './magentaGrooves';
import * as harmony from './index';
import type { NoteEvent } from './types';

const KNOWN_MIDI = new Set<number>(Object.values(DRUM_MIDI));
const STUDIO_STYLES = DRUM_STYLES.filter((s) => !isMagentaDrumStyle(s.id));
const STUDIO_1BAR_16TH = STUDIO_STYLES.filter((s) => (s.bars ?? 1) === 1 && (s.stepsPerBeat ?? 4) === 4);
const STUDIO_2BAR_16TH = STUDIO_STYLES.filter((s) => s.bars === 2 && (s.stepsPerBeat ?? 4) === 4);
const STUDIO_TRIPLET = STUDIO_STYLES.filter((s) => s.stepsPerBeat === 3);
const MAGENTA_STYLES = DRUM_STYLES.filter((s) => isMagentaDrumStyle(s.id));

function assertValid(notes: NoteEvent[], loopBeats: number, label: string) {
  assert.ok(notes.length > 0, `${label}: empty`);
  const seen = new Set<string>();
  let previous = 0;
  for (const n of notes) {
    assert.ok(KNOWN_MIDI.has(n.midi), `${label}: midi ${n.midi}`);
    assert.ok(n.time >= 0 && n.time < loopBeats, `${label}: time ${n.time}`);
    assert.ok(n.time >= previous - 1e-9, `${label}: unsorted at ${n.time}`);
    assert.ok(n.velocity > 0 && n.velocity <= 1, `${label}: velocity ${n.velocity}`);
    assert.ok(n.duration > 0 && n.time + n.duration <= loopBeats + 1e-9, `${label}: duration ${n.duration}`);
    const key = `${n.midi}@${Math.round(n.time * 10000)}`;
    assert.ok(!seen.has(key), `${label}: duplicate ${key}`);
    seen.add(key);
    previous = n.time;
  }
}

test('DRUM_STYLES lists 58 unique categorized styles (42 studio + 16 Magenta live) and is re-exported', () => {
  assert.equal(STUDIO_STYLES.length, 42);
  assert.equal(STUDIO_1BAR_16TH.length, 38);
  assert.equal(STUDIO_2BAR_16TH.length, 3);
  assert.equal(STUDIO_TRIPLET.length, 1);
  assert.equal(MAGENTA_STYLES.length, 16);
  assert.equal(DRUM_STYLES.length, 58);
  assert.equal(new Set(DRUM_STYLES.map((s) => s.id)).size, 58);
  assert.ok(DRUM_CATEGORIES.includes('Magenta Live Grooves (CC BY)'));
  assert.ok(DRUM_STYLES.every((s) => s.name && s.description && s.category));
  assert.equal(harmony.generateDrums, generateDrums);
  assert.equal(harmony.DRUM_STYLES, DRUM_STYLES);
  assert.equal(harmony.DRUM_MIDI, DRUM_MIDI);
});

test('every studio style produces valid notes using all six drum voices across its full cycle', () => {
  for (const s of STUDIO_STYLES) {
    const minCycleBeats = (s.bars ?? 1) * 4;
    for (const loopBeats of [minCycleBeats, 8, 16]) {
      const notes = generateDrums(loopBeats, s.id, { swing: 0.5 });
      assertValid(notes, loopBeats, `${s.id}/${loopBeats}`);
      assert.deepEqual(new Set(notes.map((n) => n.midi)), KNOWN_MIDI, `${s.id}/${loopBeats}`);
    }
  }
});

test('every drum style resolves closed/open hi-hat collisions (open wins) and applies hi-hat choke semantics', () => {
  for (const { id } of DRUM_STYLES) {
    const notes = generateDrums(8, id, { fills: false });
    const openHats = notes.filter((n) => n.midi === DRUM_MIDI.openHat);
    const closedHats = notes.filter((n) => n.midi === DRUM_MIDI.closedHat);
    for (const oh of openHats) {
      assert.ok(
        !closedHats.some((ch) => Math.abs(ch.time - oh.time) < 0.03),
        `${id}: closed/open hat collision at ${oh.time}`,
      );
      const nextChoke = notes.find(
        (n) => (n.midi === DRUM_MIDI.closedHat || n.midi === DRUM_MIDI.openHat) && n.time > oh.time + 0.005,
      );
      if (nextChoke) {
        assert.ok(
          oh.time + oh.duration <= nextChoke.time + 1e-6,
          `${id}: open hat at ${oh.time} not choked before ${nextChoke.time}`,
        );
      }
    }
  }
});

test('every Magenta live groove produces valid expressive notes with CC BY 4.0 provenance', () => {
  assert.equal(MAGENTA_GROOVES.length, 16);
  for (const groove of MAGENTA_GROOVES) {
    assert.equal(groove.source.license, 'CC BY 4.0');
    assert.ok(groove.source.attribution.includes('Google LLC'), groove.id);
    assert.ok(groove.source.url.startsWith('https://'), groove.id);
    assert.ok(groove.source.item.length > 0, groove.id);

    for (const loopBeats of [4, 8, 16]) {
      const notes = generateDrums(loopBeats, groove.id, { swing: 0.4 });
      assertValid(notes, loopBeats, `${groove.id}/${loopBeats}`);
      const noSwing = generateDrums(loopBeats, groove.id, { swing: 0 });
      assert.deepEqual(notes, noSwing, `${groove.id}: must not double-apply mechanical swing`);
    }

    const eightBeat = generateDrums(8, groove.id);
    const hasMicrotiming = eightBeat.some((n) => Math.abs(n.time - Math.round(n.time * 4) / 4) > 0.004);
    assert.ok(hasMicrotiming, `${groove.id}: expected authentic human microtiming`);
  }
});

test('fractional, partial-bar and long loop lengths stay in range for all 58 styles', () => {
  for (const { id } of DRUM_STYLES) {
    for (const loopBeats of [1, 3.5, 6, 7.9, 8.1, 10.26, 13, 32]) {
      for (const swing of [0, 0.5]) {
        assertValid(generateDrums(loopBeats, id, { swing }), loopBeats, `${id}/${loopBeats}/${swing}`);
      }
    }
  }
});

test('invalid loop lengths produce no notes', () => {
  for (const loopBeats of [0, -4, NaN, Infinity]) {
    assert.deepEqual(generateDrums(loopBeats, 'boomBap'), []);
    assert.deepEqual(generateDrums(loopBeats, 'mgFunkPocket'), []);
    assert.deepEqual(generateDrums(loopBeats, 'jazzShuffleTriplet'), []);
  }
});

test('1-bar studio grooves repeat bar by bar and 2-bar studio grooves preserve 2-bar phase', () => {
  const slice = (notes: NoteEvent[], start: number, len: number) =>
    notes
      .filter((n) => n.time >= start - 1e-6 && n.time < start + len - 1e-6)
      .map((n) => [n.midi, Math.round((n.time - start) * 10000), n.velocity]);

  for (const { id } of [...STUDIO_1BAR_16TH, ...STUDIO_TRIPLET]) {
    const notes = generateDrums(16, id);
    const oneBar = slice(generateDrums(4, id), 0, 4);
    for (const index of [0, 1, 2]) assert.deepEqual(slice(notes, index * 4, 4), oneBar, `${id} bar ${index}`);
  }

  for (const { id } of STUDIO_2BAR_16TH) {
    const notes = generateDrums(16, id, { fills: false });
    const twoBar = slice(generateDrums(8, id, { fills: false }), 0, 8);
    assert.deepEqual(slice(notes, 0, 8), twoBar, `${id} cycle 0`);
    assert.deepEqual(slice(notes, 8, 8), twoBar, `${id} cycle 1`);
    // Confirm bar 1 and bar 2 genuinely differ
    assert.notDeepEqual(slice(notes, 0, 4), slice(notes, 4, 4), `${id} should vary between bar 1 and bar 2`);
  }
});

test('triplet subdivision studio groove places notes on true 1/3-beat grid and ignores 16th swing', () => {
  const straight = generateDrums(4, 'jazzShuffleTriplet', { swing: 0 });
  const swung = generateDrums(4, 'jazzShuffleTriplet', { swing: 0.5 });
  assert.deepEqual(swung, straight);
  const hasThirdBeat = straight.some((n) => Math.abs(n.time - 2 / 3) < 1e-6 || Math.abs(n.time - 5 / 3) < 1e-6);
  assert.ok(hasThirdBeat, 'expected authentic 1/3-beat triplet hits');
});

test('Magenta live grooves preserve their full 2-bar (8-beat) cycle faithfully by default and allow optional fills', () => {
  for (const { id } of MAGENTA_STYLES) {
    const first8 = generateDrums(8, id);
    const full16 = generateDrums(16, id);
    const secondHalf = full16
      .filter((n) => n.time >= 8)
      .map((n) => ({
        midi: n.midi,
        time: Math.round((n.time - 8) * 1000) / 1000,
        velocity: n.velocity,
      }));
    const firstHalfNorm = first8.map((n) => ({
      midi: n.midi,
      time: Math.round(n.time * 1000) / 1000,
      velocity: n.velocity,
    }));
    assert.deepEqual(secondHalf, firstHalfNorm, `${id}: 2-bar cycle should tile cleanly`);

    const withFill = generateDrums(8, id, { fills: true, seed: 3 });
    assertValid(withFill, 8, `${id}/fills`);
    assert.notDeepEqual(withFill, first8, `${id}: fills: true should modify final beat`);
    assert.deepEqual(
      withFill.filter((n) => n.time < 6.5),
      first8.filter((n) => n.time < 6.5),
      `${id}: fills: true should leave early bars intact`,
    );
  }
});

test('turnaround changes only the last beat of studio loops of 8 beats or more (and can be disabled)', () => {
  for (const { id } of STUDIO_STYLES) {
    const noFill = generateDrums(8, id, { fills: false });
    const filled = generateDrums(8, id, { seed: 3, fills: true });
    assert.notDeepEqual(filled, noFill, id);
    assert.deepEqual(
      filled.filter((n) => n.time < 6.5),
      noFill.filter((n) => n.time < 6.5),
      id,
    );
  }
});

test('perc: false omits rim hits and leaves everything else unchanged', () => {
  for (const { id } of DRUM_STYLES) {
    for (const seed of [1, 2, 3]) {
      const withPerc = generateDrums(8, id, { seed });
      const without = generateDrums(8, id, { seed, perc: false });
      assert.deepEqual(without, withPerc.filter((n) => n.midi !== DRUM_MIDI.rim), id);
    }
  }
});

test('swing delays odd 16ths only for 16th-subdivision studio styles', () => {
  const key = (n: NoteEvent) => `${n.midi}@${Math.round(n.time * 10000)}`;
  for (const { id } of [...STUDIO_1BAR_16TH, ...STUDIO_2BAR_16TH]) {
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

test('same seed is deterministic and different seeds vary the turnaround when fills are enabled', () => {
  for (const { id } of DRUM_STYLES) {
    assert.deepEqual(
      generateDrums(8, id, { seed: 42, fills: true }),
      generateDrums(8, id, { seed: 42, fills: true }),
      id,
    );
    const variants = new Set(
      Array.from({ length: 10 }, (_, seed) => JSON.stringify(generateDrums(8, id, { seed, fills: true }))),
    );
    assert.ok(variants.size > 1, id);
  }
});
