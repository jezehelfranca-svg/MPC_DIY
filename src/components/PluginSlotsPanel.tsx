import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Plus, SlidersHorizontal, Trash2, X } from 'lucide-react';
import {
  MAX_SLOTS_PER_CHAIN,
  addSlot,
  getChain,
  moveSlot,
  readBuiltinParamsFromState,
  removeSlot,
  setSlotBypass,
  setSlotMix,
  setSlotState,
  targetKey,
} from '../engine/plugins/pluginSlots';
import type { ChainTarget, PluginChains, PluginSlot } from '../engine/plugins/pluginSlots';
import type { PluginChainRuntime, SlotStatus } from '../engine/plugins/pluginChain';
import type { UnifiedParamDescriptor } from '../engine/plugins/knobMapping';
import type { MpcFxPlugin, PadFxScope } from '../engine/fx/types';
import { BUILTIN_FX_PLUGINS, getPluginDefaultParams, getPluginParams } from '../engine/fx/pluginRegistry';
import { BUNDLED_FX_WAMS, BUNDLED_WAMS } from '../engine/wam/bundled/manifest';

export interface PluginSlotsPanelProps {
  /** Which bus this chain targets (`master`, `pad`, or `track:<id>`). */
  target?: ChainTarget;
  /** Heading label shown at the top of the panel. */
  title?: string;
  /** Insert chain (max 4 slots). */
  chain: PluginSlot[];
  onChange: (next: PluginSlot[]) => void;
  /** Live runtime, or null before audio is started. */
  runtime: PluginChainRuntime | null;
  /** Available built-in & community AudioWorklet plugins (defaults to BitBratz + GenLoss). */
  builtinPlugins?: readonly MpcFxPlugin[];
  /** Currently focused slot receiving K1–K8 (CC20–27) hardware knobs. */
  focusedSlotId?: string | null;
  /** Called when the user clicks K1–K8 on a slot. */
  onFocusSlot?: (slotId: string | null) => void;
  /** Optional Pad FX scope control (shown when `target.type === 'pad'`). */
  padFxScope?: PadFxScope;
  onPadFxScopeChange?: (scope: PadFxScope) => void;
  /** Called when a user edits a live parameter via an inline knob slider. */
  onParamChange?: (slotId: string, paramId: string, value: number) => void;
}

const DEFAULT_MASTER: ChainTarget = { type: 'master' };
const SLOT_COUNT = MAX_SLOTS_PER_CHAIN;

const btnClass =
  'inline-flex min-h-[40px] min-w-[40px] items-center justify-center gap-1 rounded border border-[#2a3142] bg-[#141824] px-2 text-[11px] font-semibold text-[#96a2b8] transition-colors hover:border-[#4a5775] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer sm:min-h-[28px] sm:min-w-[26px] sm:px-1.5 sm:text-[10px]';

const toggleClass = (on: boolean, tone: 'amber' | 'rose' | 'sky' | 'emerald' = 'amber'): string => {
  const onTone =
    tone === 'rose'
      ? 'bg-rose-500/25 border-rose-400 text-rose-100'
      : tone === 'sky'
        ? 'bg-sky-500/25 border-sky-400 text-sky-100'
        : tone === 'emerald'
          ? 'bg-emerald-500/25 border-emerald-400 text-emerald-100'
          : 'bg-amber-500/25 border-amber-400 text-amber-100';
  return `${btnClass} ${on ? onTone : ''}`;
};

const chipTone: Record<SlotStatus, string> = {
  loading: 'border-amber-500/50 bg-amber-950/40 text-amber-200',
  ready: 'border-emerald-500/50 bg-emerald-950/40 text-emerald-200',
  error: 'border-rose-500/50 bg-rose-950/40 text-rose-200',
};

const GuiMount: React.FC<{ runtime: PluginChainRuntime | null; slotId: string }> = ({ runtime, slotId }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let mounted: Element | null = null;
    const host = hostRef.current;
    setFailure(null);
    const wam = runtime?.getWam(slotId) ?? null;
    if (!wam) {
      setFailure('Plugin is not loaded yet.');
      return;
    }
    (async () => {
      try {
        const el = await wam.createGui();
        if (cancelled || !host) {
          // Created after the panel closed: still run the plugin's GUI teardown.
          try { (wam.module as unknown as { destroyGui?: (el: Element) => void }).destroyGui?.(el); } catch { /* ignore */ }
          return;
        }
        host.appendChild(el);
        mounted = el;
      } catch (e) {
        if (!cancelled) setFailure(`This plugin has no usable GUI (${e instanceof Error ? e.message : String(e)}).`);
      }
    })();
    return () => {
      cancelled = true;
      if (mounted) {
        // Let the plugin tear down its own UI (unmounts components, cancels callbacks).
        try { (wam.module as unknown as { destroyGui?: (el: Element) => void }).destroyGui?.(mounted); } catch { /* ignore */ }
        if (mounted.parentNode) mounted.parentNode.removeChild(mounted);
      }
    };
  }, [runtime, slotId]);

  return (
    <div className="mt-2 rounded border border-[#1f2533] bg-[#0a0d14] p-2" data-testid={`plugin-gui-${slotId}`}>
      <div ref={hostRef} className="max-w-full overflow-auto" />
      {failure && <p className="text-[11px] text-rose-200">{failure}</p>}
    </div>
  );
};

interface SlotKnobsProps {
  slot: PluginSlot;
  runtime: PluginChainRuntime | null;
  descriptors: UnifiedParamDescriptor[];
  isFocused: boolean;
  onParamChange: (paramId: string, value: number) => void;
}

function formatParamValue(desc: UnifiedParamDescriptor, value: number): string {
  if (desc.valueLabels) {
    const idx = Math.round(value - desc.min);
    if (idx >= 0 && idx < desc.valueLabels.length) return desc.valueLabels[idx];
  }
  const span = desc.max - desc.min;
  const formatted = span >= 100 ? Math.round(value).toString() : value.toFixed(span <= 2 ? 2 : 1);
  return desc.unit ? `${formatted} ${desc.unit}` : formatted;
}

function sameParamValues(a: Record<string, number>, b: Record<string, number>): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (Math.abs((a[k] ?? Number.NaN) - (b[k] ?? Number.NaN)) > 1e-6) return false;
  }
  return true;
}

const SlotKnobs: React.FC<SlotKnobsProps> = ({ slot, runtime, descriptors, isFocused, onParamChange }) => {
  const [liveValues, setLiveValues] = useState<Record<string, number>>(() =>
    slot.source === 'builtin' ? readBuiltinParamsFromState(slot.state) : {},
  );

  useEffect(() => {
    if (slot.source === 'builtin') {
      setLiveValues(readBuiltinParamsFromState(slot.state));
      return;
    }
    if (!runtime) return;
    let cancelled = false;
    let inFlight = false;
    const refresh = () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      void runtime.getParamValues(slot.id).then((vals) => {
        if (!cancelled && Object.keys(vals).length > 0) {
          setLiveValues((prev) => (sameParamValues(prev, vals) ? prev : vals));
        }
      }).finally(() => {
        inFlight = false;
      });
    };
    refresh();
    if (!isFocused) {
      return () => {
        cancelled = true;
      };
    }
    const timer = window.setInterval(refresh, 100);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [runtime, slot.id, slot.source, slot.state, isFocused]);

  if (descriptors.length === 0) {
    return (
      <p className="mt-1 rounded border border-[#1f2533] bg-[#0a0d14] px-2 py-1.5 text-[11px] text-[#7f8ba1]">
        No automatable parameters exposed yet.
      </p>
    );
  }

  return (
    <div
      className="mt-1 grid grid-cols-1 gap-1.5 rounded border border-[#1f2533] bg-[#0a0d14] p-2 sm:grid-cols-2"
      data-testid={`plugin-knobs-${slot.id}`}
    >
      {descriptors.slice(0, 8).map((desc, idx) => {
        const value = Number.isFinite(liveValues[desc.id]) ? liveValues[desc.id] : desc.defaultValue;
        const step = desc.valueLabels ? 1 : (desc.step ?? (desc.max - desc.min) / 100);
        const inputId = `slot-${slot.id}-param-${desc.id}`;
        return (
          <div key={desc.id} className="flex flex-col gap-0.5">
            <div className="flex items-center justify-between gap-1 text-[10px]">
              <label htmlFor={inputId} className="flex min-w-0 items-center gap-1 truncate text-[#cbd5e1]">
                <span
                  className={`shrink-0 rounded px-1 font-mono text-[9px] font-bold ${
                    isFocused ? 'bg-amber-500/30 text-amber-200' : 'bg-[#1a2030] text-[#7f8ba1]'
                  }`}
                >
                  K{idx + 1}
                </span>
                <span className="truncate">{desc.label}</span>
              </label>
              <span className="shrink-0 font-mono tabular-nums text-sky-300">
                {formatParamValue(desc, value)}
              </span>
            </div>
            <input
              id={inputId}
              type="range"
              min={desc.min}
              max={desc.max}
              step={step > 0 ? step : 0.01}
              value={Math.min(desc.max, Math.max(desc.min, value))}
              onChange={(e) => {
                const next = Number(e.target.value);
                setLiveValues((prev) => ({ ...prev, [desc.id]: next }));
                onParamChange(desc.id, next);
              }}
              className="h-5 w-full accent-amber-400"
            />
          </div>
        );
      })}
    </div>
  );
};

export const PluginSlotsPanel: React.FC<PluginSlotsPanelProps> = ({
  target = DEFAULT_MASTER,
  title,
  chain,
  onChange,
  runtime,
  builtinPlugins = BUILTIN_FX_PLUGINS,
  focusedSlotId = null,
  onFocusSlot,
  padFxScope,
  onPadFxScopeChange,
  onParamChange,
}) => {
  const [pickerIndex, setPickerIndex] = useState<number | null>(null);
  const [openGui, setOpenGui] = useState<string | null>(null);
  const [openKnobs, setOpenKnobs] = useState<Set<string>>(() => new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [, setTick] = useState(0);

  const key = targetKey(target);
  const heading =
    title ?? (target.type === 'master' ? 'Master Inserts' : target.type === 'pad' ? 'Pad FX Inserts' : 'Track Inserts');

  const chains = (): PluginChains => ({ [key]: chain });
  const commit = (next: PluginChains) => onChange(getChain(next, target));

  const statusOf = (id: string): { status: SlotStatus; error?: string } =>
    runtime?.getStatus(id) ?? { status: 'ready' };

  const anyLoading = chain.some((s) => runtime && statusOf(s.id).status === 'loading');
  useEffect(() => {
    if (!anyLoading || !runtime) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 400);
    return () => window.clearInterval(t);
  }, [anyLoading, runtime]);

  // Close the GUI area if its slot disappears.
  useEffect(() => {
    if (openGui && !chain.some((s) => s.id === openGui)) setOpenGui(null);
  }, [chain, openGui]);

  // Reset picker when switching targets.
  useEffect(() => {
    setPickerIndex(null);
    setOpenGui(null);
    setNotice(null);
  }, [key]);

  const handleAddWam = (wamId: string) => {
    const res = addSlot(chains(), target, { kind: 'fx', source: 'wam', pluginId: wamId });
    setPickerIndex(null);
    if (!res.ok) {
      setNotice(res.reason ?? 'Could not add plugin');
      return;
    }
    setNotice(null);
    commit(res.chains);
  };

  const handleAddBuiltin = (plugin: MpcFxPlugin) => {
    const res = addSlot(chains(), target, {
      kind: 'fx',
      source: 'builtin',
      pluginId: plugin.id,
      state: { params: getPluginDefaultParams(plugin) },
    });
    setPickerIndex(null);
    if (!res.ok) {
      setNotice(res.reason ?? 'Could not add plugin');
      return;
    }
    setNotice(null);
    if (res.slot) {
      setOpenKnobs((prev) => new Set(prev).add(res.slot!.id));
    }
    commit(res.chains);
  };

  const handleToggleKnobs = (slotId: string) => {
    setOpenKnobs((prev) => {
      const next = new Set(prev);
      if (next.has(slotId)) next.delete(slotId);
      else next.add(slotId);
      return next;
    });
  };

  const handleSlotParamChange = (slot: PluginSlot, paramId: string, value: number) => {
    runtime?.setParamValue(slot.id, paramId, value);
    onParamChange?.(slot.id, paramId, value);
    if (slot.source === 'builtin') {
      const prevParams = readBuiltinParamsFromState(slot.state);
      commit(setSlotState(chains(), target, slot.id, { params: { ...prevParams, [paramId]: value } }));
    }
  };

  const getDescriptors = (slot: PluginSlot): UnifiedParamDescriptor[] => {
    if (slot.source === 'builtin') {
      const p = builtinPlugins.find((x) => x.id === slot.pluginId);
      if (!p) return [];
      return getPluginParams(p).map((d) => ({
        id: d.id,
        label: d.label,
        min: d.min,
        max: d.max,
        defaultValue: d.defaultValue,
        ...(d.step ? { step: d.step } : {}),
        ...(d.unit ? { unit: d.unit } : {}),
        ...(d.valueLabels ? { valueLabels: d.valueLabels } : {}),
      }));
    }
    return runtime?.getParamDescriptors(slot.id) ?? [];
  };

  const slots: Array<PluginSlot | null> = Array.from({ length: SLOT_COUNT }, (_, i) => chain[i] ?? null);

  return (
    <section
      className="flex flex-col gap-2 rounded-md border border-[#1f2533] bg-[#0d1018] p-2.5"
      data-testid="plugin-slots-panel"
      aria-label={heading}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#96a2b8]">{heading}</span>
          {target.type === 'pad' && onPadFxScopeChange && padFxScope && (
            <div
              role="group"
              aria-label="Pad FX Scope"
              className="flex items-center rounded border border-[#222836] bg-[#0a0d14] p-0.5 text-[10px]"
            >
              {(
                [
                  { id: 'selected', label: 'Selected Pads' },
                  { id: 'all', label: 'All Pads' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={padFxScope === opt.id}
                  onClick={() => onPadFxScopeChange(opt.id)}
                  className={`rounded px-2 py-0.5 font-semibold cursor-pointer ${
                    padFxScope === opt.id ? 'bg-violet-600 text-white' : 'text-[#8e9ab0] hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <span className="font-mono text-[10px] text-[#7f8ba1]">
          {chain.length}/{SLOT_COUNT}
        </span>
      </div>

      {notice && (
        <div role="alert" className="rounded border border-rose-500/50 bg-rose-950/40 px-2 py-1 text-[11px] text-rose-200">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {slots.map((slot, i) => {
          if (!slot) {
            const isFirstEmpty = i === chain.length;
            return (
              <div
                key={`empty-${i}`}
                className="flex flex-col rounded border border-dashed border-[#2a3142] bg-[#0a0d14] p-2"
                data-testid={`plugin-slot-${i}`}
              >
                <div className="mb-1 font-mono text-[10px] text-[#7f8ba1]">SLOT {i + 1}</div>
                {isFirstEmpty && pickerIndex === i ? (
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-col gap-1">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-amber-300/80">
                        Built-in &amp; Community FX
                      </span>
                      <ul className="flex flex-col gap-1" aria-label="Built-in FX plugins">
                        {builtinPlugins.map((p) => (
                          <li key={p.id}>
                            <button
                              type="button"
                              onClick={() => handleAddBuiltin(p)}
                              className="flex min-h-[44px] w-full flex-col items-start justify-center rounded border border-[#2a3142] bg-[#141824] px-2 py-1 text-left hover:border-amber-400 cursor-pointer"
                            >
                              <span className="text-xs font-semibold text-[#e2e8f0]">{p.name}</span>
                              <span className="text-[10px] text-[#7f8ba1]">
                                {p.author} · {p.builtIn ? 'Built-in Worklet' : 'Community Worklet'}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-sky-300/80">
                        WAM 2.0 Plugins
                      </span>
                      <ul className="flex flex-col gap-1" aria-label="Bundled WAM plugins">
                        {BUNDLED_FX_WAMS.map((w) => (
                          <li key={w.id}>
                            <button
                              type="button"
                              onClick={() => handleAddWam(w.id)}
                              className="flex min-h-[44px] w-full flex-col items-start justify-center rounded border border-[#2a3142] bg-[#141824] px-2 py-1 text-left hover:border-sky-400 cursor-pointer"
                            >
                              <span className="text-xs font-semibold text-[#e2e8f0]">{w.name}</span>
                              <span className="text-[10px] text-[#7f8ba1]">
                                {w.author} · {w.license}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <button type="button" onClick={() => setPickerIndex(null)} className={`${btnClass} w-full`}>
                      <X size={12} /> Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={!isFirstEmpty}
                    onClick={() => setPickerIndex(i)}
                    className="flex min-h-[44px] items-center justify-center gap-1 rounded border border-sky-700/60 bg-sky-950/40 px-2 text-[11px] font-semibold text-sky-200 hover:border-sky-400 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                  >
                    <Plus size={12} /> Add plugin
                  </button>
                )}
              </div>
            );
          }

          const isBuiltin = slot.source === 'builtin';
          const builtinDef = isBuiltin ? builtinPlugins.find((b) => b.id === slot.pluginId) : undefined;
          const wamDef = !isBuiltin ? BUNDLED_WAMS.find((b) => b.id === slot.pluginId) : undefined;
          const name = builtinDef?.name ?? wamDef?.name ?? slot.pluginId;
          const st = runtime ? statusOf(slot.id) : { status: 'ready' as SlotStatus };
          const open = openGui === slot.id;
          const knobsShown = openKnobs.has(slot.id) || isBuiltin;
          const isFocused = focusedSlotId === slot.id;
          const mixId = `plugin-mix-${key}-${slot.id}`;
          const descriptors = getDescriptors(slot);

          return (
            <div
              key={slot.id}
              className={`flex min-w-0 flex-col gap-2 rounded border p-2 sm:col-span-1 ${
                isFocused ? 'border-amber-400/70 bg-[#171b28]' : 'border-[#2a3142] bg-[#141824]'
              }`}
              data-testid={`plugin-slot-${i}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-mono text-[10px] text-[#7f8ba1]">
                    <span>SLOT {i + 1}</span>
                    <span className="rounded bg-[#0d1018] px-1 text-[9px] uppercase text-[#96a2b8]">
                      {isBuiltin ? 'FX' : 'WAM'}
                    </span>
                  </div>
                  <div className="truncate text-xs font-semibold text-[#e2e8f0]">{name}</div>
                </div>
                <span
                  data-testid={`plugin-status-${i}`}
                  title={st.error}
                  className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${chipTone[st.status]}`}
                >
                  {st.status}
                </span>
              </div>
              {st.status === 'error' && st.error && (
                <p className="break-words text-[11px] text-rose-200">{st.error}</p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-1">
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    aria-pressed={slot.bypass}
                    onClick={() => commit(setSlotBypass(chains(), target, slot.id, !slot.bypass))}
                    className={toggleClass(slot.bypass, 'rose')}
                  >
                    {isFocused && descriptors.length <= 6 && (
                      <span className="rounded bg-amber-500/30 px-1 font-mono text-[9px] font-bold text-amber-200">
                        K7
                      </span>
                    )}
                    Bypass
                  </button>
                  {!isBuiltin && (
                    <button
                      type="button"
                      aria-expanded={open}
                      disabled={st.status !== 'ready' || !runtime}
                      onClick={() => setOpenGui(open ? null : slot.id)}
                      className={toggleClass(open, 'sky')}
                    >
                      {open ? 'Close' : 'Open'}
                    </button>
                  )}
                  {!isBuiltin && (
                    <button
                      type="button"
                      aria-expanded={knobsShown}
                      disabled={st.status !== 'ready'}
                      onClick={() => handleToggleKnobs(slot.id)}
                      className={toggleClass(knobsShown, 'emerald')}
                      title="Show K1–K8 parameter sliders"
                    >
                      <SlidersHorizontal size={11} /> Knobs
                    </button>
                  )}
                  {onFocusSlot && (
                    <button
                      type="button"
                      aria-pressed={isFocused}
                      onClick={() => onFocusSlot(isFocused ? null : slot.id)}
                      className={toggleClass(isFocused, 'amber')}
                      title="Assign hardware knobs K1–K8 (CC20–27) to this plugin"
                    >
                      K1–K8
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={`Move ${name} up`}
                    disabled={i === 0}
                    onClick={() => commit(moveSlot(chains(), target, i, i - 1))}
                    className={btnClass}
                  >
                    <ChevronUp size={13} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${name} down`}
                    disabled={i >= chain.length - 1}
                    onClick={() => commit(moveSlot(chains(), target, i, i + 1))}
                    className={btnClass}
                  >
                    <ChevronDown size={13} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${name}`}
                    onClick={() => commit(removeSlot(chains(), target, slot.id))}
                    className={`${btnClass} hover:border-rose-400 hover:text-rose-200`}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              <div className="flex min-h-[44px] flex-col justify-center gap-0.5 sm:min-h-0">
                <div className="flex items-baseline justify-between text-[10px]">
                  <label htmlFor={mixId} className="flex items-center gap-1 text-[#96a2b8]">
                    {isFocused && descriptors.length <= 7 && (
                      <span className="rounded bg-amber-500/30 px-1 font-mono text-[9px] font-bold text-amber-200">
                        K8
                      </span>
                    )}
                    <span>Mix</span>
                  </label>
                  <span className="font-mono tabular-nums text-sky-300">{Math.round(slot.mix * 100)}%</span>
                </div>
                <input
                  id={mixId}
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(slot.mix * 100)}
                  onChange={(e) => commit(setSlotMix(chains(), target, slot.id, Number(e.target.value) / 100))}
                  className="h-6 w-full accent-amber-400"
                />
              </div>

              {knobsShown && (
                <SlotKnobs
                  slot={slot}
                  runtime={runtime}
                  descriptors={descriptors}
                  isFocused={isFocused}
                  onParamChange={(paramId, value) => handleSlotParamChange(slot, paramId, value)}
                />
              )}

              {open && !isBuiltin && <GuiMount runtime={runtime} slotId={slot.id} />}
            </div>
          );
        })}
      </div>

      <p className="text-[10px] text-[#7f8ba1]">
        Mix built-in AudioWorklets (BitBratz, GenLoss) and WAM 2.0 plugins in any order. Click <strong className="text-amber-200">K1–K8</strong> to map CC20–27 knobs.
      </p>
    </section>
  );
};

export default PluginSlotsPanel;
