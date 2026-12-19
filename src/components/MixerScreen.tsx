import React, { useState } from 'react';
import { Activity, RefreshCw, Sparkles, Trash2, Volume2, VolumeX } from 'lucide-react';
import type { PadBankId, PadConfig, PadSubmixId } from '../engine/sequencerLogic';
import type { TimelineTrack } from '../engine/timeline';
import type { MixAssistResult } from '../engine/ai/multimodal';
import type { AutomationLane, AutomationMode } from '../engine/automation';
import {
  TRACK_OUTPUT_ROUTES,
  computeActiveOutputChannels,
  getTrackOutputRouteInfo,
  isRouteAvailableForChannelCount,
  parseTrackOutputRoute,
  type AudioOutputMode,
  type TrackOutputRoute,
} from '../engine/audioRouting';

type MixerView = 'mix' | 'io';

const OUTPUT_MODE_OPTIONS: { id: AudioOutputMode; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'main', label: 'Main mix (1-2)' },
  { id: 'main-and-tracks', label: 'Main + tracks' },
];

/** Hardware-facing label for a route: `Main 1-2`, `USB 3 (mono)`, `USB 3-4`. */
function describeRoute(route: TrackOutputRoute): string {
  const info = getTrackOutputRouteInfo(route);
  if (info.kind === 'main') return 'Main 1-2';
  if (info.kind === 'mono') return `USB ${info.channels[0]} (mono)`;
  return `USB ${info.channels[0]}-${info.channels[info.channels.length - 1]}`;
}

/** Compact strip badge: `USB 3` / `USB 3-4`. */
function describeRouteBadge(route: TrackOutputRoute): string {
  const info = getTrackOutputRouteInfo(route);
  if (info.kind === 'mono') return `USB ${info.channels[0]}`;
  return `USB ${info.channels[0]}-${info.channels[info.channels.length - 1]}`;
}

interface MixerScreenProps {
  activeBank: PadBankId;
  pads: PadConfig[];
  drumVolume: number;
  synthVolume: number;
  masterVolume: number;
  drumMuted: boolean;
  synthMuted: boolean;
  audioState: AudioContextState | 'uninitialized';
  htmlAudioFallback: boolean;
  onToggleHtmlAudioFallback: (enabled: boolean) => void;
  onTestSound: () => void;
  onDrumVolumeChange: (v: number) => void;
  onSynthVolumeChange: (v: number) => void;
  onMasterVolumeChange: (v: number) => void;
  onToggleDrumMute: () => void;
  onToggleSynthMute: () => void;
  onUpdatePad: (padId: string, patch: Partial<PadConfig>) => void;
  /** PR 09: Multitrack channel strips + automation */
  timelineTracks?: TimelineTrack[];
  onUpdateTimelineTrack?: (trackId: string, patch: Partial<TimelineTrack>) => void;
  automationMode?: AutomationMode;
  onAutomationModeChange?: (mode: AutomationMode) => void;
  automationLanes?: AutomationLane[];
  onClearAutomationLane?: (target: string) => void;
  /** Epic 5: Submix 1 / Submix 2 buses (render only when `onSubmixVolumeChange` is provided). */
  sub1Volume?: number;
  sub2Volume?: number;
  sub1Muted?: boolean;
  sub2Muted?: boolean;
  onSubmixVolumeChange?: (id: 'sub1' | 'sub2', v: number) => void;
  onToggleSubmixMute?: (id: 'sub1' | 'sub2') => void;
  /** Milestone #2: multichannel hardware output (I/O view). */
  audioOutputMode?: AudioOutputMode;
  onAudioOutputModeChange?: (mode: AudioOutputMode) => void;
  audioOutputDevices?: { deviceId: string; label: string }[];
  audioOutputDeviceId?: string;
  onAudioOutputDeviceChange?: (deviceId: string) => void;
  onRefreshAudioOutputs?: () => void;
  outputStatusMessage?: string | null;
  maxOutputChannels?: number;
  /** Epic 3: AI Mix Coach (Gemini AI with Local DSP fallback). */
  mixCoachResult?: MixAssistResult | null;
  isAnalyzingMix?: boolean;
  mixCoachAbMode?: 'original' | 'ai';
  canUndoMixCoach?: boolean;
  onAnalyzeMixCoach?: () => void;
  onApplyMixCoach?: () => void;
  onToggleMixCoachAb?: () => void;
  onUndoMixCoach?: () => void;
  /** PR 2 (WAM plan): number of active insert slots per track id, and callback to focus them. */
  trackInsertCounts?: Record<string, number>;
  selectedInsertTrackId?: string | null;
  onOpenTrackInserts?: (trackId: string) => void;
}

const EQ_BANDS = [
  { key: 'eqLowDb', label: 'Lo' },
  { key: 'eqMidDb', label: 'Mid' },
  { key: 'eqHighDb', label: 'Hi' },
] as const;

function formatDb(db: number): string {
  const v = Math.round(db * 10) / 10;
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}`;
}

function formatPan(pan: number): string {
  if (Math.abs(pan) < 0.04) return 'C';
  return pan < 0 ? `L${Math.round(Math.abs(pan) * 100)}` : `R${Math.round(pan * 100)}`;
}

const PAD_SUBMIX_OPTIONS: { id: PadSubmixId; label: string; title: string }[] = [
  { id: 'drum', label: 'DRM', title: 'Drum Bus' },
  { id: 'sub1', label: 'S1', title: 'Submix 1' },
  { id: 'sub2', label: 'S2', title: 'Submix 2' },
];

export const MixerScreen: React.FC<MixerScreenProps> = ({
  activeBank,
  pads,
  drumVolume,
  synthVolume,
  masterVolume,
  drumMuted,
  synthMuted,
  audioState,
  htmlAudioFallback,
  onToggleHtmlAudioFallback,
  onTestSound,
  onDrumVolumeChange,
  onSynthVolumeChange,
  onMasterVolumeChange,
  onToggleDrumMute,
  onToggleSynthMute,
  onUpdatePad,
  timelineTracks = [],
  onUpdateTimelineTrack,
  automationMode = 'read',
  onAutomationModeChange,
  automationLanes = [],
  onClearAutomationLane,
  sub1Volume = 1,
  sub2Volume = 1,
  sub1Muted = false,
  sub2Muted = false,
  onSubmixVolumeChange,
  onToggleSubmixMute,
  audioOutputMode = 'main-and-tracks',
  onAudioOutputModeChange,
  audioOutputDevices = [],
  audioOutputDeviceId = '',
  onAudioOutputDeviceChange,
  onRefreshAudioOutputs,
  outputStatusMessage = null,
  maxOutputChannels = 2,
  mixCoachResult = null,
  isAnalyzingMix = false,
  mixCoachAbMode = 'ai',
  canUndoMixCoach = false,
  onAnalyzeMixCoach,
  onApplyMixCoach,
  onToggleMixCoachAb,
  onUndoMixCoach,
  trackInsertCounts,
  selectedInsertTrackId = null,
  onOpenTrackInserts,
}) => {
  const [view, setView] = useState<MixerView>('mix');
  const [coachOpen, setCoachOpen] = useState(false);
  const anySolo = timelineTracks.some((t) => t.solo);
  const { activeChannels, totalActive } = computeActiveOutputChannels(
    audioOutputMode,
    maxOutputChannels,
    timelineTracks.map((t) => parseTrackOutputRoute(t.outputRoute))
  );

  return (
    <div className="flex flex-col gap-3 h-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-sm font-semibold text-[#f1f5f9]">
            Channel &amp; Bus Mixer · Bank {activeBank}
          </h2>
          <p className="text-xs text-[#8894aa] mt-0.5">
            Track strips, aux sends, bus levels, and tick-stamped automation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div
            role="group"
            aria-label="Mixer View"
            className="flex items-center bg-[#0b0e15] border border-[#222836] rounded p-0.5 text-[11px]"
          >
            {(
              [
                { id: 'mix', label: 'Mix' },
                { id: 'io', label: 'I/O' },
              ] as { id: MixerView; label: string }[]
            ).map((v) => (
              <button
                key={v.id}
                type="button"
                data-testid={`mixer-view-${v.id}`}
                aria-pressed={view === v.id}
                onClick={() => setView(v.id)}
                className={`px-2 py-1 rounded font-semibold cursor-pointer ${
                  view === v.id ? 'bg-sky-600 text-white' : 'text-[#8e9ab0] hover:text-white'
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
          {onAutomationModeChange && (
            <div
              role="group"
              aria-label="Automation Mode"
              data-testid="mixer-automation-mode"
              className="flex items-center bg-[#0b0e15] border border-[#222836] rounded p-0.5 text-[11px]"
            >
              <span className="px-1.5 font-mono text-[10px] text-[#7f8ba3] flex items-center gap-1">
                <Activity className="w-3 h-3" /> Auto:
              </span>
              {(['off', 'read', 'touch'] as AutomationMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  data-testid={`auto-mode-${m}`}
                  aria-pressed={automationMode === m}
                  onClick={() => onAutomationModeChange(m)}
                  className={`px-2 py-0.5 rounded font-semibold uppercase text-[10px] cursor-pointer ${
                    automationMode === m
                      ? m === 'touch'
                        ? 'bg-rose-600 text-white'
                        : m === 'read'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-[#2a3245] text-[#e2e8f0]'
                      : 'text-[#8e9ab0] hover:text-white'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center bg-[#0b0e15] border border-[#222836] rounded p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => onToggleHtmlAudioFallback(false)}
              aria-pressed={!htmlAudioFallback}
              className={`px-2 py-1 rounded font-medium cursor-pointer ${
                !htmlAudioFallback ? 'bg-emerald-600 text-white font-semibold' : 'text-[#8e9ab0] hover:text-white'
              }`}
            >
              Web Audio ({audioState})
            </button>
            <button
              type="button"
              onClick={() => onToggleHtmlAudioFallback(true)}
              aria-pressed={htmlAudioFallback}
              className={`px-2 py-1 rounded font-medium cursor-pointer ${
                htmlAudioFallback ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-[#8e9ab0] hover:text-white'
              }`}
            >
              Mobile &lt;audio&gt;
            </button>
          </div>
          {onAnalyzeMixCoach && (
            <button
              type="button"
              data-testid="ai-mix-coach-btn"
              aria-expanded={coachOpen}
              aria-busy={isAnalyzingMix}
              disabled={isAnalyzingMix}
              onClick={() => {
                const next = !coachOpen;
                setCoachOpen(next);
                if (next && !mixCoachResult) onAnalyzeMixCoach();
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded border text-[11px] font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-wait ${
                coachOpen
                  ? 'bg-violet-600 border-violet-400 text-white'
                  : 'bg-[#1c2231] hover:bg-[#262e42] border-[#303a52] text-violet-200'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              {isAnalyzingMix ? 'Analyzing…' : 'AI Mix Coach'}
            </button>
          )}
          <button
            type="button"
            onClick={onTestSound}
            className="px-2.5 py-1.5 rounded bg-[#1c2231] hover:bg-[#262e42] border border-[#303a52] text-[11px] font-semibold text-[#e2e8f0] cursor-pointer"
          >
            Test Chime
          </button>
        </div>
      </div>

      {coachOpen && onAnalyzeMixCoach && (
        <section
          data-testid="ai-mix-coach-panel"
          aria-label="AI Mix Coach"
          className="rounded-md border border-violet-500/30 bg-[#0d0f1c] p-3 flex flex-col gap-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="font-display text-xs font-semibold text-[#f1f5f9]">AI Mix Coach</h3>
              {mixCoachResult && (
                <span
                  data-testid="ai-mix-coach-source"
                  className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold border ${
                    mixCoachResult.source === 'gemini'
                      ? 'bg-violet-900/50 border-violet-400/50 text-violet-200'
                      : 'bg-slate-800 border-slate-500/50 text-slate-200'
                  }`}
                >
                  {mixCoachResult.source === 'gemini' ? 'Gemini AI' : 'Local DSP'}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="ai-mix-coach-reanalyze"
                disabled={isAnalyzingMix}
                onClick={() => onAnalyzeMixCoach()}
                className="px-2 py-1 rounded bg-[#1c2231] hover:bg-[#262e42] border border-[#303a52] text-[11px] font-semibold text-[#e2e8f0] cursor-pointer disabled:opacity-50 disabled:cursor-wait"
              >
                {isAnalyzingMix ? 'Analyzing…' : 'Re-analyze'}
              </button>
              <button
                type="button"
                data-testid="ai-mix-coach-apply"
                disabled={!mixCoachResult || !onApplyMixCoach || isAnalyzingMix}
                onClick={() => onApplyMixCoach?.()}
                className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-[11px] font-semibold text-white cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Apply Mix
              </button>
              <div
                role="group"
                aria-label="A/B Compare"
                data-testid="ai-mix-coach-ab"
                className="flex items-center bg-[#0b0e15] border border-[#222836] rounded p-0.5 text-[11px]"
              >
                <span className="px-1.5 font-mono text-[10px] text-[#7f8ba3]">A/B Compare</span>
                {(
                  [
                    { id: 'original', label: 'Original' },
                    { id: 'ai', label: 'AI Mix' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`ai-mix-coach-ab-${opt.id}`}
                    aria-pressed={mixCoachAbMode === opt.id}
                    disabled={!onToggleMixCoachAb || !mixCoachResult}
                    onClick={() => {
                      if (mixCoachAbMode !== opt.id) onToggleMixCoachAb?.();
                    }}
                    className={`px-2 py-0.5 rounded font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      mixCoachAbMode === opt.id ? 'bg-sky-600 text-white' : 'text-[#8e9ab0] hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                data-testid="ai-mix-coach-undo"
                disabled={!canUndoMixCoach || !onUndoMixCoach}
                onClick={() => onUndoMixCoach?.()}
                className="px-2 py-1 rounded bg-[#1c2231] hover:bg-[#262e42] border border-[#303a52] text-[11px] font-semibold text-[#e2e8f0] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Undo
              </button>
            </div>
          </div>

          {isAnalyzingMix && !mixCoachResult && (
            <p role="status" className="text-[11px] text-[#8894aa]">
              Analyzing your mix…
            </p>
          )}
          {!isAnalyzingMix && !mixCoachResult && (
            <p className="text-[11px] text-[#8894aa]">No analysis yet — click Re-analyze to get mix suggestions.</p>
          )}
          {mixCoachResult && (
            <>
              <p data-testid="ai-mix-coach-summary" className="text-[11px] leading-snug text-[#c8d2e6]">
                {mixCoachResult.summary}
              </p>
              <div className="overflow-x-auto">
                <table data-testid="ai-mix-coach-table" className="w-full text-[11px] text-left">
                  <thead>
                    <tr className="font-mono text-[10px] uppercase tracking-wider text-[#7f8ba3]">
                      <th className="py-1 pr-2 font-medium">Track</th>
                      <th className="py-1 px-2 font-medium text-right">Gain</th>
                      <th className="py-1 px-2 font-medium text-right">Pan</th>
                      <th className="py-1 px-2 font-medium text-right">Lo</th>
                      <th className="py-1 px-2 font-medium text-right">Mid</th>
                      <th className="py-1 px-2 font-medium text-right">Hi</th>
                      <th className="py-1 pl-2 font-medium">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#171c28]">
                    {mixCoachResult.tracks.map((rec) => (
                      <tr key={rec.trackId} data-testid={`ai-mix-coach-row-${rec.trackId}`} className="text-[#dce2ee]">
                        <td className="py-1 pr-2 max-w-[140px] truncate font-semibold">{rec.trackName}</td>
                        <td className="py-1 px-2 text-right font-mono tabular-nums text-amber-300">
                          {Math.round(rec.gain * 100)}%
                        </td>
                        <td className="py-1 px-2 text-right font-mono tabular-nums text-sky-300">
                          {formatPan(rec.pan)}
                        </td>
                        <td className="py-1 px-2 text-right font-mono tabular-nums">{formatDb(rec.eqLowDb)}</td>
                        <td className="py-1 px-2 text-right font-mono tabular-nums">{formatDb(rec.eqMidDb)}</td>
                        <td className="py-1 px-2 text-right font-mono tabular-nums">{formatDb(rec.eqHighDb)}</td>
                        <td className="py-1 pl-2 text-[#8894aa]">{rec.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}

      {view === 'io' && (
        <div className="flex flex-col gap-3 overflow-y-auto">
          <section
            data-testid="mixer-io-settings"
            aria-label="Audio Output Settings"
            className="rounded-md border border-[#222a3d] bg-[#0b0e17] p-3 flex flex-col gap-3"
          >
            <h3 className="font-display text-xs font-semibold text-[#f1f5f9]">Audio Output Settings</h3>

            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#7f8ba3]">Output Mode</span>
              <div
                role="group"
                aria-label="Output Mode"
                data-testid="mixer-output-mode"
                className="flex items-center bg-[#0b0e15] border border-[#222836] rounded p-0.5 text-[11px]"
              >
                {OUTPUT_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`output-mode-${opt.id}`}
                    aria-pressed={audioOutputMode === opt.id}
                    disabled={!onAudioOutputModeChange}
                    onClick={() => onAudioOutputModeChange?.(opt.id)}
                    className={`px-2 py-1 rounded font-semibold cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 ${
                      audioOutputMode === opt.id ? 'bg-emerald-600 text-white' : 'text-[#8e9ab0] hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="mixer-output-device"
                className="font-mono text-[10px] uppercase tracking-wider text-[#7f8ba3]"
              >
                Output Device
              </label>
              <select
                id="mixer-output-device"
                data-testid="mixer-output-device"
                value={audioOutputDeviceId}
                disabled={!onAudioOutputDeviceChange}
                onChange={(e) => onAudioOutputDeviceChange?.(e.target.value)}
                className="min-w-[180px] max-w-[320px] bg-[#0b0e15] border border-[#222836] rounded px-2 py-1 text-[11px] text-[#e2e8f0]"
              >
                <option value="">Default Output</option>
                {audioOutputDevices
                  .filter((d) => d.deviceId !== '' && d.deviceId !== 'default')
                  .map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                data-testid="mixer-output-refresh"
                onClick={() => onRefreshAudioOutputs?.()}
                disabled={!onRefreshAudioOutputs}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#1c2231] hover:bg-[#262e42] border border-[#303a52] text-[11px] font-semibold text-[#e2e8f0] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <RefreshCw className="w-3 h-3" /> Refresh
              </button>
              {outputStatusMessage && (
                <span role="status" data-testid="mixer-output-status" className="text-[11px] text-amber-300">
                  {outputStatusMessage}
                </span>
              )}
            </div>

            <div data-testid="mixer-active-channels" className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#7f8ba3]">
                Active Output Channels
              </span>
              <span className="px-1.5 py-0.5 rounded bg-[#141a2a] border border-[#303a52] font-mono text-[10px] text-[#c8d2e6]">
                Hardware: {maxOutputChannels} ch
              </span>
              {audioOutputMode !== 'off' && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-900/50 border border-emerald-500/40 font-mono text-[10px] text-emerald-200">
                  1–2 (Main)
                </span>
              )}
              {activeChannels
                .filter((ch) => ch > 2)
                .map((ch) => (
                  <span
                    key={ch}
                    className="px-1.5 py-0.5 rounded bg-violet-900/50 border border-violet-500/40 font-mono text-[10px] text-violet-200"
                  >
                    {ch}
                  </span>
                ))}
              <span
                data-testid="mixer-active-channel-count"
                className="px-1.5 py-0.5 rounded bg-[#141a2a] border border-amber-500/40 font-mono text-[10px] text-amber-200"
              >
                {totalActive} active ch
              </span>
            </div>

            <p className="text-[11px] leading-snug text-[#8894aa]">
              Direct outs (USB 3–26) bypass Master Volume, Perform FX, Compressor, Analyser/Resample, and Synth Bus
              FX. Live pad hits follow the Drum/Submix buses; only Timeline Tracks have a per-track AUDIO OUT.
            </p>
          </section>

          <section data-testid="mixer-io-tracks" aria-label="Track Audio Outs" className="flex flex-col gap-1.5">
            {timelineTracks.length === 0 && (
              <p className="text-[11px] text-[#8894aa]">
                No timeline tracks yet — create one to assign a direct output.
              </p>
            )}
            {timelineTracks.map((trk) => {
              const route = parseTrackOutputRoute(trk.outputRoute);
              const isMain = route === 'main';
              const unavailable = !isMain && !isRouteAvailableForChannelCount(route, maxOutputChannels);
              return (
                <div
                  key={trk.id}
                  data-testid={`io-track-row-${trk.id}`}
                  className="flex flex-wrap items-center gap-2 rounded-md border border-[#222a3c] bg-[#0d1018] px-2.5 py-1.5"
                >
                  <span className="w-32 truncate text-xs font-semibold text-[#e6edf8]">{trk.name}</span>
                  <label className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[#7f8ba3]">
                    AUDIO OUT
                    <select
                      data-testid={`track-audio-out-${trk.id}`}
                      aria-label={`${trk.name} Audio Out`}
                      value={route}
                      disabled={!onUpdateTimelineTrack}
                      onChange={(e) =>
                        onUpdateTimelineTrack?.(trk.id, { outputRoute: parseTrackOutputRoute(e.target.value) })
                      }
                      className="bg-[#0b0e15] border border-[#222836] rounded px-1.5 py-0.5 text-[11px] normal-case tracking-normal text-[#e2e8f0]"
                    >
                      {TRACK_OUTPUT_ROUTES.map((r) => (
                        <option key={r.id} value={r.id}>
                          {describeRoute(r.id)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!isMain && (
                    <label className="flex items-center gap-1 text-[11px] text-[#c8d2e6] cursor-pointer">
                      <input
                        type="checkbox"
                        data-testid={`track-direct-${trk.id}`}
                        checked={trk.routeRemoveFromMain === true}
                        disabled={!onUpdateTimelineTrack}
                        onChange={(e) => onUpdateTimelineTrack?.(trk.id, { routeRemoveFromMain: e.target.checked })}
                      />
                      Direct (skip Main 1-2)
                    </label>
                  )}
                  {unavailable && (
                    <span data-testid={`track-route-warning-${trk.id}`} className="text-[10px] text-amber-300">
                      fallback to 1-2 on {maxOutputChannels}ch device
                    </span>
                  )}
                </div>
              );
            })}
          </section>
        </div>
      )}

      {view === 'mix' && (
        <>
      {/* PR 09: Per-Track Mixer Strips (Gain, Pan, Aux Sends, Mute, Solo, Meter) */}
      {timelineTracks.length > 0 && onUpdateTimelineTrack && (
        <div
          data-testid="mixer-track-strips"
          className="grid grid-cols-2 sm:grid-cols-4 gap-2"
        >
          {timelineTracks.map((trk) => {
            const effectiveAudible = !trk.muted && (!anySolo || trk.solo);
            const meterPct = effectiveAudible ? Math.min(100, Math.round(trk.gain * 72)) : 4;
            const panStr =
              Math.abs(trk.pan) < 0.04
                ? 'C'
                : trk.pan < 0
                  ? `L${Math.round(Math.abs(trk.pan) * 100)}`
                  : `R${Math.round(trk.pan * 100)}`;

            return (
              <div
                key={trk.id}
                data-testid={`mixer-strip-${trk.id}`}
                className="bg-[#0d1018] border border-[#222a3c] rounded-md p-2.5 flex flex-col gap-2"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-semibold text-[#e6edf8] truncate">{trk.name}</span>
                  {parseTrackOutputRoute(trk.outputRoute) !== 'main' && (
                    <span
                      data-testid={`mixer-strip-route-${trk.id}`}
                      title={`Audio out: ${describeRoute(parseTrackOutputRoute(trk.outputRoute))}`}
                      className="px-1 py-0.5 rounded bg-violet-900/60 border border-violet-500/40 font-mono text-[9px] text-violet-200 shrink-0 ml-auto"
                    >
                      {describeRouteBadge(parseTrackOutputRoute(trk.outputRoute))}
                    </span>
                  )}
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      aria-label={`Mute ${trk.name}`}
                      aria-pressed={trk.muted}
                      onClick={() => onUpdateTimelineTrack(trk.id, { muted: !trk.muted })}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                        trk.muted ? 'bg-rose-600 text-white' : 'bg-[#1a2030] text-[#8f9bb2] hover:text-white'
                      }`}
                    >
                      M
                    </button>
                    <button
                      type="button"
                      aria-label={`Solo ${trk.name}`}
                      aria-pressed={trk.solo}
                      onClick={() => onUpdateTimelineTrack(trk.id, { solo: !trk.solo })}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                        trk.solo ? 'bg-amber-400 text-slate-950' : 'bg-[#1a2030] text-[#8f9bb2] hover:text-white'
                      }`}
                    >
                      S
                    </button>
                    {onOpenTrackInserts && (
                      <button
                        type="button"
                        data-testid={`track-fx-btn-${trk.id}`}
                        aria-label={`${trk.name} Plugin Inserts`}
                        aria-pressed={selectedInsertTrackId === trk.id}
                        onClick={() => onOpenTrackInserts(trk.id)}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                          selectedInsertTrackId === trk.id
                            ? 'bg-sky-600 text-white'
                            : (trackInsertCounts?.[trk.id] ?? 0) > 0
                              ? 'bg-amber-500/25 border border-amber-400/60 text-amber-200'
                              : 'bg-[#1a2030] text-[#8f9bb2] hover:text-white'
                        }`}
                      >
                        FX{(trackInsertCounts?.[trk.id] ?? 0) > 0 ? ` ${trackInsertCounts![trk.id]}` : ''}
                      </button>
                    )}
                  </div>
                </div>

                {/* Output Level Meter Bar */}
                <div className="h-1.5 rounded-full bg-[#151b29] overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      effectiveAudible ? 'bg-gradient-to-r from-emerald-500 via-amber-400 to-rose-400' : 'bg-[#2a3348]'
                    }`}
                    style={{ width: `${meterPct}%` }}
                  />
                </div>

                {/* Gain */}
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-center justify-between font-mono text-[10px] text-[#8c97ae]">
                    <span>Gain</span>
                    <span className="text-amber-300 tabular-nums">{Math.round(trk.gain * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    aria-label={`${trk.name} Gain`}
                    min={0}
                    max={1.4}
                    step={0.02}
                    value={trk.gain}
                    onChange={(e) => onUpdateTimelineTrack(trk.id, { gain: Number(e.target.value) })}
                    className="studio-slider w-full"
                  />
                </div>

                {/* Pan */}
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-center justify-between font-mono text-[10px] text-[#8c97ae]">
                    <span>Pan</span>
                    <span className="text-sky-300 tabular-nums">{panStr}</span>
                  </div>
                  <input
                    type="range"
                    aria-label={`${trk.name} Pan`}
                    min={-1}
                    max={1}
                    step={0.05}
                    value={trk.pan}
                    onChange={(e) => onUpdateTimelineTrack(trk.id, { pan: Number(e.target.value) })}
                    className="studio-slider w-full"
                  />
                </div>

                {/* 3-band EQ (Lo shelf 120 Hz / Mid peak 1 kHz / Hi shelf 8 kHz) */}
                <div
                  data-testid={`mixer-strip-eq-${trk.id}`}
                  className="grid grid-cols-3 gap-1.5 pt-1 border-t border-[#181f30]"
                >
                  {EQ_BANDS.map((band) => {
                    const db = trk[band.key] ?? 0;
                    return (
                      <div key={band.key}>
                        <div className="flex justify-between font-mono text-[9px] text-[#7c88a1]">
                          <span>{band.label}</span>
                          <span className="tabular-nums">{formatDb(db)}</span>
                        </div>
                        <input
                          type="range"
                          aria-label={`${trk.name} EQ ${band.label}`}
                          data-testid={`mixer-eq-${band.key}-${trk.id}`}
                          min={-12}
                          max={12}
                          step={0.5}
                          value={db}
                          onChange={(e) => onUpdateTimelineTrack(trk.id, { [band.key]: Number(e.target.value) })}
                          onDoubleClick={() => onUpdateTimelineTrack(trk.id, { [band.key]: 0 })}
                          title="Double-click to reset to 0 dB"
                          className="studio-slider w-full"
                        />
                      </div>
                    );
                  })}
                </div>

                {/* Aux Sends */}
                <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[#181f30]">
                  <div>
                    <div className="flex justify-between font-mono text-[9px] text-[#7c88a1]">
                      <span>Rev</span>
                      <span>{Math.round(trk.reverbSend * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      aria-label={`${trk.name} Reverb Send`}
                      min={0}
                      max={1}
                      step={0.05}
                      value={trk.reverbSend}
                      onChange={(e) => onUpdateTimelineTrack(trk.id, { reverbSend: Number(e.target.value) })}
                      className="studio-slider w-full"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between font-mono text-[9px] text-[#7c88a1]">
                      <span>Dly</span>
                      <span>{Math.round(trk.delaySend * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      aria-label={`${trk.name} Delay Send`}
                      min={0}
                      max={1}
                      step={0.05}
                      value={trk.delaySend}
                      onChange={(e) => onUpdateTimelineTrack(trk.id, { delaySend: Number(e.target.value) })}
                      className="studio-slider w-full"
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Recorded Automation Lanes Summary */}
      {automationLanes.length > 0 && (
        <div
          data-testid="mixer-automation-lanes"
          className="rounded-md border border-[#222a3d] bg-[#0b0e17] px-2.5 py-2 flex flex-wrap items-center gap-2"
        >
          <span className="font-mono text-[10px] uppercase tracking-wider text-[#7f8ba3]">
            Recorded Automation:
          </span>
          {automationLanes.map((lane) => (
            <span
              key={lane.id}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#141a2a] border border-emerald-500/30 font-mono text-[10px] text-emerald-200"
            >
              <span>
                {lane.label} ({lane.points.length} pts)
              </span>
              {onClearAutomationLane && (
                <button
                  type="button"
                  aria-label={`Clear ${lane.label} automation`}
                  onClick={() => onClearAutomationLane(lane.target)}
                  className="text-rose-300 hover:text-rose-200 cursor-pointer"
                >
                  <Trash2 className="w-2.5 h-2.5" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {/* Main Output Buses (Preserved from V1/Release 1) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="bg-[#0d1018] border border-[#202636] rounded-md p-2.5">
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="mix-drums" className="text-xs font-semibold text-[#e2e8f0]">
              Sampler Bus
            </label>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-amber-300 tabular-nums">
                {Math.round(drumVolume * 100)}%
              </span>
              <button
                type="button"
                onClick={onToggleDrumMute}
                aria-label={drumMuted ? 'Unmute Sampler Bus' : 'Mute Sampler Bus'}
                className={`p-1 rounded cursor-pointer ${
                  drumMuted ? 'bg-rose-600 text-white' : 'bg-[#1a202d] text-[#9aa5ba] hover:text-white'
                }`}
              >
                {drumMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
          <input
            id="mix-drums"
            type="range"
            min={0}
            max={1.2}
            step={0.02}
            value={drumVolume}
            onChange={(e) => onDrumVolumeChange(Number(e.target.value))}
            className="studio-slider w-full"
          />
        </div>

        <div className="bg-[#0d1018] border border-[#202636] rounded-md p-2.5">
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="mix-synth" className="text-xs font-semibold text-[#e2e8f0]">
              AI Synth Bus
            </label>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-amber-300 tabular-nums">
                {Math.round(synthVolume * 100)}%
              </span>
              <button
                type="button"
                onClick={onToggleSynthMute}
                aria-label={synthMuted ? 'Unmute AI Synth Bus' : 'Mute AI Synth Bus'}
                className={`p-1 rounded cursor-pointer ${
                  synthMuted ? 'bg-rose-600 text-white' : 'bg-[#1a202d] text-[#9aa5ba] hover:text-white'
                }`}
              >
                {synthMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
          <input
            id="mix-synth"
            type="range"
            min={0}
            max={1.2}
            step={0.02}
            value={synthVolume}
            onChange={(e) => onSynthVolumeChange(Number(e.target.value))}
            className="studio-slider w-full"
          />
        </div>

        <div className="bg-[#0d1018] border border-[#202636] rounded-md p-2.5">
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="mix-master" className="text-xs font-semibold text-[#e2e8f0]">
              Master Out
            </label>
            <span className="font-mono text-xs text-emerald-400 tabular-nums">
              {Math.round(masterVolume * 100)}%
            </span>
          </div>
          <input
            id="mix-master"
            type="range"
            min={0}
            max={1.2}
            step={0.02}
            value={masterVolume}
            onChange={(e) => onMasterVolumeChange(Number(e.target.value))}
            className="studio-slider w-full"
          />
        </div>
      </div>

      {/* Epic 5: Submix buses (feed master directly, bypassing the Sampler Bus) */}
      {onSubmixVolumeChange && (
        <div data-testid="mixer-submix-buses" className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {(
            [
              { id: 'sub1', label: 'Submix 1', volume: sub1Volume, muted: sub1Muted },
              { id: 'sub2', label: 'Submix 2', volume: sub2Volume, muted: sub2Muted },
            ] as const
          ).map((bus) => (
            <div key={bus.id} className="bg-[#0d1018] border border-[#202636] rounded-md p-2.5">
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor={`mix-${bus.id}`} className="text-xs font-semibold text-[#e2e8f0]">
                  {bus.label}
                </label>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-amber-300 tabular-nums">
                    {Math.round(bus.volume * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => onToggleSubmixMute?.(bus.id)}
                    disabled={!onToggleSubmixMute}
                    aria-label={bus.muted ? `Unmute ${bus.label}` : `Mute ${bus.label}`}
                    aria-pressed={bus.muted}
                    className={`p-1 rounded cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      bus.muted ? 'bg-rose-600 text-white' : 'bg-[#1a202d] text-[#9aa5ba] hover:text-white'
                    }`}
                  >
                    {bus.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
              <input
                id={`mix-${bus.id}`}
                type="range"
                min={0}
                max={1.2}
                step={0.02}
                value={bus.volume}
                onChange={(e) => onSubmixVolumeChange(bus.id, Number(e.target.value))}
                className="studio-slider w-full"
              />
            </div>
          ))}
        </div>
      )}

      {/* Bank Pads Strip Table */}
      <div className="flex-1 overflow-y-auto max-h-[160px] rounded-md border border-[#1f2533] bg-[#0a0d14] divide-y divide-[#171c28]">
        {pads.map((pad) => (
          <div
            key={pad.id}
            className={`grid ${
              onSubmixVolumeChange ? 'grid-cols-[64px_1fr_110px_96px_54px]' : 'grid-cols-[64px_1fr_110px_54px]'
            } items-center gap-2 px-3 py-1.5 text-xs`}
          >
            <span className="font-mono text-[11px] text-[#8f9bb0]">{pad.id}</span>
            <span className="text-[#dce2ee] truncate">{pad.name}</span>
            <input
              type="range"
              aria-label={`${pad.id} ${pad.name} Level`}
              min={0.1}
              max={1.4}
              step={0.02}
              value={pad.gain}
              onChange={(e) => onUpdatePad(pad.id, { gain: Number(e.target.value) })}
              className="studio-slider w-full"
            />
            {onSubmixVolumeChange && (
              <div role="group" aria-label={`${pad.id} submix`} className="flex items-center gap-0.5">
                {PAD_SUBMIX_OPTIONS.map((opt) => {
                  const active = (pad.submix ?? 'drum') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      title={opt.title}
                      aria-label={`${pad.id} route to ${opt.title}`}
                      aria-pressed={active}
                      onClick={() => onUpdatePad(pad.id, { submix: opt.id })}
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold cursor-pointer ${
                        active ? 'bg-violet-600 text-white' : 'bg-[#1a202d] text-[#9aa5ba] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}
            <button
              type="button"
              onClick={() => onUpdatePad(pad.id, { muted: !pad.muted })}
              className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                pad.muted
                  ? 'bg-rose-600 text-white'
                  : 'bg-[#1a202d] text-[#9aa5ba] hover:text-white'
              }`}
            >
              {pad.muted ? 'Muted' : 'Mute'}
            </button>
          </div>
        ))}
      </div>
        </>
      )}
    </div>
  );
};
