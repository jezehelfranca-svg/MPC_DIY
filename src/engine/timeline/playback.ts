/**
 * PR #11 — Pure Independent Multitrack Timeline Playback Engine.
 *
 * Completely decoupled from Web Audio and React so scheduling windows, loop wraps,
 * pause/resume, seeking, solo/mute precedence, per-track mix + automation, Harmony Lab
 * instrument resolution, and live clip edits are 100% deterministic and unit-tested.
 */
import {
  TICKS_PER_BAR,
  TICKS_PER_QUARTER,
  TICKS_PER_SIXTEENTH,
  ticksToSeconds,
} from '../flow/model';
import { evaluateAllAutomationAtTick, type AutomationLane } from '../automation';
import { isDrumInstrument } from '../harmony/instruments';
import type { InstrumentId } from '../harmony/types';
import { expandClipNotesToGlobal, PAD_ID_TO_GM_DRUM } from './operations';
import type { TimelineClip, TimelineSession, TimelineTrack, TrackKind } from './model';

/** Reverse lookup: GM drum MIDI note -> default MPC pad ID when a drum note has no explicit padId. */
export const GM_DRUM_TO_PAD_ID: Record<number, string> = (() => {
  const map: Record<number, string> = {};
  for (const [padId, midi] of Object.entries(PAD_ID_TO_GM_DRUM)) {
    if (!(midi in map)) map[midi] = padId;
  }
  return map;
})();

export interface EffectiveTrackMix {
  trackId: string;
  audible: boolean;
  muted: boolean;
  solo: boolean;
  gain: number;
  pan: number;
  reverbSend: number;
  delaySend: number;
  instrument: InstrumentId | 'synth' | 'kit' | 'audio';
  isDrum: boolean;
}

export interface ScheduledTimelineNoteEvent {
  /** Deterministic unique event key within the clip pass. */
  id: string;
  trackId: string;
  clipId: string;
  trackKind: TrackKind;
  instrument: InstrumentId | 'synth' | 'kit';
  instrumentPluginId?: string;
  isDrum: boolean;
  midi: number;
  /** Absolute timeline tick in [0, session.totalTicks). */
  startTick: number;
  durationTicks: number;
  /** Effective velocity after clip gain (0..1.5), track mix applied on track bus. */
  velocity: number;
  trackGain: number;
  trackPan: number;
  reverbSend: number;
  delaySend: number;
  channel: number;
  padId?: string;
}

export interface TimelineTickSegment {
  fromTick: number;
  toTick: number;
  /** Tick offset from the start of the whole advance step (used to compute exact audio-clock time). */
  offsetTicksFromWindowStart: number;
  wrapped: boolean;
}

export interface TimelineAdvanceResult {
  segments: TimelineTickSegment[];
  nextTick: number;
  ended: boolean;
  loopWrapped: boolean;
}

export interface TimelinePlaybackCursor {
  status: 'stopped' | 'playing' | 'paused';
  playheadTick: number;
}

/** Normalize loop region bounds against `session.totalTicks`. */
export function resolveTimelineLoopBounds(session: TimelineSession): {
  enabled: boolean;
  startTick: number;
  endTick: number;
} {
  const total = Math.max(TICKS_PER_BAR, Math.round(session.totalTicks));
  const rawStart = typeof session.loopStartTick === 'number' && Number.isFinite(session.loopStartTick)
    ? Math.max(0, Math.round(session.loopStartTick))
    : 0;
  const rawEnd = typeof session.loopEndTick === 'number' && Number.isFinite(session.loopEndTick)
    ? Math.round(session.loopEndTick)
    : total;

  const startTick = Math.min(Math.max(0, total - TICKS_PER_QUARTER), rawStart);
  const endTick = Math.min(total, Math.max(startTick + TICKS_PER_QUARTER, rawEnd));
  const enabled = Boolean(session.loopEnabled) && endTick > startTick;
  return { enabled, startTick, endTick };
}

/**
 * Evaluate effective per-track mix (audibility, solo precedence, gain, pan, sends, instrument)
 * at a given timeline tick, merging static track settings with active automation lanes.
 */
export function resolveEffectiveTrackMixMap(
  session: TimelineSession,
  tick: number,
  automationLanes: AutomationLane[] = [],
  automationEnabled = true
): Map<string, EffectiveTrackMix> {
  const evaluated =
    automationEnabled && automationLanes.length > 0
      ? evaluateAllAutomationAtTick(automationLanes, Math.max(0, Math.round(tick)))
      : {};

  const anySolo = session.tracks.some((t) => t.solo);
  const result = new Map<string, EffectiveTrackMix>();

  for (const track of session.tracks) {
    const autoGain = evaluated[`track:${track.id}:gain`];
    const autoPan = evaluated[`track:${track.id}:pan`];
    const autoReverb = evaluated[`track:${track.id}:reverbSend`];
    const autoDelay = evaluated[`track:${track.id}:delaySend`];
    const autoMute = evaluated[`track:${track.id}:mute`];

    const muted = typeof autoMute === 'number' ? autoMute >= 0.5 : track.muted;
    const gain = Math.max(0, Math.min(1.4, typeof autoGain === 'number' ? autoGain : track.gain));
    const pan = Math.max(-1, Math.min(1, typeof autoPan === 'number' ? autoPan : track.pan));
    const reverbSend = Math.max(0, Math.min(1, typeof autoReverb === 'number' ? autoReverb : track.reverbSend));
    const delaySend = Math.max(0, Math.min(1, typeof autoDelay === 'number' ? autoDelay : track.delaySend));

    // Standard DAW solo semantics: if any track is soloed, only soloed non-muted tracks sound.
    const audible = anySolo ? track.solo && !muted : !muted;
    const isDrum =
      track.kind === 'drums' ||
      track.kind === 'pads' ||
      track.instrument === 'kit' ||
      isDrumInstrument(track.instrument);

    result.set(track.id, {
      trackId: track.id,
      audible,
      muted,
      solo: track.solo,
      gain,
      pan,
      reverbSend,
      delaySend,
      instrument: track.instrument,
      isDrum,
    });
  }

  return result;
}

/**
 * Evaluate active Perform FX automation values (`fx:*`) at a timeline tick.
 */
export function resolveTimelineFxAutomationAtTick(
  tick: number,
  automationLanes: AutomationLane[] = [],
  automationEnabled = true
): Record<string, number> {
  if (!automationEnabled || automationLanes.length === 0) return {};
  const evaluated = evaluateAllAutomationAtTick(automationLanes, Math.max(0, Math.round(tick)));
  const fx: Record<string, number> = {};
  for (const [target, val] of Object.entries(evaluated)) {
    if (target.startsWith('fx:')) {
      fx[target.slice(3)] = val;
    }
  }
  return fx;
}

/**
 * Advance a timeline scheduling window by `deltaTicks` starting from `fromTick`.
 *
 * - When loop region is active (`loopEnabled && loopEndTick > loopStartTick`), crossing
 *   `loopEndTick` splits the window cleanly into pre-wrap and post-wrap segments so
 *   loop boundaries never drop or double notes.
 * - When loop is off, clamps at `session.totalTicks` and marks `ended = true`.
 */
export function advanceTimelineWindow(
  session: TimelineSession,
  fromTick: number,
  deltaTicks: number
): TimelineAdvanceResult {
  const totalTicks = Math.max(TICKS_PER_BAR, Math.round(session.totalTicks));
  const safeDelta = Math.max(0, Math.round(deltaTicks));
  const startTick = Math.max(0, Math.round(fromTick));

  if (safeDelta === 0) {
    return { segments: [], nextTick: startTick, ended: false, loopWrapped: false };
  }

  const loop = resolveTimelineLoopBounds(session);

  if (loop.enabled) {
    const loopSpan = Math.max(TICKS_PER_QUARTER, loop.endTick - loop.startTick);
    const segments: TimelineTickSegment[] = [];
    let cursor = startTick;
    let remaining = safeDelta;
    let offset = 0;
    let loopWrapped = false;

    // If seeking/starting at or beyond loopEndTick while loop is enabled, jump to loopStartTick.
    if (cursor >= loop.endTick) {
      cursor = loop.startTick;
      loopWrapped = true;
    }

    let guard = 0;
    while (remaining > 0 && guard < 16) {
      guard += 1;
      const distToEnd = loop.endTick - cursor;
      if (remaining < distToEnd) {
        segments.push({
          fromTick: cursor,
          toTick: cursor + remaining,
          offsetTicksFromWindowStart: offset,
          wrapped: loopWrapped && segments.length > 0,
        });
        cursor += remaining;
        remaining = 0;
      } else {
        if (distToEnd > 0) {
          segments.push({
            fromTick: cursor,
            toTick: loop.endTick,
            offsetTicksFromWindowStart: offset,
            wrapped: loopWrapped && segments.length > 0,
          });
          offset += distToEnd;
          remaining -= distToEnd;
        }
        cursor = loop.startTick;
        loopWrapped = true;
        // Guard against pathological tiny loop spans
        if (loopSpan <= 0) break;
      }
    }

    return {
      segments,
      nextTick: cursor,
      ended: false,
      loopWrapped,
    };
  }

  if (startTick >= totalTicks) {
    return {
      segments: [],
      nextTick: totalTicks,
      ended: true,
      loopWrapped: false,
    };
  }

  const endTick = Math.min(totalTicks, startTick + safeDelta);
  return {
    segments: [
      {
        fromTick: startTick,
        toTick: endTick,
        offsetTicksFromWindowStart: 0,
        wrapped: false,
      },
    ],
    nextTick: endTick,
    ended: endTick >= totalTicks,
    loopWrapped: false,
  };
}

/**
 * Resolve the effective instrument for a clip + track combination.
 * Preserves per-clip Harmony Lab instrument overrides when present, falling back to `track.instrument`.
 */
export function resolveClipInstrument(
  track: TimelineTrack,
  clip: TimelineClip
): InstrumentId | 'synth' | 'kit' | 'audio' {
  return clip.instrument ?? track.instrument;
}

/**
 * Collect all audible note events whose onset `startTick` falls in `[fromTick, toTick)`
 * from the live `TimelineSession`.
 *
 * Because this reads `session.tracks` and `session.clips` directly for each lookahead slice,
 * moving, trimming, splitting, duplicating, muting, soloing, transposing, or deleting clips
 * takes effect immediately on the very next scheduling tick.
 */
export function collectTimelineEventsInWindow(
  session: TimelineSession,
  fromTick: number,
  toTick: number,
  automationLanes: AutomationLane[] = [],
  automationEnabled = true
): ScheduledTimelineNoteEvent[] {
  const start = Math.max(0, Math.round(fromTick));
  const end = Math.max(start, Math.round(toTick));
  if (end <= start) return [];

  const trackById = new Map<string, TimelineTrack>(session.tracks.map((t) => [t.id, t]));
  const mixByTrackId = resolveEffectiveTrackMixMap(session, start, automationLanes, automationEnabled);

  const events: ScheduledTimelineNoteEvent[] = [];

  for (const clip of session.clips) {
    if (clip.muted || clip.clipType === 'audio') continue;
    const clipEnd = clip.startTick + clip.lengthTicks;
    // Fast AABB rejection: clip cannot contain any onset in [start, end)
    if (clipEnd <= start || clip.startTick >= end) continue;

    const track = trackById.get(clip.trackId);
    const mix = mixByTrackId.get(clip.trackId);
    if (!track || track.kind === 'audio' || !mix || !mix.audible || mix.gain <= 0) continue;

    const instrument = resolveClipInstrument(track, clip);
    if (instrument === 'audio') continue;
    const isDrum =
      track.kind === 'drums' ||
      track.kind === 'pads' ||
      instrument === 'kit' ||
      isDrumInstrument(instrument);

    const expanded = expandClipNotesToGlobal(clip);
    for (let i = 0; i < expanded.length; i++) {
      const n = expanded[i];
      if (n.startTick < start || n.startTick >= end) continue;

      const resolvedPadId =
        n.padId ?? (instrument === 'kit' ? GM_DRUM_TO_PAD_ID[n.midi] : undefined);

      events.push({
        id: `${clip.id}:${i}:${n.startTick}:${n.midi}`,
        trackId: track.id,
        clipId: clip.id,
        trackKind: track.kind,
        instrument,
        ...(track.instrumentPluginId ? { instrumentPluginId: track.instrumentPluginId } : {}),
        isDrum,
        midi: n.midi,
        startTick: n.startTick,
        durationTicks: Math.max(30, n.durationTicks),
        velocity: Math.max(0.04, Math.min(1.2, n.velocity)),
        trackGain: mix.gain,
        trackPan: mix.pan,
        reverbSend: mix.reverbSend,
        delaySend: mix.delaySend,
        channel: n.channel,
        padId: resolvedPadId,
      });
    }
  }

  events.sort(
    (a, b) =>
      a.startTick - b.startTick ||
      a.trackId.localeCompare(b.trackId) ||
      a.midi - b.midi
  );
  return events;
}

/**
 * Pure playback cursor state transitions: play, pause, resume, stop, seek.
 */
export function startOrResumeTimelineCursor(
  cursor: TimelinePlaybackCursor,
  session: TimelineSession
): TimelinePlaybackCursor {
  const total = Math.max(TICKS_PER_BAR, Math.round(session.totalTicks));
  const loop = resolveTimelineLoopBounds(session);
  let tick = Math.max(0, Math.round(cursor.playheadTick));

  if (cursor.status === 'paused') {
    // Resume from exact paused tick (wrap to loopStart if at or beyond end)
    if (loop.enabled && (tick >= loop.endTick || tick < loop.startTick)) {
      tick = loop.startTick;
    } else if (!loop.enabled && tick >= total) {
      tick = 0;
    }
    return { status: 'playing', playheadTick: tick };
  }

  if (loop.enabled && (tick >= loop.endTick || tick < loop.startTick)) {
    tick = loop.startTick;
  } else if (!loop.enabled && tick >= total) {
    tick = 0;
  }
  return { status: 'playing', playheadTick: tick };
}

export function pauseTimelineCursor(
  cursor: TimelinePlaybackCursor,
  currentTick: number
): TimelinePlaybackCursor {
  return {
    status: 'paused',
    playheadTick: Math.max(0, Math.round(currentTick)),
  };
}

export function stopTimelineCursor(session: TimelineSession | null): TimelinePlaybackCursor {
  if (!session) return { status: 'stopped', playheadTick: 0 };
  const loop = resolveTimelineLoopBounds(session);
  return {
    status: 'stopped',
    playheadTick: loop.enabled ? loop.startTick : 0,
  };
}

export function seekTimelineCursor(
  cursor: TimelinePlaybackCursor,
  targetTick: number,
  session: TimelineSession | null
): TimelinePlaybackCursor {
  const maxTick = session ? Math.max(TICKS_PER_BAR, Math.round(session.totalTicks)) : Number.MAX_SAFE_INTEGER;
  const clamped = Math.max(0, Math.min(maxTick, Math.round(targetTick)));
  return {
    ...cursor,
    playheadTick: clamped,
  };
}

/** Format a 480-PPQ tick into `BB:B:S` (1-based Bar:Beat:Sixteenth) plus elapsed seconds. */
export function formatTimelinePosition(tick: number, bpm: number): {
  bar: number;
  beat: number;
  sixteenth: number;
  barBeatLabel: string;
  timeLabel: string;
} {
  const safeTick = Math.max(0, Math.round(tick));
  const bar = Math.floor(safeTick / TICKS_PER_BAR) + 1;
  const remBar = safeTick % TICKS_PER_BAR;
  const beat = Math.floor(remBar / TICKS_PER_QUARTER) + 1;
  const remBeat = remBar % TICKS_PER_QUARTER;
  const sixteenth = Math.floor(remBeat / TICKS_PER_SIXTEENTH) + 1;
  const sec = ticksToSeconds(safeTick, Math.max(40, bpm));
  const mins = Math.floor(sec / 60);
  const remSec = sec - mins * 60;
  return {
    bar,
    beat,
    sixteenth,
    barBeatLabel: `${String(bar).padStart(2, '0')}:${beat}:${sixteenth}`,
    timeLabel: `${String(mins).padStart(2, '0')}:${remSec.toFixed(1).padStart(4, '0')}`,
  };
}
