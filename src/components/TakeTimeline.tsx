/**
 * Performance Take Timeline View (PR 06).
 *
 * Displays captured Performance Takes on a proportional horizontal bar ruler,
 * lets the user Replay the exact performed route, Rename/Duplicate/Discard takes,
 * export clearly labeled Take WAV vs Plan WAV, and convert lossless whole-block
 * takes to linear Song blocks (or explain why partial-block takes stay in V2).
 */
import type { PadSourceOption as ArrangerPadSource } from '../hooks/useArranger';
import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Copy,
  Download,
  Layers,
  ListMusic,
  Play,
  Square,
  Trash2,
} from 'lucide-react';
import {
  formatBarsCount,
  TICKS_PER_BAR,
  ticksToSeconds,
  type FlowTake,
  type PlaybackSource,
} from '../engine/flow';
import type { PadAccentColor } from '../engine/sequencerLogic';
import type { TimelineSession, TimelineTrack } from '../engine/timeline';
import { ArrangementTimeline } from './ArrangementTimeline';
import { NexusPanel } from './NexusPanel';
import { ArrangerPanel } from './ArrangerPanel';
import { isArrangerEnabled } from '../engine/arranger';
import type { AudioInputDeviceOption, AudioPermissionState } from './AudioTrackCompPanel';

export interface TakeTimelineProps {
  projectBpm: number;
  takes: FlowTake[];
  selectedTakeId: string | null;
  onSelectTake: (takeId: string) => void;
  playbackSource: PlaybackSource;
  isPlaying: boolean;
  /** Current audible global tick during Take playback. */
  takePlayheadTick: number;
  isExportingWav: boolean;
  hasValidFlowPlan: boolean;
  convertNotice: { ok: boolean; message: string } | null;
  onPlayTake: (takeId: string) => void;
  onStopPlayback: () => void;
  onRenameTake: (takeId: string, name: string) => void;
  onDuplicateTake: (takeId: string) => void;
  onDeleteTake: (takeId: string) => void;
  onExportTakeWav: (takeId: string) => void;
  onExportPlanWav: () => void;
  onConvertTakeToSong: (takeId: string) => void;
  /** PR 08, PR 10 & PR 11: Multitrack Arrangement Timeline, Playback & FL Studio Export */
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
  /** PR #12: Audio Tracks, Recording, Latency Calibration, Punch-In & Comping */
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
  /** Epic 4: extract MIDI from an audio track's take lane. */
  onExtractTrackMidi?: (trackId: string, takeId?: string) => void;
  /** Pads with a loaded sample, offered to the AI Arranger as melody sources. */
  arrangerPadSources?: ArrangerPadSource[];
}

const SPAN_BG: Record<PadAccentColor, string> = {
  rose: 'bg-rose-600/35 border-rose-400/75 text-rose-100',
  amber: 'bg-amber-600/35 border-amber-400/75 text-amber-100',
  sky: 'bg-sky-600/35 border-sky-400/75 text-sky-100',
  emerald: 'bg-emerald-600/35 border-emerald-400/75 text-emerald-100',
  violet: 'bg-violet-600/35 border-violet-400/75 text-violet-100',
};

export const TakeTimeline: React.FC<TakeTimelineProps> = ({
  projectBpm,
  takes,
  selectedTakeId,
  onSelectTake,
  playbackSource,
  isPlaying,
  takePlayheadTick,
  isExportingWav,
  hasValidFlowPlan,
  convertNotice,
  onPlayTake,
  onStopPlayback,
  onRenameTake,
  onDuplicateTake,
  onDeleteTake,
  onExportTakeWav,
  onExportPlanWav,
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
}) => {
  const activeTake = takes.find((t) => t.id === selectedTakeId) ?? takes[takes.length - 1] ?? null;
  const [nameDraft, setNameDraft] = useState(activeTake?.name ?? '');
  const [mode, setMode] = useState<'spans' | 'multitrack'>(() =>
    takes.length === 0 && timelineSession ? 'multitrack' : 'spans'
  );

  useEffect(() => {
    setNameDraft(activeTake?.name ?? '');
  }, [activeTake?.id, activeTake?.name]);

  const modeHeader = (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md border border-[#212736] bg-[#0e121b]">
      <div
        role="group"
        aria-label="Timeline Mode"
        className="flex items-center bg-[#090c12] border border-[#222836] rounded p-0.5 text-[11px]"
      >
        <button
          type="button"
          data-testid="timeline-mode-spans"
          aria-pressed={mode === 'spans'}
          onClick={() => setMode('spans')}
          className={`px-2.5 py-1 rounded font-semibold cursor-pointer transition-colors ${
            mode === 'spans'
              ? 'bg-violet-500 text-slate-950'
              : 'text-[#9aa5ba] hover:text-white'
          }`}
        >
          Route Takes ({takes.length})
        </button>
        <button
          type="button"
          data-testid="timeline-mode-multitrack"
          aria-pressed={mode === 'multitrack'}
          onClick={() => {
            if (!timelineSession && hasValidFlowPlan) {
              onBuildTimelineFromPlan();
            }
            setMode('multitrack');
          }}
          className={`px-2.5 py-1 rounded font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
            mode === 'multitrack'
              ? 'bg-amber-500 text-slate-950'
              : 'text-[#9aa5ba] hover:text-white'
          }`}
        >
          <Layers className="w-3 h-3" />
          <span>Multitrack Arrangement</span>
        </button>
      </div>

      {mode !== 'multitrack' && (
        <button
          type="button"
          data-testid="take-fl-export-btn"
          onClick={onOpenFlStudioExport}
          disabled={!hasValidFlowPlan && !timelineSession && takes.length === 0}
          className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>FL Studio Export</span>
        </button>
      )}
      <NexusPanel
        bpm={projectBpm}
        session={timelineSession}
        locked={isPlaying || isOverdubRecording || !!isAudioRecording}
        onCommit={(next) => {
          onUpdateTimelineSession(next);
          setMode('multitrack');
        }}
      />
      {isArrangerEnabled() && (
        <ArrangerPanel
          padSources={arrangerPadSources}
          bpm={projectBpm}
          session={timelineSession}
          locked={isPlaying || isOverdubRecording || !!isAudioRecording}
          onCommit={(next) => {
            onUpdateTimelineSession(next);
            setMode('multitrack');
          }}
        />
      )}
    </div>
  );

  if (mode === 'multitrack') {
    return (
      <div className="flex-1 flex flex-col gap-2.5 overflow-y-auto" data-testid="timeline-multitrack-view">
        {modeHeader}
        <ArrangementTimeline
          session={timelineSession}
          playheadTick={timelinePlayheadTick}
          isPlaying={isPlaying}
          isTimelinePlaying={isPlaying && playbackSource === 'timeline'}
          isTimelinePaused={isTimelinePaused}
          isOverdubRecording={isOverdubRecording}
          onUpdateSession={onUpdateTimelineSession}
          onUpdateTrack={onUpdateTimelineTrack}
          onPlayPauseTimeline={onPlayPauseTimeline}
          onStopTimeline={onStopTimeline}
          onBuildFromPlan={onBuildTimelineFromPlan}
          onBuildFromActiveTake={onBuildTimelineFromActiveTake}
          hasActiveTake={!!activeTake}
          onSeekTick={onSeekTimelineTick}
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
        />
      </div>
    );
  }

  if (takes.length === 0 || !activeTake) {
    return (
      <div className="flex-1 flex flex-col gap-2.5">
        {modeHeader}
        <div
          data-testid="take-timeline-empty"
          className="flex-1 flex flex-col items-center justify-center gap-3 rounded-md border border-[#212736] bg-[#0a0d14] p-6 text-center"
        >
          <h3 className="text-sm font-semibold text-white">No Performance Takes Captured Yet</h3>
          <p className="text-xs text-[#8d98ae] max-w-md">
            Open the <strong>Scenes</strong> or <strong>Flow</strong> tab, enable <strong>Capture Route</strong>, and press <strong>Play Flow</strong> — or switch to <strong>Multitrack Arrangement</strong> to edit clips and record MIDI overdubs directly from your Flow Plan.
          </p>
          {hasValidFlowPlan && (
            <button
              type="button"
              data-testid="empty-open-multitrack-btn"
              onClick={() => {
                onBuildTimelineFromPlan();
                setMode('multitrack');
              }}
              className="px-3 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Open Flow Plan in Multitrack</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  const totalTicks = Math.max(1, activeTake.endTick - activeTake.startTick);
  const totalBarsFloat = totalTicks / TICKS_PER_BAR;
  const wholeBars = Math.max(1, Math.ceil(totalBarsFloat));
  const durationSec = Number(ticksToSeconds(totalTicks, activeTake.bpm).toFixed(1));
  const takePlaying = isPlaying && playbackSource === 'take';
  const playheadPct = takePlaying
    ? Math.max(0, Math.min(100, ((takePlayheadTick - activeTake.startTick) / totalTicks) * 100))
    : 0;

  return (
    <div
      data-testid="take-timeline"
      className="flex-1 flex flex-col gap-3 rounded-md border border-[#212736] bg-[#0a0d14] p-3 overflow-y-auto"
    >
      {modeHeader}
      {/* Top Toolbar: Take Selector, Rename, Duplicate, Discard */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1c2230]">
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="Select Performance Take"
            data-testid="take-selector"
            value={activeTake.id}
            onChange={(e) => onSelectTake(e.target.value)}
            className="bg-[#121723] border border-[#2a3348] rounded px-2 py-1.5 text-xs text-white focus:outline-none focus:border-teal-400 cursor-pointer max-w-[220px]"
          >
            {takes.map((t, idx) => (
              <option key={t.id} value={t.id}>
                #{idx + 1} · {t.name} ({formatBarsCount(t.endTick - t.startTick)})
              </option>
            ))}
          </select>

          <input
            type="text"
            aria-label="Rename selected take"
            data-testid="take-rename-input"
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={() => {
              if (nameDraft.trim() && nameDraft.trim() !== activeTake.name) {
                onRenameTake(activeTake.id, nameDraft);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              }
            }}
            className="bg-[#0e121c] border border-[#252e42] rounded px-2 py-1 text-xs text-[#e5ebf5] w-44 focus:outline-none focus:border-amber-400"
          />

          <button
            type="button"
            title="Duplicate take"
            onClick={() => onDuplicateTake(activeTake.id)}
            className="px-2 py-1.5 rounded bg-[#181e2c] hover:bg-[#232c40] border border-[#2a3348] text-[#cbd5e1] text-xs flex items-center gap-1 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Duplicate</span>
          </button>

          <button
            type="button"
            title="Discard take"
            onClick={() => onDeleteTake(activeTake.id)}
            className="px-2 py-1.5 rounded bg-[#181e2c] hover:bg-rose-950/70 border border-[#2a3348] hover:border-rose-500/50 text-[#cbd5e1] hover:text-rose-200 text-xs flex items-center gap-1 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Discard</span>
          </button>
        </div>

        {/* Replay & Export Buttons */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="replay-take-btn"
            onClick={() => (takePlaying ? onStopPlayback() : onPlayTake(activeTake.id))}
            className={`px-3 py-1.5 rounded text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
              takePlaying
                ? 'bg-rose-600 hover:bg-rose-500 text-white'
                : 'bg-violet-600 hover:bg-violet-500 text-white'
            }`}
          >
            {takePlaying ? (
              <>
                <Square className="w-3 h-3 fill-current" />
                <span>Stop Take</span>
              </>
            ) : (
              <>
                <Play className="w-3 h-3 fill-current" />
                <span>Replay Take</span>
              </>
            )}
          </button>

          <button
            type="button"
            data-testid="edit-take-multitrack-btn"
            onClick={() => {
              onBuildTimelineFromActiveTake();
              setMode('multitrack');
            }}
            className="px-2.5 py-1.5 rounded bg-amber-600/25 hover:bg-amber-600/40 border border-amber-500/50 text-amber-200 text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Edit in Multitrack</span>
          </button>

          <button
            type="button"
            data-testid="export-take-wav-btn"
            onClick={() => onExportTakeWav(activeTake.id)}
            disabled={isExportingWav}
            className="px-2.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isExportingWav ? 'Rendering...' : 'Export Take WAV'}</span>
          </button>

          <button
            type="button"
            onClick={onExportPlanWav}
            disabled={isExportingWav || !hasValidFlowPlan}
            title="Export the full planned Flow arrangement instead of this Take"
            className="px-2.5 py-1.5 rounded bg-[#17212b] hover:bg-[#1f2e3d] disabled:opacity-40 border border-emerald-500/45 text-emerald-200 text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Plan WAV</span>
          </button>

          <button
            type="button"
            data-testid="convert-take-to-song-btn"
            onClick={() => onConvertTakeToSong(activeTake.id)}
            className="px-2.5 py-1.5 rounded bg-[#1a2030] hover:bg-[#242d44] border border-sky-500/40 text-sky-200 text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <ListMusic className="w-3.5 h-3.5" />
            <span>Convert to Song</span>
          </button>
        </div>
      </div>

      {/* Take Metadata Strip */}
      <div
        data-testid="take-summary"
        className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#9aa5ba] px-1"
      >
        <span>
          Length: <strong className="text-white">{formatBarsCount(totalTicks)}</strong> ({durationSec}s @{' '}
          {activeTake.bpm} BPM)
        </span>
        <span>
          {activeTake.spans.length} {activeTake.spans.length === 1 ? 'section span' : 'section spans'} ·{' '}
          Captured {new Date(activeTake.createdAt).toLocaleTimeString()}
        </span>
      </div>

      {convertNotice && (
        <div
          data-testid="convert-take-notice"
          className={`flex items-start gap-2 px-3 py-2 rounded border text-xs ${
            convertNotice.ok
              ? 'bg-emerald-950/40 border-emerald-500/50 text-emerald-200'
              : 'bg-amber-950/40 border-amber-500/50 text-amber-200'
          }`}
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{convertNotice.message}</span>
        </div>
      )}

      {/* Proportional Horizontal Bar Ruler & Section Spans Track */}
      <div className="rounded-md border border-[#1f2636] bg-[#07090f] p-3 overflow-x-auto">
        <div
          className="relative"
          style={{ minWidth: `${Math.max(540, wholeBars * 48)}px` }}
        >
          {/* Bar Ruler */}
          <div className="relative h-6 border-b border-[#1f2636] mb-2">
            {Array.from({ length: wholeBars }, (_, bIdx) => {
              const leftPct = ((bIdx * TICKS_PER_BAR) / totalTicks) * 100;
              if (leftPct > 100) return null;
              return (
                <div
                  key={bIdx}
                  className="absolute top-0 bottom-0 border-l border-[#263046] pl-1 font-mono text-[10px] text-[#7c88a1]"
                  style={{ left: `${leftPct}%` }}
                >
                  {bIdx + 1}
                </div>
              );
            })}
          </div>

          {/* Proportional Section Spans */}
          <div className="relative h-20 rounded bg-[#0c101a] border border-[#192030]">
            {activeTake.spans.map((span) => {
              const leftPct = ((span.startTick - activeTake.startTick) / totalTicks) * 100;
              const widthPct = ((span.endTick - span.startTick) / totalTicks) * 100;
              const startBar = Number(((span.startTick - activeTake.startTick) / TICKS_PER_BAR + 1).toFixed(2));
              const durLabel = formatBarsCount(span.endTick - span.startTick);
              const reasonLabel =
                span.reason === 'manualLaunch'
                  ? 'Manual launch'
                  : span.reason === 'countedReturn'
                    ? 'Counted return'
                    : span.reason === 'alternateExit'
                      ? 'Alternate exit'
                      : span.reason === 'holdRepeat'
                        ? 'Hold repeat'
                        : span.reason === 'localRepeat'
                          ? 'Local repeat'
                          : span.reason === 'start'
                            ? 'Start'
                            : 'Next';
              return (
                <div
                  key={span.id}
                  data-testid={`take-span-${span.id}`}
                  title={`${span.sceneName} · Start Bar ${startBar} · ${durLabel} (${reasonLabel})`}
                  className={`absolute top-1.5 bottom-1.5 rounded border px-2 py-1 flex flex-col justify-between overflow-hidden ${SPAN_BG[span.color]}`}
                  style={{
                    left: `${leftPct}%`,
                    width: `calc(${widthPct}% - 2px)`,
                  }}
                >
                  <span className="text-xs font-semibold truncate leading-tight">{span.sceneName}</span>
                  <span className="font-mono text-[10px] opacity-85 truncate">
                    {durLabel} · {reasonLabel}
                  </span>
                </div>
              );
            })}

            {/* Live Playhead */}
            {takePlaying && (
              <div
                data-testid="take-playhead"
                className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)] pointer-events-none z-20"
                style={{ left: `${playheadPct}%` }}
              />
            )}
          </div>
        </div>
      </div>

      {/* Span Breakdown Table */}
      <div className="rounded-md border border-[#1d2333] bg-[#0c1019] p-2.5">
        <div className="font-mono text-[10px] uppercase tracking-wider text-[#7f8ba3] mb-1.5">
          Performed Route Breakdown
        </div>
        <div className="flex flex-col gap-1">
          {activeTake.spans.map((span, idx) => {
            const startBar = Number(((span.startTick - activeTake.startTick) / TICKS_PER_BAR + 1).toFixed(2));
            const endBar = Number(((span.endTick - activeTake.startTick) / TICKS_PER_BAR + 1).toFixed(2));
            const reasonLabel =
              span.reason === 'manualLaunch'
                ? 'Manual launch'
                : span.reason === 'countedReturn'
                  ? 'Counted return'
                  : span.reason === 'alternateExit'
                    ? 'Alternate exit'
                    : span.reason === 'holdRepeat'
                      ? 'Hold repeat'
                      : span.reason === 'localRepeat'
                        ? 'Local repeat'
                        : span.reason === 'start'
                          ? 'Start'
                          : 'Next';
            return (
              <div
                key={span.id}
                className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 rounded bg-[#111623] font-mono text-[11px]"
              >
                <div className="flex items-center gap-2">
                  <span className="text-[#6d7990]">{String(idx + 1).padStart(2, '0')}</span>
                  <span className="font-sans font-semibold text-[#e5ebf5]">{span.sceneName}</span>
                </div>
                <div className="flex items-center gap-3 text-[#8d98ae]">
                  <span>
                    Bar {startBar} → {endBar}
                  </span>
                  <span className="text-amber-300">{formatBarsCount(span.endTick - span.startTick)}</span>
                  <span className="text-[10px] text-[#8d98ae]">{reasonLabel}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
