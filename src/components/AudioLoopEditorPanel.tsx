import React from 'react';
import {
  Activity,
  Cpu,
  Flame,
  Power,
  RefreshCw,
  Snowflake,
  Sparkles,
  Wand2,
} from 'lucide-react';
import {
  addTakeTransientMarker,
  computeStretchRatio,
  createDefaultLoopEditConfig,
  estimateLoopBpm,
  removeTakeTransientMarker,
  toggleTakeLoopBypass,
  unfreezeTakeLoopAudio,
  updateTakeLoopEdit,
  type AudioLoopEditConfig,
  type AudioStretchMode,
  type AudioTakeLane,
  type TimelineSession,
  type TimelineTrack,
} from '../engine/timeline';

export interface AudioLoopEditorPanelProps {
  session: TimelineSession;
  track: TimelineTrack;
  take: AudioTakeLane;
  projectBpm: number;
  onUpdateSession: (next: TimelineSession) => void;
  onFreezeTakeLoop: (trackId: string, takeId: string) => void;
  onRedetectTransients: (trackId: string, takeId: string, sensitivity: number) => void;
}

export const AudioLoopEditorPanel: React.FC<AudioLoopEditorPanelProps> = ({
  session,
  track,
  take,
  projectBpm,
  onUpdateSession,
  onFreezeTakeLoop,
  onRedetectTransients,
}) => {
  const cfg: AudioLoopEditConfig =
    take.loopEdit ?? createDefaultLoopEditConfig(take.durationSec, projectBpm);

  const sourceDur = Math.max(0.1, take.durationSec);
  const ratio =
    cfg.followProjectTempo && cfg.stretchMode !== 'off' && !cfg.bypass
      ? computeStretchRatio(cfg.sourceBpm, projectBpm)
      : 1;
  const trimSpan = Math.max(0.05, cfg.trimEndSec - cfg.trimStartSec);
  const stretchedDur = trimSpan / ratio;

  const peaks =
    cfg.frozen && !cfg.bypass && cfg.frozenWaveformPeaks?.length
      ? cfg.frozenWaveformPeaks
      : take.waveformPeaks;
  const safePeaks = peaks.length > 0 ? peaks : [0.15, 0.35, 0.25, 0.5, 0.3, 0.2];

  const trimStartPct = Math.max(0, Math.min(100, (cfg.trimStartSec / sourceDur) * 100));
  const trimEndPct = Math.max(trimStartPct, Math.min(100, (cfg.trimEndSec / sourceDur) * 100));
  const fadeInPct = Math.max(0, Math.min(trimEndPct - trimStartPct, (cfg.fadeInSec / sourceDur) * 100));
  const fadeOutPct = Math.max(0, Math.min(trimEndPct - trimStartPct, (cfg.fadeOutSec / sourceDur) * 100));

  const patchLoop = (patch: Partial<AudioLoopEditConfig>) => {
    onUpdateSession(updateTakeLoopEdit(session, track.id, take.id, patch));
  };

  const handleWaveformClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const norm = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const sec = norm * sourceDur;
    onUpdateSession(addTakeTransientMarker(session, track.id, take.id, sec));
  };

  return (
    <div
      data-testid="audio-loop-editor-panel"
      className="mt-1.5 rounded border border-cyan-500/35 bg-[#070b14] p-2.5 flex flex-col gap-2"
    >
      {/* Top Header: Status, Bypass (Restores Source Audio), Render & Freeze */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-[#182235]">
        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
          <span className="flex items-center gap-1 text-cyan-300 font-semibold uppercase tracking-wider">
            <Wand2 className="w-3 h-3" />
            <span>Loop Warp &amp; Freeze</span>
          </span>
          <span
            data-testid="loop-ratio-badge"
            className={`px-1.5 py-0.5 rounded border ${
              cfg.bypass
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                : cfg.frozen
                  ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                  : 'bg-cyan-500/15 border-cyan-500/35 text-cyan-200'
            }`}
          >
            {cfg.bypass
              ? `Bypassed · Source (${sourceDur.toFixed(2)}s)`
              : `${cfg.sourceBpm} → ${Math.round(projectBpm)} BPM (${ratio.toFixed(3)}× · ${stretchedDur.toFixed(2)}s)`}
          </span>
          {cfg.frozen && !cfg.bypass && cfg.lastRenderCpuMs !== undefined && (
            <span
              data-testid="loop-cpu-readout"
              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300"
            >
              <Cpu className="w-3 h-3" />
              <span>
                Frozen · {cfg.lastRenderCpuMs.toFixed(1)} ms ({(cfg.lastRenderRealtimePercent ?? 0).toFixed(2)}% RT CPU)
              </span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {/* Non-Destructive Bypass Button */}
          <button
            type="button"
            data-testid="loop-bypass-btn"
            aria-pressed={cfg.bypass}
            title="Bypass all loop warp, trim, fades, and freeze to hear untouched original source audio"
            onClick={() => onUpdateSession(toggleTakeLoopBypass(session, track.id, take.id))}
            className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold flex items-center gap-1 border cursor-pointer ${
              cfg.bypass
                ? 'bg-amber-500 text-slate-950 border-amber-400'
                : 'bg-[#131a2a] text-[#b4c1d8] border-[#28334d] hover:text-white'
            }`}
          >
            <Power className="w-3 h-3" />
            <span>{cfg.bypass ? 'Bypass: ON (Source)' : 'Bypass'}</span>
          </button>

          {/* Render & Freeze / Unfreeze Button */}
          {cfg.frozen ? (
            <button
              type="button"
              data-testid="loop-freeze-btn"
              aria-pressed={true}
              onClick={() => onUpdateSession(unfreezeTakeLoopAudio(session, track.id, take.id))}
              className="px-2 py-0.5 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-mono text-[10px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <Flame className="w-3 h-3" />
              <span>Unfreeze</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="loop-freeze-btn"
              aria-pressed={false}
              disabled={cfg.bypass}
              title="Render trimmed, faded, and time-stretched loop to a pre-rendered audio buffer (zero live DSP overhead)"
              onClick={() => onFreezeTakeLoop(track.id, take.id)}
              className="px-2 py-0.5 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white font-mono text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Snowflake className="w-3 h-3" />
              <span>Render &amp; Freeze</span>
            </button>
          )}
        </div>
      </div>

      {/* Interactive Waveform + Trim Region + Fades + Transient Markers */}
      <div className="flex flex-col gap-1">
        <div
          data-testid="loop-editor-waveform"
          onClick={handleWaveformClick}
          title="Click anywhere on waveform to drop a transient marker"
          className="relative h-14 rounded bg-[#05080f] border border-[#1d273b] overflow-hidden cursor-crosshair select-none"
        >
          {/* SVG Waveform Bars */}
          <svg
            viewBox={`0 0 ${Math.max(120, safePeaks.length * 4)} 56`}
            preserveAspectRatio="none"
            className="w-full h-full block"
            aria-hidden="true"
          >
            {safePeaks.map((p, i) => {
              const barW = Math.max(120, safePeaks.length * 4) / safePeaks.length;
              const amp = Math.max(1.5, Math.min(1, p) * 25);
              return (
                <rect
                  key={i}
                  x={i * barW + 0.5}
                  y={28 - amp}
                  width={Math.max(1.2, barW - 1)}
                  height={amp * 2}
                  rx={0.5}
                  fill={cfg.bypass ? '#94a3b8' : cfg.frozen ? '#38bdf8' : '#22d3ee'}
                  opacity={cfg.bypass ? 0.55 : 0.85}
                />
              );
            })}
          </svg>

          {/* Non-destructive trim exclusion masks */}
          {!cfg.bypass && trimStartPct > 0.2 && (
            <div
              className="absolute inset-y-0 left-0 bg-slate-950/75 border-r-2 border-cyan-400 pointer-events-none"
              style={{ width: `${trimStartPct}%` }}
            />
          )}
          {!cfg.bypass && trimEndPct < 99.8 && (
            <div
              className="absolute inset-y-0 right-0 bg-slate-950/75 border-l-2 border-cyan-400 pointer-events-none"
              style={{ width: `${100 - trimEndPct}%` }}
            />
          )}

          {/* Fade-In / Fade-Out visual ramps */}
          {!cfg.bypass && fadeInPct > 0.3 && (
            <div
              className="absolute inset-y-0 bg-gradient-to-r from-emerald-500/35 to-transparent pointer-events-none"
              style={{ left: `${trimStartPct}%`, width: `${fadeInPct}%` }}
            />
          )}
          {!cfg.bypass && fadeOutPct > 0.3 && (
            <div
              className="absolute inset-y-0 bg-gradient-to-l from-emerald-500/35 to-transparent pointer-events-none"
              style={{ left: `${Math.max(0, trimEndPct - fadeOutPct)}%`, width: `${fadeOutPct}%` }}
            />
          )}

          {/* Transient Markers */}
          {!cfg.bypass &&
            cfg.transientMarkersSec.map((sec, mIdx) => {
              const leftPct = Math.max(0, Math.min(100, (sec / sourceDur) * 100));
              return (
                <div
                  key={`${sec}-${mIdx}`}
                  data-testid={`loop-transient-marker-${mIdx}`}
                  className="absolute inset-y-0 w-[1.5px] bg-amber-400/90 pointer-events-none"
                  style={{ left: `${leftPct}%` }}
                >
                  <span className="absolute top-0 -left-1 w-2 h-2 rounded-full bg-amber-400" />
                </div>
              );
            })}
        </div>

        {/* Transient Marker Chips & Sensitivity Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
          <div className="flex flex-wrap items-center gap-1.5 text-[#9aa8c2]">
            <Activity className="w-3 h-3 text-amber-400" />
            <span data-testid="loop-transient-count" className="text-amber-200">
              {cfg.transientMarkersSec.length} Transients
            </span>
            <label className="flex items-center gap-1 ml-1">
              <span>Sens</span>
              <input
                type="range"
                aria-label="Transient Detection Sensitivity"
                data-testid="loop-transient-sens"
                min={0.1}
                max={0.95}
                step={0.05}
                value={cfg.transientSensitivity}
                onChange={(e) => {
                  const sens = Number(e.target.value);
                  patchLoop({ transientSensitivity: sens });
                }}
                className="w-16 h-1 accent-amber-400 cursor-pointer"
              />
            </label>
            <button
              type="button"
              data-testid="loop-detect-transients-btn"
              onClick={() => onRedetectTransients(track.id, take.id, cfg.transientSensitivity)}
              className="px-1.5 py-0.5 rounded bg-[#141c2d] hover:bg-[#1e2940] border border-[#2a3652] text-amber-200 flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-2.5 h-2.5" />
              <span>Detect</span>
            </button>
            {cfg.transientMarkersSec.length > 0 && (
              <button
                type="button"
                data-testid="loop-clear-last-transient-btn"
                onClick={() =>
                  onUpdateSession(
                    removeTakeTransientMarker(session, track.id, take.id, cfg.transientMarkersSec.length - 1)
                  )
                }
                className="px-1.5 py-0.5 rounded bg-[#141c2d] hover:bg-[#232f49] border border-[#26314a] text-[#9aa8c2] cursor-pointer"
              >
                Remove Last
              </button>
            )}
          </div>
          <span className="text-[9px] text-[#73809a]">Click waveform to add marker</span>
        </div>
      </div>

      {/* Controls Grid: Tempo/Warp + Non-Destructive Trim & Fades */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2 font-mono text-[10px]">
        {/* Tempo & Time-Stretch Controls */}
        <div className="rounded bg-[#0b101d] border border-[#1d263b] p-2 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1 text-[#9aa8c2]">
            <span>Src BPM</span>
            <input
              type="number"
              aria-label="Loop Source BPM"
              data-testid="loop-source-bpm"
              min={40}
              max={240}
              step={0.5}
              value={cfg.sourceBpm}
              onChange={(e) => patchLoop({ sourceBpm: Number(e.target.value) })}
              className="w-14 bg-[#121828] border border-[#2a354f] rounded px-1.5 py-0.5 text-cyan-200 text-right"
            />
          </label>
          <button
            type="button"
            data-testid="loop-auto-bpm-btn"
            title="Estimate source BPM from duration and bar count"
            onClick={() => patchLoop({ sourceBpm: estimateLoopBpm(sourceDur, cfg.barsCount) })}
            className="px-1.5 py-0.5 rounded bg-[#141c2e] hover:bg-[#1f2b44] border border-[#2c3856] text-cyan-300 flex items-center gap-0.5 cursor-pointer"
          >
            <Sparkles className="w-2.5 h-2.5" />
            <span>Auto</span>
          </button>

          <label className="flex items-center gap-1 text-[#9aa8c2]">
            <span>Bars</span>
            <select
              aria-label="Loop Bars"
              data-testid="loop-bars-select"
              value={cfg.barsCount}
              onChange={(e) => patchLoop({ barsCount: Number(e.target.value) })}
              className="bg-[#121828] border border-[#2a354f] rounded px-1.5 py-0.5 text-[#dce4f4] cursor-pointer"
            >
              {[1, 2, 4, 8, 16].map((b) => (
                <option key={b} value={b}>
                  {b}b
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-1 text-[#9aa8c2]">
            <span>Repeat</span>
            <select
              aria-label="Loop Repeats"
              data-testid="loop-repeats-select"
              value={cfg.loopRepeats}
              onChange={(e) => patchLoop({ loopRepeats: Number(e.target.value) })}
              className="bg-[#121828] border border-[#2a354f] rounded px-1.5 py-0.5 text-[#dce4f4] cursor-pointer"
            >
              {[1, 2, 3, 4, 6, 8].map((r) => (
                <option key={r} value={r}>
                  {r}×
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            data-testid="loop-follow-tempo"
            aria-pressed={cfg.followProjectTempo}
            onClick={() => patchLoop({ followProjectTempo: !cfg.followProjectTempo })}
            className={`px-1.5 py-0.5 rounded border cursor-pointer ${
              cfg.followProjectTempo
                ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold'
                : 'bg-[#121828] border-[#28334c] text-[#8d9ab2]'
            }`}
          >
            {cfg.followProjectTempo ? 'Follow BPM: ON' : 'Follow BPM: OFF'}
          </button>

          <select
            aria-label="Time-Stretch Mode"
            data-testid="loop-stretch-mode"
            value={cfg.stretchMode}
            onChange={(e) => patchLoop({ stretchMode: e.target.value as AudioStretchMode })}
            className="bg-[#121828] border border-[#2a354f] rounded px-1.5 py-0.5 text-[#dce4f4] cursor-pointer"
          >
            <option value="granular">Pitch-Lock (WSOLA)</option>
            <option value="repitch">Repitch (MPC)</option>
            <option value="off">Stretch Off</option>
          </select>
        </div>

        {/* Non-Destructive Trim & Fades Sliders */}
        <div className="rounded bg-[#0b101d] border border-[#1d263b] p-2 grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1.5 text-[#9aa8c2]">
          <label className="flex items-center gap-1.5 min-w-0">
            <span className="whitespace-nowrap shrink-0 w-12">Trim In</span>
            <input
              type="range"
              aria-label="Non-destructive Trim Start"
              data-testid="loop-trim-start"
              min={0}
              max={Math.max(0, Number((cfg.trimEndSec - 0.1).toFixed(2)))}
              step={0.02}
              value={cfg.trimStartSec}
              onChange={(e) => patchLoop({ trimStartSec: Number(e.target.value) })}
              className="flex-1 min-w-[44px] h-1 accent-cyan-400 cursor-pointer"
            />
            <span className="w-10 shrink-0 text-right text-cyan-200 tabular-nums">{cfg.trimStartSec.toFixed(2)}s</span>
          </label>

          <label className="flex items-center gap-1.5 min-w-0">
            <span className="whitespace-nowrap shrink-0 w-12">Trim Out</span>
            <input
              type="range"
              aria-label="Non-destructive Trim End"
              data-testid="loop-trim-end"
              min={Math.min(sourceDur, Number((cfg.trimStartSec + 0.1).toFixed(2)))}
              max={Number(sourceDur.toFixed(2))}
              step={0.02}
              value={cfg.trimEndSec}
              onChange={(e) => patchLoop({ trimEndSec: Number(e.target.value) })}
              className="flex-1 min-w-[44px] h-1 accent-cyan-400 cursor-pointer"
            />
            <span className="w-10 shrink-0 text-right text-cyan-200 tabular-nums">{cfg.trimEndSec.toFixed(2)}s</span>
          </label>

          <label className="flex items-center gap-1.5 min-w-0">
            <span className="whitespace-nowrap shrink-0 w-12">Fade In</span>
            <input
              type="range"
              aria-label="Non-destructive Fade In"
              data-testid="loop-fade-in"
              min={0}
              max={Math.min(1.5, Number((trimSpan * 0.45).toFixed(2)))}
              step={0.005}
              value={cfg.fadeInSec}
              onChange={(e) => patchLoop({ fadeInSec: Number(e.target.value) })}
              className="flex-1 min-w-[44px] h-1 accent-emerald-400 cursor-pointer"
            />
            <span className="w-10 shrink-0 text-right text-emerald-200 tabular-nums">
              {Math.round(cfg.fadeInSec * 1000)}ms
            </span>
          </label>

          <label className="flex items-center gap-1.5 min-w-0">
            <span className="whitespace-nowrap shrink-0 w-12">Fade Out</span>
            <input
              type="range"
              aria-label="Non-destructive Fade Out"
              data-testid="loop-fade-out"
              min={0}
              max={Math.min(1.5, Number((trimSpan * 0.45).toFixed(2)))}
              step={0.005}
              value={cfg.fadeOutSec}
              onChange={(e) => patchLoop({ fadeOutSec: Number(e.target.value) })}
              className="flex-1 min-w-[44px] h-1 accent-emerald-400 cursor-pointer"
            />
            <span className="w-10 shrink-0 text-right text-emerald-200 tabular-nums">
              {Math.round(cfg.fadeOutSec * 1000)}ms
            </span>
          </label>
        </div>
      </div>
    </div>
  );
};
