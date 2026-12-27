import React, { useRef, useState } from 'react';
import {
  Play,
  Square,
  Circle,
  Volume2,
  VolumeX,
  OctagonX,
  Undo2,
  Redo2,
  Eraser,
  Timer,
  Save,
  FolderOpen,
  FilePlus,
  Radio,
  AlertTriangle,
  Clock,
  X,
  SlidersHorizontal,
  AudioLines,
  ChevronDown,
  ChevronUp,
  Smartphone,
} from 'lucide-react';
import { getCountInBeats, isCountInAccentBeat, type CountInBars } from '../engine/mpcWorkflows';
import type { PlaybackSource } from '../engine/flow';
import type { MidiSyncRuntimeStatus } from '../engine/midi/sync';

export type ProjectSaveStatus = 'saved' | 'saving' | 'unsaved' | 'local-off';

const SAVE_STATUS_BADGE: Record<ProjectSaveStatus, { label: string; className: string; title: string }> = {
  saved: {
    label: 'Saved',
    className: 'bg-emerald-600/15 text-emerald-300 border-emerald-500/40',
    title: 'Project autosaved to this browser',
  },
  saving: {
    label: 'Saving...',
    className: 'bg-sky-600/15 text-sky-300 border-sky-500/40 animate-pulse',
    title: 'Saving project to this browser',
  },
  unsaved: {
    label: 'Unsaved',
    className: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    title: 'Changes not yet saved',
  },
  'local-off': {
    label: 'Local off',
    className: 'bg-[#1c212e] text-[#8d98ae] border-[#2d3548]',
    title: 'Browser storage unavailable: use Save .mpc.json to keep your work',
  },
};

const COUNT_IN_LABEL: Record<CountInBars, string> = { 0: 'OFF', 1: '1 BAR', 2: '2 BAR' };
const NEXT_COUNT_IN: Record<CountInBars, CountInBars> = { 0: 1, 1: 2, 2: 0 };

const ERASE_TOOLTIP =
  'Hold Backspace or toggle ERASE + hit pad while playing to clear hits; Shift+Click pad clears entire track';

const stepsLabel = (n: number) => `${n} step${n === 1 ? '' : 's'}`;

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
  // ── Edit history ──
  canUndo?: boolean;
  canRedo?: boolean;
  undoSteps?: number;
  redoSteps?: number;
  onUndo?: () => void;
  onRedo?: () => void;
  // ── Erase / count-in ──
  eraseActive?: boolean;
  onToggleErase?: () => void;
  countInBars?: CountInBars;
  onCountInBarsChange?: (bars: CountInBars) => void;
  /** 0-based pre-roll beat currently sounding, or null/undefined when not counting in. */
  countInBeat?: number | null;
  // ── Project ──
  projectName?: string;
  saveStatus?: ProjectSaveStatus;
  onSaveProjectFile?: () => void;
  onLoadProjectFile?: (file: File) => void;
  onRebuildSong?: () => void;
  onNewProject?: () => void;
  onOpenHelp?: () => void;
  playbackSource?: PlaybackSource;
  onOpenMidiSettings?: () => void;
  midiSyncStatus?: MidiSyncRuntimeStatus;
  onDismissSyncWarning?: () => void;
  // ── iPhone / Mobile Audio helper ──
  htmlAudioFallback?: boolean;
  onToggleHtmlAudioFallback?: (enabled: boolean) => void;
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
  canUndo = false,
  canRedo = false,
  undoSteps = 0,
  redoSteps = 0,
  onUndo,
  onRedo,
  eraseActive = false,
  onToggleErase,
  countInBars = 0,
  onCountInBarsChange,
  countInBeat = null,
  projectName = 'Untitled Project',
  saveStatus = 'local-off',
  onSaveProjectFile,
  onLoadProjectFile,
  onRebuildSong,
  onNewProject,
  onOpenHelp,
  playbackSource = 'pattern',
  onOpenMidiSettings,
  midiSyncStatus,
  onDismissSyncWarning,
  htmlAudioFallback = false,
  onToggleHtmlAudioFallback,
}) => {
  const loadInputRef = useRef<HTMLInputElement>(null);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const countInTotal = getCountInBeats(countInBars);
  const countingIn = countInBeat != null && countInTotal > 0 && countInBeat >= 0 && countInBeat < countInTotal;
  const countAccent = countingIn && isCountInAccentBeat(countInBeat);
  const badge = SAVE_STATUS_BADGE[saveStatus];
  const secondaryBtn =
    'px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer bg-[#1c212e] hover:bg-[#252c3d] text-[#c7d0e0] border border-[#2d3548] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-[#1c212e]';

  const recSecs = Math.floor(masterRecElapsedSec);
  const recClock = `${String(Math.floor(recSecs / 60)).padStart(2, '0')}:${String(recSecs % 60).padStart(2, '0')}`;
  const bar = Math.floor(currentStep / 16) + 1;
  const beat = Math.floor((currentStep % 16) / 4) + 1;
  const sub = (currentStep % 4) + 1;
  const stepLabel = `${String(bar).padStart(2, '0')}:${String(beat).padStart(2, '0')}:${String(sub).padStart(2, '0')}`;

  return (
    <section
      aria-label="MPC Transport Controls"
      className="bg-[#12151e] border-b border-[#232836] px-2.5 sm:px-4 py-2 md:py-2.5 safe-x md:sticky md:top-[49px] md:z-30 md:shadow-[0_6px_18px_rgba(0,0,0,0.45)]"
    >
      {/* Shared hidden project file input (used by both mobile and desktop buttons) */}
      <input
        ref={loadInputRef}
        type="file"
        accept=".json,.mpc.json,application/json"
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Reset so picking the same file again still fires onChange.
          e.target.value = '';
          if (file) onLoadProjectFile?.(file);
        }}
      />

      {/* ── iPhone / Compact Mobile Transport (< md) ── */}
      <div className="md:hidden flex flex-col gap-2" data-testid="mobile-transport-bar">
        <div className="flex items-center justify-between gap-1.5">
          {/* Core Play / Stop / Rec touch targets */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onTogglePlay}
              aria-pressed={isPlaying}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              data-testid="mobile-play-btn"
              className={`min-h-[40px] min-w-[42px] px-2.5 rounded-md text-xs font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                isPlaying
                  ? 'bg-emerald-600 text-white'
                  : 'bg-[#1c212e] active:bg-[#252c3d] text-[#dce2ee] border border-[#2d3548]'
              }`}
            >
              <Play className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={onStop}
              aria-label="Stop"
              data-testid="mobile-stop-btn"
              className="min-h-[40px] min-w-[40px] px-2 rounded-md text-xs font-semibold bg-[#1c212e] active:bg-[#252c3d] text-[#dce2ee] border border-[#2d3548] flex items-center justify-center transition-colors cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
            </button>

            <button
              type="button"
              onClick={onToggleRecord}
              aria-pressed={isRecording}
              aria-label="Record"
              data-testid="mobile-rec-btn"
              className={`min-h-[40px] min-w-[40px] px-2 rounded-md text-xs font-semibold flex items-center justify-center transition-colors cursor-pointer ${
                isRecording
                  ? 'bg-rose-600 text-white'
                  : 'bg-[#1c212e] active:bg-[#2b1f28] text-rose-300 border border-[#3a2630]'
              }`}
            >
              <Circle className="w-3.5 h-3.5 fill-current" />
            </button>
          </div>

          {/* Compact Bar:Beat + BPM Tap LCD */}
          <div className="flex-1 min-w-0 bg-[#090b10] border border-[#242a38] rounded-md px-2 py-1 flex items-center justify-between gap-1.5">
            <div className="min-w-0">
              <div className="font-mono text-[11px] font-semibold text-amber-400 tabular-nums leading-tight">
                {stepLabel}
              </div>
              <div className="font-mono text-[9px] text-[#7f8ba1] uppercase leading-tight whitespace-nowrap">
                {countingIn
                  ? `CNT ${countInBeat + 1}/${countInTotal}`
                  : `${bpm} BPM · ${
                      playbackSource === 'timeline'
                        ? 'TL'
                        : playbackSource === 'flow'
                          ? 'FLW'
                          : playbackSource === 'take'
                            ? 'TAK'
                            : playbackSource === 'song'
                              ? 'SNG'
                              : 'PTN'
                    }`}
              </div>
            </div>
            <button
              type="button"
              onClick={onTapTempo}
              className="min-h-[30px] px-2 rounded bg-[#1b202e] active:bg-[#262d40] border border-[#2f374b] text-[10px] font-semibold text-[#d2dae8] shrink-0 cursor-pointer"
            >
              Tap
            </button>
          </div>

          {/* Click + Tools Drawer Toggle */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onToggleMetronome}
              aria-pressed={metronomeOn}
              aria-label="Toggle Metronome Click"
              className={`min-h-[40px] min-w-[38px] px-2 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                metronomeOn
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/50'
                  : 'bg-[#1c212e] text-[#9aa5ba] border border-[#2d3548]'
              }`}
            >
              {metronomeOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <button
              type="button"
              data-testid="mobile-tools-toggle"
              aria-expanded={mobileToolsOpen}
              aria-label="Toggle Studio Transport Tools"
              onClick={() => setMobileToolsOpen((open) => !open)}
              className={`min-h-[40px] px-2.5 rounded-md text-[11px] font-semibold flex items-center gap-1 border transition-colors cursor-pointer ${
                mobileToolsOpen
                  ? 'bg-amber-500 text-slate-950 border-amber-400'
                  : 'bg-[#1c212e] text-[#d2dae8] border-[#2d3548]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Tools</span>
              {mobileToolsOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          </div>
        </div>

        {/* Collapsible iPhone Transport & Project Drawer */}
        {mobileToolsOpen && (
          <div
            data-testid="mobile-tools-drawer"
            className="bg-[#0d1018] border border-[#242b3c] rounded-lg p-2.5 flex flex-col gap-2.5"
          >
            {/* Row 1: Tempo + Swing */}
            <div className="grid grid-cols-2 gap-2">
              <div className="bg-[#131722] border border-[#232938] rounded-md px-2.5 py-2 flex items-center justify-between gap-2">
                <label htmlFor="mobile-transport-bpm" className="text-[11px] font-medium text-[#8d98ae]">
                  BPM
                </label>
                <input
                  id="mobile-transport-bpm"
                  type="number"
                  inputMode="numeric"
                  min={40}
                  max={200}
                  value={bpm}
                  onChange={(e) => onBpmChange(Math.max(40, Math.min(200, Number(e.target.value) || 92)))}
                  className="w-16 bg-[#0b0e15] border border-[#2b3245] rounded px-2 py-1 font-mono font-semibold text-[#f1f5f9] tabular-nums text-right"
                />
              </div>

              <div className="bg-[#131722] border border-[#232938] rounded-md px-2.5 py-2 flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11px]">
                  <label htmlFor="mobile-transport-swing" className="text-[#8d98ae]">Swing</label>
                  <span className="font-mono text-amber-300 tabular-nums">{swing}%</span>
                </div>
                <input
                  id="mobile-transport-swing"
                  type="range"
                  min={50}
                  max={75}
                  step={1}
                  value={swing}
                  onChange={(e) => onSwingChange(Number(e.target.value))}
                  className="studio-slider w-full"
                />
              </div>
            </div>

            {/* Row 2: Overdub, Rec WAV, ERASE, Count-in, Stop All */}
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={onToggleOverdub}
                aria-pressed={isOverdub}
                className={`min-h-[38px] px-2 rounded-md text-xs font-semibold cursor-pointer ${
                  isOverdub
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-[#1c212e] text-[#c7d0e0] border border-[#2d3548]'
                }`}
              >
                Overdub
              </button>

              <button
                type="button"
                onClick={onToggleMasterRecording}
                aria-pressed={isMasterRecording || masterRecArmed}
                className={`min-h-[38px] px-2 rounded-md text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                  masterRecArmed
                    ? 'bg-rose-900/60 text-rose-200 border border-rose-500/60 animate-pulse'
                    : isMasterRecording
                      ? 'bg-rose-600 text-white animate-pulse'
                      : 'bg-[#1c212e] text-rose-300 border border-[#3a2630]'
                }`}
              >
                <span>●</span>
                <span>{masterRecArmed ? 'Armed' : isMasterRecording ? recClock : 'Rec WAV'}</span>
              </button>

              <button
                type="button"
                onClick={onPanic}
                className="min-h-[38px] px-2 rounded-md text-xs font-semibold bg-[#1c212e] text-rose-200 border border-rose-500/35 flex items-center justify-center gap-1 cursor-pointer"
              >
                <OctagonX className="w-3.5 h-3.5" />
                <span>Stop All</span>
              </button>

              <button
                type="button"
                onClick={onToggleErase}
                disabled={!onToggleErase}
                aria-pressed={eraseActive}
                className={`min-h-[38px] px-2 rounded-md text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 ${
                  eraseActive
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-[#1c212e] text-amber-300 border border-[#3a3126]'
                }`}
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>ERASE</span>
              </button>

              <button
                type="button"
                onClick={() => onCountInBarsChange?.(NEXT_COUNT_IN[countInBars])}
                disabled={!onCountInBarsChange}
                className={`min-h-[38px] px-2 rounded-md text-xs font-medium flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 ${
                  countInBars > 0
                    ? 'bg-sky-500/15 text-sky-200 border border-sky-500/50'
                    : 'bg-[#1c212e] text-[#9aa5ba] border border-[#2d3548]'
                }`}
              >
                <Timer className="w-3.5 h-3.5" />
                <span>{COUNT_IN_LABEL[countInBars]}</span>
              </button>

              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={onUndo}
                  disabled={!canUndo || !onUndo}
                  aria-label="Undo"
                  className="min-h-[38px] rounded-md bg-[#1c212e] text-[#c7d0e0] border border-[#2d3548] flex items-center justify-center disabled:opacity-40 cursor-pointer"
                >
                  <Undo2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onRedo}
                  disabled={!canRedo || !onRedo}
                  aria-label="Redo"
                  className="min-h-[38px] rounded-md bg-[#1c212e] text-[#c7d0e0] border border-[#2d3548] flex items-center justify-center disabled:opacity-40 cursor-pointer"
                >
                  <Redo2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Row 3: Project + MIDI + Help */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1e2432]">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-xs font-semibold text-[#dce2ee] truncate max-w-[150px]">{projectName}</span>
                <span className={`px-1.5 py-0.5 rounded border font-mono text-[10px] shrink-0 ${badge.className}`}>
                  {badge.label}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={onRebuildSong}
                  className="song-launch"
                >
                  <AudioLines size={15}/> Rebuild song
                </button>
                <button
                  type="button"
                  onClick={onSaveProjectFile}
                  disabled={!onSaveProjectFile}
                  className="min-h-[34px] px-2.5 rounded text-xs font-medium bg-[#1c212e] text-[#dce2ee] border border-[#2d3548] flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save</span>
                </button>
                <button
                  type="button"
                  onClick={() => loadInputRef.current?.click()}
                  disabled={!onLoadProjectFile}
                  className="min-h-[34px] px-2.5 rounded text-xs font-medium bg-[#1c212e] text-[#dce2ee] border border-[#2d3548] flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Load</span>
                </button>
                <button
                  type="button"
                  onClick={onNewProject}
                  disabled={!onNewProject}
                  className="min-h-[34px] px-2.5 rounded text-xs font-medium bg-[#1c212e] text-[#dce2ee] border border-[#2d3548] flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  <FilePlus className="w-3.5 h-3.5" />
                  <span>New</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenMidiSettings}
                  className="min-h-[34px] px-2.5 rounded text-xs font-mono bg-[#181d2b] text-amber-300 border border-[#2a3348] flex items-center gap-1 cursor-pointer"
                >
                  <Radio className="w-3.5 h-3.5" />
                  <span>MIDI</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenHelp}
                  disabled={!onOpenHelp}
                  aria-label="Help and shortcuts"
                  className="min-h-[34px] min-w-[34px] rounded text-xs font-bold bg-[#1c212e] text-[#dce2ee] border border-[#2d3548] flex items-center justify-center cursor-pointer disabled:opacity-40"
                >
                  ?
                </button>
              </div>
            </div>

            {/* Row 4: iPhone Audio Mode & Home Screen Tip */}
            <div className="bg-[#131722] border border-[#232938] rounded-md px-2.5 py-2 flex items-center justify-between gap-2 text-[11px] text-[#9aa5ba]">
              <div className="flex items-start gap-2 min-w-0">
                <Smartphone className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="leading-snug">
                  <div className="text-[#e2e8f0] font-medium">iPhone Tip</div>
                  <div>Turn silent switch off for sound. Share → Add to Home Screen for full-screen mode.</div>
                </div>
              </div>
              {onToggleHtmlAudioFallback && (
                <button
                  type="button"
                  onClick={() => onToggleHtmlAudioFallback(!htmlAudioFallback)}
                  className={`min-h-[34px] px-2.5 rounded text-[11px] font-semibold shrink-0 border cursor-pointer ${
                    htmlAudioFallback
                      ? 'bg-amber-500 text-slate-950 border-amber-400'
                      : 'bg-[#1c212e] text-[#dce2ee] border-[#2d3548]'
                  }`}
                >
                  {htmlAudioFallback ? 'iOS Fallback On' : 'iOS Fallback'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── Desktop & Tablet Transport (>= md) ── */}
      <div className="hidden md:block">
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
              masterRecArmed
                ? 'bg-rose-900/60 text-rose-200 border border-rose-500/60 animate-pulse'
                : isMasterRecording
                  ? 'bg-rose-600 text-white animate-pulse'
                  : 'bg-[#1c212e] hover:bg-[#2b1f28] text-rose-300 border border-[#3a2630]'
            }`}
          >
            <span aria-hidden="true">●</span>
            <span>
              {masterRecArmed ? 'Armed...' : isMasterRecording ? `Rec ${recClock}` : 'Rec WAV'}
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
              <div className="flex items-center gap-1.5 mb-0.5">
                <span className="text-[10px] text-[#7b869c] leading-none">Bar : Beat</span>
                <span
                  data-testid="playback-source-badge"
                  className={`px-1 py-0.5 rounded font-mono text-[9px] font-bold uppercase leading-none ${
                    playbackSource === 'timeline'
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-400/50'
                      : playbackSource === 'flow'
                        ? 'bg-teal-500/20 text-teal-300 border border-teal-500/40'
                        : playbackSource === 'take'
                          ? 'bg-violet-500/20 text-violet-300 border border-violet-500/40'
                          : playbackSource === 'song'
                            ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                            : 'bg-[#1a2030] text-[#9aa5ba] border border-[#2a3348]'
                  }`}
                >
                  {playbackSource}
                </span>
              </div>
              <div
                data-testid="transport-position"
                className="font-mono text-sm font-semibold text-amber-400 tabular-nums leading-tight"
              >
                {stepLabel}
              </div>
            </div>

            <div className="h-6 w-px bg-[#232836]" aria-hidden="true" />

            <div className="flex items-center gap-2">
              <label htmlFor="transport-bpm" className="text-[11px] text-[#8d98ae] whitespace-nowrap flex items-center gap-1">
                <span>BPM</span>
                {midiSyncStatus?.role === 'receive' && midiSyncStatus.lockState === 'locked' && (
                  <span className="px-1 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-[9px] font-mono font-bold text-emerald-300 leading-none">
                    EXT
                  </span>
                )}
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

        {/* Right: Output Level Meter, Sync Badge, Web MIDI Readout & Panic */}
        <div className="flex items-center gap-2">
          <div
            className={`${midiSyncStatus && midiSyncStatus.role !== 'off' ? 'hidden 2xl:flex' : 'hidden xl:flex'} items-center gap-1.5`}
            aria-label="Master Output Level"
          >
            <span className="text-[11px] text-[#7b869c]">Out</span>
            <div className="w-16 h-2 bg-[#090b10] border border-[#232836] rounded-sm overflow-hidden flex items-center">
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

          {midiSyncStatus && midiSyncStatus.role !== 'off' && (
            <button
              type="button"
              data-testid="transport-sync-badge"
              onClick={onOpenMidiSettings}
              title="Open External MIDI Sync settings"
              className={`px-2 py-1.5 rounded-md text-[11px] font-mono font-semibold border flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                midiSyncStatus.lockState === 'lost'
                  ? 'bg-rose-950/70 text-rose-200 border-rose-500/70 animate-pulse'
                  : midiSyncStatus.role === 'send'
                    ? midiSyncStatus.lockState === 'sending'
                      ? 'bg-teal-950/50 text-teal-200 border-teal-500/50'
                      : 'bg-amber-950/40 text-amber-200 border-amber-500/40'
                    : midiSyncStatus.lockState === 'locked'
                      ? 'bg-emerald-950/50 text-emerald-200 border-emerald-500/50'
                      : 'bg-amber-950/40 text-amber-200 border-amber-500/40'
              }`}
            >
              {midiSyncStatus.lockState === 'lost' ? (
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              ) : (
                <Clock className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>
                {midiSyncStatus.lockState === 'lost'
                  ? 'CLOCK LOST'
                  : midiSyncStatus.role === 'send'
                    ? midiSyncStatus.lockState === 'sending'
                      ? 'SYNC OUT'
                      : 'SYNC WAIT'
                    : midiSyncStatus.lockState === 'locked' && midiSyncStatus.externalBpm !== null
                      ? `EXT ${midiSyncStatus.externalBpm.toFixed(0)}`
                      : 'EXT WAIT'}
              </span>
            </button>
          )}

          <button
            type="button"
            data-testid="midi-settings-btn"
            onClick={onOpenMidiSettings}
            title="Configure MIDI Performance, Software Control & External Sync"
            className="px-2 py-1.5 rounded-md text-xs font-mono bg-[#181d2b] hover:bg-[#232b40] text-[#b4c0d6] hover:text-white border border-[#2a3348] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <Radio className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="max-w-[104px] truncate">{midiStatus}</span>
          </button>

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

      {/* Second row: edit history, ERASE, COUNT-IN and project file controls */}
      <div className="max-w-[1440px] mx-auto mt-2 pt-2 border-t border-[#1d2230] flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo || !onUndo}
            aria-label="Undo"
            title={canUndo ? `Undo (${stepsLabel(undoSteps)} available)` : 'Nothing to undo'}
            className={secondaryBtn}
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>Undo</span>
            {canUndo && undoSteps > 0 && (
              <span className="font-mono text-[9px] text-[#7b869c] tabular-nums">{undoSteps}</span>
            )}
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo || !onRedo}
            aria-label="Redo"
            title={canRedo ? `Redo (${stepsLabel(redoSteps)} available)` : 'Nothing to redo'}
            className={secondaryBtn}
          >
            <Redo2 className="w-3.5 h-3.5" />
            <span>Redo</span>
            {canRedo && redoSteps > 0 && (
              <span className="font-mono text-[9px] text-[#7b869c] tabular-nums">{redoSteps}</span>
            )}
          </button>

          <div className="h-5 w-px bg-[#232836] mx-0.5" aria-hidden="true" />

          <button
            type="button"
            onClick={onToggleErase}
            disabled={!onToggleErase}
            aria-pressed={eraseActive}
            title={ERASE_TOOLTIP}
            className={`px-2 py-1 rounded text-[11px] font-semibold flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              eraseActive
                ? 'bg-amber-500 text-slate-950 ring-1 ring-red-500 shadow-[0_0_10px_rgba(245,158,11,0.45)]'
                : 'bg-[#1c212e] hover:bg-[#2b2418] text-amber-300 border border-[#3a3126]'
            }`}
          >
            <Eraser className="w-3.5 h-3.5" />
            <span>ERASE</span>
          </button>

          <button
            type="button"
            onClick={() => onCountInBarsChange?.(NEXT_COUNT_IN[countInBars])}
            disabled={!onCountInBarsChange}
            aria-label={`Count-in: ${COUNT_IN_LABEL[countInBars]}`}
            title="Count-in pre-roll before recording (click to cycle OFF / 1 BAR / 2 BAR)"
            className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              countInBars > 0
                ? 'bg-sky-500/15 text-sky-200 border border-sky-500/50'
                : 'bg-[#1c212e] hover:bg-[#252c3d] text-[#9aa5ba] border border-[#2d3548]'
            }`}
          >
            <Timer className="w-3.5 h-3.5" />
            <span>Count-in</span>
            <span className="font-mono text-[10px] font-semibold">{COUNT_IN_LABEL[countInBars]}</span>
          </button>

          {countingIn && (
            <span
              role="status"
              aria-live="assertive"
              data-testid="count-in-readout"
              className={`px-2 py-1 rounded font-mono text-[11px] font-bold tabular-nums whitespace-nowrap shrink-0 border ${
                countAccent
                  ? 'bg-rose-600 text-white border-rose-400'
                  : 'bg-[#090b10] text-amber-300 border-amber-500/50'
              }`}
            >
              COUNT {countInBeat + 1}
              <span className="font-normal opacity-70">/{countInTotal}</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 min-w-0" role="group" aria-label="Project">
          <span
            className="text-[11px] font-semibold text-[#dce2ee] truncate max-w-[10rem] sm:max-w-[16rem]"
            title={projectName}
          >
            {projectName}
          </span>
          <span
            role="status"
            title={badge.title}
            className={`px-1.5 py-0.5 rounded border font-mono text-[10px] whitespace-nowrap shrink-0 ${badge.className}`}
          >
            {badge.label}
          </span>
          <button
            type="button"
            onClick={onRebuildSong}
            className="song-launch"
          >
            <AudioLines size={15}/> Rebuild song
          </button>
          <button
            type="button"
            onClick={onSaveProjectFile}
            disabled={!onSaveProjectFile}
            title="Download the project as a .mpc.json file"
            className={secondaryBtn}
          >
            <Save className="w-3.5 h-3.5" />
            <span>
              Save <span className="hidden sm:inline font-mono">.mpc.json</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => loadInputRef.current?.click()}
            disabled={!onLoadProjectFile}
            title="Load a project from a .mpc.json file"
            className={secondaryBtn}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>
              Load <span className="hidden sm:inline font-mono">.mpc.json</span>
            </span>
          </button>
          <button
            type="button"
            onClick={onNewProject}
            disabled={!onNewProject}
            title="Start a new empty project"
            className={secondaryBtn}
          >
            <FilePlus className="w-3.5 h-3.5" />
            <span>New Project</span>
          </button>
          <button
            type="button"
            onClick={onOpenHelp}
            disabled={!onOpenHelp}
            aria-label="Help and keyboard shortcuts"
            title="Help & keyboard shortcuts"
            className="w-7 h-7 rounded-full text-xs font-bold flex items-center justify-center shrink-0 cursor-pointer bg-[#1c212e] hover:bg-[#252c3d] text-[#c7d0e0] border border-[#2d3548] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            ?
          </button>
        </div>
      </div>
      </div>

      {/* Prominent Clock-Loss Warning Strip (PR 13) */}
      {midiSyncStatus?.lockState === 'lost' && midiSyncStatus.warning && (
        <div
          role="alert"
          data-testid="transport-sync-lost-banner"
          className="max-w-[1440px] mx-auto mt-2 px-3 py-1.5 rounded border border-rose-500/60 bg-rose-950/50 text-rose-100 flex items-center justify-between gap-2 text-xs"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span className="truncate font-medium">{midiSyncStatus.warning}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenMidiSettings && (
              <button
                type="button"
                onClick={onOpenMidiSettings}
                className="px-2 py-0.5 rounded bg-rose-900/70 hover:bg-rose-800/80 border border-rose-400/50 text-[11px] font-semibold cursor-pointer"
              >
                Sync Settings
              </button>
            )}
            {onDismissSyncWarning && (
              <button
                type="button"
                onClick={onDismissSyncWarning}
                aria-label="Dismiss clock loss alert"
                className="p-0.5 rounded hover:bg-rose-900/70 text-rose-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
