import React from 'react';
import { paramToSlider, sliderToParam, type ParamBound } from '../engine/granular/types';

export interface CrteParamSliderProps {
  label: string;
  value: number;
  bound: ParamBound;
  disabled?: boolean;
  integer?: boolean;
  testId?: string;
  accent?: 'sky' | 'emerald' | 'amber';
  onChange: (value: number) => void;
}

function formatParamValue(value: number, bound: ParamBound, integer?: boolean): string {
  if (bound.unit === 'Hz') {
    return value >= 1000 ? `${(value / 1000).toFixed(1)} kHz` : `${Math.round(value)} Hz`;
  }
  if (bound.unit === 's') {
    return value < 1 ? `${Math.round(value * 1000)} ms` : `${value.toFixed(2)} s`;
  }
  if (bound.unit === 'st') {
    const n = Math.round(value);
    return `${n > 0 ? `+${n}` : n} st`;
  }
  if (bound.unit === 'ct') {
    return `${Math.round(value)} ct`;
  }
  if (bound.unit === '/s') {
    return `${value.toFixed(1)}/s`;
  }
  if (!bound.unit && bound.max <= 1) {
    return `${Math.round(value * 100)}%`;
  }
  return `${integer ? Math.round(value) : value.toFixed(2)}${bound.unit ?? ''}`;
}

/**
 * Bound-aware slider with log-scale support for exponential parameters and a
 * highlighted Dice sweet-spot range (`safeMin..safeMax`) behind the track.
 */
export const CrteParamSlider: React.FC<CrteParamSliderProps> = ({
  label,
  value,
  bound,
  disabled = false,
  integer = false,
  testId,
  accent = 'emerald',
  onChange,
}) => {
  const norm = paramToSlider(value, bound);
  const safeLeft = paramToSlider(bound.safeMin, bound) * 100;
  const safeRight = paramToSlider(bound.safeMax, bound) * 100;
  const safeWidth = Math.max(2, safeRight - safeLeft);
  const accentCls =
    accent === 'sky'
      ? 'accent-sky-400'
      : accent === 'amber'
        ? 'accent-amber-400'
        : 'accent-emerald-400';

  return (
    <div className={`flex flex-col gap-0.5 ${disabled ? 'opacity-50' : ''}`}>
      <div className="flex items-center justify-between text-[10px]">
        <label className="uppercase tracking-wider text-[#9aa7bf]">{label}</label>
        <span className="font-mono text-[#e8ecf4]" data-testid={testId ? `${testId}-val` : undefined}>
          {formatParamValue(value, bound, integer)}
        </span>
      </div>
      <div className="relative flex flex-col gap-0.5 pt-0.5 pb-1">
        <input
          type="range"
          aria-label={label}
          data-testid={testId}
          min={0}
          max={1}
          step={0.005}
          disabled={disabled}
          value={norm}
          onChange={(e) => {
            const raw = sliderToParam(Number(e.target.value), bound);
            onChange(integer ? Math.round(raw) : raw);
          }}
          className={`w-full relative z-10 cursor-pointer disabled:cursor-not-allowed ${accentCls}`}
        />
        <div
          aria-hidden="true"
          className="relative h-1 w-full rounded-full bg-[#1a2232] overflow-hidden pointer-events-none"
        >
          <div
            className="absolute top-0 bottom-0 rounded-full bg-emerald-400/75"
            style={{ left: `${safeLeft}%`, width: `${safeWidth}%` }}
          />
        </div>
      </div>
    </div>
  );
};
