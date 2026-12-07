import React, { useRef } from 'react';
import { PERFORM_FX, type PerformFxId, type PerformFxValues } from '../engine/performFx';

interface PerformFxStripProps {
  values: PerformFxValues;
  hold: boolean;
  onChange: (id: PerformFxId, value: number) => void;
  onHoldChange: (hold: boolean) => void;
  onReset: () => void;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export const PerformFxStrip: React.FC<PerformFxStripProps> = ({
  values,
  hold,
  onChange,
  onHoldChange,
  onReset,
}) => {
  const activePointers = useRef<Map<number, PerformFxId>>(new Map());

  const valueFromEvent = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return clamp01(1 - (e.clientY - rect.top) / Math.max(1, rect.height));
  };

  return (
    <section
      aria-label="Performance FX"
      className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2.5 mt-3"
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="font-display text-xs font-semibold text-[#e2e8f0] tracking-tight whitespace-nowrap">
          Perform FX
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-pressed={hold}
            onClick={() => onHoldChange(!hold)}
            className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
              hold
                ? 'bg-amber-500 text-slate-950 border-amber-500 font-semibold'
                : 'bg-[#0b0d14] text-[#8c97ad] border-[#222836] hover:text-white'
            }`}
          >
            Hold
          </button>
          <button
            type="button"
            aria-label="Reset all performance effects"
            onClick={onReset}
            className="px-2 py-1 rounded text-[11px] font-medium border border-[#222836] bg-[#0b0d14] text-[#8c97ad] hover:text-white transition-colors cursor-pointer"
          >
            Reset all
          </button>
        </div>
      </div>

      <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
        {PERFORM_FX.map((fx) => {
          const v = values[fx.id];
          const pct = Math.round(v * 100);
          return (
            <div key={fx.id} className="flex flex-col items-center gap-1 min-w-0">
              <div
                role="slider"
                tabIndex={0}
                aria-label={fx.name}
                aria-orientation="vertical"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct}
                aria-valuetext={`${pct}%`}
                className="relative w-full max-w-[44px] h-24 rounded bg-[#151925] border border-[#283042] overflow-hidden cursor-pointer select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                style={{ touchAction: 'none' }}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  activePointers.current.set(e.pointerId, fx.id);
                  onChange(fx.id, valueFromEvent(e));
                }}
                onPointerMove={(e) => {
                  if (!activePointers.current.has(e.pointerId)) return;
                  onChange(fx.id, valueFromEvent(e));
                }}
                onPointerUp={(e) => {
                  if (!activePointers.current.delete(e.pointerId)) return;
                  if (!hold) onChange(fx.id, 0);
                }}
                onPointerCancel={(e) => {
                  if (!activePointers.current.delete(e.pointerId)) return;
                  if (!hold) onChange(fx.id, 0);
                }}
                onKeyDown={(e) => {
                  let next: number | null = null;
                  if (e.key === 'ArrowUp' || e.key === 'ArrowRight') next = v + 0.05;
                  else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') next = v - 0.05;
                  else if (e.key === 'Home') next = 0;
                  else if (e.key === 'End') next = 1;
                  if (next === null) return;
                  e.preventDefault();
                  onChange(fx.id, clamp01(Math.round(next * 100) / 100));
                }}
              >
                <div
                  className="absolute bottom-0 left-0 right-0 pointer-events-none"
                  style={{ height: `${pct}%`, backgroundColor: fx.color, opacity: 0.85 }}
                />
              </div>
              <span className="text-[10px] font-medium text-[#b5bfd3] truncate max-w-full">{fx.name}</span>
              <span
                className="font-mono text-[10px] tabular-nums"
                style={{ color: v > 0 ? fx.color : '#5b6579' }}
              >
                {pct}%
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
};
