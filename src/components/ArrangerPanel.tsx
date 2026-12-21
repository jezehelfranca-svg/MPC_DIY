import React, { useEffect, useState } from 'react';
import { QUARTET_ROLES, ROLE_SPECS, ARRANGER_TICKS_PER_BAR, type ArrangerRole } from '../engine/arranger';
import type { TimelineSession } from '../engine/timeline/model';
import { midiNumberToNoteName } from '../engine/musicTheory';
import { useArranger } from '../hooks/useArranger';

interface Props {
  bpm: number;
  session: TimelineSession | null;
  locked: boolean;
  onCommit: (session: TimelineSession) => void;
}

const control = 'rounded border border-slate-600 bg-slate-900 px-2 py-1 text-slate-100 disabled:opacity-40';
const button = 'rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-100 disabled:opacity-40 cursor-pointer';

export function ArrangerPanel({ bpm, session, locked, onCommit }: Props) {
  const [open, setOpen] = useState(false);
  const a = useArranger({ session, bpm });
  const previewing = a.playing !== null;
  const { stopPreview } = a;

  // Transport or recording started: silence the preview so it never overlaps.
  useEffect(() => {
    if (locked) stopPreview();
  }, [locked, stopPreview]);

  function toggleOpen() {
    if (open) a.cancel();
    setOpen(!open);
  }

  function setBar(which: 'first' | 'last', value: string) {
    const n = Number(value);
    if (which === 'first') a.setBars(n, a.lastBar);
    else a.setBars(a.firstBar, n);
  }

  const rows = a.draft?.parts.map(part => {
    const midis = part.notes.map(n => n.midi);
    const firstTick = a.draft!.context.selection.startTick;
    const bars = part.notes.length
      ? `${Math.floor((firstTick + Math.min(...part.notes.map(n => n.startTick))) / ARRANGER_TICKS_PER_BAR) + 1}–${Math.floor((firstTick + Math.max(...part.notes.map(n => n.startTick + n.durationTicks - 1))) / ARRANGER_TICKS_PER_BAR) + 1}`
      : '—';
    return {
      role: part.role,
      count: part.notes.length,
      bars,
      range: midis.length ? `${midiNumberToNoteName(Math.min(...midis))}–${midiNumberToNoteName(Math.max(...midis))}` : '—',
    };
  }) ?? [];

  return (
    <div className="w-full min-w-0 text-xs text-slate-300">
      <button type="button" data-testid="arranger-open-btn" aria-expanded={open}
        className="cursor-pointer py-1 font-semibold text-violet-300" onClick={toggleOpen}>
        {open ? '▾' : '▸'} Arrange
      </button>
      {open && (
        <div data-testid="arranger-panel" className="mt-2 flex flex-col gap-2 rounded border border-slate-700 bg-[#0b0e16] p-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1">Bars
              <input type="number" min={1} className={control + ' w-16'} aria-label="First bar" value={a.firstBar}
                onChange={e => setBar('first', e.target.value)} />
            </label>
            <span>to</span>
            <input type="number" min={1} className={control + ' w-16'} aria-label="Last bar" value={a.lastBar}
              onChange={e => setBar('last', e.target.value)} />
            <span className="text-slate-400">(8 bars)</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {QUARTET_ROLES.map((role: ArrangerRole) => {
              const isLocked = a.lockedRoles.includes(role);
              return (
                <span key={role} className="flex items-center gap-1 rounded-full border border-slate-600 bg-slate-800 px-2 py-0.5">
                  {ROLE_SPECS[role].label}
                  <button type="button" aria-pressed={isLocked}
                    aria-label={`${isLocked ? 'Unlock' : 'Lock'} ${ROLE_SPECS[role].label}`}
                    title={isLocked ? 'Locked: kept as is' : 'Lock this part'}
                    className="cursor-pointer" onClick={() => a.toggleLock(role)}>
                    {isLocked ? '🔒' : '🔓'}
                  </button>
                </span>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={button} data-testid="arranger-generate-btn" onClick={a.generate}>
              Draft string quartet (template)
            </button>
          </div>

          {a.draft && (
            <>
              <table className="w-full text-left" data-testid="arranger-draft-table">
                <thead className="text-slate-400">
                  <tr><th>Part</th><th>Notes</th><th>Bars</th><th>Range</th><th /></tr>
                </thead>
                <tbody>
                  {rows.map(r => (
                    <tr key={r.role}>
                      <td>{ROLE_SPECS[r.role].label}</td>
                      <td>{r.count}</td>
                      <td>{r.bars}</td>
                      <td>{r.range}</td>
                      <td>
                        <button type="button" className={button} disabled={locked}
                          aria-label={`Solo ${ROLE_SPECS[r.role].label}`}
                          onClick={() => a.startPreview([r.role])}>Solo</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-slate-400">Preview uses built-in substitute sounds.</p>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={button} disabled={locked} onClick={() => a.startPreview()}>Preview all</button>
                <button type="button" className={button} disabled={!previewing} onClick={a.stopPreview}>Stop preview</button>
              </div>
            </>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={button} onClick={a.cancel}>Cancel</button>
            <button type="button" data-testid="arranger-apply-btn"
              className="rounded bg-violet-400 px-3 py-1 font-semibold text-slate-950 disabled:opacity-40 cursor-pointer"
              disabled={locked || !a.draft || previewing}
              onClick={() => a.apply(onCommit)}>Apply</button>
          </div>
          {locked && <p>Stop playback and recording before previewing or applying.</p>}
          {a.error && <p className="text-rose-400" role="alert">{a.error}</p>}
          <span role="status" aria-live="polite">{a.notice}</span>
        </div>
      )}
    </div>
  );
}
