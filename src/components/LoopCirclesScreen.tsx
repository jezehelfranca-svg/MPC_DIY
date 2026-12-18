import React, { useState } from 'react';
import {
  Play,
  Square,
  RotateCcw,
  Trash2,
  Volume2,
  VolumeX,
  Mic,
  Disc3,
  Layers,
} from 'lucide-react';
import type { LiveLoopCaptureSource, LiveLoopLengthBars, LiveLoopRecMode } from '../engine/liveLoop';
import {
  CIRCLE_COLOR_PALETTE,
  computeRingArcDashOffset,
  getCircleStatusLabel,
  type CircleColorId,
  type CircleLoopSlot,
} from '../engine/circleLooper';

interface LoopCirclesScreenProps {
  circles: CircleLoopSlot[];
  selectedCircleId: string;
  captureSource: LiveLoopCaptureSource;
  loopBars: LiveLoopLengthBars;
  tapMode: LiveLoopRecMode;
  waitForInput: boolean;
  metronomeOn: boolean;
  looperBeat: number;
  looperClockActive: boolean;
  bpm: number;
  currentStep: number;
  isPlaying: boolean;
  onSelectCircle: (circleId: string) => void;
  onTapCircle: (circleId: string) => void;
  onCaptureSourceChange: (source: LiveLoopCaptureSource) => void;
  onLoopBarsChange: (bars: LiveLoopLengthBars) => void;
  onTapModeChange: (mode: LiveLoopRecMode) => void;
  onWaitForInputChange: (wait: boolean) => void;
  onMetronomeOnChange: (enabled: boolean) => void;
  onUpdateCircle: (
    circleId: string,
    patch: Partial<Pick<CircleLoopSlot, 'name' | 'color' | 'volume' | 'muted' | 'solo'>>,
  ) => void;
  onArmOverdubCircle: (circleId: string) => void;
  onUndoCircleOverdub: (circleId: string) => void;
  onClearCircle: (circleId: string) => void;
  onPlayAllCircles: () => void;
  onStopAllCircles: () => void;
  onClearAllCircles: () => void;
  /** Copies the circle's loop into the currently selected MPC pad as a loop-trigger pad. */
  onSendCircleToPad: (circleId: string) => void;
  /** Label of the pad that "Send to pad" will write to (e.g. "A05"). */
  targetPadLabel: string;
}

const COLOR_THEME: Record<
  CircleColorId,
  { stroke: string; glow: string; swatch: string; text: string; activeBg: string }
> = {
  rose: {
    stroke: '#f43f5e',
    glow: 'rgba(244, 63, 94, 0.35)',
    swatch: 'bg-rose-500',
    text: 'text-rose-300',
    activeBg: 'rgba(244, 63, 94, 0.12)',
  },
  amber: {
    stroke: '#f59e0b',
    glow: 'rgba(245, 158, 11, 0.35)',
    swatch: 'bg-amber-500',
    text: 'text-amber-300',
    activeBg: 'rgba(245, 158, 11, 0.12)',
  },
  sky: {
    stroke: '#38bdf8',
    glow: 'rgba(56, 189, 248, 0.35)',
    swatch: 'bg-sky-400',
    text: 'text-sky-300',
    activeBg: 'rgba(56, 189, 248, 0.12)',
  },
  emerald: {
    stroke: '#10b981',
    glow: 'rgba(16, 185, 129, 0.35)',
    swatch: 'bg-emerald-500',
    text: 'text-emerald-300',
    activeBg: 'rgba(16, 185, 129, 0.12)',
  },
  violet: {
    stroke: '#a78bfa',
    glow: 'rgba(167, 139, 250, 0.35)',
    swatch: 'bg-violet-400',
    text: 'text-violet-300',
    activeBg: 'rgba(167, 139, 250, 0.12)',
  },
  orange: {
    stroke: '#fb923c',
    glow: 'rgba(251, 146, 60, 0.35)',
    swatch: 'bg-orange-400',
    text: 'text-orange-300',
    activeBg: 'rgba(251, 146, 60, 0.12)',
  },
  cyan: {
    stroke: '#22d3ee',
    glow: 'rgba(34, 211, 238, 0.35)',
    swatch: 'bg-cyan-400',
    text: 'text-cyan-300',
    activeBg: 'rgba(34, 211, 238, 0.12)',
  },
  lime: {
    stroke: '#a3e635',
    glow: 'rgba(163, 230, 53, 0.35)',
    swatch: 'bg-lime-400',
    text: 'text-lime-300',
    activeBg: 'rgba(163, 230, 53, 0.12)',
  },
};

const SOURCE_OPTIONS: Array<{ id: LiveLoopCaptureSource; label: string }> = [
  { id: 'all', label: 'All Sounds' },
  { id: 'drums', label: 'Pads' },
  { id: 'synth', label: 'Synth / Keys' },
  { id: 'mic', label: 'Mic' },
  { id: 'usb', label: 'USB' },
];

const BAR_OPTIONS: Array<{ bars: LiveLoopLengthBars; label: string }> = [
  { bars: 1, label: '1B' },
  { bars: 2, label: '2B' },
  { bars: 4, label: '4B' },
  { bars: 8, label: '8B' },
  { bars: 0, label: 'Free' },
];

const RING_RADIUS = 46;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export const LoopCirclesScreen: React.FC<LoopCirclesScreenProps> = ({
  circles,
  selectedCircleId,
  captureSource,
  loopBars,
  tapMode,
  waitForInput,
  metronomeOn,
  looperBeat,
  looperClockActive,
  bpm,
  currentStep,
  isPlaying,
  onSelectCircle,
  onTapCircle,
  onCaptureSourceChange,
  onLoopBarsChange,
  onTapModeChange,
  onWaitForInputChange,
  onMetronomeOnChange,
  onUpdateCircle,
  onArmOverdubCircle,
  onUndoCircleOverdub,
  onClearCircle,
  onPlayAllCircles,
  onStopAllCircles,
  onClearAllCircles,
  onSendCircleToPad,
  targetPadLabel,
}) => {
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const selectedCircle = circles.find((c) => c.id === selectedCircleId) ?? circles[0];
  const anySoloed = circles.some((c) => c.solo);
  const playingCount = circles.filter((c) => c.status === 'playing').length;
  const recordedCount = circles.filter((c) => c.hasAudio).length;
  const activeCapture = circles.find((c) => c.status === 'armed' || c.status === 'recording');
  const waitingForAnyInput = activeCapture?.status === 'armed' && activeCapture.loopStartAt === undefined;
  const beatInBar = looperClockActive ? looperBeat : Math.floor((currentStep % 16) / 4) + 1;
  const showBeat = looperClockActive || isPlaying;

  return (
    <div data-testid="loop-circles-screen" className="flex flex-col gap-2 h-full min-w-0">
      {/* Header Row: Title + Clean Unboxed Metadata + Global Actions */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 pb-1.5 border-b border-[#1f2533]">
        <div className="min-w-0">
          <h2 className="font-display text-sm sm:text-base font-bold text-white tracking-tight flex items-center gap-2">
            <Disc3 className="w-4 h-4 text-rose-400 shrink-0" />
            <span>Live Loop Circles</span>
          </h2>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#8f9bb2] font-mono tabular-nums mt-0.5">
            <span>{recordedCount}/16 recorded</span>
            <span aria-hidden="true">·</span>
            <span>{playingCount} playing</span>
            <span aria-hidden="true">·</span>
            <span>{bpm} BPM</span>
            {showBeat && (
              <>
                <span aria-hidden="true">·</span>
                <span data-testid="looper-beat-readout" className="text-amber-300 inline-flex items-center gap-1">
                  <span>Beat {beatInBar}/4</span>
                  <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                    {[1, 2, 3, 4].map((b) => (
                      <span
                        key={b}
                        className={`w-1.5 h-1.5 rounded-full transition-colors ${
                          b === beatInBar
                            ? b === 1
                              ? 'bg-rose-400'
                              : 'bg-amber-300'
                            : 'bg-[#2a3245]'
                        }`}
                      />
                    ))}
                  </span>
                </span>
              </>
            )}
            {waitingForAnyInput && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-300 font-sans font-medium">Play Pad, Keys, or Audio…</span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="circles-metronome-toggle"
            aria-pressed={metronomeOn}
            onClick={() => onMetronomeOnChange(!metronomeOn)}
            title="Toggle Looper Metronome Click (does not bleed into recorded loops)"
            className={`min-h-[34px] px-2.5 py-1 rounded text-xs font-semibold flex items-center gap-1 border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              metronomeOn
                ? 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border-amber-500/50'
                : 'bg-[#1b202e] hover:bg-[#252d40] text-[#8c97ad] border-[#2d3548]'
            }`}
          >
            {metronomeOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span>Click</span>
          </button>

          <button
            type="button"
            data-testid="circles-play-all"
            onClick={onPlayAllCircles}
            disabled={recordedCount === 0}
            className="min-h-[34px] px-2.5 py-1 rounded text-xs font-semibold flex items-center gap-1 bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-200 border border-emerald-500/40 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>Play All</span>
          </button>

          <button
            type="button"
            data-testid="circles-stop-all"
            onClick={onStopAllCircles}
            disabled={playingCount === 0 && !activeCapture}
            className="min-h-[34px] px-2.5 py-1 rounded text-xs font-semibold flex items-center gap-1 bg-[#1b202e] hover:bg-rose-950/60 text-[#dce2ee] hover:text-rose-200 border border-[#2d3548] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Square className="w-3 h-3 fill-current" />
            <span>Stop Loops</span>
          </button>

          {confirmClearAll ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-testid="circles-confirm-clear-all"
                onClick={() => {
                  onClearAllCircles();
                  setConfirmClearAll(false);
                }}
                className="min-h-[34px] px-2.5 py-1 rounded text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                Confirm Clear
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="min-h-[34px] px-2 py-1 rounded text-xs bg-[#1b202e] text-[#9aa5ba] border border-[#2d3548] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              data-testid="circles-clear-all"
              onClick={() => setConfirmClearAll(true)}
              disabled={recordedCount === 0 && !activeCapture}
              className="min-h-[34px] px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1 bg-[#1b202e] hover:bg-[#252d40] text-[#9aa5ba] hover:text-white border border-[#2d3548] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear All</span>
            </button>
          )}
        </div>
      </div>

      {/* Capture Source, Bar Length & Tap Behavior Controls */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 bg-[#0d1018] border border-[#222838] rounded-lg px-2 py-1.5">
        {/* Input Source */}
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="text-[11px] font-medium text-[#7f8ba1] whitespace-nowrap">Record Input</span>
          <div
            role="group"
            aria-label="Loop Capture Input Source"
            className="flex flex-wrap items-center bg-[#090b10] border border-[#202636] rounded p-0.5 gap-0.5"
          >
            {SOURCE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`circle-source-${opt.id}`}
                aria-pressed={captureSource === opt.id}
                onClick={() => onCaptureSourceChange(opt.id)}
                className={`min-h-[30px] px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors flex items-center gap-1 ${
                  captureSource === opt.id
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-[#9aa5ba] hover:text-white'
                }`}
              >
                {opt.id === 'mic' && <Mic className="w-3 h-3" />}
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Loop Length & Tap Mode */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Loop Length in Bars"
            className="flex items-center bg-[#090b10] border border-[#202636] rounded p-0.5 gap-0.5"
          >
            {BAR_OPTIONS.map((opt) => (
              <button
                key={opt.label}
                type="button"
                data-testid={`circle-bars-${opt.bars}`}
                aria-pressed={loopBars === opt.bars}
                onClick={() => onLoopBarsChange(opt.bars)}
                className={`min-h-[30px] px-2 py-1 rounded font-mono text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  loopBars === opt.bars
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-[#9aa5ba] hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="Playing Circle Tap Behavior"
            className="flex items-center bg-[#090b10] border border-[#202636] rounded p-0.5 gap-0.5"
          >
            <button
              type="button"
              data-testid="circle-tapmode-replace"
              aria-pressed={tapMode === 'replace'}
              onClick={() => onTapModeChange('replace')}
              className={`min-h-[30px] px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                tapMode === 'replace'
                  ? 'bg-[#262f44] text-white font-semibold'
                  : 'text-[#8c97ad] hover:text-white'
              }`}
            >
              Play / Stop
            </button>
            <button
              type="button"
              data-testid="circle-tapmode-overdub"
              aria-pressed={tapMode === 'overdub'}
              onClick={() => onTapModeChange('overdub')}
              className={`min-h-[30px] px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1 ${
                tapMode === 'overdub'
                  ? 'bg-fuchsia-600 text-white font-semibold'
                  : 'text-[#8c97ad] hover:text-white'
              }`}
            >
              <Layers className="w-3 h-3" />
              <span>Overdub</span>
            </button>
          </div>

          <button
            type="button"
            data-testid="circle-wait-input-toggle"
            aria-pressed={waitForInput}
            onClick={() => onWaitForInputChange(!waitForInput)}
            title="When ON, recording waits for your first Pad, Keyboard, Synth, or Audio note instead of starting automatically"
            className={`min-h-[30px] px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
              waitForInput
                ? 'bg-emerald-500/20 text-emerald-200 border-emerald-500/45 font-semibold'
                : 'bg-[#090b10] text-[#8c97ad] border-[#202636] hover:text-white'
            }`}
          >
            {waitForInput ? 'Wait Input' : 'Next Bar'}
          </button>
        </div>
      </div>

      {/* 4x4 Grid of 16 Circular Live Loop Recorders */}
      <div
        data-testid="loop-circles-grid"
        className="grid grid-cols-4 gap-x-2 gap-y-1.5 sm:gap-x-3 sm:gap-y-2 py-0.5"
      >
        {circles.map((circle) => {
          const theme = COLOR_THEME[circle.color];
          const isSelected = circle.id === selectedCircle.id;
          const isRec = circle.status === 'recording';
          const isArmed = circle.status === 'armed';
          const isPlayingCircle = circle.status === 'playing';
          const isQueued = circle.status === 'queued-start' || circle.status === 'queued-stop';
          const dimmedBySolo = anySoloed && !circle.solo && circle.hasAudio;
          const isSilenced = circle.muted || dimmedBySolo;

          const ringStroke = isRec
            ? circle.isOverdub
              ? '#e879f9'
              : '#ef4444'
            : isArmed
              ? '#f59e0b'
              : isQueued
                ? '#38bdf8'
                : theme.stroke;

          const activeProgress =
            isPlayingCircle || isRec
              ? circle.progress
              : circle.hasAudio
                ? 1
                : 0;
          const dashOffset = computeRingArcDashOffset(activeProgress, RING_CIRCUMFERENCE);
          const angleRad = activeProgress * Math.PI * 2 - Math.PI / 2;
          const playheadX = 60 + RING_RADIUS * Math.cos(angleRad);
          const playheadY = 60 + RING_RADIUS * Math.sin(angleRad);
          const waitingInput = isArmed && circle.loopStartAt === undefined;
          const statusLabel = getCircleStatusLabel(
            circle.status,
            circle.isOverdub,
            circle.hasAudio,
            waitingInput,
          );

          return (
            <div key={circle.id} className="flex flex-col items-center gap-1 min-w-0">
              <button
                type="button"
                data-testid={`loop-circle-${circle.id}`}
                data-status={circle.status}
                data-has-audio={circle.hasAudio ? 'true' : 'false'}
                aria-label={`Loop Circle ${circle.id} ${circle.name}, ${statusLabel}`}
                aria-pressed={isPlayingCircle || isRec || isArmed}
                onClick={() => {
                  onSelectCircle(circle.id);
                  onTapCircle(circle.id);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onSelectCircle(circle.id);
                }}
                className={`touch-surface relative w-full max-w-[78px] sm:max-w-[94px] aspect-square rounded-full flex items-center justify-center transition-transform duration-150 active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-amber-400 cursor-pointer ${
                  isSelected ? 'ring-2 ring-white/75 ring-offset-2 ring-offset-[#131722]' : ''
                } ${isSilenced ? 'opacity-50' : ''}`}
                style={{
                  boxShadow:
                    isRec || isPlayingCircle
                      ? `0 0 18px ${isRec ? 'rgba(239,68,68,0.35)' : theme.glow}`
                      : undefined,
                }}
              >
                <svg
                  viewBox="0 0 120 120"
                  className="w-full h-full block"
                  aria-hidden="true"
                >
                  {/* Dark hardware disk body */}
                  <circle
                    cx="60"
                    cy="60"
                    r="54"
                    fill={isRec ? 'rgba(127, 29, 29, 0.35)' : isPlayingCircle ? theme.activeBg : '#0d111a'}
                    stroke={isArmed ? '#f59e0b' : circle.hasAudio ? '#2a3348' : '#1d2433'}
                    strokeWidth="2"
                  />

                  {/* Recessed donut track */}
                  <circle
                    cx="60"
                    cy="60"
                    r={RING_RADIUS}
                    fill="none"
                    stroke="#1b2232"
                    strokeWidth="7"
                  />

                  {/* Radial waveform ring around recorded loops */}
                  {circle.waveformPeaks.length > 0 &&
                    circle.waveformPeaks.map((peak, idx) => {
                      const theta = (idx / circle.waveformPeaks.length) * Math.PI * 2 - Math.PI / 2;
                      const innerR = 35 - peak * 5.5;
                      const outerR = 35 + peak * 5.5;
                      const x1 = 60 + innerR * Math.cos(theta);
                      const y1 = 60 + innerR * Math.sin(theta);
                      const x2 = 60 + outerR * Math.cos(theta);
                      const y2 = 60 + outerR * Math.sin(theta);
                      return (
                        <line
                          key={idx}
                          x1={x1}
                          y1={y1}
                          x2={x2}
                          y2={y2}
                          stroke={ringStroke}
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          opacity={isPlayingCircle || isRec ? 0.85 : 0.45}
                        />
                      );
                    })}

                  {/* Sweeping progress arc (starts at 12 o'clock) */}
                  {(circle.hasAudio || isRec || isArmed) && (
                    <circle
                      cx="60"
                      cy="60"
                      r={RING_RADIUS}
                      fill="none"
                      stroke={ringStroke}
                      strokeWidth="7"
                      strokeLinecap="round"
                      strokeDasharray={RING_CIRCUMFERENCE}
                      strokeDashoffset={isArmed ? RING_CIRCUMFERENCE * 0.75 : dashOffset}
                      transform="rotate(-90 60 60)"
                      opacity={circle.status === 'stopped' ? 0.38 : 1}
                    />
                  )}

                  {/* Volume level inner hairline arc */}
                  {circle.hasAudio && (
                    <circle
                      cx="60"
                      cy="60"
                      r="52"
                      fill="none"
                      stroke={theme.stroke}
                      strokeWidth="1.8"
                      strokeDasharray={2 * Math.PI * 52}
                      strokeDashoffset={computeRingArcDashOffset(circle.volume, 2 * Math.PI * 52)}
                      transform="rotate(-90 60 60)"
                      opacity={0.45}
                    />
                  )}

                  {/* Rotating playhead dot */}
                  {(isPlayingCircle || isRec) && (
                    <circle
                      cx={playheadX}
                      cy={playheadY}
                      r="4.2"
                      fill="#ffffff"
                      stroke={ringStroke}
                      strokeWidth="2"
                    />
                  )}
                </svg>

                {/* Center Label Overlay */}
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-2 text-center">
                  <span className="font-mono text-[10px] font-bold text-[#9aa5ba] leading-none">
                    {circle.id}
                  </span>
                  <span
                    className={`mt-1 font-mono text-[10px] sm:text-[11px] font-bold leading-none tracking-tight ${
                      isRec
                        ? 'text-rose-200'
                        : isArmed
                          ? 'text-amber-300'
                          : isPlayingCircle
                            ? 'text-white'
                            : circle.hasAudio
                              ? theme.text
                              : 'text-[#6c7891]'
                    }`}
                  >
                    {statusLabel}
                  </span>
                  <span className="mt-1 font-mono text-[9px] text-[#7f8ba1] leading-none tabular-nums">
                    {circle.recordedBars > 0
                      ? `${circle.recordedBars}B${circle.muted ? ' · M' : circle.solo ? ' · S' : ''}`
                      : loopBars > 0
                        ? `${loopBars}B`
                        : 'FREE'}
                  </span>
                </div>
              </button>

              {/* Compact name button below circle to select without triggering playback */}
              <button
                type="button"
                aria-label={`Select ${circle.id} ${circle.name}`}
                onClick={() => onSelectCircle(circle.id)}
                className={`text-[10px] font-medium truncate max-w-full px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                  isSelected
                    ? 'text-white bg-[#21283a]'
                    : 'text-[#8c97ad] hover:text-white'
                }`}
              >
                {circle.name}
              </button>
            </div>
          );
        })}
      </div>

      {/* Selected Circle Inspector Strip */}
      <div
        data-testid="selected-circle-inspector"
        className="mt-auto bg-[#0d1018] border border-[#232938] rounded-lg p-2.5 flex flex-col gap-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono text-xs font-bold text-amber-300 shrink-0">
              {selectedCircle.id}
            </span>
            <input
              type="text"
              aria-label="Selected loop circle name"
              value={selectedCircle.name}
              maxLength={24}
              onChange={(e) => onUpdateCircle(selectedCircle.id, { name: e.target.value })}
              className="w-28 sm:w-36 bg-[#131722] border border-[#2a3245] rounded px-2 py-1 text-xs font-medium text-white focus:outline-none focus:border-amber-400"
            />
            <span className="font-mono text-[11px] text-[#7f8ba1] whitespace-nowrap tabular-nums">
              {selectedCircle.recordedBars > 0
                ? `${selectedCircle.recordedBars} Bar${selectedCircle.recordedBars === 1 ? '' : 's'} · ${selectedCircle.recordedBpm} BPM`
                : 'Empty slot'}
            </span>
          </div>

          {/* 8 Loop Group Color Swatches */}
          <div className="flex items-center gap-1.5" role="group" aria-label="Loop circle color">
            {CIRCLE_COLOR_PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Color ${c}`}
                aria-pressed={selectedCircle.color === c}
                onClick={() => onUpdateCircle(selectedCircle.id, { color: c })}
                className={`w-4 h-4 rounded-full cursor-pointer transition-transform ${COLOR_THEME[c].swatch} ${
                  selectedCircle.color === c ? 'ring-2 ring-white scale-110' : 'opacity-65 hover:opacity-100'
                }`}
              />
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Volume Slider */}
          <div className="flex items-center gap-2 flex-1 min-w-[150px]">
            <label
              htmlFor="selected-circle-volume"
              className="text-[11px] text-[#8d98ae] whitespace-nowrap"
            >
              Level
            </label>
            <input
              id="selected-circle-volume"
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={selectedCircle.volume}
              onChange={(e) =>
                onUpdateCircle(selectedCircle.id, { volume: Number(e.target.value) })
              }
              className="studio-slider flex-1"
            />
            <span className="font-mono text-[11px] text-amber-300 tabular-nums w-9 text-right">
              {Math.round(selectedCircle.volume * 100)}%
            </span>
          </div>

          {/* Per-Circle Action Buttons */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="circle-mute-btn"
              aria-pressed={selectedCircle.muted}
              onClick={() => onUpdateCircle(selectedCircle.id, { muted: !selectedCircle.muted })}
              className={`min-h-[32px] px-2.5 py-1 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer ${
                selectedCircle.muted
                  ? 'bg-rose-600 text-white'
                  : 'bg-[#1a202e] hover:bg-[#242c3f] text-[#c7d0e0] border border-[#2d3548]'
              }`}
            >
              {selectedCircle.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              <span>Mute</span>
            </button>

            <button
              type="button"
              data-testid="circle-solo-btn"
              aria-pressed={selectedCircle.solo}
              onClick={() => onUpdateCircle(selectedCircle.id, { solo: !selectedCircle.solo })}
              className={`min-h-[32px] px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                selectedCircle.solo
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-[#1a202e] hover:bg-[#242c3f] text-[#c7d0e0] border border-[#2d3548]'
              }`}
            >
              Solo
            </button>

            <button
              type="button"
              data-testid="circle-overdub-btn"
              disabled={!selectedCircle.hasAudio || selectedCircle.status === 'recording'}
              onClick={() => onArmOverdubCircle(selectedCircle.id)}
              className="min-h-[32px] px-2.5 py-1 rounded text-xs font-semibold bg-fuchsia-600/20 hover:bg-fuchsia-600/35 text-fuchsia-200 border border-fuchsia-500/40 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Overdub
            </button>

            <button
              type="button"
              data-testid="circle-undo-btn"
              disabled={!selectedCircle.canUndo}
              onClick={() => onUndoCircleOverdub(selectedCircle.id)}
              className="min-h-[32px] px-2 py-1 rounded text-xs font-medium bg-[#1a202e] hover:bg-[#242c3f] text-[#c7d0e0] border border-[#2d3548] flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Undo</span>
            </button>

            <button
              type="button"
              data-testid={`circle-send-to-pad-${selectedCircle.id}`}
              disabled={!selectedCircle.hasAudio || selectedCircle.status === 'recording' || selectedCircle.status === 'armed'}
              onClick={() => onSendCircleToPad(selectedCircle.id)}
              title={`Copy this loop into pad ${targetPadLabel} as a loop-trigger pad`}
              className="min-h-[32px] px-2.5 py-1 rounded text-xs font-semibold bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-200 border border-emerald-500/40 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Send to pad {targetPadLabel}
            </button>

            <button
              type="button"
              data-testid="circle-clear-btn"
              disabled={!selectedCircle.hasAudio && selectedCircle.status === 'empty'}
              onClick={() => onClearCircle(selectedCircle.id)}
              className="min-h-[32px] px-2 py-1 rounded text-xs font-medium bg-[#1a202e] hover:bg-rose-950/60 text-rose-200 border border-rose-500/35 flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        <p className="text-[11px] text-[#7f8ba1] leading-snug">
          Tap any circle to arm bar-synced recording. Play your MPC Pads, Keybed, Synth, or Mic while recording — all 16 MPC Pads keep their normal functions.
        </p>
      </div>
    </div>
  );
};
