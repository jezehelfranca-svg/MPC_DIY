/**
 * PR #12 (Release 3 — Audio Tracks) — Pure Audio Track, Latency Calibration,
 * Punch-In/Out, Take Lanes, Non-Destructive Phrase Comping, and Audio Slice Playback Engine.
 *
 * Completely decoupled from Web Audio / DOM so every operation is deterministic and unit-tested.
 */
import { createUniqueId, type PadAccentColor } from '../sequencerLogic';
import {
  TICKS_PER_BAR,
  TICKS_PER_QUARTER,
  ticksToSeconds,
} from '../flow/model';
import type { AutomationLane } from '../automation';
import type {
  AudioCompRegion,
  AudioTakeLane,
  TimelineClip,
  TimelineSession,
  TimelineTrack,
} from './model';
import { resolveEffectiveTrackMixMap } from './playback';

export const DEFAULT_RECORDING_LATENCY_MS = 45;
export const MIN_RECORDING_LATENCY_MS = 0;
export const MAX_RECORDING_LATENCY_MS = 250;

export interface ScheduledAudioSliceEvent {
  id: string;
  trackId: string;
  clipId: string;
  takeId?: string;
  audioAssetId: string;
  /** Absolute timeline tick where playback of this slice should begin inside the scheduling window. */
  startTick: number;
  /** Length on the timeline in 480-PPQ ticks to play during this trigger. */
  durationTicks: number;
  /** Offset in seconds into the source audio asset. */
  audioOffsetSec: number;
  /** Duration in seconds to play from the source audio asset. */
  playDurationSec: number;
  /** Clip/region gain multiplier (0..1.5). */
  clipGain: number;
  trackGain: number;
  trackPan: number;
  /** Playback rate multiplier for live tempo-following loops (1.0 when frozen or bypassed). */
  playbackRate?: number;
  /** Non-destructive fade-in duration in seconds. */
  fadeInSec?: number;
  /** Non-destructive fade-out duration in seconds. */
  fadeOutSec?: number;
  /** True when scheduled from a pre-rendered frozen audio asset. */
  isFrozen?: boolean;
  /** True when loop edit is explicitly bypassed (playing untouched source audio). */
  isBypassed?: boolean;
}

export function clampLatencyMs(ms: number): number {
  if (!Number.isFinite(ms)) return DEFAULT_RECORDING_LATENCY_MS;
  return Math.max(MIN_RECORDING_LATENCY_MS, Math.min(MAX_RECORDING_LATENCY_MS, Math.round(ms)));
}

/**
 * Extract compact normalized waveform peaks (0..1) from decoded planar PCM channels
 * so audio clips and take lanes render crisp waveforms instantly without scanning full buffers.
 */
export function computeWaveformPeaks(channels: Float32Array[], bins = 64): number[] {
  const safeBins = Math.max(8, Math.min(256, Math.round(bins)));
  if (channels.length === 0 || channels[0].length === 0) {
    return new Array<number>(safeBins).fill(0);
  }
  const totalFrames = Math.min(...channels.map((c) => c.length));
  if (totalFrames <= 0) return new Array<number>(safeBins).fill(0);

  const peaks: number[] = new Array<number>(safeBins).fill(0);
  const framesPerBin = totalFrames / safeBins;
  let globalMax = 0;

  for (let b = 0; b < safeBins; b++) {
    const start = Math.floor(b * framesPerBin);
    const end = Math.max(start + 1, Math.min(totalFrames, Math.floor((b + 1) * framesPerBin)));
    let maxVal = 0;
    for (let c = 0; c < channels.length; c++) {
      const data = channels[c];
      for (let i = start; i < end; i++) {
        const v = Math.abs(data[i]);
        if (v > maxVal) maxVal = v;
      }
    }
    peaks[b] = maxVal;
    if (maxVal > globalMax) globalMax = maxVal;
  }

  // Soft-normalize so quiet vocal takes remain visually legible while preserving relative dynamics
  const scale = globalMax > 0.001 ? Math.max(0.25, globalMax) : 1;
  return peaks.map((p) => Number(Math.min(1, p / scale).toFixed(3)));
}

/**
 * Trim leading round-trip recording latency samples from captured PCM audio
 * so vocal/instrument overdubs align tightly to the beat grid.
 *
 * Never drops the entire buffer: if latency exceeds buffer length, preserves a short tail.
 */
export function compensateRecordingLatency(
  channels: Float32Array[],
  sampleRate: number,
  latencyMs: number
): Float32Array[] {
  if (channels.length === 0) return [];
  const safeRate = Math.max(8000, Math.round(sampleRate || 44100));
  const safeLatency = clampLatencyMs(latencyMs);
  const totalFrames = Math.min(...channels.map((c) => c.length));
  if (totalFrames <= 0) return channels.map(() => new Float32Array(0));

  const trimSamples = Math.min(
    Math.max(0, totalFrames - Math.min(256, totalFrames)),
    Math.round((safeLatency / 1000) * safeRate)
  );
  if (trimSamples <= 0) {
    return channels.map((c) => c.slice(0, totalFrames));
  }

  return channels.map((c) => c.slice(trimSamples, totalFrames));
}

/**
 * Convert seconds into 480-PPQ ticks at the given BPM.
 */
export function secondsToTicks(seconds: number, bpm: number): number {
  const safeBpm = Math.max(40, Math.min(240, bpm || 120));
  const safeSec = Math.max(0, seconds);
  return Math.max(0, Math.round((safeSec * safeBpm * TICKS_PER_QUARTER) / 60));
}

/**
 * Resolve and clamp punch-in / punch-out bounds against `session.totalTicks`.
 */
export function resolvePunchWindow(session: TimelineSession): {
  enabled: boolean;
  startTick: number;
  endTick: number;
} {
  const total = Math.max(TICKS_PER_BAR, Math.round(session.totalTicks));
  const rawStart =
    typeof session.punchInTick === 'number' && Number.isFinite(session.punchInTick)
      ? Math.max(0, Math.round(session.punchInTick))
      : 0;
  const rawEnd =
    typeof session.punchOutTick === 'number' && Number.isFinite(session.punchOutTick)
      ? Math.round(session.punchOutTick)
      : Math.min(total, rawStart + TICKS_PER_BAR * 4);

  const startTick = Math.min(Math.max(0, total - TICKS_PER_QUARTER), rawStart);
  const endTick = Math.min(total, Math.max(startTick + TICKS_PER_QUARTER, rawEnd));
  const enabled = Boolean(session.punchInEnabled) && endTick > startTick;
  return { enabled, startTick, endTick };
}

export function isTickInsidePunchRange(tick: number, session: TimelineSession): boolean {
  const punch = resolvePunchWindow(session);
  if (!punch.enabled) return true;
  return tick >= punch.startTick && tick < punch.endTick;
}

export function setTimelinePunchRange(
  session: TimelineSession,
  patch: { enabled?: boolean; startTick?: number; endTick?: number }
): TimelineSession {
  const total = Math.max(TICKS_PER_BAR, Math.round(session.totalTicks));
  const current = resolvePunchWindow(session);
  const nextStart =
    patch.startTick !== undefined
      ? Math.max(0, Math.min(total - TICKS_PER_QUARTER, Math.round(patch.startTick)))
      : current.startTick;
  const rawEnd =
    patch.endTick !== undefined ? Math.round(patch.endTick) : current.endTick;
  const nextEnd = Math.max(nextStart + TICKS_PER_QUARTER, Math.min(total, rawEnd));
  const nextEnabled = patch.enabled !== undefined ? patch.enabled : Boolean(session.punchInEnabled);

  return {
    ...session,
    punchInEnabled: nextEnabled,
    punchInTick: nextStart,
    punchOutTick: nextEnd,
  };
}

/**
 * Add a new Audio Track to the multitrack timeline.
 *
 * CRITICAL SAFETY CONTRACT (Release 3 · Audio Tracks):
 * Monitoring is ALWAYS OFF by default (`monitor: false`) to prevent microphone/speaker feedback!
 */
export function addAudioTrack(
  session: TimelineSession,
  options: {
    id?: string;
    name?: string;
    color?: PadAccentColor;
    inputDeviceId?: string;
    latencyOffsetMs?: number;
  } = {}
): { session: TimelineSession; track: TimelineTrack } {
  const existingAudioCount = session.tracks.filter((t) => t.kind === 'audio').length;
  const track: TimelineTrack = {
    id: options.id ?? createUniqueId('trk-audio'),
    name: options.name ?? `Vocal / Audio ${existingAudioCount + 1}`,
    kind: 'audio',
    color: options.color ?? 'violet',
    inputSource: 'audio',
    armed: true,
    monitor: false, // Monitoring OFF by default to prevent feedback loops
    muted: false,
    solo: false,
    gain: 0.95,
    pan: 0,
    reverbSend: 0.18,
    delaySend: 0.08,
    instrument: 'audio',
    midiChannel: 0,
    midiProgram: 0,
    audioInputDeviceId: options.inputDeviceId ?? '',
    latencyOffsetMs: clampLatencyMs(options.latencyOffsetMs ?? DEFAULT_RECORDING_LATENCY_MS),
    takeLanes: [],
    compRegions: [],
    takeLanesExpanded: true,
  };

  return {
    session: {
      ...session,
      tracks: [...session.tracks, track],
    },
    track,
  };
}

/**
 * Normalize & merge adjacent non-overlapping comp regions pointing to the same takeId.
 */
function normalizeCompRegions(regions: AudioCompRegion[]): AudioCompRegion[] {
  const valid = regions
    .filter((r) => r.endTick > r.startTick)
    .map((r) => ({
      ...r,
      startTick: Math.max(0, Math.round(r.startTick)),
      endTick: Math.max(0, Math.round(r.endTick)),
    }))
    .sort((a, b) => a.startTick - b.startTick || a.endTick - b.endTick);

  const merged: AudioCompRegion[] = [];
  for (const r of valid) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.takeId === r.takeId &&
      prev.endTick === r.startTick &&
      (prev.gain ?? 1) === (r.gain ?? 1) &&
      Boolean(prev.muted) === Boolean(r.muted)
    ) {
      prev.endTick = r.endTick;
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

/**
 * Re-materialize composite audio `TimelineClip`s for a track from its `compRegions` + `takeLanes`,
 * so timeline lanes, waveform rendering, and exports stay in lockstep with phrase comping.
 */
export function syncAudioTrackClipsFromComp(
  session: TimelineSession,
  track: TimelineTrack
): TimelineSession {
  const takes = track.takeLanes ?? [];
  const takeById = new Map<string, AudioTakeLane>(takes.map((t) => [t.id, t]));
  const compRegions = normalizeCompRegions(track.compRegions ?? []);

  const generatedClips: TimelineClip[] = [];
  for (const region of compRegions) {
    const take = takeById.get(region.takeId);
    if (!take) continue;

    const lengthTicks = Math.max(1, region.endTick - region.startTick);
    const offsetTicks = Math.max(0, region.startTick - take.startTick);
    const audioOffsetSec = ticksToSeconds(offsetTicks, session.bpm);
    const playDurSec = Math.min(
      Math.max(0.02, take.durationSec - audioOffsetSec),
      ticksToSeconds(lengthTicks, session.bpm)
    );

    const loopEdit = take.loopEdit;
    const useFrozenPeaks = Boolean(
      loopEdit && loopEdit.enabled && !loopEdit.bypass && loopEdit.frozen && loopEdit.frozenWaveformPeaks?.length
    );

    // Slice the take's waveform peaks proportional to this comp phrase
    const fullLen = Math.max(1, take.lengthTicks);
    const startRatio = Math.max(0, Math.min(1, offsetTicks / fullLen));
    const endRatio = Math.max(startRatio, Math.min(1, (offsetTicks + lengthTicks) / fullLen));
    const srcPeaks = useFrozenPeaks ? (loopEdit!.frozenWaveformPeaks ?? []) : (take.waveformPeaks ?? []);
    let phrasePeaks: number[] = [];
    if (srcPeaks.length > 0) {
      const i0 = Math.floor(startRatio * srcPeaks.length);
      const i1 = Math.max(i0 + 1, Math.min(srcPeaks.length, Math.ceil(endRatio * srcPeaks.length)));
      phrasePeaks = srcPeaks.slice(i0, i1);
    }

    generatedClips.push({
      id: `aclip-${region.id}`,
      trackId: track.id,
      name: take.name,
      clipType: 'audio',
      sourceRevision: 1,
      startTick: region.startTick,
      sourceOffsetTicks: offsetTicks,
      lengthTicks,
      gain: region.gain ?? 1,
      muted: Boolean(region.muted || take.muted),
      loop: Boolean(loopEdit && loopEdit.enabled && !loopEdit.bypass && loopEdit.loopRepeats > 1),
      loopLengthTicks:
        loopEdit && loopEdit.enabled && !loopEdit.bypass
          ? Math.max(1, Math.round(loopEdit.barsCount)) * TICKS_PER_BAR
          : lengthTicks,
      quantizeGridTicks: 0,
      instrument: 'audio',
      audioAssetId: take.audioAssetId,
      audioOffsetSec,
      audioDurationSec: playDurSec,
      waveformPeaks: phrasePeaks,
      sourceTakeId: take.id,
      ...(loopEdit ? { loopEdit: { ...loopEdit, transientMarkersSec: [...loopEdit.transientMarkersSec] } } : {}),
      notes: [],
    });
  }

  const otherClips = session.clips.filter((c) => c.trackId !== track.id);
  const nextClips = [...otherClips, ...generatedClips];
  let maxEnd = session.totalTicks;
  for (const c of generatedClips) {
    maxEnd = Math.max(maxEnd, c.startTick + c.lengthTicks);
  }
  const roundedTotal = Math.max(TICKS_PER_BAR, Math.ceil(maxEnd / TICKS_PER_BAR) * TICKS_PER_BAR);

  return {
    ...session,
    totalTicks: roundedTotal,
    tracks: session.tracks.map((t) =>
      t.id === track.id ? { ...track, compRegions } : t
    ),
    clips: nextClips,
  };
}

/**
 * Carve `[startTick, endTick)` out of existing comp regions and insert `takeId` for that range.
 * All existing takes remain intact in `track.takeLanes` so any phrase replacement is 100% reversible.
 */
function overlayCompRange(
  existing: AudioCompRegion[],
  takeId: string,
  startTick: number,
  endTick: number
): AudioCompRegion[] {
  const s = Math.max(0, Math.round(startTick));
  const e = Math.max(s + 1, Math.round(endTick));
  const next: AudioCompRegion[] = [];

  for (const r of existing) {
    if (r.endTick <= s || r.startTick >= e) {
      // Disjoint
      next.push({ ...r });
      continue;
    }
    // Left remainder before [s, e)
    if (r.startTick < s) {
      next.push({
        ...r,
        id: createUniqueId('comp'),
        endTick: s,
      });
    }
    // Right remainder after [s, e)
    if (r.endTick > e) {
      next.push({
        ...r,
        id: createUniqueId('comp'),
        startTick: e,
      });
    }
  }

  next.push({
    id: createUniqueId('comp'),
    takeId,
    startTick: s,
    endTick: e,
    gain: 1,
    muted: false,
  });

  return normalizeCompRegions(next);
}

/**
 * Append a new recorded or imported Audio Take Lane onto an audio track.
 * Preserves all prior take lanes intact and activates the new take over its recorded range.
 */
export function appendAudioTakeToTrack(
  session: TimelineSession,
  trackId: string,
  input: {
    id?: string;
    name?: string;
    audioAssetId: string;
    recordedAt?: string;
    startTick: number;
    lengthTicks: number;
    durationSec: number;
    sampleRate: number;
    channels: number;
    latencyCompMs: number;
    waveformPeaks: number[];
  }
): { session: TimelineSession; take: AudioTakeLane } {
  const track = session.tracks.find((t) => t.id === trackId);
  if (!track) {
    throw new Error(`Audio track "${trackId}" not found.`);
  }
  const existingTakes = track.takeLanes ?? [];
  const takeNumber = existingTakes.length + 1;
  const startTick = Math.max(0, Math.round(input.startTick));
  const lengthTicks = Math.max(TICKS_PER_QUARTER, Math.round(input.lengthTicks));

  const take: AudioTakeLane = {
    id: input.id ?? createUniqueId('atake'),
    name: input.name ?? `Take ${takeNumber}`,
    audioAssetId: input.audioAssetId,
    recordedAt: input.recordedAt ?? new Date().toISOString(),
    startTick,
    lengthTicks,
    durationSec: Math.max(0.05, input.durationSec),
    sampleRate: Math.max(8000, Math.round(input.sampleRate)),
    channels: Math.max(1, Math.min(2, Math.round(input.channels))),
    latencyCompMs: clampLatencyMs(input.latencyCompMs),
    waveformPeaks: input.waveformPeaks.slice(0, 256),
    muted: false,
  };

  const nextTakeLanes = [...existingTakes, take];
  const nextCompRegions = overlayCompRange(
    track.compRegions ?? [],
    take.id,
    take.startTick,
    take.startTick + take.lengthTicks
  );

  const updatedTrack: TimelineTrack = {
    ...track,
    takeLanes: nextTakeLanes,
    compRegions: nextCompRegions,
    takeLanesExpanded: true,
  };

  return {
    session: syncAudioTrackClipsFromComp(session, updatedTrack),
    take,
  };
}

/**
 * Non-destructive phrase comping: assign `[startTick, endTick)` to `takeId`
 * (clamped to the take's valid covered span). Surrounding phrases and all source
 * audio takes stay untouched and immediately reversible.
 */
export function selectTakeForCompRange(
  session: TimelineSession,
  trackId: string,
  takeId: string,
  startTick: number,
  endTick: number
): TimelineSession {
  const track = session.tracks.find((t) => t.id === trackId);
  if (!track || !track.takeLanes) return session;
  const take = track.takeLanes.find((tk) => tk.id === takeId);
  if (!take) return session;

  const takeEnd = take.startTick + take.lengthTicks;
  const clampedStart = Math.max(take.startTick, Math.round(startTick));
  const clampedEnd = Math.min(takeEnd, Math.round(endTick));
  if (clampedEnd <= clampedStart) return session;

  const nextCompRegions = overlayCompRange(
    track.compRegions ?? [],
    take.id,
    clampedStart,
    clampedEnd
  );

  return syncAudioTrackClipsFromComp(session, {
    ...track,
    compRegions: nextCompRegions,
  });
}

/**
 * Promote an entire take lane to be the active comp across its full span (1-click reversible).
 */
export function promoteTakeToFullComp(
  session: TimelineSession,
  trackId: string,
  takeId: string
): TimelineSession {
  const track = session.tracks.find((t) => t.id === trackId);
  if (!track || !track.takeLanes) return session;
  const take = track.takeLanes.find((tk) => tk.id === takeId);
  if (!take) return session;
  return selectTakeForCompRange(session, trackId, takeId, take.startTick, take.startTick + take.lengthTicks);
}

/**
 * Split any active comp region crossing `splitTick` into two independent phrases
 * without changing audible playback until one phrase is reassigned.
 */
export function splitCompRegionAtTick(
  session: TimelineSession,
  trackId: string,
  splitTick: number
): TimelineSession {
  const track = session.tracks.find((t) => t.id === trackId);
  if (!track || !track.compRegions) return session;
  const s = Math.max(0, Math.round(splitTick));

  let didSplit = false;
  const nextRegions: AudioCompRegion[] = [];
  for (const r of track.compRegions) {
    if (s > r.startTick && s < r.endTick) {
      didSplit = true;
      nextRegions.push({ ...r, id: createUniqueId('comp'), endTick: s });
      nextRegions.push({ ...r, id: createUniqueId('comp'), startTick: s });
    } else {
      nextRegions.push(r);
    }
  }
  if (!didSplit) return session;

  // Preserve explicit split boundary (do not re-merge same takeId across the split)
  const updatedTrack: TimelineTrack = { ...track, compRegions: nextRegions };
  return {
    ...session,
    tracks: session.tracks.map((t) => (t.id === trackId ? updatedTrack : t)),
  };
}

/**
 * Remove a take lane from an audio track and cleanly fall back any comp regions
 * that referenced it to the latest remaining take covering that range (if any).
 */
export function removeAudioTakeLane(
  session: TimelineSession,
  trackId: string,
  takeId: string
): TimelineSession {
  const track = session.tracks.find((t) => t.id === trackId);
  if (!track || !track.takeLanes) return session;

  const remainingTakes = track.takeLanes.filter((tk) => tk.id !== takeId);
  const nextRegions: AudioCompRegion[] = [];

  for (const r of track.compRegions ?? []) {
    if (r.takeId !== takeId) {
      nextRegions.push(r);
      continue;
    }
    // Attempt fallback to the most recent remaining take overlapping this region
    const fallback = [...remainingTakes]
      .reverse()
      .find((tk) => tk.startTick < r.endTick && tk.startTick + tk.lengthTicks > r.startTick);
    if (fallback) {
      const s = Math.max(r.startTick, fallback.startTick);
      const e = Math.min(r.endTick, fallback.startTick + fallback.lengthTicks);
      if (e > s) {
        nextRegions.push({
          ...r,
          id: createUniqueId('comp'),
          takeId: fallback.id,
          startTick: s,
          endTick: e,
        });
      }
    }
  }

  return syncAudioTrackClipsFromComp(session, {
    ...track,
    takeLanes: remainingTakes,
    compRegions: normalizeCompRegions(nextRegions),
  });
}

/**
 * Collect every `audioAssetId` referenced by audio tracks (all take lanes & audio clips)
 * so project serialization and IndexedDB pruning preserve every recorded take non-destructively.
 */
export function collectReferencedTimelineAudioIds(
  session: TimelineSession | null | undefined
): Set<string> {
  const ids = new Set<string>();
  if (!session) return ids;
  for (const track of session.tracks) {
    if (track.takeLanes) {
      for (const take of track.takeLanes) {
        if (typeof take.audioAssetId === 'string' && take.audioAssetId) {
          ids.add(take.audioAssetId);
        }
        if (
          typeof take.loopEdit?.frozenAudioAssetId === 'string' &&
          take.loopEdit.frozenAudioAssetId
        ) {
          ids.add(take.loopEdit.frozenAudioAssetId);
        }
      }
    }
  }
  for (const clip of session.clips) {
    if (typeof clip.audioAssetId === 'string' && clip.audioAssetId) {
      ids.add(clip.audioAssetId);
    }
    if (
      typeof clip.loopEdit?.frozenAudioAssetId === 'string' &&
      clip.loopEdit.frozenAudioAssetId
    ) {
      ids.add(clip.loopEdit.frozenAudioAssetId);
    }
  }
  return ids;
}

/**
 * Collect audio playback slices that should be triggered during the lookahead scheduling
 * window `[fromTick, toTick)`.
 *
 * A slice triggers when:
 * - Its clip/comp region starts inside `[fromTick, toTick)`, OR
 * - `isWindowStartBoundary === true` (initial play, seek, loop wrap, or live-edit resync)
 *   and the region is already sounding across `fromTick` — in which case it begins immediately
 *   at `fromTick` with exact mid-phrase `audioOffsetSec`!
 */
export function collectAudioPlaybackSlicesInWindow(
  session: TimelineSession,
  fromTick: number,
  toTick: number,
  bpm: number,
  automationLanes: AutomationLane[] = [],
  automationEnabled = true,
  isWindowStartBoundary = false
): ScheduledAudioSliceEvent[] {
  const start = Math.max(0, Math.round(fromTick));
  const end = Math.max(start, Math.round(toTick));
  if (end <= start) return [];

  const activeBpm = Math.max(40, Math.min(240, bpm || session.bpm));
  const mixByTrackId = resolveEffectiveTrackMixMap(session, start, automationLanes, automationEnabled);
  const trackById = new Map<string, TimelineTrack>(session.tracks.map((t) => [t.id, t]));
  const slices: ScheduledAudioSliceEvent[] = [];

  for (const clip of session.clips) {
    if (clip.clipType !== 'audio' || !clip.audioAssetId || clip.muted) continue;
    const track = trackById.get(clip.trackId);
    const mix = mixByTrackId.get(clip.trackId);
    if (!track || !mix || !mix.audible || mix.gain <= 0) continue;

    const clipStart = clip.startTick;
    const clipEnd = clip.startTick + clip.lengthTicks;
    if (clipEnd <= start || clipStart >= end) continue;

    const loopEdit = clip.loopEdit;
    const loopActive = Boolean(loopEdit && loopEdit.enabled && !loopEdit.bypass);

    if (loopActive && loopEdit) {
      // Bar-locked repeat scheduling: every loop cycle anchors cleanly to exact
      // `clipStart + cycleIdx * cycleTicks` so a 4-bar loop tracks target tempo with ZERO cumulative drift.
      const cycleTicks = Math.max(TICKS_PER_BAR, Math.round(loopEdit.barsCount || 4) * TICKS_PER_BAR);
      const firstCycleIdx = Math.max(0, Math.floor((start - clipStart) / cycleTicks));
      const lastCycleIdx = Math.max(firstCycleIdx, Math.floor((Math.min(end, clipEnd) - 1 - clipStart) / cycleTicks));

      const stretchRatio =
        loopEdit.followProjectTempo && loopEdit.stretchMode !== 'off'
          ? Math.max(0.25, Math.min(4.0, activeBpm / Math.max(40, Math.min(240, loopEdit.sourceBpm || activeBpm))))
          : 1.0;

      const useFrozen = Boolean(
        loopEdit.frozen &&
          loopEdit.frozenAudioAssetId &&
          Math.abs((loopEdit.frozenAtBpm ?? activeBpm) - activeBpm) < 0.05
      );

      for (let cycleIdx = firstCycleIdx; cycleIdx <= lastCycleIdx; cycleIdx++) {
        const cycleStart = clipStart + cycleIdx * cycleTicks;
        const cycleEnd = Math.min(clipEnd, cycleStart + cycleTicks);
        if (cycleEnd <= start || cycleStart >= end) continue;

        const startsInWindow = cycleStart >= start && cycleStart < end;
        const midCycleResume = isWindowStartBoundary && cycleStart < start && cycleEnd > start;
        if (!startsInWindow && !midCycleResume) continue;

        const triggerTick = startsInWindow ? cycleStart : start;
        const deltaTicksIntoCycle = triggerTick - cycleStart;
        const remainingCycleTicks = cycleEnd - triggerTick;
        if (remainingCycleTicks <= 0) continue;

        if (useFrozen && loopEdit.frozenAudioAssetId) {
          const offsetSec = ticksToSeconds(deltaTicksIntoCycle, activeBpm);
          const frozenDur = Math.max(
            0.02,
            (loopEdit.frozenDurationSec ?? ticksToSeconds(cycleTicks, activeBpm)) - offsetSec
          );
          const playDurationSec = Math.min(frozenDur, ticksToSeconds(remainingCycleTicks, activeBpm));
          if (playDurationSec < 0.015) continue;

          slices.push({
            id: `aslice:${clip.id}:c${cycleIdx}:${triggerTick}`,
            trackId: track.id,
            clipId: clip.id,
            takeId: clip.sourceTakeId,
            audioAssetId: loopEdit.frozenAudioAssetId,
            startTick: triggerTick,
            durationTicks: remainingCycleTicks,
            audioOffsetSec: offsetSec,
            playDurationSec,
            clipGain: Math.max(0, Math.min(1.5, clip.gain)),
            trackGain: mix.gain,
            trackPan: mix.pan,
            playbackRate: 1.0,
            fadeInSec: 0.004,
            fadeOutSec: 0.004,
            isFrozen: true,
            isBypassed: false,
          });
        } else {
          const trimStart = Math.max(0, loopEdit.trimStartSec ?? 0);
          const trimEnd = Math.max(trimStart + 0.05, loopEdit.trimEndSec ?? clip.audioDurationSec ?? 1);
          const extraOutputSec = ticksToSeconds(deltaTicksIntoCycle, activeBpm);
          const sourceOffsetSec = trimStart + extraOutputSec * stretchRatio;
          const remainingSourceSec = Math.max(0, trimEnd - sourceOffsetSec);
          if (remainingSourceSec <= 0.01) continue;

          const maxOutputSec = remainingSourceSec / stretchRatio;
          const playDurationSec = Math.min(maxOutputSec, ticksToSeconds(remainingCycleTicks, activeBpm));
          if (playDurationSec < 0.015) continue;

          slices.push({
            id: `aslice:${clip.id}:c${cycleIdx}:${triggerTick}`,
            trackId: track.id,
            clipId: clip.id,
            takeId: clip.sourceTakeId,
            audioAssetId: clip.audioAssetId,
            startTick: triggerTick,
            durationTicks: remainingCycleTicks,
            audioOffsetSec: sourceOffsetSec,
            playDurationSec,
            clipGain: Math.max(0, Math.min(1.5, clip.gain)),
            trackGain: mix.gain,
            trackPan: mix.pan,
            playbackRate: stretchRatio,
            fadeInSec: deltaTicksIntoCycle === 0 ? Math.max(0.003, loopEdit.fadeInSec ?? 0.005) : 0.004,
            fadeOutSec: Math.max(0.003, loopEdit.fadeOutSec ?? 0.008),
            isFrozen: false,
            isBypassed: false,
          });
        }
      }
      continue;
    }

    const startsInWindow = clipStart >= start && clipStart < end;
    const midClipResume = isWindowStartBoundary && clipStart < start && clipEnd > start;
    if (!startsInWindow && !midClipResume) continue;

    const triggerTick = startsInWindow ? clipStart : start;
    const deltaTicksIntoClip = triggerTick - clipStart;
    const remainingTicks = clipEnd - triggerTick;
    if (remainingTicks <= 0) continue;

    const baseOffsetSec = Math.max(0, clip.audioOffsetSec ?? 0);
    const extraOffsetSec = ticksToSeconds(deltaTicksIntoClip, activeBpm);
    const audioOffsetSec = baseOffsetSec + extraOffsetSec;

    const maxClipDurSec =
      typeof clip.audioDurationSec === 'number' && clip.audioDurationSec > 0
        ? Math.max(0.02, clip.audioDurationSec - extraOffsetSec)
        : ticksToSeconds(remainingTicks, activeBpm);
    const playDurationSec = Math.min(maxClipDurSec, ticksToSeconds(remainingTicks, activeBpm));
    if (playDurationSec < 0.015) continue;

    slices.push({
      id: `aslice:${clip.id}:${triggerTick}`,
      trackId: track.id,
      clipId: clip.id,
      takeId: clip.sourceTakeId,
      audioAssetId: clip.audioAssetId,
      startTick: triggerTick,
      durationTicks: remainingTicks,
      audioOffsetSec,
      playDurationSec,
      clipGain: Math.max(0, Math.min(1.5, clip.gain)),
      trackGain: mix.gain,
      trackPan: mix.pan,
      playbackRate: 1.0,
      fadeInSec: 0.006,
      fadeOutSec: 0.006,
      isFrozen: false,
      isBypassed: Boolean(loopEdit?.bypass),
    });
  }

  slices.sort((a, b) => a.startTick - b.startTick || a.trackId.localeCompare(b.trackId));
  return slices;
}

/**
 * Synthesize a clean, musical vocal-formant test phrase (distinct timbre/melody per take index)
 * so musicians without a hardware microphone (or in mic-denied environments) can still test
 * latency calibration, multi-take recording, phrase comping, playback, and project reload.
 */
export function synthesizeVocalTestPhrase(
  sampleRate = 44100,
  durationSec = 4,
  takeVariant = 1
): { sampleRate: number; channels: Float32Array[] } {
  const safeRate = Math.max(16000, Math.min(96000, Math.round(sampleRate)));
  const frames = Math.max(safeRate, Math.round(Math.max(0.5, durationSec) * safeRate));
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);

  // Distinct vocal-like melody contours per take variant so phrase comping is clearly audible & visible
  const melodies: number[][] = [
    [220, 261.63, 293.66, 329.63, 293.66, 261.63, 246.94, 220], // Take 1: warm A minor contour
    [329.63, 392.0, 440.0, 392.0, 349.23, 329.63, 293.66, 329.63], // Take 2: higher chorus harmony
    [261.63, 329.63, 392.0, 440.0, 493.88, 440.0, 392.0, 329.63], // Take 3: soaring ad-lib
  ];
  const notes = melodies[(Math.max(1, takeVariant) - 1) % melodies.length];
  const phraseFrames = Math.floor(frames / notes.length);

  for (let i = 0; i < frames; i++) {
    const t = i / safeRate;
    const segIdx = Math.min(notes.length - 1, Math.floor(i / Math.max(1, phraseFrames)));
    const localIdx = i - segIdx * phraseFrames;
    const localNorm = localIdx / Math.max(1, phraseFrames);

    // Expressive vocal syllable envelope (gentle breath gap between syllables)
    const attack = Math.min(1, localNorm / 0.08);
    const release = localNorm > 0.82 ? Math.max(0, (1 - localNorm) / 0.18) : 1;
    const env = attack * release * (0.65 + 0.35 * Math.sin(localNorm * Math.PI));

    const f0 = notes[segIdx] * (1 + 0.008 * Math.sin(2 * Math.PI * 5.2 * t));
    // Warm vowel-like harmonic stack (fundamental + 2nd + formant 3rd/4th)
    const sample =
      env *
      (0.32 * Math.sin(2 * Math.PI * f0 * t) +
        0.18 * Math.sin(2 * Math.PI * f0 * 2 * t + 0.3) +
        0.11 * Math.sin(2 * Math.PI * f0 * 3 * t) +
        0.05 * Math.sin(2 * Math.PI * f0 * 4 * t));

    left[i] = sample * (0.94 + 0.06 * Math.sin(2 * Math.PI * 0.4 * t));
    right[i] = sample * (0.94 - 0.06 * Math.sin(2 * Math.PI * 0.4 * t));
  }

  return { sampleRate: safeRate, channels: [left, right] };
}
