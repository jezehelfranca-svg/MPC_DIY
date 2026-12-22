import React, { useState } from 'react';
import {
  applyMelodyEdit,
  deleteNotes,
  mergeNotes,
  setQuantize,
  splitNote,
  transposeNotes,
  type MelodyEditState,
  type QuantizeGrid,
} from '../engine/arranger/melodyEdit';
import {
  ARRANGER_PPQ,
  ARRANGER_TICKS_PER_BAR,
  selectionLength,
  type ArrangerSelection,
  type DraftNote,
} from '../engine/arranger/types';
import { midiNumberToNoteName } from '../engine/musicTheory';

interface Props {
  state: MelodyEditState;
  onChange: (next: MelodyEditState) => void;
  selectionTicks: ArrangerSelection;
  /** Normalized 0..1 amplitude peaks spanning the whole selection. */
  peaks?: number[];
  onApprove: () => void;
  disabled?: boolean;
}

const button = 'rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-100 disabled:opacity-40 cursor-pointer';
const LABEL_W = 34;
const BAR_W = 120;
const ROW_H = 8;
const WAVE_H = 24;

export function MelodyEditor({ state, onChange, selectionTicks, peaks, onApprove, disabled }: Props) {
  const notes = state.current;
  const [selected, setSelected] = useState<number[]>([]);
  const [history, setHistory] = useState<MelodyEditState[]>([]);

  const length = selectionLength(selectionTicks);
  const bars = Math.max(1, Math.ceil(length / ARRANGER_TICKS_PER_BAR));
  const firstBar = Math.floor(selectionTicks.startTick / ARRANGER_TICKS_PER_BAR) + 1;
  const width = bars * BAR_W;
  const x = (tick: number) => LABEL_W + (tick / length) * width;

  const lowest = notes.length ? Math.min(...notes.map(n => n.midi)) : 60;
  const highest = notes.length ? Math.max(...notes.map(n => n.midi)) : 72;
  const lo = Math.max(0, lowest - 3);
  const hi = Math.min(127, highest + 3);
  const rows = hi - lo + 1;
  const top = peaks?.length ? WAVE_H : 0;
  const height = top + rows * ROW_H + 12;

  function commit(next: MelodyEditState) {
    if (next === state) return;
    setHistory(h => [...h.slice(-49), state]);
    setSelected([]);
    onChange(next);
  }
  const edit = (edited: DraftNote[]) => commit(applyMelodyEdit(state, edited));

  function undo() {
    const prev = history[history.length - 1];
    if (!prev) return;
    setHistory(history.slice(0, -1));
    setSelected([]);
    onChange(prev);
  }

  function click(index: number, shift: boolean) {
    if (disabled) return;
    setSelected(sel => {
      if (!shift) return [index];
      return sel.includes(index) ? sel.filter(i => i !== index) : [...sel, index];
    });
  }

  const one = selected.length === 1 ? notes[selected[0]] : undefined;
  const none = disabled || selected.length === 0;

  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="arranger-melody-editor">
      <div className="overflow-x-auto rounded border border-slate-700 bg-slate-950">
        <svg width={LABEL_W + width} height={height} role="group" aria-label="Melody piano roll"
          onClick={e => { if (e.target === e.currentTarget) setSelected([]); }}>
          {peaks?.map((p, i) => {
            const h = Math.max(1, Math.min(1, Math.abs(p)) * WAVE_H);
            return <rect key={i} x={LABEL_W + (i / peaks.length) * width} y={(WAVE_H - h) / 2}
              width={Math.max(0.5, width / peaks.length - 0.5)} height={h} className="fill-slate-600" />;
          })}
          {Array.from({ length: rows }, (_, i) => {
            const midi = hi - i;
            const y = top + i * ROW_H;
            const black = [1, 3, 6, 8, 10].includes(midi % 12);
            return (
              <g key={midi} className="pointer-events-none">
                {black && <rect x={LABEL_W} y={y} width={width} height={ROW_H} className="fill-slate-900" />}
                {(midi % 12 === 0 || midi === lowest || midi === highest) && (
                  <text x={2} y={y + ROW_H - 1} fontSize={8} className="fill-slate-400">{midiNumberToNoteName(midi)}</text>
                )}
              </g>
            );
          })}
          {Array.from({ length: bars * 4 + 1 }, (_, beat) => (
            <line key={beat} x1={x(beat * ARRANGER_PPQ)} x2={x(beat * ARRANGER_PPQ)} y1={top} y2={top + rows * ROW_H}
              className={beat % 4 === 0 ? 'stroke-slate-500' : 'stroke-slate-800'} />
          ))}
          {Array.from({ length: bars }, (_, b) => (
            <text key={b} x={x(b * ARRANGER_TICKS_PER_BAR) + 2} y={height - 2} fontSize={8} className="fill-slate-500">
              {firstBar + b}
            </text>
          ))}
          {notes.map((n, i) => {
            const on = selected.includes(i);
            return (
              <rect key={i} data-testid="arranger-melody-note" x={x(n.startTick)} y={top + (hi - n.midi) * ROW_H + 1}
                width={Math.max(2, x(n.startTick + n.durationTicks) - x(n.startTick) - 1)} height={ROW_H - 2} rx={1}
                role="button" tabIndex={0} aria-pressed={on}
                aria-label={`${midiNumberToNoteName(n.midi)}, beat ${(n.startTick / ARRANGER_PPQ + 1).toFixed(2)}`}
                className={`cursor-pointer ${on ? 'fill-amber-300' : 'fill-violet-400'}`}
                onClick={e => click(i, e.shiftKey)}
                onKeyDown={e => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  click(i, e.shiftKey);
                }} />
            );
          })}
        </svg>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} disabled={none} onClick={() => edit(deleteNotes(notes, selected))}>Delete</button>
        <button type="button" className={button} disabled={disabled || !one || one.durationTicks < 2}
          onClick={() => one && edit(splitNote(notes, selected[0], one.startTick + Math.floor(one.durationTicks / 2)))}>Split</button>
        <button type="button" className={button} disabled={disabled || selected.length < 2}
          onClick={() => edit(mergeNotes(notes, selected))}>Merge</button>
        <button type="button" className={button} disabled={none} onClick={() => edit(transposeNotes(notes, selected, -12))}>Octave −</button>
        <button type="button" className={button} disabled={none} onClick={() => edit(transposeNotes(notes, selected, 12))}>Octave +</button>
        <label className="flex items-center gap-1">Quantize
          <select className="rounded border border-slate-600 bg-slate-900 px-1 py-1 text-slate-100" disabled={disabled}
            value={state.quantizeGrid}
            onChange={e => commit(setQuantize(state, Number(e.target.value) as QuantizeGrid, length))}>
            <option value={0}>Off</option>
            <option value={120}>1/16</option>
            <option value={240}>1/8</option>
            <option value={480}>1/4</option>
          </select>
        </label>
        <button type="button" className={button} disabled={disabled || history.length === 0} onClick={undo}>Undo last edit</button>
        <button type="button" data-testid="arranger-approve-melody"
          className="rounded bg-emerald-400 px-3 py-1 font-semibold text-slate-950 disabled:opacity-40 cursor-pointer"
          disabled={disabled || notes.length === 0} onClick={onApprove}>Approve melody</button>
        <span className="text-slate-400">
          {notes.length ? `${notes.length} note${notes.length === 1 ? '' : 's'} · shift-click to select several` : 'Empty: nothing was detected'}
        </span>
      </div>
    </div>
  );
}
