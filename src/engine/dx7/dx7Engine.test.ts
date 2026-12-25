import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DX7_ALGORITHMS,
  DX7_PARAM_ALGORITHM,
  DX7_PARAM_FEEDBACK,
  DX7_STARTER_BANK,
  dx7LevelToGain,
  dx7OpFrequency,
  dx7ParamOffset,
  dx7PatchToVced145,
  dx7RateToSeconds,
  getDx7Algorithm,
  parseDx7Sysex,
} from './dx7Engine';
import { DX7_INSTALLED_BANKS, formatDx7BankLabel } from './dx7BankCatalog';

test('DX7_ALGORITHMS covers all 32 classic algorithms with valid operators', () => {
  assert.equal(DX7_ALGORITHMS.length, 32);
  for (let i = 0; i < 32; i++) {
    const alg = DX7_ALGORITHMS[i];
    assert.equal(alg.id, i + 1);
    assert.ok(alg.carriers.length >= 1, `alg ${alg.id} must have >=1 carrier`);
    assert.ok(alg.feedbackOp >= 1 && alg.feedbackOp <= 6);
    for (const c of alg.carriers) assert.ok(c >= 1 && c <= 6);
    for (const [m, d] of alg.edges) {
      assert.ok(m >= 1 && m <= 6);
      assert.ok(d >= 1 && d <= 6);
    }
  }
  assert.deepEqual(getDx7Algorithm(32).carriers, [1, 2, 3, 4, 5, 6]);
  assert.equal(getDx7Algorithm(99).id, 32);
  assert.equal(getDx7Algorithm(0).id, 1);
});

test('DX7 starter bank contains 8 valid 6-operator patches', () => {
  assert.equal(DX7_STARTER_BANK.length, 8);
  for (const p of DX7_STARTER_BANK) {
    assert.equal(p.ops.length, 6);
    assert.ok(p.name.length > 0);
    assert.ok(p.algorithm >= 1 && p.algorithm <= 32);
    assert.ok(p.feedback >= 0 && p.feedback <= 7);
  }
});

test('dx7OpFrequency, dx7LevelToGain, and dx7RateToSeconds produce sane ranges', () => {
  assert.equal(dx7LevelToGain(0), 0);
  assert.equal(dx7LevelToGain(99), 1);
  assert.ok(dx7LevelToGain(50) > 0 && dx7LevelToGain(50) < 1);
  assert.ok(dx7RateToSeconds(99) < dx7RateToSeconds(10));
  assert.equal(Math.round(dx7OpFrequency(440, { oscMode: 0, coarse: 1, fine: 0, detune: 0 })), 440);
  assert.equal(Math.round(dx7OpFrequency(440, { oscMode: 0, coarse: 0, fine: 0, detune: 0 })), 220);
  assert.equal(Math.round(dx7OpFrequency(440, { oscMode: 1, coarse: 2, fine: 0, detune: 0 })), 100);
});

test('parseDx7Sysex decodes standard 4104-byte 32-voice packed cartridges', () => {
  const buf = new Uint8Array(4104);
  buf[0] = 0xf0;
  buf[1] = 0x43;
  buf[2] = 0x00;
  buf[3] = 0x09;
  buf[4] = 0x20;
  buf[5] = 0x00;
  buf[4103] = 0xf7;

  // Voice 0: name "TEST EP 1 ", alg 5 (byte value 4), feedback 6
  const v0 = 6;
  buf[v0 + 110] = 4;
  buf[v0 + 111] = 6;
  const name = 'TEST EP 1 ';
  for (let i = 0; i < 10; i++) buf[v0 + 118 + i] = name.charCodeAt(i);
  // OP1 is at index 5 (17 bytes each)
  const op1Base = v0 + 5 * 17;
  buf[op1Base + 14] = 99; // outputLevel
  buf[op1Base + 15] = (1 << 1) | 0; // coarse=1 ratio mode

  const parsed = parseDx7Sysex(buf);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.format, 'packed-32');
  assert.equal(parsed.patches.length, 32);
  assert.equal(parsed.patches[0].name, 'TEST EP 1');
  assert.equal(parsed.patches[0].algorithm, 5);
  assert.equal(parsed.patches[0].feedback, 6);
  assert.equal(parsed.patches[0].ops[0].outputLevel, 99);
  assert.equal(parsed.patches[0].ops[0].coarse, 1);
});

test('parseDx7Sysex rejects empty and invalid byte lengths', () => {
  assert.equal(parseDx7Sysex(new Uint8Array(0)).ok, false);
  assert.equal(parseDx7Sysex(new Uint8Array(256)).ok, false);
});

test('all 35 installed Yamaha Black Boxes .syx banks parse into 32 voices each (1,120 voices)', () => {
  assert.equal(DX7_INSTALLED_BANKS.length, 35);
  let totalVoices = 0;
  for (const bank of DX7_INSTALLED_BANKS) {
    assert.ok(formatDx7BankLabel(bank).includes(bank.code));
    const diskPath = path.join(process.cwd(), 'public', bank.url.replace(/^\//, ''));
    assert.ok(fs.existsSync(diskPath), `Missing bank file: ${diskPath}`);
    const bytes = fs.readFileSync(diskPath);
    const parsed = parseDx7Sysex(bytes);
    assert.equal(parsed.ok, true, `Failed to parse ${bank.id}`);
    if (parsed.ok) {
      assert.equal(parsed.format, 'packed-32');
      assert.equal(parsed.patches.length, 32, `${bank.id} should contain 32 voices`);
      for (const v of parsed.patches) {
        assert.equal(v.rawPacked?.length, 128, `${bank.id} voice ${v.name} must keep 128-byte rawPacked`);
      }
      totalVoices += parsed.patches.length;
    }
  }
  assert.equal(totalVoices, 1120);
});

test('dx7ParamOffset and dx7PatchToVced145 match MSFA unpacked layout', () => {
  assert.equal(DX7_PARAM_ALGORITHM, 134);
  assert.equal(DX7_PARAM_FEEDBACK, 135);
  assert.equal(dx7ParamOffset(6, 'outputLevel'), 16);
  assert.equal(dx7ParamOffset(1, 'outputLevel'), 5 * 21 + 16);
  assert.equal(dx7ParamOffset(1, 'coarse'), 5 * 21 + 18);

  const vced = dx7PatchToVced145(DX7_STARTER_BANK[0]);
  assert.equal(vced.length, 145);
  assert.equal(vced[134], DX7_STARTER_BANK[0].algorithm - 1);
  assert.equal(vced[135], DX7_STARTER_BANK[0].feedback);
  assert.equal(vced[5 * 21 + 16], DX7_STARTER_BANK[0].ops[0].outputLevel);
});
