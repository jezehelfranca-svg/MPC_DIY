import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeVlq, writeMidiFile } from './midiFile';
import { collectDueNotes } from './scheduler';
import { INSTRUMENTS } from './instruments';
import type { NoteEvent } from './types';

test('encodeVlq known values', () => {
  assert.deepEqual(encodeVlq(0), [0x00]);
  assert.deepEqual(encodeVlq(127), [0x7f]);
  assert.deepEqual(encodeVlq(128), [0x81, 0x00]);
  assert.deepEqual(encodeVlq(0x3fff), [0xff, 0x7f]);
  assert.deepEqual(encodeVlq(0x200000), [0x81, 0x80, 0x80, 0x00]);
});

test('writeMidiFile structure', () => {
  const notes: NoteEvent[] = [{ midi: 60, time: 1, duration: 0.5, velocity: 1 }];
  const bytes = writeMidiFile({
    bpm: 120,
    tracks: [{ name: 'Chords', channel: 0, program: 4, notes }],
  });
  const str = (o: number, n: number) => String.fromCharCode(...bytes.slice(o, o + n));
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(str(0, 4), 'MThd');
  assert.equal(dv.getUint32(4), 6);
  assert.equal(dv.getUint16(8), 1);
  assert.equal(dv.getUint16(10), 2);
  assert.equal(dv.getUint16(12), 480);
  let off = 14;
  let chunks = 0;
  while (off < bytes.length) {
    assert.equal(str(off, 4), 'MTrk');
    off += 8 + dv.getUint32(off + 4);
    chunks++;
  }
  assert.equal(off, bytes.length);
  assert.equal(chunks, 2);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  assert.ok(hex.includes('ff510307a120'));
  // delta 480 (0x83 0x60) note on, then delta 240 (0x81 0x70) note off
  assert.ok(hex.includes('836090' + '3c7f' + '817080' + '3c00'));
});

test('collectDueNotes across loop boundary', () => {
  const notes: NoteEvent[] = [
    { midi: 60, time: 0, duration: 1, velocity: 1 },
    { midi: 62, time: 3.95, duration: 0.05, velocity: 1 },
  ];
  const due = collectDueNotes(notes, 4, 3.9, 4.2);
  assert.deepEqual(
    due.map((d) => [d.note.midi, +d.absBeat.toFixed(3)]),
    [[62, 3.95], [60, 4]],
  );
});

test('collectDueNotes has no duplicates across consecutive windows', () => {
  const notes: NoteEvent[] = [
    { midi: 60, time: 0, duration: 1, velocity: 1 },
    { midi: 64, time: 1.5, duration: 1, velocity: 1 },
    { midi: 67, time: 3.95, duration: 1, velocity: 1 },
  ];
  const seen: number[] = [];
  let from = 0;
  for (let i = 0; i < 200; i++) {
    const to = from + 0.17;
    for (const d of collectDueNotes(notes, 4, from, to)) seen.push(d.absBeat);
    from = to;
  }
  assert.equal(new Set(seen.map((x) => x.toFixed(6))).size, seen.length);
  assert.equal(seen.length, 3 * Math.floor((200 * 0.17) / 4) + seen.filter((x) => x >= Math.floor((200 * 0.17) / 4) * 4).length);
});

test('INSTRUMENTS has 6 unique ids', () => {
  const ids = INSTRUMENTS.map((i) => i.id).sort();
  assert.deepEqual(ids, ['bell', 'keys', 'pad', 'pluck', 'stab', 'subBass']);
});
