import React, { useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Dices, GripVertical, Layers, Play, Plus, RotateCcw, Square, Trash2 } from 'lucide-react';
import {
  LANE_DIVISIONS,
  MAX_LANE_STEPS,
  MIN_LANE_STEPS,
  clampInt,
  createLane,
  createStep,
  normalizeStep,
  polyId,
  realignSteps,
  reorderLane,
  setLaneLength,
  stepNotes,
  toggleStepNote,
  type CcLane,
  type LaneDivision,
  type LaneTarget,
  type PolyLane,
  type PolyPattern,
  type PolyStep,
} from '../engine/polyseq/types';
import { anyEvolve, evolveInterval } from '../engine/polyseq/evolve';
import { SEQUENTIVE_PRESETS } from '../engine/polyseq/presets';
import { isInKey } from '../engine/polyseq/scales';
import { EvolvePanel, GenerativeToggle, ScalePanel } from './PolySeqEvolvePanel';
import { buildScaleChord, keyOf, snapToPatternKey } from './polySeqUi';
import { PolySeqFamilyBar, type PolySwitchMode } from './PolySeqFamilyBar';
import { PolySeqMidiPanel, type PolySeqMidiProps } from './PolySeqMidiPanel';
import type { PolyBank } from '../engine/polyseq/bank';

export interface PolySeqTargetOption {
  kind: LaneTarget['kind'];
  id?: string;
  label: string;
}

export interface PolySeqScreenProps {
  pattern: PolyPattern;
  onChange: (p: PolyPattern) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  /** laneId -> step index currently playing */
  playheads: Record<string, number>;
  targetOptions: PolySeqTargetOption[];
  /** Pattern families (7.5). The bar renders only when bank and onBankChange are given. */
  bank?: PolyBank;
  onBankChange?: (b: PolyBank) => void;
  onCapture?: () => void;
  /** MIDI export, clock follow and MIDI Learn (7.6). Panel renders only when given. */
  midi?: PolySeqMidiProps;
  /** Sequentive live controls */
  onAlignAll?: () => void;
  onEvolveNow?: (laneId?: string) => void;
  onResetEvolved?: (laneId?: string) => void;
  switchMode?: PolySwitchMode;
  onSwitchModeChange?: (mode: PolySwitchMode) => void;
  queuedPlayId?: string | null;
  onRequestPlayFamily?: (familyId: string) => void;
}

const selectCls =
  'bg-[#0b0d12] border border-[#222836] rounded px-1.5 py-1 text-xs text-[#e8ecf4] focus:outline-none focus:border-rose-500 min-w-0';
const btnCls =
  'inline-flex items-center gap-1 px-2 py-1 rounded border border-[#222836] bg-[#141824] text-xs text-[#e8ecf4] hover:border-rose-500/60 hover:bg-[#1a2030] transition-colors cursor-pointer';
const panelCls = 'bg-[#0e1118] border border-[#222836] rounded-lg p-3 flex flex-col gap-2 min-w-0';
const labelCls = 'text-[11px] text-[#8e9ab0] flex items-center gap-1.5';
const headCls = 'text-[11px] uppercase tracking-wider text-[#8e9ab0] font-semibold';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (m: number) => `${NOTE_NAMES[m % 12]}${Math.floor(m / 12) - 1}`;
const isBlack = (m: number) => [1, 3, 6, 8, 10].includes(m % 12);
const CELL = 26;

const targetKey = (t: LaneTarget) => `${t.kind}:${t.id ?? ''}`;

function toggleCls(active: boolean, color: string) {
  return `${btnCls} ${active ? color : ''}`;
}

function formatBeats(beats: number): string {
  if (beats >= 4096) return '4096+ beats';
  const rounded = Math.round(beats * 100) / 100;
  return `${rounded} ${rounded === 1 ? 'beat' : 'beats'}`;
}

export function PolySeqScreen({
  pattern,
  onChange,
  isPlaying,
  onTogglePlay,
  playheads,
  targetOptions,
  bank,
  onBankChange,
  onCapture,
  midi,
  onAlignAll,
  onEvolveNow,
  onResetEvolved,
  switchMode,
  onSwitchModeChange,
  queuedPlayId,
  onRequestPlayFamily,
}: PolySeqScreenProps) {
  const [selLaneId, setSelLaneId] = useState<string | null>(null);
  const [selStep, setSelStep] = useState(0);
  const [rangeShift, setRangeShift] = useState(0);
  const [gridMode, setGridMode] = useState<'chord' | 'single'>('chord');
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);
  const [newCc, setNewCc] = useState(74);

  const lanes = pattern.lanes;
  const selLane = lanes.find((l) => l.id === selLaneId) ?? lanes[0] ?? null;
  const stepIdx = selLane ? Math.min(selStep, selLane.length - 1) : 0;

  const activeLanes = useMemo(() => lanes.filter((l) => !l.mute), [lanes]);
  const cycleBeats = useMemo(() => (activeLanes.length > 0 ? realignSteps(activeLanes) : 0), [activeLanes]);

  const emit = (next: Partial<PolyPattern>) => onChange({ ...pattern, ...next });
  const updateLane = (id: string, fn: (l: PolyLane) => PolyLane) =>
    emit({ lanes: lanes.map((l) => (l.id === id ? fn(l) : l)) });
  const updateStep = (lane: PolyLane, i: number, patch: Partial<PolyStep>) =>
    updateLane(lane.id, (l) => ({
      ...l,
      steps: l.steps.map((s, k) => (k === i ? normalizeStep({ ...s, ...patch }) : s)),
    }));
  const replaceStep = (lane: PolyLane, i: number, nextStep: PolyStep) =>
    updateLane(lane.id, (l) => ({
      ...l,
      steps: l.steps.map((s, k) => (k === i ? normalizeStep(nextStep) : s)),
    }));

  const addLane = () => {
    const lane = createLane({ name: `Lane ${lanes.length + 1}`, midiChannel: Math.min(16, lanes.length + 1) });
    emit({ lanes: [...lanes, lane] });
    setSelLaneId(lane.id);
    setSelStep(0);
  };
  const deleteLane = (id: string) => {
    emit({ lanes: lanes.filter((l) => l.id !== id) });
    if (selLaneId === id) setSelLaneId(null);
  };

  const loadPreset = (presetId: string) => {
    const preset = SEQUENTIVE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const built = preset.build();
    onChange({ ...built, id: pattern.id });
    setSelLaneId(built.lanes[0]?.id ?? null);
    setSelStep(0);
    onResetEvolved?.();
  };

  // Piano-roll visible range
  const [lo, hi] = useMemo(() => {
    let min = 48;
    let max = 72;
    if (selLane) {
      const allNotes = selLane.steps.flatMap((s) => stepNotes(s));
      if (allNotes.length) {
        min = Math.min(min, Math.min(...allNotes) - 2);
        max = Math.max(max, Math.max(...allNotes) + 2);
      }
    }
    min = Math.max(0, Math.min(127, min + rangeShift));
    max = Math.max(min + 12, Math.min(127, max + rangeShift));
    return [min, max];
  }, [selLane, rangeShift]);
  const rows = useMemo(() => {
    const r: number[] = [];
    for (let m = hi; m >= lo; m--) r.push(m);
    return r;
  }, [lo, hi]);

  const barFromPointer = (e: React.PointerEvent<HTMLDivElement>, count: number) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - rect.left) / CELL);
    const frac = 1 - (e.clientY - rect.top) / rect.height;
    return { i: Math.min(count - 1, Math.max(0, i)), frac: Math.min(1, Math.max(0, frac)) };
  };

  const velDragging = useRef(false);
  const ccDragging = useRef(false);

  const onVelPointer = (e: React.PointerEvent<HTMLDivElement>, lane: PolyLane) => {
    const { i, frac } = barFromPointer(e, lane.length);
    if (!lane.steps[i].on) return;
    updateStep(lane, i, { velocity: Math.max(0.01, frac) });
  };

  const onCcPointer = (e: React.PointerEvent<HTMLDivElement>, lane: PolyLane, cc: CcLane) => {
    const { i, frac } = barFromPointer(e, lane.length);
    const clear = e.shiftKey || e.button === 2;
    const v = clear ? null : clampInt(frac * 127, 0, 127);
    if (cc.values[i] === v) return;
    updateLane(lane.id, (l) => ({
      ...l,
      ccLanes: l.ccLanes.map((c) => (c.id === cc.id ? { ...c, values: c.values.map((x, k) => (k === i ? v : x)) } : c)),
    }));
  };

  const step = selLane ? selLane.steps[stepIdx] : null;
  const activeStepNotes = step ? stepNotes(step) : [];

  return (
    <div className="flex flex-col gap-3 h-full min-h-0 overflow-y-auto p-1" data-testid="polyseq-screen">
      {/* Sequentive Polyrhythmic Transport & Presets Header */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="polyseq-play"
          onClick={onTogglePlay}
          aria-pressed={isPlaying}
          aria-label={isPlaying ? 'Stop' : 'Play'}
          className={`${btnCls} px-3 ${isPlaying ? 'border-rose-500 bg-rose-500/20 text-rose-200' : 'bg-rose-500/10 border-rose-500/50'}`}
        >
          {isPlaying ? <Square size={13} /> : <Play size={13} />}
          {isPlaying ? 'Stop' : 'Play'}
        </button>
        {onAlignAll && (
          <button
            type="button"
            data-testid="polyseq-align-all"
            aria-label="Re-align all lanes to step 1"
            onClick={onAlignAll}
            className={`${btnCls} border-amber-500/50 text-amber-200`}
            title="Bring all drifting lanes back to step 1 together"
          >
            <RotateCcw size={13} /> Re-Align
          </button>
        )}
        <label className={labelCls}>
          BPM
          <input
            type="number"
            min={30}
            max={300}
            value={pattern.bpm}
            aria-label="BPM"
            onChange={(e) => emit({ bpm: clampInt(Number(e.target.value) || 100, 30, 300) })}
            className={`${selectCls} w-16`}
          />
        </label>
        <label className={labelCls}>
          Seed
          <input
            type="number"
            min={0}
            value={pattern.seed}
            aria-label="Seed"
            onChange={(e) => emit({ seed: Math.max(0, Math.floor(Number(e.target.value) || 0)) >>> 0 })}
            className={`${selectCls} w-20`}
          />
        </label>
        <button
          type="button"
          aria-label="Re-roll seed"
          onClick={() => emit({ seed: Math.floor(Math.random() * 0xffffffff) >>> 0 })}
          className={btnCls}
        >
          <Dices size={13} /> Re-roll
        </button>
        <GenerativeToggle pattern={pattern} onChange={onChange} />
        <label className={labelCls}>
          Preset
          <select
            aria-label="Load Sequentive preset"
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) {
                loadPreset(e.target.value);
                e.target.value = '';
              }
            }}
            className={selectCls}
          >
            <option value="">Load preset…</option>
            {SEQUENTIVE_PRESETS.map((pr) => (
              <option key={pr.id} value={pr.id}>
                {pr.name}
              </option>
            ))}
          </select>
        </label>
        <button type="button" aria-label="Add lane" data-testid="polyseq-add-lane" onClick={addLane} className={btnCls}>
          <Plus size={13} /> Add lane
        </button>
        {cycleBeats > 0 && (
          <span
            data-testid="polyseq-cycle-readout"
            className="ml-auto text-[11px] font-mono text-[#8e9ab0] px-2 py-0.5 rounded bg-[#0e1118] border border-[#222836]"
          >
            Re-aligns: {formatBeats(cycleBeats)}
          </span>
        )}
      </div>

      {bank && onBankChange && (
        <PolySeqFamilyBar
          bank={bank}
          onBankChange={onBankChange}
          onCapture={onCapture}
          switchMode={switchMode}
          onSwitchModeChange={onSwitchModeChange}
          queuedPlayId={queuedPlayId}
          onRequestPlayFamily={onRequestPlayFamily}
        />
      )}

      <ScalePanel pattern={pattern} onChange={onChange} />

      {midi && <PolySeqMidiPanel {...midi} />}

      {/* Polyrhythmic Lanes with Live Phase Drift Strips */}
      <div className="flex flex-col gap-2" role="list" aria-label="Lanes">
        {lanes.length === 0 && <p className="text-xs text-[#8e9ab0]">No lanes yet. Add a lane or load a preset to start.</p>}
        {lanes.map((lane, idx) => {
          const selected = selLane?.id === lane.id;
          const head = playheads[lane.id];
          const evActive = anyEvolve(lane.evolve);
          const evEvery = evolveInterval(lane.evolve);
          return (
            <div
              key={lane.id}
              role="listitem"
              aria-label={`Lane ${lane.name}`}
              draggable={dragIdx === idx}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', String(idx));
              }}
              onDragOver={(e) => {
                if (dragIdx === null) return;
                e.preventDefault();
                setOverIdx(idx);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragIdx !== null) emit({ lanes: reorderLane(lanes, dragIdx, idx) });
                setDragIdx(null);
                setOverIdx(null);
              }}
              onDragEnd={() => {
                setDragIdx(null);
                setOverIdx(null);
              }}
              onClick={() => setSelLaneId(lane.id)}
              className={`${panelCls} !p-2.5 ${selected ? 'border-rose-500/70' : ''} ${overIdx === idx && dragIdx !== idx ? 'ring-1 ring-rose-400' : ''} ${lane.mute ? 'opacity-60' : ''}`}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  role="button"
                  tabIndex={0}
                  aria-label={`Drag to reorder lane ${lane.name}`}
                  onPointerDown={() => setDragIdx(idx)}
                  onPointerUp={() => setDragIdx(null)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp') emit({ lanes: reorderLane(lanes, idx, idx - 1) });
                    if (e.key === 'ArrowDown') emit({ lanes: reorderLane(lanes, idx, idx + 1) });
                  }}
                  className="cursor-grab text-[#8e9ab0] hover:text-white"
                >
                  <GripVertical size={14} />
                </span>
                <button
                  type="button"
                  aria-label={lane.collapsed ? `Expand lane ${lane.name}` : `Collapse lane ${lane.name}`}
                  aria-pressed={lane.collapsed}
                  onClick={(e) => {
                    e.stopPropagation();
                    updateLane(lane.id, (l) => ({ ...l, collapsed: !l.collapsed }));
                  }}
                  className={btnCls}
                >
                  {lane.collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                  Collapse
                </button>
                <input
                  type="text"
                  value={lane.name}
                  aria-label={`Lane name for ${lane.name}`}
                  onChange={(e) => updateLane(lane.id, (l) => ({ ...l, name: e.target.value }))}
                  className={`${selectCls} w-28`}
                />
                {!lane.collapsed && (
                  <>
                    <label className={labelCls}>
                      Steps
                      <input
                        type="number"
                        min={MIN_LANE_STEPS}
                        max={MAX_LANE_STEPS}
                        value={lane.length}
                        aria-label={`Length of ${lane.name}`}
                        onChange={(e) => updateLane(lane.id, (l) => setLaneLength(l, Number(e.target.value) || 1))}
                        className={`${selectCls} w-14`}
                      />
                    </label>
                    <label className={labelCls}>
                      Rate
                      <select
                        value={lane.division}
                        aria-label={`Clock division of ${lane.name}`}
                        onChange={(e) => updateLane(lane.id, (l) => ({ ...l, division: e.target.value as LaneDivision }))}
                        className={selectCls}
                      >
                        {LANE_DIVISIONS.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className={labelCls}>
                      Ch
                      <select
                        value={lane.midiChannel}
                        aria-label={`MIDI channel of ${lane.name}`}
                        onChange={(e) => updateLane(lane.id, (l) => ({ ...l, midiChannel: Number(e.target.value) }))}
                        className={selectCls}
                      >
                        {Array.from({ length: 16 }, (_, i) => (
                          <option key={i + 1} value={i + 1}>
                            {i + 1}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className={labelCls}>
                      Target
                      <select
                        value={targetKey(lane.target)}
                        aria-label={`Target of ${lane.name}`}
                        onChange={(e) => {
                          const opt = targetOptions.find((o) => targetKey(o) === e.target.value);
                          if (opt) updateLane(lane.id, (l) => ({ ...l, target: { kind: opt.kind, ...(opt.id ? { id: opt.id } : {}) } }));
                        }}
                        className={`${selectCls} max-w-[160px]`}
                      >
                        {!targetOptions.some((o) => targetKey(o) === targetKey(lane.target)) && (
                          <option value={targetKey(lane.target)}>{lane.target.id ?? lane.target.kind}</option>
                        )}
                        {targetOptions.map((o) => (
                          <option key={targetKey(o)} value={targetKey(o)}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
                {evActive && (
                  <span
                    aria-label={`Evolving ${lane.name}`}
                    className="px-1.5 py-0.5 rounded border border-emerald-500/60 bg-emerald-500/10 text-[10px] text-emerald-200"
                  >
                    Evolve {evEvery > 1 ? `÷${evEvery}` : ''}
                  </span>
                )}
                <button
                  type="button"
                  aria-label={`Mute ${lane.name}`}
                  aria-pressed={lane.mute}
                  onClick={(e) => {
                    e.stopPropagation();
                    updateLane(lane.id, (l) => ({ ...l, mute: !l.mute }));
                  }}
                  className={toggleCls(lane.mute, 'border-amber-500 bg-amber-500/20 text-amber-200')}
                >
                  Mute
                </button>
                <button
                  type="button"
                  aria-label={`Solo ${lane.name}`}
                  aria-pressed={lane.solo}
                  onClick={(e) => {
                    e.stopPropagation();
                    updateLane(lane.id, (l) => ({ ...l, solo: !l.solo }));
                  }}
                  className={toggleCls(lane.solo, 'border-emerald-500 bg-emerald-500/20 text-emerald-200')}
                >
                  Solo
                </button>
                <button
                  type="button"
                  aria-label={`Delete lane ${lane.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteLane(lane.id);
                  }}
                  className={`${btnCls} hover:!border-red-500`}
                >
                  <Trash2 size={12} />
                </button>
              </div>

              {/* Always-visible Polyrhythmic Drift Strip */}
              <div
                className="flex items-center gap-1 overflow-x-auto pt-0.5"
                aria-label={`Step strip of ${lane.name}`}
                data-testid={`lane-drift-strip-${idx}`}
              >
                <span className="text-[10px] font-mono text-[#8e9ab0] shrink-0 w-12">
                  {lane.length}·{lane.division}
                </span>
                <div className="flex gap-1 min-w-0">
                  {lane.steps.map((s, i) => {
                    const isHead = head === i;
                    const isSelectedStep = selected && i === stepIdx;
                    const chordCount = stepNotes(s).length;
                    return (
                      <button
                        key={i}
                        type="button"
                        aria-label={`${lane.name} step ${i + 1}${s.on ? (chordCount > 1 ? ` chord (${chordCount} notes)` : ` ${noteName(s.midi)}`) : ' off'}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelLaneId(lane.id);
                          setSelStep(i);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          updateStep(lane, i, { on: !s.on });
                        }}
                        title={`Step ${i + 1}${s.on ? `: ${stepNotes(s).map(noteName).join(' ')}` : ' (off)'}${s.ratchets > 1 ? ` · ×${s.ratchets}` : ''}${s.probability < 1 ? ` · ${Math.round(s.probability * 100)}%` : ''} (double-click to toggle)`}
                        className={`relative h-5 min-w-[16px] px-0.5 rounded-sm border text-[9px] font-mono flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                          isHead
                            ? 'bg-white text-black border-white font-bold'
                            : s.on
                              ? s.tie
                                ? 'bg-sky-500/40 text-sky-100 border-sky-400/70'
                                : chordCount > 1
                                  ? 'bg-fuchsia-500/35 text-fuchsia-100 border-fuchsia-400/70'
                                  : 'bg-rose-500/35 text-rose-100 border-rose-500/70'
                              : i % 4 === 0
                                ? 'bg-[#161b29] text-[#5e6a82] border-[#262e42]'
                                : 'bg-[#0b0d12] text-[#454f63] border-[#1d2332]'
                        } ${isSelectedStep ? 'ring-1 ring-sky-400' : ''}`}
                      >
                        {s.on ? (s.tie ? '—' : chordCount > 1 ? `C${chordCount}` : s.ratchets > 1 ? `×${s.ratchets}` : '●') : i + 1}
                        {s.on && s.glide && (
                          <span aria-hidden="true" className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-sky-400" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Note Grid (Polyphonic Chord Stacking + Single Note Mode) */}
      {selLane && step && (
        <section className={panelCls} aria-label={`Note grid for ${selLane.name}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className={headCls}>Note Grid — {selLane.name}</span>
              <button type="button" aria-label="Scroll notes up an octave" className={btnCls} onClick={() => setRangeShift((s) => Math.min(60, s + 12))}>
                Oct +
              </button>
              <button type="button" aria-label="Scroll notes down an octave" className={btnCls} onClick={() => setRangeShift((s) => Math.max(-36, s - 12))}>
                Oct −
              </button>
            </div>
            <div className="inline-flex items-center gap-1" role="group" aria-label="Note grid input mode">
              <span className="text-[11px] text-[#8e9ab0]">Grid:</span>
              <button
                type="button"
                aria-pressed={gridMode === 'chord'}
                onClick={() => setGridMode('chord')}
                className={toggleCls(gridMode === 'chord', 'border-fuchsia-500 bg-fuchsia-500/20 text-fuchsia-200 font-semibold')}
              >
                <Layers size={12} /> Chord Stack
              </button>
              <button
                type="button"
                aria-pressed={gridMode === 'single'}
                onClick={() => setGridMode('single')}
                className={toggleCls(gridMode === 'single', 'border-rose-500 bg-rose-500/20 text-rose-200 font-semibold')}
              >
                Single
              </button>
            </div>
          </div>

          <div className="overflow-auto max-h-[420px] border border-[#222836] rounded" data-testid="polyseq-grid-scroll">
            <div style={{ width: 44 + selLane.length * CELL }}>
              {rows.map((m) => (
                <div key={m} className="flex" style={{ height: 18 }}>
                  <div
                    className={`sticky left-0 z-10 shrink-0 text-[9px] font-mono px-1 flex items-center border-b border-[#222836] ${isBlack(m) ? 'bg-[#10131b] text-[#8e9ab0]' : 'bg-[#1a2030] text-[#e8ecf4]'}`}
                    style={{ width: 44 }}
                  >
                    {noteName(m)}
                  </div>
                  {selLane.steps.map((s, i) => {
                    const notesInStep = stepNotes(s);
                    const active = notesInStep.includes(m);
                    const isChordCell = active && notesInStep.length > 1;
                    const playing = playheads[selLane.id] === i;
                    const outOfKey = !isInKey(m, keyOf(pattern), pattern.customScales ?? []);
                    return (
                      <button
                        key={i}
                        type="button"
                        aria-label={`Step ${i + 1} ${noteName(m)}${active ? ' on' : ''}`}
                        data-out-of-key={outOfKey || undefined}
                        aria-pressed={active}
                        onClick={() => {
                          setSelStep(i);
                          const snapped = snapToPatternKey(pattern, m);
                          if (gridMode === 'chord') {
                            replaceStep(selLane, i, toggleStepNote(s, snapped));
                          } else if (active) {
                            updateStep(selLane, i, { on: false, notes: undefined });
                          } else {
                            updateStep(selLane, i, { on: true, midi: snapped, notes: undefined });
                          }
                        }}
                        style={{ width: CELL, ...(active ? { opacity: 0.35 + 0.65 * s.velocity } : {}) }}
                        className={`shrink-0 border-b border-r border-[#222836] cursor-pointer ${
                          active
                            ? isChordCell
                              ? 'bg-fuchsia-500'
                              : 'bg-rose-500'
                            : playing
                              ? 'bg-white/15'
                              : i === stepIdx
                                ? 'bg-sky-500/10'
                                : outOfKey
                                  ? 'bg-[#07080b]'
                                  : isBlack(m)
                                    ? 'bg-[#0b0d12]'
                                    : i % 4 === 0
                                      ? 'bg-[#141824]'
                                      : 'bg-[#10131b]'
                        } ${active && i === stepIdx ? 'outline outline-1 outline-white' : ''}`}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          {/* Velocity bars */}
          <div className="overflow-x-auto">
            <div className={headCls}>Velocity</div>
            <div
              role="group"
              aria-label="Velocity bars"
              className="relative flex touch-none select-none border border-[#222836] rounded bg-[#0b0d12]"
              style={{ width: selLane.length * CELL, height: 56 }}
              onPointerDown={(e) => {
                velDragging.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
                onVelPointer(e, selLane);
              }}
              onPointerMove={(e) => velDragging.current && onVelPointer(e, selLane)}
              onPointerUp={() => (velDragging.current = false)}
              onPointerCancel={() => (velDragging.current = false)}
            >
              {selLane.steps.map((s, i) => (
                <div key={i} className="relative" style={{ width: CELL }} aria-label={`Velocity step ${i + 1}: ${s.on ? Math.round(s.velocity * 127) : 'off'}`}>
                  {s.on && (
                    <div
                      className={`absolute bottom-0 left-[3px] right-[3px] rounded-t ${playheads[selLane.id] === i ? 'bg-white' : stepNotes(s).length > 1 ? 'bg-fuchsia-500' : 'bg-rose-500'}`}
                      style={{ height: `${s.velocity * 100}%` }}
                    />
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Step Inspector (with 1-click Triad / 7th Chord Stacking) */}
          <div className="flex flex-wrap items-center gap-3 border-t border-[#222836] pt-2" role="group" aria-label={`Step inspector, step ${stepIdx + 1}`}>
            <span className={headCls}>Step {stepIdx + 1}</span>
            <label className={labelCls}>
              <input
                type="checkbox"
                checked={step.on}
                aria-label="Step on"
                onChange={(e) => updateStep(selLane, stepIdx, { on: e.target.checked })}
              />
              On
            </label>
            <label className={labelCls}>
              Root
              <input
                type="number"
                min={0}
                max={127}
                value={step.midi}
                aria-label="Step MIDI note"
                onChange={(e) => {
                  const nextRoot = snapToPatternKey(pattern, Number(e.target.value));
                  const delta = nextRoot - step.midi;
                  const shiftedNotes =
                    step.notes && step.notes.length > 1
                      ? step.notes.map((n) => snapToPatternKey(pattern, clampInt(n + delta, 0, 127)))
                      : undefined;
                  updateStep(selLane, stepIdx, { midi: nextRoot, notes: shiftedNotes });
                }}
                className={`${selectCls} w-14`}
              />
              <span className="font-mono text-[#e8ecf4]" data-testid="step-notes-label">
                {activeStepNotes.length > 0 ? activeStepNotes.map(noteName).join(' · ') : noteName(step.midi)}
              </span>
            </label>
            <div className="inline-flex items-center gap-1" role="group" aria-label="Step chord helpers">
              <button
                type="button"
                aria-label="Stack triad on step"
                onClick={() => {
                  const chord = buildScaleChord(pattern, step.midi, 3);
                  updateStep(selLane, stepIdx, { on: true, midi: chord[0], notes: chord });
                }}
                className={btnCls}
              >
                +Triad
              </button>
              <button
                type="button"
                aria-label="Stack 7th chord on step"
                onClick={() => {
                  const chord = buildScaleChord(pattern, step.midi, 4);
                  updateStep(selLane, stepIdx, { on: true, midi: chord[0], notes: chord });
                }}
                className={btnCls}
              >
                +7th
              </button>
              {activeStepNotes.length > 1 && (
                <button
                  type="button"
                  aria-label="Collapse chord to single note"
                  onClick={() => updateStep(selLane, stepIdx, { notes: undefined })}
                  className={btnCls}
                >
                  Mono
                </button>
              )}
            </div>
            <label className={labelCls}>
              Velocity
              <input
                type="range"
                min={1}
                max={127}
                value={Math.round(step.velocity * 127)}
                aria-label="Step velocity"
                onChange={(e) => updateStep(selLane, stepIdx, { velocity: Number(e.target.value) / 127 })}
                className="w-24 accent-rose-500"
              />
              <span className="font-mono w-7">{Math.round(step.velocity * 127)}</span>
            </label>
            <label className={labelCls}>
              Gate
              <input
                type="number"
                min={0.05}
                max={8}
                step={0.05}
                value={Number(step.gate.toFixed(2))}
                aria-label="Step gate length"
                onChange={(e) => updateStep(selLane, stepIdx, { gate: Number(e.target.value) })}
                className={`${selectCls} w-16`}
              />
            </label>
            <label className={labelCls}>
              Prob
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(step.probability * 100)}
                aria-label="Step probability percent"
                onChange={(e) => updateStep(selLane, stepIdx, { probability: Number(e.target.value) / 100 })}
                className="w-24 accent-rose-500"
              />
              <span className="font-mono w-9">{Math.round(step.probability * 100)}%</span>
            </label>
            <label className={labelCls}>
              Ratchets
              <input
                type="number"
                min={1}
                max={8}
                value={step.ratchets}
                aria-label="Step ratchets"
                onChange={(e) => updateStep(selLane, stepIdx, { ratchets: Number(e.target.value) })}
                className={`${selectCls} w-14`}
              />
            </label>
            <button
              type="button"
              aria-label="Glide"
              aria-pressed={step.glide}
              onClick={() => updateStep(selLane, stepIdx, { glide: !step.glide })}
              className={toggleCls(step.glide, 'border-sky-500 bg-sky-500/20 text-sky-200')}
            >
              Glide
            </button>
            <button
              type="button"
              aria-label="Tie"
              aria-pressed={step.tie}
              onClick={() => updateStep(selLane, stepIdx, { tie: !step.tie })}
              className={toggleCls(step.tie, 'border-sky-500 bg-sky-500/20 text-sky-200')}
            >
              Tie
            </button>
            <div className={labelCls} role="group" aria-label="Loop condition">
              <input
                type="checkbox"
                checked={!!step.loop}
                aria-label="Loop condition enabled"
                onChange={(e) => {
                  const next = { ...step };
                  if (e.target.checked) next.loop = { n: 1, m: 2 };
                  else delete next.loop;
                  updateLane(selLane.id, (l) => ({
                    ...l,
                    steps: l.steps.map((s, k) => (k === stepIdx ? normalizeStep(next) : s)),
                  }));
                }}
              />
              Play on loop
              <input
                type="number"
                min={1}
                max={step.loop?.m ?? 16}
                disabled={!step.loop}
                value={step.loop?.n ?? 1}
                aria-label="Loop condition N"
                onChange={(e) => updateStep(selLane, stepIdx, { loop: { n: Number(e.target.value), m: step.loop?.m ?? 2 } })}
                className={`${selectCls} w-12`}
              />
              of
              <input
                type="number"
                min={1}
                max={16}
                disabled={!step.loop}
                value={step.loop?.m ?? 2}
                aria-label="Loop condition M"
                onChange={(e) => updateStep(selLane, stepIdx, { loop: { n: step.loop?.n ?? 1, m: Number(e.target.value) } })}
                className={`${selectCls} w-12`}
              />
            </div>
            <button
              type="button"
              aria-label="Reset step"
              onClick={() =>
                updateLane(selLane.id, (l) => ({ ...l, steps: l.steps.map((s, k) => (k === stepIdx ? createStep() : s)) }))
              }
              className={btnCls}
            >
              Reset
            </button>
          </div>
        </section>
      )}

      {selLane && (
        <EvolvePanel
          pattern={pattern}
          lane={selLane}
          onChange={onChange}
          onEvolveNow={onEvolveNow}
          onResetEvolved={onResetEvolved}
        />
      )}

      {/* CC lanes */}
      {selLane && (
        <section className={panelCls} aria-label={`CC lanes for ${selLane.name}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className={headCls}>CC lanes — {selLane.name}</span>
            <label className={labelCls}>
              CC
              <input
                type="number"
                min={0}
                max={127}
                value={newCc}
                aria-label="New CC number"
                onChange={(e) => setNewCc(clampInt(Number(e.target.value), 0, 127))}
                className={`${selectCls} w-14`}
              />
            </label>
            <button
              type="button"
              aria-label="Add CC lane"
              className={btnCls}
              onClick={() =>
                updateLane(selLane.id, (l) => ({
                  ...l,
                  ccLanes: [...l.ccLanes, { id: polyId('cc'), cc: newCc, values: Array(l.length).fill(null) }],
                }))
              }
            >
              <Plus size={13} /> Add CC lane
            </button>
          </div>
          {selLane.ccLanes.length === 0 && <p className="text-xs text-[#8e9ab0]">No CC lanes. Default CC is 74 (filter cutoff).</p>}
          {selLane.ccLanes.map((cc) => (
            <div key={cc.id} className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <label className={labelCls}>
                  CC
                  <input
                    type="number"
                    min={0}
                    max={127}
                    value={cc.cc}
                    aria-label={`CC number for lane ${cc.id}`}
                    onChange={(e) =>
                      updateLane(selLane.id, (l) => ({
                        ...l,
                        ccLanes: l.ccLanes.map((c) => (c.id === cc.id ? { ...c, cc: clampInt(Number(e.target.value), 0, 127) } : c)),
                      }))
                    }
                    className={`${selectCls} w-14`}
                  />
                </label>
                <span className="text-[10px] text-[#8e9ab0]">drag to set · shift/right-click clears</span>
                <button
                  type="button"
                  aria-label={`Delete CC ${cc.cc} lane`}
                  className={`${btnCls} hover:!border-red-500`}
                  onClick={() => updateLane(selLane.id, (l) => ({ ...l, ccLanes: l.ccLanes.filter((c) => c.id !== cc.id) }))}
                >
                  <Trash2 size={12} />
                </button>
              </div>
              <div className="overflow-x-auto">
                <div
                  role="group"
                  aria-label={`CC ${cc.cc} values`}
                  className="flex touch-none select-none border border-[#222836] rounded bg-[#0b0d12]"
                  style={{ width: selLane.length * CELL, height: 56 }}
                  onContextMenu={(e) => e.preventDefault()}
                  onPointerDown={(e) => {
                    ccDragging.current = true;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    onCcPointer(e, selLane, cc);
                  }}
                  onPointerMove={(e) => ccDragging.current && onCcPointer(e, selLane, cc)}
                  onPointerUp={() => (ccDragging.current = false)}
                  onPointerCancel={() => (ccDragging.current = false)}
                >
                  {cc.values.map((v, i) => (
                    <div
                      key={i}
                      className="relative"
                      style={{ width: CELL }}
                      aria-label={`CC ${cc.cc} step ${i + 1}: ${v == null ? 'empty' : v}`}
                    >
                      {v != null && (
                        <div className="absolute bottom-0 left-[3px] right-[3px] rounded-t bg-sky-500" style={{ height: `${(v / 127) * 100}%` }} />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

export default PolySeqScreen;
