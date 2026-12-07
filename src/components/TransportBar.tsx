import React from 'react';
import { Play, Square, Circle, Volume2, VolumeX, OctagonX } from 'lucide-react';

interface TransportBarProps {
  isPlaying: boolean;
  isRecording: boolean;
  isOverdub: boolean;
  metronomeOn: boolean;
  bpm: number;
  swing: number;
  currentStep: number;
  meterLevel: number;
  midiStatus: string;
  onTogglePlay: () => void;
  onStop: () => void;
  onToggleRecord: () => void;
  onToggleOverdub: () => void;
  onToggleMetronome: () => void;
  onTapTempo: () => void;
  onBpmChange: (bpm: number) => void;
  onSwingChange: (swing: number) => void;
  onPanic: () => void;
  isMasterRecording: boolean;
  masterRecArmed: boolean;
  masterRecElapsedSec: number;
  masterRecStartOnBar: boolean;
  onToggleMasterRecording: () => void;
  onMasterRecStartOnBarChange: (v: boolean) => void;
}

export const TransportBar: React.FC<TransportBarProps> = ({
  isPlaying,
  isRecording,
  isOverdub,
  metronomeOn,
  bpm,
  swing,
  currentStep,
  meterLevel,
  midiStatus,
  onTogglePlay,
  onStop,
  onToggleRecord,
  onToggleOverdub,
  onToggleMetronome,
  onTapTempo,
  onBpmChange,
  onSwingChange,
  onPanic,
  isMasterRecording,
  masterRecArmed,
  masterRecElapsedSec,
  masterRecStartOnBar,
  onToggleMasterRecording,
  onMasterRecStartOnBarChange,
}) => {
  const recSecs = Math.floor(masterRecElapsedSec);
  const recClock = `${String(Math.floor(recSecs / 60)).padStart(2, '0')}:${String(recSecs % 60).padStart(2, '0')}`;
  const bar = Math.floor(currentStep / 16) + 1;
  const beat = Math.floor((currentStep % 16) / 4) + 1;
  const sub = (currentStep % 4) + 1;
  const stepLabel = `${String(bar).padStart(2, '0')}:${String(beat).padStart(2, '0')}:${String(sub).padStart(2, '0')}`;

  return (
    <section
      aria-label="MPC Transport Controls"
      className="bg-[#12151e] border-b border-[#232836] px-4 py-2.5"
    >
      <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-3">
        {/* Left: Core Hardware Transport Buttons */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-pressed={isPlaying}
            className={`px-3.5 py-2 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isPlaying
                ? 'bg-emerald-600 text-white'
                : 'bg-[#1c212e] hover:bg-[#252c3d] text-[#dce2ee] border border-[#2d3548]'
            }`}
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{isPlaying ? 'Playing' : 'Play'}</span>
          </button>

          <button
            type="button"
            onClick={onStop}
            className="px-3 py-2 rounded-md text-xs font-semibold bg-[#1c212e] hover:bg-[#252c3d] text-[#dce2ee] border border-[#2d3548] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Square className="w-3 h-3 fill-current" />
            <span>Stop</span>
          </button>

          <button
            type="button"
            onClick={onToggleRecord}
            aria-pressed={isRecording}
            className={`px-3 py-2 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isRecording
                ? 'bg-rose-600 text-white'
                : 'bg-[#1c212e] hover:bg-[#2b1f28] text-rose-300 border border-[#3a2630]'
            }`}
          >
            <Circle className="w-3 h-3 fill-current" />
            <span>Rec</span>
          </button>

          <button
            type="button"
            onClick={onToggleOverdub}
            aria-pressed={isOverdub}
            className={`px-3 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isOverdub
                ? 'bg-amber-500 text-slate-950'
                : 'bg-[#1c212e] hover:bg-[#252c3d] text-[#c7d0e0] border border-[#2d3548]'
            }`}
          >
            Overdub
          </button>

          <button
            type="button"
            onClick={onToggleMasterRecording}
            aria-pressed={isMasterRecording || masterRecArmed}
            aria-label="Record master output to WAV"
            className={`px-2.5 py-2 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isMasterRecording
                ? 'bg-rose-600 text-white animate-pulse'
                : masterRecArmed
                  ? 'bg-rose-900/60 text-rose-200 border border-rose-500/60 animate-pulse'
                  : 'bg-[#1c212e] hover:bg-[#2b1f28] text-rose-300 border border-[#3a2630]'
            }`}
          >
            <span aria-hidden="true">●</span>
            <span>
              {isMasterRecording ? `Rec ${recClock}` : masterRecArmed ? 'Armed...' : 'Rec WAV'}
            </span>
          </button>
          <label className="flex items-center gap-1 text-[10px] text-[#9aa5ba] whitespace-nowrap shrink-0 cursor-pointer">
            <input
              type="checkbox"
              checked={masterRecStartOnBar}
              onChange={(e) => onMasterRecStartOnBarChange(e.target.checked)}
              disabled={isMasterRecording}
            />
            <span>Next bar</span>
          </label>

          <button
            type="button"
            onClick={onToggleMetronome}
            aria-pressed={metronomeOn}
            aria-label="Toggle Metronome Click"
            className={`px-2.5 py-2 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              metronomeOn
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/50'
                : 'bg-[#1c212e] hover:bg-[#252c3d] text-[#9aa5ba] border border-[#2d3548]'
            }`}
          >
            {metronomeOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">Click</span>
          </button>
        </div>

        {/* Center: Hardware LCD Counter, BPM, Tap Tempo & MPC Swing */}
        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <div className="bg-[#090b10] border border-[#242a38] rounded-md px-3 py-1.5 flex items-center gap-4">
            <div>
              <div className="text-[10px] text-[#7b869c] leading-none mb-0.5">Bar : Beat</div>
              <div
                data-testid="transport-position"
                className="font-mono text-sm font-semibold text-amber-400 tabular-nums leading-tight"
              >
                {stepLabel}
              </div>
            </div>

            <div className="h-6 w-px bg-[#232836]" aria-hidden="true" />

            <div className="flex items-center gap-2">
              <label htmlFor="transport-bpm" className="text-[11px] text-[#8d98ae] whitespace-nowrap">
                BPM
              </label>
              <input
                id="transport-bpm"
                type="number"
                min={40}
                max={200}
                value={bpm}
                onChange={(e) => onBpmChange(Math.max(40, Math.min(200, Number(e.target.value) || 92)))}
                className="w-14 bg-[#121621] border border-[#2b3245] rounded px-1.5 py-0.5 font-mono text-xs font-semibold text-[#f1f5f9] tabular-nums text-right focus:outline-none focus:border-amber-400"
              />
              <button
                type="button"
                onClick={onTapTempo}
                className="px-2 py-1 rounded bg-[#1b202e] hover:bg-[#262d40] border border-[#2f374b] text-[11px] font-medium text-[#d2dae8] whitespace-nowrap shrink-0 cursor-pointer"
              >
                Tap
              </button>
            </div>

            <div className="h-6 w-px bg-[#232836] hidden md:block" aria-hidden="true" />

            <div className="hidden md:flex items-center gap-2">
              <label htmlFor="transport-swing" className="text-[11px] text-[#8d98ae] whitespace-nowrap">
                Swing
              </label>
              <input
                id="transport-swing"
                type="range"
                min={50}
                max={75}
                step={1}
                value={swing}
                onChange={(e) => onSwingChange(Number(e.target.value))}
                className="studio-slider w-16"
              />
              <span className="font-mono text-xs text-amber-300 tabular-nums w-8 text-right">
                {swing}%
              </span>
            </div>
          </div>
        </div>

        {/* Right: Output Level Meter, Web MIDI Readout & Panic */}
        <div className="flex items-center gap-3">
          <div className="hidden lg:flex items-center gap-2" aria-label="Master Output Level">
            <span className="text-[11px] text-[#7b869c]">Out</span>
            <div className="w-20 h-2 bg-[#090b10] border border-[#232836] rounded-sm overflow-hidden flex items-center">
              <div
                className="h-full transition-[width] duration-75"
                style={{
                  width: `${Math.round(meterLevel * 100)}%`,
                  background:
                    meterLevel > 0.85
                      ? '#ef4444'
                      : meterLevel > 0.55
                        ? '#f59e0b'
                        : '#10b981',
                }}
              />
            </div>
          </div>

          <span className="text-xs text-[#8f9bb0] font-mono hidden xl:inline whitespace-nowrap">
            {midiStatus}
          </span>

          <button
            type="button"
            onClick={onPanic}
            title="Stop all voices and reset hung notes"
            className="px-2.5 py-2 rounded-md text-xs font-medium bg-[#1c212e] hover:bg-rose-950/60 text-[#c4cddc] hover:text-rose-200 border border-[#2d3548] hover:border-rose-600/50 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <OctagonX className="w-3.5 h-3.5" />
            <span>Stop All</span>
          </button>
        </div>
      </div>
    </section>
  );
};
