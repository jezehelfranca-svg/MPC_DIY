/**
 * AI Arranger — Package 2: resolve what the musician selected into either an
 * audio slice to transcribe or existing MIDI notes, with one exact placement.
 *
 * Placement rule: everything is converted to project ticks exactly once, then
 * to ticks relative to the selection start exactly once. Leading silence inside
 * the selection is kept as a rest.
 */
import type { TimelineClip, TimelineSession } from '../timeline/model';
import { expandClipNotesToGlobal } from '../timeline/operations';
import { ARRANGER_PPQ, selectionLength, type ArrangerSelection, type DraftNote } from './types';

/** Quick-path limits shared with Quick Extract. */
export const MELODY_MAX_SECONDS = 60;
export const MELODY_MAX_NOTES = 512;

export type MelodySource =
  | { kind: 'take'; trackId: string; takeId: string }
  | { kind: 'audioClip'; clipId: string }
  | { kind: 'pad'; padId: string; label: string; startNorm?: number; endNorm?: number; reverse?: boolean }
  | { kind: 'midiClip'; clipId: string };

export interface AudioSlice {
  /** Where to read audio: a timeline asset, or a pad's sample buffer. */
  from:
    | { kind: 'asset'; audioAssetId: string }
    /** Pad trim points (0..1 of the buffer); slice seconds count from `startNorm`. */
    | { kind: 'pad'; padId: string; startNorm: number; endNorm: number };
  label: string;
  /** Seconds into the source audio where the slice begins and ends. */
  sourceStartSec: number;
  sourceEndSec: number;
  /** Project tick that sample `sourceStartSec` sounds at. */
  projectStartTick: number;
}

export type ResolveResult =
  | { ok: true; kind: 'audio'; slice: AudioSlice }
  | { ok: true; kind: 'midi'; notes: DraftNote[]; label: string }
  | { ok: false; reason: string };

export function ticksToSec(ticks: number, bpm: number): number {
  return (ticks * 60) / (bpm * ARRANGER_PPQ);
}

export function secToTicks(sec: number, bpm: number): number {
  return Math.round((sec * bpm * ARRANGER_PPQ) / 60);
}

/** Limits are checked before anything is cut, so nothing is dropped silently. */
export function checkSliceLimits(slice: AudioSlice): string | null {
  const dur = slice.sourceEndSec - slice.sourceStartSec;
  if (!(dur > 0)) return 'The selected range has no audio from this source.';
  if (dur > MELODY_MAX_SECONDS) {
    return `The selection holds ${dur.toFixed(1)} s of audio; the limit is ${MELODY_MAX_SECONDS} s. Choose a shorter range.`;
  }
  return null;
}

function overlap(sel: ArrangerSelection, start: number, end: number): [number, number] | null {
  const a = Math.max(sel.startTick, start);
  const b = Math.min(sel.endTickExclusive, end);
  return b > a ? [a, b] : null;
}

function loopEditActive(x: { loopEdit?: TimelineClip['loopEdit'] }): boolean {
  return !!x.loopEdit && x.loopEdit.enabled && !x.loopEdit.bypass;
}

function stretchedReason(clipOrTake: { loopEdit?: TimelineClip['loopEdit'] }, lengthTicks: number): string | null {
  const le = clipOrTake.loopEdit;
  if (!le || !le.enabled || le.bypass) return null;
  // Playback restarts the audio every `barsCount` bars, so a clip longer than one cycle is a loop.
  const cycleTicks = Math.max(1, le.barsCount) * 1920;
  if (le.stretchMode !== 'off' || le.followProjectTempo || le.loopRepeats > 1 || le.frozen || lengthTicks > cycleTicks) {
    return 'This audio is time-stretched or looped. Bounce it to a new take first, then select that take.';
  }
  return null;
}

/**
 * Resolve a source against the selection. `bpm` is the timeline tempo (the
 * first release assumes one fixed tempo).
 */
export function resolveMelodySource(
  session: TimelineSession | null,
  source: MelodySource,
  selection: ArrangerSelection,
  bpm: number
): ResolveResult {
  if (source.kind === 'pad') {
    if (source.reverse) return { ok: false, reason: 'That pad plays reversed. Turn Reverse off or resample it first.' };
    const startNorm = Math.max(0, Math.min(1, source.startNorm ?? 0));
    const endNorm = Math.max(startNorm, Math.min(1, source.endNorm ?? 1));
    // A pad sample has no timeline position: its first sample lands on the
    // first downbeat of the selection, and only the part that fits is used.
    return {
      ok: true,
      kind: 'audio',
      slice: {
        from: { kind: 'pad', padId: source.padId, startNorm, endNorm },
        label: source.label,
        sourceStartSec: 0,
        sourceEndSec: ticksToSec(selectionLength(selection), bpm),
        projectStartTick: selection.startTick,
      },
    };
  }

  if (!session) return { ok: false, reason: 'There is no timeline yet.' };

  if (source.kind === 'midiClip') {
    const clip = session.clips.find((c) => c.id === source.clipId);
    if (!clip || clip.clipType === 'audio') return { ok: false, reason: 'That MIDI clip no longer exists.' };
    const notes: DraftNote[] = [];
    for (const n of expandClipNotesToGlobal(clip)) {
      const ov = overlap(selection, n.startTick, n.startTick + n.durationTicks);
      // Keep notes that start inside the range; a note held over from before stays out.
      if (!ov || n.startTick < selection.startTick) continue;
      notes.push({
        midi: n.midi,
        startTick: n.startTick - selection.startTick,
        durationTicks: ov[1] - n.startTick,
        velocity: Math.max(0.05, Math.min(1, n.velocity)),
      });
    }
    notes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
    return { ok: true, kind: 'midi', notes, label: clip.name };
  }

  if (source.kind === 'audioClip') {
    const clip = session.clips.find((c) => c.id === source.clipId);
    if (!clip || clip.clipType !== 'audio' || !clip.audioAssetId) {
      return { ok: false, reason: 'That audio clip no longer exists.' };
    }
    const why = stretchedReason(clip, clip.lengthTicks);
    if (why) return { ok: false, reason: why };
    const ov = overlap(selection, clip.startTick, clip.startTick + clip.lengthTicks);
    if (!ov) return { ok: false, reason: 'That clip is outside the selected bars.' };
    // Match playback: with active loop editing the trim start replaces the clip
    // offset; otherwise the clip plays `audioDurationSec` from `audioOffsetSec`.
    const editing = loopEditActive(clip);
    const offset = Math.max(0, clip.audioOffsetSec ?? 0);
    const base = editing ? trimStartOf(clip) : offset;
    const startSec = base + ticksToSec(ov[0] - clip.startTick, bpm);
    let endSec = base + ticksToSec(ov[1] - clip.startTick, bpm);
    const playable = clip.audioDurationSec && clip.audioDurationSec > 0 ? offset + clip.audioDurationSec : undefined;
    const limit = sourceEndLimit(clip, editing ? undefined : playable);
    if (limit !== null) endSec = Math.min(endSec, limit);
    return {
      ok: true,
      kind: 'audio',
      slice: { from: { kind: 'asset', audioAssetId: clip.audioAssetId }, label: clip.name, sourceStartSec: startSec, sourceEndSec: endSec, projectStartTick: ov[0] },
    };
  }

  // Recorded take: `startTick` already includes latency compensation.
  const track = session.tracks.find((t) => t.id === source.trackId);
  const take = track?.takeLanes?.find((l) => l.id === source.takeId);
  if (!track || !take) return { ok: false, reason: 'That take no longer exists.' };
  const why = stretchedReason(take, take.lengthTicks);
  if (why) return { ok: false, reason: why };
  const trimStart = trimStartOf(take);
  const ov = overlap(selection, take.startTick, take.startTick + take.lengthTicks);
  if (!ov) return { ok: false, reason: 'That take is outside the selected bars.' };
  const startSec = trimStart + ticksToSec(ov[0] - take.startTick, bpm);
  let endSec = trimStart + ticksToSec(ov[1] - take.startTick, bpm);
  const limit = sourceEndLimit(take, take.durationSec);
  if (limit !== null) endSec = Math.min(endSec, limit);
  return {
    ok: true,
    kind: 'audio',
    slice: { from: { kind: 'asset', audioAssetId: take.audioAssetId }, label: take.name, sourceStartSec: startSec, sourceEndSec: endSec, projectStartTick: ov[0] },
  };
}

function trimStartOf(x: { loopEdit?: TimelineClip['loopEdit'] }): number {
  const le = x.loopEdit;
  return le && le.enabled && !le.bypass ? Math.max(0, le.trimStartSec || 0) : 0;
}

function sourceEndLimit(x: { loopEdit?: TimelineClip['loopEdit'] }, durationSec: number | undefined): number | null {
  const le = x.loopEdit;
  const trimEnd = le && le.enabled && !le.bypass && le.trimEndSec > 0 ? le.trimEndSec : null;
  const dur = durationSec && durationSec > 0 ? durationSec : null;
  if (trimEnd !== null && dur !== null) return Math.min(trimEnd, dur);
  return trimEnd ?? dur;
}

/** One transcribed note, in beats from the start of the analysed slice. */
export interface BeatNote {
  pitch: number;
  startBeat: number;
  duration: number;
  velocity: number;
}

/**
 * Convert transcribed notes (beats from slice start) into draft notes relative
 * to the selection start. The slice offset is added once here and nowhere else.
 */
export function placeTranscribedNotes(
  notes: BeatNote[],
  slice: AudioSlice,
  selection: ArrangerSelection
): DraftNote[] {
  const len = selectionLength(selection);
  const offset = slice.projectStartTick - selection.startTick;
  const out: DraftNote[] = [];
  for (const n of notes) {
    if (![n.pitch, n.startBeat, n.duration, n.velocity].every(Number.isFinite)) continue;
    const start = offset + Math.round(n.startBeat * ARRANGER_PPQ);
    if (start < 0 || start >= len) continue;
    const dur = Math.min(len - start, Math.max(1, Math.round(n.duration * ARRANGER_PPQ)));
    out.push({
      midi: Math.round(n.pitch),
      startTick: start,
      durationTicks: dur,
      velocity: Math.max(0.05, Math.min(1, n.velocity)),
    });
  }
  out.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
  return out;
}
