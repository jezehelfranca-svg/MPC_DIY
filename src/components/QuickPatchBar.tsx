import React, { memo, useState } from 'react';
import { RotateCcw, Save } from 'lucide-react';
import type { QuickPatchSlot } from '../engine/quickPatches';

interface QuickPatchBarProps {
  slots: QuickPatchSlot[];
  /** Catalog id of the currently loaded Sound Design preset (highlights the matching slot). */
  activeCatalogId?: string;
  /** Name of the currently loaded patch; shown in the Save tooltip. */
  activePatchName?: string;
  onSelect: (slot: QuickPatchSlot) => void;
  onAssign?: (slotIndex: number) => void;
  onReset?: () => void;
}

/** Compact one-row bar of 8 one-tap synth preset slots with a `Save → Slot` assign mode. */
export const QuickPatchBar: React.FC<QuickPatchBarProps> = memo(
  ({ slots, activeCatalogId, activePatchName, onSelect, onAssign, onReset }) => {
    const [saveMode, setSaveMode] = useState(false);
    const canAssign = typeof onAssign === 'function';

    const handleSlot = (slot: QuickPatchSlot) => {
      if (saveMode && onAssign) {
        onAssign(slot.slotIndex);
        setSaveMode(false);
        return;
      }
      onSelect(slot);
    };

    const savingNow = saveMode && canAssign;
    const saveTitle = savingNow
      ? 'Tap a slot 1–8 to store the current patch (click again to cancel)'
      : 'Store ' + (activePatchName ? '"' + activePatchName + '"' : 'the current patch') + ' in a slot';

    return (
      <div
        data-testid="quick-patch-bar"
        role="group"
        aria-label="Quick Synth Patches"
        className="flex flex-nowrap items-center gap-1 overflow-x-auto no-scrollbar max-w-full"
      >
        {slots.slice(0, 8).map((slot) => {
          const active = !!activeCatalogId && slot.catalogId === activeCatalogId;
          return (
            <button
              key={slot.slotIndex}
              type="button"
              data-testid={'quick-patch-slot-' + slot.slotIndex}
              onClick={() => handleSlot(slot)}
              aria-pressed={active}
              aria-label={
                savingNow
                  ? 'Save current patch to slot ' + (slot.slotIndex + 1)
                  : 'Quick patch ' + (slot.slotIndex + 1) + ': ' + slot.label
              }
              title={savingNow ? 'Assign current patch to slot ' + (slot.slotIndex + 1) : slot.label}
              className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                savingNow
                  ? 'border-dashed border-amber-400 bg-amber-950/40 text-amber-200 hover:bg-amber-900/50'
                  : active
                    ? 'bg-amber-500 border-amber-400 text-slate-950 font-semibold'
                    : 'bg-[#1a1f2b] hover:bg-[#232a3b] border-[#2a3142] text-[#b4bfd3]'
              }`}
            >
              <span className="font-mono tabular-nums opacity-80">{slot.slotIndex + 1}</span>
              <span className="max-w-[56px] truncate">{slot.label}</span>
            </button>
          );
        })}
        {canAssign && (
          <button
            type="button"
            data-testid="quick-patch-save-mode"
            onClick={() => setSaveMode((v) => !v)}
            aria-pressed={saveMode}
            title={saveTitle}
            className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              saveMode
                ? 'bg-amber-500 border-amber-400 text-slate-950'
                : 'bg-[#1a1f2b] hover:bg-[#232a3b] border-[#2a3142] text-[#b4bfd3]'
            }`}
          >
            <Save className="w-3 h-3" aria-hidden="true" />
            Save → Slot
          </button>
        )}
        {onReset && (
          <button
            type="button"
            data-testid="quick-patch-reset"
            onClick={() => {
              setSaveMode(false);
              onReset();
            }}
            title="Restore the default 8 quick patches"
            className="flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer bg-[#1a1f2b] hover:bg-[#232a3b] border-[#2a3142] text-[#b4bfd3]"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            Reset
          </button>
        )}
      </div>
    );
  }
);
QuickPatchBar.displayName = 'QuickPatchBar';
