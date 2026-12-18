import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  MPC_PAD_VISUAL_ORDER,
  PAD_INDEX_TO_KEY_LABEL,
  type NoteRepeatDivision,
  type PadAccentColor,
  type DrumProgramSlot,
  type PadBankId,
  type PadConfig,
  type PadSubmixId,
} from '../engine/sequencerLogic';
import { resolvePadZoneIndex } from '../engine/padLayers';
import { isSafeThumbnailDataUrl } from '../engine/ai/multimodal';
import type { PadFxScope } from '../engine/fx/types';
import {
  resolveLiveLoopTapAction,
  type LiveLoopCaptureSource,
  type LiveLoopLengthBars,
  type LiveLoopPadState,
  type LiveLoopPadStatus,
  type LiveLoopRecMode,
} from '../engine/liveLoop';
import type { SidechainPumpTarget } from '../engine/sidechainPump';
import {
  CHORD_PAD_BANK,
  getSixteenLevelsOverride,
  type SixteenLevelsMode,
} from '../engine/musicTheory';

export type PadPerformMode = 'drums' | '16levels' | 'chords' | 'mute' | 'liveloop';

type PadUtilityKind = 'copy' | 'swap' | 'clear';
interface PendingPadUtility {
  kind: PadUtilityKind;
  sourcePadId: string;
}

interface MpcPadMatrixProps {
  activeBank: PadBankId;
  pads: PadConfig[];
  selectedPadId: string;
  selectedPadConfig: PadConfig;
  flashingPads: Set<string>;
  performMode: PadPerformMode;
  sixteenLevelsMode: SixteenLevelsMode;
  fullLevel: boolean;
  halfLevel: boolean;
  noteRepeatOn: boolean;
  noteRepeatDiv: NoteRepeatDivision;
  keyFocus: 'pads' | 'piano';
  chordStepRec: boolean;
  chordStepCursor: number;
  onBankChange: (bank: PadBankId) => void;
  onPerformModeChange: (mode: PadPerformMode) => void;
  onSixteenLevelsModeChange: (mode: SixteenLevelsMode) => void;
  onToggleFullLevel: () => void;
  onToggleHalfLevel: () => void;
  onToggleNoteRepeat: () => void;
  onNoteRepeatDivChange: (div: NoteRepeatDivision) => void;
  onKeyFocusChange: (focus: 'pads' | 'piano') => void;
  onToggleChordStepRec: () => void;
  onPadDown: (padIndex: number, velocity: number, zoneIndex?: number, shiftKey?: boolean) => void;
  onPadUp: (padIndex: number) => void;
  /** Total muted pads across all banks; falls back to the visible bank's count. */
  mutedPadCount?: number;
  /** Toggles a pad's mute in PAD MUTE mode. The PAD MUTE button is disabled until provided. */
  onTogglePadMute?: (padId: string) => void;
  onUnmuteAll?: () => void;
  /** Pad Utility: copy every setting of `sourcePadId` onto `targetPadId`. */
  onCopyPad?: (sourcePadId: string, targetPadId: string) => void;
  onSwapPads?: (padAId: string, padBId: string) => void;
  /** Pad Utility CLEAR: restore the pad to its factory default. */
  onResetPad?: (padId: string) => void;
  /** Sequencer ERASE mode is active (status banner + Shift+Click clears a pad's track). */
  eraseActive?: boolean;
  /** Shift+Click a pad while ERASE is active clears that pad's whole track. */
  onErasePadTrack?: (padId: string) => void;
  /** Paint Color / Bulk Select: applies one patch to every listed pad id (any bank). */
  onBulkUpdatePads?: (
    padIds: string[],
    patch: Partial<Pick<PadConfig, 'color' | 'chokeGroup' | 'submix'>>
  ) => void;
  /** Multi-program switcher (rendered only when `drumPrograms` is provided). */
  drumPrograms?: DrumProgramSlot[];
  activeProgramId?: string;
  onSelectProgram?: (id: string) => void;
  onCreateProgram?: () => void;
  onDuplicateProgram?: () => void;
  onRenameProgram?: (id: string, name: string) => void;
  onDeleteProgram?: (id: string) => void;
  /** One-Tap Live Loop mode (Task 6.2): capture source, loop length and per-pad loop state. */
  /** Pad FX routing scope: with 'all' every pad shows the FX badge; with 'selected' only `fxEnabled` pads do. */
  padFxScope?: PadFxScope;
  liveLoopSource?: LiveLoopCaptureSource;
  onLiveLoopSourceChange?: (src: LiveLoopCaptureSource) => void;
  liveLoopBars?: LiveLoopLengthBars;
  onLiveLoopBarsChange?: (bars: LiveLoopLengthBars) => void;
  liveLoopStates?: Record<string, LiveLoopPadState>;
  onStopAllLiveLoops?: () => void;
  /** Replace | Overdub record mode for the Live Loop pads. */
  liveLoopRecMode?: LiveLoopRecMode;
  onLiveLoopRecModeChange?: (mode: LiveLoopRecMode) => void;
  /** True when the selected pad has an overdub pass that can be undone. */
  canUndoLiveLoopOverdub?: boolean;
  onUndoLiveLoopOverdub?: (padId: string) => void;
  onClearLiveLoopPad?: (padId: string) => void;
  /** Tempo-synced 4/4 sidechain pump (0..1 depth) and which buses it ducks. */
  sidechainPumpDepth?: number;
  onSidechainPumpDepthChange?: (depth: number) => void;
  sidechainPumpTarget?: SidechainPumpTarget;
  onSidechainPumpTargetChange?: (target: SidechainPumpTarget) => void;
}

const LIVE_LOOP_SOURCES: { id: LiveLoopCaptureSource; label: string }[] = [
  { id: 'synth', label: 'Keys/Synth' },
  { id: 'drums', label: 'Drums' },
  { id: 'mic', label: 'Mic' },
  { id: 'usb', label: 'USB' },
];

const LIVE_LOOP_REC_MODES: { id: LiveLoopRecMode; label: string }[] = [
  { id: 'replace', label: 'Replace' },
  { id: 'overdub', label: 'Overdub' },
];

const PUMP_TARGET_OPTIONS: { id: SidechainPumpTarget; label: string }[] = [
  { id: 'loops', label: 'Loops' },
  { id: 'loops-and-synth', label: '+Synth' },
];

const LIVE_LOOP_BAR_OPTIONS: { id: LiveLoopLengthBars; label: string }[] = [
  { id: 1, label: '1B' },
  { id: 2, label: '2B' },
  { id: 4, label: '4B' },
  { id: 8, label: '8B' },
  { id: 0, label: 'Free' },
];

const LIVE_LOOP_STATUS_LABEL: Record<LiveLoopPadStatus, string> = {
  empty: 'EMPTY',
  armed: 'ARMED',
  recording: 'REC',
  playing: 'PLAY',
  stopped: 'STOP',
  'queued-start': 'QUEUE ▶',
  'queued-stop': 'QUEUE ■',
};

const LIVE_LOOP_STATUS_STYLE: Record<LiveLoopPadStatus, string> = {
  empty: '',
  armed: 'bg-amber-950/50 border-amber-400 animate-pulse',
  recording: 'bg-red-900/60 border-red-500 animate-pulse shadow-[inset_0_0_18px_rgba(239,68,68,0.55)]',
  playing: 'bg-emerald-900/40 border-cyan-300 shadow-[inset_0_0_18px_rgba(52,211,153,0.4)]',
  stopped: 'bg-[#1b202c] border-cyan-700/60',
  'queued-start': 'bg-cyan-950/40 border-amber-400 animate-pulse',
  'queued-stop': 'bg-amber-900/40 border-cyan-400 animate-pulse',
};

/** Corner badge text + style for loop-trigger pads (null = no badge). */
const LOOP_BADGE: Record<LiveLoopPadStatus, { text: string; className: string } | null> = {
  empty: null,
  armed: { text: 'ARM', className: 'bg-amber-500/30 text-amber-200 animate-pulse' },
  recording: { text: 'REC', className: 'bg-red-600/35 text-red-100 animate-pulse' },
  playing: { text: 'LOOP', className: 'bg-emerald-500/30 text-cyan-100' },
  stopped: { text: 'LOOP', className: 'bg-cyan-900/40 text-cyan-300/80' },
  'queued-start': { text: 'NEXT', className: 'bg-amber-500/30 text-amber-100 animate-pulse' },
  'queued-stop': { text: 'NEXT', className: 'bg-cyan-500/30 text-cyan-100 animate-pulse' },
};

const LOOP_PROGRESS_COLOR: Partial<Record<LiveLoopPadStatus, string>> = {
  armed: 'bg-amber-400',
  recording: 'bg-red-400',
  playing: 'bg-emerald-400',
};

const PAD_COLOR_ORDER: PadAccentColor[] = ['rose', 'amber', 'sky', 'emerald', 'violet'];

const SWATCH_BG: Record<PadAccentColor, string> = {
  rose: 'bg-rose-500',
  amber: 'bg-amber-500',
  sky: 'bg-sky-500',
  emerald: 'bg-emerald-500',
  violet: 'bg-violet-500',
};

const BULK_SUBMIXES: { id: PadSubmixId; label: string }[] = [
  { id: 'drum', label: 'DRM' },
  { id: 'sub1', label: 'S1' },
  { id: 'sub2', label: 'S2' },
];

const ColorSwatches: React.FC<{
  label: string;
  value?: PadAccentColor;
  onPick: (color: PadAccentColor) => void;
}> = ({ label, value, onPick }) => (
  <span className="flex items-center gap-1" role="group" aria-label={label}>
    {PAD_COLOR_ORDER.map((c) => (
      <button
        key={c}
        type="button"
        onClick={() => onPick(c)}
        aria-label={`${label} ${c}`}
        aria-pressed={value === c}
        title={c}
        className={`w-4 h-4 rounded-full border cursor-pointer ${SWATCH_BG[c]} ${
          value === c ? 'border-white ring-1 ring-white/70' : 'border-black/40 hover:border-white/70'
        }`}
      />
    ))}
  </span>
);

const PAD_RIM_STYLES: Record<PadAccentColor, { idle: string; selected: string; active: string }> = {
  rose: {
    idle: 'border-rose-500/45 hover:border-rose-400/80',
    selected: 'border-rose-400 ring-1 ring-rose-400/60',
    active: 'bg-rose-500/35 border-rose-300 shadow-[inset_0_0_20px_rgba(244,63,94,0.55)]',
  },
  amber: {
    idle: 'border-amber-500/45 hover:border-amber-400/80',
    selected: 'border-amber-400 ring-1 ring-amber-400/60',
    active: 'bg-amber-500/35 border-amber-300 shadow-[inset_0_0_20px_rgba(245,158,11,0.55)]',
  },
  sky: {
    idle: 'border-sky-500/45 hover:border-sky-400/80',
    selected: 'border-sky-400 ring-1 ring-sky-400/60',
    active: 'bg-sky-500/35 border-sky-300 shadow-[inset_0_0_20px_rgba(14,165,233,0.55)]',
  },
  emerald: {
    idle: 'border-emerald-500/45 hover:border-emerald-400/80',
    selected: 'border-emerald-400 ring-1 ring-emerald-400/60',
    active: 'bg-emerald-500/35 border-emerald-300 shadow-[inset_0_0_20px_rgba(16,185,129,0.55)]',
  },
  violet: {
    idle: 'border-violet-500/45 hover:border-violet-400/80',
    selected: 'border-violet-400 ring-1 ring-violet-400/60',
    active: 'bg-violet-500/35 border-violet-300 shadow-[inset_0_0_20px_rgba(139,92,246,0.55)]',
  },
};

const REPEAT_DIVS: { value: NoteRepeatDivision; label: string }[] = [
  { value: '4n', label: '1/4' },
  { value: '8n', label: '1/8' },
  { value: '8t', label: '1/8T' },
  { value: '16n', label: '1/16' },
  { value: '16t', label: '1/16T' },
  { value: '32n', label: '1/32' },
];

export const MpcPadMatrix: React.FC<MpcPadMatrixProps> = ({
  activeBank,
  pads,
  selectedPadId,
  selectedPadConfig,
  flashingPads,
  performMode,
  sixteenLevelsMode,
  fullLevel,
  halfLevel,
  noteRepeatOn,
  noteRepeatDiv,
  keyFocus,
  chordStepRec,
  chordStepCursor,
  onBankChange,
  onPerformModeChange,
  onSixteenLevelsModeChange,
  onToggleFullLevel,
  onToggleHalfLevel,
  onToggleNoteRepeat,
  onNoteRepeatDivChange,
  onKeyFocusChange,
  onToggleChordStepRec,
  onPadDown,
  onPadUp,
  mutedPadCount,
  onTogglePadMute,
  onUnmuteAll,
  onCopyPad,
  onSwapPads,
  onResetPad,
  eraseActive = false,
  onErasePadTrack,
  onBulkUpdatePads,
  drumPrograms,
  activeProgramId,
  onSelectProgram,
  onCreateProgram,
  onDuplicateProgram,
  onRenameProgram,
  onDeleteProgram,
  padFxScope = 'selected',
  liveLoopSource = 'synth',
  onLiveLoopSourceChange,
  liveLoopBars = 4,
  onLiveLoopBarsChange,
  liveLoopStates,
  onStopAllLiveLoops,
  liveLoopRecMode = 'replace',
  onLiveLoopRecModeChange,
  canUndoLiveLoopOverdub = false,
  onUndoLiveLoopOverdub,
  onClearLiveLoopPad,
  sidechainPumpDepth = 0,
  onSidechainPumpDepthChange,
  sidechainPumpTarget = 'loops',
  onSidechainPumpTargetChange,
}) => {
  const [pendingUtility, setPendingUtility] = useState<PendingPadUtility | null>(null);
  const [paintMode, setPaintMode] = useState(false);
  const [paintColor, setPaintColor] = useState<PadAccentColor>('rose');
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkSelection, setBulkSelection] = useState<Set<string>>(() => new Set());
  const editModesAvailable = typeof onBulkUpdatePads === 'function';
  // Pads whose pointer-down was consumed by a utility/mute/erase action: their
  // pointer-up must not reach onPadUp since no voice was started.
  const interceptedPads = useRef<Set<number>>(new Set());
  const activePointersByPad = useRef<Map<number, Set<number>>>(new Map());
  const mutedCount = mutedPadCount ?? pads.filter((p) => p.muted).length;
  const muteModeAvailable = typeof onTogglePadMute === 'function';
  const cancelUtility = useCallback(() => setPendingUtility(null), []);
  const liveLoopStateList = Object.values(liveLoopStates ?? {});
  const liveLoopActiveCount = liveLoopStateList.filter(
    (st) => st.status === 'playing' || st.status === 'recording' || st.status === 'armed'
  ).length;
  const liveLoopAnyRunning = liveLoopStateList.some((st) => st.status !== 'empty' && st.status !== 'stopped');

  // Pad utilities only target real pads, so drop a pending op when leaving drum mode.
  useEffect(() => {
    if (performMode !== 'drums') setPendingUtility(null);
  }, [performMode]);

  useEffect(() => {
    if (!pendingUtility) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setPendingUtility(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [pendingUtility]);

  // Paint / Bulk modes only make sense on real pads
  useEffect(() => {
    if (performMode !== 'drums') {
      setPaintMode(false);
      setBulkMode(false);
    }
  }, [performMode]);

  // Esc exits Paint Color / Bulk Select
  useEffect(() => {
    if (!paintMode && !bulkMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setPaintMode(false);
      setBulkMode(false);
      setBulkSelection(new Set());
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [paintMode, bulkMode]);

  const togglePaintMode = () => {
    setPendingUtility(null);
    setBulkMode(false);
    setBulkSelection(new Set());
    setPaintMode((v) => !v);
  };

  const toggleBulkMode = () => {
    setPendingUtility(null);
    setPaintMode(false);
    setBulkSelection(new Set());
    setBulkMode((v) => !v);
  };

  const toggleBulkPad = (padId: string) => {
    setBulkSelection((cur) => {
      const next = new Set(cur);
      if (next.has(padId)) next.delete(padId);
      else next.add(padId);
      return next;
    });
  };

  const applyBulk = (patch: Partial<Pick<PadConfig, 'color' | 'chokeGroup' | 'submix'>>) => {
    if (bulkSelection.size === 0) return;
    onBulkUpdatePads?.([...bulkSelection], patch);
  };

  const renameActiveProgram = () => {
    const active = drumPrograms?.find((p) => p.id === activeProgramId);
    if (!active || !onRenameProgram) return;
    const next = window.prompt('Rename drum program', active.name);
    if (next && next.trim()) onRenameProgram(active.id, next.trim());
  };

  const deleteActiveProgram = () => {
    const active = drumPrograms?.find((p) => p.id === activeProgramId);
    if (!active || !onDeleteProgram) return;
    if (window.confirm(`Delete program "${active.name}"?`)) onDeleteProgram(active.id);
  };

  const startUtility = (kind: PadUtilityKind) => {
    setPaintMode(false);
    setBulkMode(false);
    setBulkSelection(new Set());
    setPendingUtility((cur) =>
      cur && cur.kind === kind ? null : { kind, sourcePadId: selectedPadConfig.id }
    );
  };

  const completeUtility = (targetPadId: string) => {
    if (!pendingUtility) return;
    const { kind, sourcePadId } = pendingUtility;
    setPendingUtility(null);
    if (targetPadId === sourcePadId) return;
    if (kind === 'copy') onCopyPad?.(sourcePadId, targetPadId);
    else if (kind === 'swap') onSwapPads?.(sourcePadId, targetPadId);
  };

  const confirmClear = () => {
    if (pendingUtility?.kind === 'clear') onResetPad?.(pendingUtility.sourcePadId);
    setPendingUtility(null);
  };

  const awaitingDestination =
    performMode === 'drums' && (pendingUtility?.kind === 'copy' || pendingUtility?.kind === 'swap');

  const releasePad = (padIndex: number, pointerId?: number) => {
    if (pointerId !== undefined) {
      const holders = activePointersByPad.current.get(padIndex);
      if (holders) {
        holders.delete(pointerId);
        if (holders.size > 0) return;
        activePointersByPad.current.delete(padIndex);
      }
    } else {
      activePointersByPad.current.delete(padIndex);
    }
    if (interceptedPads.current.delete(padIndex)) return;
    onPadUp(padIndex);
  };

  const computePointerVelocity = (e: React.PointerEvent<HTMLButtonElement>): number => {
    if (fullLevel) return 1.0;
    if (halfLevel) return 0.5;
    const rect = e.currentTarget.getBoundingClientRect();
    const relY = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    // Bottom of pad = firmer hit (1.0), top edge = softer ghost hit (0.45)
    return Number((0.45 + relY * 0.55).toFixed(2));
  };

  return (
    <section
      aria-label="MPC 16-Pad Sampler Matrix"
      className="bg-[#131722] border border-[#232938] rounded-lg p-3 flex flex-col gap-2 h-full justify-start"
    >
      {/* Top Row: Pad Bank Selector + Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1" role="group" aria-label="Pad Banks">
          {(['A', 'B', 'C', 'D'] as PadBankId[]).map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => onBankChange(b)}
              aria-pressed={activeBank === b}
              className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeBank === b
                  ? 'bg-rose-600 text-white'
                  : 'bg-[#1b202d] hover:bg-[#252c3d] text-[#a6b1c6] border border-[#2a3142]'
              }`}
            >
              Bank {b}
            </button>
          ))}
        </div>

        <div className="flex items-center bg-[#0c0f16] border border-[#222836] rounded p-0.5">
          {(
            [
              { id: 'drums', label: 'Pads' },
              { id: '16levels', label: '16 Levels' },
              { id: 'chords', label: 'Chords' },
              { id: 'liveloop', label: 'Live Loop' },
            ] as { id: PadPerformMode; label: string }[]
          ).map((mode) => (
            <button
              key={mode.id}
              type="button"
              data-testid={`pad-mode-${mode.id}`}
              onClick={() => onPerformModeChange(mode.id)}
              aria-pressed={performMode === mode.id}
              className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                performMode === mode.id
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-[#9aa5ba] hover:text-white'
              }`}
            >
              {mode.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1" role="group" aria-label="Pad Mute">
          <button
            type="button"
            onClick={() => onPerformModeChange(performMode === 'mute' ? 'drums' : 'mute')}
            aria-pressed={performMode === 'mute'}
            disabled={!muteModeAvailable}
            title="PAD MUTE: tap pads to mute / unmute them"
            className={`px-2 py-1 rounded text-[11px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              performMode === 'mute'
                ? 'bg-red-950/70 text-red-100 border border-red-500/70'
                : 'bg-[#1a1f2b] hover:bg-[#2b1f28] text-[#b4bfd3] border border-[#2a3142]'
            }`}
          >
            <span
              aria-hidden="true"
              className={`inline-block w-1.5 h-1.5 rounded-full ${
                performMode === 'mute'
                  ? 'bg-red-500 shadow-[0_0_6px_2px_rgba(239,68,68,0.75)]'
                  : 'bg-red-950 border border-red-900'
              }`}
            />
            PAD MUTE
          </button>
          {mutedCount > 0 && (
            <button
              type="button"
              onClick={onUnmuteAll}
              disabled={!onUnmuteAll}
              title="Unmute every pad in all banks"
              className="px-1.5 py-1 rounded text-[10px] font-mono font-semibold bg-red-600/20 hover:bg-red-600/35 text-red-200 border border-red-500/50 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Unmute All ({mutedCount})
            </button>
          )}
        </div>
      </div>

      {/* Modifier Controls Strip: Full Level, Half Level, Note Repeat, 16-Levels Axis, QWERTY Focus */}
      <div className="flex flex-wrap items-center gap-1 text-[11px]">
        <button
          type="button"
          onClick={onToggleFullLevel}
          aria-pressed={fullLevel}
          className={`px-2 py-1 rounded font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            fullLevel
              ? 'bg-amber-500 text-slate-950 font-semibold'
              : 'bg-[#1a1f2b] hover:bg-[#232a3b] text-[#b4bfd3] border border-[#2a3142]'
          }`}
        >
          Full Lvl
        </button>

        <button
          type="button"
          onClick={onToggleHalfLevel}
          aria-pressed={halfLevel}
          className={`px-2 py-1 rounded font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            halfLevel
              ? 'bg-amber-500/80 text-slate-950 font-semibold'
              : 'bg-[#1a1f2b] hover:bg-[#232a3b] text-[#b4bfd3] border border-[#2a3142]'
          }`}
        >
          Half Lvl
        </button>

        <button
          type="button"
          onClick={onToggleNoteRepeat}
          aria-pressed={noteRepeatOn}
          className={`px-2 py-1 rounded font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            noteRepeatOn
              ? 'bg-rose-600 text-white font-semibold'
              : 'bg-[#1a1f2b] hover:bg-[#232a3b] text-[#b4bfd3] border border-[#2a3142]'
          }`}
        >
          Repeat
        </button>

        <select
          aria-label="Note Repeat Rate"
          value={noteRepeatDiv}
          onChange={(e) => onNoteRepeatDivChange(e.target.value as NoteRepeatDivision)}
          className="bg-[#0d1017] border border-[#2a3142] rounded px-1.5 py-1 font-mono text-[11px] text-amber-300 focus:outline-none focus:border-amber-400 cursor-pointer"
        >
          {REPEAT_DIVS.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </select>

        {performMode === '16levels' && (
          <select
            aria-label="16 Levels Parameter"
            value={sixteenLevelsMode}
            onChange={(e) => onSixteenLevelsModeChange(e.target.value as SixteenLevelsMode)}
            className="bg-[#0d1017] border border-amber-500/60 rounded px-1.5 py-1 text-[11px] text-amber-300 focus:outline-none cursor-pointer"
          >
            <option value="tune">16L: Tune</option>
            <option value="velocity">16L: Vel</option>
            <option value="filter">16L: Filter</option>
          </select>
        )}

        <button
          type="button"
          onClick={() => onKeyFocusChange(keyFocus === 'pads' ? 'piano' : 'pads')}
          title="Choose whether computer keyboard triggers MPC Pads (1-4, Q-R, A-F, Z-V) or Piano Keys"
          className="ml-auto px-2 py-1 rounded bg-[#0d1017] border border-[#2a3142] hover:border-[#3e4861] text-[11px] font-mono text-[#9ba7bd] whitespace-nowrap shrink-0 cursor-pointer"
        >
          Keys: {keyFocus === 'pads' ? 'Pads' : 'Piano'}
        </button>
      </div>

      {/* Program Switcher: instant multi-program song switching */}
      {drumPrograms && drumPrograms.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 text-[11px]" role="group" aria-label="Drum Program">
          <span className="font-mono text-[10px] text-[#6d788f] uppercase tracking-wider mr-0.5">Prog</span>
          <select
            aria-label="Active drum program"
            value={activeProgramId ?? drumPrograms[0].id}
            onChange={(e) => onSelectProgram?.(e.target.value)}
            disabled={!onSelectProgram}
            className="bg-[#0d1017] border border-[#2a3142] rounded px-1.5 py-1 text-[11px] text-sky-300 focus:outline-none focus:border-sky-400 cursor-pointer max-w-[9rem] disabled:opacity-50"
          >
            {drumPrograms.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {(
            [
              { label: '+ New', title: 'New drum program (factory kit)', handler: onCreateProgram, enabled: !!onCreateProgram },
              { label: 'Dup', title: 'Duplicate the active program', handler: onDuplicateProgram, enabled: !!onDuplicateProgram },
              { label: 'Rename', title: 'Rename the active program', handler: renameActiveProgram, enabled: !!onRenameProgram },
              {
                label: 'Del',
                title: 'Delete the active program',
                handler: deleteActiveProgram,
                enabled: !!onDeleteProgram && drumPrograms.length > 1,
              },
            ] as { label: string; title: string; handler?: () => void; enabled: boolean }[]
          ).map(({ label, title, handler, enabled }) => (
            <button
              key={label}
              type="button"
              onClick={handler}
              disabled={!enabled}
              title={title}
              className="px-2 py-0.5 rounded font-mono text-[10px] font-semibold bg-[#1a1f2b] hover:bg-[#232a3b] text-[#b4bfd3] border border-[#2a3142] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {/* Paint Color / Bulk Select (Esc exits) */}
      {performMode === 'drums' && editModesAvailable && (
        <div className="flex flex-wrap items-center gap-1 text-[11px]" role="group" aria-label="Pad Editing">
          <button
            type="button"
            onClick={togglePaintMode}
            aria-pressed={paintMode}
            title="Paint Color: tap pads to paint them with the chosen color (Esc exits)"
            className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              paintMode
                ? 'bg-emerald-500 text-slate-950'
                : 'bg-[#1a1f2b] hover:bg-[#232a3b] text-[#b4bfd3] border border-[#2a3142]'
            }`}
          >
            Paint Color
          </button>
          {paintMode && <ColorSwatches label="Paint swatch" value={paintColor} onPick={setPaintColor} />}
          <button
            type="button"
            onClick={toggleBulkMode}
            aria-pressed={bulkMode}
            title="Bulk Select: tap pads to select several, then edit them together (Esc exits)"
            className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              bulkMode
                ? 'bg-sky-500 text-slate-950'
                : 'bg-[#1a1f2b] hover:bg-[#232a3b] text-[#b4bfd3] border border-[#2a3142]'
            }`}
          >
            Bulk Select
          </button>
        </div>
      )}

      {bulkMode && performMode === 'drums' && editModesAvailable && (
        <div
          role="group"
          aria-label="Bulk edit"
          className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded border border-sky-500/50 bg-sky-950/40 px-2 py-1 text-[11px] text-sky-100"
        >
          <span className="font-mono text-[10px] shrink-0">{bulkSelection.size} selected</span>
          <button
            type="button"
            onClick={() => setBulkSelection(new Set(pads.map((p) => p.id)))}
            className="px-1.5 py-0.5 rounded font-mono text-[10px] bg-[#1a1f2b] hover:bg-[#232a3b] text-[#c7d0e0] border border-[#2a3142] cursor-pointer"
          >
            Select Bank
          </button>
          <button
            type="button"
            onClick={() => setBulkSelection(new Set())}
            disabled={bulkSelection.size === 0}
            className="px-1.5 py-0.5 rounded font-mono text-[10px] bg-[#1a1f2b] hover:bg-[#232a3b] text-[#c7d0e0] border border-[#2a3142] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Clear
          </button>
          <label className="flex items-center gap-1 font-mono text-[10px]">
            Bulk Choke
            <select
              aria-label="Bulk choke group"
              value=""
              disabled={bulkSelection.size === 0}
              onChange={(e) => {
                if (e.target.value !== '') applyBulk({ chokeGroup: Number(e.target.value) });
              }}
              className="bg-[#0d1017] border border-[#2a3142] rounded px-1 py-0.5 text-[10px] text-amber-300 cursor-pointer disabled:opacity-40"
            >
              <option value="" disabled>
                —
              </option>
              <option value="0">Off</option>
              {[1, 2, 3, 4].map((g) => (
                <option key={g} value={g}>{`CHK${g}`}</option>
              ))}
            </select>
          </label>
          <span className="flex items-center gap-1 font-mono text-[10px]" role="group" aria-label="Bulk submix">
            Bulk Submix
            {BULK_SUBMIXES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => applyBulk({ submix: m.id })}
                disabled={bulkSelection.size === 0}
                className="px-1.5 py-0.5 rounded bg-[#1a1f2b] hover:bg-[#232a3b] text-[#c7d0e0] border border-[#2a3142] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {m.label}
              </button>
            ))}
          </span>
          <span className="flex items-center gap-1 font-mono text-[10px]">
            Bulk Color
            <ColorSwatches label="Bulk color" onPick={(color) => applyBulk({ color })} />
          </span>
        </div>
      )}

      {/* Pad Utility: COPY / SWAP / CLEAR the selected pad (two-step, Esc cancels) */}
      {performMode === 'drums' && (
        <div className="flex flex-wrap items-center gap-1 text-[11px]" role="group" aria-label="Pad Utility">
          <span className="font-mono text-[10px] text-[#6d788f] uppercase tracking-wider mr-0.5">
            Pad {selectedPadConfig.id}
          </span>
          {(
            [
              { kind: 'copy', label: 'COPY', handler: onCopyPad, title: 'Copy this pad\'s settings onto another pad' },
              { kind: 'swap', label: 'SWAP', handler: onSwapPads, title: 'Swap settings with another pad' },
              { kind: 'clear', label: 'CLEAR', handler: onResetPad, title: 'Reset this pad to its factory default' },
            ] as const
          ).map(({ kind, label, handler, title }) => (
            <button
              key={kind}
              type="button"
              onClick={() => startUtility(kind)}
              aria-pressed={pendingUtility?.kind === kind}
              disabled={!handler}
              title={title}
              className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                pendingUtility?.kind === kind
                  ? 'bg-sky-500 text-slate-950'
                  : 'bg-[#1a1f2b] hover:bg-[#232a3b] text-[#b4bfd3] border border-[#2a3142]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {pendingUtility && performMode === 'drums' && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded border border-sky-500/50 bg-sky-950/40 px-2 py-1 text-[11px] text-sky-100"
        >
          <span className="min-w-0 flex-1">
            {pendingUtility.kind === 'clear' ? (
              <>
                Reset <strong className="font-mono">{pendingUtility.sourcePadId}</strong> to factory default?
              </>
            ) : (
              <>
                Select destination pad to {pendingUtility.kind}{' '}
                <strong className="font-mono">{pendingUtility.sourcePadId} → …</strong>
                <span className="text-sky-300/70"> (any bank)</span>
              </>
            )}
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {pendingUtility.kind === 'clear' && (
              <button
                type="button"
                onClick={confirmClear}
                className="px-2 py-0.5 rounded font-mono text-[10px] font-semibold bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
              >
                Confirm
              </button>
            )}
            <button
              type="button"
              onClick={cancelUtility}
              className="px-2 py-0.5 rounded font-mono text-[10px] bg-[#1a1f2b] hover:bg-[#232a3b] text-[#c7d0e0] border border-[#2a3142] cursor-pointer"
            >
              Cancel <kbd className="text-[9px] text-[#7f8ba1]">Esc</kbd>
            </button>
          </span>
        </div>
      )}

      {eraseActive && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded border border-amber-500/60 bg-amber-950/40 px-2 py-1 text-[11px] text-amber-100"
        >
          <strong className="font-mono text-[10px] font-semibold text-amber-300 tracking-wider shrink-0">
            ● ERASE
          </strong>
          <span className="min-w-0">Hit pads while playing to clear hits · Shift+Click a pad clears its whole track</span>
        </div>
      )}

      {/* Live Loop Toolbar: capture source, loop length and Stop Loops (directly above the grid) */}
      {performMode === 'liveloop' && (
        <div
          data-testid="liveloop-toolbar"
          role="group"
          aria-label="Live Loop Toolbar"
          className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded border border-emerald-500/40 bg-emerald-950/20 px-2 py-1 text-[11px]"
        >
          <div data-testid="liveloop-source" role="group" aria-label="Live Loop Source" className="flex items-center gap-0.5">
            {LIVE_LOOP_SOURCES.map((src) => (
              <button
                key={src.id}
                type="button"
                onClick={() => onLiveLoopSourceChange?.(src.id)}
                aria-pressed={liveLoopSource === src.id}
                className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  liveLoopSource === src.id
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-[#1a1f2b] hover:bg-[#232a3b] text-[#b4bfd3] border border-[#2a3142]'
                }`}
              >
                {src.label}
              </button>
            ))}
          </div>
          <div data-testid="liveloop-bars" role="group" aria-label="Live Loop Length" className="flex items-center gap-0.5">
            {LIVE_LOOP_BAR_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onLiveLoopBarsChange?.(opt.id)}
                aria-pressed={liveLoopBars === opt.id}
                className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  liveLoopBars === opt.id
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-[#1a1f2b] hover:bg-[#232a3b] text-[#b4bfd3] border border-[#2a3142]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div data-testid="liveloop-rec-mode" role="group" aria-label="Live Loop Record Mode" className="flex items-center gap-0.5">
            {LIVE_LOOP_REC_MODES.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onLiveLoopRecModeChange?.(opt.id)}
                aria-pressed={liveLoopRecMode === opt.id}
                title={
                  opt.id === 'overdub'
                    ? 'Tapping a playing loop layers a new pass on top of it'
                    : 'Tapping a playing loop stops it'
                }
                className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  liveLoopRecMode === opt.id
                    ? 'bg-red-500 text-slate-950'
                    : 'bg-[#1a1f2b] hover:bg-[#232a3b] text-[#b4bfd3] border border-[#2a3142]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            data-testid="liveloop-undo-btn"
            onClick={() => onUndoLiveLoopOverdub?.(selectedPadId)}
            disabled={!onUndoLiveLoopOverdub || !canUndoLiveLoopOverdub}
            title="Undo the last overdub on the selected pad"
            className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer bg-[#1a1f2b] hover:bg-[#232a3b] text-[#b4bfd3] border border-[#2a3142] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Undo Ovd
          </button>
          <button
            type="button"
            data-testid="liveloop-clear-btn"
            onClick={() => onClearLiveLoopPad?.(selectedPadId)}
            disabled={!onClearLiveLoopPad || selectedPadConfig.triggerMode !== 'loop'}
            title="Clear the loop on the selected pad"
            className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer bg-[#1a1f2b] hover:bg-[#232a3b] text-[#b4bfd3] border border-[#2a3142] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Clear Pad
          </button>
          <div className="flex items-center gap-1">
            <label htmlFor="liveloop-pump" className="font-mono text-[10px] text-[#b4bfd3] whitespace-nowrap">
              4/4 Pump
            </label>
            <input
              id="liveloop-pump"
              data-testid="liveloop-pump"
              type="range"
              min={0}
              max={100}
              step={1}
              value={Math.round(Math.min(1, Math.max(0, sidechainPumpDepth)) * 100)}
              onChange={(e) => onSidechainPumpDepthChange?.(Number(e.target.value) / 100)}
              disabled={!onSidechainPumpDepthChange}
              aria-valuetext={`${Math.round(sidechainPumpDepth * 100)}%`}
              className="studio-slider w-16"
            />
            <span className="font-mono text-[10px] text-amber-300 tabular-nums w-8">
              {Math.round(sidechainPumpDepth * 100)}%
            </span>
          </div>
          <div
            data-testid="liveloop-pump-target"
            role="group"
            aria-label="Pump Target"
            className="flex items-center gap-0.5"
            title="Which buses the 4/4 pump ducks"
          >
            {PUMP_TARGET_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onSidechainPumpTargetChange?.(opt.id)}
                aria-pressed={sidechainPumpTarget === opt.id}
                className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  sidechainPumpTarget === opt.id
                    ? 'bg-sky-400 text-slate-950'
                    : 'bg-[#1a1f2b] hover:bg-[#232a3b] text-[#b4bfd3] border border-[#2a3142]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            data-testid="liveloop-stop-all"
            onClick={onStopAllLiveLoops}
            disabled={!onStopAllLiveLoops || !liveLoopAnyRunning}
            title="Stop every live loop and cancel any capture in progress"
            className="ml-auto px-2 py-0.5 rounded font-mono text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer bg-red-600/25 hover:bg-red-600/40 text-red-100 border border-red-500/50 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Stop Loops ({liveLoopActiveCount})
          </button>
        </div>
      )}

      {/* 4x4 Iconic MPC Tactile Pad Grid (Bottom-Left = Pad 01, Top-Right = Pad 16) */}
      <div
        data-testid="mpc-pad-grid"
        className="touch-surface grid grid-cols-4 gap-2"
      >
        {MPC_PAD_VISUAL_ORDER.map((padIndex) => {
          const pad = pads[padIndex];
          if (!pad) return null;

          const isLiveLoopMode = performMode === 'liveloop';
          const isPadMode = performMode === 'drums' || performMode === 'mute' || isLiveLoopMode;
          const isMuteMode = performMode === 'mute';
          const isLoopPad = pad.triggerMode === 'loop';
          const loopState = liveLoopStates?.[pad.id];
          const loopHasAudio = isLoopPad && !!pad.hasCustomSample;
          // Loop-trigger pads read 'stopped' (not 'empty') outside Live Loop mode, where TAP = REC still applies.
          const loopStatus: LiveLoopPadStatus =
            loopState?.status ?? (loopHasAudio || (isLoopPad && !isLiveLoopMode) ? 'stopped' : 'empty');
          const loopProgress = Math.min(1, Math.max(0, loopState?.progress ?? 0));
          const showLoopVisuals = (isLiveLoopMode || isLoopPad) && isPadMode && loopStatus !== 'empty';
          const isOverdubbing = loopState?.isOverdub === true && (loopStatus === 'armed' || loopStatus === 'recording');
          const loopBadge = showLoopVisuals
            ? isOverdubbing
              ? {
                  text: 'OVD',
                  className:
                    loopStatus === 'recording'
                      ? 'bg-fuchsia-600/40 text-fuchsia-100 animate-pulse'
                      : 'bg-amber-500/30 text-amber-200 animate-pulse',
                }
              : LOOP_BADGE[loopStatus]
            : null;
          const loopProgressColor = showLoopVisuals ? LOOP_PROGRESS_COLOR[loopStatus] : undefined;
          const flashKey = isPadMode ? pad.id : `${performMode}-${padIndex}`;
          const isFlashing = flashingPads.has(flashKey);
          const isSelected = performMode === 'drums' && pad.id === selectedPadId;
          const isUtilitySource = awaitingDestination && pad.id === pendingUtility?.sourcePadId;
          const isUtilityTarget = awaitingDestination && !isUtilitySource;
          const isPaintActive = paintMode && performMode === 'drums' && editModesAvailable;
          const isBulkActive = bulkMode && performMode === 'drums' && editModesAvailable;
          const isBulkSelected = isBulkActive && bulkSelection.has(pad.id);
          const layerCount = pad.layers?.length ?? 0;
          const layerBadge = isPadMode && layerCount >= 2 ? `L${Math.min(layerCount, 4)}` : '';
          const linkBadge = isPadMode && (pad.linkedPadIds?.length ?? 0) > 0 ? 'LNK' : '';
          const submixBadge = isPadMode ? (pad.submix === 'sub1' ? 'S1' : pad.submix === 'sub2' ? 'S2' : '') : '';
          const badges = [layerBadge, linkBadge, submixBadge].filter(Boolean);
          const showFxBadge = isPadMode && (pad.fxEnabled === true || padFxScope === 'all');
          const showZones = performMode === 'drums' && (pad.zoneLayout === 'split' || pad.zoneLayout === 'quad');

          const rim = PAD_RIM_STYLES[pad.color];
          const keyHint = PAD_INDEX_TO_KEY_LABEL[padIndex];

          let primaryLabel = pad.shortLabel;
          // Choke badge reads `CHK<n>` so it is never mistaken for a musical note (C1–C4).
          const chokeBadge = pad.chokeGroup > 0 ? `CHK${pad.chokeGroup}` : '';
          const rootNoteBadge = isPadMode && pad.rootNote ? pad.rootNote : '';
          let secondaryLabel = pad.muted ? 'MUTE' : chokeBadge;

          if (performMode === '16levels') {
            const ov = getSixteenLevelsOverride(
              padIndex,
              sixteenLevelsMode,
              selectedPadConfig.tune,
              0.9,
              selectedPadConfig.filterCutoff
            );
            primaryLabel = selectedPadConfig.shortLabel;
            secondaryLabel = ov.displayValue;
          } else if (performMode === 'chords') {
            const chord = CHORD_PAD_BANK[padIndex];
            primaryLabel = chord.symbol;
            secondaryLabel = chord.label;
          }

          if (isMuteMode) secondaryLabel = chokeBadge;
          if (isLiveLoopMode) {
            secondaryLabel =
              resolveLiveLoopTapAction(loopStatus, loopHasAudio) === 'arm-record' && loopStatus === 'empty'
                ? 'TAP = REC'
                : LIVE_LOOP_STATUS_LABEL[loopStatus];
          }

          const accessibleName = isPaintActive
            ? `Paint Pad ${pad.id} ${paintColor}`
            : isBulkActive
              ? `${isBulkSelected ? 'Deselect' : 'Select'} Pad ${pad.id} ${pad.name}`
              : isMuteMode
            ? `Mute Pad ${pad.id} ${pad.name}, ${pad.muted ? 'muted' : 'live'}`
            : isUtilityTarget
              ? `${pendingUtility?.kind === 'copy' ? 'Copy' : 'Swap'} ${pendingUtility?.sourcePadId} to Pad ${pad.id} ${pad.name}`
              : isLiveLoopMode
                ? `Live Loop Pad ${pad.id} ${LIVE_LOOP_STATUS_LABEL[loopStatus]}`
              : performMode === 'drums'
                ? `Pad ${pad.id} ${pad.name}`
                : performMode === '16levels'
                  ? `16 Levels Pad ${padIndex + 1} ${secondaryLabel}`
                  : `Chord Pad ${padIndex + 1} ${primaryLabel}`;

          const hasThumbnail = isSafeThumbnailDataUrl(pad.thumbnailDataUrl);
          return (
            <button
              key={`${activeBank}-${padIndex}`}
              type="button"
              aria-label={accessibleName}
              data-pad-id={pad.id}
              data-active={isFlashing ? 'true' : 'false'}
              data-muted={pad.muted ? 'true' : 'false'}
              data-loop-status={loopStatus}
              aria-pressed={isMuteMode ? pad.muted : undefined}
              onPointerDown={(e) => {
                if (e.pointerType === 'touch') {
                  e.preventDefault();
                }
                if (awaitingDestination) {
                  e.preventDefault();
                  interceptedPads.current.add(padIndex);
                  completeUtility(pad.id);
                  return;
                }
                if (isMuteMode && onTogglePadMute) {
                  interceptedPads.current.add(padIndex);
                  onTogglePadMute(pad.id);
                  return;
                }
                if (eraseActive && e.shiftKey && performMode === 'drums' && onErasePadTrack) {
                  interceptedPads.current.add(padIndex);
                  onErasePadTrack(pad.id);
                  return;
                }
                if (isPaintActive) {
                  interceptedPads.current.add(padIndex);
                  onBulkUpdatePads?.([pad.id], { color: paintColor });
                  return;
                }
                if (isBulkActive) {
                  interceptedPads.current.add(padIndex);
                  toggleBulkPad(pad.id);
                  return;
                }
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // Ignore synthetic pointer events
                }
                const holders = activePointersByPad.current.get(padIndex) ?? new Set<number>();
                holders.add(e.pointerId);
                activePointersByPad.current.set(padIndex, holders);
                const vel = computePointerVelocity(e);
                if (showZones) {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                  const relY = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
                  const zoneIndex = resolvePadZoneIndex(pad.zoneLayout, relX, relY);
                  if (zoneIndex !== undefined) {
                    onPadDown(padIndex, vel, zoneIndex, e.shiftKey);
                    return;
                  }
                }
                onPadDown(padIndex, vel, undefined, e.shiftKey);
              }}
              onPointerUp={(e) => {
                try {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                } catch {
                  // Ignore synthetic pointer events
                }
                releasePad(padIndex, e.pointerId);
              }}
              onPointerLeave={(e) => {
                if (e.pointerType === 'mouse') releasePad(padIndex, e.pointerId);
              }}
              onPointerCancel={(e) => releasePad(padIndex, e.pointerId)}
              className={`touch-surface relative h-[78px] sm:h-[74px] rounded-md border-2 p-2 flex flex-col justify-between text-left transition-all duration-75 select-none cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-400 ${
                hasThumbnail ? 'isolate overflow-hidden' : ''
              } ${
                isFlashing
                  ? `${rim.active} scale-[0.97]`
                  : showLoopVisuals && (isLiveLoopMode || loopStatus !== 'stopped')
                    ? LIVE_LOOP_STATUS_STYLE[loopStatus]
                  : isUtilitySource
                    ? 'bg-sky-950/50 border-sky-400 ring-1 ring-sky-400/70'
                    : isUtilityTarget
                      ? 'bg-[#1b202c] hover:bg-sky-950/40 border-dashed border-sky-500/60 hover:border-sky-300'
                      : isMuteMode && pad.muted
                        ? 'bg-red-950/45 border-red-600/70 hover:border-red-400'
                        : isBulkSelected
                          ? 'bg-sky-950/50 border-sky-300 ring-2 ring-sky-400/80'
                          : isSelected
                            ? `bg-[#212737] ${rim.selected}`
                            : `bg-[#1b202c] hover:bg-[#222838] ${rim.idle}`
              } ${showLoopVisuals && !isLiveLoopMode && loopStatus === 'stopped' ? 'ring-1 ring-cyan-500/40' : ''} ${
                pad.muted && performMode === 'drums' ? 'opacity-45' : ''
              }`}
            >
              {hasThumbnail && (
                <img
                  src={pad.thumbnailDataUrl}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                  data-testid="pad-thumbnail"
                  className="pointer-events-none absolute inset-0 -z-10 h-full w-full object-cover opacity-25"
                />
              )}
              {loopProgressColor && (
                <span
                  aria-hidden="true"
                  data-testid="liveloop-progress"
                  className={`pointer-events-none absolute left-0 bottom-0 h-1 rounded-b-[4px] transition-[width] duration-100 ease-linear ${loopProgressColor}`}
                  style={{ width: `${(loopProgress * 100).toFixed(1)}%` }}
                />
              )}
              {showZones && (
                <span
                  aria-hidden="true"
                  data-testid="pad-zone-overlay"
                  data-zone-layout={pad.zoneLayout}
                  className="pointer-events-none absolute inset-0 rounded-[4px]"
                >
                  <span className="absolute left-1 right-1 top-1/2 border-t border-dashed border-white/15" />
                  {pad.zoneLayout === 'quad' && (
                    <span className="absolute top-1 bottom-1 left-1/2 border-l border-dashed border-white/15" />
                  )}
                </span>
              )}
              <div className="flex items-center justify-between w-full gap-1">
                <span className="font-mono text-[10px] font-semibold text-[#9aa5ba]">
                  {isPadMode ? pad.id : `P${String(padIndex + 1).padStart(2, '0')}`}
                </span>
                {isMuteMode ? (
                  <span
                    className={`flex items-center gap-1 rounded-sm px-1 font-mono text-[9px] font-bold leading-[14px] tracking-wider shrink-0 ${
                      pad.muted ? 'bg-red-600/25 text-red-200' : 'bg-emerald-600/15 text-emerald-300'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`inline-block w-1.5 h-1.5 rounded-full ${
                        pad.muted
                          ? 'bg-red-500 shadow-[0_0_5px_1px_rgba(239,68,68,0.8)]'
                          : 'bg-emerald-400 shadow-[0_0_5px_1px_rgba(52,211,153,0.6)]'
                      }`}
                    />
                    {pad.muted ? 'MUTED' : 'LIVE'}
                  </span>
                ) : isUtilitySource ? (
                  <span className="font-mono text-[9px] font-bold text-sky-300">SRC</span>
                ) : loopBadge ? (
                  <span
                    data-testid="pad-loop-badge"
                    className={`shrink-0 rounded-sm px-1 font-mono text-[9px] font-bold leading-[14px] tracking-wider ${loopBadge.className}`}
                  >
                    {loopBadge.text}
                  </span>
                ) : (
                  keyFocus === 'pads' &&
                  keyHint && (
                    <span className="font-mono text-[9px] text-[#6d788f] hidden sm:inline">
                      {keyHint}
                    </span>
                  )
                )}
              </div>

              <div className="w-full">
                <div className="text-[11px] font-semibold text-[#eef2f9] leading-tight truncate">
                  {primaryLabel}
                </div>
                {(secondaryLabel || rootNoteBadge || badges.length > 0 || showFxBadge) && (
                  <div className="flex items-center gap-1.5 min-w-0 overflow-hidden whitespace-nowrap font-mono text-[10px] leading-tight mt-0.5">
                    {rootNoteBadge && (
                      <span
                        data-testid="pad-root-note-badge"
                        title={`Keynote ${rootNoteBadge}`}
                        className="shrink-0 font-semibold text-sky-300"
                      >
                        {rootNoteBadge}
                      </span>
                    )}
                    {secondaryLabel && (
                      <span className="min-w-0 truncate text-amber-300/90">{secondaryLabel}</span>
                    )}
                    {showFxBadge && (
                      <span
                        data-testid="pad-fx-badge"
                        title="Routed through Pad FX"
                        className="shrink-0 rounded-sm bg-sky-500/20 px-1 text-[9px] font-bold leading-[13px] text-sky-200/90"
                      >
                        FX
                      </span>
                    )}
                    {badges.map((b) => (
                      <span
                        key={b}
                        data-testid="pad-feature-badge"
                        className="shrink-0 rounded-sm bg-violet-500/25 px-1 text-[9px] font-bold leading-[13px] text-violet-200"
                      >
                        {b}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Footer helper line */}
      <div className="mt-auto flex items-center justify-between text-[11px] text-[#7f8ba1] pt-1 border-t border-[#1e2432] gap-2">
        <span className="truncate">
          {performMode === 'mute' ? (
            <>
              Pad Mute ·{' '}
              <strong className="text-red-300 font-medium">Tap pads to mute / unmute</strong>
            </>
          ) : performMode === 'liveloop' ? (
            <>
              Live Loop ·{' '}
              <strong className="text-emerald-300 font-medium">
                Tap a pad to record · tap again to stop / restart on the bar
              </strong>
            </>
          ) : performMode === 'chords' ? (
            <>
              Chord Mode ·{' '}
              <strong className="text-violet-300 font-medium">
                {chordStepRec ? `Recording Step ${chordStepCursor + 1}` : 'Tap pads to play'}
              </strong>
            </>
          ) : (
            <>
              Selected:{' '}
              <strong className="text-[#dce2ee] font-medium">
                {selectedPadConfig.id} · {selectedPadConfig.name}
              </strong>
            </>
          )}
        </span>
        {performMode === 'chords' ? (
          <button
            type="button"
            onClick={onToggleChordStepRec}
            aria-pressed={chordStepRec}
            className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold shrink-0 cursor-pointer transition-colors ${
              chordStepRec
                ? 'bg-rose-600 text-white'
                : 'bg-violet-600/25 hover:bg-violet-600/40 text-violet-200 border border-violet-500/40'
            }`}
          >
            {chordStepRec ? `Stop Rec (S${chordStepCursor + 1})` : 'Rec to Seq'}
          </button>
        ) : (
          <span className="font-mono shrink-0 ml-2">
            {performMode === '16levels'
              ? `16 Levels (${sixteenLevelsMode})`
              : performMode === 'mute'
                ? `${mutedCount} muted`
                : performMode === 'liveloop'
                  ? `${liveLoopActiveCount} loop${liveLoopActiveCount === 1 ? '' : 's'} active`
                : 'Velocity Pads'}
          </span>
        )}
      </div>
    </section>
  );
};
