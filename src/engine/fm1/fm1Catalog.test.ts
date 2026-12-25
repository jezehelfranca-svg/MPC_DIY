import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMULATOR_MENU_ITEMS,
  EMULATOR_RESOURCES,
  FM1_CARTRIDGES,
  FM1_ENCODERS,
  FM1_KEYS,
  FM1_MATRIX_ROWS,
  computeCpuPercent,
  decodeRgb565ToRgba,
  encodeMidiAllNotesOff,
  encodeMidiCC,
  encodeMidiNoteOff,
  encodeMidiNoteOn,
  isSupportedFirmwareName,
  mergeCaptureChunks,
  validateFirmwareBytes,
} from './fm1Catalog';

test('FM-1 catalog and hardware map match expected structure', () => {
  assert.ok(FM1_CARTRIDGES.length >= 10);
  const ids = new Set(FM1_CARTRIDGES.map((c) => c.id));
  assert.equal(ids.size, FM1_CARTRIDGES.length);
  assert.ok(ids.has('felucca'), 'Felucca 1.8.6 cartridge must be present');
  assert.ok(ids.has('melodee'), 'Melodee 1.6.1 cartridge must be present');
  assert.ok(ids.has('fmini-1'), 'FMini-1 2.6.0 cartridge must be present');
  assert.ok(ids.has('problem6'), 'PROBLEM 6 polysynth firmware must be present');
  assert.equal(EMULATOR_MENU_ITEMS.length, 4);
  assert.equal(EMULATOR_RESOURCES.length, 10);
  for (const r of EMULATOR_RESOURCES) {
    assert.ok(r.primaryUrl.startsWith('https://'), `${r.id} URL must be HTTPS`);
  }
  assert.equal(FM1_KEYS.length, 27);
  assert.equal(FM1_KEYS[0].id, 14);
  assert.equal(FM1_KEYS[0].midi, 53); // F3
  assert.equal(FM1_KEYS[26].id, 40);
  assert.equal(FM1_KEYS[26].midi, 79); // G5
  assert.equal(FM1_ENCODERS.length, 7);
  assert.equal(FM1_MATRIX_ROWS.flat().length, 12);
});

test('decodeRgb565ToRgba maps pure black, white, red, green, blue correctly', () => {
  // RGB565: R(5) G(6) B(5) -> little-endian RGBA32: 0xAABBGGRR
  const src = new Uint16Array([0x0000, 0xffff, 0xf800, 0x07e0, 0x001f]);
  const out = decodeRgb565ToRgba(src);
  assert.equal(out[0], 0xff000000); // black
  assert.equal(out[1], 0xffffffff); // white
  assert.equal(out[2], 0xff0000ff); // red
  assert.equal(out[3], 0xff00ff00); // green
  assert.equal(out[4], 0xffff0000); // blue
});

test('MIDI encoders clamp channel, note, CC, and velocity safely', () => {
  assert.deepEqual(encodeMidiNoteOn(1, 60, 100), [0x90, 60, 100]);
  assert.deepEqual(encodeMidiNoteOn(2, 64, 150), [0x91, 64, 127]);
  assert.deepEqual(encodeMidiNoteOn(99, -5, -1), [0x9f, 0, 0]);
  assert.deepEqual(encodeMidiNoteOff(1, 60), [0x80, 60, 0]);
  assert.deepEqual(encodeMidiCC(3, 74, 64), [0xb2, 74, 64]);
  assert.deepEqual(encodeMidiAllNotesOff(2), [0xb1, 123, 0, 0xb1, 120, 0]);
});

test('validateFirmwareBytes accepts .fwsc/.bin within size limits and rejects invalid files', () => {
  assert.equal(isSupportedFirmwareName('Felucca.FWSC'), true);
  assert.equal(isSupportedFirmwareName('synth.bin'), true);
  assert.equal(isSupportedFirmwareName('readme.txt'), false);
  assert.equal(validateFirmwareBytes('fm1dock.fwsc', 600_000).ok, true);
  assert.equal(validateFirmwareBytes('bad.exe', 1000).ok, false);
  assert.equal(validateFirmwareBytes('empty.fwsc', 0).ok, false);
  assert.equal(validateFirmwareBytes('huge.fwsc', 20 * 1024 * 1024).ok, false);
});

test('mergeCaptureChunks concatenates and limits peak without clipping', () => {
  const merged = mergeCaptureChunks([
    new Float32Array([0.5, -1.5]),
    new Float32Array([0.75, 0.25]),
  ], 0.96);
  assert.equal(merged.length, 4);
  assert.ok(Math.abs(Math.min(...merged) - -0.96) < 1e-5);
  assert.ok(Math.abs(merged[0] - 0.32) < 1e-5);
  assert.equal(mergeCaptureChunks([]).length, 0);
});

test('computeCpuPercent returns bounded percentage', () => {
  // 128 frames * 10 quanta @ 48000 Hz = 26.67 ms budget
  const pct = computeCpuPercent(13.333, 128, 10, 48000);
  assert.equal(pct, 50);
  assert.equal(computeCpuPercent(0, 0, 0, 48000), 0);
});

test('PROBLEM 6 firmware entry carries its licence, maker and a firmware-hub package', () => {
  const p6 = FM1_CARTRIDGES.find((c) => c.id === 'problem6');
  assert.ok(p6);
  assert.equal(p6.license, 'MPL-2.0');
  assert.equal(p6.author, 'swtdr34mz');
  assert.equal(p6.tag, 'Poly Synth');
  assert.ok(p6.url.startsWith('https://thefirmwarehub.com/fw/') && p6.url.endsWith('.fwsc'));
  assert.ok(isSupportedFirmwareName(p6.url.split('/').pop() ?? ''));
});
