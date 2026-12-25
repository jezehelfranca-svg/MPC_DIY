import { writeMidiFile, type MidiTrackSpec } from '../harmony/midiFile';
import { collectEvents, createPlayerState } from './player';
import { realignSteps, type PolyLane, type PolyPattern } from './types';

export const MIDI_EXPORT_PPQ = 480;
/** Safety cap so a long realign cycle cannot produce a huge file. */
export const MAX_EXPORT_BEATS = 512;

export interface PolyMidiOptions {
  /** How many times the full polyrhythm cycle (until all lanes realign) is rendered. Default 1. */
  cycles?: number;
  /** Explicit length in beats; overrides `cycles`. */
  beats?: number;
}

/** Beats rendered for the given options (always at least one beat, never above MAX_EXPORT_BEATS). */
export function exportLengthBeats(pattern: PolyPattern, opts: PolyMidiOptions = {}): number {
  const lanes = pattern.lanes.filter((l) => !l.mute);
  const cycle = lanes.length > 0 ? realignSteps(lanes) : 4;
  const beats = opts.beats ?? cycle * Math.max(1, Math.round(opts.cycles ?? 1));
  return Math.min(MAX_EXPORT_BEATS, Math.max(1, beats));
}

/**
 * Render the pattern to a Standard MIDI File: one track per audible lane on its MIDI channel,
 * with the evolved pitches, velocities, gates, ratchets and CC automation exactly as they would
 * play (the same deterministic engine, seed and scale quantizing). Glide steps send CC 65 (portamento on/off).
 */
export function buildPolyMidi(pattern: PolyPattern, opts: PolyMidiOptions = {}): Uint8Array {
  const beats = exportLengthBeats(pattern, opts);
  const secPerBeat = 60 / Math.max(1, pattern.bpm);
  const state = createPlayerState(0);
  const events = collectEvents(state, pattern, beats * secPerBeat - 1e-9, 1_000_000);
  const tracks: MidiTrackSpec[] = [];
  const audibleIds = new Set<string>();
  const soloed = pattern.lanes.some((l) => l.solo);
  for (const l of pattern.lanes) if (!l.mute && (!soloed || l.solo)) audibleIds.add(l.id);

  const toTick = (sec: number) => Math.round((sec / secPerBeat) * MIDI_EXPORT_PPQ);
  pattern.lanes.forEach((lane: PolyLane) => {
    if (!audibleIds.has(lane.id)) return;
    const mine = events.filter((e) => e.laneId === lane.id);
    const track: MidiTrackSpec = {
      name: lane.name,
      channel: lane.midiChannel - 1,
      program: 0,
      notes: [],
      controllers: [],
    };
    for (const e of mine) {
      if (e.type === 'note') {
        track.notes.push({ midi: e.midi, time: e.time / secPerBeat, duration: e.durationSec / secPerBeat, velocity: e.velocity });
        if (e.glide) {
          track.controllers!.push({ tick: Math.max(0, toTick(e.time) - 1), controller: 65, value: 127 });
          track.controllers!.push({ tick: toTick(e.time + e.durationSec), controller: 65, value: 0 });
        }
      } else {
        track.controllers!.push({ tick: toTick(e.time), controller: e.cc, value: e.value });
      }
    }
    tracks.push(track);
  });
  return writeMidiFile({
    bpm: pattern.bpm,
    ppq: MIDI_EXPORT_PPQ,
    endTick: Math.round(beats * MIDI_EXPORT_PPQ),
    markers: [{ tick: 0, text: pattern.name }],
    tracks,
  });
}
