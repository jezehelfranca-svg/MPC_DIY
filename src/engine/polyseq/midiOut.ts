import type { PolyEvent } from './player';

export interface MidiOutMessage {
  bytes: number[];
  /** Audio-clock time (seconds) the message should be sent at. */
  timeSec: number;
}

const ch = (channel: number) => Math.min(15, Math.max(0, Math.round(channel) - 1));

/** MIDI messages for one Poly Seq event: note on/off, CC, and glide as portamento (CC 65). */
export function eventToMidiMessages(e: PolyEvent): MidiOutMessage[] {
  const c = ch(e.channel);
  if (e.type === 'cc') {
    return [{ bytes: [0xb0 | c, e.cc & 0x7f, e.value & 0x7f], timeSec: e.time }];
  }
  const vel = Math.min(127, Math.max(1, Math.round(e.velocity * 127)));
  const note = Math.min(127, Math.max(0, Math.round(e.midi)));
  const out: MidiOutMessage[] = [];
  if (e.glide) out.push({ bytes: [0xb0 | c, 65, 127], timeSec: e.time - 0.001 });
  out.push({ bytes: [0x90 | c, note, vel], timeSec: e.time });
  out.push({ bytes: [0x80 | c, note, 0], timeSec: e.time + Math.max(0.005, e.durationSec) });
  if (e.glide) out.push({ bytes: [0xb0 | c, 65, 0], timeSec: e.time + Math.max(0.005, e.durationSec) });
  return out;
}

/** All Sound Off and All Notes Off for the given 1-based channels. */
export function panicMessages(channels: Iterable<number>): number[][] {
  const out: number[][] = [];
  for (const channel of new Set(channels)) {
    out.push([0xb0 | ch(channel), 120, 0], [0xb0 | ch(channel), 123, 0], [0xb0 | ch(channel), 65, 0]);
  }
  return out;
}
