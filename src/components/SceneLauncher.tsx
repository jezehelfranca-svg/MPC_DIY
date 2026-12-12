/**
 * Performance Scene Launcher (PR 05).
 *
 * Mirrors Bank B (7 Scene slots + Hold toggle) on screen so full performance
 * arrangement works identically with or without a hardware controller.
 * Always indicates current, queued, and held states with both text labels and color.
 */
import React, { useMemo } from 'react';
import {
  Circle,
  Download,
  Lock,
  Pencil,
  Play,
  Radio,
  Sparkles,
  Square,
  Unlock,
} from 'lucide-react';
import {
  compileFlowPlan,
  getSceneDurationSteps,
  ticksToSeconds,
  type FlowArrangement,
  type FlowRuntimeState,
  type PlaybackSource,
} from '../engine/flow';
import type { BankBMode } from '../engine/midi/profiles';
import type { PadAccentColor, SequencePattern } from '../engine/sequencerLogic';

export interface SceneLauncherProps {
  sequences: SequencePattern[];
  flowArrangement: FlowArrangement | null;
  flowRuntime: FlowRuntimeState | null;
  playbackSource: PlaybackSource;
  isPlaying: boolean;
  bpm: number;
  captureRouteArmed: boolean;
  bankBMode: BankBMode;
  isExportingWav: boolean;
  onLoadNightLine: () => void;
  onLoadFullSongDemo: () => void;
  onTogglePlayFlow: () => void;
  onLaunchScene: (sceneId: string) => void;
  onToggleHold: () => void;
  onToggleCaptureRoute: () => void;
  onToggleUseAlternateExits: () => void;
  onBankBModeChange: (mode: BankBMode) => void;
  onEditSceneSequence: (seqId: string) => void;
  onExportPlanWav: () => void;
  onOpenMidiSettings: () => void;
}

const SCENE_COLOR_BORDER: Record<PadAccentColor, string> = {
  rose: 'border-rose-500/60',
  amber: 'border-amber-500/60',
  sky: 'border-sky-500/60',
  emerald: 'border-emerald-500/60',
  violet: 'border-violet-500/60',
};

const SCENE_COLOR_DOT: Record<PadAccentColor, string> = {
  rose: 'bg-rose-400',
  amber: 'bg-amber-400',
  sky: 'bg-sky-400',
  emerald: 'bg-emerald-400',
  violet: 'bg-violet-400',
};

export const SceneLauncher: React.FC<SceneLauncherProps> = ({
  sequences,
  flowArrangement,
  flowRuntime,
  playbackSource,
  isPlaying,
  bpm,
  captureRouteArmed,
  bankBMode,
  isExportingWav,
  onLoadNightLine,
  onLoadFullSongDemo,
  onTogglePlayFlow,
  onLaunchScene,
  onToggleHold,
  onToggleCaptureRoute,
  onToggleUseAlternateExits,
  onBankBModeChange,
  onEditSceneSequence,
  onExportPlanWav,
  onOpenMidiSettings,
}) => {
  const flowPlaying = isPlaying && playbackSource === 'flow';
  const compiled = useMemo(
    () => (flowArrangement ? compileFlowPlan(flowArrangement, sequences) : null),
    [flowArrangement, sequences]
  );

  if (!flowArrangement || flowArrangement.scenes.length === 0) {
    return (
      <div
        data-testid="scene-launcher-empty"
        className="flex-1 flex flex-col items-center justify-center gap-3 rounded-md border border-[#212736] bg-[#0a0d14] p-6 text-center"
      >
        <Sparkles className="w-6 h-6 text-amber-400" />
        <div className="max-w-md">
          <h3 className="text-sm font-semibold text-white">No Performance Scenes Yet</h3>
          <p className="text-xs text-[#8d98ae] mt-1">
            Load the <strong>Night Line</strong> 64-bar reference song (7 scenes, 96 BPM) or switch to the Flow tab to group your Song blocks into reusable scenes.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            data-testid="load-full-song-demo-btn"
            onClick={onLoadFullSongDemo}
            className="px-3.5 py-2 rounded bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Load Full Demo (9 Sections · 56 Bars)</span>
          </button>
          <button
            type="button"
            data-testid="load-night-line-btn"
            onClick={onLoadNightLine}
            className="px-3.5 py-2 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Load Night Line (64 Bars · 96 BPM)</span>
          </button>
        </div>
      </div>
    );
  }

  // Build up to 7 Bank B slots from bankBSlots or scene order
  const slotSceneIds: (string | null)[] = Array.from({ length: 7 }, (_, i) => {
    const explicit = flowArrangement.bankBSlots?.[i];
    if (explicit && flowArrangement.scenes.some((s) => s.id === explicit)) return explicit;
    return flowArrangement.scenes[i]?.id ?? null;
  });

  const activeSceneId = flowPlaying ? flowRuntime?.currentSceneId ?? null : null;
  const pendingLaunch = flowPlaying ? flowRuntime?.pendingLaunch ?? null : null;
  const holdActive = flowRuntime?.hold ?? false;
  const activeBarInScene = flowRuntime ? Math.floor(flowRuntime.localStep / 16) + 1 : 1;

  return (
    <div
      data-testid="scene-launcher"
      className="flex-1 flex flex-col gap-2.5 rounded-md border border-[#212736] bg-[#0a0d14] p-3 overflow-y-auto"
    >
      {/* Top Performance Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1c2230]">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="play-flow-btn"
            onClick={onTogglePlayFlow}
            className={`px-3 py-1.5 rounded text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
              flowPlaying
                ? 'bg-rose-600 hover:bg-rose-500 text-white'
                : 'bg-teal-500 hover:bg-teal-400 text-slate-950'
            }`}
          >
            {flowPlaying ? (
              <>
                <Square className="w-3 h-3 fill-current" />
                <span>Stop Flow</span>
              </>
            ) : (
              <>
                <Play className="w-3 h-3 fill-current" />
                <span>Play Flow</span>
              </>
            )}
          </button>

          <button
            type="button"
            data-testid="capture-route-btn"
            aria-pressed={captureRouteArmed}
            onClick={onToggleCaptureRoute}
            title="Record the exact sequence of launched scenes into a replayable Performance Take"
            className={`px-2.5 py-1.5 rounded text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors border ${
              captureRouteArmed
                ? 'bg-rose-600/25 border-rose-400 text-rose-200'
                : 'bg-[#171c29] hover:bg-[#20273a] border-[#2a3348] text-[#c7d0e0]'
            }`}
          >
            <Circle className={`w-3 h-3 ${captureRouteArmed ? 'fill-rose-500 text-rose-400 animate-pulse' : 'fill-current'}`} />
            <span>{captureRouteArmed ? 'Capturing Route' : 'Capture Route'}</span>
          </button>

          <button
            type="button"
            data-testid="skip-bridge-toggle"
            aria-pressed={!!flowArrangement.useAlternateExits}
            onClick={onToggleUseAlternateExits}
            title="Use alternate branch exits (e.g. Skip Bridge in Night Line)"
            className={`px-2.5 py-1.5 rounded text-xs font-semibold cursor-pointer transition-colors border ${
              flowArrangement.useAlternateExits
                ? 'bg-violet-600/25 border-violet-400 text-violet-200'
                : 'bg-[#171c29] hover:bg-[#20273a] border-[#2a3348] text-[#9aa5ba]'
            }`}
          >
            {flowArrangement.useAlternateExits ? 'Alt Exit: ON (Skip Bridge)' : 'Alt Exit: OFF'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Bank B Mode Toggle */}
          <div
            role="group"
            aria-label="Bank B Pad Role"
            className="flex items-center bg-[#0d111a] border border-[#242c3f] rounded p-0.5 text-[11px]"
          >
            <button
              type="button"
              onClick={() => onBankBModeChange('kit')}
              aria-pressed={bankBMode === 'kit'}
              className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                bankBMode === 'kit' ? 'bg-amber-500 text-slate-950' : 'text-[#8e9ab0] hover:text-white'
              }`}
            >
              Bank B: Kit
            </button>
            <button
              type="button"
              onClick={() => onBankBModeChange('perform')}
              aria-pressed={bankBMode === 'perform'}
              className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                bankBMode === 'perform' ? 'bg-teal-500 text-slate-950' : 'text-[#8e9ab0] hover:text-white'
              }`}
            >
              Bank B: Perform
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenMidiSettings}
            className="px-2 py-1.5 rounded bg-[#171c29] hover:bg-[#222a3d] border border-[#2a3348] text-[#cbd5e1] text-xs font-medium flex items-center gap-1 cursor-pointer"
          >
            <Radio className="w-3.5 h-3.5 text-amber-400" />
            <span>MIDI</span>
          </button>

          <button
            type="button"
            data-testid="export-plan-wav-btn"
            onClick={onExportPlanWav}
            disabled={isExportingWav || !compiled?.ok}
            className="px-2.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isExportingWav ? 'Rendering...' : 'Export Plan WAV'}</span>
          </button>

          <button
            type="button"
            data-testid="load-full-song-demo-btn"
            onClick={onLoadFullSongDemo}
            title="Load Midnight Skyline — 9-section full song demo (Intro → Verse 1 → Pre-Chorus → Chorus → Verse 2 → Bridge → Pre-Chorus → Chorus → Outro)"
            className="px-2.5 py-1.5 rounded bg-violet-600/25 hover:bg-violet-600/40 border border-violet-400/50 text-violet-100 text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Full Demo (9)</span>
          </button>

          <button
            type="button"
            data-testid="load-night-line-btn"
            onClick={onLoadNightLine}
            title="Load Night Line 64-bar reference song"
            className="px-2.5 py-1.5 rounded bg-[#1b202e] hover:bg-[#262d40] border border-amber-500/40 text-amber-200 text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Night Line</span>
          </button>
        </div>
      </div>

      {/* Live Status Strip */}
      <div
        data-testid="scene-launcher-status"
        className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#0f1420] border border-[#1f2738] font-mono text-[11px]"
      >
        <div className="flex flex-wrap items-center gap-2 text-[#cbd5e1]">
          <span>
            Status:{' '}
            <strong className={flowPlaying ? 'text-emerald-300' : 'text-[#8e9ab0]'}>
              {flowPlaying ? 'PERFORMING' : 'STOPPED'}
            </strong>
          </span>
          {flowPlaying && activeSceneId && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Active:{' '}
                <strong className="text-sky-300">
                  {flowArrangement.scenes.find((s) => s.id === activeSceneId)?.name ?? activeSceneId}
                </strong>{' '}
                (Bar {activeBarInScene})
              </span>
            </>
          )}
          {pendingLaunch && (
            <>
              <span aria-hidden="true">·</span>
              <span data-testid="queued-launch-badge" className="text-amber-300 font-bold">
                QUEUED: {flowArrangement.scenes.find((s) => s.id === pendingLaunch.sceneId)?.name} → Bar {pendingLaunch.targetBar}
              </span>
            </>
          )}
          {holdActive && (
            <>
              <span aria-hidden="true">·</span>
              <span data-testid="hold-status-badge" className="text-amber-300 font-bold">
                HELD (Repeating Scene)
              </span>
            </>
          )}
        </div>
        <div className="text-[#8490a8]">
          {compiled?.ok ? (
            <span data-testid="flow-plan-summary">
              Plan: {compiled.totalBars} bars · {Math.round(ticksToSeconds(compiled.totalTicks, bpm))}s @ {bpm} BPM
            </span>
          ) : (
            <span className="text-rose-300">{compiled?.error ?? 'Plan invalid'}</span>
          )}
        </div>
      </div>

      {/* 8 Performance Pads Grid (7 Scenes + Hold Toggle matching MPK Bank B) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 flex-1">
        {slotSceneIds.map((sceneId, slotIdx) => {
          const scene = sceneId ? flowArrangement.scenes.find((s) => s.id === sceneId) : null;
          if (!scene) {
            return (
              <div
                key={`empty-slot-${slotIdx}`}
                className="rounded-lg border border-dashed border-[#22293b] bg-[#0c1018] p-3 flex flex-col justify-between min-h-[112px] opacity-55"
              >
                <span className="font-mono text-[10px] text-[#6d7990]">BANK B · PAD {slotIdx + 1}</span>
                <span className="text-xs text-[#6d7990]">Empty Scene Slot</span>
              </div>
            );
          }

          const bars = Math.max(1, Math.round(getSceneDurationSteps(scene, sequences) / 16));
          const isCurrent = activeSceneId === scene.id;
          const isQueued = pendingLaunch?.sceneId === scene.id;
          const layerCount = scene.blocks.reduce((max, b) => Math.max(max, (b.layers?.length ?? 0) + 1), 1);
          const firstSeqId = scene.blocks[0]?.seqId;

          return (
            <div
              key={scene.id}
              data-testid={`scene-pad-${slotIdx}`}
              className={`rounded-lg border p-3 flex flex-col justify-between gap-2 min-h-[116px] transition-all ${
                isCurrent
                  ? 'bg-sky-950/55 border-sky-400 ring-2 ring-sky-400/35'
                  : isQueued
                    ? 'bg-amber-950/45 border-amber-400 ring-2 ring-amber-400/35'
                    : `bg-[#121723] hover:bg-[#171d2d] ${SCENE_COLOR_BORDER[scene.color]}`
              }`}
            >
              <div className="flex items-start justify-between gap-1.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${SCENE_COLOR_DOT[scene.color]}`} />
                    <span className="font-mono text-[10px] text-[#8490a8]">B{slotIdx + 1}</span>
                  </div>
                  <div className="text-sm font-semibold text-white truncate mt-0.5" title={scene.name}>
                    {scene.name}
                  </div>
                </div>
                {firstSeqId && (
                  <button
                    type="button"
                    aria-label={`Edit ${scene.name} in Grid`}
                    title={`Edit ${scene.name} pattern in Grid`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditSceneSequence(firstSeqId);
                    }}
                    className="p-1 rounded bg-[#1b2233] hover:bg-[#27314a] text-[#9aa5ba] hover:text-amber-300 cursor-pointer shrink-0"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                )}
              </div>

              <div className="font-mono text-[10px] text-[#8d98ae] flex items-center justify-between">
                <span>
                  {bars} {bars === 1 ? 'bar' : 'bars'} · {layerCount} {layerCount === 1 ? 'layer' : 'layers'}
                </span>
                {isCurrent && (
                  <span className="px-1.5 py-0.5 rounded bg-sky-500 text-slate-950 font-bold">
                    {holdActive ? 'HELD' : 'PLAYING'}
                  </span>
                )}
                {!isCurrent && isQueued && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 font-bold">
                    QUEUED · B{pendingLaunch!.targetBar}
                  </span>
                )}
              </div>

              <button
                type="button"
                data-testid={`launch-scene-${scene.id}`}
                onClick={() => onLaunchScene(scene.id)}
                className={`w-full py-1.5 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                  isQueued
                    ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                    : isCurrent
                      ? 'bg-sky-500/25 border border-sky-400/60 text-sky-200 hover:bg-sky-500/35'
                      : 'bg-[#1c2334] hover:bg-teal-600/35 border border-[#2b354d] hover:border-teal-400/60 text-[#dce3f0]'
                }`}
              >
                {isQueued ? 'Cancel Queue' : isCurrent ? 'Active Scene' : flowPlaying ? 'Queue Next Bar' : 'Start Here'}
              </button>
            </div>
          );
        })}

        {/* Pad 8: Hold Toggle */}
        <button
          type="button"
          data-testid="scene-hold-pad"
          aria-pressed={holdActive}
          onClick={onToggleHold}
          className={`rounded-lg border p-3 flex flex-col justify-between text-left min-h-[116px] cursor-pointer transition-all ${
            holdActive
              ? 'bg-amber-500 text-slate-950 border-amber-300 ring-2 ring-amber-400/50'
              : 'bg-[#141926] hover:bg-[#1c2233] border-amber-500/45 text-[#e5ebf5]'
          }`}
        >
          <div className="flex items-center justify-between w-full">
            <span className={`font-mono text-[10px] ${holdActive ? 'text-slate-900 font-bold' : 'text-amber-300'}`}>
              B8 · HOLD
            </span>
            {holdActive ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4 text-amber-400" />}
          </div>
          <div>
            <div className="text-sm font-bold">{holdActive ? 'HOLD: ON' : 'HOLD: OFF'}</div>
            <p className={`text-[11px] mt-0.5 leading-snug ${holdActive ? 'text-slate-900' : 'text-[#8d98ae]'}`}>
              Repeats the whole current scene without consuming counted returns.
            </p>
          </div>
        </button>
      </div>
    </div>
  );
};
