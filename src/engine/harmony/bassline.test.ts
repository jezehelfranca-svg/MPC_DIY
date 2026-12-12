import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASS_CATEGORIES,
  BASS_STYLES,
  BASS_TEMPLATES,
  generateBass,
  getBassStyle,
  resolveBassRole,
} from './bassline';
import type { Chord } from './theory';
import * as harmony from './index';

const TEST_CHORDS: Chord[] = [
  // Major 7
  { rootPc: 0, intervals: [0, 4, 7, 11], symbol: 'Cmaj7', roman: 'Imaj7' },
  // Minor 7
  { rootPc: 9, intervals: [0, 3, 7, 10], symbol: 'Am7', roman: 'vi7' },
  // Diminished
  { rootPc: 11, intervals: [0, 3, 6], symbol: 'Bdim', roman: 'vii°' },
  // Augmented
  { rootPc: 0, intervals: [0, 4, 8], symbol: 'Caug', roman: 'I+' },
  // Slash chord: F/A (harmonic root F=5, bassPc A=9)
  { rootPc: 5, bassPc: 9, intervals: [0, 4, 7], symbol: 'F/A', roman: 'IV6' },
];

test('BASS_STYLES exposes 25 unique categorized styles (6 legacy + 19 declarative) and re-exports cleanly', () => {
  assert.equal(BASS_TEMPLATES.length, 19);
  assert.equal(BASS_STYLES.length, 25);
  assert.equal(new Set(BASS_STYLES.map((b) => b.id)).size, 25);
  assert.ok(BASS_CATEGORIES.length >= 6);
  for (const style of BASS_STYLES) {
    assert.ok(BASS_CATEGORIES.includes(style.category), style.id);
    assert.ok(style.name.length > 0 && style.description.length > 0, style.id);
    assert.equal(getBassStyle(style.id).id, style.id);
  }
  assert.equal(harmony.BASS_STYLES, BASS_STYLES);
  assert.equal(harmony.BASS_CATEGORIES, BASS_CATEGORIES);
  assert.equal(harmony.generateBass, generateBass);
});

test('chord-aware role resolver handles major, minor, diminished, augmented, slash chords and loop wrap', () => {
  const [cMaj7, aMin7, bDim, cAug, fOverA] = TEST_CHORDS;

  // Slash chord distinguishes bassRoot (A) from harmonic root (F)
  assert.equal(resolveBassRole('bassRoot', fOverA, cMaj7, 36) % 12, 9);
  assert.equal(resolveBassRole('root', fOverA, cMaj7, 36) % 12, 5);
  // Third of F/A is A (5+4=9), fifth is C (5+7=0)
  assert.equal(resolveBassRole('third', fOverA, cMaj7, 36) % 12, 9);
  assert.equal(resolveBassRole('fifth', fOverA, cMaj7, 36) % 12, 0);

  // Diminished fifth is b5 (6 semitones above B=11 -> F=5)
  assert.equal(resolveBassRole('fifth', bDim, cMaj7, 36) % 12, 5);
  // Augmented fifth is #5 (8 semitones above C=0 -> G#=8)
  assert.equal(resolveBassRole('fifth', cAug, cMaj7, 36) % 12, 8);
  // Minor vs Major third and seventh
  assert.equal(resolveBassRole('third', cMaj7, aMin7, 36) % 12, 4);
  assert.equal(resolveBassRole('seventh', cMaj7, aMin7, 36) % 12, 11);
  assert.equal(resolveBassRole('third', aMin7, bDim, 36) % 12, 0);
  assert.equal(resolveBassRole('seventh', aMin7, bDim, 36) % 12, 7);

  // nextRootBelow approaches the next chord's bassRoot from a semitone below
  const approachToC = resolveBassRole('nextRootBelow', fOverA, cMaj7, 36);
  const cAnchor = resolveBassRole('bassRoot', cMaj7, aMin7, 36);
  assert.equal((approachToC + 1) % 12, cAnchor % 12);
  assert.ok(approachToC >= 28 && approachToC <= 52);
});

test('every bass style generates valid, sorted, non-overlapping notes across chord qualities and partial/fractional bars', () => {
  const beatConfigs = [
    [4, 4, 4, 4, 4],
    [2, 2, 4, 2, 6],
    [1.5, 2.5, 1, 3, 2],
    [1, 1, 1, 1, 1],
  ];

  for (const style of BASS_STYLES) {
    for (const beats of beatConfigs) {
      const loopBeats = beats.reduce((a, b) => a + b, 0);
      for (const swing of [0, 0.35]) {
        const notes = generateBass(TEST_CHORDS, beats, style.id, { seed: 7, swing });
        assert.ok(notes.length > 0, `${style.id} [${beats}] empty`);

        let prevTime = 0;
        const lastEndByPitch = new Map<number, number>();
        for (const n of notes) {
          assert.ok(Number.isInteger(n.midi) && n.midi >= 28 && n.midi <= 52, `${style.id}: bad midi ${n.midi}`);
          assert.ok(Number.isFinite(n.time) && n.time >= 0 && n.time < loopBeats, `${style.id}: bad time ${n.time}`);
          assert.ok(n.time >= prevTime - 1e-9, `${style.id}: unsorted`);
          assert.ok(n.duration > 0 && n.time + n.duration <= loopBeats + 1e-6, `${style.id}: overruns loop`);
          assert.ok(n.velocity > 0 && n.velocity <= 1, `${style.id}: bad vel`);

          const prevEnd = lastEndByPitch.get(n.midi);
          if (prevEnd !== undefined) {
            assert.ok(n.time >= prevEnd - 1e-6, `${style.id}: overlap on midi ${n.midi}`);
          }
          lastEndByPitch.set(n.midi, n.time + n.duration);
          prevTime = n.time;
        }
      }
    }
  }
});

test('2-bar declarative bass templates preserve global phase across chord boundaries and wrap nextRootBelow cleanly', () => {
  // cityPopPickup has a bar-2 step at 30 (beat 7.5) with role 'nextRootBelow'
  const pair = [TEST_CHORDS[0], TEST_CHORDS[1]]; // Cmaj7 -> Am7 (loop wraps back to Cmaj7)
  const notes = generateBass(pair, [4, 4], 'cityPopPickup', { seed: 1 });
  const bar2Approach = notes.find((n) => Math.abs(n.time - 7.5) < 1e-6);
  assert.ok(bar2Approach, 'expected bar-2 chromatic pickup at beat 7.5');
  // Wrapping from Am7 back to Cmaj7 -> semitone below C is B (pc 11)
  assert.equal(bar2Approach!.midi % 12, 11);

  // Deterministic across repeated runs
  assert.deepEqual(
    generateBass(pair, [4, 4], 'cityPopPickup', { seed: 1 }),
    generateBass(pair, [4, 4], 'cityPopPickup', { seed: 1 }),
  );
});
