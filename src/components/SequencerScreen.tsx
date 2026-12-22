import { instrumentName } from '../engine/harmony/instruments';
import { BUNDLED_INSTRUMENT_WAMS } from '../engine/wam/bundled/manifest';
import type { PadSourceOption as ArrangerPadSource } from '../hooks/useArranger';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Circle,
  CopyPlus,
  Download,
  GitBranch,
  GanttChart,
  Layers,
  ListMusic,
  Merge,
  Play,
  Plus,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  LayoutGrid,
  History,
} from 'lucide-react';
import {
  computeSongTotalBars,
  getStackLengthSteps,
  getStepDurationMs,
  resolveLayerStack,
  type LayerSlot,
  type PadAccentColor,
  type PadConfig,
  type SequencePattern,
  type SongBlock,
} from '../engine/sequencerLogic';
import { LayerChip } from './LayerChip';
import { PlaylistTimelineView } from './PlaylistTimelineView';
import { SceneLauncher } from './SceneLauncher';
import { SongFlowView } from './SongFlowView';
import { TakeTimeline } from './TakeTimeline';
import type { AudioInputDeviceOption, AudioPermissionState } from './AudioTrackCompPanel';
import {
  compileFlowPlan,
  type FlowArrangement,
  type FlowRuntimeState,
  type FlowTake,
  type PlaybackSource,
} from '../engine/flow';
import type { BankBMode } from '../engine/midi/profiles';
import type { TimelineSession, TimelineTrack } from '../engine/timeline';

interface SequencerScreenProps {
  sequences: SequencePattern[];
  activeSeqIndex: number;
  currentStep: number;
  isPlaying: boolean;
  isRecording: boolean;
  selectedPadLabel: string;
  chordStepRec: boolean;
  chordStepCursor: number;
  chordStepAdvance: 1 | 2 | 4;
  exportBars: 1 | 2 | 4;
  isExportingWav: boolean;
  songBlocks: SongBlock[];
  songModePlaying: boolean;
  activeSongBlockIndex: number;
  activeSongRepeat: number;
  bpm: number;
  onToggleChordStepRec: () => void;
  onChordStepAdvanceChange: (advance: 1 | 2 | 4) => void;
  onSelectChordStepCursor: (stepIdx: number) => void;
  onExportBarsChange: (bars: 1 | 2 | 4) => void;
  onExportWav: () => void;
  bankPads: PadConfig[];
  selectedPadId: string;
  resampleMuteSource: boolean;
  onResampleMuteSourceChange: (v: boolean) => void;
  onResampleToPad: (padId: string) => void;
  onExportSongWav: () => void;
  onSelectSequence: (idx: number) => void;
  onCreateBlankSequence: () => void;
  onSetSequenceBars: (bars: 1 | 2 | 4) => void;
  onDoubleSequenceLength: () => void;
  onToggleStep: (trackId: string, stepIdx: number) => void;
  onToggleTrackMute: (trackId: string) => void;
  onAddSelectedPadTrack: () => void;
  onClearPattern: () => void;
  onAuditionTrack: (trackId: string) => void;
  liveLayers: LayerSlot[];
  onToggleLiveLayer: (seqId: string) => void;
  onUpdateLiveLayer: (seqId: string, changes: Partial<Pick<LayerSlot, 'muted' | 'volume'>>) => void;
  onClearLiveLayers: () => void;
  onMergeLayersDown: () => void;
  onToggleSongBlockLayer: (blockId: string, seqId: string) => void;
  onUpdateSongBlockLayer: (
    blockId: string,
    seqId: string,
    changes: Partial<Pick<LayerSlot, 'muted' | 'volume'>>
  ) => void;
  stackStep: number;
  onReorderSongBlock: (fromIdx: number, toIdx: number) => void;
  onToggleSongPlay: () => void;
  onToggleSongMode: () => void;
  onDuplicateSongBlock: (blockId: string) => void;
  onAddSongBlock: (seqId: string) => void;
  onUpdateSongBlock: (blockId: string, patch: Partial<Pick<SongBlock, 'seqId' | 'repeats'>>) => void;
  onMoveSongBlock: (blockId: string, dir: -1 | 1) => void;
  onRemoveSongBlock: (blockId: string) => void;
  // ── Release 1: Scenes, Branching Flow, & Performance Takes ──
  flowArrangement: FlowArrangement | null;
  flowRuntime: FlowRuntimeState | null;
  playbackSource: PlaybackSource;
  captureRouteArmed: boolean;
  bankBMode: BankBMode;
  takes: FlowTake[];
  selectedTakeId: string | null;
  takePlayheadTick: number;
  takeConvertNotice: { ok: boolean; message: string } | null;
  onLoadNightLine: () => void;
  onLoadFullSongDemo: () => void;
  requestedSubView?: { view: 'grid' | 'playlist' | 'song' | 'scenes' | 'flow' | 'timeline'; nonce: number } | null;
  onUpdateFlowArrangement: (next: FlowArrangement) => void;
  onGroupSongBlocksIntoFlow: () => void;
  onTogglePlayFlow: () => void;
  onLaunchScene: (sceneId: string) => void;
  onLaunchFlowNode: (nodeId: string) => void;
  onToggleFlowHold: () => void;
  onToggleCaptureRoute: () => void;
  onToggleUseAlternateExits: () => void;
  onBankBModeChange: (mode: BankBMode) => void;
  onExportPlanWav: () => void;
  onOpenMidiSettings: () => void;
  onSelectTake: (takeId: string) => void;
  onPlayTake: (takeId: string) => void;
  onStopPlayback: () => void;
  onRenameTake: (takeId: string, name: string) => void;
  onDuplicateTake: (takeId: string) => void;
  onDeleteTake: (takeId: string) => void;
  onExportTakeWav: (takeId: string) => void;
  onConvertTakeToSong: (takeId: string) => void;
  // ── Release 2: Multitrack Arrangement Timeline & FL Studio Export ──
  timelineSession: TimelineSession | null;
  timelinePlayheadTick: number;
  isTimelinePaused: boolean;
  isOverdubRecording: boolean;
  onUpdateTimelineSession: (next: TimelineSession) => void;
  onUpdateTimelineTrack: (trackId: string, patch: Partial<TimelineTrack>) => void;
  onPlayPauseTimeline: () => void;
  onStopTimeline: () => void;
  onBuildTimelineFromPlan: () => void;
  onBuildTimelineFromActiveTake: () => void;
  onSeekTimelineTick: (tick: number) => void;
  onToggleOverdubRecord: () => void;
  onOpenFlStudioExport: () => void;
  // ── Release 3 (PR #12): Audio Tracks, Recording, Latency & Comping ──
  audioDevices?: AudioInputDeviceOption[];
  audioPermission?: AudioPermissionState;
  audioPermissionNotice?: string | null;
  isAudioRecording?: boolean;
  audioRecordingTrackId?: string | null;
  audioInputLevel?: number;
  onRequestMicPermission?: (deviceId?: string) => void;
  onToggleAudioRecord?: (trackId: string) => void;
  onRecordTestTake?: (trackId: string) => void;
  onImportAudioFile?: (trackId: string, file: File) => void;
  onAutoCalibrateLatency?: (trackId: string) => void;
  onLoadDemoLoop?: (trackId: string) => void;
  onFreezeTakeLoop?: (trackId: string, takeId: string) => void;
  onRedetectTakeTransients?: (trackId: string, takeId: string, sensitivity: number) => void;
  onBounceTrackToChop?: (trackId: string) => void;
  /** Epic 4: extract MIDI (Gemini AI / local DSP) from an audio track's take lane. */
  onExtractTrackMidi?: (trackId: string, takeId?: string) => void;
  arrangerPadSources?: ArrangerPadSource[];
  /** PR 3: Assign or clear a WAM 2.0 instrument plugin on a synth / chordProg track. */
  onUpdateTrackInstrument?: (trackId: string, pluginId: string | null) => void;
  /** PR 3: Open the native GUI / knobs modal for a track's active WAM instrument plugin. */
  onOpenTrackInstrumentGui?: (trackId: string, pluginId: string) => void;
}

const STEP_COLOR: Record<PadAccentColor, string> = {
  rose: 'bg-rose-500 border-rose-400',
  amber: 'bg-amber-500 border-amber-400',
  sky: 'bg-sky-500 border-sky-400',
  emerald: 'bg-emerald-500 border-emerald-400',
  violet: 'bg-violet-500 border-violet-400',
};

export const SequencerScreen: React.FC<SequencerScreenProps> = ({
  sequences,
  activeSeqIndex,
  currentStep,
  isPlaying,
  isRecording,
  selectedPadLabel,
  chordStepRec,
  chordStepCursor,
  chordStepAdvance,
  exportBars,
  isExportingWav,
  bankPads,
  selectedPadId,
  resampleMuteSource,
  onResampleMuteSourceChange,
  onResampleToPad,
  songBlocks,
  songModePlaying,
  activeSongBlockIndex,
  activeSongRepeat,
  bpm,
  onToggleChordStepRec,
  onChordStepAdvanceChange,
  onSelectChordStepCursor,
  onExportBarsChange,
  onExportWav,
  onExportSongWav,
  onSelectSequence,
  onCreateBlankSequence,
  onSetSequenceBars,
  onDoubleSequenceLength,
  onToggleStep,
  onToggleTrackMute,
  onAddSelectedPadTrack,
  onClearPattern,
  onAuditionTrack,
  onToggleSongPlay,
  onToggleSongMode,
  onDuplicateSongBlock,
  onAddSongBlock,
  onUpdateSongBlock,
  onMoveSongBlock,
  onRemoveSongBlock,
  liveLayers,
  onToggleLiveLayer,
  onUpdateLiveLayer,
  onClearLiveLayers,
  onMergeLayersDown,
  onToggleSongBlockLayer,
  onUpdateSongBlockLayer,
  stackStep,
  onReorderSongBlock,
  flowArrangement,
  flowRuntime,
  playbackSource,
  captureRouteArmed,
  bankBMode,
  takes,
  selectedTakeId,
  takePlayheadTick,
  takeConvertNotice,
  onLoadNightLine,
  onLoadFullSongDemo,
  requestedSubView,
  onUpdateFlowArrangement,
  onGroupSongBlocksIntoFlow,
  onTogglePlayFlow,
  onLaunchScene,
  onLaunchFlowNode,
  onToggleFlowHold,
  onToggleCaptureRoute,
  onToggleUseAlternateExits,
  onBankBModeChange,
  onExportPlanWav,
  onOpenMidiSettings,
  onSelectTake,
  onPlayTake,
  onStopPlayback,
  onRenameTake,
  onDuplicateTake,
  onDeleteTake,
  onExportTakeWav,
  onConvertTakeToSong,
  timelineSession,
  timelinePlayheadTick,
  isTimelinePaused,
  isOverdubRecording,
  onUpdateTimelineSession,
  onUpdateTimelineTrack,
  onPlayPauseTimeline,
  onStopTimeline,
  onBuildTimelineFromPlan,
  onBuildTimelineFromActiveTake,
  onSeekTimelineTick,
  onToggleOverdubRecord,
  onOpenFlStudioExport,
  audioDevices,
  audioPermission,
  audioPermissionNotice,
  isAudioRecording,
  audioRecordingTrackId,
  audioInputLevel,
  onRequestMicPermission,
  onToggleAudioRecord,
  onRecordTestTake,
  onImportAudioFile,
  onAutoCalibrateLatency,
  onLoadDemoLoop,
  onFreezeTakeLoop,
  onRedetectTakeTransients,
  onBounceTrackToChop,
  onExtractTrackMidi,
  arrangerPadSources,
  onUpdateTrackInstrument,
  onOpenTrackInstrumentGui,
}) => {
  const [subView, setSubView] = useState<'grid' | 'playlist' | 'song' | 'scenes' | 'flow' | 'timeline'>('grid');
  const [viewedBar, setViewedBar] = useState<number>(0);

  useEffect(() => {
    if (requestedSubView) {
      setSubView(requestedSubView.view);
    }
  }, [requestedSubView]);
  const [resamplePadChoice, setResamplePadChoice] = useState<string | null>(null);
  const resamplePadId =
    resamplePadChoice && bankPads.some((p) => p.id === resamplePadChoice)
      ? resamplePadChoice
      : bankPads.some((p) => p.id === selectedPadId)
        ? selectedPadId
        : (bankPads[0]?.id ?? selectedPadId);

  const seq = sequences[activeSeqIndex] ?? sequences[0];
  const harmonySounds = useMemo(() => {
    const names = new Set<string>();
    if (seq.pianoRollTarget !== 'keygroup') {
      for (const note of seq.pianoRollNotes ?? []) {
        if (note.harmonyInstrument) names.add(instrumentName(note.harmonyInstrument));
      }
    }
    for (const track of seq.tracks) {
      if (track.harmonyKit) names.add(instrumentName(track.harmonyKit));
    }
    return [...names].join(' · ');
  }, [seq]);
  const seqSteps = Math.max(16, seq.stepsCount || 16);
  const seqBars = Math.max(1, Math.round(seqSteps / 16)) as 1 | 2 | 4;

  // Clamp viewedBar when switching to a shorter sequence
  useEffect(() => {
    if (viewedBar >= seqBars) {
      setViewedBar(0);
    }
  }, [seqBars, viewedBar]);

  // Follow playhead bar automatically when playing multi-bar sequences
  useEffect(() => {
    if (isPlaying && seqBars > 1) {
      const playBar = Math.floor((currentStep % seqSteps) / 16);
      if (playBar !== viewedBar && playBar < seqBars) {
        setViewedBar(playBar);
      }
    }
  }, [currentStep, isPlaying, seqBars, seqSteps, viewedBar]);

  const barOffset = viewedBar * 16;

  const activeStepTotal = seq.tracks.reduce(
    (sum, t) => sum + t.steps.filter((v) => v > 0).length,
    0
  );
  const chordProgTrack = seq.tracks.find((t) => t.type === 'chordProg');
  const recordedChordsSummary = chordProgTrack
    ? chordProgTrack.steps
        .map((vel, idx) =>
          vel > 0 && chordProgTrack.stepChords?.[idx]
            ? `${idx + 1}:${chordProgTrack.stepChords[idx]!.symbol}`
            : null
        )
        .filter(Boolean)
    : [];

  const liveStack = resolveLayerStack(seq.id, liveLayers, sequences);
  const liveLayerCount = liveStack.length - 1;
  const liveStackBars = Math.max(1, Math.round(getStackLengthSteps(liveStack) / 16));

  const totalSongBars = computeSongTotalBars(songBlocks, sequences);
  const songEstSeconds = Number(
    ((totalSongBars * 16 * getStepDurationMs(bpm, 4)) / 1000).toFixed(1)
  );

  return (
    <div className="flex flex-col gap-2.5 h-full">
      {/* Sequencer Header: Grid / Song Switcher + Core Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#f1f5f9]">
              {subView === 'playlist'
                ? 'Playlist · Arrangement Timeline'
                : subView === 'scenes'
                  ? 'Scenes · Live Performance Launcher'
                  : subView === 'flow'
                    ? 'Song Flow · Arrangement Graph'
                    : subView === 'timeline'
                      ? 'Timeline · Performance Takes'
                      : subView === 'song'
                        ? 'MPC Song Mode · Arranger'
                        : `MPC Grid Sequencer · ${seq.name}`}
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#8894aa] font-mono mt-0.5">
              {subView === 'scenes' || subView === 'flow' || subView === 'timeline' ? (
                <>
                  <span>{flowArrangement?.scenes.length ?? 0} Scenes</span>
                  <span aria-hidden="true">·</span>
                  <span>{takes.length} {takes.length === 1 ? 'Take' : 'Takes'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{bpm} BPM</span>
                </>
              ) : subView !== 'grid' ? (
                <>
                  <span>{songBlocks.length} Blocks</span>
                  <span aria-hidden="true">·</span>
                  <span data-testid="song-total-bars">{totalSongBars} Total Bars</span>
                  <span aria-hidden="true">·</span>
                  <span>~{songEstSeconds}s @ {bpm} BPM</span>
                </>
              ) : (
                <>
                  <span>{seq.tracks.length} Tracks</span>
                  <span aria-hidden="true">·</span>
                  <span data-testid="sequencer-active-steps">{activeStepTotal} Active Steps</span>
                  <span aria-hidden="true">·</span>
                  <span data-testid="sequencer-length-label">
                    {seqBars} {seqBars === 1 ? 'Bar' : 'Bars'} ({seqSteps})
                  </span>
                </>
              )}
            </div>
            {subView === 'grid' && harmonySounds && (
              <p className="mt-1 text-xs text-emerald-300" data-testid="grid-harmony-sounds">
                Harmony Lab · {harmonySounds}
              </p>
            )}
          </div>

          <div
            role="group"
            aria-label="Sequencer Mode"
            className="flex items-center bg-[#0c0f16] border border-[#222836] rounded p-0.5 text-[11px]"
          >
            <button
              type="button"
              onClick={() => setSubView('grid')}
              aria-pressed={subView === 'grid'}
              className={`px-2 py-1 rounded font-semibold cursor-pointer transition-colors ${
                subView === 'grid'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-[#9aa5ba] hover:text-white'
              }`}
            >
              Grid
            </button>
            <button
              type="button"
              onClick={() => setSubView('playlist')}
              aria-pressed={subView === 'playlist'}
              className={`px-2 py-1 rounded font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                subView === 'playlist'
                  ? 'bg-violet-500 text-slate-950'
                  : 'text-[#9aa5ba] hover:text-white'
              }`}
            >
              <GanttChart className="w-3 h-3" />
              <span>Playlist</span>
            </button>
            <button
              type="button"
              onClick={() => setSubView('song')}
              aria-pressed={subView === 'song'}
              className={`px-2 py-1 rounded font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                subView === 'song'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-[#9aa5ba] hover:text-white'
              }`}
            >
              <ListMusic className="w-3 h-3" />
              <span>Song</span>
            </button>
            <button
              type="button"
              data-testid="seq-subview-scenes"
              onClick={() => setSubView('scenes')}
              aria-pressed={subView === 'scenes'}
              className={`px-2 py-1 rounded font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                subView === 'scenes'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-[#9aa5ba] hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3 h-3" />
              <span>Scenes</span>
            </button>
            <button
              type="button"
              data-testid="seq-subview-flow"
              onClick={() => setSubView('flow')}
              aria-pressed={subView === 'flow'}
              className={`px-2 py-1 rounded font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                subView === 'flow'
                  ? 'bg-teal-500 text-slate-950'
                  : 'text-[#9aa5ba] hover:text-white'
              }`}
            >
              <GitBranch className="w-3 h-3" />
              <span>Flow</span>
            </button>
            <button
              type="button"
              data-testid="seq-subview-timeline"
              onClick={() => setSubView('timeline')}
              aria-pressed={subView === 'timeline'}
              className={`px-2 py-1 rounded font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                subView === 'timeline'
                  ? 'bg-rose-500 text-white'
                  : 'text-[#9aa5ba] hover:text-white'
              }`}
            >
              <History className="w-3 h-3" />
              <span>Timeline</span>
              {takes.length > 0 && (
                <span className="font-mono text-[9px] px-1 rounded bg-black/30">{takes.length}</span>
              )}
            </button>
          </div>
        </div>

        {subView === 'grid' ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleChordStepRec}
              aria-pressed={chordStepRec}
              className={`px-2.5 py-1.5 rounded text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                chordStepRec
                  ? 'bg-rose-600 text-white'
                  : 'bg-[#1b202e] hover:bg-[#2a1f36] border border-violet-500/45 text-violet-200'
              }`}
            >
              <Circle className="w-3 h-3 fill-current" />
              <span>{chordStepRec ? `Rec Chords · S${chordStepCursor + 1}` : 'Rec Chords'}</span>
            </button>

            <div className="flex items-center bg-[#0d1018] border border-emerald-500/40 rounded overflow-hidden">
              <select
                aria-label="WAV Export Length"
                value={exportBars}
                onChange={(e) => onExportBarsChange(Number(e.target.value) as 1 | 2 | 4)}
                className="bg-transparent pl-2 pr-2.5 py-1.5 font-mono text-[11px] text-emerald-300 focus:outline-none cursor-pointer"
              >
                <option value={1} className="bg-[#0d1018] text-white">1 Bar</option>
                <option value={2} className="bg-[#0d1018] text-white">2 Bars</option>
                <option value={4} className="bg-[#0d1018] text-white">4 Bars</option>
              </select>
              <button
                type="button"
                onClick={onExportWav}
                disabled={isExportingWav}
                className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isExportingWav ? 'Rendering...' : 'Export WAV'}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 bg-[#0d1018] border border-sky-500/40 rounded px-1.5 py-1 max-w-full">
              <select
                aria-label="Resample target pad"
                value={resamplePadId}
                onChange={(e) => setResamplePadChoice(e.target.value)}
                className="bg-transparent font-mono text-[11px] text-sky-300 focus:outline-none cursor-pointer max-w-[110px]"
              >
                {bankPads.map((p) => (
                  <option key={p.id} value={p.id} className="bg-[#0d1018] text-white">
                    {p.id} {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => onResampleToPad(resamplePadId)}
                disabled={isExportingWav}
                className="px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                Resample → Pad
              </button>
              <label className="flex items-center gap-1 text-[10px] text-sky-200 whitespace-nowrap cursor-pointer">
                <input
                  type="checkbox"
                  checked={resampleMuteSource}
                  onChange={(e) => onResampleMuteSourceChange(e.target.checked)}
                />
                <span>Mute source tracks after resample</span>
              </label>
            </div>

            <button
              type="button"
              onClick={onAddSelectedPadTrack}
              className="px-2.5 py-1.5 rounded bg-[#1b202e] hover:bg-[#252d40] border border-[#2d3548] text-xs font-medium text-[#d4dceb] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-amber-400" />
              <span>Add {selectedPadLabel}</span>
            </button>

            <button
              type="button"
              onClick={onClearPattern}
              className="px-2.5 py-1.5 rounded bg-[#1b202e] hover:bg-rose-950/60 border border-[#2d3548] hover:border-rose-600/50 text-xs font-medium text-[#c3cde0] hover:text-rose-200 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          </div>
        ) : subView === 'playlist' || subView === 'song' ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleSongPlay}
              disabled={songBlocks.length === 0}
              className={`px-3 py-1.5 rounded text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 transition-colors ${
                songModePlaying
                  ? 'bg-rose-600 hover:bg-rose-500 text-white'
                  : 'bg-sky-600 hover:bg-sky-500 text-white'
              }`}
            >
              {songModePlaying ? (
                <>
                  <Square className="w-3 h-3 fill-current" />
                  <span>Stop Song</span>
                </>
              ) : (
                <>
                  <Play className="w-3 h-3 fill-current" />
                  <span>Play Song</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onExportSongWav}
              disabled={isExportingWav || songBlocks.length === 0}
              className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isExportingWav ? 'Rendering Song...' : 'Export Song WAV'}</span>
            </button>
          </div>
        ) : null}
      </div>

      {subView === 'playlist' ? (
        <PlaylistTimelineView
          sequences={sequences}
          songBlocks={songBlocks}
          activeSeqIndex={activeSeqIndex}
          playbackMode={songModePlaying ? 'song' : 'pattern'}
          isPlaying={isPlaying}
          playingBlockIndex={activeSongBlockIndex}
          playingRepeat={activeSongRepeat}
          playingStackStep={stackStep}
          currentStep={currentStep}
          onPlaybackModeChange={(mode) => {
            if ((mode === 'song') !== songModePlaying) onToggleSongMode();
          }}
          onSelectSequence={onSelectSequence}
          onAppendBlock={onAddSongBlock}
          onDuplicateBlock={onDuplicateSongBlock}
          onSetBlockRepeats={(blockId, repeats) => onUpdateSongBlock(blockId, { repeats })}
          onMoveBlock={onReorderSongBlock}
          onRemoveBlock={onRemoveSongBlock}
        />
      ) : subView === 'scenes' ? (
        <SceneLauncher
          sequences={sequences}
          flowArrangement={flowArrangement}
          flowRuntime={flowRuntime}
          playbackSource={playbackSource}
          isPlaying={isPlaying}
          bpm={bpm}
          captureRouteArmed={captureRouteArmed}
          bankBMode={bankBMode}
          isExportingWav={isExportingWav}
          onLoadNightLine={onLoadNightLine}
          onLoadFullSongDemo={onLoadFullSongDemo}
          onTogglePlayFlow={onTogglePlayFlow}
          onLaunchScene={onLaunchScene}
          onToggleHold={onToggleFlowHold}
          onToggleCaptureRoute={onToggleCaptureRoute}
          onToggleUseAlternateExits={onToggleUseAlternateExits}
          onBankBModeChange={onBankBModeChange}
          onEditSceneSequence={(seqId) => {
            const idx = sequences.findIndex((s) => s.id === seqId);
            if (idx >= 0) onSelectSequence(idx);
            setSubView('grid');
          }}
          onExportPlanWav={onExportPlanWav}
          onOpenMidiSettings={onOpenMidiSettings}
        />
      ) : subView === 'timeline' ? (
        <TakeTimeline
          projectBpm={bpm}
          takes={takes}
          selectedTakeId={selectedTakeId}
          onSelectTake={onSelectTake}
          playbackSource={playbackSource}
          isPlaying={isPlaying}
          takePlayheadTick={takePlayheadTick}
          isExportingWav={isExportingWav}
          hasValidFlowPlan={!!(flowArrangement && compileFlowPlan(flowArrangement, sequences).ok)}
          convertNotice={takeConvertNotice}
          onPlayTake={onPlayTake}
          onStopPlayback={onStopPlayback}
          onRenameTake={onRenameTake}
          onDuplicateTake={onDuplicateTake}
          onDeleteTake={onDeleteTake}
          onExportTakeWav={onExportTakeWav}
          onExportPlanWav={onExportPlanWav}
          onConvertTakeToSong={onConvertTakeToSong}
          timelineSession={timelineSession}
          timelinePlayheadTick={timelinePlayheadTick}
          isTimelinePaused={isTimelinePaused}
          isOverdubRecording={isOverdubRecording}
          onUpdateTimelineSession={onUpdateTimelineSession}
          onUpdateTimelineTrack={onUpdateTimelineTrack}
          onPlayPauseTimeline={onPlayPauseTimeline}
          onStopTimeline={onStopTimeline}
          onBuildTimelineFromPlan={onBuildTimelineFromPlan}
          onBuildTimelineFromActiveTake={onBuildTimelineFromActiveTake}
          onSeekTimelineTick={onSeekTimelineTick}
          onToggleOverdubRecord={onToggleOverdubRecord}
          onOpenFlStudioExport={onOpenFlStudioExport}
          audioDevices={audioDevices}
          audioPermission={audioPermission}
          audioPermissionNotice={audioPermissionNotice}
          isAudioRecording={isAudioRecording}
          audioRecordingTrackId={audioRecordingTrackId}
          audioInputLevel={audioInputLevel}
          onRequestMicPermission={onRequestMicPermission}
          onToggleAudioRecord={onToggleAudioRecord}
          onRecordTestTake={onRecordTestTake}
          onImportAudioFile={onImportAudioFile}
          onAutoCalibrateLatency={onAutoCalibrateLatency}
          onLoadDemoLoop={onLoadDemoLoop}
          onFreezeTakeLoop={onFreezeTakeLoop}
          onRedetectTakeTransients={onRedetectTakeTransients}
          onBounceTrackToChop={onBounceTrackToChop}
          onExtractTrackMidi={onExtractTrackMidi}
          arrangerPadSources={arrangerPadSources}
        />
      ) : subView === 'flow' ? (
        <SongFlowView
          sequences={sequences}
          activeSeqIndex={activeSeqIndex}
          songBlocks={songBlocks}
          liveLayers={liveLayers}
          isPlaying={isPlaying}
          songModePlaying={songModePlaying}
          activeSongBlockIndex={activeSongBlockIndex}
          activeSongRepeat={activeSongRepeat}
          stackStep={stackStep}
          bpm={bpm}
          onOpenSequence={(idx) => {
            if (!songModePlaying) onSelectSequence(idx);
            setSubView('grid');
          }}
          onAddSongBlock={onAddSongBlock}
          onReorderSongBlock={onReorderSongBlock}
          onUpdateSongBlock={onUpdateSongBlock}
          onRemoveSongBlock={onRemoveSongBlock}
          onToggleSongBlockLayer={onToggleSongBlockLayer}
          onUpdateSongBlockLayer={onUpdateSongBlockLayer}
          onToggleLiveLayer={onToggleLiveLayer}
          onUpdateLiveLayer={onUpdateLiveLayer}
          flowArrangement={flowArrangement}
          flowRuntime={flowRuntime}
          playbackSource={playbackSource}
          captureRouteArmed={captureRouteArmed}
          isExportingWav={isExportingWav}
          onUpdateFlowArrangement={onUpdateFlowArrangement}
          onLoadNightLine={onLoadNightLine}
          onLoadFullSongDemo={onLoadFullSongDemo}
          onGroupSongBlocksIntoFlow={onGroupSongBlocksIntoFlow}
          onTogglePlayFlow={onTogglePlayFlow}
          onLaunchFlowNode={onLaunchFlowNode}
          onToggleFlowHold={onToggleFlowHold}
          onToggleCaptureRoute={onToggleCaptureRoute}
          onToggleUseAlternateExits={onToggleUseAlternateExits}
          onExportPlanWav={onExportPlanWav}
        />
      ) : subView === 'song' ? (
        /* MPC Song Mode Arranger View */
        <div className="flex-1 flex flex-col gap-2.5 rounded-md border border-[#212736] bg-[#0a0d14] p-3 overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1c2230]">
            <p className="text-xs text-[#9aa5ba]">
              Chain your sequences into a full beat arrangement (Intro → Verse → Hook) and bounce the whole Song to WAV. Layer extra sequences on any block to stack drums, bass and chords.
            </p>
            <button
              type="button"
              onClick={() => onAddSongBlock(seq.id)}
              className="px-2.5 py-1 rounded bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/45 text-sky-200 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Block</span>
            </button>
          </div>

          {songBlocks.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-xs text-[#7c88a1] py-8">
              No sequence blocks yet. Click “Add Block” to start building your Song arrangement.
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {songBlocks.map((blk, idx) => {
                const blockStack = resolveLayerStack(blk.seqId, blk.layers, sequences);
                const seqBarsCount = Math.max(1, Math.round(getStackLengthSteps(blockStack) / 16));
                const blockLayerCount = Math.max(0, blockStack.length - 1);
                const isActiveBlock = songModePlaying && activeSongBlockIndex === idx;

                return (
                  <div
                    key={blk.id}
                    data-testid={`song-block-${idx}`}
                    className={`flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded border transition-colors ${
                      isActiveBlock
                        ? 'bg-sky-950/50 border-sky-400/70'
                        : 'bg-[#121622] border-[#21283a]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`font-mono text-[11px] font-bold px-1.5 py-0.5 rounded ${
                          isActiveBlock
                            ? 'bg-sky-500 text-slate-950'
                            : 'bg-[#1c2233] text-[#9aa5ba]'
                        }`}
                      >
                        {String(idx + 1).padStart(2, '0')}
                      </span>

                      <select
                        aria-label={`Song Block ${idx + 1} Sequence`}
                        value={blk.seqId}
                        onChange={(e) => onUpdateSongBlock(blk.id, { seqId: e.target.value })}
                        className="bg-[#0b0e15] border border-[#2a3348] rounded px-2 py-1 text-xs text-[#e5ebf5] focus:outline-none focus:border-sky-400 cursor-pointer"
                      >
                        {sequences.map((s, sIdx) => (
                          <option key={s.id} value={s.id}>
                            Seq {sIdx + 1}: {s.name} ({Math.round((s.stepsCount || 16) / 16)}B)
                          </option>
                        ))}
                      </select>

                      <label className="flex items-center gap-1 text-xs font-mono text-[#a6b2c7]">
                        <span>×</span>
                        <select
                          aria-label={`Song Block ${idx + 1} Repeats`}
                          value={blk.repeats}
                          onChange={(e) =>
                            onUpdateSongBlock(blk.id, { repeats: Number(e.target.value) })
                          }
                          className="bg-[#0b0e15] border border-[#2a3348] rounded px-1.5 py-1 text-xs text-amber-300 focus:outline-none cursor-pointer"
                        >
                          {[1, 2, 3, 4, 6, 8].map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      </label>

                      <span className="font-mono text-[11px] text-[#7f8ba3] hidden sm:inline">
                        {seqBarsCount * blk.repeats} {seqBarsCount * blk.repeats === 1 ? 'bar' : 'bars'}
                        {blockLayerCount > 0 ? ` · +${blockLayerCount} layer${blockLayerCount > 1 ? 's' : ''}` : ''}
                        {isActiveBlock ? ` · Pass ${activeSongRepeat + 1}/${blk.repeats}` : ''}
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Move block ${idx + 1} up`}
                        disabled={idx === 0}
                        onClick={() => onMoveSongBlock(blk.id, -1)}
                        className="p-1 rounded bg-[#1a2030] hover:bg-[#252e44] disabled:opacity-35 text-[#b8c3d8] cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move block ${idx + 1} down`}
                        disabled={idx === songBlocks.length - 1}
                        onClick={() => onMoveSongBlock(blk.id, 1)}
                        className="p-1 rounded bg-[#1a2030] hover:bg-[#252e44] disabled:opacity-35 text-[#b8c3d8] cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove block ${idx + 1}`}
                        onClick={() => onRemoveSongBlock(blk.id)}
                        className="p-1 rounded bg-[#1a2030] hover:bg-rose-950/70 text-[#b8c3d8] hover:text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {sequences.length > 1 && (
                      <div
                        className="basis-full flex flex-wrap items-center gap-1 pt-1"
                        role="group"
                        aria-label={`Song Block ${idx + 1} Layers`}
                      >
                        <span className="flex items-center gap-1 text-[10px] font-mono uppercase tracking-wide text-teal-300/80 mr-0.5">
                          <Layers className="w-3 h-3" />
                          Layers
                        </span>
                        {sequences.map((s, sIdx) => {
                          if (s.id === blk.seqId) return null;
                          return (
                            <LayerChip
                              key={s.id}
                              label={`Seq ${sIdx + 1}`}
                              title={`Play "${s.name}" together with this block`}
                              slot={blk.layers?.find((l) => l.seqId === s.id)}
                              onToggle={() => onToggleSongBlockLayer(blk.id, s.id)}
                              onUpdate={(changes) => onUpdateSongBlockLayer(blk.id, s.id, changes)}
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* MPC Multi-Bar Grid Sequencer View */
        <>
          {/* Sequence Tabs + Multi-Bar Length & Double x2 Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {sequences.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onSelectSequence(idx)}
                  aria-pressed={idx === activeSeqIndex}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    idx === activeSeqIndex
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'bg-[#0e1119] hover:bg-[#191f2d] text-[#9aa5ba] border border-[#222836]'
                  }`}
                >
                  Seq {idx + 1}: {s.name}
                  {idx !== activeSeqIndex &&
                    liveLayers.some((l) => l.seqId === s.id && !l.muted) && (
                      <Layers className="inline w-3 h-3 ml-1 text-teal-300" aria-label="layered" />
                    )}
                </button>
              ))}
              <button
                type="button"
                onClick={onCreateBlankSequence}
                title="Create a fresh blank Hip-Hop beat sequence"
                className="px-2 py-1 rounded text-xs font-medium bg-[#141926] hover:bg-[#1f273a] border border-dashed border-[#34405a] text-[#a7b3c9] hover:text-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>New Seq</span>
              </button>
            </div>

            {/* Bar Length Selector + MPC Double Length (x2) */}
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                role="group"
                aria-label="Sequence Bar Length"
                className="flex items-center bg-[#0d1018] border border-[#232a3b] rounded p-0.5 text-[11px] font-mono"
              >
                {([1, 2, 4] as const).map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => onSetSequenceBars(b)}
                    aria-pressed={seqBars === b}
                    className={`px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                      seqBars === b
                        ? 'bg-sky-500 text-slate-950 font-bold'
                        : 'text-[#8e9ab0] hover:text-white'
                    }`}
                  >
                    {b}B
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={onDoubleSequenceLength}
                disabled={seqBars >= 4}
                title="Duplicate current bars to double sequence length (1→2→4 bars)"
                className="px-2 py-1 rounded bg-[#182030] hover:bg-[#232e44] disabled:opacity-40 border border-sky-500/40 text-sky-200 font-mono text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CopyPlus className="w-3 h-3" />
                <span>×2 Double</span>
              </button>
            </div>
          </div>

          {/* Live Layer Stack: sequences that play together with the one being edited */}
          {sequences.length > 1 && (
            <div
              role="group"
              aria-label="Live Layers"
              data-testid="live-layers"
              className="flex flex-wrap items-center gap-1.5 px-2 py-1.5 rounded border border-teal-500/25 bg-[#0b1214]"
            >
              <span className="flex items-center gap-1 text-[11px] font-semibold text-teal-200 mr-1">
                <Layers className="w-3.5 h-3.5" />
                Layer with:
              </span>
              {sequences.map((s, idx) => {
                if (idx === activeSeqIndex) return null;
                return (
                  <LayerChip
                    key={s.id}
                    label={`Seq ${idx + 1}`}
                    title={`Play "${s.name}" together with ${seq.name}`}
                    slot={liveLayers.find((l) => l.seqId === s.id)}
                    onToggle={() => onToggleLiveLayer(s.id)}
                    onUpdate={(changes) => onUpdateLiveLayer(s.id, changes)}
                  />
                );
              })}
              <div className="flex items-center gap-1 ml-auto">
                {liveLayerCount > 0 && (
                  <span className="font-mono text-[10px] text-teal-300/80" data-testid="live-stack-label">
                    {liveLayerCount + 1} playing · {liveStackBars} {liveStackBars === 1 ? 'bar' : 'bars'} loop
                  </span>
                )}
                <button
                  type="button"
                  onClick={onMergeLayersDown}
                  disabled={liveLayerCount === 0}
                  title="Copy this sequence and its layers into one new sequence"
                  className="px-2 py-1 rounded bg-teal-700/40 hover:bg-teal-600/50 disabled:opacity-40 border border-teal-500/40 text-teal-100 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <Merge className="w-3 h-3" />
                  <span>Merge Down</span>
                </button>
                {liveLayers.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearLiveLayers}
                    className="px-2 py-1 rounded text-[11px] text-[#8e9ab0] hover:text-white cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Multi-Bar Pager + Chord Step-Rec Jump Strip */}
          {(seqBars > 1 || chordStepRec) && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              {seqBars > 1 && (
                <div className="flex items-center gap-1" role="group" aria-label="Edit Sequence Bar">
                  {Array.from({ length: seqBars }, (_, bIdx) => {
                    const isPlayingBar =
                      isPlaying && Math.floor((currentStep % seqSteps) / 16) === bIdx;
                    return (
                      <button
                        key={bIdx}
                        type="button"
                        onClick={() => setViewedBar(bIdx)}
                        aria-pressed={viewedBar === bIdx}
                        className={`px-2.5 py-1 rounded font-mono text-[11px] font-semibold cursor-pointer transition-colors ${
                          viewedBar === bIdx
                            ? 'bg-rose-600 text-white'
                            : isPlayingBar
                              ? 'bg-amber-500/25 border border-amber-400/60 text-amber-200'
                              : 'bg-[#121622] border border-[#232a3b] text-[#9aa5ba] hover:text-white'
                        }`}
                      >
                        Bar {bIdx + 1}
                      </button>
                    );
                  })}
                </div>
              )}

              {chordStepRec && (
                <div className="flex items-center gap-1.5 text-[11px] bg-[#191224] border border-violet-500/40 rounded px-2 py-1 ml-auto">
                  <span className="text-violet-200 font-medium">Step Jump:</span>
                  {(
                    [
                      { v: 4, label: 'Beat (4)' },
                      { v: 2, label: '1/8 (2)' },
                      { v: 1, label: '1/16 (1)' },
                    ] as { v: 1 | 2 | 4; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.v}
                      type="button"
                      onClick={() => onChordStepAdvanceChange(opt.v)}
                      aria-pressed={chordStepAdvance === opt.v}
                      className={`px-1.5 py-0.5 rounded font-mono cursor-pointer ${
                        chordStepAdvance === opt.v
                          ? 'bg-violet-500 text-white font-semibold'
                          : 'text-[#a8b3c7] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Recorded Chord Progression Readout */}
          {(chordStepRec || recordedChordsSummary.length > 0) && (
            <div
              data-testid="chord-prog-readout"
              className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#111322] border border-violet-500/30 text-[11px]"
            >
              <span className="font-mono text-violet-200 truncate">
                {recordedChordsSummary.length > 0
                  ? `Progression: ${recordedChordsSummary.join(' → ')}`
                  : 'Tap any Chord pad on the left to stamp chords onto the sequencer grid (or press Play + Rec for live recording).'}
              </span>
              {chordStepRec && (
                <span className="font-mono text-rose-300 shrink-0">
                  Next Step: {chordStepCursor + 1}
                </span>
              )}
            </div>
          )}

          {/* 16-Step Multi-Track Grid (Displays Active Bar of 1, 2, or 4 Bars) */}
          <div className="flex-1 overflow-x-auto rounded-md border border-[#212736] bg-[#0a0d14] p-2.5">
            <div className="min-w-[540px] flex flex-col gap-1.5">
              {/* Beat Header Row */}
              <div className="grid grid-cols-[176px_repeat(16,minmax(0,1fr))] gap-1 items-center pb-1 border-b border-[#1c2230]">
                <span className="text-[10px] font-mono text-[#6d7890] pl-1">
                  {seqBars > 1 ? `Bar ${viewedBar + 1} / Track` : 'Track / Pad'}
                </span>
                {Array.from({ length: 16 }, (_, localIdx) => {
                  const globalStepIdx = barOffset + localIdx;
                  const isDownbeat = localIdx % 4 === 0;
                  const isPlayhead = isPlaying && currentStep % seqSteps === globalStepIdx;
                  const isChordTarget = chordStepRec && chordStepCursor === globalStepIdx;
                  return (
                    <button
                      key={globalStepIdx}
                      type="button"
                      onClick={() => onSelectChordStepCursor(globalStepIdx)}
                      title={`Set chord step cursor to Step ${globalStepIdx + 1}`}
                      className={`text-center font-mono text-[10px] py-0.5 rounded-sm cursor-pointer ${
                        isPlayhead
                          ? 'bg-rose-600 text-white font-bold'
                          : isChordTarget
                            ? 'bg-violet-600 text-white font-bold'
                            : isDownbeat
                              ? 'text-amber-300 font-semibold hover:bg-[#192030]'
                              : 'text-[#667289] hover:bg-[#192030]'
                      }`}
                    >
                      {globalStepIdx + 1}
                    </button>
                  );
                })}
              </div>

              {/* Track Rows */}
              {seq.tracks.map((track) => (
                <div
                  key={track.id}
                  className={`grid grid-cols-[176px_repeat(16,minmax(0,1fr))] gap-1 items-center ${
                    track.muted ? 'opacity-45' : ''
                  }`}
                >
                  <div className="flex flex-col gap-0.5 pr-1 min-w-0">
                    <div className="flex items-center gap-1 min-w-0">
                      <button
                        type="button"
                        onClick={() => onToggleTrackMute(track.id)}
                        aria-label={`${track.muted ? 'Unmute' : 'Mute'} ${track.label}`}
                        className="p-1 rounded text-[#8c97ad] hover:text-white hover:bg-[#1a2030] shrink-0 cursor-pointer"
                      >
                        {track.muted ? (
                          <VolumeX className="w-3.5 h-3.5 text-rose-400" />
                        ) : (
                          <Volume2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onAuditionTrack(track.id)}
                        className={`text-left text-xs font-medium truncate cursor-pointer ${
                          track.type === 'chordProg'
                            ? 'text-violet-300 hover:text-violet-200 font-semibold'
                            : 'text-[#d6deec] hover:text-amber-300'
                        }`}
                        title={`Audition ${track.label}`}
                      >
                        {track.label}
                      </button>
                    </div>
                    {(track.type === 'synth' || track.type === 'chordProg') && onUpdateTrackInstrument && (
                      <div className="flex items-center gap-1 pl-6 min-w-0">
                        <select
                          aria-label={`${track.label} Instrument`}
                          data-testid={`seq-track-instrument-${track.id}`}
                          value={track.instrumentPluginId ?? ''}
                          onChange={(e) =>
                            onUpdateTrackInstrument(track.id, e.target.value || null)
                          }
                          className="min-w-0 flex-1 rounded border border-[#2a3347] bg-[#121726] px-1 py-0.5 font-mono text-[9px] text-amber-200 cursor-pointer"
                        >
                          <option value="">MPC Synth</option>
                          {BUNDLED_INSTRUMENT_WAMS.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name}
                            </option>
                          ))}
                        </select>
                        {track.instrumentPluginId && onOpenTrackInstrumentGui && (
                          <button
                            type="button"
                            data-testid={`seq-track-gui-${track.id}`}
                            aria-label={`Open ${track.label} instrument GUI`}
                            onClick={() => onOpenTrackInstrumentGui(track.id, track.instrumentPluginId!)}
                            className="shrink-0 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9px] text-amber-200 hover:bg-amber-500/30 cursor-pointer"
                          >
                            GUI
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {Array.from({ length: 16 }, (_, localIdx) => {
                    const globalStepIdx = barOffset + localIdx;
                    const vel = track.steps[globalStepIdx] || 0;
                    const isActive = vel > 0;
                    const isPlayhead = isPlaying && currentStep % seqSteps === globalStepIdx;
                    const isBeatStart = localIdx % 4 === 0;
                    const stepChord =
                      track.type === 'chordProg' ? track.stepChords?.[globalStepIdx] : null;
                    const stepTune =
                      track.type === 'pad' ? track.stepTunes?.[globalStepIdx] : null;
                    const hasTuneBadge = isActive && typeof stepTune === 'number';
                    const isChordTarget =
                      track.type === 'chordProg' &&
                      chordStepRec &&
                      chordStepCursor === globalStepIdx;

                    return (
                      <button
                        key={globalStepIdx}
                        type="button"
                        aria-label={
                          stepChord
                            ? `${track.label} step ${globalStepIdx + 1} ${stepChord.symbol}`
                            : hasTuneBadge
                              ? `${track.label} step ${globalStepIdx + 1} ${stepTune! >= 0 ? `+${stepTune}` : stepTune}st`
                              : `${track.label} step ${globalStepIdx + 1}`
                        }
                        title={
                          stepChord
                            ? `Step ${globalStepIdx + 1}: ${stepChord.symbol}`
                            : hasTuneBadge
                              ? `Step ${globalStepIdx + 1}: 16-Levels Pitch ${stepTune! >= 0 ? `+${stepTune}` : stepTune} st`
                              : `Step ${globalStepIdx + 1}`
                        }
                        aria-pressed={isActive}
                        onClick={() => onToggleStep(track.id, globalStepIdx)}
                        className={`h-7 rounded-[3px] border transition-colors cursor-pointer relative overflow-hidden flex items-center justify-center ${
                          isActive
                            ? STEP_COLOR[track.color]
                            : isBeatStart
                              ? 'bg-[#171c29] border-[#293145] hover:border-[#3f4b66]'
                              : 'bg-[#111520] border-[#1e2433] hover:border-[#343f57]'
                        } ${isPlayhead ? 'ring-1 ring-white/90' : isChordTarget ? 'ring-2 ring-rose-400' : ''}`}
                      >
                        {isActive && !stepChord && !hasTuneBadge && (
                          <span
                            className="absolute inset-x-0 bottom-0 bg-black/25 pointer-events-none"
                            style={{ height: `${Math.round((1 - vel) * 100)}%` }}
                          />
                        )}
                        {stepChord && (
                          <span className="font-mono text-[8px] font-bold text-white leading-none truncate px-0.5 z-10">
                            {stepChord.symbol
                              .replace(/maj7#11/i, 'M#11')
                              .replace(/maj/i, 'M')
                              .slice(0, 4)}
                          </span>
                        )}
                        {hasTuneBadge && (
                          <span className="font-mono text-[8px] font-bold text-slate-950 leading-none z-10">
                            {stepTune! >= 0 ? `+${stepTune}` : stepTune}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
