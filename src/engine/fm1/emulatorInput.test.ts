import test from 'node:test';
import assert from 'node:assert/strict';
import { HeldKeyNotes, encodeMidiPitchBend, resolveEmulatorNoteTarget } from './emulatorInput';

test('routes notes only on the Emulators screen', () => {
  assert.equal(resolveEmulatorNoteTarget('sampler', 'fm1', true), null);
  assert.equal(resolveEmulatorNoteTarget('fm1', 'fm1', true), 'fm1');
  assert.equal(resolveEmulatorNoteTarget('fm1', 'dx7', false), 'dx7');
});

test('falls back to the normal synth when FM-1 is not running', () => {
  assert.equal(resolveEmulatorNoteTarget('fm1', 'fm1', false), null);
});

test('pitch bend centres at 8192', () => {
  assert.deepEqual(encodeMidiPitchBend(1, 0), [0xe0, 0, 64]);
});

test('pitch bend clamps to range and honours the channel', () => {
  assert.deepEqual(encodeMidiPitchBend(3, 10), [0xe2, 0x7f, 0x7f]);
  assert.deepEqual(encodeMidiPitchBend(1, -2), [0xe0, 1, 0]);
});

test('held key releases the note it pressed and ignores repeats', () => {
  const h = new HeldKeyNotes();
  assert.equal(h.press('a', 60), true);
  assert.equal(h.press('a', 72), false);
  assert.equal(h.release('a'), 60);
  assert.equal(h.release('a'), null);
});

test('releaseAll drains every held note', () => {
  const h = new HeldKeyNotes();
  h.press('a', 60);
  h.press('s', 62);
  assert.deepEqual(h.releaseAll().sort(), [60, 62]);
  assert.equal(h.size, 0);
});
