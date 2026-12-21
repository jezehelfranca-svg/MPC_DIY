import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ARRANGER_TICKS_PER_BAR,
  applyDraft,
  barsToSelection,
  buildQuartetFixtureDraft,
  draftStaleReason,
  makeRunContext,
  startDraftPreview,
  type ArrangerDraft,
  type ArrangerRole,
  type PreviewHandle,
} from '../engine/arranger';
import { mpcAudio } from '../engine/audioEngine';
import type { TimelineSession } from '../engine/timeline/model';

/** First release: exactly eight bars. */
export const ARRANGER_REQUIRED_BARS = 8;

interface Options {
  session: TimelineSession | null;
  bpm: number;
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
export function useArranger({ session, bpm }: Options) {
  const [firstBar, setFirstBar] = useState(9);
  const [lastBar, setLastBar] = useState(16);
  const [lockedRoles, setLockedRoles] = useState<ArrangerRole[]>([]);
  const [draft, setDraft] = useState<ArrangerDraft | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [playing, setPlaying] = useState<ArrangerRole[] | 'all' | null>(null);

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

  const setBars = useCallback((first: number, last: number) => {
    setFirstBar(first);
    setLastBar(last);
  }, []);

  const toggleLock = useCallback((role: ArrangerRole) => {
    setLockedRoles(prev => (prev.includes(role) ? prev.filter(r => r !== role) : [...prev, role]));
  }, []);

  const clearDraft = useCallback(() => {
    activeRunId.current = null;
    stopPreview();
    setDraft(null);
  }, [stopPreview]);

  const generate = useCallback(() => {
    setError('');
    setNotice('');
    clearDraft();
    if (!Number.isInteger(firstBar) || !Number.isInteger(lastBar) || firstBar < 1 || lastBar < firstBar) {
      setError('Enter whole bar numbers, starting at 1, with the last bar at or after the first.');
      return;
    }
    const count = lastBar - firstBar + 1;
    if (count !== ARRANGER_REQUIRED_BARS) {
      setError(`Select exactly ${ARRANGER_REQUIRED_BARS} bars for now (you selected ${count}). Example: 9–16.`);
      return;
    }
    try {
      const runId = newRunId();
      const context = makeRunContext(session, barsToSelection(firstBar, lastBar), { runId, lockedRoles, bpm });
      const next = buildQuartetFixtureDraft(context);
      // Ignore any result that is not from the current run (future async providers).
      if (next.context.runId !== runId) return;
      activeRunId.current = runId;
      setDraft(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create a draft.');
    }
  }, [firstBar, lastBar, session, lockedRoles, bpm, clearDraft]);

  const cancel = useCallback(() => {
    clearDraft();
    setError('');
    setNotice('');
  }, [clearDraft]);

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
    onCommit(result.session);
    setNotice(`Added ${added} parts at bar ${bar}. Undo reverts all of them.`);
  }, [draft, session, clearDraft]);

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

  useEffect(() => () => {
    window.clearTimeout(previewTimer.current);
    previewRef.current?.stop();
  }, []);

  return {
    firstBar, lastBar, setBars, lockedRoles, toggleLock,
    draft, error, notice, staleReason,
    generate, cancel, apply,
    startPreview, stopPreview, playing,
  };
}
