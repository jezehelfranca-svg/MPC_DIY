import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioWaveform,
  CheckCircle2,
  Circle,
  Gauge,
  Headphones,
  Mic,
  MicOff,
  Repeat,
  Scissors,
  Snowflake,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { TICKS_PER_BAR } from '../engine/flow/model';
import {
  DEFAULT_RECORDING_LATENCY_MS,
  promoteTakeToFullComp,
  removeAudioTakeLane,
  selectTakeForCompRange,
  splitCompRegionAtTick,
  type TimelineSession,
  type TimelineTrack,
} from '../engine/timeline';
import { AudioLoopEditorPanel } from './AudioLoopEditorPanel';

export type AudioPermissionState = 'prompt' | 'granted' | 'denied' | 'unsupported';

export interface AudioInputDeviceOption {
  deviceId: string;
  label: string;
}

export interface AudioTrackCompPanelProps {
  session: TimelineSession;
  track: TimelineTrack;
  playheadTick: number;
  audioDevices: AudioInputDeviceOption[];
  audioPermission: AudioPermissionState;
  audioPermissionNotice: string | null;
  isAudioRecording: boolean;
  audioRecordingTrackId: string | null;
  audioInputLevel: number;
  onUpdateSession: (next: TimelineSession) => void;
  onUpdateTrack: (trackId: string, patch: Partial<TimelineTrack>) => void;
  onRequestMicPermission: (deviceId?: string) => void;
  onToggleAudioRecord: (trackId: string) => void;
  onRecordTestTake: (trackId: string) => void;
  onImportAudioFile: (trackId: string, file: File) => void;
  onAutoCalibrateLatency: (trackId: string) => void;
  onLoadDemoLoop: (trackId: string) => void;
  onFreezeTakeLoop: (trackId: string, takeId: string) => void;
  onRedetectTakeTransients: (trackId: string, takeId: string, sensitivity: number) => void;
}

const TAKE_PALETTE = [
  { bg: 'bg-violet-500/25', border: 'border-violet-400', text: 'text-violet-200', bar: '#a78bfa' },
  { bg: 'bg-sky-500/25', border: 'border-sky-400', text: 'text-sky-200', bar: '#38bdf8' },
  { bg: 'bg-emerald-500/25', border: 'border-emerald-400', text: 'text-emerald-200', bar: '#34d399' },
  { bg: 'bg-amber-500/25', border: 'border-amber-400', text: 'text-amber-200', bar: '#fbbf24' },
  { bg: 'bg-rose-500/25', border: 'border-rose-400', text: 'text-rose-200', bar: '#fb7185' },
];

const MiniWaveform: React.FC<{ peaks: number[]; color: string; height?: number }> = ({
  peaks,
  color,
  height = 24,
}) => {
  const safePeaks = peaks.length > 0 ? peaks : [0.1, 0.2, 0.15, 0.3, 0.2, 0.1];
  const width = Math.max(80, safePeaks.length * 3);
  const mid = height / 2;
  const barW = width / safePeaks.length;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="w-full h-full block"
      aria-hidden="true"
    >
      {safePeaks.map((p, i) => {
        const amp = Math.max(1.2, Math.min(1, p) * (mid - 1.5));
        return (
          <rect
            key={i}
            x={i * barW + 0.3}
            y={mid - amp}
            width={Math.max(1, barW - 0.6)}
            height={amp * 2}
            rx={0.5}
            fill={color}
            opacity={0.85}
          />
        );
      })}
    </svg>
  );
};

export const AudioTrackCompPanel: React.FC<AudioTrackCompPanelProps> = ({
  session,
  track,
  playheadTick,
  audioDevices,
  audioPermission,
  audioPermissionNotice,
  isAudioRecording,
  audioRecordingTrackId,
  audioInputLevel,
  onUpdateSession,
  onUpdateTrack,
  onRequestMicPermission,
  onToggleAudioRecord,
  onRecordTestTake,
  onImportAudioFile,
  onAutoCalibrateLatency,
  onLoadDemoLoop,
  onFreezeTakeLoop,
  onRedetectTakeTransients,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [expandedLoopTakeId, setExpandedLoopTakeId] = useState<string | null>(null);
  const takes = track.takeLanes ?? [];
  const compRegions = track.compRegions ?? [];
  const isRecordingThisTrack = isAudioRecording && audioRecordingTrackId === track.id;
  const latencyMs = track.latencyOffsetMs ?? DEFAULT_RECORDING_LATENCY_MS;

  // Compute the 1-based bar columns spanned by all takes on this track (up to 16 phrase slots)
  const phraseBars = useMemo(() => {
    if (takes.length === 0) return [];
    let minStart = Infinity;
    let maxEnd = 0;
    for (const tk of takes) {
      minStart = Math.min(minStart, tk.startTick);
      maxEnd = Math.max(maxEnd, tk.startTick + tk.lengthTicks);
    }
    if (!Number.isFinite(minStart) || maxEnd <= minStart) return [];
    const startBar = Math.floor(minStart / TICKS_PER_BAR);
    const endBar = Math.max(startBar + 1, Math.ceil(maxEnd / TICKS_PER_BAR));
    const count = Math.min(16, endBar - startBar);
    return Array.from({ length: count }, (_, idx) => {
      const barZero = startBar + idx;
      return {
        barNumber: barZero + 1,
        startTick: barZero * TICKS_PER_BAR,
        endTick: (barZero + 1) * TICKS_PER_BAR,
      };
    });
  }, [takes]);

  const activeTakeAtTick = (tick: number): string | null => {
    const mid = tick + Math.floor(TICKS_PER_BAR / 2);
    const hit = compRegions.find((r) => mid >= r.startTick && mid < r.endTick);
    return hit?.takeId ?? null;
  };

  const takeIndexById = useMemo(
    () => new Map(takes.map((t, i) => [t.id, i])),
    [takes]
  );

  return (
    <div
      data-testid="audio-track-comp-panel"
      className="rounded-md border border-violet-500/35 bg-[#0c101b] p-3 flex flex-col gap-2.5"
    >
      {/* Row 1: Track Header, Input Device, Permission & Monitoring (OFF by default) */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1c2334]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-violet-200">
            <AudioWaveform className="w-3.5 h-3.5 text-violet-400" />
            <span data-testid="audio-panel-track-name">{track.name}</span>
          </span>
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-500/30 text-violet-300">
            {takes.length} {takes.length === 1 ? 'Take' : 'Takes'} · {compRegions.length} Comp
          </span>

          {/* Input Device Selector */}
          <select
            aria-label="Audio Input Device"
            data-testid="audio-input-select"
            value={track.audioInputDeviceId ?? ''}
            onChange={(e) => onUpdateTrack(track.id, { audioInputDeviceId: e.target.value })}
            className="bg-[#121726] border border-[#2a334a] rounded px-2 py-0.5 text-[11px] font-mono text-[#dce4f4] max-w-[180px] truncate cursor-pointer"
          >
            <option value="">Default Microphone</option>
            {audioDevices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label}
              </option>
            ))}
          </select>

          {/* Permission Status & Request Button */}
          <button
            type="button"
            data-testid="audio-allow-mic-btn"
            onClick={() => onRequestMicPermission(track.audioInputDeviceId || undefined)}
            className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold flex items-center gap-1 border cursor-pointer ${
              audioPermission === 'granted'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : audioPermission === 'denied' || audioPermission === 'unsupported'
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-200 hover:bg-amber-500/25'
                  : 'bg-[#161c2c] border-[#2c3650] text-[#c7d3ea] hover:bg-[#1f273c]'
            }`}
          >
            {audioPermission === 'granted' ? (
              <>
                <CheckCircle2 className="w-3 h-3" />
                <span>Mic Ready</span>
              </>
            ) : audioPermission === 'denied' ? (
              <>
                <MicOff className="w-3 h-3" />
                <span>Mic Denied · Retry</span>
              </>
            ) : audioPermission === 'unsupported' ? (
              <>
                <MicOff className="w-3 h-3" />
                <span>No Mic · Import / Test</span>
              </>
            ) : (
              <>
                <Mic className="w-3 h-3" />
                <span>Enable Mic</span>
              </>
            )}
          </button>

          {/* Input Monitoring Toggle — OFF by default */}
          <button
            type="button"
            data-testid="audio-monitor-toggle"
            aria-pressed={track.monitor}
            title="Live input monitoring is OFF by default to prevent speaker feedback. Enable only when wearing headphones."
            onClick={() => onUpdateTrack(track.id, { monitor: !track.monitor })}
            className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold flex items-center gap-1 border cursor-pointer ${
              track.monitor
                ? 'bg-amber-500 text-slate-950 border-amber-400'
                : 'bg-[#121726] text-[#8d9ab2] border-[#263046] hover:text-white'
            }`}
          >
            <Headphones className="w-3 h-3" />
            <span>Monitor: {track.monitor ? 'ON' : 'OFF'}</span>
          </button>
        </div>

        {/* Live Input Meter */}
        <div className="flex items-center gap-1.5 font-mono text-[10px] text-[#8b97b0]">
          <span>IN</span>
          <div className="w-16 h-2 rounded-sm bg-[#090c14] border border-[#222a3d] overflow-hidden">
            <div
              className={`h-full transition-all duration-75 ${
                audioInputLevel > 0.85 ? 'bg-rose-500' : audioInputLevel > 0.55 ? 'bg-amber-400' : 'bg-emerald-400'
              }`}
              style={{ width: `${Math.round(audioInputLevel * 100)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Non-blocking permission notice when mic is denied/unavailable */}
      {audioPermissionNotice && (
        <div
          role="status"
          data-testid="audio-permission-notice"
          className="flex items-center gap-2 px-2.5 py-1.5 rounded bg-amber-500/10 border border-amber-500/35 text-[11px] text-amber-200"
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
          <span>{audioPermissionNotice}</span>
        </div>
      )}

      {/* Row 2: Latency Calibration & Audio Take Capture Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="audio-rec-mic-btn"
            aria-pressed={isRecordingThisTrack}
            onClick={() => onToggleAudioRecord(track.id)}
            className={`px-2.5 py-1 rounded text-xs font-semibold flex items-center gap-1.5 border cursor-pointer ${
              isRecordingThisTrack
                ? 'bg-rose-600 text-white border-rose-400 animate-pulse'
                : 'bg-rose-600/20 hover:bg-rose-600/30 border-rose-500/50 text-rose-200'
            }`}
          >
            <Circle className={`w-3 h-3 ${isRecordingThisTrack ? 'fill-white' : 'fill-rose-400 text-rose-400'}`} />
            <span>{isRecordingThisTrack ? 'Stop Audio Rec' : 'Record Mic Pass'}</span>
          </button>

          <button
            type="button"
            data-testid="audio-test-take-btn"
            onClick={() => onRecordTestTake(track.id)}
            title="Capture a built-in vocal overdub test take (respects Punch-In range and latency compensation)"
            className="px-2.5 py-1 rounded bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3 h-3" />
            <span>Record Vocal Take</span>
          </button>

          <button
            type="button"
            data-testid="audio-load-demo-loop-btn"
            onClick={() => onLoadDemoLoop(track.id)}
            title="Load a 4-bar 100 BPM studio drum loop with auto-detected transients and tempo-following warp"
            className="px-2.5 py-1 rounded bg-cyan-600/25 hover:bg-cyan-600/35 border border-cyan-500/50 text-cyan-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Repeat className="w-3 h-3" />
            <span>+ 4-Bar Loop</span>
          </button>

          <button
            type="button"
            data-testid="audio-import-btn"
            onClick={() => fileInputRef.current?.click()}
            className="px-2 py-1 rounded bg-[#161c2c] hover:bg-[#222a3e] border border-[#2a334a] text-[11px] font-medium text-[#d6e0f2] flex items-center gap-1 cursor-pointer"
          >
            <Upload className="w-3 h-3" />
            <span>Import WAV</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onImportAudioFile(track.id, file);
              e.target.value = '';
            }}
          />

          {compRegions.length > 0 && (
            <button
              type="button"
              data-testid="audio-split-comp-btn"
              onClick={() => onUpdateSession(splitCompRegionAtTick(session, track.id, playheadTick))}
              title="Split active comp phrase at current playhead bar"
              className="px-2 py-1 rounded bg-[#161c2c] hover:bg-[#222a3e] border border-[#2a334a] text-[11px] font-mono text-[#c5d0e6] flex items-center gap-1 cursor-pointer"
            >
              <Scissors className="w-3 h-3" />
              <span>Split @ Playhead</span>
            </button>
          )}
        </div>

        {/* Latency Calibration Control */}
        <div className="flex items-center gap-2 bg-[#090c14] border border-[#222a3d] rounded px-2 py-1">
          <Gauge className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <label className="flex items-center gap-1.5 font-mono text-[10px] text-[#9aa8c2]">
            <span>Latency</span>
            <input
              type="range"
              aria-label="Audio Recording Latency Compensation (ms)"
              data-testid="audio-latency-slider"
              min={0}
              max={250}
              step={1}
              value={latencyMs}
              onChange={(e) => onUpdateTrack(track.id, { latencyOffsetMs: Number(e.target.value) })}
              className="w-20 h-1 accent-sky-400 cursor-pointer"
            />
            <span data-testid="audio-latency-readout" className="w-10 text-right text-sky-200 tabular-nums">
              {latencyMs} ms
            </span>
          </label>
          <button
            type="button"
            data-testid="audio-calibrate-btn"
            onClick={() => onAutoCalibrateLatency(track.id)}
            className="px-1.5 py-0.5 rounded bg-[#161d2e] hover:bg-[#212b42] border border-[#2c3754] font-mono text-[10px] text-sky-300 cursor-pointer"
          >
            Calibrate
          </button>
        </div>
      </div>

      {/* Row 3: Take Lanes & Reversible Phrase Comping Grid */}
      {takes.length === 0 ? (
        <div
          data-testid="audio-takes-empty"
          className="rounded border border-dashed border-[#242d42] bg-[#080b12] px-3 py-3 text-center text-[11px] text-[#8d9ab2]"
        >
          No audio takes on <strong className="text-[#dce4f4]">{track.name}</strong> yet. Record a microphone pass, click{' '}
          <strong className="text-violet-300">Record Vocal Take</strong>, or import a WAV file to populate take lanes and phrase comping.
        </div>
      ) : (
        <div className="flex flex-col gap-2" data-testid="audio-take-lanes-list">
          {/* Active Comp Summary Bar */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between font-mono text-[10px] text-[#8d9ab2]">
              <span className="uppercase tracking-wider text-emerald-300">Active Comp (Reversible)</span>
              <span>Click any bar phrase on a take below to swap — source takes stay intact</span>
            </div>
            <div
              data-testid="audio-active-comp-strip"
              className="grid gap-1"
              style={{ gridTemplateColumns: `repeat(${Math.max(1, phraseBars.length)}, minmax(0, 1fr))` }}
            >
              {phraseBars.map((pb) => {
                const activeId = activeTakeAtTick(pb.startTick);
                const tkIdx = activeId ? (takeIndexById.get(activeId) ?? 0) : -1;
                const tk = activeId ? takes[tkIdx] : null;
                const pal = tkIdx >= 0 ? TAKE_PALETTE[tkIdx % TAKE_PALETTE.length] : null;
                return (
                  <div
                    key={pb.barNumber}
                    data-testid={`comp-active-bar-${pb.barNumber}`}
                    className={`px-1.5 py-1 rounded border font-mono text-[10px] text-center truncate ${
                      pal && tk
                        ? `${pal.bg} ${pal.border} ${pal.text}`
                        : 'bg-[#090c13] border-[#1f2636] text-[#606c82]'
                    }`}
                  >
                    B{pb.barNumber}: {tk ? tk.name : '—'}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Individual Take Lanes */}
          <div className="flex flex-col gap-1.5">
            {takes.map((tk, idx) => {
              const pal = TAKE_PALETTE[idx % TAKE_PALETTE.length];
              const tkStartBar = Math.floor(tk.startTick / TICKS_PER_BAR) + 1;
              const tkBars = Math.max(1, Math.round(tk.lengthTicks / TICKS_PER_BAR));
              return (
                <div
                  key={tk.id}
                  data-testid={`audio-take-lane-${idx + 1}`}
                  className="rounded border border-[#222a3d] bg-[#090c14] p-2 flex flex-col gap-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-mono text-[11px]">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: pal.bar }}
                      />
                      <strong className="text-[#eef3fc]">{tk.name}</strong>
                      <span className="text-[10px] text-[#8d9ab2]">
                        Bar {tkStartBar} ({tkBars}b · {tk.durationSec.toFixed(1)}s · -{tk.latencyCompMs}ms)
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {tk.loopEdit?.frozen && !tk.loopEdit.bypass && (
                        <span className="px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-400/40 font-mono text-[9px] text-sky-200 flex items-center gap-0.5">
                          <Snowflake className="w-2.5 h-2.5" />
                          <span>Frozen</span>
                        </span>
                      )}
                      {tk.loopEdit?.bypass && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 font-mono text-[9px] text-amber-200">
                          Bypass
                        </span>
                      )}
                      <button
                        type="button"
                        data-testid={`take-loop-edit-btn-${idx + 1}`}
                        aria-pressed={expandedLoopTakeId === tk.id || Boolean(tk.loopEdit?.enabled && expandedLoopTakeId === null && idx === takes.length - 1)}
                        onClick={() =>
                          setExpandedLoopTakeId((prev) => (prev === tk.id ? '__closed__' : tk.id))
                        }
                        className={`px-2 py-0.5 rounded font-mono text-[10px] border flex items-center gap-1 cursor-pointer ${
                          expandedLoopTakeId === tk.id || (expandedLoopTakeId === null && Boolean(tk.loopEdit?.enabled) && idx === takes.length - 1)
                            ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100 font-semibold'
                            : 'bg-[#131b2c] hover:bg-[#1c2840] border-[#293654] text-cyan-300'
                        }`}
                      >
                        <Wand2 className="w-3 h-3" />
                        <span>Loop / Warp</span>
                      </button>
                      <button
                        type="button"
                        data-testid={`comp-full-take-${idx + 1}`}
                        onClick={() => onUpdateSession(promoteTakeToFullComp(session, track.id, tk.id))}
                        className="px-2 py-0.5 rounded bg-[#161d2e] hover:bg-[#232e47] border border-[#2d3852] font-mono text-[10px] text-[#dce4f4] cursor-pointer"
                      >
                        Use Full Take
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${tk.name}`}
                        data-testid={`delete-take-${idx + 1}`}
                        onClick={() => onUpdateSession(removeAudioTakeLane(session, track.id, tk.id))}
                        className="p-1 rounded bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/30 text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {/* Waveform Strip */}
                  <div className="h-6 rounded bg-[#06080e] border border-[#1a2030] px-1 overflow-hidden">
                    <MiniWaveform
                      peaks={
                        tk.loopEdit?.frozen && !tk.loopEdit.bypass && tk.loopEdit.frozenWaveformPeaks?.length
                          ? tk.loopEdit.frozenWaveformPeaks
                          : tk.waveformPeaks
                      }
                      color={tk.loopEdit?.frozen && !tk.loopEdit.bypass ? '#38bdf8' : pal.bar}
                      height={24}
                    />
                  </div>

                  {/* Per-Bar Reversible Phrase Pickers */}
                  <div
                    className="grid gap-1"
                    style={{ gridTemplateColumns: `repeat(${Math.max(1, phraseBars.length)}, minmax(0, 1fr))` }}
                  >
                    {phraseBars.map((pb) => {
                      const covered = pb.startTick < tk.startTick + tk.lengthTicks && pb.endTick > tk.startTick;
                      const isActive = activeTakeAtTick(pb.startTick) === tk.id;
                      return (
                        <button
                          key={pb.barNumber}
                          type="button"
                          disabled={!covered}
                          data-testid={`comp-pick-take-${idx + 1}-bar-${pb.barNumber}`}
                          aria-pressed={isActive}
                          onClick={() =>
                            onUpdateSession(
                              selectTakeForCompRange(session, track.id, tk.id, pb.startTick, pb.endTick)
                            )
                          }
                          className={`px-0.5 py-0.5 rounded font-mono text-[10px] border transition-colors whitespace-nowrap overflow-hidden ${
                            !covered
                              ? 'bg-[#07090f] border-[#151a26] text-[#414b60] cursor-not-allowed'
                              : isActive
                                ? `${pal.bg} ${pal.border} ${pal.text} font-bold cursor-pointer`
                                : 'bg-[#111624] border-[#252e42] text-[#9aa6be] hover:bg-[#1b2338] hover:text-white cursor-pointer'
                          }`}
                        >
                          {covered ? (isActive ? (phraseBars.length > 8 ? `B${pb.barNumber}` : `✓ B${pb.barNumber}`) : `B${pb.barNumber}`) : '·'}
                        </button>
                      );
                    })}
                  </div>

                  {/* Non-Destructive Loop Editing, Transients, Time-Stretch, Bypass & Freeze Panel */}
                  {(expandedLoopTakeId === tk.id ||
                    (expandedLoopTakeId === null && Boolean(tk.loopEdit?.enabled) && idx === takes.length - 1)) && (
                    <AudioLoopEditorPanel
                      session={session}
                      track={track}
                      take={tk}
                      projectBpm={session.bpm}
                      onUpdateSession={onUpdateSession}
                      onFreezeTakeLoop={onFreezeTakeLoop}
                      onRedetectTransients={onRedetectTakeTransients}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
