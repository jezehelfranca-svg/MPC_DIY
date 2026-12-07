import React from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import type { LayerSlot } from '../engine/sequencerLogic';

export interface LayerChipProps {
  label: string;
  title: string;
  slot: LayerSlot | undefined;
  onToggle: () => void;
  onUpdate: (changes: Partial<Pick<LayerSlot, 'muted' | 'volume'>>) => void;
}

/** One sequence in a layer picker: tap to layer it, then mute or set its level. */
export const LayerChip: React.FC<LayerChipProps> = ({ label, title, slot, onToggle, onUpdate }) => {
  const on = Boolean(slot);
  return (
    <div
      className={`flex items-center gap-1 rounded border text-[11px] ${
        on
          ? slot!.muted
            ? 'border-teal-500/30 bg-teal-950/20 opacity-60'
            : 'border-teal-400/70 bg-teal-950/50'
          : 'border-[#262e40] bg-[#0f131c]'
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={on}
        title={title}
        className={`px-2 py-1 font-medium whitespace-nowrap cursor-pointer ${
          on ? 'text-teal-200' : 'text-[#8e9ab0] hover:text-white'
        }`}
      >
        {label}
      </button>
      {on && (
        <>
          <button
            type="button"
            onClick={() => onUpdate({ muted: !slot!.muted })}
            aria-label={`${slot!.muted ? 'Unmute' : 'Mute'} layer ${label}`}
            className="p-0.5 text-[#8c97ad] hover:text-white cursor-pointer"
          >
            {slot!.muted ? (
              <VolumeX className="w-3 h-3 text-rose-400" />
            ) : (
              <Volume2 className="w-3 h-3" />
            )}
          </button>
          <input
            type="range"
            min={0}
            max={1.2}
            step={0.05}
            value={slot!.volume}
            aria-label={`Layer ${label} level`}
            onChange={(e) => onUpdate({ volume: Number(e.target.value) })}
            className="w-14 accent-teal-400 cursor-pointer mr-1.5"
          />
        </>
      )}
    </div>
  );
};

