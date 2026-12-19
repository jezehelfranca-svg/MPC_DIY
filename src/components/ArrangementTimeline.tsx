import React, { useMemo, useState } from 'react';
import {
  AudioWaveform,
  Circle,
  Copy,
  Download,
  Headphones,
  Layers,
  Link2,
  Link2Off,
  Mic,
  Music,
  Pause,
  Play,
  Plus,
  Repeat,
  Scissors,
  Sliders,
  Square,
  Trash2,
  VolumeX,
  Wand2,
} from 'lucide-react';
import {
  TICKS_PER_BAR,
  TICKS_PER_QUARTER,
  TICKS_PER_SIXTEENTH,
  ticksToSeconds,
} from '../engine/flow/model';
import { BUNDLED_INSTRUMENT_WAMS } from '../engine/wam/bundled/manifest';
import {
  formatInstrumentPluginValue,
  parseInstrumentPluginValue,
} from '../engine/plugins/wamMidi';
import {
  addAudioTrack,
  addTimelineTrack,
  DEFAULT_RECORDING_LATENCY_MS,
  deleteTimelineClip,
  duplicateTimelineClip,
  editClipNotes,
  formatTimelinePosition,
  moveTimelineClip,
  quantizeTimelineClip,
  resolvePunchWindow,
  resolveTimelineLoopBounds,
  setTimelineLoopRegion,
  setTimelinePunchRange,
  splitTimelineClipAtTick,
  toggleTimelineClipLoop,
  toggleTimelineClipMute,
  trimTimelineClip,
  updateTimelineTrack,
  type ClipEditScope,
  type TimelineClip,
  type TimelineSession,
  type TimelineTrack,
} from '../engine/timeline';
import {
  AudioTrackCompPanel,
  type AudioInputDeviceOption,
  type AudioPermissionState,
} from './AudioTrackCompPanel';
import { INSTRUMENTS, MELODIC_INSTRUMENT_GROUPS } from '../engine/harmony/instruments';
import type { InstrumentId } from '../engine/harmony/types';
import { midiNumberToNoteName } from '../engine/musicTheory';
import { createUniqueId, type PadAccentColor } from '../engine/sequencerLogic';

const CLIP_STYLE: Record<PadAccentColor, string> = {
  rose: 'bg-rose-500/20 border-rose-400/70 text-rose-100',
  amber: 'bg-amber-500/20 border-amber-400/70 text-amber-100',
  sky: 'bg-sky-500/20 border-sky-400/70 text-sky-100',
  emerald: 'bg-emerald-500/20 border-emerald-400/70 text-emerald-100',
  violet: 'bg-violet-500/20 border-violet-400/70 text-violet-100',
};

const MARKER_DOT: Record<PadAccentColor, string> = {
  rose: 'bg-rose-400',
  amber: 'bg-amber-400',
  sky: 'bg-sky-400',
  emerald: 'bg-emerald-400',
  violet: 'bg-violet-400',
};

const DRUM_INSTRUMENTS = INSTRUMENTS.filter((inst) => inst.group === 'drums');
const MELODIC_BY_GROUP = MELODIC_INSTRUMENT_GROUPS.map((g) => ({
  group: g.group,
  label: g.label,
  items: INSTRUMENTS.filter((inst) => inst.group === g.group),
})).filter((g) => g.items.length > 0);

function formatPanLabel(pan: number): string {
  if (Math.abs(pan) < 0.04) return 'C';
  const pct = Math.round(Math.abs(pan) * 100);
  return pan < 0 ? `L${pct}` : `R${pct}`;
}

export interface ArrangementTimelineProps {
  session: TimelineSession | null;
  playheadTick: number;
  isPlaying: boolean;
  isTimelinePlaying: boolean;
  isTimelinePaused: boolean;
  isOverdubRecording: boolean;
  onUpdateSession: (next: TimelineSession) => void;
  onUpdateTrack: (trackId: string, patch: Partial<TimelineTrack>) => void;
  onPlayPauseTimeline: () => void;
  onStopTimeline: () => void;
  onBuildFromPlan: () => void;
  onBuildFromActiveTake: () => void;
  hasActiveTake: boolean;
  onSeekTick: (tick: number) => void;
  onToggleOverdubRecord: () => void;
  onOpenFlStudioExport: () => void;
  /** PR #12 — Audio Tracks, Recording, Latency Calibration, Punch-In & Comping */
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
  /** Epic 5: render one track to a stereo sample and send it to Chop Studio. */
  onBounceTrackToChop?: (trackId: string) => void;
  /** Epic 3: extract a MIDI clip from an audio track's take (defaults to the most recent take). */
  onExtractTrackMidi?: (trackId: string, takeId?: string) => void;
}

export const ArrangementTimeline: React.FC<ArrangementTimelineProps> = ({
  session,
  playheadTick,
  isPlaying,
  isTimelinePlaying,
  isTimelinePaused,
  isOverdubRecording,
  onUpdateSession,
  onUpdateTrack,
  onPlayPauseTimeline,
  onStopTimeline,
  onBuildFromPlan,
  onBuildFromActiveTake,
  hasActiveTake,
  onSeekTick,
  onToggleOverdubRecord,
  onOpenFlStudioExport,
  audioDevices = [],
  audioPermission = 'prompt',
  audioPermissionNotice = null,
  isAudioRecording = false,
  audioRecordingTrackId = null,
  audioInputLevel = 0,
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
}) => {
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [selectedAudioTrackId, setSelectedAudioTrackId] = useState<string | null>(null);
  const [editScope, setEditScope] = useState<ClipEditScope>('copy');
  const [snapGridTicks, setSnapGridTicks] = useState<number>(TICKS_PER_QUARTER);
  const [pxPerBar, setPxPerBar] = useState<number>(28);

  const audioTracks = useMemo(
    () => (session ? session.tracks.filter((t) => t.kind === 'audio') : []),
    [session]
  );

  const activeAudioTrack: TimelineTrack | null = useMemo(() => {
    if (audioTracks.length === 0) return null;
    if (selectedAudioTrackId) {
      const found = audioTracks.find((t) => t.id === selectedAudioTrackId);
      if (found) return found;
    }
    return audioTracks.find((t) => t.takeLanesExpanded !== false) ?? audioTracks[0] ?? null;
  }, [audioTracks, selectedAudioTrackId]);

  const selectedClip: TimelineClip | null = useMemo(() => {
    if (!session) return null;
    if (selectedClipId) {
      const found = session.clips.find((c) => c.id === selectedClipId);
      if (found) return found;
    }
    return session.clips[0] ?? null;
  }, [session, selectedClipId]);

  const selectedTrack: TimelineTrack | null = useMemo(() => {
    if (!session || !selectedClip) return null;
    return session.tracks.find((t) => t.id === selectedClip.trackId) ?? null;
  }, [session, selectedClip]);

  if (!session) {
    return (
      <div
        data-testid="arrangement-timeline-empty"
        className="rounded-lg border border-[#22293b] bg-[#0b0e16] p-6 flex flex-col items-center text-center gap-3"
      >
        <Layers className="w-7 h-7 text-amber-400" />
        <div>
          <h3 className="text-sm font-semibold text-[#edf2fa]">Multitrack Arrangement Timeline</h3>
          <p className="text-xs text-[#8894aa] mt-1 max-w-md">
            Expand your Flow Plan or a captured Take into editable multitrack MIDI clips (Chords, Arp, Bass, Drums) and
            record simultaneous keyboard &amp; pad overdubs.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            data-testid="build-timeline-from-plan-btn"
            onClick={onBuildFromPlan}
            className="px-3 py-1.5 rounded bg-teal-500 hover:bg-teal-400 text-slate-950 text-xs font-semibold cursor-pointer"
          >
            Build from Flow Plan
          </button>
          {hasActiveTake && (
            <button
              type="button"
              data-testid="build-timeline-from-take-btn"
              onClick={onBuildFromActiveTake}
              className="px-3 py-1.5 rounded bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer"
            >
              Build from Active Take
            </button>
          )}
        </div>
      </div>
    );
  }

  const totalBars = Math.max(4, Math.ceil(session.totalTicks / TICKS_PER_BAR));
  const laneWidthPx = Math.max(640, totalBars * pxPerBar);
  const tickToPx = (tick: number) => (tick / Math.max(1, totalBars * TICKS_PER_BAR)) * laneWidthPx;
  const playheadX = tickToPx(playheadTick);
  const totalSec = ticksToSeconds(session.totalTicks, session.bpm);
  const playheadPos = formatTimelinePosition(playheadTick, session.bpm);
  const loopBounds = resolveTimelineLoopBounds(session);
  const loopStartBar = Math.max(1, Math.floor(loopBounds.startTick / TICKS_PER_BAR) + 1);
  const loopEndBar = Math.max(loopStartBar + 1, Math.ceil(loopBounds.endTick / TICKS_PER_BAR) + 1);
  const loopLeftPx = tickToPx(loopBounds.startTick);
  const loopWidthPx = Math.max(8, tickToPx(loopBounds.endTick - loopBounds.startTick));

  const patchTrack = (trackId: string, patch: Partial<TimelineTrack>) => {
    if (onUpdateTrack) {
      onUpdateTrack(trackId, patch);
    } else {
      onUpdateSession(updateTimelineTrack(session, trackId, patch));
    }
  };

  const handleTransposeSelected = (semitones: number) => {
    if (!selectedClip) return;
    onUpdateSession(
      editClipNotes(
        session,
        selectedClip.id,
        (notes) =>
          notes.map((n) => ({
            ...n,
            midi: Math.max(12, Math.min(115, n.midi + semitones)),
          })),
        editScope
      )
    );
  };

  const handleAddAccentNote = () => {
    if (!selectedClip || !selectedTrack) return;
    const baseMidi = selectedTrack.kind === 'drums' ? 36 : selectedTrack.kind === 'bass' ? 45 : 72;
    onUpdateSession(
      editClipNotes(
        session,
        selectedClip.id,
        (notes) => [
          ...notes,
          {
            id: createUniqueId('ed-nt'),
            midi: baseMidi,
            rawStartTick: 0,
            startTick: 0,
            durationTicks: TICKS_PER_QUARTER,
            velocity: 0.9,
            channel: selectedTrack.midiChannel,
          },
        ],
        editScope
      )
    );
  };

  const handleDeleteNote = (noteId: string) => {
    if (!selectedClip) return;
    onUpdateSession(
      editClipNotes(
        session,
        selectedClip.id,
        (notes) => notes.filter((n) => n.id !== noteId),
        editScope
      )
    );
  };

  const handleSplitSelected = () => {
    if (!selectedClip) return;
    const midTick =
      playheadTick > selectedClip.startTick + TICKS_PER_SIXTEENTH &&
      playheadTick < selectedClip.startTick + selectedClip.lengthTicks - TICKS_PER_SIXTEENTH
        ? playheadTick
        : selectedClip.startTick + Math.floor(selectedClip.lengthTicks / 2);
    const res = splitTimelineClipAtTick(session, selectedClip.id, midTick);
    onUpdateSession(res.session);
    if (res.rightClipId) setSelectedClipId(res.rightClipId);
  };

  const handleLoopStartBarChange = (bar1Based: number) => {
    const safeStartBar = Math.max(1, Math.min(totalBars, Math.round(bar1Based) || 1));
    const startTick = (safeStartBar - 1) * TICKS_PER_BAR;
    const minEndTick = Math.min(session.totalTicks, startTick + TICKS_PER_BAR);
    const nextEndTick = Math.max(minEndTick, loopBounds.endTick);
    onUpdateSession(
      setTimelineLoopRegion(session, {
        loopEnabled: session.loopEnabled,
        loopStartTick: startTick,
        loopEndTick: nextEndTick,
      })
    );
  };

  const handleLoopEndBarChange = (bar1BasedExclusive: number) => {
    const safeEndBar = Math.max(loopStartBar + 1, Math.min(totalBars + 1, Math.round(bar1BasedExclusive) || totalBars + 1));
    const endTick = Math.min(session.totalTicks, (safeEndBar - 1) * TICKS_PER_BAR);
    onUpdateSession(
      setTimelineLoopRegion(session, {
        loopEnabled: session.loopEnabled,
        loopStartTick: loopBounds.startTick,
        loopEndTick: Math.max(loopBounds.startTick + TICKS_PER_QUARTER, endTick),
      })
    );
  };

  const punchBounds = resolvePunchWindow(session);
  const punchStartBar = Math.floor(punchBounds.startTick / TICKS_PER_BAR) + 1;
  const punchEndBar = Math.max(punchStartBar + 1, Math.ceil(punchBounds.endTick / TICKS_PER_BAR) + 1);
  const punchLeftPx = tickToPx(punchBounds.startTick);
  const punchWidthPx = Math.max(6, tickToPx(punchBounds.endTick - punchBounds.startTick));

  const handlePunchStartBarChange = (bar1Based: number) => {
    const safeStartBar = Math.max(1, Math.min(totalBars, Math.round(bar1Based) || 1));
    const startTick = (safeStartBar - 1) * TICKS_PER_BAR;
    const minEndTick = Math.min(session.totalTicks, startTick + TICKS_PER_BAR);
    onUpdateSession(
      setTimelinePunchRange(session, {
        enabled: session.punchInEnabled,
        startTick,
        endTick: Math.max(minEndTick, punchBounds.endTick),
      })
    );
  };

  const handlePunchEndBarChange = (bar1BasedExclusive: number) => {
    const safeEndBar = Math.max(punchStartBar + 1, Math.min(totalBars + 1, Math.round(bar1BasedExclusive) || punchStartBar + 4));
    const endTick = Math.min(session.totalTicks, (safeEndBar - 1) * TICKS_PER_BAR);
    onUpdateSession(
      setTimelinePunchRange(session, {
        enabled: session.punchInEnabled,
        startTick: punchBounds.startTick,
        endTick: Math.max(punchBounds.startTick + TICKS_PER_QUARTER, endTick),
      })
    );
  };

  return (
    <div data-testid="arrangement-timeline" className="flex flex-col gap-2.5">
      {/* Row 1: Multitrack Transport, Synchronized Playhead & Loop Region Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0c1019] border border-[#1d2333] rounded-md px-2.5 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="timeline-play-pause-btn"
            aria-pressed={isTimelinePlaying}
            onClick={onPlayPauseTimeline}
            className={`px-3 py-1 rounded text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
              isTimelinePlaying
                ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                : isTimelinePaused
                  ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white'
            }`}
          >
            {isTimelinePlaying ? (
              <>
                <Pause className="w-3.5 h-3.5 fill-current" />
                <span>Pause</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{isTimelinePaused ? 'Resume' : 'Play Timeline'}</span>
              </>
            )}
          </button>

          <button
            type="button"
            data-testid="timeline-stop-btn"
            onClick={onStopTimeline}
            className="px-2.5 py-1 rounded bg-[#161c2a] hover:bg-[#222b40] border border-[#2a3348] text-xs font-semibold text-[#dce4f2] flex items-center gap-1 cursor-pointer"
          >
            <Square className="w-3 h-3 fill-current" />
            <span>Stop</span>
          </button>

          <div
            data-testid="timeline-playhead-readout"
            className="px-2.5 py-1 rounded bg-[#070a10] border border-[#242c40] font-mono text-[11px] tabular-nums flex items-center gap-2"
          >
            <span className={isTimelinePlaying ? 'text-teal-300 font-bold' : isTimelinePaused ? 'text-amber-300 font-bold' : 'text-[#dbe4f5]'}>
              {playheadPos.barBeatLabel}
            </span>
            <span className="text-[#6f7c96]">·</span>
            <span className="text-[#9aa6be]">{playheadPos.timeLabel}</span>
            {isTimelinePaused && (
              <span className="px-1 py-0.2 rounded bg-amber-500/20 text-amber-300 text-[9px] font-bold uppercase">
                Paused
              </span>
            )}
          </div>

          {/* Loop Region Toggle & Bounds */}
          <div className="flex items-center gap-1 bg-[#090c13] border border-[#222a3d] rounded px-1.5 py-0.5">
            <button
              type="button"
              data-testid="timeline-loop-toggle"
              aria-pressed={loopBounds.enabled}
              onClick={() =>
                onUpdateSession(
                  setTimelineLoopRegion(session, {
                    loopEnabled: !loopBounds.enabled,
                    loopStartTick: loopBounds.startTick,
                    loopEndTick: loopBounds.endTick,
                  })
                )
              }
              className={`px-2 py-0.5 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                loopBounds.enabled
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-[#8e9ab0] hover:text-white'
              }`}
            >
              <Repeat className="w-3 h-3" />
              <span>Loop</span>
            </button>
            <label className="flex items-center gap-1 font-mono text-[10px] text-[#8d9ab2] pl-1">
              <span>B</span>
              <input
                type="number"
                aria-label="Loop Start Bar"
                data-testid="timeline-loop-start"
                min={1}
                max={totalBars}
                value={loopStartBar}
                onChange={(e) => handleLoopStartBarChange(Number(e.target.value))}
                className="w-14 bg-[#121726] border border-[#28324a] rounded px-1.5 py-0.5 text-[10px] text-[#eef3fc] text-right tabular-nums"
              />
            </label>
            <span className="text-[10px] text-[#6d7990]">→</span>
            <label className="flex items-center gap-1 font-mono text-[10px] text-[#8d9ab2]">
              <span>B</span>
              <input
                type="number"
                aria-label="Loop End Bar"
                data-testid="timeline-loop-end"
                min={loopStartBar + 1}
                max={totalBars + 1}
                value={loopEndBar}
                onChange={(e) => handleLoopEndBarChange(Number(e.target.value))}
                className="w-14 bg-[#121726] border border-[#28324a] rounded px-1.5 py-0.5 text-[10px] text-[#eef3fc] text-right tabular-nums"
              />
            </label>
          </div>
          {/* Punch-In / Punch-Out Toggle & Bar Range */}
          <div className="flex items-center gap-1 bg-[#090c13] border border-[#222a3d] rounded px-1.5 py-0.5">
            <button
              type="button"
              data-testid="timeline-punch-toggle"
              aria-pressed={punchBounds.enabled}
              onClick={() =>
                onUpdateSession(
                  setTimelinePunchRange(session, {
                    enabled: !punchBounds.enabled,
                    startTick: punchBounds.startTick,
                    endTick: punchBounds.endTick,
                  })
                )
              }
              className={`px-2 py-0.5 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                punchBounds.enabled
                  ? 'bg-rose-600 text-white'
                  : 'text-[#8e9ab0] hover:text-white'
              }`}
            >
              <Mic className="w-3 h-3" />
              <span>Punch</span>
            </button>
            <label className="flex items-center gap-1 font-mono text-[10px] text-[#8d9ab2] pl-0.5">
              <span>B</span>
              <input
                type="number"
                aria-label="Punch-In Start Bar"
                data-testid="timeline-punch-start"
                min={1}
                max={totalBars}
                value={punchStartBar}
                onChange={(e) => handlePunchStartBarChange(Number(e.target.value))}
                className="w-12 bg-[#121726] border border-[#28324a] rounded px-1 py-0.5 text-[10px] text-[#eef3fc] text-right tabular-nums"
              />
            </label>
            <span className="text-[10px] text-[#6d7990]">→</span>
            <label className="flex items-center gap-1 font-mono text-[10px] text-[#8d9ab2]">
              <span>B</span>
              <input
                type="number"
                aria-label="Punch-Out End Bar"
                data-testid="timeline-punch-end"
                min={punchStartBar + 1}
                max={totalBars + 1}
                value={punchEndBar}
                onChange={(e) => handlePunchEndBarChange(Number(e.target.value))}
                className="w-12 bg-[#121726] border border-[#28324a] rounded px-1 py-0.5 text-[10px] text-[#eef3fc] text-right tabular-nums"
              />
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="overdub-midi-record-btn"
            aria-pressed={isOverdubRecording}
            onClick={onToggleOverdubRecord}
            className={`px-2.5 py-1 rounded text-xs font-semibold flex items-center gap-1.5 border cursor-pointer ${
              isOverdubRecording
                ? 'bg-rose-600 text-white border-rose-400 animate-pulse'
                : 'bg-[#171d2b] hover:bg-[#222a3d] border-rose-500/40 text-rose-200'
            }`}
          >
            <Circle className={`w-3 h-3 ${isOverdubRecording ? 'fill-white' : 'fill-rose-400 text-rose-400'}`} />
            <span>{isOverdubRecording ? 'Recording Overdub…' : 'Record MIDI Overdub'}</span>
          </button>

          <button
            type="button"
            data-testid="add-audio-track-btn"
            onClick={() => {
              const res = addAudioTrack(session);
              onUpdateSession(res.session);
              setSelectedAudioTrackId(res.track.id);
            }}
            className="px-2 py-1 rounded bg-violet-600/25 hover:bg-violet-600/40 border border-violet-500/50 text-[11px] font-semibold text-violet-200 flex items-center gap-1 cursor-pointer"
          >
            <AudioWaveform className="w-3 h-3" />
            <span>+ Audio Track</span>
          </button>

          <button
            type="button"
            data-testid="add-timeline-track-btn"
            onClick={() =>
              onUpdateSession(
                addTimelineTrack(session, {
                  name: `MIDI Track ${session.tracks.length + 1}`,
                  kind: 'keys',
                  inputSource: 'keys',
                  instrument: 'keys',
                })
              )
            }
            className="px-2 py-1 rounded bg-[#161c2a] hover:bg-[#21293d] border border-[#2a3348] text-[11px] font-semibold text-[#dce4f2] flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>Add MIDI Track</span>
          </button>

          <button
            type="button"
            onClick={onBuildFromPlan}
            title="Rebuild multitrack timeline from current Flow Plan"
            className="px-2 py-1 rounded bg-[#161c2a] hover:bg-[#21293d] border border-[#2a3348] text-[11px] font-medium text-[#a9b5cc] cursor-pointer"
          >
            Sync Plan
          </button>

          {hasActiveTake && (
            <button
              type="button"
              onClick={onBuildFromActiveTake}
              title="Load active captured Take into multitrack timeline"
              className="px-2 py-1 rounded bg-[#161c2a] hover:bg-[#21293d] border border-[#2a3348] text-[11px] font-medium text-violet-300 cursor-pointer"
            >
              Load Take
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Scope, Snap, Zoom & Export */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#0a0d15] border border-[#1a2030]">
        <div
          data-testid="arrangement-summary"
          className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#9aa6be]"
        >
          <span>
            <strong className="text-[#e6ecf8]">{session.name}</strong> · {session.tracks.length} tracks ·{' '}
            {session.clips.length} clips · {session.sectionMarkers.length} markers
          </span>
          <span className="text-[#5d6880]">|</span>
          <span>
            {totalBars} bars ({totalSec.toFixed(1)}s @ {session.bpm} BPM)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Edit Scope: Copy (Default) vs Linked */}
          <div
            role="group"
            aria-label="Clip Edit Scope"
            className="flex items-center bg-[#090c13] border border-[#242c40] rounded p-0.5 text-[10px]"
          >
            <button
              type="button"
              data-testid="clip-scope-copy"
              aria-pressed={editScope === 'copy'}
              onClick={() => setEditScope('copy')}
              className={`px-2 py-0.5 rounded font-semibold flex items-center gap-1 cursor-pointer ${
                editScope === 'copy' ? 'bg-amber-500 text-slate-950' : 'text-[#8e9ab0] hover:text-white'
              }`}
            >
              <Link2Off className="w-3 h-3" />
              <span>This Copy</span>
            </button>
            <button
              type="button"
              data-testid="clip-scope-linked"
              aria-pressed={editScope === 'linked'}
              onClick={() => setEditScope('linked')}
              className={`px-2 py-0.5 rounded font-semibold flex items-center gap-1 cursor-pointer ${
                editScope === 'linked' ? 'bg-sky-500 text-slate-950' : 'text-[#8e9ab0] hover:text-white'
              }`}
            >
              <Link2 className="w-3 h-3" />
              <span>Linked Source</span>
            </button>
          </div>

          <select
            aria-label="Timeline Snap Grid"
            value={snapGridTicks}
            onChange={(e) => setSnapGridTicks(Number(e.target.value))}
            className="bg-[#121623] border border-[#263046] rounded px-1.5 py-1 text-[11px] font-mono text-[#d0daf0]"
          >
            <option value={TICKS_PER_SIXTEENTH}>Snap 1/16</option>
            <option value={TICKS_PER_QUARTER}>Snap Beat</option>
            <option value={TICKS_PER_BAR}>Snap Bar</option>
            <option value={0}>Snap Off</option>
          </select>

          <select
            aria-label="Timeline Zoom"
            value={pxPerBar}
            onChange={(e) => setPxPerBar(Number(e.target.value))}
            className="bg-[#121623] border border-[#263046] rounded px-1.5 py-1 text-[11px] font-mono text-[#d0daf0]"
          >
            <option value={18}>Zoom Out</option>
            <option value={28}>Zoom Med</option>
            <option value={48}>Zoom In</option>
          </select>

          <button
            type="button"
            data-testid="fl-studio-export-btn"
            onClick={onOpenFlStudioExport}
            className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>FL Studio Export</span>
          </button>
        </div>
      </div>

      {/* Multitrack Grid: Fixed Track Headers + Scrollable Clip Lanes */}
      <div className="rounded-md border border-[#1f2636] bg-[#07090f] flex overflow-hidden">
        {/* Left Track Header Column */}
        <div className="w-[232px] shrink-0 border-r border-[#1f2636] bg-[#0b0e17] flex flex-col">
          {/* Header Spacer matching Marker + Bar Ruler */}
          <div className="h-[46px] border-b border-[#1f2636] px-2.5 flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-wider text-[#73809b] whitespace-nowrap">
            <span>Track / Inst</span>
            <span>R · M · S</span>
          </div>

          {session.tracks.map((track) => {
            const isAudioTrack = track.kind === 'audio';
            const isDrumTrack = track.kind === 'drums' || track.kind === 'pads';
            const takeCount = track.takeLanes?.length ?? 0;
            return (
              <div
                key={track.id}
                data-testid={`timeline-track-header-${track.id}`}
                className={`h-[82px] border-b border-[#171d2c] px-2 py-1.5 flex flex-col justify-between gap-1 ${
                  isAudioTrack && activeAudioTrack?.id === track.id ? 'bg-violet-500/10' : ''
                }`}
              >
                {/* Row 1: Name + Instrument Selector (or Takes Drawer toggle for Audio Track) */}
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${MARKER_DOT[track.color]}`} />
                    <span className="text-[11px] font-semibold text-[#e6ecf8] truncate">{track.name}</span>
                  </div>
                  {isAudioTrack ? (
                    <button
                      type="button"
                      data-testid={`track-takes-toggle-${track.id}`}
                      onClick={() => {
                        setSelectedAudioTrackId(track.id);
                        patchTrack(track.id, { takeLanesExpanded: true });
                      }}
                      className="px-1.5 py-0.5 rounded bg-violet-500/20 hover:bg-violet-500/35 border border-violet-400/50 text-[9px] font-mono text-violet-200 flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <AudioWaveform className="w-2.5 h-2.5" />
                      <span>Takes ({takeCount})</span>
                    </button>
                  ) : (
                    <select
                      aria-label={`${track.name} Instrument`}
                      data-testid={`track-instrument-${track.id}`}
                      value={
                        track.instrumentPluginId
                          ? formatInstrumentPluginValue(track.instrumentPluginId)
                          : track.instrument
                      }
                      onChange={(e) => {
                        const wamId = parseInstrumentPluginValue(e.target.value);
                        if (wamId) {
                          patchTrack(track.id, { instrumentPluginId: wamId });
                        } else {
                          patchTrack(track.id, {
                            instrument: e.target.value as InstrumentId | 'synth' | 'kit',
                            instrumentPluginId: undefined,
                          });
                        }
                      }}
                      className="bg-[#121726] border border-[#263047] rounded px-1 py-0.5 text-[9px] font-mono text-amber-200 max-w-[108px] truncate cursor-pointer"
                    >
                      {isDrumTrack ? (
                        <>
                          <optgroup label="MPC Pads">
                            <option value="kit">MPC Pad Kit</option>
                          </optgroup>
                          <optgroup label="Harmony Drum Kits">
                            {DRUM_INSTRUMENTS.map((inst) => (
                              <option key={inst.id} value={inst.id}>
                                {inst.name}
                              </option>
                            ))}
                          </optgroup>
                        </>
                      ) : (
                        <>
                          <optgroup label="MPC Synth">
                            <option value="synth">MPC Synth</option>
                          </optgroup>
                          <optgroup label="WAM Instruments">
                            {BUNDLED_INSTRUMENT_WAMS.map((w) => (
                              <option key={w.id} value={formatInstrumentPluginValue(w.id)}>
                                {w.name}
                              </option>
                            ))}
                          </optgroup>
                          {MELODIC_BY_GROUP.map((grp) => (
                            <optgroup key={grp.group} label={grp.label}>
                              {grp.items.map((inst) => (
                                <option key={inst.id} value={inst.id}>
                                  {inst.name}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                          <optgroup label="Drum Kits">
                            <option value="kit">MPC Pad Kit</option>
                            {DRUM_INSTRUMENTS.map((inst) => (
                              <option key={inst.id} value={inst.id}>
                                {inst.name}
                              </option>
                            ))}
                          </optgroup>
                        </>
                      )}
                    </select>
                  )}
                </div>

                {/* Row 2: Input Source + Arm / Monitor / Mute / Solo */}
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1">
                    {isAudioTrack ? (
                      <span className="font-mono text-[9px] text-violet-300/90">
                        Mic · {track.latencyOffsetMs ?? DEFAULT_RECORDING_LATENCY_MS}ms
                      </span>
                    ) : (
                      <>
                        <select
                          aria-label={`${track.name} Input Source`}
                          title={`MIDI channel ${track.midiChannel + 1}`}
                          value={track.inputSource}
                          onChange={(e) =>
                            patchTrack(track.id, {
                              inputSource: e.target.value as TimelineTrack['inputSource'],
                            })
                          }
                          className="bg-[#121726] border border-[#252e44] rounded px-1 py-0.5 text-[9px] font-mono text-[#b5c2db] max-w-[56px]"
                        >
                          <option value="keys">Keys</option>
                          <option value="pads">Pads</option>
                          <option value="both">Both</option>
                          <option value="none">Off</option>
                        </select>
                        {!onBounceTrackToChop && (
                          <span className="font-mono text-[9px] text-[#6d7990]">Ch {track.midiChannel + 1}</span>
                        )}
                      </>
                    )}
                    {isAudioTrack && onExtractTrackMidi && takeCount > 0 && (
                      <button
                        type="button"
                        aria-label={`Extract MIDI ${track.name}`}
                        data-testid="extract-midi-track-btn"
                        title="Extract notes from the latest take as a MIDI clip"
                        onClick={() => {
                          const lanes = track.takeLanes ?? [];
                          onExtractTrackMidi(track.id, lanes[lanes.length - 1]?.id);
                        }}
                        className="px-1 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/30 border border-sky-400/40 text-[8px] font-mono text-sky-200 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Extract MIDI
                      </button>
                    )}
                    {onBounceTrackToChop && (
                      <button
                        type="button"
                        aria-label={`Bounce → Chop ${track.name}`}
                        data-testid={`track-bounce-chop-${track.id}`}
                        title="Render this track to a sample and open it in Chop Studio"
                        onClick={() => onBounceTrackToChop(track.id)}
                        className="px-1 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-400/40 text-[8px] font-mono text-emerald-200 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Bounce → Chop
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      aria-label={`Arm ${track.name}`}
                      data-testid={`track-arm-${track.id}`}
                      aria-pressed={track.armed}
                      onClick={() => patchTrack(track.id, { armed: !track.armed })}
                      className={`w-5 h-5 rounded text-[10px] font-bold cursor-pointer ${
                        track.armed
                          ? 'bg-rose-600 text-white'
                          : 'bg-[#161c2a] text-[#7c88a3] hover:text-white'
                      }`}
                    >
                      R
                    </button>
                    <button
                      type="button"
                      aria-label={`Monitor ${track.name}`}
                      aria-pressed={track.monitor}
                      onClick={() => patchTrack(track.id, { monitor: !track.monitor })}
                      className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer ${
                        track.monitor
                          ? 'bg-amber-500/25 text-amber-300 border border-amber-400/50'
                          : 'bg-[#161c2a] text-[#6d7990] hover:text-white'
                      }`}
                    >
                      <Headphones className="w-2.5 h-2.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Mute ${track.name}`}
                      data-testid={`track-mute-${track.id}`}
                      aria-pressed={track.muted}
                      onClick={() => patchTrack(track.id, { muted: !track.muted })}
                      className={`w-5 h-5 rounded text-[10px] font-bold cursor-pointer ${
                        track.muted
                          ? 'bg-rose-500/80 text-white'
                          : 'bg-[#161c2a] text-[#7c88a3] hover:text-white'
                      }`}
                    >
                      M
                    </button>
                    <button
                      type="button"
                      aria-label={`Solo ${track.name}`}
                      data-testid={`track-solo-${track.id}`}
                      aria-pressed={track.solo}
                      onClick={() => patchTrack(track.id, { solo: !track.solo })}
                      className={`w-5 h-5 rounded text-[10px] font-bold cursor-pointer ${
                        track.solo
                          ? 'bg-amber-400 text-slate-950'
                          : 'bg-[#161c2a] text-[#7c88a3] hover:text-white'
                      }`}
                    >
                      S
                    </button>
                  </div>
                </div>

                {/* Row 3: Per-Track Volume & Pan Controls */}
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1 flex-1 min-w-0">
                    <span className="font-mono text-[8px] text-[#7c88a3] uppercase">Vol</span>
                    <input
                      type="range"
                      aria-label={`${track.name} Volume`}
                      data-testid={`track-gain-${track.id}`}
                      min={0}
                      max={1.4}
                      step={0.02}
                      value={track.gain}
                      onChange={(e) => patchTrack(track.id, { gain: Number(e.target.value) })}
                      className="studio-slider flex-1 min-w-[44px]"
                    />
                    <span className="font-mono text-[8px] text-[#9eb0cc] tabular-nums w-6 text-right">
                      {Math.round(track.gain * 100)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 w-[84px] shrink-0">
                    <span className="font-mono text-[8px] text-[#7c88a3] uppercase">Pan</span>
                    <input
                      type="range"
                      aria-label={`${track.name} Pan`}
                      data-testid={`track-pan-${track.id}`}
                      min={-1}
                      max={1}
                      step={0.05}
                      value={track.pan}
                      onChange={(e) => patchTrack(track.id, { pan: Number(e.target.value) })}
                      className="studio-slider w-10"
                    />
                    <span className="font-mono text-[8px] text-[#9eb0cc] tabular-nums w-6 text-right">
                      {formatPanLabel(track.pan)}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Right Scrollable Ruler + Clip Lanes */}
        <div className="flex-1 overflow-x-auto relative">
          <div className="relative" style={{ width: `${laneWidthPx}px` }}>
            {/* Loop Region Overlay across Ruler & Track Lanes */}
            {loopBounds.enabled && (
              <div
                data-testid="timeline-loop-overlay"
                style={{ left: `${loopLeftPx}px`, width: `${loopWidthPx}px` }}
                className="absolute top-[22px] bottom-0 bg-amber-400/10 border-x border-amber-400/60 pointer-events-none z-10"
              >
                <div className="h-[3px] w-full bg-amber-400/80" />
              </div>
            )}

            {/* Punch-In / Punch-Out Region Overlay */}
            {punchBounds.enabled && (
              <div
                data-testid="timeline-punch-overlay"
                style={{ left: `${punchLeftPx}px`, width: `${punchWidthPx}px` }}
                className="absolute top-[22px] bottom-0 bg-rose-500/12 border-x border-rose-500/75 pointer-events-none z-10"
              >
                <div className="h-[3px] w-full bg-rose-500" />
              </div>
            )}

            {/* Section Markers Row */}
            <div
              data-testid="timeline-markers-row"
              className="relative h-[22px] border-b border-[#181f30] bg-[#0a0e18]"
            >
              {session.sectionMarkers.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onSeekTick(m.tick)}
                  title={`Jump to ${m.name} (Bar ${Math.round(m.tick / TICKS_PER_BAR) + 1})`}
                  style={{ left: `${tickToPx(m.tick)}px` }}
                  className="absolute top-0.5 bottom-0.5 px-1.5 rounded bg-[#171f33] hover:bg-[#232f4b] border border-[#2a3652] flex items-center gap-1 text-[9px] font-semibold text-[#d7e0f4] whitespace-nowrap cursor-pointer"
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${MARKER_DOT[m.color]}`} />
                  <span>{m.name}</span>
                </button>
              ))}
            </div>

            {/* Bar Ruler Row (Click to Seek) */}
            <div
              data-testid="timeline-bar-ruler"
              className="relative h-[24px] border-b border-[#1f2636] bg-[#080b12] cursor-pointer"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / laneWidthPx));
                const tick = Math.round(ratio * totalBars * TICKS_PER_BAR);
                onSeekTick(tick);
              }}
            >
              {Array.from({ length: totalBars }, (_, barIdx) => {
                const showLabel = pxPerBar >= 24 || barIdx % 4 === 0;
                return (
                  <div
                    key={barIdx}
                    style={{ left: `${barIdx * pxPerBar}px` }}
                    className={`absolute top-0 bottom-0 border-l ${
                      barIdx % 4 === 0 ? 'border-[#2c3854]' : 'border-[#182032]'
                    } pl-1 font-mono text-[9px] text-[#73809b] select-none`}
                  >
                    {showLabel ? barIdx + 1 : ''}
                  </div>
                );
              })}
            </div>

            {/* Track Lanes */}
            {session.tracks.map((track) => {
              const trackClips = session.clips.filter((c) => c.trackId === track.id);
              const anySolo = session.tracks.some((t) => t.solo);
              const laneDimmed = track.muted || (anySolo && !track.solo);
              return (
                <div
                  key={track.id}
                  data-testid={`timeline-lane-${track.id}`}
                  className={`relative h-[82px] border-b border-[#171d2c] transition-opacity ${
                    laneDimmed ? 'opacity-45' : ''
                  }`}
                >
                  {/* Subtle 4-bar gridlines */}
                  {Array.from({ length: Math.ceil(totalBars / 4) }, (_, idx) => (
                    <div
                      key={idx}
                      style={{ left: `${idx * 4 * pxPerBar}px` }}
                      className="absolute top-0 bottom-0 border-l border-[#141a28] pointer-events-none"
                    />
                  ))}

                  {trackClips.map((clip) => {
                    const left = tickToPx(clip.startTick);
                    const width = Math.max(18, tickToPx(clip.lengthTicks) - 2);
                    const isSelected = selectedClip?.id === clip.id;
                    return (
                      <button
                        key={clip.id}
                        type="button"
                        data-testid={`timeline-clip-${clip.id}`}
                        onClick={() => setSelectedClipId(clip.id)}
                        style={{ left: `${left}px`, width: `${width}px` }}
                        className={`absolute top-1.5 bottom-1.5 rounded border px-1.5 py-1 text-left flex flex-col justify-between overflow-hidden transition-shadow cursor-pointer ${
                          CLIP_STYLE[track.color]
                        } ${isSelected ? 'ring-2 ring-white/90 z-10' : 'opacity-90 hover:opacity-100'} ${
                          clip.muted ? 'opacity-35 line-through' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 text-[10px] font-semibold leading-tight truncate">
                          <span className="truncate">{clip.name}</span>
                          {clip.loop && <Repeat className="w-2.5 h-2.5 shrink-0 opacity-80" />}
                        </div>
                        {/* Audio Waveform OR Mini MIDI Note Density Strip */}
                        {clip.clipType === 'audio' ? (
                          <div className="relative h-7 w-full overflow-hidden opacity-90">
                            <svg
                              viewBox={`0 0 ${Math.max(40, (clip.waveformPeaks?.length ?? 16) * 3)} 28`}
                              preserveAspectRatio="none"
                              className="w-full h-full block"
                              aria-hidden="true"
                            >
                              {(clip.waveformPeaks && clip.waveformPeaks.length > 0
                                ? clip.waveformPeaks
                                : [0.2, 0.4, 0.35, 0.5, 0.25, 0.4]
                              ).map((peak, pIdx, arr) => {
                                const bw = Math.max(40, arr.length * 3) / arr.length;
                                const amp = Math.max(1.5, Math.min(1, peak) * 12);
                                return (
                                  <rect
                                    key={pIdx}
                                    x={pIdx * bw + 0.3}
                                    y={14 - amp}
                                    width={Math.max(1, bw - 0.6)}
                                    height={amp * 2}
                                    rx={0.5}
                                    fill="currentColor"
                                  />
                                );
                              })}
                            </svg>
                          </div>
                        ) : (
                          <div className="relative h-7 w-full overflow-hidden opacity-85">
                            {clip.notes.slice(0, 32).map((n) => {
                              const nLeft = (n.startTick / Math.max(1, clip.lengthTicks)) * 100;
                              const nWidth = Math.max(2, (n.durationTicks / Math.max(1, clip.lengthTicks)) * 100);
                              const yPct = 100 - Math.max(0, Math.min(100, ((n.midi - 30) / 60) * 100));
                              return (
                                <span
                                  key={n.id}
                                  style={{ left: `${nLeft}%`, width: `${nWidth}%`, top: `${yPct * 0.78}%` }}
                                  className="absolute h-[2.5px] rounded-full bg-current"
                                />
                              );
                            })}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}

            {/* Playhead / Seek Cursor */}
            <div
              data-testid="arrangement-playhead"
              style={{ left: `${playheadX}px` }}
              className={`absolute top-0 bottom-0 w-0.5 pointer-events-none z-20 ${
                isTimelinePlaying || isPlaying
                  ? 'bg-teal-300 shadow-[0_0_8px_rgba(94,234,212,0.85)]'
                  : 'bg-amber-400/80'
              }`}
            />
          </div>
        </div>
      </div>

      {/* Audio Track Input, Latency Calibration, Take Lanes & Reversible Phrase Comping Drawer */}
      {activeAudioTrack && (
        <AudioTrackCompPanel
          session={session}
          track={activeAudioTrack}
          playheadTick={playheadTick}
          audioDevices={audioDevices}
          audioPermission={audioPermission}
          audioPermissionNotice={audioPermissionNotice}
          isAudioRecording={isAudioRecording}
          audioRecordingTrackId={audioRecordingTrackId}
          audioInputLevel={audioInputLevel}
          onUpdateSession={onUpdateSession}
          onUpdateTrack={patchTrack}
          onRequestMicPermission={(deviceId) => onRequestMicPermission?.(deviceId)}
          onToggleAudioRecord={(trackId) => onToggleAudioRecord?.(trackId)}
          onRecordTestTake={(trackId) => onRecordTestTake?.(trackId)}
          onImportAudioFile={(trackId, file) => onImportAudioFile?.(trackId, file)}
          onAutoCalibrateLatency={(trackId) => onAutoCalibrateLatency?.(trackId)}
          onLoadDemoLoop={(trackId) => onLoadDemoLoop?.(trackId)}
          onFreezeTakeLoop={(trackId, takeId) => onFreezeTakeLoop?.(trackId, takeId)}
          onRedetectTakeTransients={(trackId, takeId, sens) => onRedetectTakeTransients?.(trackId, takeId, sens)}
        />
      )}

      {/* Selected Clip Inspector & Inline Note Editor (for MIDI clips) */}
      {selectedClip && selectedTrack && selectedClip.clipType !== 'audio' && (
        <div
          data-testid="clip-inspector"
          className="rounded-md border border-[#222a3d] bg-[#0c1019] p-2.5 flex flex-col gap-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Music className="w-3.5 h-3.5 text-amber-300" />
              <span className="text-xs font-semibold text-[#eef3fc]" data-testid="selected-clip-name">
                {selectedClip.name}
              </span>
              <span className="font-mono text-[10px] text-[#8d9ab2]">
                Bar {Number((selectedClip.startTick / TICKS_PER_BAR + 1).toFixed(2))} ·{' '}
                {Number((selectedClip.lengthTicks / TICKS_PER_BAR).toFixed(2))} bars ·{' '}
                <strong data-testid="selected-clip-note-count">{selectedClip.notes.length}</strong> notes
              </span>
              <span className="px-1.5 py-0.5 rounded bg-[#141a29] border border-[#25304a] font-mono text-[10px] text-amber-200">
                {editScope === 'copy'
                  ? 'Editing this copy only'
                  : selectedClip.linkedSourceId
                    ? 'Editing linked occurrences'
                    : 'Unlinked copy'}
              </span>
            </div>

            {/* Clip Arrangement Actions */}
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                data-testid="clip-move-left-btn"
                onClick={() =>
                  onUpdateSession(
                    moveTimelineClip(session, selectedClip.id, selectedClip.startTick - snapGridTicks, snapGridTicks)
                  )
                }
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-mono text-[#c5d0e6] cursor-pointer"
              >
                Move −
              </button>
              <button
                type="button"
                data-testid="clip-move-right-btn"
                onClick={() =>
                  onUpdateSession(
                    moveTimelineClip(session, selectedClip.id, selectedClip.startTick + snapGridTicks, snapGridTicks)
                  )
                }
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-mono text-[#c5d0e6] cursor-pointer"
              >
                Move +
              </button>
              <button
                type="button"
                data-testid="clip-split-btn"
                onClick={handleSplitSelected}
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-semibold text-[#d3ddf0] flex items-center gap-1 cursor-pointer"
              >
                <Scissors className="w-3 h-3" />
                <span>Split</span>
              </button>
              <button
                type="button"
                data-testid="clip-trim-short-btn"
                onClick={() =>
                  onUpdateSession(
                    trimTimelineClip(session, selectedClip.id, 'end', -TICKS_PER_BAR, TICKS_PER_QUARTER)
                  )
                }
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-mono text-[#c5d0e6] cursor-pointer"
              >
                Trim −1b
              </button>
              <button
                type="button"
                data-testid="clip-trim-long-btn"
                onClick={() =>
                  onUpdateSession(
                    trimTimelineClip(session, selectedClip.id, 'end', TICKS_PER_BAR, TICKS_PER_QUARTER)
                  )
                }
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-mono text-[#c5d0e6] cursor-pointer"
              >
                Trim +1b
              </button>
              <button
                type="button"
                data-testid="clip-dup-btn"
                onClick={() => {
                  const res = duplicateTimelineClip(session, selectedClip.id);
                  onUpdateSession(res.session);
                  if (res.newClipId) setSelectedClipId(res.newClipId);
                }}
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-semibold text-[#d3ddf0] flex items-center gap-1 cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                <span>Dup</span>
              </button>
              <button
                type="button"
                data-testid="clip-mute-btn"
                aria-pressed={selectedClip.muted}
                onClick={() => onUpdateSession(toggleTimelineClipMute(session, selectedClip.id))}
                className={`px-2 py-0.5 rounded border text-[10px] font-semibold flex items-center gap-1 cursor-pointer ${
                  selectedClip.muted
                    ? 'bg-rose-500/25 border-rose-400 text-rose-200'
                    : 'bg-[#151b29] border-[#283248] text-[#9aa6be]'
                }`}
              >
                <VolumeX className="w-3 h-3" />
                <span>Mute</span>
              </button>
              <button
                type="button"
                aria-pressed={selectedClip.loop}
                onClick={() => onUpdateSession(toggleTimelineClipLoop(session, selectedClip.id))}
                className={`px-2 py-0.5 rounded border text-[10px] font-semibold flex items-center gap-1 cursor-pointer ${
                  selectedClip.loop
                    ? 'bg-teal-500/20 border-teal-400 text-teal-200'
                    : 'bg-[#151b29] border-[#283248] text-[#9aa6be]'
                }`}
              >
                <Repeat className="w-3 h-3" />
                <span>Loop</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateSession(
                    quantizeTimelineClip(
                      session,
                      selectedClip.id,
                      selectedClip.quantizeGridTicks > 0 ? 0 : TICKS_PER_SIXTEENTH
                    )
                  )
                }
                className={`px-2 py-0.5 rounded border text-[10px] font-semibold flex items-center gap-1 cursor-pointer ${
                  selectedClip.quantizeGridTicks > 0
                    ? 'bg-violet-500/20 border-violet-400 text-violet-200'
                    : 'bg-[#151b29] border-[#283248] text-[#9aa6be]'
                }`}
              >
                <Wand2 className="w-3 h-3" />
                <span>{selectedClip.quantizeGridTicks > 0 ? 'Q: 1/16' : 'Raw'}</span>
              </button>
              <button
                type="button"
                aria-label="Delete selected clip"
                onClick={() => {
                  onUpdateSession(deleteTimelineClip(session, selectedClip.id));
                  setSelectedClipId(null);
                }}
                className="p-1 rounded bg-[#151b29] hover:bg-rose-600/30 border border-[#283248] text-rose-300 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Note Edit Quick Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#182032]">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[10px] text-[#7f8ca4] flex items-center gap-1">
                <Sliders className="w-3 h-3" /> Notes:
              </span>
              <button
                type="button"
                data-testid="clip-transpose-down-btn"
                onClick={() => handleTransposeSelected(-2)}
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-mono text-[#d0daf0] cursor-pointer"
              >
                −2 st
              </button>
              <button
                type="button"
                data-testid="clip-transpose-up-btn"
                onClick={() => handleTransposeSelected(2)}
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-mono text-[#d0daf0] cursor-pointer"
              >
                +2 st
              </button>
              <button
                type="button"
                onClick={() => handleTransposeSelected(12)}
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-mono text-[#d0daf0] cursor-pointer"
              >
                +1 Oct
              </button>
              <button
                type="button"
                data-testid="clip-add-note-btn"
                onClick={handleAddAccentNote}
                className="px-2 py-0.5 rounded bg-teal-500/20 hover:bg-teal-500/30 border border-teal-400/50 text-[10px] font-semibold text-teal-200 cursor-pointer"
              >
                + Add Note
              </button>
            </div>

            {/* First 8 note pills for quick inspection/delete */}
            <div className="flex flex-wrap items-center gap-1" data-testid="selected-clip-notes-preview">
              {selectedClip.notes.slice(0, 8).map((n) => (
                <button
                  key={n.id}
                  type="button"
                  title="Click to remove this note from clip"
                  onClick={() => handleDeleteNote(n.id)}
                  className="px-1.5 py-0.5 rounded bg-[#141a29] hover:bg-rose-600/30 border border-[#263046] font-mono text-[10px] text-[#c7d3ea] cursor-pointer"
                >
                  {midiNumberToNoteName(n.midi)}
                </button>
              ))}
              {selectedClip.notes.length > 8 && (
                <span className="font-mono text-[10px] text-[#73809b]">
                  +{selectedClip.notes.length - 8} more
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
