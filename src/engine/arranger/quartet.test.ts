import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDraft } from './apply';
import { FIXTURE_CHORDS, FIXTURE_MELODY, makeRunContext } from './fixture';
import { buildQuartetFromMelody, guessBarChords, octaveShiftToFit, type BarChord } from './quartet';
import { QUARTET_ROLES, ROLE_SPECS, barsToSelection, type ArrangerRole, type DraftNote } from './types';
import { validateDraft } from './validate';

const BAR = 1920;
const SEL = barsToSelection(9, 16);
const C: BarChord = { root: 0, quality: 'major' };
const G: BarChord = { root: 7, quality: 'major' };

const ctx = (opts: Parameters<typeof makeRunContext>[2] = {}, sel = SEL) => makeRunContext(null, sel, { bpm: 120, ...opts });
const transpose = (notes: DraftNote[], by: number) => notes.map((n) => ({ ...n, midi: n.midi + by }));
const n = (midi: number, startTick: number, durationTicks = BAR): DraftNote => ({ midi, startTick, durationTicks, velocity: 0.8 });

function assertUsable(result: ReturnType<typeof buildQuartetFromMelody>) {
  assert.deepEqual(validateDraft(result.draft, null), { ok: true });
  const applied = applyDraft(null, result.draft);
  assert.equal(applied.trackIds.length, result.draft.parts.length);
  assert.equal(applied.clipIds.length, result.draft.parts.length);
}
const part = (r: ReturnType<typeof buildQuartetFromMelody>, role: ArrangerRole) => r.draft.parts.find((p) => p.role === role)!;

test('guessBarChords follows the fixture melody', () => {
  const chords = guessBarChords(FIXTURE_MELODY, 8);
  assert.equal(chords.length, 8);
  assert.deepEqual(chords[0], C);
  assert.deepEqual(chords[3], G);
  assert.deepEqual(chords[4], C);
  assert.deepEqual(chords[7], C);
  const expected = FIXTURE_CHORDS.map(([root, third]): BarChord => ({ root: root % 12, quality: third - root === 4 ? 'major' : 'minor' }));
  const matches = chords.filter((c, i) => c.root === expected[i].root && c.quality === expected[i].quality).length;
  assert.ok(matches >= 6, `only ${matches}/8 bars match`);
});

test('guessBarChords: empty bars hold the previous chord; a leading empty bar is C', () => {
  const melody = [n(67, BAR, 640), n(71, BAR + 640, 640), n(74, BAR + 1280, 640)];
  const chords = guessBarChords(melody, 4);
  assert.deepEqual(chords, [C, G, G, G]);
  assert.deepEqual(guessBarChords([], 2), [C, C]);
});

test('fixture melody quartet validates, applies, and keeps violin I exact', () => {
  const r = buildQuartetFromMelody(ctx(), FIXTURE_MELODY);
  assert.equal(r.octaveShift, 0);
  assert.equal(r.chords.length, 8);
  assert.deepEqual(r.draft.parts.map((p) => p.role), [...QUARTET_ROLES]);
  assert.deepEqual(part(r, 'violin1').notes, FIXTURE_MELODY);
  assertUsable(r);
});

test('cello holds one whole note per bar and respects the minimum duration', () => {
  const r = buildQuartetFromMelody(ctx(), FIXTURE_MELODY);
  const cello = part(r, 'cello');
  assert.deepEqual(cello.notes.map((x) => [x.startTick, x.durationTicks]), Array.from({ length: 8 }, (_, b) => [b * BAR, BAR]));
  assert.ok(cello.notes.every((x) => x.durationTicks >= 240));
  assert.equal(cello.constraints?.minDurationTicks, 240);
});

test('lower parts play tones of the bar chord inside their range', () => {
  const r = buildQuartetFromMelody(ctx(), FIXTURE_MELODY);
  for (const [role, index] of [['violin2', 1], ['viola', 2], ['cello', 0]] as const) {
    for (const x of part(r, role).notes) {
      const chord = r.chords[Math.floor(x.startTick / BAR)];
      const tone = [0, chord.quality === 'major' ? 4 : 3, 7][index];
      assert.equal(x.midi % 12, (chord.root + tone) % 12, `${role} at ${x.startTick}`);
      assert.ok(x.midi >= ROLE_SPECS[role].minMidi && x.midi <= ROLE_SPECS[role].maxMidi);
    }
  }
});

test('a melody below the violin range is moved up by whole octaves', () => {
  for (const [drop, shift] of [[12, 12], [24, 24]]) {
    const low = transpose(FIXTURE_MELODY, -drop);
    const before = structuredClone(low);
    const r = buildQuartetFromMelody(ctx(), low);
    assert.equal(r.octaveShift, shift);
    assert.deepEqual(part(r, 'violin1').notes, FIXTURE_MELODY);
    assert.deepEqual(low, before, 'input melody not mutated');
    assertUsable(r);
  }
});

test('a melody above the violin range is moved down', () => {
  for (const [rise, shift] of [[36, -12], [48, -24]]) {
    const r = buildQuartetFromMelody(ctx(), transpose(FIXTURE_MELODY, rise));
    assert.equal(r.octaveShift, shift);
    assert.deepEqual(part(r, 'violin1').notes, transpose(FIXTURE_MELODY, rise + shift));
    assertUsable(r);
  }
});

test('octaveShiftToFit boundaries', () => {
  assert.equal(octaveShiftToFit([n(55, 0), n(103, 0)], 55, 103), 0);
  assert.equal(octaveShiftToFit([n(54, 0)], 55, 103), 12);
  assert.equal(octaveShiftToFit([n(30, 0), n(110, 0)], 55, 103), null);
});

test('impossible or empty melodies throw', () => {
  assert.throws(() => buildQuartetFromMelody(ctx(), [n(30, 0), n(110, BAR)]), /violin range/);
  assert.throws(() => buildQuartetFromMelody(ctx(), []), /no notes/);
});

test('partial-bar selections throw', () => {
  assert.throws(() => buildQuartetFromMelody(ctx({}, { startTick: 0, endTickExclusive: BAR + 480 }), FIXTURE_MELODY), /whole bars/);
});

test('locked and unrequested roles are omitted', () => {
  const locked = buildQuartetFromMelody(ctx({ lockedRoles: ['violin1', 'viola'] }), FIXTURE_MELODY);
  assert.deepEqual(locked.draft.parts.map((p) => p.role), ['violin2', 'cello']);
  assertUsable(locked);
  const requested = buildQuartetFromMelody(ctx({ requestedRoles: ['cello'] }), FIXTURE_MELODY);
  assert.deepEqual(requested.draft.parts.map((p) => p.role), ['cello']);
  assertUsable(requested);
});

test('works for 1-bar and 4-bar selections', () => {
  for (const bars of [1, 4]) {
    const melody = FIXTURE_MELODY.filter((x) => x.startTick < bars * BAR);
    const r = buildQuartetFromMelody(ctx({}, barsToSelection(9, 8 + bars)), melody);
    assert.equal(r.chords.length, bars);
    assert.equal(part(r, 'cello').notes.length, bars);
    assert.equal(part(r, 'violin2').notes.length, bars * 2);
    assert.equal(part(r, 'viola').notes.length, bars * 2);
    assert.deepEqual(part(r, 'violin1').notes, melody);
    assertUsable(r);
  }
});

test('guessBarChords: a note sung slightly before the bar line still starts that bar', () => {
  const early = (midi: number, beat: number) => ({ midi, startTick: beat * 480 - 40, durationTicks: 430, velocity: 0.8 });
  // Bar 1: C D E F (sung 40 ticks early) → C major, not Bb.
  const chords = guessBarChords([early(60, 0), early(62, 1), early(64, 2), early(65, 3)].map((n, i) => (i === 0 ? { ...n, startTick: 0 } : n)), 1);
  assert.deepEqual(chords[0], { root: 0, quality: 'major' });
  const bar2 = guessBarChords([60, 62, 64, 65].map((m, i) => early(m, 4 + i)), 2);
  assert.deepEqual(bar2[1], { root: 0, quality: 'major' });
});
