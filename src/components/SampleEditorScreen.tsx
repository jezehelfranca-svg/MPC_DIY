import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Upload,
  Mic,
  Square,
  Scissors,
  RotateCcw,
  Sparkles,
  Disc,
  Dices,
  AudioLines,
} from 'lucide-react';
import {
  computeSampleSlices,
  computeTransientSlices,
  PAD_ROOT_NOTE_OPTIONS,
  type PadConfig,
  type SampleSlice,
} from '../engine/sequencerLogic';
import {
  clampChopSlotsToSliceCount,
  createLinearChopArrangement,
  mutateChopArrangement,
  randomizeChopArrangement,
  swapChopSlots,
  type ChopFlipStyle,
  type ChopSlot,
} from '../engine/chopArranger';
import { extractWaveformPeaks, getPreviewPadBuffer } from '../engine/sampleFactory';
import { ChopFlipPanel } from './ChopFlipPanel';

interface SampleEditorScreenProps {
  pad: PadConfig;
  audioBuffer: AudioBuffer | null;
  bufferRevision: number;
  isMicRecording: boolean;
  isResampling: boolean;
  isFlipPlaying: boolean;
  playingFlipSlotIndex: number;
  isBouncingFlip: boolean;
  onUpdatePad: (padId: string, patch: Partial<PadConfig>) => void;
  onAuditionPad: () => void;
  onAuditionSlice: (slice: SampleSlice, opts?: { reverse?: boolean; pitch?: number }) => void;
  onUploadFile: (file: File) => void;
  onToggleMicRecord: () => void;
  onToggleResample: () => void;
  onNormalize: () => void;
  onSliceToBankC: (slices: SampleSlice[], modeLabel: string) => void;
  onToggleChopFlipPlay: (slices: SampleSlice[], slots: ChopSlot[]) => void;
  onChopFlipStateSync: (slices: SampleSlice[], slots: ChopSlot[]) => void;
  onSendChopFlipToSequencer: (slices: SampleSlice[], slots: ChopSlot[]) => void;
  onBounceChopFlipToBankD: (slices: SampleSlice[], slots: ChopSlot[]) => void;
  onExportChopFlipWav: (slices: SampleSlice[], slots: ChopSlot[]) => void;
  /** Auto-detects the pad's keynote from its trimmed buffer; the Detect button is disabled when absent. */
  onDetectRootNote?: () => void;
}

export const SampleEditorScreen: React.FC<SampleEditorScreenProps> = ({
  pad,
  audioBuffer,
  bufferRevision,
  isMicRecording,
  isResampling,
  isFlipPlaying,
  playingFlipSlotIndex,
  isBouncingFlip,
  onUpdatePad,
  onAuditionPad,
  onAuditionSlice,
  onUploadFile,
  onToggleMicRecord,
  onToggleResample,
  onNormalize,
  onSliceToBankC,
  onToggleChopFlipPlay,
  onChopFlipStateSync,
  onSendChopFlipToSequencer,
  onBounceChopFlipToBankD,
  onExportChopFlipWav,
  onDetectRootNote,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [editorMode, setEditorMode] = useState<'edit' | 'flip'>('edit');
  const [sliceCount, setSliceCount] = useState<number>(8);
  const [chopMode, setChopMode] = useState<'even' | 'transient'>('even');
  const [transientSens, setTransientSens] = useState<number>(0.6);
  const [dragHandle, setDragHandle] = useState<'start' | 'end' | null>(null);
  const [slotCount, setSlotCount] = useState<8 | 16>(8);
  const [flipStyle, setFlipStyle] = useState<ChopFlipStyle>('shuffle');
  const [selectedSlotIndex, setSelectedSlotIndex] = useState<number>(0);
  const [chopSlots, setChopSlots] = useState<ChopSlot[]>(() =>
    createLinearChopArrangement(8, 8)
  );
  const displayBuffer = audioBuffer ?? getPreviewPadBuffer(pad.recipeId);
  const activePeaks = React.useMemo(
    () => extractWaveformPeaks(displayBuffer, 200),
    [displayBuffer, bufferRevision]
  );
  const computedSlices = React.useMemo(() => {
    if (chopMode === 'transient') {
      return computeTransientSlices(activePeaks, pad.startNorm, pad.endNorm, transientSens, sliceCount);
    }
    return computeSampleSlices(pad.startNorm, pad.endNorm, sliceCount);
  }, [activePeaks, chopMode, pad.endNorm, pad.startNorm, sliceCount, transientSens]);

  // Keep chopSlots slice indices valid whenever computedSlices length changes
  useEffect(() => {
    setChopSlots((prev) => clampChopSlotsToSliceCount(prev, computedSlices.length));
  }, [computedSlices.length]);

  // Keep parent live playback refs synchronized when user edits/randomizes chops while Flip is playing
  useEffect(() => {
    onChopFlipStateSync(computedSlices, chopSlots);
  }, [computedSlices, chopSlots, onChopFlipStateSync]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(100, Math.floor(rect.width));
    const h = Math.max(100, Math.floor(rect.height));
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Background LCD field
    ctx.fillStyle = '#090c12';
    ctx.fillRect(0, 0, w, h);

    // Subtle horizontal grid lines
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    for (const frac of [0.25, 0.5, 0.75]) {
      ctx.beginPath();
      ctx.moveTo(0, h * frac);
      ctx.lineTo(w, h * frac);
      ctx.stroke();
    }

    const startX = pad.startNorm * w;
    const endX = pad.endNorm * w;

    // Shaded trimmed-out areas
    ctx.fillStyle = 'rgba(2, 6, 14, 0.65)';
    ctx.fillRect(0, 0, startX, h);
    ctx.fillRect(endX, 0, w - endX, h);

    // Draw waveform peaks
    const peaks = extractWaveformPeaks(displayBuffer, Math.min(240, Math.max(80, Math.floor(w / 2))));
    const barW = w / peaks.length;
    const midY = h / 2;

    if (!displayBuffer) {
      ctx.fillStyle = '#64748b';
      ctx.font = '500 12px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Empty User Pad — Upload audio, record mic, or resample synth output', w / 2, midY);
    } else {
      for (let i = 0; i < peaks.length; i++) {
        const x = i * barW;
        const normPos = i / peaks.length;
        const inRegion = normPos >= pad.startNorm && normPos <= pad.endNorm;
        const idx = pad.reverse ? peaks.length - 1 - i : i;
        const amp = Math.max(0.02, peaks[idx]) * (h * 0.43);

        ctx.fillStyle = inRegion ? '#f59e0b' : '#334155';
        ctx.fillRect(x, midY - amp, Math.max(1, barW - 1), amp * 2);
      }

      // Highlight active slice region in Chop Flip mode
      if (editorMode === 'flip' && computedSlices.length > 0) {
        const activeSlot =
          isFlipPlaying && playingFlipSlotIndex >= 0
            ? chopSlots[playingFlipSlotIndex]
            : chopSlots[selectedSlotIndex];
        if (activeSlot && !activeSlot.muted) {
          const activeSl = computedSlices[activeSlot.sliceIndex % computedSlices.length];
          if (activeSl) {
            ctx.fillStyle = isFlipPlaying
              ? 'rgba(16, 185, 129, 0.24)'
              : 'rgba(245, 158, 11, 0.2)';
            ctx.fillRect(
              activeSl.startNorm * w,
              0,
              Math.max(2, (activeSl.endNorm - activeSl.startNorm) * w),
              h
            );
          }
        }
      }

      // Draw chop slice boundaries & numbered badges in Chop Flip mode
      ctx.strokeStyle =
        chopMode === 'transient' ? 'rgba(52, 211, 153, 0.75)' : 'rgba(56, 189, 248, 0.55)';
      ctx.lineWidth = chopMode === 'transient' ? 1.5 : 1;
      ctx.setLineDash([3, 3]);
      computedSlices.forEach((sl, idx) => {
        if (idx > 0) {
          const sx = sl.startNorm * w;
          ctx.beginPath();
          ctx.moveTo(sx, 0);
          ctx.lineTo(sx, h);
          ctx.stroke();
        }
        if (editorMode === 'flip') {
          const bx = sl.startNorm * w + 4;
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
          ctx.fillRect(bx, h - 17, 16, 13);
          ctx.fillStyle = '#e2e8f0';
          ctx.font = '700 9px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.fillText(String(idx + 1), bx + 8, h - 7);
          ctx.setLineDash([3, 3]);
        }
      });
      ctx.setLineDash([]);
    }

    // Start marker (emerald)
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(startX, 0);
    ctx.lineTo(startX, h);
    ctx.stroke();
    ctx.fillStyle = '#10b981';
    ctx.fillRect(startX, 0, 14, 14);
    ctx.fillStyle = '#020617';
    ctx.font = '700 9px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('S', startX + 7, 10);

    // End marker (rose)
    ctx.strokeStyle = '#f43f5e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(endX, 0);
    ctx.lineTo(endX, h);
    ctx.stroke();
    ctx.fillStyle = '#f43f5e';
    ctx.fillRect(Math.max(0, endX - 14), 0, 14, 14);
    ctx.fillStyle = '#ffffff';
    ctx.fillText('E', Math.max(7, endX - 7), 10);
  }, [
    displayBuffer,
    bufferRevision,
    pad.startNorm,
    pad.endNorm,
    pad.reverse,
    computedSlices,
    chopMode,
    editorMode,
    isFlipPlaying,
    playingFlipSlotIndex,
    selectedSlotIndex,
    chopSlots,
  ]);

  const handleCanvasPointer = (e: React.PointerEvent<HTMLCanvasElement>, isDown: boolean) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const norm = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));

    // In Chop Flip mode, clicking a slice region auditions that slice and drops it into the selected arranger slot
    if (editorMode === 'flip') {
      if (!isDown) return;
      const clickedSliceIdx = computedSlices.findIndex(
        (sl) => norm >= sl.startNorm && norm <= sl.endNorm
      );
      if (clickedSliceIdx >= 0) {
        const sl = computedSlices[clickedSliceIdx];
        setChopSlots((prev) =>
          prev.map((slot, idx) =>
            idx === selectedSlotIndex
              ? { ...slot, sliceIndex: clickedSliceIdx, muted: false }
              : slot
          )
        );
        onAuditionSlice(sl, {
          reverse: chopSlots[selectedSlotIndex]?.reverse,
          pitch: chopSlots[selectedSlotIndex]?.pitch,
        });
      }
      return;
    }

    if (isDown) {
      const distStart = Math.abs(norm - pad.startNorm);
      const distEnd = Math.abs(norm - pad.endNorm);
      const chosen = distStart <= distEnd ? 'start' : 'end';
      setDragHandle(chosen);
      if (chosen === 'start') {
        onUpdatePad(pad.id, { startNorm: Number(Math.min(pad.endNorm - 0.04, norm).toFixed(3)) });
      } else {
        onUpdatePad(pad.id, { endNorm: Number(Math.max(pad.startNorm + 0.04, norm).toFixed(3)) });
      }
      return;
    }

    if (!dragHandle) return;
    if (dragHandle === 'start') {
      onUpdatePad(pad.id, { startNorm: Number(Math.min(pad.endNorm - 0.04, norm).toFixed(3)) });
    } else {
      onUpdatePad(pad.id, { endNorm: Number(Math.max(pad.startNorm + 0.04, norm).toFixed(3)) });
    }
  };

  const durationMs = displayBuffer ? Math.round(displayBuffer.duration * 1000) : 0;
  const activeMs = Math.round(durationMs * (pad.endNorm - pad.startNorm));

  return (
    <div className="flex flex-col gap-2.5 h-full">
      {/* Screen Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#f1f5f9]">
              {editorMode === 'flip'
                ? `Chop Flip · ${pad.id} ${pad.name}`
                : `Sample Edit · ${pad.id} ${pad.name}`}
            </h2>
            <div className="flex items-center gap-2 text-xs text-[#8894aa] font-mono mt-0.5">
              <span>{displayBuffer ? `${activeMs} ms / ${durationMs} ms` : 'Empty Slot'}</span>
              <span aria-hidden="true">·</span>
              <span>{computedSlices.length} Chops</span>
              <span aria-hidden="true">·</span>
              <span>{pad.reverse ? 'Reversed' : 'Forward'}</span>
            </div>
          </div>

          <div
            role="group"
            aria-label="Sampler Sub-Mode"
            className="flex items-center bg-[#0c0f16] border border-[#222836] rounded p-0.5 text-[11px]"
          >
            <button
              type="button"
              onClick={() => setEditorMode('edit')}
              aria-pressed={editorMode === 'edit'}
              className={`px-2 py-1 rounded font-semibold cursor-pointer transition-colors ${
                editorMode === 'edit'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-[#9aa5ba] hover:text-white'
              }`}
            >
              Edit
            </button>
            <button
              type="button"
              onClick={() => setEditorMode('flip')}
              aria-pressed={editorMode === 'flip'}
              className={`px-2 py-1 rounded font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                editorMode === 'flip'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-[#9aa5ba] hover:text-white'
              }`}
            >
              <Dices className="w-3 h-3" />
              <span>Chop Flip</span>
            </button>
          </div>
        </div>

        {/* Sample Capture & Edit Actions */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onAuditionPad}
            className="px-2.5 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-3 h-3 fill-current" />
            <span>Audition</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onUploadFile(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-2.5 py-1.5 rounded bg-[#1b202e] hover:bg-[#252d40] border border-[#2d3548] text-xs font-medium text-[#d4dceb] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-3 h-3" />
            <span>Load Audio</span>
          </button>

          <button
            type="button"
            onClick={onToggleMicRecord}
            aria-pressed={isMicRecording}
            className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
              isMicRecording
                ? 'bg-rose-600 text-white'
                : 'bg-[#1b202e] hover:bg-[#252d40] border border-[#2d3548] text-rose-300'
            }`}
          >
            {isMicRecording ? <Square className="w-3 h-3 fill-current" /> : <Mic className="w-3 h-3" />}
            <span>{isMicRecording ? 'Stop Mic' : 'Mic Sample'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleResample}
            aria-pressed={isResampling}
            className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
              isResampling
                ? 'bg-rose-600 text-white'
                : 'bg-[#1b202e] hover:bg-[#252d40] border border-[#2d3548] text-sky-300'
            }`}
          >
            <Disc className="w-3 h-3" />
            <span>{isResampling ? 'Stop Resample' : 'Resample'}</span>
          </button>
        </div>
      </div>

      {/* Interactive Waveform Canvas */}
      <div
        className={`relative rounded-md border border-[#252c3d] bg-[#090c12] overflow-hidden ${
          editorMode === 'flip' ? 'h-32 sm:h-36' : 'h-40 sm:h-44'
        }`}
      >
        <canvas
          ref={canvasRef}
          data-testid="sample-waveform-canvas"
          onPointerDown={(e) => handleCanvasPointer(e, true)}
          onPointerMove={(e) => handleCanvasPointer(e, false)}
          onPointerUp={() => setDragHandle(null)}
          onPointerLeave={() => setDragHandle(null)}
          className={`block w-full h-full touch-surface ${
            editorMode === 'flip' ? 'cursor-pointer' : 'cursor-ew-resize'
          }`}
        />
      </div>

      {/* Slicer / Chop Bar (MPC Sample Even + Transient Auto-Chop) */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0d1018] border border-[#202636] rounded-md px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <Scissors className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <div className="flex items-center bg-[#141926] border border-[#242c3e] rounded p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setChopMode('even')}
              aria-pressed={chopMode === 'even'}
              className={`px-2 py-0.5 rounded font-medium cursor-pointer ${
                chopMode === 'even' ? 'bg-sky-500 text-slate-950 font-semibold' : 'text-[#9aa5ba] hover:text-white'
              }`}
            >
              Even
            </button>
            <button
              type="button"
              onClick={() => setChopMode('transient')}
              aria-pressed={chopMode === 'transient'}
              className={`px-2 py-0.5 rounded font-medium cursor-pointer ${
                chopMode === 'transient'
                  ? 'bg-emerald-500 text-slate-950 font-semibold'
                  : 'text-[#9aa5ba] hover:text-white'
              }`}
            >
              Transient
            </button>
          </div>

          <div className="flex items-center gap-1">
            {[4, 8, 16].map((cnt) => (
              <button
                key={cnt}
                type="button"
                onClick={() => setSliceCount(cnt)}
                aria-pressed={sliceCount === cnt}
                className={`px-2 py-0.5 rounded font-mono text-xs cursor-pointer ${
                  sliceCount === cnt
                    ? 'bg-sky-500 text-slate-950 font-semibold'
                    : 'bg-[#171c28] text-[#9aa5ba] hover:text-white'
                }`}
              >
                {cnt}
              </button>
            ))}
          </div>

          {chopMode === 'transient' && (
            <label className="flex items-center gap-1.5 text-[11px] text-emerald-300 font-mono">
              <span>Thresh</span>
              <input
                type="range"
                aria-label="Transient Sensitivity"
                min={0.15}
                max={0.9}
                step={0.05}
                value={transientSens}
                onChange={(e) => setTransientSens(Number(e.target.value))}
                className="w-16 accent-emerald-400 cursor-pointer"
              />
            </label>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              onSliceToBankC(
                computedSlices,
                chopMode === 'transient' ? 'Transient Chop' : 'Even Chop'
              )
            }
            className="px-2.5 py-1 rounded bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/40 text-sky-200 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            Assign {computedSlices.length} Slices to Bank C
          </button>

          <button
            type="button"
            onClick={() => onUpdatePad(pad.id, { reverse: !pad.reverse })}
            aria-pressed={pad.reverse}
            className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
              pad.reverse
                ? 'bg-violet-600 text-white'
                : 'bg-[#1a202e] hover:bg-[#242c3e] text-[#b9c3d6] border border-[#2a3245]'
            }`}
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reverse</span>
          </button>

          <button
            type="button"
            onClick={onNormalize}
            className="px-2.5 py-1 rounded bg-[#1a202e] hover:bg-[#242c3e] border border-[#2a3245] text-xs font-medium text-[#b9c3d6] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3 h-3" />
            <span>Normalize</span>
          </button>
        </div>
      </div>

      {editorMode === 'flip' ? (
        <ChopFlipPanel
          slices={computedSlices}
          slots={chopSlots}
          selectedSlotIndex={selectedSlotIndex}
          playingSlotIndex={playingFlipSlotIndex}
          isFlipPlaying={isFlipPlaying}
          flipStyle={flipStyle}
          slotCount={slotCount}
          isBouncingFlip={isBouncingFlip}
          onSelectSlot={(idx) => {
            setSelectedSlotIndex(idx);
            const slot = chopSlots[idx];
            if (slot && !slot.muted && computedSlices.length > 0) {
              const sl = computedSlices[slot.sliceIndex % computedSlices.length];
              if (sl) {
                onAuditionSlice(sl, { reverse: slot.reverse, pitch: slot.pitch });
              }
            }
          }}
          onToggleFlipPlay={() => onToggleChopFlipPlay(computedSlices, chopSlots)}
          onFlipStyleChange={setFlipStyle}
          onSlotCountChange={(nextCount) => {
            setSlotCount(nextCount);
            setChopSlots((prev) => {
              if (prev.length === nextCount) return prev;
              if (nextCount > prev.length) {
                const extra = createLinearChopArrangement(computedSlices.length, nextCount).slice(
                  prev.length
                );
                return [...prev, ...extra];
              }
              return prev.slice(0, nextCount);
            });
            setSelectedSlotIndex((s) => Math.min(s, nextCount - 1));
          }}
          onRandomize={() => {
            setChopSlots((prev) =>
              randomizeChopArrangement(prev, computedSlices.length, flipStyle)
            );
          }}
          onMutate={() => {
            setChopSlots((prev) => mutateChopArrangement(prev, computedSlices.length));
          }}
          onResetLinear={() => {
            setChopSlots(createLinearChopArrangement(computedSlices.length, slotCount));
          }}
          onMoveSlot={(idx, dir) => {
            const target = idx + dir;
            if (target < 0 || target >= chopSlots.length) return;
            setChopSlots((prev) => swapChopSlots(prev, idx, target));
            setSelectedSlotIndex(target);
          }}
          onUpdateSlot={(idx, patchObj) => {
            setChopSlots((prev) =>
              prev.map((slot, i) => (i === idx ? { ...slot, ...patchObj } : slot))
            );
            const updated = { ...chopSlots[idx], ...patchObj };
            if (!updated.muted && computedSlices.length > 0) {
              const sl = computedSlices[updated.sliceIndex % computedSlices.length];
              if (sl) {
                onAuditionSlice(sl, { reverse: updated.reverse, pitch: updated.pitch });
              }
            }
          }}
          onSendToSequencer={() => onSendChopFlipToSequencer(computedSlices, chopSlots)}
          onBounceToBankD={() => onBounceChopFlipToBankD(computedSlices, chopSlots)}
          onExportFlipWav={() => onExportChopFlipWav(computedSlices, chopSlots)}
        />
      ) : (
        /* Pad DSP Parameter Grid */
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2.5">
          <div className="flex justify-between text-[11px] mb-1">
            <label htmlFor="pad-tune" className="text-[#96a2b8]">Tune</label>
            <span className="font-mono text-amber-300 tabular-nums">
              {pad.tune >= 0 ? `+${pad.tune}` : pad.tune} st
            </span>
          </div>
          <input
            id="pad-tune"
            type="range"
            min={-12}
            max={12}
            step={1}
            value={pad.tune}
            onChange={(e) => onUpdatePad(pad.id, { tune: Number(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>

        <div className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2.5">
          <div className="flex justify-between text-[11px] mb-1">
            <label htmlFor="pad-cutoff" className="text-[#96a2b8]">LP Filter</label>
            <span className="font-mono text-amber-300 tabular-nums">
              {pad.filterCutoff >= 1000
                ? `${(pad.filterCutoff / 1000).toFixed(1)}k`
                : `${pad.filterCutoff}Hz`}
            </span>
          </div>
          <input
            id="pad-cutoff"
            type="range"
            min={160}
            max={16000}
            step={40}
            value={pad.filterCutoff}
            onChange={(e) => onUpdatePad(pad.id, { filterCutoff: Number(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>

        <div className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2.5">
          <div className="flex justify-between text-[11px] mb-1">
            <label htmlFor="pad-gain" className="text-[#96a2b8]">Pad Gain</label>
            <span className="font-mono text-amber-300 tabular-nums">{Math.round(pad.gain * 100)}%</span>
          </div>
          <input
            id="pad-gain"
            type="range"
            min={0.1}
            max={1.4}
            step={0.02}
            value={pad.gain}
            onChange={(e) => onUpdatePad(pad.id, { gain: Number(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>

        <div className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2.5">
          <div className="flex justify-between text-[11px] mb-1">
            <label htmlFor="pad-decay" className="text-[#96a2b8]">Decay</label>
            <span className="font-mono text-amber-300 tabular-nums">{pad.decay.toFixed(2)}s</span>
          </div>
          <input
            id="pad-decay"
            type="range"
            min={0.05}
            max={2.2}
            step={0.05}
            value={pad.decay}
            onChange={(e) => onUpdatePad(pad.id, { decay: Number(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>

        <div className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2.5">
          <div className="flex justify-between text-[11px] mb-1">
            <label htmlFor="pad-pan" className="text-[#96a2b8]">Pan</label>
            <span className="font-mono text-amber-300 tabular-nums">
              {pad.pan === 0 ? 'C' : pad.pan < 0 ? `L${Math.round(Math.abs(pad.pan) * 50)}` : `R${Math.round(pad.pan * 50)}`}
            </span>
          </div>
          <input
            id="pad-pan"
            type="range"
            min={-1}
            max={1}
            step={0.05}
            value={pad.pan}
            onChange={(e) => onUpdatePad(pad.id, { pan: Number(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>

        <div className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2.5">
          <div className="flex justify-between text-[11px] mb-1">
            <label htmlFor="pad-start" className="text-[#96a2b8]">Start Trim</label>
            <span className="font-mono text-emerald-400 tabular-nums">{Math.round(pad.startNorm * 100)}%</span>
          </div>
          <input
            id="pad-start"
            type="range"
            min={0}
            max={0.92}
            step={0.01}
            value={pad.startNorm}
            onChange={(e) =>
              onUpdatePad(pad.id, {
                startNorm: Math.min(pad.endNorm - 0.04, Number(e.target.value)),
              })
            }
            className="studio-slider w-full"
          />
        </div>

        <div className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2.5 flex flex-col justify-between">
          <label htmlFor="pad-choke" className="text-[11px] text-[#96a2b8] mb-1">Choke Group</label>
          <select
            id="pad-choke"
            value={pad.chokeGroup}
            onChange={(e) => onUpdatePad(pad.id, { chokeGroup: Number(e.target.value) })}
            className="bg-[#141824] border border-[#2a3142] rounded px-2 py-1 text-xs text-[#e2e8f0] focus:outline-none focus:border-amber-400 cursor-pointer"
          >
            <option value={0}>Off (Poly)</option>
            <option value={1}>Mute Grp 1</option>
            <option value={2}>Mute Grp 2</option>
            <option value={3}>Mute Grp 3</option>
            <option value={4}>Mute Grp 4</option>
          </select>
        </div>

        <div className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2.5 flex flex-col justify-between">
          <label htmlFor="pad-trigger" className="text-[11px] text-[#96a2b8] mb-1">Play Mode</label>
          <select
            id="pad-trigger"
            value={pad.triggerMode}
            onChange={(e) =>
              onUpdatePad(pad.id, { triggerMode: e.target.value as 'oneshot' | 'noteon' })
            }
            className="bg-[#141824] border border-[#2a3142] rounded px-2 py-1 text-xs text-[#e2e8f0] focus:outline-none focus:border-amber-400 cursor-pointer"
          >
            <option value="oneshot">One-Shot</option>
            <option value="noteon">Note-On</option>
          </select>
        </div>

        <div className="col-span-2 bg-[#0d1018] border border-[#1f2533] rounded-md p-2.5 flex flex-col justify-between">
          <div className="flex justify-between text-[11px] mb-1">
            <label htmlFor="pad-root-note" className="text-[#96a2b8]">Keynote (Root)</label>
            <span className="font-mono text-sky-300 tabular-nums">{pad.rootNote ?? 'C4*'}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <select
              id="pad-root-note"
              value={pad.rootNote ?? ''}
              onChange={(e) => onUpdatePad(pad.id, { rootNote: e.target.value || undefined })}
              className="min-w-0 flex-1 bg-[#141824] border border-[#2a3142] rounded px-2 py-1 text-xs text-[#e2e8f0] focus:outline-none focus:border-amber-400 cursor-pointer"
            >
              <option value="">Off (C4 default)</option>
              {PAD_ROOT_NOTE_OPTIONS.map((note) => (
                <option key={note} value={note}>
                  {note}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onDetectRootNote?.()}
              disabled={!onDetectRootNote}
              title="Auto-detect the keynote from the trimmed sample"
              aria-label="Detect keynote from sample"
              className="shrink-0 flex items-center gap-1 rounded border border-sky-700/60 bg-sky-950/40 px-2 py-1 text-[11px] font-semibold text-sky-200 transition-colors hover:border-sky-400 hover:bg-sky-900/50 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-sky-700/60 disabled:hover:bg-sky-950/40"
            >
              <AudioLines size={12} aria-hidden="true" />
              Detect
            </button>
          </div>
        </div>
      </div>
      )}
    </div>
  );
};
