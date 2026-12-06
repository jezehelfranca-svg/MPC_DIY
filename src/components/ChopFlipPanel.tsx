import React from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Dices,
  Disc,
  Download,
  Lock,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Unlock,
  VolumeX,
} from 'lucide-react';
import {
  getSliceAccentColor,
  type ChopFlipStyle,
  type ChopSlot,
} from '../engine/chopArranger';
import type { PadAccentColor, SampleSlice } from '../engine/sequencerLogic';

interface ChopFlipPanelProps {
  slices: SampleSlice[];
  slots: ChopSlot[];
  selectedSlotIndex: number;
  playingSlotIndex: number;
  isFlipPlaying: boolean;
  flipStyle: ChopFlipStyle;
  slotCount: 8 | 16;
  isBouncingFlip: boolean;
  onSelectSlot: (idx: number) => void;
  onToggleFlipPlay: () => void;
  onFlipStyleChange: (style: ChopFlipStyle) => void;
  onSlotCountChange: (count: 8 | 16) => void;
  onRandomize: () => void;
  onMutate: () => void;
  onResetLinear: () => void;
  onMoveSlot: (idx: number, dir: -1 | 1) => void;
  onUpdateSlot: (idx: number, patch: Partial<ChopSlot>) => void;
  onSendToSequencer: () => void;
  onBounceToBankD: () => void;
  onExportFlipWav: () => void;
}

const SLOT_ACCENT: Record<PadAccentColor, string> = {
  rose: 'border-rose-500/55 bg-rose-500/15 text-rose-200',
  amber: 'border-amber-500/55 bg-amber-500/15 text-amber-200',
  sky: 'border-sky-500/55 bg-sky-500/15 text-sky-200',
  emerald: 'border-emerald-500/55 bg-emerald-500/15 text-emerald-200',
  violet: 'border-violet-500/55 bg-violet-500/15 text-violet-200',
};

export const ChopFlipPanel: React.FC<ChopFlipPanelProps> = ({
  slices,
  slots,
  selectedSlotIndex,
  playingSlotIndex,
  isFlipPlaying,
  flipStyle,
  slotCount,
  isBouncingFlip,
  onSelectSlot,
  onToggleFlipPlay,
  onFlipStyleChange,
  onSlotCountChange,
  onRandomize,
  onMutate,
  onResetLinear,
  onMoveSlot,
  onUpdateSlot,
  onSendToSequencer,
  onBounceToBankD,
  onExportFlipWav,
}) => {
  const safeSelected = Math.min(Math.max(0, selectedSlotIndex), Math.max(0, slots.length - 1));
  const selectedSlot = slots[safeSelected];
  const sliceTotal = Math.max(1, slices.length);

  return (
    <div className="flex flex-col gap-2">
      {/* Row 1: Play Flip + Style + Randomize / Mutate / Reset + 8/16 Slots */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 bg-[#0d1018] border border-[#202636] rounded-md px-2.5 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleFlipPlay}
            aria-pressed={isFlipPlaying}
            className={`px-2.5 py-1.5 rounded text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              isFlipPlaying
                ? 'bg-rose-600 hover:bg-rose-500 text-white'
                : 'bg-emerald-600 hover:bg-emerald-500 text-white'
            }`}
          >
            {isFlipPlaying ? (
              <>
                <Square className="w-3 h-3 fill-current" />
                <span>Stop Flip</span>
              </>
            ) : (
              <>
                <Play className="w-3 h-3 fill-current" />
                <span>Play Flip</span>
              </>
            )}
          </button>

          <select
            aria-label="Chop Flip Style"
            value={flipStyle}
            onChange={(e) => onFlipStyleChange(e.target.value as ChopFlipStyle)}
            className="bg-[#141926] border border-[#2a3348] rounded pl-2 pr-2.5 py-1.5 text-xs font-medium text-[#e2e8f4] focus:outline-none focus:border-amber-400 cursor-pointer"
          >
            <option value="shuffle">Style: Shuffle</option>
            <option value="boombap">Style: Boom Bap</option>
            <option value="stutter">Style: Stutter</option>
            <option value="reverseFlip">Style: Reverse Flip</option>
          </select>

          <button
            type="button"
            onClick={onRandomize}
            className="px-2.5 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <Dices className="w-3.5 h-3.5" />
            <span>Randomize</span>
          </button>

          <button
            type="button"
            onClick={onMutate}
            title="Subtly mutate 2–3 unlocked chops"
            className="px-2 py-1.5 rounded bg-[#1a2030] hover:bg-[#252e44] border border-violet-500/40 text-violet-200 text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3 h-3" />
            <span>Mutate</span>
          </button>

          <button
            type="button"
            onClick={onResetLinear}
            title="Reset arrangement to original slice order (1..N)"
            className="px-2 py-1.5 rounded bg-[#171c28] hover:bg-[#222a3c] border border-[#2a3348] text-[#b4bfd3] text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            Original
          </button>
        </div>

        <div
          role="group"
          aria-label="Chop Arranger Slot Count"
          className="flex items-center bg-[#141926] border border-[#242c3e] rounded p-0.5 text-[11px] font-mono"
        >
          {([8, 16] as const).map((cnt) => (
            <button
              key={cnt}
              type="button"
              onClick={() => onSlotCountChange(cnt)}
              aria-pressed={slotCount === cnt}
              className={`px-1.5 py-0.5 rounded cursor-pointer ${
                slotCount === cnt
                  ? 'bg-sky-500 text-slate-950 font-bold'
                  : 'text-[#8e9ab0] hover:text-white'
              }`}
            >
              {cnt} Slots
            </button>
          ))}
        </div>
      </div>

      {/* Row 2: Rearrangeable Chop Sequence Grid */}
      <div
        data-testid="chop-arranger-grid"
        className={`grid gap-1.5 ${slotCount === 16 ? 'grid-cols-4 sm:grid-cols-8' : 'grid-cols-4 sm:grid-cols-8'}`}
      >
        {slots.map((slot, idx) => {
          const isSelected = idx === safeSelected;
          const isCurrentPlay = isFlipPlaying && playingSlotIndex === idx;
          const accent = getSliceAccentColor(slot.sliceIndex);

          return (
            <button
              key={slot.id}
              type="button"
              data-testid={`chop-slot-${idx}`}
              data-slice-index={slot.sliceIndex}
              aria-label={`Arranger Slot ${idx + 1} Chop ${slot.sliceIndex + 1}${slot.muted ? ' Rest' : ''}${slot.reverse ? ' Reversed' : ''}${slot.locked ? ' Locked' : ''}`}
              aria-pressed={isSelected}
              onClick={() => onSelectSlot(idx)}
              className={`relative rounded-md border p-1.5 flex flex-col justify-between min-h-[56px] text-left transition-all cursor-pointer ${
                slot.muted
                  ? 'bg-[#10131d] border-[#23293a] text-[#647089]'
                  : SLOT_ACCENT[accent]
              } ${
                isCurrentPlay
                  ? 'ring-2 ring-white scale-[1.03]'
                  : isSelected
                    ? 'ring-2 ring-amber-400'
                    : 'hover:brightness-115'
              }`}
            >
              <div className="flex items-center justify-between w-full text-[9px] font-mono opacity-80">
                <span>S{String(idx + 1).padStart(2, '0')}</span>
                {slot.locked && <Lock className="w-2.5 h-2.5 text-amber-300" />}
              </div>

              <div className="font-mono text-sm font-bold leading-none tracking-tight">
                {slot.muted ? 'REST' : `#${slot.sliceIndex + 1}`}
              </div>

              <div className="flex items-center gap-1 text-[9px] font-mono leading-none min-h-[10px]">
                {slot.reverse && <span className="text-violet-200 font-bold">REV</span>}
                {slot.pitch !== 0 && (
                  <span className="text-amber-200 font-bold">
                    {slot.pitch > 0 ? `+${slot.pitch}` : slot.pitch}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Row 3: Selected Slot Fine Rearrange & Chop FX Bar */}
      {selectedSlot && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0d1018] border border-[#202636] rounded-md px-2.5 py-1.5 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[11px] font-semibold text-amber-300">
              Slot {safeSelected + 1}
            </span>

            <div className="flex items-center gap-0.5">
              <button
                type="button"
                aria-label="Move Chop Left"
                disabled={safeSelected === 0}
                onClick={() => onMoveSlot(safeSelected, -1)}
                className="p-1 rounded bg-[#181e2c] hover:bg-[#232c40] disabled:opacity-35 text-[#cbd5e1] cursor-pointer"
                title="Swap this chop with the previous slot"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Move Chop Right"
                disabled={safeSelected >= slots.length - 1}
                onClick={() => onMoveSlot(safeSelected, 1)}
                className="p-1 rounded bg-[#181e2c] hover:bg-[#232c40] disabled:opacity-35 text-[#cbd5e1] cursor-pointer"
                title="Swap this chop with the next slot"
              >
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <select
              aria-label="Slot Chop Slice"
              value={selectedSlot.sliceIndex}
              onChange={(e) =>
                onUpdateSlot(safeSelected, { sliceIndex: Number(e.target.value), muted: false })
              }
              className="bg-[#141926] border border-[#2a3348] rounded px-1.5 py-1 font-mono text-[11px] text-[#e2e8f4] focus:outline-none cursor-pointer"
            >
              {Array.from({ length: sliceTotal }, (_, sIdx) => (
                <option key={sIdx} value={sIdx}>
                  Chop #{sIdx + 1}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => onUpdateSlot(safeSelected, { reverse: !selectedSlot.reverse })}
              aria-pressed={selectedSlot.reverse}
              className={`px-2 py-1 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer ${
                selectedSlot.reverse
                  ? 'bg-violet-600 text-white'
                  : 'bg-[#171c28] text-[#aeb9cd] border border-[#2a3348] hover:text-white'
              }`}
            >
              <RotateCcw className="w-3 h-3" />
              <span>Rev</span>
            </button>

            <div className="flex items-center bg-[#141926] border border-[#2a3348] rounded overflow-hidden font-mono text-[11px]">
              <button
                type="button"
                aria-label="Slot Pitch Down"
                onClick={() =>
                  onUpdateSlot(safeSelected, { pitch: Math.max(-12, selectedSlot.pitch - 1) })
                }
                className="px-1.5 py-1 hover:bg-[#232c40] text-[#cbd5e1] cursor-pointer"
              >
                -
              </button>
              <span className="px-1.5 text-amber-300">
                {selectedSlot.pitch >= 0 ? `+${selectedSlot.pitch}st` : `${selectedSlot.pitch}st`}
              </span>
              <button
                type="button"
                aria-label="Slot Pitch Up"
                onClick={() =>
                  onUpdateSlot(safeSelected, { pitch: Math.min(12, selectedSlot.pitch + 1) })
                }
                className="px-1.5 py-1 hover:bg-[#232c40] text-[#cbd5e1] cursor-pointer"
              >
                +
              </button>
            </div>

            <button
              type="button"
              onClick={() => onUpdateSlot(safeSelected, { muted: !selectedSlot.muted })}
              aria-pressed={selectedSlot.muted}
              className={`px-2 py-1 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer ${
                selectedSlot.muted
                  ? 'bg-rose-600 text-white'
                  : 'bg-[#171c28] text-[#aeb9cd] border border-[#2a3348] hover:text-white'
              }`}
            >
              <VolumeX className="w-3 h-3" />
              <span>Rest</span>
            </button>

            <button
              type="button"
              onClick={() => onUpdateSlot(safeSelected, { locked: !selectedSlot.locked })}
              aria-pressed={selectedSlot.locked}
              className={`px-2 py-1 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer ${
                selectedSlot.locked
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-[#171c28] text-[#aeb9cd] border border-[#2a3348] hover:text-white'
              }`}
            >
              {selectedSlot.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
              <span>{selectedSlot.locked ? 'Locked' : 'Lock'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Row 4: Turn Your Rearranged Chops into New Music (Sequencer / Bank D / WAV Download) */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
        <span className="text-[11px] text-[#8490a7]">
          Tip: Click any chop region on the waveform above to drop it into Slot {safeSelected + 1}.
        </span>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onSendToSequencer}
            className="px-2.5 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <Send className="w-3 h-3" />
            <span>Send to Sequencer</span>
          </button>

          <button
            type="button"
            disabled={isBouncingFlip}
            onClick={onBounceToBankD}
            className="px-2.5 py-1.5 rounded bg-[#1b202e] hover:bg-[#252d40] disabled:opacity-50 border border-violet-500/45 text-violet-200 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Disc className="w-3 h-3" />
            <span>Save to Bank D</span>
          </button>

          <button
            type="button"
            disabled={isBouncingFlip}
            onClick={onExportFlipWav}
            className="px-2.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isBouncingFlip ? 'Rendering...' : 'Export Flip WAV'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
