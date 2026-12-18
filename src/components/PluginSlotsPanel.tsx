import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Plus, Trash2, X } from 'lucide-react';
import {
  MAX_SLOTS_PER_CHAIN,
  addSlot,
  getChain,
  moveSlot,
  removeSlot,
  setSlotBypass,
  setSlotMix,
} from '../engine/plugins/pluginSlots';
import type { ChainTarget, PluginChains, PluginSlot } from '../engine/plugins/pluginSlots';
import type { PluginChainRuntime, SlotStatus } from '../engine/plugins/pluginChain';
import { BUNDLED_WAMS } from '../engine/wam/bundled/manifest';

export interface PluginSlotsPanelProps {
  /** MASTER insert chain (max 4 slots). */
  chain: PluginSlot[];
  onChange: (next: PluginSlot[]) => void;
  /** Live runtime, or null before audio is started. */
  runtime: PluginChainRuntime | null;
}

const MASTER: ChainTarget = { type: 'master' };
const SLOT_COUNT = MAX_SLOTS_PER_CHAIN;

const btnClass =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded border border-[#2a3142] bg-[#141824] px-2 text-[11px] font-semibold text-[#96a2b8] transition-colors hover:border-[#4a5775] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer sm:min-h-[32px] sm:min-w-[32px]';

const toggleClass = (on: boolean, tone: 'amber' | 'rose' | 'sky' = 'amber'): string => {
  const onTone =
    tone === 'rose'
      ? 'bg-rose-500/25 border-rose-400 text-rose-100'
      : tone === 'sky'
        ? 'bg-sky-500/25 border-sky-400 text-sky-100'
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

export const PluginSlotsPanel: React.FC<PluginSlotsPanelProps> = ({ chain, onChange, runtime }) => {
  const [pickerIndex, setPickerIndex] = useState<number | null>(null);
  const [openGui, setOpenGui] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [, setTick] = useState(0);

  const chains = (): PluginChains => ({ master: chain });
  const commit = (next: PluginChains) => onChange(getChain(next, MASTER));

  const statusOf = (id: string): { status: SlotStatus; error?: string } =>
    runtime?.getStatus(id) ?? { status: 'loading' };

  const anyLoading = chain.some((s) => statusOf(s.id).status === 'loading');
  useEffect(() => {
    if (!anyLoading || !runtime) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 500);
    return () => window.clearInterval(t);
  }, [anyLoading, runtime]);

  // Close the GUI area if its slot disappears.
  useEffect(() => {
    if (openGui && !chain.some((s) => s.id === openGui)) setOpenGui(null);
  }, [chain, openGui]);

  const handleAdd = (wamId: string) => {
    const res = addSlot(chains(), MASTER, { kind: 'fx', source: 'wam', pluginId: wamId });
    setPickerIndex(null);
    if (!res.ok) {
      setNotice(res.reason ?? 'Could not add plugin');
      return;
    }
    setNotice(null);
    commit(res.chains);
  };

  const slots: Array<PluginSlot | null> = Array.from({ length: SLOT_COUNT }, (_, i) => chain[i] ?? null);

  return (
    <section
      className="flex flex-col gap-2 rounded-md border border-[#1f2533] bg-[#0d1018] p-2.5"
      data-testid="plugin-slots-panel"
      aria-label="Master plugin inserts"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#96a2b8]">Master Inserts</span>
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
                  <ul className="flex flex-col gap-1" aria-label="Bundled plugins">
                    {BUNDLED_WAMS.map((w) => (
                      <li key={w.id}>
                        <button
                          type="button"
                          onClick={() => handleAdd(w.id)}
                          className="flex min-h-[44px] w-full flex-col items-start justify-center rounded border border-[#2a3142] bg-[#141824] px-2 py-1 text-left hover:border-amber-400 cursor-pointer"
                        >
                          <span className="text-xs font-semibold text-[#e2e8f0]">{w.name}</span>
                          <span className="text-[10px] text-[#7f8ba1]">
                            {w.author} · {w.license}
                          </span>
                        </button>
                      </li>
                    ))}
                    <li>
                      <button type="button" onClick={() => setPickerIndex(null)} className={`${btnClass} w-full`}>
                        <X size={12} /> Cancel
                      </button>
                    </li>
                  </ul>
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

          const def = BUNDLED_WAMS.find((b) => b.id === slot.pluginId);
          const st = statusOf(slot.id);
          const open = openGui === slot.id;
          const mixId = `plugin-mix-${slot.id}`;
          return (
            <div
              key={slot.id}
              className="flex min-w-0 flex-col gap-2 rounded border border-[#2a3142] bg-[#141824] p-2 sm:col-span-1"
              data-testid={`plugin-slot-${i}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono text-[10px] text-[#7f8ba1]">SLOT {i + 1}</div>
                  <div className="truncate text-xs font-semibold text-[#e2e8f0]">{def?.name ?? slot.pluginId}</div>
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

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  aria-pressed={slot.bypass}
                  onClick={() => commit(setSlotBypass(chains(), MASTER, slot.id, !slot.bypass))}
                  className={toggleClass(slot.bypass, 'rose')}
                >
                  Bypass
                </button>
                <button
                  type="button"
                  aria-expanded={open}
                  disabled={st.status !== 'ready'}
                  onClick={() => setOpenGui(open ? null : slot.id)}
                  className={toggleClass(open, 'sky')}
                >
                  {open ? 'Close' : 'Open'}
                </button>
                <button
                  type="button"
                  aria-label={`Move ${def?.name ?? slot.pluginId} up`}
                  disabled={i === 0}
                  onClick={() => commit(moveSlot(chains(), MASTER, i, i - 1))}
                  className={btnClass}
                >
                  <ChevronUp size={14} />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${def?.name ?? slot.pluginId} down`}
                  disabled={i >= chain.length - 1}
                  onClick={() => commit(moveSlot(chains(), MASTER, i, i + 1))}
                  className={btnClass}
                >
                  <ChevronDown size={14} />
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${def?.name ?? slot.pluginId}`}
                  onClick={() => commit(removeSlot(chains(), MASTER, slot.id))}
                  className={`${btnClass} hover:border-rose-400 hover:text-rose-200`}
                >
                  <Trash2 size={14} />
                </button>
              </div>

              <div className="flex min-h-[44px] flex-col justify-center gap-0.5 sm:min-h-0">
                <div className="flex items-baseline justify-between text-[10px]">
                  <label htmlFor={mixId} className="text-[#96a2b8]">
                    Mix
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
                  onChange={(e) => commit(setSlotMix(chains(), MASTER, slot.id, Number(e.target.value) / 100))}
                  className="h-6 w-full accent-amber-400"
                />
              </div>

              {open && <GuiMount runtime={runtime} slotId={slot.id} />}
            </div>
          );
        })}
      </div>

      <p className="text-[10px] text-[#7f8ba1]">Web Audio Modules (WAM) plugins. Presets save with the project.</p>
    </section>
  );
};

export default PluginSlotsPanel;
