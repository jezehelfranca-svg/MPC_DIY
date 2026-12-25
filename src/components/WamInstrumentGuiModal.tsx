import React, { useEffect, useRef, useState } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import type { WamInstrumentTrack } from '../engine/plugins/wamInstrumentTrack';
import type { UnifiedParamDescriptor } from '../engine/plugins/knobMapping';
import { BUNDLED_INSTRUMENT_WAMS } from '../engine/wam/bundled/manifest';

export interface WamInstrumentGuiModalProps {
  open: boolean;
  title: string;
  pluginId: string;
  instrument: WamInstrumentTrack | null;
  onClose: () => void;
  /** Optional callback to keep K1–K8 hardware knobs synced to this instrument. */
  isKnobFocused?: boolean;
  onToggleKnobFocus?: () => void;
}

export const WamInstrumentGuiModal: React.FC<WamInstrumentGuiModalProps> = ({
  open,
  title,
  pluginId,
  instrument,
  onClose,
  isKnobFocused = false,
  onToggleKnobFocus,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<'gui' | 'knobs'>('gui');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [descriptors, setDescriptors] = useState<UnifiedParamDescriptor[]>([]);
  const [values, setValues] = useState<Record<string, number>>({});

  const meta = BUNDLED_INSTRUMENT_WAMS.find((w) => w.id === pluginId);

  useEffect(() => {
    if (!open || !instrument) return;
    let alive = true;
    let inFlight = false;
    const loadMeta = async () => {
      if (!alive || inFlight) return;
      inFlight = true;
      try {
        const ds = instrument.getParamDescriptors();
        const vs = await instrument.getParamValues();
        if (!alive) return;
        setDescriptors((prev) => (prev.length === ds.length && prev.every((d, i) => d.id === ds[i]?.id) ? prev : ds));
        setValues((prev) => {
          const keysA = Object.keys(prev);
          const keysB = Object.keys(vs);
          if (keysA.length === keysB.length && keysA.every((k) => Math.abs((prev[k] ?? Number.NaN) - (vs[k] ?? Number.NaN)) <= 1e-6)) {
            return prev;
          }
          return vs;
        });
      } finally {
        inFlight = false;
      }
    };
    void loadMeta();
    const id = window.setInterval(() => void loadMeta(), isKnobFocused ? 100 : 800);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [open, instrument, pluginId, isKnobFocused]);

  useEffect(() => {
    const host = hostRef.current;
    if (!open || !host || view !== 'gui') return;
    host.innerHTML = '';
    setError(null);
    const wam = instrument?.getWam();
    if (!wam) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    let el: Element | null = null;
    setLoading(true);
    (async () => {
      try {
        el = await wam.createGui();
        if (cancelled) {
          try { (wam.module as { destroyGui?: (e: Element) => void }).destroyGui?.(el); } catch { /* ignore */ }
          return;
        }
        host.innerHTML = '';
        host.appendChild(el);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : String(e));
          setView('knobs');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      if (el) {
        try { (wam.module as { destroyGui?: (e: Element) => void }).destroyGui?.(el); } catch { /* ignore */ }
      }
      host.innerHTML = '';
    };
  }, [open, instrument, pluginId, view]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${meta?.name ?? pluginId} instrument panel`}
      data-testid="wam-instrument-gui-modal"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-3 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-[500px] flex-col overflow-hidden rounded-lg border border-[#2f3950] bg-[#0d111a] shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#242c3e] bg-[#121724] px-3 py-2.5">
          <div className="min-w-0">
            <h3 className="truncate text-xs font-bold uppercase tracking-wider text-amber-300">
              {meta?.name ?? pluginId}
            </h3>
            <p className="truncate text-[10px] font-mono text-[#8d9ab3]">{title}</p>
          </div>
          <div className="flex items-center gap-1.5">
            {onToggleKnobFocus && (
              <button
                type="button"
                aria-pressed={isKnobFocused}
                onClick={onToggleKnobFocus}
                className={`min-h-[32px] rounded border px-2 text-[10px] font-mono uppercase cursor-pointer ${
                  isKnobFocused
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-[#2f3950] bg-[#161c2b] text-[#9aa7bf] hover:text-white'
                }`}
              >
                K1–K8
              </button>
            )}
            <button
              type="button"
              onClick={() => setView((v) => (v === 'gui' ? 'knobs' : 'gui'))}
              className="flex min-h-[32px] items-center gap-1 rounded border border-[#2f3950] bg-[#161c2b] px-2 text-[10px] font-mono uppercase text-[#cbd5e1] hover:border-sky-400 cursor-pointer"
            >
              <SlidersHorizontal className="h-3 w-3" />
              <span>{view === 'gui' ? 'Knobs' : 'GUI'}</span>
            </button>
            <button
              type="button"
              aria-label="Close instrument panel"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded border border-[#2f3950] bg-[#161c2b] text-[#cbd5e1] hover:border-rose-400 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3">
          {!instrument?.getWam() && (
            <p className="rounded border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
              Press any key, pad, or Play to initialize audio and load {meta?.name ?? pluginId}.
            </p>
          )}
          {error && (
            <p className="mb-2 rounded border border-rose-500/40 bg-rose-500/10 p-2 text-[11px] text-rose-200">
              Plugin GUI unavailable ({error}). Showing generic parameter knobs instead.
            </p>
          )}
          {view === 'gui' ? (
            <div className="flex flex-col items-center gap-2">
              {loading && (
                <span className="text-[11px] font-mono text-[#8d9ab3]">Loading plugin interface…</span>
              )}
              <div ref={hostRef} className="flex w-full justify-center overflow-x-auto" />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2" data-testid="wam-instrument-knobs">
              {descriptors.map((desc, idx) => {
                const live = values[desc.id] ?? desc.defaultValue;
                const display = desc.valueLabels
                  ? desc.valueLabels[Math.round(live)] ?? String(live)
                  : desc.max >= 100
                    ? `${Math.round(live)}${desc.unit ?? ''}`
                    : `${live.toFixed(2)}${desc.unit ?? ''}`;
                return (
                  <label
                    key={desc.id}
                    className="flex flex-col gap-1 rounded border border-[#242c3e] bg-[#121724] px-2.5 py-2"
                  >
                    <span className="flex items-center justify-between gap-1 font-mono text-[10px]">
                      <span className="flex items-center gap-1.5 text-[#cbd5e1]">
                        <span className="rounded bg-amber-500/15 px-1 text-[9px] text-amber-300">
                          K{idx + 1}
                        </span>
                        {desc.label}
                      </span>
                      <span className="text-sky-300">{display}</span>
                    </span>
                    <input
                      type="range"
                      min={desc.min}
                      max={desc.max}
                      step={desc.step ?? (desc.max >= 100 ? 1 : 0.01)}
                      value={live}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setValues((prev) => ({ ...prev, [desc.id]: v }));
                        instrument?.setParamValue(desc.id, v);
                      }}
                      className="w-full accent-amber-400"
                    />
                  </label>
                );
              })}
              {descriptors.length === 0 && (
                <p className="col-span-full text-[11px] text-[#8d9ab3]">
                  No exposed parameters yet. Initialize audio first.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
