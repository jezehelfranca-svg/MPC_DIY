/**
 * Pure WAM 2.0 MIDI event encoding, audio-clock timing, and instrument selector helpers.
 * No Web Audio or DOM dependencies so unit tests run directly in Node.
 */

export const WAM_MIDI_EVENT_TYPE = 'wam-midi' as const;
export const WAM_INSTRUMENT_VALUE_PREFIX = 'wam-inst:';
export const MIN_WAM_GATE_SEC = 0.01;

export type MidiBytes3 = [number, number, number];

export interface WamMidiEvent {
  type: typeof WAM_MIDI_EVENT_TYPE;
  time: number;
  data: {
    bytes: MidiBytes3;
  };
}

export function clampMidiNumber(v: number, fallback = 60): number {
  if (!Number.isFinite(v)) return fallback;
  return Math.max(0, Math.min(127, Math.round(v)));
}

export function clampMidiChannel(ch = 0): number {
  if (!Number.isFinite(ch)) return 0;
  return Math.max(0, Math.min(15, Math.trunc(ch)));
}

/** Converts normalized velocity (0..1+) to MIDI velocity 1..127 so Note On never encodes Note Off. */
export function normalizeVelocityToMidi(velocity01: number): number {
  if (!Number.isFinite(velocity01)) return 100;
  const clamped = Math.max(0, Math.min(1, velocity01));
  return Math.max(1, Math.min(127, Math.round(clamped * 127)));
}

export function clampAudioTime(whenSec: number, nowSec = 0): number {
  const safeNow = Number.isFinite(nowSec) ? Math.max(0, nowSec) : 0;
  if (!Number.isFinite(whenSec)) return safeNow;
  return Math.max(safeNow, whenSec);
}

export function encodeNoteOn(midi: number, velocity01 = 0.8, channel = 0): MidiBytes3 {
  const ch = clampMidiChannel(channel);
  return [0x90 | ch, clampMidiNumber(midi), normalizeVelocityToMidi(velocity01)];
}

export function encodeNoteOff(midi: number, channel = 0, releaseVelocity01 = 0): MidiBytes3 {
  const ch = clampMidiChannel(channel);
  const rel = Number.isFinite(releaseVelocity01)
    ? Math.max(0, Math.min(127, Math.round(Math.max(0, Math.min(1, releaseVelocity01)) * 127)))
    : 0;
  return [0x80 | ch, clampMidiNumber(midi), rel];
}

export function encodeControlChange(controller: number, value0to127: number, channel = 0): MidiBytes3 {
  const ch = clampMidiChannel(channel);
  return [0xb0 | ch, clampMidiNumber(controller, 0), clampMidiNumber(value0to127, 0)];
}

/** Encodes pitch bend from -8192..+8191 into 14-bit MIDI bytes. */
export function encodePitchBend(bendMinus8192To8191: number, channel = 0): MidiBytes3 {
  const ch = clampMidiChannel(channel);
  const centered = Number.isFinite(bendMinus8192To8191)
    ? Math.max(0, Math.min(16383, Math.round(bendMinus8192To8191 + 8192)))
    : 8192;
  return [0xe0 | ch, centered & 0x7f, (centered >> 7) & 0x7f];
}

/** Returns CC120 (All Sound Off) + CC123 (All Notes Off) for a channel. */
export function encodeAllNotesOff(channel = 0): MidiBytes3[] {
  return [encodeControlChange(120, 0, channel), encodeControlChange(123, 0, channel)];
}

export function makeWamMidiEvent(bytes: MidiBytes3, timeSec: number, nowSec = 0): WamMidiEvent {
  return {
    type: WAM_MIDI_EVENT_TYPE,
    time: clampAudioTime(timeSec, nowSec),
    data: { bytes },
  };
}

/** Builds a scheduled Note On + Note Off pair guaranteed to have `off.time > on.time`. */
export function makeNotePairEvents(
  midi: number,
  velocity01: number,
  startTimeSec: number,
  durationSec: number,
  channel = 0,
  nowSec = 0,
): [WamMidiEvent, WamMidiEvent] {
  const onTime = clampAudioTime(startTimeSec, nowSec);
  const gate = Number.isFinite(durationSec) ? Math.max(MIN_WAM_GATE_SEC, durationSec) : MIN_WAM_GATE_SEC;
  const offTime = onTime + gate;
  return [
    makeWamMidiEvent(encodeNoteOn(midi, velocity01, channel), onTime, nowSec),
    makeWamMidiEvent(encodeNoteOff(midi, channel), offTime, nowSec),
  ];
}

export function formatInstrumentPluginValue(pluginId: string): string {
  return `${WAM_INSTRUMENT_VALUE_PREFIX}${pluginId}`;
}

export function isInstrumentPluginValue(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(WAM_INSTRUMENT_VALUE_PREFIX) && value.length > WAM_INSTRUMENT_VALUE_PREFIX.length;
}

export function parseInstrumentPluginValue(value: string | null | undefined): string | null {
  if (!isInstrumentPluginValue(value)) return null;
  return value!.slice(WAM_INSTRUMENT_VALUE_PREFIX.length);
}
