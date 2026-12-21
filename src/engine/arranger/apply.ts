import type { PadAccentColor } from '../sequencerLogic';
import type { TimelineClip, TimelineSession, TimelineTrack } from '../timeline/model';
import { ARRANGER_TICKS_PER_BAR, DRUM_CHANNEL, ROLE_SPECS, selectionLength, type ArrangerDraft } from './types';
import { validateDraft } from './validate';

/**
 * Stable fingerprint of a timeline session, used as the draft's base revision.
 * Any edit to tracks, clips, tempo or markers changes it.
 */
export function sessionFingerprint(session: TimelineSession | null): string {
  if (!session) return 'none';
  const text = JSON.stringify(session);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${session.id}:${text.length}:${(h >>> 0).toString(16)}`;
}

/** Why a draft no longer fits the project, or null when it is still current. */
export function draftStaleReason(
  draft: ArrangerDraft,
  session: TimelineSession | null,
  projectBpm?: number
): string | null {
  const ctx = draft.context;
  if ((session?.id ?? null) !== ctx.sessionId) return 'The timeline was replaced (New or Load).';
  if (session && session.bpm !== ctx.bpm) return 'The tempo changed.';
  // With no timeline yet, the project tempo is the only tempo to compare against.
  if (projectBpm !== undefined && projectBpm !== ctx.bpm) return 'The tempo changed.';
  if (sessionFingerprint(session) !== ctx.baseRevision) return 'The timeline was edited after the draft was made.';
  return null;
}

/**
 * Pick one free zero-based MIDI channel per part, lowest first, never channel 9.
 * Throws when there are not enough channels for the whole draft.
 */
export function allocateChannels(session: TimelineSession | null, count: number): number[] {
  const used = new Set((session?.tracks ?? []).map((t) => t.midiChannel));
  const out: number[] = [];
  for (let ch = 0; ch < 16 && out.length < count; ch++) {
    if (ch === DRUM_CHANNEL || used.has(ch)) continue;
    out.push(ch);
  }
  if (out.length < count) {
    throw new Error(`Not enough free MIDI channels: need ${count}, found ${out.length}.`);
  }
  return out;
}

export interface ApplyOptions {
  makeId?: (prefix: string) => string;
}

export interface ApplyResult {
  session: TimelineSession;
  trackIds: string[];
  clipIds: string[];
}

const COLORS: PadAccentColor[] = ['sky', 'violet', 'emerald', 'amber'];

let idCounter = 0;
function defaultMakeId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

function emptySession(bpm: number, makeId: (p: string) => string): TimelineSession {
  return {
    id: makeId('tl'),
    name: 'Arrangement',
    sourceType: 'custom',
    bpm,
    swing: 0,
    totalTicks: ARRANGER_TICKS_PER_BAR,
    tracks: [],
    clips: [],
    sectionMarkers: [],
  };
}

/**
 * Turn a validated draft into ordinary tracks and clips. Pure: never mutates
 * `session`. Validates and allocates everything first, so it either returns a
 * complete new session or throws without any partial result.
 */
export function applyDraft(
  session: TimelineSession | null,
  draft: ArrangerDraft,
  options: ApplyOptions = {}
): ApplyResult {
  const check = validateDraft(draft, session);
  if (!check.ok) throw new Error(check.errors.join(' '));
  const stale = draftStaleReason(draft, session);
  if (stale) throw new Error(`Draft is out of date: ${stale}`);

  const makeId = options.makeId ?? defaultMakeId;
  const base = session ?? emptySession(draft.context.bpm, makeId);
  const channels = allocateChannels(base, draft.parts.length);
  const { startTick, endTickExclusive } = draft.context.selection;
  const len = selectionLength(draft.context.selection);

  const tracks: TimelineTrack[] = [];
  const clips: TimelineClip[] = [];
  draft.parts.forEach((part, i) => {
    const spec = ROLE_SPECS[part.role];
    const channel = channels[i];
    const trackId = makeId('trk');
    const clipId = makeId('clip');
    tracks.push({
      id: trackId,
      name: spec.label,
      kind: part.role === 'cello' ? 'bass' : 'keys',
      color: COLORS[i % COLORS.length],
      inputSource: 'none',
      armed: false,
      monitor: false,
      muted: false,
      solo: false,
      gain: 1,
      pan: 0,
      reverbSend: 0.15,
      delaySend: 0,
      instrument: spec.previewInstrument,
      midiChannel: channel,
      midiProgram: spec.midiProgram,
    });
    clips.push({
      id: clipId,
      trackId,
      name: `${spec.label} (Arranger)`,
      clipType: 'midi',
      sourceRevision: 0,
      startTick,
      sourceOffsetTicks: 0,
      lengthTicks: len,
      gain: 1,
      muted: false,
      loop: false,
      loopLengthTicks: len,
      quantizeGridTicks: 0,
      notes: part.notes.map((n, j) => ({
        id: `${clipId}-n${j}`,
        midi: n.midi,
        rawStartTick: n.startTick,
        startTick: n.startTick,
        durationTicks: n.durationTicks,
        velocity: n.velocity,
        channel,
      })),
    });
  });

  return {
    session: {
      ...base,
      totalTicks: Math.max(base.totalTicks, endTickExclusive),
      tracks: [...base.tracks, ...tracks],
      clips: [...base.clips, ...clips],
    },
    trackIds: tracks.map((t) => t.id),
    clipIds: clips.map((c) => c.id),
  };
}
