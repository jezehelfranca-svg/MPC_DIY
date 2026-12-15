import React, { useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import type { MpcFxParamDescriptor, MpcFxPlugin, PadFxScope } from '../engine/fx/types';

export interface PadFxRackProps {
  scope?: PadFxScope;
  onScopeChange?: (scope: PadFxScope) => void;
  /** Number of pads with `fxEnabled === true` (shown on the "Selected Pads" toggle). */
  fxEnabledCount?: number;
  /** Built-in + community plugins offered in the selector. */
  plugins?: readonly MpcFxPlugin[];
  /** Active plugin id, or null for "None (Dry)". */
  activePluginId?: string | null;
  onPluginChange?: (pluginId: string | null) => void;
  bypass?: boolean;
  onBypassChange?: (bypass: boolean) => void;
  /** Current parameter values keyed by descriptor id (falls back to each descriptor's default). */
  params?: Record<string, number>;
  onParamChange?: (paramId: string, value: number) => void;
  onImportPlugin?: (file: File) => void;
  /** Load / crash notice for the active plugin. */
  error?: string | null;
}

/** Built-ins read as `bitbratz` / `genloss` in the selector; community ids pass through unchanged. */
const toOptionValue = (id: string): string => id.replace(/^builtin-/, '');

const selectClass =
  'bg-[#141824] border border-[#2a3142] rounded px-1.5 py-1 text-xs text-[#e2e8f0] focus:outline-none focus:border-amber-400 cursor-pointer';

const toggleClass = (on: boolean, tone: 'amber' | 'rose' | 'sky' = 'amber'): string => {
  const onTone =
    tone === 'rose'
      ? 'bg-rose-500/25 border-rose-400 text-rose-100'
      : tone === 'sky'
        ? 'bg-sky-500/25 border-sky-400 text-sky-100'
        : 'bg-amber-500/25 border-amber-400 text-amber-100';
  return `rounded border px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
    on ? onTone : 'bg-[#141824] border-[#2a3142] text-[#96a2b8] hover:border-[#4a5775]'
  }`;
};

function formatValue(desc: MpcFxParamDescriptor, value: number): string {
  if (desc.valueLabels) {
    const label = desc.valueLabels[Math.round(value - desc.min)];
    if (label) return label;
  }
  const rounded = Math.abs(value) >= 100 ? Math.round(value) : Number(value.toFixed(2));
  return `${rounded}${desc.unit ? ` ${desc.unit}` : ''}`;
}

const ParamControl: React.FC<{
  desc: MpcFxParamDescriptor;
  value: number;
  disabled: boolean;
  onChange: (value: number) => void;
}> = ({ desc, value, disabled, onChange }) => {
  const placeholder = desc.id.startsWith('__unused');
  const inputId = `padfx-param-${desc.id}`;
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-testid={`padfx-param-wrap-${desc.id}`}>
      <div className="flex items-baseline justify-between gap-1 text-[10px]">
        <label htmlFor={inputId} className="truncate text-[#96a2b8]">
          {desc.label}
        </label>
        <span className="shrink-0 font-mono tabular-nums text-sky-300">{placeholder ? '' : formatValue(desc, value)}</span>
      </div>
      {desc.valueLabels ? (
        <select
          id={inputId}
          data-testid={inputId}
          value={Math.round(value - desc.min)}
          disabled={disabled}
          onChange={(e) => onChange(desc.min + Number(e.target.value))}
          className={selectClass}
        >
          {desc.valueLabels.map((label, index) => (
            <option key={`${label}-${index}`} value={index}>
              {label}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={inputId}
          data-testid={inputId}
          type="range"
          min={desc.min}
          max={desc.max}
          step={desc.step ?? (desc.max - desc.min) / 100}
          value={value}
          disabled={disabled || placeholder}
          onChange={(e) => onChange(Number(e.target.value))}
          className="w-full accent-amber-400"
        />
      )}
    </div>
  );
};

/** Compact hardware-style Pad FX plugin rack: scope, plugin, bypass/shift, 3 + 3 parameters, `.js` import. */
export const PadFxRack: React.FC<PadFxRackProps> = ({
  scope = 'selected',
  onScopeChange,
  fxEnabledCount = 0,
  plugins = [],
  activePluginId = null,
  onPluginChange,
  bypass = false,
  onBypassChange,
  params = {},
  onParamChange,
  onImportPlugin,
  error = null,
}) => {
  const [shift, setShift] = useState(false);
  const importRef = useRef<HTMLInputElement | null>(null);
  const active = plugins.find((p) => p.id === activePluginId) ?? null;
  const controlsDisabled = !active;

  const renderBank = (bank: 'primary' | 'shift', descs: readonly MpcFxParamDescriptor[]) => {
    const highlighted = (bank === 'shift') === shift;
    return (
      <div
        data-testid={`padfx-bank-${bank}`}
        data-active={highlighted}
        className={`grid grid-cols-3 gap-2 rounded border p-1.5 transition-opacity ${
          highlighted ? 'border-amber-400/70 bg-amber-500/5' : 'border-[#1f2533] opacity-70'
        }`}
      >
        {descs.map((desc) => (
          <ParamControl
            key={desc.id}
            desc={desc}
            value={params[desc.id] ?? desc.defaultValue}
            disabled={controlsDisabled}
            onChange={(v) => onParamChange?.(desc.id, v)}
          />
        ))}
      </div>
    );
  };

  return (
    <div
      className="col-span-2 flex flex-col gap-1.5 rounded-md border border-[#1f2533] bg-[#0d1018] p-2.5"
      data-testid="padfx-rack"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#96a2b8]">Pad FX Rack</span>
        <div role="group" aria-label="Pad FX scope" data-testid="padfx-scope" className="flex items-center gap-1">
          <button
            type="button"
            aria-pressed={scope === 'all'}
            data-scope="all"
            onClick={() => onScopeChange?.('all')}
            className={toggleClass(scope === 'all', 'sky')}
          >
            All Pads
          </button>
          <button
            type="button"
            aria-pressed={scope === 'selected'}
            data-scope="selected"
            onClick={() => onScopeChange?.('selected')}
            className={toggleClass(scope === 'selected', 'sky')}
          >
            Selected Pads ({fxEnabledCount})
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <select
          aria-label="Pad FX plugin"
          data-testid="padfx-plugin-select"
          value={active ? toOptionValue(active.id) : ''}
          onChange={(e) => {
            const value = e.target.value;
            onPluginChange?.(value === '' ? null : (plugins.find((p) => toOptionValue(p.id) === value)?.id ?? null));
          }}
          className={`min-w-0 flex-1 ${selectClass}`}
        >
          <option value="">None (Dry)</option>
          {plugins.map((p) => (
            <option key={p.id} value={toOptionValue(p.id)}>
              {p.name}
              {p.builtIn ? '' : ' (community)'}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-pressed={bypass}
          data-testid="padfx-bypass"
          disabled={controlsDisabled}
          onClick={() => onBypassChange?.(!bypass)}
          className={`${toggleClass(bypass, 'rose')} disabled:cursor-not-allowed disabled:opacity-40`}
        >
          Bypass
        </button>
        <button
          type="button"
          aria-pressed={shift}
          data-testid="padfx-shift"
          onClick={() => setShift((s) => !s)}
          className={toggleClass(shift)}
        >
          Shift
        </button>
        <input
          ref={importRef}
          type="file"
          accept=".js,application/javascript,text/javascript"
          data-testid="padfx-import-input"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) onImportPlugin?.(file);
          }}
        />
        <button
          type="button"
          data-testid="padfx-import-btn"
          disabled={!onImportPlugin}
          onClick={() => importRef.current?.click()}
          title="Import a community AudioWorklet plugin (.js)"
          className="flex items-center gap-1 rounded border border-sky-700/60 bg-sky-950/40 px-2 py-1 text-[11px] font-semibold text-sky-200 hover:border-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Upload size={12} aria-hidden="true" />
          Import .js Plugin
        </button>
      </div>

      {active && (
        <div className="font-mono text-[10px] text-[#7f8ba1]" data-testid="padfx-author">
          {active.name} · by {active.author}
          {bypass ? ' · bypassed' : ''}
        </div>
      )}

      {error && (
        <div
          role="alert"
          data-testid="padfx-error"
          className="rounded border border-rose-500/50 bg-rose-950/40 px-2 py-1 text-[11px] text-rose-200"
        >
          {error}
        </div>
      )}

      {active ? (
        <div className="flex flex-col gap-1">
          {renderBank('primary', active.primaryParams)}
          {renderBank('shift', active.shiftParams)}
        </div>
      ) : (
        <div className="text-[11px] text-[#7f8ba1]">Choose a plugin to enable its six front-panel controls.</div>
      )}

      <p className="text-[10px] text-[#7f8ba1]">Web Audio only (HTML5 Mobile fallback plays dry).</p>
    </div>
  );
};
