import React from 'react';
import type { AutomationMode, PickupDirection } from '../engine/automation';

export type QLinkBank = 'pad' | 'synth' | 'fx' | 'perform' | 'mixer' | 'harmony';

export interface QLinkParam {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  pickupDirection?: PickupDirection;
  onChange: (val: number) => void;
}

interface QLinkPanelProps {
  bank: QLinkBank;
  onBankChange: (bank: QLinkBank) => void;
  params: QLinkParam[];
  automationMode?: AutomationMode;
}

const BANK_LABELS: { id: QLinkBank; label: string }[] = [
  { id: 'pad', label: 'Pad' },
  { id: 'synth', label: 'Synth' },
  { id: 'fx', label: 'FX' },
  { id: 'perform', label: 'Perf' },
  { id: 'mixer', label: 'Mix' },
  { id: 'harmony', label: 'Harm' },
];

export const QLinkPanel: React.FC<QLinkPanelProps> = ({
  bank,
  onBankChange,
  params,
  automationMode,
}) => {
  return (
    <aside
      aria-label="Q-Link Encoders"
      className="bg-[#131722] border border-[#232938] rounded-lg p-3 flex flex-col justify-between gap-2.5 h-full"
    >
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-1.5">
          <span className="font-display text-xs font-semibold text-[#e2e8f0] tracking-tight whitespace-nowrap">
            Q-Links
          </span>
          {automationMode && (
            <span
              data-testid="qlink-auto-badge"
              className={`px-1.5 py-0.5 rounded font-mono text-[9px] uppercase font-bold ${
                automationMode === 'touch'
                  ? 'bg-rose-600/30 text-rose-200 border border-rose-500/40'
                  : automationMode === 'read'
                    ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/30'
                    : 'bg-[#171c29] text-[#7f8ba3]'
              }`}
            >
              Auto: {automationMode}
            </span>
          )}
        </div>
        <div
          role="group"
          aria-label="Q-Link Pages"
          className="grid grid-cols-3 gap-0.5 bg-[#0b0d14] border border-[#222836] rounded p-0.5"
        >
          {BANK_LABELS.map((b) => (
            <button
              key={b.id}
              type="button"
              data-testid={`qlink-page-${b.id}`}
              aria-pressed={bank === b.id}
              onClick={() => onBankChange(b.id)}
              className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                bank === b.id
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-[#8c97ad] hover:text-white'
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-1 gap-3">
        {params.map((p, idx) => {
          const ratio = Math.max(0, Math.min(1, (p.value - p.min) / Math.max(0.0001, p.max - p.min)));
          const startAngle = -135;
          const sweepAngle = ratio * 270;
          const pointerAngle = startAngle + sweepAngle;

          const rad = (deg: number) => ((deg - 90) * Math.PI) / 180;
          const x1 = 24 + 18 * Math.cos(rad(startAngle));
          const y1 = 24 + 18 * Math.sin(rad(startAngle));
          const x2 = 24 + 18 * Math.cos(rad(pointerAngle));
          const y2 = 24 + 18 * Math.sin(rad(pointerAngle));
          const largeArc = sweepAngle > 180 ? 1 : 0;

          return (
            <div
              key={p.id}
              className="flex items-center gap-3 bg-[#0d1018] border border-[#1f2533] rounded-md px-2.5 py-2"
            >
              <div className="relative w-11 h-11 shrink-0">
                <svg viewBox="0 0 48 48" className="w-11 h-11">
                  <circle
                    cx="24"
                    cy="24"
                    r="18"
                    fill="#151925"
                    stroke="#283042"
                    strokeWidth="3.2"
                    strokeDasharray="85 40"
                    strokeDashoffset="-14"
                    transform="rotate(135 24 24)"
                  />
                  {sweepAngle > 1 && (
                    <path
                      d={`M ${x1.toFixed(2)} ${y1.toFixed(2)} A 18 18 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`}
                      fill="none"
                      stroke="#f59e0b"
                      strokeWidth="3.2"
                      strokeLinecap="round"
                    />
                  )}
                  <circle cx="24" cy="24" r="12" fill="#1e2433" stroke="#364057" strokeWidth="1" />
                  <line
                    x1="24"
                    y1="24"
                    x2={24 + 9 * Math.cos(rad(pointerAngle))}
                    y2={24 + 9 * Math.sin(rad(pointerAngle))}
                    stroke="#fef3c7"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
                <span className="sr-only">Q{idx + 1}</span>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-1 mb-1">
                  <label
                    htmlFor={`qlink-${p.id}`}
                    className="text-[11px] font-medium text-[#b5bfd3] truncate"
                  >
                    Q{idx + 1} · {p.label}
                  </label>
                  <span className="font-mono text-[11px] text-amber-300 tabular-nums shrink-0 flex items-center gap-1">
                    {p.pickupDirection && p.pickupDirection !== 'matched' && (
                      <span
                        title={`Turn knob ${p.pickupDirection} to pick up stored value`}
                        className="text-[9px] text-sky-300 font-bold"
                      >
                        {p.pickupDirection === 'up' ? '▲' : '▼'}
                      </span>
                    )}
                    {p.display}
                  </span>
                </div>
                <input
                  id={`qlink-${p.id}`}
                  type="range"
                  min={p.min}
                  max={p.max}
                  step={p.step}
                  value={p.value}
                  onChange={(e) => p.onChange(Number(e.target.value))}
                  className="studio-slider w-full"
                />
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
};
