import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ARRANGER_TICKS_PER_BAR,
  MELODY_MAX_NOTES,
  applyDraft,
  barsToSelection,
  buildQuartetFixtureDraft,
  buildQuartetFromMelody,
  checkSliceLimits,
  placeTranscribedNotes,
  resolveMelodySource,
  sessionFingerprint,
  draftStaleReason,
  makeRunContext,
  startDraftPreview,
  type ArrangerDraft,
  type ArrangerRole,
  type ArrangerSelection,
  type BarChord,
  type DraftNote,
  type MelodySource,
  type PreviewHandle,
} from '../engine/arranger';
import { createMelodyEditState, type MelodyEditState } from '../engine/arranger/melodyEdit';
import { readSlicePcm } from '../engine/arranger/slicePcm';
import { describeCloudPayload, transcribeCloud, transcribeLocal } from '../engine/arranger/transcribe';
import { mpcAudio } from '../engine/audioEngine';
import type { TimelineSession } from '../engine/timeline/model';

/** First release: exactly eight bars. */
export const ARRANGER_REQUIRED_BARS = 8;
/** Melody sources accept any whole-bar range up to this. */
export const ARRANGER_MAX_MELODY_BARS = 16;
export const TEMPLATE_SOURCE_KEY = 'template';

const TOO_MANY_NOTES = 'Too many notes for one pass — select fewer bars.';

export interface PadSourceOption {
  id: string;
  name: string;
  /** Pad trim points (0..1) and reverse flag, so the Arranger hears what the pad plays. */
  startNorm?: number;
  endNorm?: number;
  reverse?: boolean;
}

export interface ArrangerSourceOption {
  key: string;
  label: string;
  /** Null for the template demo. */
  source: MelodySource | null;
}

export interface ArrangerMelody {
  id: string;
  edit: MelodyEditState;
  selection: ArrangerSelection;
  /** Project state when transcription started; any change discards the melody. */
  revision: string;
  bpm: number;
}

/** Everything in the project that can provide a melody, template first. */
export function arrangerSourceOptions(
  session: TimelineSession | null,
  padSources: PadSourceOption[] = []
): ArrangerSourceOption[] {
  const out: ArrangerSourceOption[] = [{ key: TEMPLATE_SOURCE_KEY, label: 'Template melody (demo)', source: null }];
  for (const track of session?.tracks ?? []) {
    for (const take of track.takeLanes ?? []) {
      out.push({
        key: `take:${track.id}:${take.id}`,
        label: `Take: ${take.name} (${track.name})`,
        source: { kind: 'take', trackId: track.id, takeId: take.id },
      });
    }
  }
  for (const clip of session?.clips ?? []) {
    if (clip.clipType === 'audio') {
      out.push({ key: `audio:${clip.id}`, label: `Audio clip: ${clip.name}`, source: { kind: 'audioClip', clipId: clip.id } });
    } else if (!clip.name.endsWith('(Arranger)')) {
      out.push({ key: `midi:${clip.id}`, label: `MIDI clip: ${clip.name}`, source: { kind: 'midiClip', clipId: clip.id } });
    }
  }
  for (const pad of padSources) {
    out.push({ key: `pad:${pad.id}`, label: `Pad: ${pad.name}`, source: { kind: 'pad', padId: pad.id, label: pad.name, startNorm: pad.startNorm, endNorm: pad.endNorm, reverse: pad.reverse } });
  }
  return out;
}

interface Options {
  session: TimelineSession | null;
  bpm: number;
  padSources?: PadSourceOption[];
}

let runCounter = 0;
function newRunId(): string {
  runCounter += 1;
  return `run-${Date.now().toString(36)}-${runCounter.toString(36)}`;
}

/**
 * Arranger panel state. Lives only in React state: never in project history
 * or autosave. The draft becomes project data solely through `apply`.
 */
export function useArranger({ session, bpm, padSources }: Options) {
  const [firstBar, setFirstBar] = useState(9);
  const [lastBar, setLastBar] = useState(16);
  const [lockedRoles, setLockedRoles] = useState<ArrangerRole[]>([]);
  const [draft, setDraft] = useState<ArrangerDraft | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [playing, setPlaying] = useState<ArrangerRole[] | 'all' | null>(null);
  const [sourceKey, setSourceKey] = useState(TEMPLATE_SOURCE_KEY);
  const [cloud, setCloud] = useState(false);
  const [busy, setBusy] = useState(false);
  const [melody, setMelody] = useState<ArrangerMelody | null>(null);
  const [approved, setApproved] = useState<DraftNote[] | null>(null);
  const [arrangement, setArrangement] = useState<{ chords: BarChord[]; octaveShift: number } | null>(null);

  const sources = useMemo(() => arrangerSourceOptions(session, padSources), [session, padSources]);
  const selected = sources.find(o => o.key === sourceKey);
  const source = selected?.source ?? null;
  const isTemplate = sourceKey === TEMPLATE_SOURCE_KEY;

  // Current transcription run; a result is used only while its id is still here.
  const transcribeRun = useRef<{ id: string; revision: string; bpm: number } | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  const activeRunId = useRef<string | null>(null);
  const previewRef = useRef<PreviewHandle | null>(null);
  const previewTimer = useRef<number | undefined>(undefined);

  const stopPreview = useCallback(() => {
    window.clearTimeout(previewTimer.current);
    previewTimer.current = undefined;
    previewRef.current?.stop();
    previewRef.current = null;
    setPlaying(null);
  }, []);

  const toggleLock = useCallback((role: ArrangerRole) => {
    setLockedRoles(prev => (prev.includes(role) ? prev.filter(r => r !== role) : [...prev, role]));
  }, []);

  const clearDraft = useCallback(() => {
    activeRunId.current = null;
    stopPreview();
    setDraft(null);
    setArrangement(null);
  }, [stopPreview]);

  const clearMelody = useCallback(() => {
    transcribeRun.current = null;
    setBusy(false);
    setMelody(null);
    setApproved(null);
  }, []);

  /** Drop everything made from the old source or range. */
  const reset = useCallback(() => {
    clearDraft();
    clearMelody();
    setError('');
    setNotice('');
  }, [clearDraft, clearMelody]);

  const setBars = useCallback((first: number, last: number) => {
    if (first === firstBar && last === lastBar) return;
    setFirstBar(first);
    setLastBar(last);
    if (melody || busy) reset();
  }, [firstBar, lastBar, melody, busy, reset]);

  const selectSource = useCallback((key: string) => {
    setSourceKey(key);
    reset();
  }, [reset]);

  const editMelody = useCallback((edit: MelodyEditState) => {
    setMelody(prev => (prev ? { ...prev, edit } : prev));
    setApproved(null);
    clearDraft();
    setError('');
  }, [clearDraft]);

  const approveMelody = useCallback(() => {
    if (!melody || melody.edit.current.length === 0) return;
    clearDraft();
    setError('');
    setNotice('Melody approved.');
    setApproved(melody.edit.current.map(n => ({ ...n })));
  }, [melody, clearDraft]);

  /** Whole-bar range check; sets the error and returns null when unusable. */
  const readSelection = useCallback((): ArrangerSelection | null => {
    if (!Number.isInteger(firstBar) || !Number.isInteger(lastBar) || firstBar < 1 || lastBar < firstBar) {
      setError('Enter whole bar numbers, starting at 1, with the last bar at or after the first.');
      return null;
    }
    const count = lastBar - firstBar + 1;
    if (isTemplate && count !== ARRANGER_REQUIRED_BARS) {
      setError(`Select exactly ${ARRANGER_REQUIRED_BARS} bars for now (you selected ${count}). Example: 9–16.`);
      return null;
    }
    if (count > ARRANGER_MAX_MELODY_BARS) {
      setError(`Select at most ${ARRANGER_MAX_MELODY_BARS} bars (you selected ${count}).`);
      return null;
    }
    return barsToSelection(firstBar, lastBar);
  }, [firstBar, lastBar, isTemplate]);

  const transcribe = useCallback(async () => {
    if (!source) return;
    reset();
    const selection = readSelection();
    if (!selection) return;
    const run = { id: newRunId(), revision: sessionFingerprint(session), bpm };
    transcribeRun.current = run;
    const tempo = session?.bpm ?? bpm;
    const current = () => transcribeRun.current?.id === run.id;
    setBusy(true);
    try {
      const resolved = resolveMelodySource(session, source, selection, tempo);
      if (resolved.ok === false) throw new Error(resolved.reason);
      let notes: DraftNote[];
      let summary = '';
      if (resolved.kind === 'midi') {
        notes = resolved.notes;
        if (notes.length > MELODY_MAX_NOTES) throw new Error(TOO_MANY_NOTES);
      } else {
        const limit = checkSliceLimits(resolved.slice);
        if (limit) throw new Error(limit);
        const pcm = readSlicePcm(resolved.slice);
        if ('error' in pcm) throw new Error(pcm.error);
        const run2 = cloud ? transcribeCloud : transcribeLocal;
        const outcome = await run2(pcm.samples, pcm.sampleRate, tempo);
        if (!current()) return;
        // The project may have changed while we waited.
        if (sessionFingerprint(sessionRef.current) !== run.revision) {
          throw new Error('The timeline was edited during transcription. Transcribe again.');
        }
        if (outcome.possiblyTruncated) throw new Error(TOO_MANY_NOTES);
        notes = placeTranscribedNotes(outcome.notes, resolved.slice, selection);
        summary = outcome.summary;
      }
      setMelody({ id: run.id, edit: createMelodyEditState(notes), selection, revision: run.revision, bpm });
      setNotice(summary);
    } catch (e) {
      if (current()) setError(e instanceof Error ? e.message : 'Transcription failed.');
    } finally {
      if (current()) setBusy(false);
    }
  }, [source, session, bpm, cloud, reset, readSelection]);

  // Shown before anything is uploaded.
  const cloudPayload = useMemo(() => {
    if (!cloud || !source || source.kind === 'midiClip') return '';
    if (!Number.isInteger(firstBar) || !Number.isInteger(lastBar) || firstBar < 1 || lastBar < firstBar) return '';
    if (lastBar - firstBar + 1 > ARRANGER_MAX_MELODY_BARS) return '';
    const resolved = resolveMelodySource(session, source, barsToSelection(firstBar, lastBar), session?.bpm ?? bpm);
    if (resolved.ok === false || resolved.kind !== 'audio' || checkSliceLimits(resolved.slice)) return '';
    const pcm = readSlicePcm(resolved.slice);
    if ('error' in pcm) return '';
    return describeCloudPayload(pcm.samples.length / pcm.sampleRate, pcm.sampleRate);
    // `source` is derived from sourceKey + session, so it is stable between edits.
  }, [cloud, source, session, bpm, firstBar, lastBar]);

  const generate = useCallback(() => {
    setError('');
    setNotice('');
    clearDraft();
    if (!isTemplate && !approved) {
      setError('Transcribe and approve a melody first.');
      return;
    }
    const selection = readSelection();
    if (!selection) return;
    try {
      const runId = newRunId();
      const context = makeRunContext(session, selection, { runId, lockedRoles, bpm });
      let next: ArrangerDraft;
      let info: { chords: BarChord[]; octaveShift: number } | null = null;
      if (isTemplate) {
        next = buildQuartetFixtureDraft(context);
      } else {
        const result = buildQuartetFromMelody(context, approved!);
        next = result.draft;
        info = { chords: result.chords, octaveShift: result.octaveShift };
      }
      // Ignore any result that is not from the current run (future async providers).
      if (next.context.runId !== runId) return;
      activeRunId.current = runId;
      setDraft(next);
      setArrangement(info);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create a draft.');
    }
  }, [isTemplate, approved, readSelection, session, lockedRoles, bpm, clearDraft]);

  const cancel = reset;

  const apply = useCallback((onCommit: (next: TimelineSession) => void) => {
    if (!draft) return;
    setError('');
    let result;
    try {
      result = applyDraft(session, draft);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not apply the draft.');
      return;
    }
    const added = result.trackIds.length;
    const bar = Math.floor(draft.context.selection.startTick / ARRANGER_TICKS_PER_BAR) + 1;
    clearDraft();
    clearMelody();
    onCommit(result.session);
    setNotice(`Added ${added} parts at bar ${bar}. Undo reverts all of them.`);
  }, [draft, session, clearDraft, clearMelody]);

  const startPreview = useCallback((roles?: ArrangerRole[]) => {
    if (!draft) return;
    stopPreview();
    try {
      if (!mpcAudio.ctx) mpcAudio.init();
      const ctx = mpcAudio.ctx;
      const dest = mpcAudio.getSynthInput();
      if (!ctx || !dest) {
        setError('Audio is not available for preview.');
        return;
      }
      if (ctx.state === 'suspended') void ctx.resume();
      const handle = startDraftPreview(ctx, dest, draft, roles);
      previewRef.current = handle;
      setPlaying(roles ?? 'all');
      const ms = Math.max(0, (handle.endsAt - ctx.currentTime) * 1000) + 100;
      previewTimer.current = window.setTimeout(() => {
        if (previewRef.current === handle) {
          previewRef.current = null;
          setPlaying(null);
        }
      }, ms);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Preview failed.');
    }
  }, [draft, stopPreview]);

  // Staleness: re-check only when the session object or draft changes (the
  // fingerprint hashes the whole session, so never do it on every render).
  const staleReason = useMemo(() => {
    if (!draft) return null;
    const reason = draftStaleReason(draft, session, bpm);
    if (reason) return reason;
    // Locks are captured at run start; a lock changed afterwards must not be bypassed.
    const now = [...lockedRoles].sort().join(',');
    const then = [...draft.context.lockedRoles].sort().join(',');
    return now === then ? null : 'Part locks changed.';
  }, [draft, session, bpm, lockedRoles]);
  useEffect(() => {
    if (draft && staleReason) {
      clearDraft();
      setNotice(`Draft discarded: ${staleReason}`);
    }
  }, [draft, staleReason, clearDraft]);

  // A transcription (running or finished) belongs to one project state.
  useEffect(() => {
    const held = busy ? transcribeRun.current : melody;
    if (!held) return;
    if (held.bpm === bpm && held.revision === sessionFingerprint(session)) return;
    clearDraft();
    clearMelody();
    setNotice('Transcription discarded: the timeline or tempo changed.');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-check on project changes only
  }, [session, bpm]);

  // The chosen source was removed (clip deleted, bank switched).
  useEffect(() => {
    if (selected) return;
    setSourceKey(TEMPLATE_SOURCE_KEY);
    clearDraft();
    clearMelody();
    setNotice('The selected source is no longer available.');
  }, [selected, clearDraft, clearMelody]);

  useEffect(() => () => {
    transcribeRun.current = null;
    window.clearTimeout(previewTimer.current);
    previewRef.current?.stop();
  }, []);

  return {
    firstBar, lastBar, setBars, lockedRoles, toggleLock,
    draft, error, notice, staleReason,
    generate, cancel, apply,
    startPreview, stopPreview, playing,
    sources, sourceKey, selectSource, source, isTemplate,
    cloud, setCloud, cloudPayload, busy, transcribe,
    melody, editMelody, approveMelody, approved, arrangement,
  };
}
