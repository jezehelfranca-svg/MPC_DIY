import type { NoteEvent } from './types';

export interface MidiMarkerSpec {
  /** Marker position in ticks (or beats if `tick` is omitted; tick takes precedence). */
  tick: number;
  text: string;
}

export interface MidiControllerSpec {
  tick: number;
  controller: number; // 0..127
  value: number; // 0..127
}

export interface MidiPitchBendSpec {
  tick: number;
  /** Signed 14-bit bend (-8192..8191, 0 = center). */
  value: number;
}

export interface MidiTrackSpec {
  name: string;
  channel: number;
  program: number;
  notes: NoteEvent[];
  controllers?: MidiControllerSpec[];
  pitchBends?: MidiPitchBendSpec[];
}

export interface MidiFileSpec {
  bpm: number;
  ppq?: number;
  timeSignature?: [number, number];
  /** Optional conductor section markers (MIDI Meta Event 0xFF 0x06). */
  markers?: MidiMarkerSpec[];
  /** Optional shared exact End-of-Track tick applied to conductor & every musical track. */
  endTick?: number;
  tracks: MidiTrackSpec[];
}

export const DEFAULT_PROGRAMS = { chords: 4, arp: 81, bass: 38, drums: 0 } as const;

export function encodeVlq(n: number): number[] {
  let v = Math.max(0, Math.floor(n));
  const out = [v & 0x7f];
  v = Math.floor(v / 128);
  while (v > 0) {
    out.unshift((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  return out;
}

const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [(n >>> 8) & 255, n & 255];
const ascii = (s: string) => Array.from(s).map((c) => c.charCodeAt(0) & 0x7f);

function chunk(tag: string, data: number[]): number[] {
  return [...ascii(tag), ...u32(data.length), ...data];
}

function textMeta(type: number, text: string): number[] {
  const bytes = Array.from(new TextEncoder().encode(text));
  return [0xff, type, ...encodeVlq(bytes.length), ...bytes];
}

interface Ev {
  tick: number;
  order: number; // 0 = off, 1 = cc/bend, 2 = on
  bytes: number[];
}

export function writeMidiFile(spec: MidiFileSpec): Uint8Array {
  const ppq = spec.ppq ?? 480;
  const [num, den] = spec.timeSignature ?? [4, 4];
  const bpm = Math.max(1, spec.bpm);
  const tempo = Math.round(60_000_000 / bpm);
  const sharedEndTick = typeof spec.endTick === 'number' && Number.isFinite(spec.endTick)
    ? Math.max(0, Math.round(spec.endTick))
    : null;

  // Conductor track: track name, tempo, time signature, optional section markers, shared End-of-Track
  const conductor: number[] = [
    0x00, ...textMeta(0x03, 'Conductor'),
    0x00, 0xff, 0x51, 0x03, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255,
    0x00, 0xff, 0x58, 0x04, num & 255, Math.round(Math.log2(den)) & 255, 24, 8,
  ];
  let condLast = 0;
  const sortedMarkers = [...(spec.markers ?? [])].sort((a, b) => a.tick - b.tick);
  for (const m of sortedMarkers) {
    const t = Math.max(condLast, Math.round(m.tick));
    conductor.push(...encodeVlq(t - condLast), ...textMeta(0x06, m.text));
    condLast = t;
  }
  const condEndDelta = sharedEndTick !== null ? Math.max(0, sharedEndTick - condLast) : 0;
  conductor.push(...encodeVlq(condEndDelta), 0xff, 0x2f, 0x00);

  const trackChunks = spec.tracks.map((t) => {
    const ch = Math.max(0, Math.min(15, Math.floor(t.channel)));
    const evs: Ev[] = [];
    for (const n of t.notes) {
      const start = Math.max(0, Math.round(n.time * ppq));
      const len = Math.max(1, Math.round(n.duration * ppq));
      const pitch = Math.max(0, Math.min(127, Math.round(n.midi)));
      const vel = Math.max(1, Math.min(127, Math.round(n.velocity * 127)));
      evs.push({ tick: start, order: 2, bytes: [0x90 | ch, pitch, vel] });
      evs.push({ tick: start + len, order: 0, bytes: [0x80 | ch, pitch, 0] });
    }
    for (const cc of t.controllers ?? []) {
      const tick = Math.max(0, Math.round(cc.tick));
      const numCc = Math.max(0, Math.min(127, Math.round(cc.controller)));
      const val = Math.max(0, Math.min(127, Math.round(cc.value)));
      evs.push({ tick, order: 1, bytes: [0xb0 | ch, numCc, val] });
    }
    for (const pb of t.pitchBends ?? []) {
      const tick = Math.max(0, Math.round(pb.tick));
      const raw14 = Math.max(0, Math.min(16383, Math.round(pb.value) + 8192));
      const lsb = raw14 & 0x7f;
      const msb = (raw14 >> 7) & 0x7f;
      evs.push({ tick, order: 1, bytes: [0xe0 | ch, lsb, msb] });
    }
    evs.sort((a, b) => a.tick - b.tick || a.order - b.order);
    const data: number[] = [
      0x00, ...textMeta(0x03, t.name),
      0x00, 0xc0 | ch, Math.max(0, Math.min(127, Math.floor(t.program))),
    ];
    let last = 0;
    for (const e of evs) {
      data.push(...encodeVlq(e.tick - last), ...e.bytes);
      last = e.tick;
    }
    const endDelta = sharedEndTick !== null ? Math.max(0, sharedEndTick - last) : 0;
    data.push(...encodeVlq(endDelta), 0xff, 0x2f, 0x00);
    return chunk('MTrk', data);
  });

  const header = chunk('MThd', [...u16(1), ...u16(spec.tracks.length + 1), ...u16(ppq)]);
  return Uint8Array.from([...header, ...chunk('MTrk', conductor), ...trackChunks.flat()]);
}

export function midiBlobUrl(bytes: Uint8Array): string | null {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return null;
  return URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'audio/midi' }));
}

export function downloadMidi(bytes: Uint8Array, filename: string): void {
  if (typeof document === 'undefined') return;
  const url = midiBlobUrl(bytes);
  if (!url) return;
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.mid') ? filename : `${filename}.mid`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
