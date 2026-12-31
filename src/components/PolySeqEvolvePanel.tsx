import { useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { anyEvolve, evolveInterval, EVOLVE_PARAMS, type EvolveParam } from '../engine/polyseq/evolve';
import { BUILTIN_SCALES, findScale } from '../engine/polyseq/scales';
import type { PolyLane, PolyPattern } from '../engine/polyseq/types';
import {
  EVOLVE_RANGES, isGenerative, keyOf, toggleInterval, withAmount, withBound, withDeletedScale,
  withEveryLoops, withGenerative, withSavedScale, withSwitch, type BoundedParam,
} from './polySeqUi';

const selectCls =
  'bg-[#0b0d12] border border-[#222836] rounded px-1.5 py-1 text-xs text-[#e8ecf4] focus:outline-none focus:border-rose-500 min-w-0';
const btnCls =
  'inline-flex items-center gap-1 px-2 py-1 rounded border border-[#222836] bg-[#141824] text-xs text-[#e8ecf4] hover:border-rose-500/60 hover:bg-[#1a2030] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const panelCls = 'bg-[#0e1118] border border-[#222836] rounded-lg p-3 flex flex-col gap-2 min-w-0';
const labelCls = 'text-[11px] text-[#8e9ab0] flex items-center gap-1.5';
const headCls = 'text-[11px] uppercase tracking-wider text-[#8e9ab0] font-semibold';
const PCS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function GenerativeToggle({ pattern, onChange }: { pattern: PolyPattern; onChange: (p: PolyPattern) => void }) {
  const on = isGenerative(pattern);
  return (
    <button
      type="button"
      data-testid="polyseq-generative"
      aria-label={on ? 'Generative: Running' : 'Generative: Frozen'}
      aria-pressed={on}
      onClick={() => onChange(withGenerative(pattern, !on))}
      className={`${btnCls} ${on ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200' : 'border-sky-500 bg-sky-500/20 text-sky-200'}`}
    >
      {on ? 'Generative: Running' : 'Generative: Frozen'}
    </button>
  );
}

export function ScalePanel({ pattern, onChange }: { pattern: PolyPattern; onChange: (p: PolyPattern) => void }) {
  const key = keyOf(pattern);
  const custom = pattern.customScales ?? [];
  const [name, setName] = useState('My scale');
  const [intervals, setIntervals] = useState<number[]>([0, 2, 4, 7, 9]);
  const selectedCustom = custom.find((s) => s.id === key.scaleId);
  return (
    <section className={panelCls} aria-label="Scale">
      <div className="flex flex-wrap items-center gap-2">
        <span className={headCls}>Key &amp; Scale</span>
        <label className={labelCls}>
          Root
          <select
            value={key.root}
            aria-label="Root note"
            onChange={(e) => onChange({ ...pattern, key: { ...key, root: Number(e.target.value) } })}
            className={selectCls}
          >
            {PCS.map((n, i) => (
              <option key={n} value={i}>{n}</option>
            ))}
          </select>
        </label>
        <label className={labelCls}>
          Scale
          <select
            value={findScale(key.scaleId, custom).id}
            aria-label="Scale"
            onChange={(e) => onChange({ ...pattern, key: { ...key, scaleId: e.target.value } })}
            className={selectCls}
          >
            {BUILTIN_SCALES.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
            {custom.map((s) => (
              <option key={s.id} value={s.id}>{`${s.name} (custom)`}</option>
            ))}
          </select>
        </label>
        {selectedCustom && (
          <button
            type="button"
            aria-label={`Delete custom scale ${selectedCustom.name}`}
            onClick={() => onChange(withDeletedScale(pattern, selectedCustom.id))}
            className={`${btnCls} hover:!border-red-500`}
          >
            <Trash2 size={12} /> Delete scale
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Custom scale editor">
        <input
          type="text"
          value={name}
          aria-label="Custom scale name"
          onChange={(e) => setName(e.target.value)}
          className={`${selectCls} w-28`}
        />
        <div className="flex flex-wrap gap-1">
          {PCS.map((n, i) => (
            <button
              key={n}
              type="button"
              aria-label={`Custom scale degree ${i} (${n} from root)`}
              aria-pressed={intervals.includes(i)}
              disabled={i === 0}
              onClick={() => setIntervals((cur) => toggleInterval(cur, i))}
              className={`${btnCls} !px-1.5 w-7 justify-center font-mono text-[10px] ${intervals.includes(i) ? 'border-rose-500 bg-rose-500/20 text-rose-200' : ''} ${i === 0 ? 'opacity-80' : ''}`}
            >
              {i}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label="Save scale"
          onClick={() => onChange(withSavedScale(pattern, name, intervals))}
          className={btnCls}
        >
          Save scale
        </button>
      </div>
    </section>
  );
}

export function EvolvePanel({
  pattern,
  lane,
  onChange,
  onEvolveNow,
  onResetEvolved,
}: {
  pattern: PolyPattern;
  lane: PolyLane;
  onChange: (p: PolyPattern) => void;
  onEvolveNow?: (laneId: string) => void;
  onResetEvolved?: (laneId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ev = lane.evolve;
  const setEvolve = (fn: (e: typeof ev) => NonNullable<typeof ev>) =>
    onChange({ ...pattern, lanes: pattern.lanes.map((l) => (l.id === lane.id ? { ...l, evolve: fn(l.evolve) } : l)) });
  const defaults = withAmount(undefined, 30);
  const e = ev ?? defaults;
  const interval = evolveInterval(e);
  const active = anyEvolve(ev);

  return (
    <section className={panelCls} aria-label={`Evolve ${lane.name}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={open}
          aria-label={`Evolve section for ${lane.name}`}
          onClick={() => setOpen((o) => !o)}
          className={btnCls}
        >
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          Evolve — {lane.name}
          {active && (
            <span className="ml-1 px-1.5 py-0.25 rounded bg-emerald-500/20 text-emerald-200 text-[10px] font-semibold">
              Every {interval} {interval === 1 ? 'loop' : 'loops'}
            </span>
          )}
        </button>
        <div className="flex flex-wrap items-center gap-1.5">
          {onEvolveNow && (
            <button
              type="button"
              aria-label={`Evolve ${lane.name} once`}
              disabled={!active}
              onClick={() => onEvolveNow(lane.id)}
              className={`${btnCls} border-emerald-500/50 bg-emerald-500/10 text-emerald-200`}
            >
              <Sparkles size={12} /> Evolve Once
            </button>
          )}
          {onResetEvolved && (
            <button
              type="button"
              aria-label={`Reset evolved state of ${lane.name}`}
              disabled={!active}
              onClick={() => onResetEvolved(lane.id)}
              className={btnCls}
            >
              <RotateCcw size={12} /> Reset
            </button>
          )}
        </div>
      </div>

      {open && (
        <div className="flex flex-col gap-1.5">
          {EVOLVE_PARAMS.map((p: EvolveParam) => (
            <div key={p} className="flex flex-wrap items-center gap-2">
              <label className={`${labelCls} w-28`}>
                <input
                  type="checkbox"
                  role="switch"
                  checked={e.enabled[p]}
                  aria-label={`Evolve ${p}`}
                  onChange={(ev2) => setEvolve((cur) => withSwitch(cur, p, ev2.target.checked))}
                />
                {p === 'glide' ? 'Glide' : EVOLVE_RANGES[p as BoundedParam].label}
              </label>
              {p !== 'glide' &&
                (['min', 'max'] as const).map((edge) => {
                  const r = EVOLVE_RANGES[p as BoundedParam];
                  return (
                    <label key={edge} className={labelCls}>
                      {edge === 'min' ? 'Min' : 'Max'}
                      <input
                        type="number"
                        min={r.lo}
                        max={r.hi}
                        step={r.step}
                        value={e.bounds[p as BoundedParam][edge]}
                        aria-label={`Evolve ${p} ${edge}`}
                        onChange={(ev2) => setEvolve((cur) => withBound(cur, p as BoundedParam, edge, Number(ev2.target.value)))}
                        className={`${selectCls} w-16`}
                      />
                    </label>
                  );
                })}
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-4 pt-1 border-t border-[#1e2433]">
            <label className={labelCls}>
              Amount
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(e.amount * 100)}
                aria-label="Evolve amount percent"
                onChange={(ev2) => setEvolve((cur) => withAmount(cur, Number(ev2.target.value)))}
                className="w-32 accent-rose-500"
              />
              <span className="font-mono w-9">{Math.round(e.amount * 100)}%</span>
            </label>
            <label className={labelCls}>
              Every
              <input
                type="number"
                min={1}
                max={16}
                value={interval}
                aria-label="Evolve every N loops"
                onChange={(ev2) => setEvolve((cur) => withEveryLoops(cur, Number(ev2.target.value) || 1))}
                className={`${selectCls} w-14`}
              />
              <span>{interval === 1 ? 'loop' : 'loops'}</span>
            </label>
          </div>
        </div>
      )}
    </section>
  );
}
