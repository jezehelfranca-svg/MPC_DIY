import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  Dices,
  Download,
  Play,
  Plus,
  RotateCcw,
  Send,
  Square,
  Trash2,
  VolumeX,
} from 'lucide-react';
import {
  clampArrangement,
  createLinearArrangement,
  duplicateSlot,
  insertSlotAt,
  moveSlot,
  removeSlot,
  setSlotSlice,
  shuffleArrangement,
  type ArrangeLength,
  type ArrangeSlot,
} from '../engine/chop/arrangement';

interface ChopArrangeStripProps {
  sliceCount: number;
  slots: ArrangeSlot[];
  length: ArrangeLength;
  selectedIndex: number;
  playingIndex: number; // -1 when stopped
  isPlaying: boolean;
  onChange: (slots: ArrangeSlot[]) => void;
  onLengthChange: (length: ArrangeLength) => void;
  onSelect: (index: number) => void;
  onAuditionSlice: (sliceIndex: number) => void;
  onTogglePlay: () => void;
  onSendToSequencer: () => void;
  onExportWav: () => void;
  stepsPerSlot: 1 | 2 | 4;
  onStepsPerSlotChange: (v: 1 | 2 | 4) => void;
}

const PALETTE = [
  'border-rose-500/55 bg-rose-500/15 text-rose-200',
  'border-amber-500/55 bg-amber-500/15 text-amber-200',
  'border-sky-500/55 bg-sky-500/15 text-sky-200',
  'border-emerald-500/55 bg-emerald-500/15 text-emerald-200',
  'border-violet-500/55 bg-violet-500/15 text-violet-200',
];
const REST_STYLE = 'border-[#2a3348] bg-[#141926] text-[#5d6a85]';

const LENGTHS: ArrangeLength[] = [8, 16, 32, 64];
const STEPS: (1 | 2 | 4)[] = [1, 2, 4];

const sliceStyle = (s: number | null) => (s === null ? REST_STYLE : PALETTE[s % PALETTE.length]);

const btnBase =
  'px-2 py-1.5 rounded text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors border border-[#2a3348] bg-[#141926] hover:bg-[#1c2335] text-[#e2e8f4] disabled:opacity-40 disabled:cursor-not-allowed';

const DRAG_SLOT = 'application/x-arrange-slot';
const DRAG_CHOP = 'application/x-arrange-chop';

export const ChopArrangeStrip: React.FC<ChopArrangeStripProps> = ({
  sliceCount,
  slots,
  length,
  selectedIndex,
  playingIndex,
  isPlaying,
  onChange,
  onLengthChange,
  onSelect,
  onAuditionSlice,
  onTogglePlay,
  onSendToSequencer,
  onExportWav,
  stepsPerSlot,
  onStepsPerSlotChange,
}) => {
  const [dragOver, setDragOver] = useState<number | null>(null);
  const sel = Math.min(Math.max(0, selectedIndex), Math.max(0, slots.length - 1));
  const selSlot = slots[sel];

  const handleDrop = (e: React.DragEvent, to: number) => {
    e.preventDefault();
    setDragOver(null);
    const slotData = e.dataTransfer.getData(DRAG_SLOT);
    const chopData = e.dataTransfer.getData(DRAG_CHOP);
    if (slotData !== '') {
      const from = Number(slotData);
      if (Number.isInteger(from) && from !== to) {
        onChange(moveSlot(slots, from, to));
        onSelect(to);
      }
    } else if (chopData !== '') {
      const chop = Number(chopData);
      if (Number.isInteger(chop) && chop >= 0 && chop < sliceCount) {
        onChange(setSlotSlice(slots, to, chop));
        onSelect(to);
        onAuditionSlice(chop);
      }
    }
  };

  const moveSelected = (dir: -1 | 1) => {
    const to = sel + dir;
    if (to < 0 || to >= slots.length) return;
    onChange(moveSlot(slots, sel, to));
    onSelect(to);
  };

  const chips = Array.from({ length: sliceCount }, (_, i) => i);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5 bg-[#0d1018] border border-[#202636] rounded-md px-2.5 py-2">
        <span className="text-xs font-bold uppercase tracking-wider text-[#e2e8f4] mr-1">Rearrange</span>
        <button
          type="button"
          onClick={onTogglePlay}
          aria-pressed={isPlaying}
          className={`px-2.5 py-1.5 rounded text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors text-white ${
            isPlaying ? 'bg-rose-600 hover:bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500'
          }`}
        >
          {isPlaying ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
          <span>{isPlaying ? 'Stop' : 'Play'}</span>
        </button>

        <div className="flex items-center gap-0.5" role="group" aria-label="Arrangement length">
          {LENGTHS.map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={length === l}
              onClick={() => onLengthChange(l)}
              className={`px-2 py-1.5 rounded text-xs font-semibold cursor-pointer border ${
                length === l
                  ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                  : 'border-[#2a3348] bg-[#141926] text-[#9aa6c0] hover:bg-[#1c2335]'
              }`}
            >
              {l}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1" role="group" aria-label="Steps per chop">
          <span className="text-[11px] text-[#9aa6c0]">Steps per chop</span>
          {STEPS.map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={stepsPerSlot === v}
              onClick={() => onStepsPerSlotChange(v)}
              className={`px-2 py-1.5 rounded text-xs font-semibold cursor-pointer border ${
                stepsPerSlot === v
                  ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                  : 'border-[#2a3348] bg-[#141926] text-[#9aa6c0] hover:bg-[#1c2335]'
              }`}
            >
              {v}
            </button>
          ))}
        </div>

        <button
          type="button"
          className={btnBase}
          onClick={() => onChange(createLinearArrangement(sliceCount, length))}
        >
          <RotateCcw className="w-3 h-3" />
          <span>Reset</span>
        </button>
        <button
          type="button"
          className={btnBase}
          onClick={() => onChange(shuffleArrangement(slots, sliceCount))}
        >
          <Dices className="w-3 h-3" />
          <span>Shuffle</span>
        </button>
        <button type="button" className={btnBase} onClick={onSendToSequencer}>
          <Send className="w-3 h-3" />
          <span>Send to Sequencer</span>
        </button>
        <button type="button" className={btnBase} onClick={onExportWav}>
          <Download className="w-3 h-3" />
          <span>Export WAV</span>
        </button>
      </div>

      <div className="grid grid-cols-8 lg:grid-cols-16 gap-1" role="list" aria-label="Arrangement slots">
        {slots.map((slot, i) => {
          const isSel = i === sel;
          const isPlay = i === playingIndex;
          return (
            <button
              key={slot.id}
              type="button"
              role="listitem"
              draggable
              aria-label={`Slot ${i + 1}: ${slot.sliceIndex === null ? 'rest' : `chop ${slot.sliceIndex + 1}`}`}
              aria-pressed={isSel}
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_SLOT, String(i));
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(i);
              }}
              onDragLeave={() => setDragOver((d) => (d === i ? null : d))}
              onDrop={(e) => handleDrop(e, i)}
              onDragEnd={() => setDragOver(null)}
              onClick={() => {
                onSelect(i);
                if (slot.sliceIndex !== null) onAuditionSlice(slot.sliceIndex);
              }}
              className={`h-10 min-w-0 rounded border text-sm font-bold cursor-grab active:cursor-grabbing transition-all ${sliceStyle(
                slot.sliceIndex,
              )} ${isSel ? 'ring-2 ring-white/80' : ''} ${
                isPlay ? 'brightness-150 scale-105 ring-2 ring-emerald-400' : ''
              } ${dragOver === i ? 'outline outline-2 outline-amber-400' : ''}`}
            >
              {slot.sliceIndex === null ? '–' : slot.sliceIndex + 1}
            </button>
          );
        })}
      </div>

      {selSlot && (
        <div className="flex flex-wrap items-center gap-1.5 bg-[#0d1018] border border-[#202636] rounded-md px-2.5 py-2">
          <span className="text-[11px] text-[#9aa6c0]">Slot {sel + 1}</span>
          <button
            type="button"
            aria-label="Move slot left"
            className={btnBase}
            disabled={sel === 0}
            onClick={() => moveSelected(-1)}
          >
            <ArrowLeft className="w-3 h-3" />
          </button>
          <button
            type="button"
            aria-label="Move slot right"
            className={btnBase}
            disabled={sel >= slots.length - 1}
            onClick={() => moveSelected(1)}
          >
            <ArrowRight className="w-3 h-3" />
          </button>
          <button
            type="button"
            className={btnBase}
            onClick={() => onChange(insertSlotAt(slots, sel, selSlot.sliceIndex))}
          >
            <Plus className="w-3 h-3" />
            <span>Insert</span>
          </button>
          <button type="button" className={btnBase} onClick={() => onChange(duplicateSlot(slots, sel))}>
            <Copy className="w-3 h-3" />
            <span>Duplicate</span>
          </button>
          <button type="button" className={btnBase} onClick={() => onChange(removeSlot(slots, sel))}>
            <Trash2 className="w-3 h-3" />
            <span>Delete</span>
          </button>
          <button
            type="button"
            aria-pressed={selSlot.sliceIndex === null}
            className={btnBase}
            onClick={() =>
              onChange(setSlotSlice(slots, sel, selSlot.sliceIndex === null ? 0 : null))
            }
            disabled={sliceCount === 0 && selSlot.sliceIndex === null}
          >
            <VolumeX className="w-3 h-3" />
            <span>Rest</span>
          </button>
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Slice picker">
            {chips.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Set slot to chop ${c + 1}`}
                aria-pressed={selSlot.sliceIndex === c}
                onClick={() => {
                  onChange(setSlotSlice(clampArrangement(slots, sliceCount), sel, c));
                  onAuditionSlice(c);
                }}
                className={`w-7 h-7 rounded border text-xs font-bold cursor-pointer ${sliceStyle(c)} ${
                  selSlot.sliceIndex === c ? 'ring-2 ring-white/80' : ''
                }`}
              >
                {c + 1}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 bg-[#0d1018] border border-[#202636] rounded-md px-2.5 py-2">
        <span className="text-[11px] text-[#9aa6c0] mr-1">Chops</span>
        {chips.map((c) => (
          <span
            key={c}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(DRAG_CHOP, String(c));
              e.dataTransfer.effectAllowed = 'copy';
            }}
            onClick={() => onAuditionSlice(c)}
            className={`w-8 h-8 rounded border text-xs font-bold flex items-center justify-center cursor-grab select-none ${sliceStyle(c)}`}
          >
            {c + 1}
          </span>
        ))}
        {sliceCount === 0 && <span className="text-[11px] text-[#5d6a85]">No chops yet</span>}
      </div>
    </div>
  );
};
