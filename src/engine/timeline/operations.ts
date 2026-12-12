/**
 * PR 08 — Pure operations for Multitrack Arrangement Timeline:
 * build from Plan or Take, move, duplicate, split, trim, loop, quantize,
 * and "Edit this copy" (default) vs "Edit linked source".
 */
import {
  createUniqueId,
  type PadAccentColor,
  type SequencePattern,
} from '../sequencerLogic';
import { noteNameToMidi } from '../musicTheory';
import {
  TICKS_PER_BAR,
  TICKS_PER_QUARTER,
  TICKS_PER_SIXTEENTH,
  type FlowArrangement,
  type FlowScene,
  type FlowTake,
  type TimedSectionSpan,
} from '../flow/model';
import { relativeTakeSpans } from '../flow/take';
import { getSceneBlockAtStep } from '../flow/advance';
import { DRUM_MIDI } from '../harmony/drums';
import { isDrumInstrument, isMelodicInstrument } from '../harmony/instruments';
import type { InstrumentId, PartId } from '../harmony/types';
import type {
  ClipEditScope,
  RecordedMidiNote,
  TimelineClip,
  TimelineSectionMarker,
  TimelineSession,
  TimelineTrack,
  TrackKind,
} from './model';

/** Default pad ID -> GM drum MIDI note mapping for multitrack & MIDI export. */
export const PAD_ID_TO_GM_DRUM: Record<string, number> = {
  A01: DRUM_MIDI.kick,      // 36
  A02: 35,                  // Acoustic Kick
  A03: DRUM_MIDI.snare,     // 38
  A04: DRUM_MIDI.clap,      // 39
  A05: DRUM_MIDI.closedHat, // 42
  A06: DRUM_MIDI.openHat,   // 46
  A07: DRUM_MIDI.rim,       // 37
  A08: 70,                  // Shaker / Maracas
  A09: 45,                  // Low Tom
  A10: 47,                  // Mid Tom
  A11: 56,                  // Cowbell
  A12: 49,                  // Crash
};

export function createDefaultTimelineTracks(): TimelineTrack[] {
  return [
    {
      id: 'trk-chords',
      name: 'Chords',
      kind: 'chords',
      color: 'rose',
      inputSource: 'keys',
      armed: false,
      monitor: false,
      muted: false,
      solo: false,
      gain: 0.9,
      pan: -0.08,
      reverbSend: 0.28,
      delaySend: 0.1,
      instrument: 'pad',
      midiChannel: 0,
      midiProgram: 4,
    },
    {
      id: 'trk-arp',
      name: 'Arp & Lead',
      kind: 'arp',
      color: 'amber',
      inputSource: 'keys',
      armed: true,
      monitor: true,
      muted: false,
      solo: false,
      gain: 0.85,
      pan: 0.12,
      reverbSend: 0.22,
      delaySend: 0.24,
      instrument: 'pluck',
      midiChannel: 1,
      midiProgram: 81,
    },
    {
      id: 'trk-bass',
      name: 'Bass',
      kind: 'bass',
      color: 'sky',
      inputSource: 'none',
      armed: false,
      monitor: false,
      muted: false,
      solo: false,
      gain: 0.95,
      pan: 0,
      reverbSend: 0.04,
      delaySend: 0,
      instrument: 'subBass',
      midiChannel: 2,
      midiProgram: 38,
    },
    {
      id: 'trk-drums',
      name: 'Drums',
      kind: 'drums',
      color: 'emerald',
      inputSource: 'pads',
      armed: true,
      monitor: true,
      muted: false,
      solo: false,
      gain: 0.96,
      pan: 0,
      reverbSend: 0.12,
      delaySend: 0.05,
      instrument: 'kit',
      midiChannel: 9,
      midiProgram: 0,
    },
  ];
}

/**
 * Extract per-track MIDI notes for a single TimedSectionSpan from its scene's sequences
 * (handling both native HarmonyNoteClips and standard MPC sequences/chords/piano-roll/pads).
 */
function extractSpanNotesByPart(
  span: TimedSectionSpan,
  scene: FlowScene,
  sequences: SequencePattern[]
): Record<'chords' | 'arp' | 'bass' | 'drums', RecordedMidiNote[]> {
  const buckets: Record<'chords' | 'arp' | 'bass' | 'drums', RecordedMidiNote[]> = {
    chords: [],
    arp: [],
    bass: [],
    drums: [],
  };

  const spanLengthTicks = Math.max(1, span.endTick - span.startTick);
  let noteCounter = 1;

  // If the scene carries native Harmony Lab clips, expand them directly with exact fractional ticks
  if (scene.harmonyClips && scene.harmonyClips.length > 0) {
    for (const hClip of scene.harmonyClips) {
      const loopTicks = Math.max(TICKS_PER_QUARTER, Math.round(hClip.lengthBeats * TICKS_PER_QUARTER));
      const ch = hClip.part === 'chords' ? 0 : hClip.part === 'arp' ? 1 : hClip.part === 'bass' ? 2 : 9;
      const offset = span.sourceOffsetTicks % loopTicks;
      for (let repStart = -offset; repStart < spanLengthTicks; repStart += loopTicks) {
        for (const n of hClip.notes) {
          const tick = repStart + Math.round(n.time * TICKS_PER_QUARTER);
          if (tick < 0 || tick >= spanLengthTicks) continue;
          const dur = Math.min(spanLengthTicks - tick, Math.max(30, Math.round(n.duration * TICKS_PER_QUARTER)));
          buckets[hClip.part].push({
            id: `${span.id}-${hClip.part}-${noteCounter++}`,
            midi: n.midi,
            rawStartTick: tick,
            startTick: tick,
            durationTicks: dur,
            velocity: n.velocity,
            channel: ch,
          });
        }
      }
    }
    return buckets;
  }

  // Otherwise extract from the scene's MPC SequencePattern blocks
  const spanSteps = Math.max(1, Math.ceil(spanLengthTicks / TICKS_PER_SIXTEENTH));
  const startStepOffset = Math.floor(span.sourceOffsetTicks / TICKS_PER_SIXTEENTH);

  for (let stepInSpan = 0; stepInSpan < spanSteps; stepInSpan++) {
    const localStep = startStepOffset + stepInSpan;
    const hit = getSceneBlockAtStep(scene, localStep, sequences);
    if (!hit) continue;

    const tick = stepInSpan * TICKS_PER_SIXTEENTH;
    const primarySeq = hit.stack[0]?.seq;
    if (!primarySeq) continue;

    // Emit drum pads and chord progression tracks
    for (const layer of hit.stack) {
      const seq = layer.seq;
      const velScale = layer.volume;
      const stepIdx = hit.stackStep % Math.max(1, seq.stepsCount);

      for (const trk of seq.tracks) {
        if (trk.muted) continue;
        const vel = trk.steps[stepIdx] ?? 0;
        if (vel <= 0) continue;

        if (trk.type === 'pad' && trk.padId) {
          const gmNote = PAD_ID_TO_GM_DRUM[trk.padId] ?? 36;
          buckets.drums.push({
            id: `${span.id}-drm-${noteCounter++}`,
            midi: gmNote,
            rawStartTick: tick,
            startTick: tick,
            durationTicks: Math.min(spanLengthTicks - tick, TICKS_PER_SIXTEENTH),
            velocity: Math.min(1, vel * velScale),
            channel: 9,
            padId: trk.padId,
          });
        } else if (trk.type === 'chordProg') {
          const chordEv = trk.stepChords?.[stepIdx];
          if (chordEv && chordEv.notes.length > 0) {
            const gateSteps = Math.max(1, trk.stepGates?.[stepIdx] ?? 8);
            const durTicks = Math.min(spanLengthTicks - tick, gateSteps * TICKS_PER_SIXTEENTH);
            const midis = chordEv.notes
              .map((name) => noteNameToMidi(name))
              .filter((m): m is number => typeof m === 'number' && Number.isFinite(m))
              .sort((a, b) => a - b);

            // Lowest chord root doubles cleanly onto Bass track (one octave down if above E2)
            if (midis.length > 0) {
              const root = midis[0];
              const bassMidi = root >= 48 ? root - 12 : root;
              buckets.bass.push({
                id: `${span.id}-bas-${noteCounter++}`,
                midi: Math.max(24, bassMidi),
                rawStartTick: tick,
                startTick: tick,
                durationTicks: durTicks,
                velocity: Math.min(1, vel * velScale * 0.95),
                channel: 2,
              });
            }

            for (const m of midis) {
              buckets.chords.push({
                id: `${span.id}-chd-${noteCounter++}`,
                midi: m,
                rawStartTick: tick,
                startTick: tick,
                durationTicks: durTicks,
                velocity: Math.min(1, vel * velScale),
                channel: 0,
              });
            }
          }
        }
      }

      // A take may enter a sequence halfway through its loop. Emit each onset
      // from the resolved step, without waiting for the next step zero.
      for (const pn of seq.pianoRollNotes ?? []) {
        if (Math.floor(pn.step) !== stepIdx) continue;
        const relTick = tick + Math.round((pn.step - stepIdx) * TICKS_PER_SIXTEENTH);
        if (relTick >= spanLengthTicks) continue;
        const durationTicks = Math.min(
          spanLengthTicks - relTick,
          Math.max(30, Math.round(pn.durationSteps * TICKS_PER_SIXTEENTH))
        );
        buckets.arp.push({
          id: `${span.id}-arp-${noteCounter++}`,
          midi: pn.midi,
          rawStartTick: relTick,
          startTick: relTick,
          durationTicks,
          velocity: Math.min(1, pn.velocity * velScale),
          channel: 1,
        });
      }
    }
  }

  return buckets;
}

/**
 * Discover Harmony Lab instrument assignments for each part from a FlowScene
 * (checking native `scene.harmonyClips` first, then sequence `harmonyKit` / `harmonyInstrument`).
 */
function resolveSceneHarmonyInstruments(
  scene: FlowScene,
  sequences: SequencePattern[]
): Partial<Record<PartId, InstrumentId>> {
  const found: Partial<Record<PartId, InstrumentId>> = {};
  if (scene.harmonyClips && scene.harmonyClips.length > 0) {
    for (const hClip of scene.harmonyClips) {
      if (!hClip || !hClip.instrument) continue;
      if (hClip.part === 'drums') {
        if (isDrumInstrument(hClip.instrument)) found.drums = hClip.instrument;
      } else if (isMelodicInstrument(hClip.instrument)) {
        found[hClip.part] = hClip.instrument;
      }
    }
  }

  // Fallback: inspect primary sequence for Harmony routing if clips were omitted
  const primarySeqId = scene.blocks[0]?.seqId;
  const seq = primarySeqId ? sequences.find((s) => s.id === primarySeqId) : undefined;
  if (seq) {
    if (!found.drums) {
      const kit = seq.tracks.find((t) => isDrumInstrument(t.harmonyKit))?.harmonyKit;
      if (kit) found.drums = kit;
    }
    if (seq.harmonyClips && seq.harmonyClips.length > 0) {
      for (const hClip of seq.harmonyClips) {
        if (!hClip || found[hClip.part]) continue;
        if (hClip.part === 'drums' && isDrumInstrument(hClip.instrument)) {
          found.drums = hClip.instrument;
        } else if (hClip.part !== 'drums' && isMelodicInstrument(hClip.instrument)) {
          found[hClip.part] = hClip.instrument;
        }
      }
    }
    if (!found.arp && seq.pianoRollNotes) {
      const firstInst = seq.pianoRollNotes.find((n) => isMelodicInstrument(n.harmonyInstrument))?.harmonyInstrument;
      if (firstInst) found.arp = firstInst;
    }
  }
  return found;
}

/**
 * Build a complete multitrack TimelineSession from an ordered list of TimedSectionSpans
 * (either from a compiled Flow Plan or a captured FlowTake), preserving Harmony Lab
 * instrument assignments across all tracks and clips.
 */
export function createTimelineFromSpans(params: {
  name: string;
  sourceType: 'plan' | 'take';
  sourceTakeId?: string;
  bpm: number;
  swing: number;
  spans: TimedSectionSpan[];
  scenes: FlowScene[];
  sequences: SequencePattern[];
  sourceRevision?: number;
}): TimelineSession {
  const { name, sourceType, sourceTakeId, bpm, swing, spans, scenes, sequences } = params;
  const sourceRevision = params.sourceRevision ?? 1;
  const tracks = createDefaultTimelineTracks();
  const sceneMap = new Map(scenes.map((s) => [s.id, s]));

  // Pass 1: discover Harmony Lab instrument assignments from all referenced scenes
  // so track defaults preserve the exact instruments chosen in Harmony Lab.
  const sceneInstruments = new Map<string, Partial<Record<PartId, InstrumentId>>>();
  const primaryTrackInstruments: Partial<Record<PartId, InstrumentId>> = {};
  for (const span of spans) {
    const scene = sceneMap.get(span.sceneId);
    if (!scene) continue;
    let insts = sceneInstruments.get(scene.id);
    if (!insts) {
      insts = resolveSceneHarmonyInstruments(scene, sequences);
      sceneInstruments.set(scene.id, insts);
    }
    for (const part of ['chords', 'arp', 'bass', 'drums'] as const) {
      if (!primaryTrackInstruments[part] && insts[part]) {
        primaryTrackInstruments[part] = insts[part];
      }
    }
  }

  for (const track of tracks) {
    if (track.kind === 'chords' && primaryTrackInstruments.chords) {
      track.instrument = primaryTrackInstruments.chords;
    } else if (track.kind === 'arp' && primaryTrackInstruments.arp) {
      track.instrument = primaryTrackInstruments.arp;
    } else if (track.kind === 'bass' && primaryTrackInstruments.bass) {
      track.instrument = primaryTrackInstruments.bass;
    } else if (track.kind === 'drums' && primaryTrackInstruments.drums) {
      track.instrument = primaryTrackInstruments.drums;
    }
  }

  const trackById = new Map(tracks.map((t) => [t.id, t]));
  const clips: TimelineClip[] = [];
  const sectionMarkers: TimelineSectionMarker[] = [];

  for (let i = 0; i < spans.length; i++) {
    const span = spans[i];
    sectionMarkers.push({
      id: `mkr-${i + 1}-${span.id}`,
      tick: span.startTick,
      name: span.sceneName,
      sceneId: span.sceneId,
      color: span.color,
    });

    const scene = sceneMap.get(span.sceneId);
    if (!scene) continue;

    const lengthTicks = Math.max(1, span.endTick - span.startTick);
    const notesByPart = extractSpanNotesByPart(span, scene, sequences);
    const insts = sceneInstruments.get(scene.id) ?? {};

    const partToTrack: { part: 'chords' | 'arp' | 'bass' | 'drums'; trackId: string }[] = [
      { part: 'chords', trackId: 'trk-chords' },
      { part: 'arp', trackId: 'trk-arp' },
      { part: 'bass', trackId: 'trk-bass' },
      { part: 'drums', trackId: 'trk-drums' },
    ];

    for (const { part, trackId } of partToTrack) {
      const notes = notesByPart[part];
      if (notes.length === 0) continue;
      const trackInst = trackById.get(trackId)?.instrument;
      const scenePartInst = insts[part];
      clips.push({
        id: `clip-${span.id}-${part}`,
        trackId,
        name: `${span.sceneName} · ${part[0].toUpperCase()}${part.slice(1)}`,
        sourceSceneId: span.sceneId,
        sourceRevision,
        linkedSourceId: `${span.sceneId}:${part}`,
        startTick: span.startTick,
        sourceOffsetTicks: span.sourceOffsetTicks,
        lengthTicks,
        gain: 1,
        muted: false,
        loop: false,
        loopLengthTicks: lengthTicks,
        quantizeGridTicks: 0,
        ...(scenePartInst && scenePartInst !== trackInst ? { instrument: scenePartInst } : {}),
        notes,
      });
    }
  }

  const totalTicks = spans.length > 0 ? spans[spans.length - 1].endTick : TICKS_PER_BAR * 4;

  return {
    id: createUniqueId('timeline'),
    name,
    sourceType,
    sourceTakeId,
    bpm,
    swing,
    totalTicks,
    loopEnabled: false,
    loopStartTick: 0,
    loopEndTick: totalTicks,
    tracks,
    clips,
    sectionMarkers,
  };
}

export function createTimelineFromTake(
  take: FlowTake,
  flowArrangement: FlowArrangement | null,
  sequences: SequencePattern[]
): TimelineSession {
  const scenes = take.sceneSnapshots ?? flowArrangement?.scenes ?? [];
  return createTimelineFromSpans({
    name: `${take.name} (Multitrack)`,
    sourceType: 'take',
    sourceTakeId: take.id,
    bpm: take.bpm,
    swing: take.swing,
    spans: relativeTakeSpans(take),
    scenes,
    sequences,
    sourceRevision: take.sourceRevision,
  });
}

// ---------------------------------------------------------------------------
// Clip & Track Editing Operations (Pure, Immutable, Undo-Friendly)
// ---------------------------------------------------------------------------

export function snapTick(tick: number, gridTicks: number): number {
  const safe = Math.max(0, Math.round(tick));
  if (gridTicks <= 0) return safe;
  return Math.max(0, Math.round(safe / gridTicks) * gridTicks);
}

export function recomputeTotalTicks(session: TimelineSession): number {
  const maxClipEnd = session.clips.reduce((acc, c) => Math.max(acc, c.startTick + c.lengthTicks), 0);
  const maxMarker = session.sectionMarkers.reduce((acc, m) => Math.max(acc, m.tick + TICKS_PER_BAR), 0);
  return Math.max(session.totalTicks, maxClipEnd, maxMarker, TICKS_PER_BAR);
}

export function addTimelineTrack(
  session: TimelineSession,
  spec: {
    name: string;
    kind: TrackKind;
    color?: PadAccentColor;
    inputSource?: 'none' | 'keys' | 'pads' | 'both' | 'audio';
    instrument?: InstrumentId | 'synth' | 'kit' | 'audio';
  }
): TimelineSession {
  const usedChannels = new Set(session.tracks.map((t) => t.midiChannel));
  let ch = spec.kind === 'drums' || spec.kind === 'pads' ? 9 : 0;
  if (ch !== 9) {
    while (usedChannels.has(ch) || ch === 9) ch = (ch + 1) % 16;
  }
  const isAudio = spec.kind === 'audio';
  const defaultInstrument: InstrumentId | 'synth' | 'kit' | 'audio' =
    spec.instrument ??
    (isAudio
      ? 'audio'
      : spec.kind === 'pads' || spec.kind === 'drums'
        ? 'kit'
        : spec.kind === 'bass'
          ? 'subBass'
          : spec.kind === 'chords'
            ? 'keys'
            : spec.kind === 'arp'
              ? 'pluck'
              : 'synth');
  const newTrack: TimelineTrack = {
    id: createUniqueId('trk'),
    name: spec.name.trim() || `Track ${session.tracks.length + 1}`,
    kind: spec.kind,
    color: spec.color ?? (spec.kind === 'pads' || spec.kind === 'drums' ? 'emerald' : 'violet'),
    inputSource: spec.inputSource ?? (isAudio ? 'audio' : spec.kind === 'pads' || spec.kind === 'drums' ? 'pads' : 'keys'),
    armed: true,
    monitor: !isAudio,
    muted: false,
    solo: false,
    gain: 0.9,
    pan: 0,
    reverbSend: 0.15,
    delaySend: 0.08,
    instrument: defaultInstrument,
    midiChannel: ch,
    midiProgram: 0,
    ...(isAudio ? { audioInputDeviceId: '', latencyOffsetMs: 45, takeLanes: [], compRegions: [], takeLanesExpanded: true } : {}),
  };
  return {
    ...session,
    tracks: [...session.tracks, newTrack],
  };
}

export function updateTimelineTrack(
  session: TimelineSession,
  trackId: string,
  patch: Partial<TimelineTrack>
): TimelineSession {
  const nextTracks = session.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t));
  // When the user explicitly reassigns a track's instrument, clear per-clip overrides on that track
  // so the chosen instrument takes effect immediately across all clips on the track.
  const nextClips =
    patch.instrument !== undefined
      ? session.clips.map((c) => {
          if (c.trackId !== trackId || c.instrument === undefined) return c;
          const { instrument: _drop, ...rest } = c;
          return rest;
        })
      : session.clips;
  return {
    ...session,
    tracks: nextTracks,
    clips: nextClips,
  };
}

export function setTimelineLoopRegion(
  session: TimelineSession,
  patch: { loopEnabled?: boolean; loopStartTick?: number; loopEndTick?: number }
): TimelineSession {
  const total = Math.max(TICKS_PER_BAR, Math.round(session.totalTicks));
  const rawStart =
    patch.loopStartTick !== undefined
      ? Math.max(0, Math.round(patch.loopStartTick))
      : session.loopStartTick ?? 0;
  const rawEnd =
    patch.loopEndTick !== undefined
      ? Math.round(patch.loopEndTick)
      : session.loopEndTick ?? total;
  const loopStartTick = Math.min(Math.max(0, total - TICKS_PER_QUARTER), rawStart);
  const loopEndTick = Math.min(total, Math.max(loopStartTick + TICKS_PER_QUARTER, rawEnd));
  return {
    ...session,
    loopEnabled: patch.loopEnabled !== undefined ? patch.loopEnabled : Boolean(session.loopEnabled),
    loopStartTick,
    loopEndTick,
  };
}

export function moveTimelineClip(
  session: TimelineSession,
  clipId: string,
  newStartTick: number,
  snapGridTicks = TICKS_PER_QUARTER
): TimelineSession {
  const targetTick = snapTick(newStartTick, snapGridTicks);
  const next = {
    ...session,
    clips: session.clips.map((c) => (c.id === clipId ? { ...c, startTick: targetTick } : c)),
  };
  return { ...next, totalTicks: recomputeTotalTicks(next) };
}

export function duplicateTimelineClip(
  session: TimelineSession,
  clipId: string,
  offsetTicks?: number
): { session: TimelineSession; newClipId: string | null } {
  const clip = session.clips.find((c) => c.id === clipId);
  if (!clip) return { session, newClipId: null };
  const newClipId = createUniqueId('clip');
  const dup: TimelineClip = {
    ...clip,
    id: newClipId,
    name: `${clip.name} (Copy)`,
    linkedSourceId: undefined,
    startTick: clip.startTick + (offsetTicks ?? clip.lengthTicks),
    notes: clip.notes.map((n) => ({ ...n, id: createUniqueId('nt') })),
    controllers: clip.controllers ? clip.controllers.map((cc) => ({ ...cc, id: createUniqueId('cc') })) : undefined,
  };
  const next = {
    ...session,
    clips: [...session.clips, dup],
  };
  return {
    session: { ...next, totalTicks: recomputeTotalTicks(next) },
    newClipId,
  };
}

/**
 * Split a clip cleanly at an absolute arrangement tick into two independent clips,
 * preserving note timing and offsets across the boundary.
 */
export function splitTimelineClipAtTick(
  session: TimelineSession,
  clipId: string,
  splitTick: number
): { session: TimelineSession; rightClipId: string | null } {
  const clip = session.clips.find((c) => c.id === clipId);
  if (!clip) return { session, rightClipId: null };

  const relSplit = Math.round(splitTick - clip.startTick);
  if (relSplit <= TICKS_PER_SIXTEENTH || relSplit >= clip.lengthTicks - TICKS_PER_SIXTEENTH) {
    return { session, rightClipId: null };
  }

  const leftNotes: RecordedMidiNote[] = [];
  const rightNotes: RecordedMidiNote[] = [];

  for (const n of clip.notes) {
    if (n.startTick < relSplit) {
      const clampedDur = Math.min(n.durationTicks, Math.max(30, relSplit - n.startTick));
      leftNotes.push({ ...n, durationTicks: clampedDur });
    } else {
      rightNotes.push({
        ...n,
        id: createUniqueId('nt'),
        startTick: n.startTick - relSplit,
        rawStartTick: Math.max(0, n.rawStartTick - relSplit),
      });
    }
  }

  const leftClip: TimelineClip = {
    ...clip,
    linkedSourceId: undefined, // split detaches into independent copies
    lengthTicks: relSplit,
    loopLengthTicks: Math.min(clip.loopLengthTicks, relSplit),
    notes: leftNotes,
  };

  const rightClipId = createUniqueId('clip');
  const rightLen = clip.lengthTicks - relSplit;
  const rightClip: TimelineClip = {
    ...clip,
    id: rightClipId,
    name: `${clip.name} (B)`,
    linkedSourceId: undefined,
    startTick: clip.startTick + relSplit,
    sourceOffsetTicks: clip.sourceOffsetTicks + relSplit,
    lengthTicks: rightLen,
    loopLengthTicks: rightLen,
    notes: rightNotes,
  };

  const clips = session.clips.flatMap((c) => (c.id === clipId ? [leftClip, rightClip] : [c]));
  return {
    session: { ...session, clips },
    rightClipId,
  };
}

export function trimTimelineClip(
  session: TimelineSession,
  clipId: string,
  edge: 'start' | 'end',
  deltaTicks: number,
  snapGridTicks = TICKS_PER_QUARTER
): TimelineSession {
  const clips = session.clips.map((c) => {
    if (c.id !== clipId) return c;
    if (edge === 'end') {
      const nextLen = Math.max(TICKS_PER_QUARTER, snapTick(c.lengthTicks + deltaTicks, snapGridTicks));
      return { ...c, lengthTicks: nextLen };
    }
    // Start trim: adjust startTick, sourceOffsetTicks, lengthTicks, and shift note offsets
    const maxShift = c.lengthTicks - TICKS_PER_QUARTER;
    const clampedDelta = Math.max(-c.startTick, Math.min(maxShift, deltaTicks));
    if (clampedDelta === 0) return c;
    const nextStart = c.startTick + clampedDelta;
    const nextLen = c.lengthTicks - clampedDelta;
    const shiftedNotes = c.notes
      .map((n) => ({
        ...n,
        startTick: n.startTick - clampedDelta,
        rawStartTick: n.rawStartTick - clampedDelta,
      }))
      .filter((n) => n.startTick >= 0 && n.startTick < nextLen);
    return {
      ...c,
      linkedSourceId: undefined,
      startTick: nextStart,
      sourceOffsetTicks: Math.max(0, c.sourceOffsetTicks + clampedDelta),
      lengthTicks: nextLen,
      notes: shiftedNotes,
    };
  });
  const next = { ...session, clips };
  return { ...next, totalTicks: recomputeTotalTicks(next) };
}

export function toggleTimelineClipLoop(session: TimelineSession, clipId: string): TimelineSession {
  return {
    ...session,
    clips: session.clips.map((c) => (c.id === clipId ? { ...c, loop: !c.loop } : c)),
  };
}

export function toggleTimelineClipMute(session: TimelineSession, clipId: string): TimelineSession {
  return {
    ...session,
    clips: session.clips.map((c) => (c.id === clipId ? { ...c, muted: !c.muted } : c)),
  };
}

export function deleteTimelineClip(session: TimelineSession, clipId: string): TimelineSession {
  return {
    ...session,
    clips: session.clips.filter((c) => c.id !== clipId),
  };
}

/**
 * Quantize a clip's notes while ALWAYS preserving `rawStartTick` losslessly.
 * Passing `gridTicks = 0` restores exact unquantized raw timestamps!
 */
export function quantizeTimelineClip(
  session: TimelineSession,
  clipId: string,
  gridTicks: number
): TimelineSession {
  return {
    ...session,
    clips: session.clips.map((c) => {
      if (c.id !== clipId) return c;
      const nextNotes = c.notes.map((n) => ({
        ...n,
        startTick: gridTicks > 0 ? snapTick(n.rawStartTick, gridTicks) : n.rawStartTick,
      }));
      return { ...c, quantizeGridTicks: gridTicks, notes: nextNotes };
    }),
  };
}

/**
 * PR 08 core contract:
 * Edit notes inside a clip with explicit scope:
 * - `'copy'` (DEFAULT): unlinks this occurrence (`linkedSourceId = undefined`) and modifies ONLY
 *   this clip so earlier occurrences (e.g. Chorus 1 when editing Final Chorus) remain completely untouched.
 * - `'linked'`: applies the same note edit to every clip sharing the same `linkedSourceId`.
 */
export function editClipNotes(
  session: TimelineSession,
  clipId: string,
  updater: (notes: RecordedMidiNote[]) => RecordedMidiNote[],
  scope: ClipEditScope = 'copy'
): TimelineSession {
  const target = session.clips.find((c) => c.id === clipId);
  if (!target) return session;

  const sharedLink = scope === 'linked' ? target.linkedSourceId : undefined;

  return {
    ...session,
    clips: session.clips.map((c) => {
      if (c.id === clipId) {
        return {
          ...c,
          linkedSourceId: scope === 'copy' ? undefined : c.linkedSourceId,
          notes: updater(c.notes.map((n) => ({ ...n }))),
        };
      }
      if (sharedLink && c.linkedSourceId === sharedLink) {
        return {
          ...c,
          notes: updater(c.notes.map((n) => ({ ...n }))),
        };
      }
      return c;
    }),
  };
}

/**
 * Expand a TimelineClip's audible notes on the global arrangement timeline,
 * honoring clip looping, gain, mute, and start/end bounds.
 */
export function expandClipNotesToGlobal(
  clip: TimelineClip
): {
  midi: number;
  startTick: number;
  durationTicks: number;
  velocity: number;
  channel: number;
  padId?: string;
}[] {
  if (clip.muted) return [];
  const loopLen = Math.max(TICKS_PER_QUARTER, clip.loopLengthTicks || clip.lengthTicks);
  const out: {
    midi: number;
    startTick: number;
    durationTicks: number;
    velocity: number;
    channel: number;
    padId?: string;
  }[] = [];

  const maxOffset = clip.loop ? clip.lengthTicks : Math.min(clip.lengthTicks, loopLen);
  for (let repOffset = 0; repOffset < maxOffset; repOffset += loopLen) {
    for (const n of clip.notes) {
      const relTick = repOffset + n.startTick;
      if (relTick < 0 || relTick >= clip.lengthTicks) continue;
      const dur = Math.max(30, Math.min(clip.lengthTicks - relTick, n.durationTicks));
      out.push({
        midi: n.midi,
        startTick: clip.startTick + relTick,
        durationTicks: dur,
        velocity: Math.max(0.05, Math.min(1, n.velocity * clip.gain)),
        channel: n.channel,
        padId: n.padId,
      });
    }
    if (!clip.loop) break;
  }

  return out;
}
