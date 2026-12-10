import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPadScaleNotes, buildSynthPadPatch, PITCH_CLASSES, SYNTH_PAD_SCALES } from './synthToPads';
import { createDefaultPadConfigs, isValidRootNote, type PadConfig } from './sequencerLogic';

const fromC3 = { rootPitchClass: 'C', startOctave: 3 } as const;

test('scale table exposes the four scales and twelve pitch classes', () => {
  assert.deepEqual(SYNTH_PAD_SCALES.map((s) => s.id), ['major', 'minor', 'pentatonic', 'chromatic']);
  assert.equal(PITCH_CLASSES.length, 12);
});

test('C3 major fills 8 pads with C D E F G A B C', () => {
  assert.deepEqual(buildPadScaleNotes({ ...fromC3, scale: 'major', count: 8 }), [
    'C3', 'D3', 'E3', 'F3', 'G3', 'A3', 'B3', 'C4',
  ]);
});

test('C3 major fills 16 pads across two octaves', () => {
  assert.deepEqual(buildPadScaleNotes({ ...fromC3, scale: 'major', count: 16 }), [
    'C3', 'D3', 'E3', 'F3', 'G3', 'A3', 'B3', 'C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'D5',
  ]);
});

test('minor, pentatonic and chromatic scales follow their intervals', () => {
  assert.deepEqual(buildPadScaleNotes({ ...fromC3, scale: 'minor', count: 8 }), [
    'C3', 'D3', 'D#3', 'F3', 'G3', 'G#3', 'A#3', 'C4',
  ]);
  assert.deepEqual(buildPadScaleNotes({ ...fromC3, scale: 'pentatonic', count: 8 }), [
    'C3', 'D3', 'E3', 'G3', 'A3', 'C4', 'D4', 'E4',
  ]);
  assert.deepEqual(buildPadScaleNotes({ ...fromC3, scale: 'chromatic', count: 16 }), [
    'C3', 'C#3', 'D3', 'D#3', 'E3', 'F3', 'F#3', 'G3', 'G#3', 'A3', 'A#3', 'B3', 'C4', 'C#4', 'D4', 'D#4',
  ]);
});

test('a non-C root transposes the scale', () => {
  assert.deepEqual(buildPadScaleNotes({ rootPitchClass: 'A', startOctave: 2, scale: 'minor', count: 8 }), [
    'A2', 'B2', 'C3', 'D3', 'E3', 'F3', 'G3', 'A3',
  ]);
});

test('count 1 returns only the root note', () => {
  assert.deepEqual(buildPadScaleNotes({ rootPitchClass: 'F#', startOctave: 4, scale: 'major', count: 1 }), ['F#4']);
});

test('high octaves clamp at C6', () => {
  const notes = buildPadScaleNotes({ rootPitchClass: 'C', startOctave: 5, scale: 'major', count: 16 });
  assert.equal(notes.length, 16);
  assert.deepEqual(notes.slice(0, 8), ['C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'B5', 'C6']);
  assert.deepEqual(notes.slice(8), Array(8).fill('C6'));
});

test('every generated note stays inside the pad root-note range', () => {
  for (const { id } of SYNTH_PAD_SCALES) {
    for (const rootPitchClass of PITCH_CLASSES) {
      for (const startOctave of [-1, 0, 1, 3, 5, 6, 8]) {
        const notes = buildPadScaleNotes({ rootPitchClass, startOctave, scale: id, count: 16 });
        assert.ok(notes.every(isValidRootNote), `${id} ${rootPitchClass}${startOctave}: ${notes.join(',')}`);
      }
    }
  }
});

function dirtyPad(): PadConfig {
  return {
    ...createDefaultPadConfigs().B[5],
    tune: 7,
    fineTune: -20,
    pan: 0.6,
    startNorm: 0.2,
    endNorm: 0.7,
    reverse: true,
    triggerMode: 'noteon',
    chokeGroup: 2,
    muted: true,
    solo: true,
    sourcePadId: 'A01',
    chopSampleId: 'chop-1',
  };
}

test('buildSynthPadPatch keeps the slot and marks the pad as a custom sample', () => {
  const target = dirtyPad();
  const pad = buildSynthPadPatch(target, 'Electric Piano', 'C3');
  assert.equal(pad.id, target.id);
  assert.equal(pad.bank, target.bank);
  assert.equal(pad.index, target.index);
  assert.equal(pad.name, 'Electric Piano C3');
  assert.equal(pad.shortLabel, 'ELEC C3');
  assert.equal(pad.recipeId, 'custom');
  assert.equal(pad.hasCustomSample, true);
  assert.equal(pad.rootNote, 'C3');
});

test('buildSynthPadPatch resets playback settings and drops slice links', () => {
  const target = dirtyPad();
  const pad = buildSynthPadPatch(target, 'Lead', 'A#4');
  assert.equal(pad.chokeGroup, 0);
  assert.equal(pad.triggerMode, 'oneshot');
  assert.equal('chopSampleId' in pad, false);
  assert.equal('sourcePadId' in pad, false);
  assert.deepEqual(
    [pad.tune, pad.fineTune, pad.gain, pad.pan, pad.filterCutoff, pad.filterQ],
    [0, 0, 0.92, 0, 18000, 1.0]
  );
  assert.deepEqual([pad.startNorm, pad.endNorm, pad.attack, pad.decay, pad.release], [0, 1, 0.002, 2.2, 0.03]);
  assert.deepEqual([pad.reverse, pad.muted, pad.solo], [false, false, false]);
  // the input pad is left untouched
  assert.equal(target.chopSampleId, 'chop-1');
  assert.equal(target.chokeGroup, 2);
});

test('buildSynthPadPatch bounds name and short label lengths', () => {
  const pad = buildSynthPadPatch(dirtyPad(), 'Extremely Long Cinematic Analog Brass Stack', 'C#3');
  assert.equal(pad.name.length, 28);
  assert.equal(pad.shortLabel, 'EXTR C#3');
  assert.ok(pad.shortLabel.length <= 10);
  assert.equal(buildSynthPadPatch(dirtyPad(), '***', 'C3').shortLabel, 'SYN C3');
});
