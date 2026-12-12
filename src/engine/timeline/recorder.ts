/**
 * PR 08 — Live MIDI Overdub Recorder for Multitrack Timeline.
 *
 * - Routes live keyboard (Ch 1) and pad hits (Ch 10) simultaneously onto separate armed tracks.
 * - Supports overlapping notes, velocities, sustain pedal (CC64), pitch bend, and pad hits.
 * - Strictly separates live player input from generated playback (`source: 'live'` vs `'playback'`)
 *   so sequencer playback is never double-recorded.
 * - Retains exact raw timestamps alongside optional quantization.
 */
import { createUniqueId } from '../sequencerLogic';
import { TICKS_PER_SIXTEENTH } from '../flow/model';
import type {
  RecordedMidiCc,
  RecordedMidiNote,
  TimelineClip,
  TimelineSession,
  TimelineTrack,
} from './model';
import { recomputeTotalTicks, snapTick } from './operations';

export interface LiveInputEvent {
  /** Strictly 'live' for hardware/on-screen player input; 'playback' events are ignored. */
  source: 'live' | 'playback';
  inputKind: 'keys' | 'pads';
  type: 'noteOn' | 'noteOff' | 'cc' | 'pitchBend';
  /** Absolute arrangement timeline tick when the event arrived. */
  tick: number;
  channel: number;
  midi?: number;
  velocity?: number; // 0..1
  controller?: number;
  value?: number;
  padId?: string;
}

interface ActiveHeldNote {
  trackId: string;
  midi: number;
  startTick: number;
  velocity: number;
  channel: number;
  padId?: string;
}

export interface MidiOverdubBuffer {
  startTick: number;
  quantizeGridTicks: number;
  /** Held notes keyed by `${trackId}:${midi}` */
  heldNotes: Map<string, ActiveHeldNote[]>;
  /** Completed notes per trackId */
  notesByTrack: Map<string, RecordedMidiNote[]>;
  /** Recorded CC / pitch bend per trackId */
  ccByTrack: Map<string, RecordedMidiCc[]>;
  /** Active sustain pedal state per trackId */
  sustainHeld: Set<string>;
  /** Notes released while sustain was held, awaiting pedal release */
  sustainedNotes: Map<string, ActiveHeldNote[]>;
}

export function createMidiOverdubBuffer(startTick: number, quantizeGridTicks = 0): MidiOverdubBuffer {
  return {
    startTick: Math.max(0, Math.round(startTick)),
    quantizeGridTicks: Math.max(0, Math.round(quantizeGridTicks)),
    heldNotes: new Map(),
    notesByTrack: new Map(),
    ccByTrack: new Map(),
    sustainHeld: new Set(),
    sustainedNotes: new Map(),
  };
}

function getMatchingArmedTracks(tracks: TimelineTrack[], inputKind: 'keys' | 'pads'): TimelineTrack[] {
  return tracks.filter(
    (t) => t.armed && (t.inputSource === inputKind || t.inputSource === 'both')
  );
}

function pushCompletedNote(buffer: MidiOverdubBuffer, held: ActiveHeldNote, endTick: number): void {
  const rawStart = Math.max(0, held.startTick - buffer.startTick);
  const qStart = buffer.quantizeGridTicks > 0 ? snapTick(rawStart, buffer.quantizeGridTicks) : rawStart;
  const durationTicks = Math.max(TICKS_PER_SIXTEENTH / 2, Math.round(endTick - held.startTick));
  const list = buffer.notesByTrack.get(held.trackId) ?? [];
  list.push({
    id: createUniqueId('rec-nt'),
    midi: held.midi,
    rawStartTick: rawStart,
    startTick: qStart,
    durationTicks,
    velocity: held.velocity,
    channel: held.channel,
    padId: held.padId,
  });
  buffer.notesByTrack.set(held.trackId, list);
}

/**
 * Ingest one live input event into the overdub buffer.
 * Returns the number of armed tracks that captured the event.
 */
export function recordMidiOverdubEvent(
  buffer: MidiOverdubBuffer,
  tracks: TimelineTrack[],
  event: LiveInputEvent
): number {
  // Never double-record generated sequencer/timeline playback
  if (event.source !== 'live') return 0;

  const armed = getMatchingArmedTracks(tracks, event.inputKind);
  if (armed.length === 0) return 0;

  const tick = Math.max(buffer.startTick, Math.round(event.tick));

  for (const track of armed) {
    if (event.type === 'noteOn' && typeof event.midi === 'number') {
      const vel = Math.max(0, Math.min(1, event.velocity ?? 0.85));
      if (vel === 0) {
        // Velocity-0 NoteOn normalized to NoteOff
        handleNoteOff(buffer, track.id, event.midi, tick);
        continue;
      }
      const key = `${track.id}:${event.midi}`;
      const stack = buffer.heldNotes.get(key) ?? [];
      stack.push({
        trackId: track.id,
        midi: event.midi,
        startTick: tick,
        velocity: vel,
        channel: event.channel,
        padId: event.padId,
      });
      buffer.heldNotes.set(key, stack);
    } else if (event.type === 'noteOff' && typeof event.midi === 'number') {
      handleNoteOff(buffer, track.id, event.midi, tick);
    } else if (event.type === 'cc' && typeof event.controller === 'number' && typeof event.value === 'number') {
      const relTick = Math.max(0, tick - buffer.startTick);
      const list = buffer.ccByTrack.get(track.id) ?? [];
      list.push({
        id: createUniqueId('rec-cc'),
        tick: relTick,
        kind: 'cc',
        controller: event.controller,
        value: event.value,
      });
      buffer.ccByTrack.set(track.id, list);

      // Sustain pedal (CC64)
      if (event.controller === 64) {
        if (event.value >= 64) {
          buffer.sustainHeld.add(track.id);
        } else {
          buffer.sustainHeld.delete(track.id);
          const sustained = buffer.sustainedNotes.get(track.id) ?? [];
          for (const h of sustained) {
            pushCompletedNote(buffer, h, tick);
          }
          buffer.sustainedNotes.delete(track.id);
        }
      }
    } else if (event.type === 'pitchBend' && typeof event.value === 'number') {
      const relTick = Math.max(0, tick - buffer.startTick);
      const list = buffer.ccByTrack.get(track.id) ?? [];
      list.push({
        id: createUniqueId('rec-pb'),
        tick: relTick,
        kind: 'pitchBend',
        value: event.value,
      });
      buffer.ccByTrack.set(track.id, list);
    }
  }

  return armed.length;
}

function handleNoteOff(buffer: MidiOverdubBuffer, trackId: string, midi: number, tick: number): void {
  const key = `${trackId}:${midi}`;
  const stack = buffer.heldNotes.get(key);
  if (!stack || stack.length === 0) return;
  const held = stack.shift()!;
  if (stack.length === 0) buffer.heldNotes.delete(key);

  if (buffer.sustainHeld.has(trackId)) {
    const sustained = buffer.sustainedNotes.get(trackId) ?? [];
    sustained.push(held);
    buffer.sustainedNotes.set(trackId, sustained);
  } else {
    pushCompletedNote(buffer, held, tick);
  }
}

/**
 * Flush any still-held/sustained notes at `stopTick` and commit new TimelineClips
 * onto every armed track that recorded events.
 */
export function commitMidiOverdubToSession(
  session: TimelineSession,
  buffer: MidiOverdubBuffer,
  stopTick: number,
  clipLabelPrefix = 'Overdub'
): { session: TimelineSession; createdClipIds: string[] } {
  const endTick = Math.max(buffer.startTick + TICKS_PER_SIXTEENTH, Math.round(stopTick));

  // Flush remaining held notes
  for (const [, stack] of buffer.heldNotes) {
    for (const h of stack) {
      pushCompletedNote(buffer, h, endTick);
    }
  }
  buffer.heldNotes.clear();

  for (const [, sustained] of buffer.sustainedNotes) {
    for (const h of sustained) {
      pushCompletedNote(buffer, h, endTick);
    }
  }
  buffer.sustainedNotes.clear();
  buffer.sustainHeld.clear();

  const trackIds = new Set<string>([
    ...buffer.notesByTrack.keys(),
    ...buffer.ccByTrack.keys(),
  ]);

  const newClips: TimelineClip[] = [];
  const createdClipIds: string[] = [];
  const lengthTicks = Math.max(TICKS_PER_SIXTEENTH * 4, endTick - buffer.startTick);

  for (const trackId of trackIds) {
    const notes = (buffer.notesByTrack.get(trackId) ?? []).sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
    const ccs = (buffer.ccByTrack.get(trackId) ?? []).sort((a, b) => a.tick - b.tick);
    if (notes.length === 0 && ccs.length === 0) continue;

    const track = session.tracks.find((t) => t.id === trackId);
    const clipId = createUniqueId('clip-ovd');
    createdClipIds.push(clipId);
    newClips.push({
      id: clipId,
      trackId,
      name: `${clipLabelPrefix} · ${track?.name ?? 'MIDI'}`,
      sourceRevision: 1,
      startTick: buffer.startTick,
      sourceOffsetTicks: 0,
      lengthTicks,
      gain: 1,
      muted: false,
      loop: false,
      loopLengthTicks: lengthTicks,
      quantizeGridTicks: buffer.quantizeGridTicks,
      notes,
      controllers: ccs.length > 0 ? ccs : undefined,
    });
  }

  if (newClips.length === 0) {
    return { session, createdClipIds: [] };
  }

  const next = {
    ...session,
    clips: [...session.clips, ...newClips],
  };
  return {
    session: { ...next, totalTicks: recomputeTotalTicks(next) },
    createdClipIds,
  };
}
