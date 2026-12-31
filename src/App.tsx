import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PadSourceOption as ArrangerPadSource } from './hooks/useArranger';
import { ChevronDown, Volume2 } from 'lucide-react';
import { TransportBar } from './components/TransportBar';
import type { LabSetup } from './engine/orbit/layers';
import { addLayerBacking } from './engine/orbit/rebuildLayers';
import { makeOrbit, type OrbitPatch } from './engine/orbit/pattern';
import { RebuildSong } from './components/RebuildSong';
import { MobileBottomDock } from './components/MobileBottomDock';
import { MpcPadMatrix, type PadPerformMode } from './components/MpcPadMatrix';
import {
  isIosDevice,
  resolveMobileDeckForScreenNavigation,
  type MobileDeckTab,
} from './engine/mobileLayout';
import { QLinkPanel, type QLinkBank, type QLinkParam } from './components/QLinkPanel';
import { PadLayersPanel, SampleEditorScreen, type PadCaptureSource } from './components/SampleEditorScreen';
import { SequencerScreen } from './components/SequencerScreen';
import { SynthAiScreen } from './components/SynthAiScreen';
import { TorusMatrixScreen } from './components/TorusMatrixScreen';
import { MixerScreen } from './components/MixerScreen';
import { PluginSlotsPanel } from './components/PluginSlotsPanel';
import { WamInstrumentGuiModal } from './components/WamInstrumentGuiModal';
import {
  PAD_FX_MIGRATED_SLOT_ID,
  extractLegacyPadFxState,
  getChain,
  isLegacySinglePadFxChain,
  migratePadFxToChain,
  readBuiltinParamsFromState,
  sanitizeChains,
  setSlotBypass,
  setSlotMix,
  targetKey,
  type ChainTarget,
  type PluginChains,
  type PluginSlot,
} from './engine/plugins/pluginSlots';
import { mapKnobToParamList, mapKnobToSlotTarget } from './engine/plugins/knobMapping';
import { HarmonyLabScreen } from './components/HarmonyLabScreen';
import { PolySeqScreen } from './components/PolySeqScreen';
import type { PolySwitchMode } from './components/PolySeqFamilyBar';
import { PolySeqDriver } from './engine/polyseq/driver';
import { createLane, createPattern, createStep, type PolyPattern } from './engine/polyseq/types';
import { eventToMidiMessages, panicMessages } from './engine/polyseq/midiOut';
import { buildPolyMidi, exportLengthBeats } from './engine/polyseq/midiExport';
import { applyPolyControl, bindControl, controlKind, findControlForCc, listControls, PolyCcTracker, sanitizeBindings, unbindControl, type PolyBindings } from './engine/polyseq/midiMap';
import { downloadMidi } from './engine/harmony/midiFile';
import { captureSnapshot, createBank, editFamily, playFamily, setPlayTarget, updateEditPattern, type PolyBank } from './engine/polyseq/bank';
import { PianoRollScreen } from './components/PianoRollScreen';
import { LoopCirclesScreen } from './components/LoopCirclesScreen';
import { EmulatorHubScreen } from './components/EmulatorHubScreen';
import { StageRackPanel, type StageRackHandle } from './features/stageRack/StageRackPanel';
import { HyperRiffScreen } from './components/HyperRiffScreen';
import { StyleMakerScreen } from './components/StyleMakerScreen';
import { detectChordFromPitches, type LiveChord } from './engine/stylemaker/yamahaStyle';
import type { ParsedMidiFile } from './engine/harmony/midiImporter';
import { EMULATOR_MENU_ITEMS, prepareTakeChannels, type EmulatorViewId } from './engine/fm1/fm1Catalog';
import { fm1Host } from './engine/fm1/fm1Host';
import { HeldKeyNotes, resolveEmulatorNoteTarget } from './engine/fm1/emulatorInput';
import { dx7Host } from './engine/dx7/dx7Host';
import { useCircleLooper } from './hooks/useCircleLooper';
import {
  buildPianoRollStepMap,
  pianoRollOnsetSec,
  duplicateSelectionNextBar,
  importHarmonyEventsToPianoRoll,
  removePianoNotes,
  transposePianoNotes,
  type PianoRollNote,
} from './engine/pianoRoll';
import { duplicateBlockClip } from './engine/playlist';
import type { InstrumentId } from './engine/harmony/types';
import type { NoteEvent } from './engine/harmony';
import { ChopStudioScreen, type ProgramRequest } from './components/ChopStudioScreen';
import { slicesToDrumProgram } from './engine/chop/drumProgram';
import { sampleToAudioBuffer, stopChopPlayback } from './engine/chop/chopPlayer';
import {
  addProgramTracks,
  arrangementToSequences,
  bankForSliceCount,
  clipSlicesToSlot,
  cropSampleToTrimWithSlices,
  programToPadPatches,
} from './engine/chop/programBridge';
import type { ArrangeSlot } from './engine/chop/arrangement';
import { MpcKeybed, type KeybedTarget } from './components/MpcKeybed';
import { mpcAudio, type PadBufferSnapshot } from './engine/audioEngine';
import {
  BUILTIN_FX_PLUGINS,
  getPluginDefaultParams,
  mapKnobCcToPluginParam,
  registerCommunityPluginFromSource,
} from './engine/fx/pluginRegistry';
import { MAX_COMMUNITY_FX_PLUGINS, type MpcFxPlugin, type PadFxScope } from './engine/fx/types';
import {
  barDurationSec,
  computeBarProgress,
  getLoopPadLedVelocity,
  type LiveLoopPadState,
  type LiveLoopPadStatus,
} from './engine/liveLoop';
import {
  assignQuickPatchSlot,
  getDefaultQuickPatchSlots,
  loadQuickPatchSlots,
  resetQuickPatchSlots,
  saveQuickPatchSlots,
  type QuickPatchSlot,
} from './engine/quickPatches';
import type { SidechainPumpTarget } from './engine/sidechainPump';
import { isValidAudioOutputMode, type AudioOutputMode } from './engine/audioRouting';
import { PerformFxStrip } from './components/PerformFxStrip';
import { EMPTY_PERFORM_FX, PERFORM_FX, type PerformFxId, type PerformFxValues } from './engine/performFx';
import {
  CHORD_PAD_BANK,
  getArpPoolForChord,
  getArpTiming,
  getSixteenLevelsOverride,
  LYDIAN_PROGRESSION,
  midiNumberToNoteName,
  noteNameToMidi,
  pickArpNote,
  resolveMirroredNotes,
  TORUS_FIFTHS_ORDER,
  type ArpPattern,
  type ArpRate,
  type MirrorMode,
  type SixteenLevelsMode,
} from './engine/musicTheory';
import {
  DEFAULT_PATCH,
  PRESET_PATCHES,
  runOfflineSoundDesigner,
  sanitizePatch,
  type SynthPatch,
} from './engine/patchDesigner';
import {
  SOUND_DESIGN_CATALOG,
  findSoundDesignByName,
  getSoundDesignPatchById,
} from './engine/soundDesignCatalog';
import {
  createBlankSequence,
  createDefaultPadConfigs,
  createDefaultSongBlocks,
  createUniqueId,
  DEMO_SEQUENCES,
  doubleSequenceLength,
  getChordGateSteps,
  getNextChordStepCursor,
  getNoteRepeatIntervalMs,
  getStepDurationMs,
  getLayerStepIndex,
  getStackLengthSteps,
  getSwingOffsetMs,
  mergeLayerStack,
  PAD_KEYBOARD_SHORTCUTS,
  resolveLayerStack,
  toggleLayerSlot,
  updateLayerSlot,
  recordChordToSequence,
  recordPadStepToSequence,
  setSequenceBarLength,
  toggleChordProgStep,
  toggleTrackStep,
  type ChordStepEvent,
  type DrumProgramSlot,
  type LayerSlot,
  type NoteRepeatDivision,
  type PadBankId,
  type PadConfig,
  type SampleSlice,
  type SequencePattern,
  type SongBlock,
} from './engine/sequencerLogic';
import {
  SCHEDULER_TICK_MS,
  START_OFFSET_SEC,
  isDue,
  nearestStep,
  pruneTimeline,
  stepDurationSec,
  stepPlayTime,
  type TimelineEntry,
} from './engine/transportClock';
import {
  renderChopFlipToWav,
  renderFlowSpansToWavBlob,
  renderSequenceToWavBlob,
  renderSongToWavBlob,
  encodeStereoPcmToWav,
  buildLiveRecordingFilename,
  renderSynthNoteToBuffer,
  renderTimelineTrackToAudioSample,
  type PadFxExportOptions,
} from './engine/wavExporter';
import {
  bulkUpdatePads,
  createDefaultProgramSlot,
  deleteProgramSlot,
  duplicateProgramSlot,
  renameProgramSlot,
} from './engine/padLayers';
import { addSamples } from './engine/chop/chopStore';
import { buildPadScaleNotes, buildSynthPadPatch, type SynthPadScaleId } from './engine/synthToPads';
import { applyChopArrangementToSequence, type ChopSlot } from './engine/chopArranger';
import { reorderSongBlocks } from './engine/flowLayout';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ShortcutsModal } from './components/ShortcutsModal';
import { MidiSettings } from './components/MidiSettings';
import { FlStudioExportModal } from './components/FlStudioExportModal';
import { useMidiInputs } from './hooks/useMidiInputs';
import { applyHarmonySendToScene, harmonyDrumMidi, type SendHarmonyToSceneRequest } from './engine/harmony/sceneBridge';
import {
  createFullSongDemo,
  generateFullSongTemplate,
  type FullSongTemplateOptions,
} from './engine/harmony/fullSongTemplate';
import {
  advanceTimelineWindow,
  appendAudioTakeToTrack,
  collectAudioPlaybackSlicesInWindow,
  collectReferencedTimelineAudioIds,
  collectTimelineEventsInWindow,
  commitMidiOverdubToSession,
  compensateRecordingLatency,
  computeWaveformPeaks,
  createDefaultLoopEditConfig,
  createMidiOverdubBuffer,
  createTimelineFromSpans,
  createTimelineFromTake,
  DEFAULT_RECORDING_LATENCY_MS,
  detectTransients,
  freezeTakeLoopAudio,
  pauseTimelineCursor,
  recomputeTotalTicks,
  recordMidiOverdubEvent,
  renderLoopEditPcm,
  resolveEffectiveTrackMixMap,
  resolvePunchWindow,
  resolveTimelineFxAutomationAtTick,
  secondsToTicks,
  startOrResumeTimelineCursor,
  stopTimelineCursor,
  synthesizeFourBarDrumLoop,
  synthesizeVocalTestPhrase,
  updateTakeLoopEdit,
  updateTimelineTrack,
  type MidiOverdubBuffer,
  type TimelineSession,
  type TimelineTrack,
} from './engine/timeline';
import type { AudioInputDeviceOption, AudioPermissionState } from './components/AudioTrackCompPanel';
import {
  clearAutomationLane,
  createKnobPickupState,
  evaluateAllAutomationAtTick,
  processKnobPickup,
  recordAutomationPoint,
  switchKnobPage,
  type AutomationLane,
  type AutomationMode,
  type KnobPickupState,
} from './engine/automation';
import {
  advanceOneFlowStep,
  captureStopTick,
  relativeTakeSpans,
  compileFlowPlan,
  convertTakeToSongBlocks,
  createFlowState,
  createNightLineProjectSnapshot,
  deleteTake,
  duplicateTake,
  finalizeTakeCapture,
  findScene,
  FLOW_END_TARGET,
  getSceneBlockAtStep,
  recordTakeSpanEntry,
  renameTake,
  requestSceneLaunch,
  startTakeCapture,
  TICKS_PER_BAR,
  TICKS_PER_QUARTER,
  TICKS_PER_SIXTEENTH,
  ticksToSeconds,
  toggleFlowHold,
  type FlowArrangement,
  type FlowRuntimeState,
  type FlowScene,
  type FlowTake,
  type LiveTakeCaptureBuffer,
  type PlaybackSource,
} from './engine/flow';
import { detectSampleRootNote } from './engine/pitchDetect';
import { getPreviewPadBuffer } from './engine/sampleFactory';
import { VideoToKitModal, type VideoToKitApplyOptions } from './components/VideoToKitModal';
import {
  MAX_MIX_TRACKS,
  analyzeMixLocally,
  buildTimelineTrackFromExtractedMidi,
  extractMidiLocally,
  isSafeThumbnailDataUrl,
  sanitizeAudioToMidiResult,
  sanitizeMixAssistResult,
  type AudioToMidiResult,
  type MixAssistResult,
  type MixAssistTrackInfo,
} from './engine/ai/multimodal';
import type { ProjectSaveStatus } from './components/TransportBar';
import {
  clearProjectStorage,
  decodeProjectAudio,
  loadProjectFromStorage,
  parseProjectJsonString,
  projectToJsonString,
  saveProjectToStorage,
  serializeProject,
  type DecodedAudio,
  type MpcProjectV1,
  type PadAudioSource,
  type ProjectMixer,
  type ProjectSnapshot,
} from './engine/projectStore';
import {
  canRedo,
  canUndo,
  createHistory,
  pushHistory,
  redoHistory,
  undoHistory,
  type HistoryState,
} from './engine/history';
import {
  copyPadConfig,
  countMutedPads,
  erasePadStepInSequence,
  erasePadTrackInSequence,
  getCountInBeats,
  isCountInAccentBeat,
  resetPadConfig,
  swapPadConfigs,
  togglePadMute,
  unmuteAllPads,
  type CountInBars,
} from './engine/mpcWorkflows';

// ---------------------------------------------------------------------------
// Project persistence helpers (module level so they survive an App crash)
// ---------------------------------------------------------------------------

const PAD_BANK_IDS: PadBankId[] = ['A', 'B', 'C', 'D'];
const DEFAULT_PROJECT_NAME = 'Untitled Project';
const AUTOSAVE_DEBOUNCE_MS = 1200;

/**
 * Stable content ids for AudioBuffers (and pending PCM not yet hydrated into one);
 * shared buffers (slices, chop programs) share one id.
 */
const bufferAudioIds = new WeakMap<object, string>();
let audioIdCounter = 0;

function audioIdForBuffer(buffer: object): string {
  let id = bufferAudioIds.get(buffer);
  if (!id) {
    audioIdCounter += 1;
    id = `aud-${Date.now().toString(36)}-${audioIdCounter.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    bufferAudioIds.set(buffer, id);
  }
  return id;
}

/** Pads whose sound is not reproducible from their built-in recipe. */
function padNeedsStoredAudio(pad: PadConfig): boolean {
  return pad.hasCustomSample === true || pad.recipeId === 'custom' || !!pad.sourcePadId || !!pad.chopSampleId;
}

function collectPadAudioSources(padBanks: Record<PadBankId, PadConfig[]>): Record<string, PadAudioSource> {
  const out: Record<string, PadAudioSource> = {};
  for (const bank of PAD_BANK_IDS) {
    for (const pad of padBanks[bank] ?? []) {
      if (!padNeedsStoredAudio(pad)) continue;
      // Live buffer first, else PCM still pending an AudioContext (restored before audio unlocked)
      const data = mpcAudio.exportPadAudioData(pad.id);
      if (!data) continue;
      const identity: object = mpcAudio.getPadBuffer(pad.id) ?? data;
      out[pad.id] = { audioId: audioIdForBuffer(identity), sampleRate: data.sampleRate, channels: data.channels };
    }
  }
  return out;
}

function collectTimelineAudioSources(
  session: TimelineSession | null | undefined
): Record<string, DecodedAudio> {
  const out: Record<string, DecodedAudio> = {};
  if (!session) return out;
  for (const audioId of collectReferencedTimelineAudioIds(session)) {
    const data = mpcAudio.exportTimelineAudioData(audioId);
    if (data) out[audioId] = data;
  }
  return out;
}

/** Live project state without any audio (audio is read from the engine / program snapshots on demand). */
type ProjectStateWithoutAudio = Omit<ProjectSnapshot, 'padAudio' | 'timelineAudio' | 'programAudio' | 'savedAt'>;

/**
 * Custom-sample audio of the programs that are not currently live, read from their stored
 * buffer snapshots. Returns the program list with each inactive slot's `padAudioRefs`
 * rebuilt from those snapshots, plus the decoded audio they reference.
 */
function collectInactiveProgramAudio(
  state: Pick<ProjectStateWithoutAudio, 'drumPrograms' | 'activeProgramId'>,
  snapshots: Map<string, PadBufferSnapshot> | null
): Pick<ProjectSnapshot, 'drumPrograms' | 'programAudio'> {
  if (!state.drumPrograms) return {};
  const programAudio: Record<string, DecodedAudio> = {};
  const drumPrograms = state.drumPrograms.map((slot) => {
    const { padAudioRefs: _stale, ...rest } = slot;
    // The live program's audio is stored through the top-level padAudio / padAudioRefs
    if (slot.id === state.activeProgramId) return rest;
    const snapshot = snapshots?.get(slot.id);
    if (!snapshot) return rest;
    const refs: Record<string, string> = {};
    for (const bank of PAD_BANK_IDS) {
      for (const pad of slot.padBanks[bank] ?? []) {
        if (!padNeedsStoredAudio(pad)) continue;
        const buffer = snapshot.buffers.get(pad.id);
        let data: DecodedAudio | undefined;
        if (buffer && buffer.length > 0) {
          const channels: Float32Array[] = [];
          for (let ch = 0; ch < buffer.numberOfChannels; ch++) channels.push(buffer.getChannelData(ch));
          data = { sampleRate: buffer.sampleRate, channels };
        } else {
          const pending = snapshot.pendingPcm.get(pad.id);
          if (pending && pending.channels.length > 0 && pending.sampleRate > 0) data = pending;
        }
        if (!data) continue;
        const audioId = audioIdForBuffer(buffer && buffer.length > 0 ? buffer : data);
        refs[pad.id] = audioId;
        programAudio[audioId] = data;
      }
    }
    return Object.keys(refs).length > 0 ? { ...rest, padAudioRefs: refs } : rest;
  });
  return { drumPrograms, programAudio };
}

/** Pad FX baked into a WAV export: only when a plugin is loaded and not bypassed. */
function buildPadFxExportOptions(plugins: readonly MpcFxPlugin[]): PadFxExportOptions | undefined {
  const state = mpcAudio.getPadFxState();
  if (!state || state.bypass) return undefined;
  const plugin = plugins.find((p) => p.id === state.pluginId);
  return plugin ? { plugin, state, scope: mpcAudio.getPadFxScope() } : undefined;
}

/** Latest live project state (without audio, which is read from the engine on demand). */
let latestProjectState: ProjectStateWithoutAudio | null = null;
/** The App's per-program pad buffer snapshots, kept for the emergency backup. */
let latestProgramBufferSnapshots: Map<string, PadBufferSnapshot> | null = null;

/** Latest serializable project, with embedded audio, or null before the first render committed. */
export function getLatestProjectSnapshot(): MpcProjectV1 | null {
  if (!latestProjectState) return null;
  return serializeProject({
    ...latestProjectState,
    ...collectInactiveProgramAudio(latestProjectState, latestProgramBufferSnapshots),
    padAudio: collectPadAudioSources(latestProjectState.padBanks),
    timelineAudio: collectTimelineAudioSources(latestProjectState.timelineSession),
    savedAt: new Date(),
  });
}

function safeFileStem(name: string): string {
  const stem = name.trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '_').slice(0, 60);
  return stem || 'project';
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Used by the top-level ErrorBoundary: works even after App has unmounted. */
export function downloadEmergencyProjectBackup(): void {
  const project = getLatestProjectSnapshot();
  if (!project) throw new Error('No project state is available to back up.');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  downloadBlob(
    new Blob([projectToJsonString(project)], { type: 'application/json' }),
    `${safeFileStem(project.name)}_EMERGENCY_${stamp}.mpc.json`
  );
}

// ---------------------------------------------------------------------------
// Undo / redo entries
// ---------------------------------------------------------------------------

interface HistoryEntry {
  padBanks: Record<PadBankId, PadConfig[]>;
  sequences: SequencePattern[];
  activeSeqId: string;
  songBlocks: SongBlock[];
  liveLayers: LayerSlot[];
  patch: SynthPatch;
  mixer: ProjectMixer;
  padBufferRefs: PadBufferSnapshot;
  flowArrangement: FlowArrangement | null;
  takes: FlowTake[];
  timelineSession: TimelineSession | null;
  automationLanes: AutomationLane[];
}

interface CommitRequest {
  /** Consecutive commits with the same key inside `windowMs` merge into one undo step. */
  coalesceKey: string | null;
  windowMs: number;
}

/** Undo/redo never changes mute state: keep the live pad mutes. */
function carryPadMutes(
  target: Record<PadBankId, PadConfig[]>,
  live: Record<PadBankId, PadConfig[]>
): Record<PadBankId, PadConfig[]> {
  const out = { ...target };
  for (const bank of PAD_BANK_IDS) {
    const liveMuted = new Map((live[bank] ?? []).map((p) => [p.id, p.muted]));
    out[bank] = (target[bank] ?? []).map((p) => {
      const muted = liveMuted.get(p.id);
      return muted === undefined || muted === p.muted ? p : { ...p, muted };
    });
  }
  return out;
}

function carryTrackMutes(target: SequencePattern[], live: SequencePattern[]): SequencePattern[] {
  const liveMuted = new Map<string, boolean>();
  for (const seq of live) for (const tr of seq.tracks) liveMuted.set(`${seq.id}|${tr.id}`, tr.muted);
  return target.map((seq) => {
    let changed = false;
    const tracks = seq.tracks.map((tr) => {
      const muted = liveMuted.get(`${seq.id}|${tr.id}`);
      if (muted === undefined || muted === tr.muted) return tr;
      changed = true;
      return { ...tr, muted };
    });
    return changed ? { ...seq, tracks } : seq;
  });
}

/** Text inputs swallow keys; range faders, checkboxes and buttons do not. */
function isTextEntryTarget(el: Element | null): boolean {
  if (!el) return false;
  if ((el as HTMLElement).isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return ['text', 'number', 'search', 'email', 'url', 'password', 'tel'].includes(type);
  }
  return false;
}

type ActiveScreen = 'sampler' | 'chop' | 'sequencer' | 'pianoroll' | 'synth' | 'torus' | 'mixer' | 'harmony' | 'loops' | 'crte' | 'polyseq' | 'fm1' | 'stagerack' | 'audiotomidi' | 'stylemaker';

/** Keep existing keyboard shortcuts stable as views are added. */
const SCREEN_HOTKEY_ORDER: readonly ActiveScreen[] = [
  'sampler',
  'chop',
  'sequencer',
  'pianoroll',
  'synth',
  'torus',
  'mixer',
  'harmony',
  'loops',
];

/** F5 is left to the browser (reload). */
const FUNCTION_KEY_SCREENS: Record<string, ActiveScreen> = {
  F6: 'sequencer',
  F7: 'pianoroll',
  F9: 'mixer',
};

const PIANO_ROLL_AUDITION_VOICE = 'pianoroll-audition';

interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'error';
}

const PIANO_KEY_MAP_OFFSETS: Record<string, { note: string; octaveAdd: number }> = {
  a: { note: 'C', octaveAdd: 0 },
  w: { note: 'C#', octaveAdd: 0 },
  s: { note: 'D', octaveAdd: 0 },
  e: { note: 'D#', octaveAdd: 0 },
  d: { note: 'E', octaveAdd: 0 },
  f: { note: 'F', octaveAdd: 0 },
  t: { note: 'F#', octaveAdd: 0 },
  g: { note: 'G', octaveAdd: 0 },
  y: { note: 'G#', octaveAdd: 0 },
  h: { note: 'A', octaveAdd: 0 },
  u: { note: 'A#', octaveAdd: 0 },
  j: { note: 'B', octaveAdd: 0 },
  k: { note: 'C', octaveAdd: 1 },
  o: { note: 'C#', octaveAdd: 1 },
  l: { note: 'D', octaveAdd: 1 },
  p: { note: 'D#', octaveAdd: 1 },
  ';': { note: 'E', octaveAdd: 1 },
};

const AUDIO_OUTPUT_MODE_STORAGE_KEY = 'mpc_audio_output_mode';
const AUDIO_OUTPUT_DEVICE_STORAGE_KEY = 'mpc_audio_output_device_id';

function readStoredAudioOutputMode(): AudioOutputMode {
  try {
    const raw = window.localStorage.getItem(AUDIO_OUTPUT_MODE_STORAGE_KEY);
    return isValidAudioOutputMode(raw) ? raw : 'main-and-tracks';
  } catch (_) {
    return 'main-and-tracks';
  }
}

function readStoredAudioOutputDeviceId(): string {
  try {
    return window.localStorage.getItem(AUDIO_OUTPUT_DEVICE_STORAGE_KEY) ?? '';
  } catch (_) {
    return '';
  }
}

/** Push the effective per-track mix (plus each track's output route) to the audio engine. */
function syncTrackMixToAudio(
  session: TimelineSession,
  mixMap: ReturnType<typeof resolveEffectiveTrackMixMap>
): void {
  const trackById = new Map(session.tracks.map((t) => [t.id, t]));
  mpcAudio.syncTimelineTrackMix(
    Array.from(mixMap.values(), (m) => {
      const t = trackById.get(m.trackId);
      return {
        ...m,
        outputRoute: t?.outputRoute,
        routeRemoveFromMain: t?.routeRemoveFromMain,
        eqLowDb: t?.eqLowDb,
        eqMidDb: t?.eqMidDb,
        eqHighDb: t?.eqHighDb,
      };
    })
  );
}

/** Raw channel data of an AudioBuffer (views, not copies). */
function audioBufferChannels(buffer: AudioBuffer): Float32Array[] {
  return Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
}

/** Averages every channel into one mono Float32Array (a single channel is returned as-is). */
function channelsToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0];
  const length = channels.reduce((m, ch) => Math.max(m, ch.length), 0);
  const mono = new Float32Array(length);
  for (const ch of channels) for (let i = 0; i < ch.length; i++) mono[i] += ch[i] / channels.length;
  return mono;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return window.btoa(binary);
}

/** POSTs JSON to an AI route. Resolves `null` on any network/HTTP failure so callers can fall back locally. */
async function postAiJson(url: string, body: unknown, timeoutMs = 90_000): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/** Per-track mix values (gain, pan, 3-band EQ) from an AI Mix Coach result, keyed by track id. */
function mixCoachRecommendationValues(
  result: MixAssistResult
): Map<string, Pick<TimelineTrack, 'gain' | 'pan' | 'eqLowDb' | 'eqMidDb' | 'eqHighDb'>> {
  return new Map(
    result.tracks.map((r) => [
      r.trackId,
      { gain: r.gain, pan: r.pan, eqLowDb: r.eqLowDb, eqMidDb: r.eqMidDb, eqHighDb: r.eqHighDb },
    ])
  );
}

export default function App() {
  // Navigation & Audio State
  const [activeScreen, setActiveScreen] = useState<ActiveScreen>('sampler');
  const musicView = activeScreen === 'crte' || activeScreen === 'harmony' ? activeScreen : null;
  const [studioOpened, setStudioOpened] = useState(false);
  const [showStudioPads, setShowStudioPads] = useState(false);
  const [showRebuild, setShowRebuild] = useState(false);
  const wideStudio = musicView !== null && !showStudioPads;
  const stopOrbit = useRef<(() => void) | null>(null);
  const [orbitPatch, setOrbitPatch] = useState<OrbitPatch>(() => makeOrbit());
  const [layerSetup, setLayerSetup] = useState<LabSetup>();
  const layerSetupRef = useRef(layerSetup);
  layerSetupRef.current = layerSetup;
  const orbitPatchRef = useRef(orbitPatch);
  orbitPatchRef.current = orbitPatch;
  const stopStudio = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (musicView) setStudioOpened(true);
  }, [musicView]);
  const [emulatorView, setEmulatorView] = useState<EmulatorViewId>('fm1');
  const [emulatorMenuOpen, setEmulatorMenuOpen] = useState(false);
  const emulatorViewRef = useRef<EmulatorViewId>('fm1');
  const emulatorMenuRef = useRef<HTMLDivElement | null>(null);
  emulatorViewRef.current = emulatorView;
  useEffect(() => {
    if (!emulatorMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (emulatorMenuRef.current && !emulatorMenuRef.current.contains(e.target as Node)) {
        setEmulatorMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setEmulatorMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [emulatorMenuOpen]);
  const [mobileDeck, setMobileDeck] = useState<MobileDeckTab>('pads');
  const mobileViews = useRef<HTMLDivElement>(null);
  const desktopViews = useRef<HTMLElement>(null);
  useEffect(() => {
    for (const nav of [mobileViews.current, desktopViews.current]) {
      const active = nav?.querySelector<HTMLElement>('[aria-current="page"], [aria-selected="true"]');
      if (!nav || !active || !nav.clientWidth) continue;
      const item = active.getBoundingClientRect();
      const bounds = nav.getBoundingClientRect();
      if (item.left < bounds.left || item.right > bounds.right) {
        nav.scrollLeft += item.left - bounds.left - (nav.clientWidth - item.width) / 2;
      }
    }
  }, [activeScreen, mobileDeck]);
  const isIos = useMemo(
    () => typeof navigator !== 'undefined' && isIosDevice(navigator.userAgent, navigator.maxTouchPoints),
    [],
  );
  const [iosAudioBannerDismissed, setIosAudioBannerDismissed] = useState(false);
  const [sequencerSubViewRequest, setSequencerSubViewRequest] = useState<{
    view: 'grid' | 'playlist' | 'song' | 'scenes' | 'flow' | 'timeline';
    nonce: number;
  } | null>(null);
  useEffect(() => {
    if (activeScreen !== 'sequencer') {
      setSequencerSubViewRequest(null);
    }
  }, [activeScreen]);
  const [audioState, setAudioState] = useState<AudioContextState | 'uninitialized'>(() => mpcAudio.getState());
  const [htmlAudioFallback, setHtmlAudioFallback] = useState(false);
  const audioReady = audioState === 'running' || htmlAudioFallback;
  const [showMidiSettings, setShowMidiSettings] = useState(false);
  const [meterLevel, setMeterLevel] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // MPC Pad Banks & Selection
  const [padBanks, setPadBanks] = useState<Record<PadBankId, PadConfig[]>>(() => createDefaultPadConfigs());
  const [activeBank, setActiveBank] = useState<PadBankId>('A');
  const [selectedPadId, setSelectedPadId] = useState<string>('A01');
  const [flashingPads, setFlashingPads] = useState<Set<string>>(() => new Set());
  const [bufferRevision, setBufferRevision] = useState(0);

  // MPC Pad Performance Modifiers
  const [performMode, setPerformMode] = useState<PadPerformMode>('drums');
  const [sixteenLevelsMode, setSixteenLevelsMode] = useState<SixteenLevelsMode>('tune');
  const [fullLevel, setFullLevel] = useState(false);
  const [halfLevel, setHalfLevel] = useState(false);
  const [noteRepeatOn, setNoteRepeatOn] = useState(false);
  const [noteRepeatDiv, setNoteRepeatDiv] = useState<NoteRepeatDivision>('16n');
  const [keyFocus, setKeyFocus] = useState<'pads' | 'piano'>('pads');
  const [qLinkBank, setQLinkBank] = useState<QLinkBank>('pad');
  const [rightSidebarTab, setRightSidebarTab] = useState<'qlinks' | 'layers'>('qlinks');
  const [performFx, setPerformFx] = useState<PerformFxValues>(EMPTY_PERFORM_FX);
  const [performHold, setPerformHold] = useState(false);

  // Sequencer & Transport State
  const [sequences, setSequences] = useState<SequencePattern[]>(() =>
    JSON.parse(JSON.stringify(DEMO_SEQUENCES))
  );
  const [activeSeqIndex, setActiveSeqIndex] = useState(0);
  const [bpm, setBpm] = useState(DEMO_SEQUENCES[0].bpm);
  const [swing, setSwing] = useState(DEMO_SEQUENCES[0].swing);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isOverdub, setIsOverdub] = useState(false);
  const [metronomeOn, setMetronomeOn] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);
  const [chordStepRec, setChordStepRec] = useState(false);
  const [chordStepCursor, setChordStepCursor] = useState(0);
  const [chordStepAdvance, setChordStepAdvance] = useState<1 | 2 | 4>(4);
  const [exportBars, setExportBars] = useState<1 | 2 | 4>(2);
  const [isExportingWav, setIsExportingWav] = useState(false);
  const [resampleMuteSource, setResampleMuteSource] = useState(true);
  const [isMasterRecording, setIsMasterRecording] = useState(false);
  const [masterRecArmed, setMasterRecArmed] = useState(false);
  const [masterRecStartOnBar, setMasterRecStartOnBar] = useState(true);
  const [masterRecElapsedSec, setMasterRecElapsedSec] = useState(0);
  const masterRecBusyRef = useRef(false);
  // Audio-clock alignment of a live recording: when capture began and, for "start on next bar",
  // the audio time of the downbeat the take is trimmed to (set by the sequencer scheduler).
  const masterRecClockRef = useRef<{ start: number; waitForBar: boolean; barTime: number | null } | null>(null);
  const [songBlocks, setSongBlocks] = useState<SongBlock[]>(() => createDefaultSongBlocks());
  const [songModePlaying, setSongModePlaying] = useState(false);
  const [activeSongBlockIndex, setActiveSongBlockIndex] = useState(0);
  const [activeSongRepeat, setActiveSongRepeat] = useState(0);
  // Sequences layered live under the one being edited (MPC-style layer stack)
  const [liveLayers, setLiveLayers] = useState<LayerSlot[]>([]);
  const [stackStep, setStackStep] = useState(0);
  // Bumped to restart the scheduler when switching between Pattern, Song, Flow, and Take during playback
  const [transportRun, setTransportRun] = useState(0);
  const [selectedPianoNoteIds, setSelectedPianoNoteIds] = useState<Set<string>>(() => new Set());

  // Branching Song Flow, Performance Takes & Playback Source (Release 1)
  const [flowArrangement, setFlowArrangement] = useState<FlowArrangement | null>(null);
  const [takes, setTakes] = useState<FlowTake[]>([]);
  const [selectedTakeId, setSelectedTakeId] = useState<string | null>(null);
  const [playbackSource, setPlaybackSource] = useState<PlaybackSource>('pattern');
  const [flowRuntime, setFlowRuntime] = useState<FlowRuntimeState | null>(null);
  const [takePlayheadTick, setTakePlayheadTick] = useState(0);
  const [captureRouteArmed, setCaptureRouteArmed] = useState(false);
  const [takeConvertNotice, setTakeConvertNotice] = useState<{ ok: boolean; message: string } | null>(null);

  // Synth, AI, Mirror, Lydian, Torus & Keybed State
  const [patch, setPatch] = useState<SynthPatch>(() => JSON.parse(JSON.stringify(DEFAULT_PATCH)));
  const [aiEngineMode, setAiEngineMode] = useState<'builtin' | 'gemini'>('builtin');
  const [isDesigning, setIsDesigning] = useState(false);
  const [mirrorMode, setMirrorMode] = useState<MirrorMode>('off');
  const [baseOctave, setBaseOctave] = useState(3);
  const [keybedTarget, setKeybedTarget] = useState<KeybedTarget>('synth');
  const [pitchBend, setPitchBend] = useState(0);
  const [modWheel, setModWheel] = useState(0.35);
  const [activeNotes, setActiveNotes] = useState<Set<string>>(() => new Set());

  // Lydian Latch & Arpeggiator State
  const [isLydianLatched, setIsLydianLatched] = useState(false);
  const [isLydianArpOn, setIsLydianArpOn] = useState(false);
  const [lydianChordName, setLydianChordName] = useState(LYDIAN_PROGRESSION[0].name);
  const [arpPattern, setArpPattern] = useState<ArpPattern>('up');
  const [arpRate, setArpRate] = useState<ArpRate>('8n');
  const [arpOctaves, setArpOctaves] = useState<1 | 2>(1);

  // AUM Accelerator State
  const [aumPhase, setAumPhase] = useState<'idle' | 'pulse' | 'drone'>('idle');
  const [aumActiveRay, setAumActiveRay] = useState(-1);

  // Mixer State
  const [drumVolume, setDrumVolume] = useState(0.92);
  const [synthVolume, setSynthVolume] = useState(0.85);
  const [masterVolume, setMasterVolume] = useState(0.92);
  const [drumMuted, setDrumMuted] = useState(false);
  const [synthMuted, setSynthMuted] = useState(false);
  // Epic 5: drum submix buses (feed master directly, bypassing the Sampler Bus)
  const [sub1Volume, setSub1Volume] = useState(1);
  const [sub2Volume, setSub2Volume] = useState(1);
  const [sub1Muted, setSub1Muted] = useState(false);
  const [sub2Muted, setSub2Muted] = useState(false);
  const submixMixRef = useRef({ sub1Volume: 1, sub2Volume: 1, sub1Muted: false, sub2Muted: false });
  submixMixRef.current = { sub1Volume, sub2Volume, sub1Muted, sub2Muted };
  useEffect(() => {
    mpcAudio.setSubmixVolume('sub1', sub1Volume);
  }, [sub1Volume]);
  useEffect(() => {
    mpcAudio.setSubmixVolume('sub2', sub2Volume);
  }, [sub2Volume]);
  useEffect(() => {
    mpcAudio.setSubmixMuted('sub1', sub1Muted);
  }, [sub1Muted]);
  useEffect(() => {
    mpcAudio.setSubmixMuted('sub2', sub2Muted);
  }, [sub2Muted]);

  // Project, persistence, history & classic MPC workflow state
  const [projectName, setProjectName] = useState(DEFAULT_PROJECT_NAME);
  const [restoreState, setRestoreState] = useState<'pending' | 'done'>('pending');
  const [saveStatus, setSaveStatus] = useState<ProjectSaveStatus>('unsaved');
  const newProjectDialog = useRef<HTMLDialogElement>(null);
  const [resettingProject, setResettingProject] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [eraseToggled, setEraseToggled] = useState(false);
  const [eraseKeyHeld, setEraseKeyHeld] = useState(false);
  const eraseActive = eraseToggled || eraseKeyHeld;
  const [countInBars, setCountInBars] = useState<CountInBars>(0);
  const [countInBeat, setCountInBeat] = useState<number | null>(null);
  const [historyCounts, setHistoryCounts] = useState({ undo: 0, redo: 0 });
  const [historyTick, setHistoryTick] = useState(0);

  // Release 2: Multitrack Arrangement Timeline, MIDI Overdub, Automation & FL Studio Export
  const [timelineSession, setTimelineSession] = useState<TimelineSession | null>(null);
  const [timelinePlayheadTick, setTimelinePlayheadTick] = useState(0);
  const [isTimelinePaused, setIsTimelinePaused] = useState(false);
  const [isOverdubRecording, setIsOverdubRecording] = useState(false);
  const [automationMode, setAutomationMode] = useState<AutomationMode>('read');
  const [automationLanes, setAutomationLanes] = useState<AutomationLane[]>([]);
  const [flExportOpen, setFlExportOpen] = useState(false);
  const [knobPickupVersion, setKnobPickupVersion] = useState(0);

  const timelineSessionRef = useRef<TimelineSession | null>(timelineSession);
  timelineSessionRef.current = timelineSession;
  const timelinePlayheadTickRef = useRef(timelinePlayheadTick);
  timelinePlayheadTickRef.current = timelinePlayheadTick;
  const isTimelinePausedRef = useRef(isTimelinePaused);
  isTimelinePausedRef.current = isTimelinePaused;
  const timelineResyncRef = useRef(0);
  const isOverdubRecordingRef = useRef(isOverdubRecording);
  isOverdubRecordingRef.current = isOverdubRecording;
  const overdubBufferRef = useRef<MidiOverdubBuffer | null>(null);
  const overdubStartWallMsRef = useRef<number>(0);
  const automationModeRef = useRef<AutomationMode>(automationMode);
  automationModeRef.current = automationMode;
  const automationLanesRef = useRef<AutomationLane[]>(automationLanes);
  automationLanesRef.current = automationLanes;
  const knobPickupRef = useRef<KnobPickupState>(createKnobPickupState('pad'));

  // Sampling Recording & Chop Flip State
  const [isMicRecording, setIsMicRecording] = useState(false);
  const [isResampling, setIsResampling] = useState(false);
  const [recordSource, setRecordSource] = useState<PadCaptureSource>('mic');
  const [extCaptureSource, setExtCaptureSource] = useState<'system' | 'usb' | null>(null);
  const extCaptureSourceRef = useRef<'system' | 'usb' | null>(null);
  const extCapturePadRef = useRef<string>('');
  /** True while startRecordingToPad() is awaiting capture permission (guards against a second click). */
  const extCapturePendingRef = useRef(false);
  const [usbAudioInputs, setUsbAudioInputs] = useState<{ deviceId: string; label: string }[]>([]);
  const [selectedUsbInputId, setSelectedUsbInputId] = useState('');
  // Loop-trigger pad playback state (tap toggles the loop in Pads mode)
  const [liveLoopStates, setLiveLoopStates] = useState<Record<string, LiveLoopPadState>>({});
  const liveLoopStatesRef = useRef<Record<string, LiveLoopPadState>>({});
  /** Audio time of the transport's bar 1 downbeat (anchors the sidechain pump grid). */
  const barAnchorAudioTimeRef = useRef<number | null>(null);
  /** Bar-1 time reserved for a transport auto-started by a loop tap (the scheduler adopts it). */
  const pendingBarAnchorRef = useRef<number | null>(null);
  /** Monotonic source of per-pad state tokens. */
  const liveLoopTokenCounterRef = useRef(0);
  const liveLoopTapRef = useRef<(pad: PadConfig) => void>(() => {});
  // 4/4 sidechain pump (no UI since the pad Live Loop toolbar was retired; depth stays 0)
  const [sidechainPumpDepth] = useState(0);
  const [sidechainPumpTarget] = useState<SidechainPumpTarget>('loops');
  const [quickPatchSlots, setQuickPatchSlots] = useState<QuickPatchSlot[]>(() => loadQuickPatchSlots());
  const [isFlipPlaying, setIsFlipPlaying] = useState(false);
  const [playingFlipSlotIndex, setPlayingFlipSlotIndex] = useState(-1);
  const [isBouncingFlip, setIsBouncingFlip] = useState(false);
  const [isBouncingSynthToPads, setIsBouncingSynthToPads] = useState(false);
  // Bumped whenever the whole project is replaced, so an in-flight render never writes into the new one
  const projectGenerationRef = useRef(0);
  const orbitLaunchGeneration = useRef(-1);

  // Refs for accurate timer loops without stale closures
  const padBanksRef = useRef(padBanks);
  // Chop Studio real-time chopping: while armed, pad hits / MIDI notes / keys drop slice markers instead
  const chopTapRef = useRef<(() => void) | null>(null);
  const registerChopTap = useCallback((handler: (() => void) | null) => {
    chopTapRef.current = handler;
  }, []);
  padBanksRef.current = padBanks;
  // Epic 5: multi-program drum kits. The active slot mirrors `padBanks`; the others hold their own banks,
  // and `programBufferSnapshotsRef` keeps each program's sample buffers so switching is instant.
  const [drumPrograms, setDrumPrograms] = useState<DrumProgramSlot[]>(() => [
    createDefaultProgramSlot(padBanks, 'Program 1'),
  ]);
  const [activeProgramId, setActiveProgramId] = useState<string>(() => drumPrograms[0].id);
  const drumProgramsRef = useRef(drumPrograms);
  drumProgramsRef.current = drumPrograms;
  const activeProgramIdRef = useRef(activeProgramId);
  activeProgramIdRef.current = activeProgramId;
  const programBufferSnapshotsRef = useRef<Map<string, PadBufferSnapshot>>(new Map());
  const sequencesRef = useRef(sequences);
  sequencesRef.current = sequences;
  const activeSeqIndexRef = useRef(activeSeqIndex);
  activeSeqIndexRef.current = activeSeqIndex;
  const bpmRef = useRef(bpm);
  bpmRef.current = bpm;
  // Dub delay and FX gates follow the tempo
  useEffect(() => {
    const playingTake = isPlaying && playbackSource === 'take'
      ? takes.find((take) => take.id === selectedTakeId) ?? takes.at(-1)
      : undefined;
    mpcAudio.setTempo(playingTake?.bpm ?? bpm);
  }, [bpm, isPlaying, playbackSource, takes, selectedTakeId]);
  const swingRef = useRef(swing);
  swingRef.current = swing;
  const metronomeRef = useRef(metronomeOn);
  metronomeRef.current = metronomeOn;
  const mirrorModeRef = useRef(mirrorMode);
  mirrorModeRef.current = mirrorMode;
  const keybedTargetRef = useRef(keybedTarget);
  keybedTargetRef.current = keybedTarget;
  const selectedPadIdRef = useRef(selectedPadId);
  selectedPadIdRef.current = selectedPadId;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const isRecordingRef = useRef(isRecording);
  isRecordingRef.current = isRecording;
  const isOverdubRef = useRef(isOverdub);
  isOverdubRef.current = isOverdub;
  const currentStepRef = useRef(currentStep);
  currentStepRef.current = currentStep;
  const chordStepRecRef = useRef(chordStepRec);
  chordStepRecRef.current = chordStepRec;
  const chordStepCursorRef = useRef(chordStepCursor);
  chordStepCursorRef.current = chordStepCursor;
  const chordStepAdvanceRef = useRef(chordStepAdvance);
  chordStepAdvanceRef.current = chordStepAdvance;
  const songBlocksRef = useRef(songBlocks);
  songBlocksRef.current = songBlocks;
  const songModePlayingRef = useRef(songModePlaying);
  songModePlayingRef.current = songModePlaying;
  const activeSongBlockIndexRef = useRef(activeSongBlockIndex);
  activeSongBlockIndexRef.current = activeSongBlockIndex;
  const activeSongRepeatRef = useRef(activeSongRepeat);
  activeSongRepeatRef.current = activeSongRepeat;
  const liveLayersRef = useRef(liveLayers);
  liveLayersRef.current = liveLayers;
  const flowArrangementRef = useRef(flowArrangement);
  flowArrangementRef.current = flowArrangement;
  const takesRef = useRef(takes);
  takesRef.current = takes;
  const selectedTakeIdRef = useRef(selectedTakeId);
  selectedTakeIdRef.current = selectedTakeId;
  const playbackSourceRef = useRef<PlaybackSource>(playbackSource);
  playbackSourceRef.current = playbackSource;
  const captureRouteArmedRef = useRef(captureRouteArmed);
  captureRouteArmedRef.current = captureRouteArmed;
  const flowStateRef = useRef<FlowRuntimeState | null>(null);
  const flowSourceRevisionRef = useRef(1);
  const liveTakeBufferRef = useRef<LiveTakeCaptureBuffer | null>(null);
  const liveTakeLastTickRef = useRef(0);
  const flowClockRef = useRef<{ gridTime: number; tick: number; stepSec: number } | null>(null);
  const midiPanicRef = useRef<() => void>(() => {});
  const patchRef = useRef(patch);
  patchRef.current = patch;
  const mixerRef = useRef<ProjectMixer>({ drumVolume, synthVolume, masterVolume, drumMuted, synthMuted });
  mixerRef.current = { drumVolume, synthVolume, masterVolume, drumMuted, synthMuted };
  const projectNameRef = useRef(projectName);
  projectNameRef.current = projectName;
  const performModeRef = useRef(performMode);
  performModeRef.current = performMode;
  const eraseActiveRef = useRef(eraseActive);
  eraseActiveRef.current = eraseActive;
  const countInBarsRef = useRef(countInBars);
  countInBarsRef.current = countInBars;
  const showShortcutsRef = useRef(showShortcuts);
  showShortcutsRef.current = showShortcuts;
  const activeScreenRef = useRef(activeScreen);
  activeScreenRef.current = activeScreen;
  const selectedPianoNoteIdsRef = useRef(selectedPianoNoteIds);
  selectedPianoNoteIdsRef.current = selectedPianoNoteIds;
  // Instrument each auditioned piano-roll key started on, so its release matches
  const pianoAuditionRef = useRef<Map<number, { target: 'synth' | 'keygroup' | 'wam'; instKey?: string }>>(new Map());
  // Undo/redo: `present` always mirrors the state after the latest commit
  const historyRef = useRef<HistoryState<HistoryEntry> | null>(null);
  const pendingCommitRef = useRef<CommitRequest | null>(null);
  const resetHistoryPendingRef = useRef(false);
  const lastCommitRef = useRef<{ key: string | null; at: number }>({ key: null, at: 0 });
  // Bumped by every user edit / import / New Project; a stale startup restore must not clobber them
  const projectEpochRef = useRef(0);
  // Live recording edits made since the last history commit
  const recordDirtyRef = useRef(false);
  // Hold-to-Erase: pads held while erasing (padIndex -> padId) and the current hold group
  const erasingPadsRef = useRef<Map<number, string>>(new Map());
  const eraseHoldIdRef = useRef(0);
  // Count-in: bars requested for the next transport start, and whether a pre-roll is sounding
  const countInPendingRef = useRef<CountInBars>(0);
  const countingInRef = useRef(false);
  const countInEndTimeRef = useRef(0);
  // Position inside the whole layer stack (the active sequence's own step is currentStep)
  const stackStepRef = useRef(0);
  const lastChordRef = useRef<ChordStepEvent>({
    symbol: CHORD_PAD_BANK[0].symbol,
    notes: CHORD_PAD_BANK[0].notes.slice(),
    padIndex: 0,
  });
  // One chord voice per layer so stacked chord tracks don't cut each other off
  const activeSeqChordNotesRef = useRef<Map<string, string[]>>(new Map());
  const seqChordReleaseTimerRef = useRef<Map<string, number>>(new Map());
  const noteRepeatTimersRef = useRef<Map<number, number>>(new Map());
  const sourceNoteMapRef = useRef<Map<string, string[]>>(new Map());
  const activeChordPadRef = useRef<Map<number, string[]>>(new Map());
  const tapTimesRef = useRef<number[]>([]);
  const seqTimerRef = useRef<number | null>(null);
  // Recent scheduled steps (audio time -> step), used to snap live recording to the nearest step
  const recordTimelineRef = useRef<TimelineEntry[]>([]);
  // Live hits snap to the nearest step by audio time, so a slightly early hit lands on the beat
  const getRecordStep = useCallback((): number => {
    const ctx = mpcAudio.ctx;
    if (ctx && recordTimelineRef.current.length > 0) {
      const snapped = nearestStep(recordTimelineRef.current, ctx.currentTime);
      if (snapped !== null) return snapped;
    }
    return currentStepRef.current;
  }, []);
  /**
   * Step for a live-recorded hit, or null while a count-in is still sounding. A hit in the
   * last half step of the count-in is early for the downbeat and lands on step 1.
   */
  const getLiveRecordStep = useCallback((): number | null => {
    if (countingInRef.current) {
      const ctx = mpcAudio.ctx;
      const halfStep = stepDurationSec(bpmRef.current) / 2;
      if (!ctx || ctx.currentTime < countInEndTimeRef.current - halfStep) return null;
      // Pre-roll is over by the audio clock even if the scheduler tick has not caught up yet
      if (ctx.currentTime < countInEndTimeRef.current) return 0;
    }
    return getRecordStep();
  }, [getRecordStep]);
  const lydianStepTimerRef = useRef<number | null>(null);
  const lydianReleaseTimerRef = useRef<number | null>(null);
  const lydianNotesRef = useRef<string[]>([]);
  const lydianStateRef = useRef({
    latched: false,
    arpOn: false,
    pattern: 'up' as ArpPattern,
    rate: '8n' as ArpRate,
    octaves: 1 as 1 | 2,
    chordIdx: 0,
    arpBarStep: 0,
    arpCursor: 0,
  });
  lydianStateRef.current.latched = isLydianLatched;
  lydianStateRef.current.arpOn = isLydianArpOn;
  lydianStateRef.current.pattern = arpPattern;
  lydianStateRef.current.rate = arpRate;
  lydianStateRef.current.octaves = arpOctaves;

  const aumTimerRef = useRef<number | null>(null);
  const aumRunningRef = useRef(false);
  const aumStepMsRef = useRef(340);
  const aumRayRef = useRef(0);
  const aumRingRef = useRef(0);
  const chopFlipSlicesRef = useRef<SampleSlice[]>([]);
  const chopFlipSlotsRef = useRef<ChopSlot[]>([]);
  const chopFlipTimerRef = useRef<number | null>(null);

  const notify = useCallback((text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-2), { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 2800);
  }, []);

  const findPadById = useCallback((padId: string): PadConfig => {
    const banks = padBanksRef.current;
    for (const b of ['A', 'B', 'C', 'D'] as PadBankId[]) {
      const found = banks[b].find((p) => p.id === padId);
      if (found) return found;
    }
    return banks.A[0];
  }, []);

  /** Strict pad lookup for layers / linked pads: unknown ids resolve to undefined (never a fallback pad). */
  const lookupPadById = useCallback((padId: string): PadConfig | undefined => {
    const banks = padBanksRef.current;
    for (const b of PAD_BANK_IDS) {
      const found = banks[b].find((p) => p.id === padId);
      if (found) return found;
    }
    return undefined;
  }, []);

  const publishLiveLoopStates = useCallback((next: Record<string, LiveLoopPadState>) => {
    liveLoopStatesRef.current = next;
    setLiveLoopStates(next);
  }, []);

  /**
   * Stop All / New Project / program switch: silences all pad loops and rebuilds the per-pad states
   * ('stopped' for loop pads that hold a sample, otherwise absent).
   */
  const resetLiveLoops = useCallback(
    (banks?: Record<PadBankId, PadConfig[]>) => {
      liveLoopTokenCounterRef.current += 1;
      mpcAudio.stopAllLoopingPads();
      const prev = liveLoopStatesRef.current;
      const source = banks ?? padBanksRef.current;
      const next: Record<string, LiveLoopPadState> = {};
      for (const b of PAD_BANK_IDS) {
        for (const p of source[b]) {
          if (p.triggerMode !== 'loop' || !p.hasCustomSample) continue;
          next[p.id] = {
            padId: p.id,
            status: 'stopped',
            lengthBars: prev[p.id]?.lengthBars ?? 4,
            recordedBars: p.loopBars ?? 0,
            progress: 0,
            captureSource: prev[p.id]?.captureSource ?? 'synth',
            token: ++liveLoopTokenCounterRef.current,
          };
        }
      }
      publishLiveLoopStates(next);
    },
    [publishLiveLoopStates]
  );

  const selectedPadConfig = useMemo(() => {
    for (const b of ['A', 'B', 'C', 'D'] as PadBankId[]) {
      const found = padBanks[b].find((p) => p.id === selectedPadId);
      if (found) return found;
    }
    return padBanks.A[0];
  }, [padBanks, selectedPadId]);
  const mutedPadCount = useMemo(() => countMutedPads(padBanks), [padBanks]);
  const allPadsFlat = useMemo(() => PAD_BANK_IDS.flatMap((b) => padBanks[b]), [padBanks]);
  // AI Arranger pad sources. Buffers live outside React state, so derive a key each render
  // and keep the list identity stable until that key changes.
  const arrangerPadKey = JSON.stringify(
    padBanks[activeBank]
      .filter((p) => mpcAudio.getPadBuffer(p.id))
      .map((p) => ({ id: p.id, name: p.name, startNorm: p.startNorm, endNorm: p.endNorm, reverse: p.reverse }))
  );
  const arrangerPadSources = useMemo<ArrangerPadSource[]>(() => JSON.parse(arrangerPadKey), [arrangerPadKey]);

  // ---- Pad FX (selective per-pad plugin insert) ----
  const [padFxScope, setPadFxScope] = useState<PadFxScope>('selected');
  const [communityFxPlugins, setCommunityFxPlugins] = useState<MpcFxPlugin[]>([]);
  const [activePadFxPluginId, setActivePadFxPluginId] = useState<string | null>(null);
  const [padFxBypass, setPadFxBypass] = useState(false);
  const [padFxParams, setPadFxParams] = useState<Record<string, number>>({});
  const [padFxError, setPadFxError] = useState<string | null>(null);
  const padFxPlugins = useMemo<MpcFxPlugin[]>(
    () => [...BUILTIN_FX_PLUGINS, ...communityFxPlugins],
    [communityFxPlugins]
  );
  const padFxPluginsRef = useRef(padFxPlugins);
  padFxPluginsRef.current = padFxPlugins;
  const padFxScopeRef = useRef(padFxScope);
  padFxScopeRef.current = padFxScope;
  // Latest UI bypass / params: re-applied after an async plugin load so tweaks made mid-load are never lost.
  const padFxBypassRef = useRef(padFxBypass);
  padFxBypassRef.current = padFxBypass;
  const padFxParamsRef = useRef(padFxParams);
  padFxParamsRef.current = padFxParams;
  /** Monotonic token: only the latest `loadPadFxPlugin` call may apply its post-load state. */
  const padFxLoadTokenRef = useRef(0);
  // Multi-target plugin inserts (master, pad, track:<id>). The ref carries live plugin state captured for project save.
  const [polyBank, setPolyBank] = useState<PolyBank>(() =>
    createBank(
      createPattern({
        name: 'Poly pattern',
        lanes: [
          createLane({ name: 'Lane 1', length: 5, steps: [60, 63, 67, 70, 72].map((midi) => createStep({ on: true, midi })) }),
          createLane({ name: 'Lane 2', length: 7, division: '1/8', steps: [48, 0, 51, 0, 55, 0, 53].map((midi) => createStep({ on: midi > 0, midi: midi || 48 })) }),
        ],
      })
    )
  );
  const polyBankRef = useRef(polyBank);
  polyBankRef.current = polyBank;
  const polyPattern: PolyPattern = editFamily(polyBank).pattern;
  const setPolyPattern = useCallback(
    (p: PolyPattern) => setPolyBank((b) => updateEditPattern(b, p)),
    []
  );
  const polyDriverRef = useRef<PolySeqDriver | null>(null);
  const polyLastMidiRef = useRef<Map<string, number>>(new Map());
  const [polyBindings, setPolyBindings] = useState<PolyBindings>(() => {
    try {
      return sanitizeBindings(JSON.parse(window.localStorage.getItem('mpc_diy_polyseq_cc_v1') ?? '{}'));
    } catch {
      return {};
    }
  });
  const polyBindingsRef = useRef(polyBindings);
  polyBindingsRef.current = polyBindings;
  const updatePolyBindings = useCallback((next: PolyBindings) => {
    setPolyBindings(next);
    try {
      window.localStorage.setItem('mpc_diy_polyseq_cc_v1', JSON.stringify(next));
    } catch {
      // storage unavailable: mappings last for this session
    }
  }, []);
  const [polyLearn, setPolyLearn] = useState<string | null>(null);
  const polyLearnRef = useRef<string | null>(null);
  polyLearnRef.current = polyLearn;
  const polyCcTrackerRef = useRef(new PolyCcTracker());
  const [polyMidiOutPortId, setPolyMidiOutPortId] = useState(() => {
    try {
      return window.localStorage.getItem('mpc_diy_polyseq_midiout_v1') ?? '';
    } catch {
      return '';
    }
  });
  const polyMidiOutRef = useRef(polyMidiOutPortId);
  polyMidiOutRef.current = polyMidiOutPortId;
  const polySendMidiRef = useRef<(portId: string, bytes: number[], ts?: number) => void>(() => {});
  const polyMidiChannelsRef = useRef<Set<number>>(new Set());
  const polyPendingBeatsRef = useRef(0);
  const polyMidiPanic = useCallback(() => {
    const port = polyMidiOutRef.current;
    if (port) for (const bytes of panicMessages(polyMidiChannelsRef.current)) polySendMidiRef.current(port, bytes);
    polyMidiChannelsRef.current.clear();
  }, []);
  const [polyFollowClock, setPolyFollowClock] = useState(false);
  const polyFollowClockRef = useRef(false);
  polyFollowClockRef.current = polyFollowClock;
  const [polyPlaying, setPolyPlaying] = useState(false);
  const [polyPlayheads, setPolyPlayheads] = useState<Record<string, number>>({});
  const [polySwitchMode, setPolySwitchMode] = useState<PolySwitchMode>('nextBar');
  const polySwitchModeRef = useRef<PolySwitchMode>('nextBar');
  polySwitchModeRef.current = polySwitchMode;
  const [polyQueuedPlayId, setPolyQueuedPlayId] = useState<string | null>(null);
  const polySkipPhaseResetRef = useRef(false);
  const [pluginChains, setPluginChains] = useState<PluginChains>({});
  const pluginChainsRef = useRef<PluginChains>(pluginChains);
  const [insertsPanelOpen, setInsertsPanelOpen] = useState(false);
  const [activeInsertTarget, setActiveInsertTarget] = useState<ChainTarget>({ type: 'master' });
  const [focusedPluginSlot, setFocusedPluginSlot] = useState<{ targetKey: string; slotId: string } | null>(null);
  const focusedPluginSlotRef = useRef(focusedPluginSlot);
  focusedPluginSlotRef.current = focusedPluginSlot;
  // PR 3: WAM 2.0 instrument plugin GUI modal & K1–K8 knob focus + saved state cache.
  const [wamInstrumentModal, setWamInstrumentModal] = useState<{
    key: string;
    pluginId: string;
    title: string;
  } | null>(null);
  const [focusedWamInstrumentKey, setFocusedWamInstrumentKey] = useState<string | null>(null);
  const focusedWamInstrumentKeyRef = useRef(focusedWamInstrumentKey);
  focusedWamInstrumentKeyRef.current = focusedWamInstrumentKey;
  const instrumentPluginStatesRef = useRef<Record<string, unknown>>({});
  const masterInserts = getChain(pluginChains, { type: 'master' });
  const padInserts = getChain(pluginChains, { type: 'pad' });
  const setChainForTarget = useCallback((target: ChainTarget, nextChain: PluginSlot[]) => {
    const key = targetKey(target);
    setPluginChains((prev) => {
      const next: PluginChains = { ...prev };
      if (nextChain.length === 0) delete next[key];
      else next[key] = nextChain;
      return next;
    });
  }, []);
  const activePadFxStateRef = useRef<{ pluginId: string; bypass: boolean; params: Record<string, number> } | null>(null);
  activePadFxStateRef.current = activePadFxPluginId
    ? { pluginId: activePadFxPluginId, bypass: padFxBypass, params: padFxParams }
    : null;
  /** Original (pre-rewrite) community plugin sources, so a project stores/reloads the same ids. */
  const communityFxSourcesRef = useRef<Map<string, string>>(new Map());
  const padFxPickupModeRef = useRef<'immediate' | 'pickup'>('immediate');
  const padFxNoticeAtRef = useRef(0);
  const padFxFxEnabledCount = useMemo(() => allPadsFlat.filter((p) => p.fxEnabled === true).length, [allPadsFlat]);

  /** Mirrors the engine's active plugin into React state (after a failed load or a plugin crash). */
  const syncPadFxFromEngine = useCallback(() => {
    const state = mpcAudio.getPadFxState();
    setActivePadFxPluginId(state ? state.pluginId : null);
    setPadFxParams(state ? state.params : {});
    setPadFxBypass(state ? state.bypass : false);
  }, []);

  useEffect(() => {
    mpcAudio.setBuiltinFxResolver((pluginId) => padFxPluginsRef.current.find((p) => p.id === pluginId) ?? null);
    mpcAudio.setPadFxErrorHandler((reason) => {
      setPadFxError(reason);
      syncPadFxFromEngine();
    });
    return () => mpcAudio.setPadFxErrorHandler(null);
  }, [syncPadFxFromEngine]);

  const handlePadFxScopeChange = useCallback((scope: PadFxScope) => {
    setPadFxScope(scope);
    mpcAudio.setPadFxScope(scope);
  }, []);

  const handlePadFxBypassChange = useCallback((bypass: boolean) => {
    padFxBypassRef.current = bypass; // synchronous: a load finishing before the next render still sees it
    setPadFxBypass(bypass);
    mpcAudio.setPadFxBypass(bypass);
    setPluginChains((prev) => {
      const padChain = getChain(prev, { type: 'pad' });
      if (padChain.length === 0 || padChain[0].source !== 'builtin') return prev;
      const next = [...padChain];
      next[0] = { ...next[0], bypass };
      return { ...prev, pad: next };
    });
  }, []);

  const handlePadFxParamChange = useCallback((paramId: string, value: number) => {
    padFxParamsRef.current = { ...padFxParamsRef.current, [paramId]: value };
    setPadFxParams((prev) => ({ ...prev, [paramId]: value }));
    mpcAudio.setPadFxParam(paramId, value);
    setPluginChains((prev) => {
      const padChain = getChain(prev, { type: 'pad' });
      if (padChain.length === 0 || padChain[0].source !== 'builtin') return prev;
      const next = [...padChain];
      const existing = readBuiltinParamsFromState(next[0].state);
      next[0] = { ...next[0], state: { params: { ...existing, [paramId]: value } } };
      return { ...prev, pad: next };
    });
  }, []);

  /** Drops soft-takeover locks of every Pad FX knob (`padfx:*`), e.g. after the plugin or project changed. */
  const clearPadFxPickupState = useCallback(() => {
    const slots = knobPickupRef.current.slots;
    if (!Object.keys(slots).some((key) => key.startsWith('padfx:'))) return;
    const next = { ...slots };
    for (const key of Object.keys(next)) if (key.startsWith('padfx:')) delete next[key];
    knobPickupRef.current = { ...knobPickupRef.current, slots: next };
  }, []);

  // A different plugin has different parameters behind each knob: never carry pickup locks across.
  useEffect(() => {
    clearPadFxPickupState();
  }, [activePadFxPluginId, clearPadFxPickupState]);

  /** Loads `plugin` (null = dry) into the engine and mirrors it in state; a failed load keeps the previous plugin. */
  const loadPadFxPlugin = useCallback(
    async (plugin: MpcFxPlugin | null, params?: Record<string, number>, bypass = false) => {
      const token = ++padFxLoadTokenRef.current;
      setPadFxError(null);
      if (!plugin) {
        padFxBypassRef.current = false;
        padFxParamsRef.current = {};
        setActivePadFxPluginId(null);
        setPadFxParams({});
        setPadFxBypass(false);
        await mpcAudio.loadPadFxPlugin(null);
        return;
      }
      const merged = { ...getPluginDefaultParams(plugin), ...(params ?? {}) };
      padFxBypassRef.current = bypass;
      padFxParamsRef.current = merged;
      setActivePadFxPluginId(plugin.id);
      setPadFxParams(merged);
      setPadFxBypass(bypass);
      const result = await mpcAudio.loadPadFxPlugin(plugin, merged, bypass);
      if (token !== padFxLoadTokenRef.current) return; // a newer load owns the state now
      if (!result.ok) {
        if (/superseded/i.test(result.reason ?? '')) return;
        setPadFxError(result.reason ?? 'Pad FX plugin failed to load.');
        syncPadFxFromEngine();
        return;
      }
      // Re-apply the latest UI state: bypass / slider tweaks made while the module was loading must win.
      mpcAudio.setPadFxBypass(padFxBypassRef.current);
      for (const [paramId, value] of Object.entries(padFxParamsRef.current)) {
        mpcAudio.setPadFxParam(paramId, value);
      }
    },
    [syncPadFxFromEngine]
  );

  const handlePadFxPluginChange = useCallback(
    (pluginId: string | null) => {
      const plugin = pluginId ? (padFxPluginsRef.current.find((p) => p.id === pluginId) ?? null) : null;
      void loadPadFxPlugin(plugin);
      setPluginChains((prev) => {
        const padChain = getChain(prev, { type: 'pad' });
        if (!plugin) {
          const rest = padChain.filter((s, idx) => !(idx === 0 && s.source === 'builtin'));
          const next: PluginChains = { ...prev };
          if (rest.length === 0) delete next.pad;
          else next.pad = rest;
          return next;
        }
        const slot1: PluginSlot = {
          id: padChain[0]?.id ?? PAD_FX_MIGRATED_SLOT_ID,
          kind: 'fx',
          source: 'builtin',
          pluginId: plugin.id,
          bypass: plugin.bypass,
          mix: 1,
          state: { params: getPluginDefaultParams(plugin) },
        };
        const rest = padChain.length > 0 && padChain[0].source === 'builtin' ? padChain.slice(1) : padChain.slice(0, 3);
        return { ...prev, pad: [slot1, ...rest] };
      });
    },
    [loadPadFxPlugin]
  );

  const handleImportCommunityFxPlugin = useCallback(
    async (file: File) => {
      try {
        const source = await file.text();
        const result = registerCommunityPluginFromSource(file.name, source);
        if (!result.ok) {
          setPadFxError(`Could not import ${file.name}: ${result.reason}`);
          return;
        }
        const plugin = result.plugin;
        // Projects persist at most MAX_COMMUNITY_FX_PLUGINS: refuse here instead of silently dropping on save.
        const communityCount = padFxPluginsRef.current.filter((p) => !p.builtIn).length;
        const replacing = padFxPluginsRef.current.some((p) => !p.builtIn && p.id === plugin.id);
        if (!replacing && communityCount >= MAX_COMMUNITY_FX_PLUGINS) {
          setPadFxError(
            `Could not import ${file.name}: the limit of ${MAX_COMMUNITY_FX_PLUGINS} community plugins is reached.`
          );
          return;
        }
        communityFxSourcesRef.current.set(plugin.id, source);
        setCommunityFxPlugins((prev) => [...prev.filter((p) => p.id !== plugin.id), plugin]);
        padFxPluginsRef.current = [...padFxPluginsRef.current.filter((p) => p.id !== plugin.id), plugin];
        await loadPadFxPlugin(plugin);
      } catch (err) {
        setPadFxError(`Could not import ${file.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [loadPadFxPlugin]
  );

  /** Keep all engine plugin insert runtimes (master, pad, tracks) synced with `pluginChains`. */
  useEffect(() => {
    const prev = pluginChainsRef.current;
    const merged: PluginChains = {};
    for (const k of Object.keys(pluginChains)) {
      const prevList = prev[k] ?? [];
      merged[k] = pluginChains[k].map((sl) => {
        const old = prevList.find((p) => p.id === sl.id);
        return old && old.state != null && sl.state == null ? { ...sl, state: old.state } : sl;
      });
    }
    pluginChainsRef.current = merged;

    // Master chain
    void mpcAudio.setMasterInserts(merged.master ?? []);

    // Pad chain: preserve legacy per-destBus path when slot 1 is a single builtin FX at 100% mix
    const padList = merged.pad ?? [];
    if (padList.length === 0) {
      void mpcAudio.setPadInsertChain([], false);
    } else if (isLegacySinglePadFxChain(padList)) {
      void mpcAudio.setPadInsertChain([], false);
      const legacy = extractLegacyPadFxState(padList);
      if (legacy) {
        const wanted = padFxPluginsRef.current.find((p) => p.id === legacy.pluginId) ?? null;
        if (wanted) {
          const samePlugin = activePadFxStateRef.current?.pluginId === wanted.id;
          if (!samePlugin) {
            void loadPadFxPlugin(wanted, legacy.params, legacy.bypass);
          } else {
            if (legacy.bypass !== padFxBypassRef.current) {
              padFxBypassRef.current = legacy.bypass;
              setPadFxBypass(legacy.bypass);
              mpcAudio.setPadFxBypass(legacy.bypass);
            }
          }
        }
      }
    } else {
      // Multi-slot / WAM / partial-mix pad chain runs through unified padInserts bus
      if (activePadFxStateRef.current) {
        void loadPadFxPlugin(null);
      }
      void mpcAudio.setPadInsertChain(padList, true);
    }

    // Track chains: sync active keys and clear removed ones
    const activeTrackKeys = new Set(Object.keys(merged).filter((k) => k.startsWith('track:')));
    for (const k of activeTrackKeys) {
      const trackId = k.slice(6);
      void mpcAudio.setTrackInserts(trackId, merged[k]);
    }
    for (const existingTrackId of mpcAudio.getTrackInsertTargetIds()) {
      if (!activeTrackKeys.has(`track:${existingTrackId}`)) {
        void mpcAudio.setTrackInserts(existingTrackId, []);
      }
    }
  }, [pluginChains, loadPadFxPlugin]);

  // Clear focus if focused slot was removed.
  useEffect(() => {
    if (!focusedPluginSlot) return;
    const list = pluginChains[focusedPluginSlot.targetKey] ?? [];
    if (!list.some((s) => s.id === focusedPluginSlot.slotId)) {
      setFocusedPluginSlot(null);
    }
  }, [pluginChains, focusedPluginSlot]);

  // Capture live plugin state (knobs, presets inside the plugin) across Master + Pad + Track chains.
  // Bumping `pluginStateRev` marks the project dirty so autosave picks up the change.
  const [pluginStateRev, setPluginStateRev] = useState(0);
  const capturePluginStates = useCallback(async (): Promise<void> => {
    const targets: Array<{ key: string; chain: ReturnType<typeof mpcAudio.getMasterInsertChain> }> = [
      { key: 'master', chain: mpcAudio.getMasterInsertChain() },
      { key: 'pad', chain: mpcAudio.getPadInsertChain() },
      ...mpcAudio.getTrackInsertTargetIds().map((trackId) => ({
        key: `track:${trackId}`,
        chain: mpcAudio.getTrackInsertChain(trackId),
      })),
    ];
    let changed = false;
    const nextChains: PluginChains = { ...pluginChainsRef.current };
    for (const { key, chain } of targets) {
      if (!chain || !nextChains[key] || nextChains[key].length === 0) continue;
      const states = await chain.captureStates();
      nextChains[key] = nextChains[key].map((sl) => {
        if (!(sl.id in states)) return sl;
        if (JSON.stringify(sl.state) === JSON.stringify(states[sl.id])) return sl;
        changed = true;
        return { ...sl, state: states[sl.id] };
      });
    }
    if (changed) {
      pluginChainsRef.current = nextChains;
      setPluginStateRev((r) => r + 1);
    }
    const instStates = await mpcAudio.captureWamInstrumentStates();
    if (Object.keys(instStates).length > 0) {
      const mergedInst = { ...instrumentPluginStatesRef.current, ...instStates };
      if (JSON.stringify(mergedInst) !== JSON.stringify(instrumentPluginStatesRef.current)) {
        instrumentPluginStatesRef.current = mergedInst;
        setPluginStateRev((r) => r + 1);
      }
    }
  }, []);
  const totalInsertSlotCount = useMemo(
    () => Object.values(pluginChains).reduce((sum, list) => sum + list.length, 0),
    [pluginChains],
  );
  useEffect(() => {
    if (totalInsertSlotCount === 0) return;
    const id = window.setInterval(() => void capturePluginStates(), 1500);
    return () => window.clearInterval(id);
  }, [totalInsertSlotCount, capturePluginStates]);

  const restorePadFxFromProject = useCallback(
    (project: MpcProjectV1) => {
      clearPadFxPickupState();
      const scope: PadFxScope = project.padFxScope === 'all' ? 'all' : 'selected';
      setPadFxScope(scope);
      mpcAudio.setPadFxScope(scope);
      const restored: MpcFxPlugin[] = [];
      const idMap = new Map<string, string>();
      const sources = new Map<string, string>();
      for (const stored of project.communityFxPlugins ?? []) {
        const result = registerCommunityPluginFromSource(stored.name, stored.sourceCode);
        if (!result.ok) {
          console.warn('[pad fx] community plugin skipped:', stored.name, result.reason);
          continue;
        }
        restored.push(result.plugin);
        idMap.set(stored.id, result.plugin.id);
        sources.set(result.plugin.id, stored.sourceCode);
      }
      communityFxSourcesRef.current = sources;
      setCommunityFxPlugins(restored);
      padFxPluginsRef.current = [...BUILTIN_FX_PLUGINS, ...restored];

      const sanitized = sanitizeChains(project.pluginChains);
      const migratedPad = migratePadFxToChain(project.activePadFx, sanitized.pad ?? [], idMap);
      const nextChains: PluginChains = { ...sanitized };
      if (migratedPad.length > 0) nextChains.pad = migratedPad;
      else delete nextChains.pad;
      pluginChainsRef.current = nextChains;
      setPluginChains(nextChains);
      setLayerSetup(project.layerSetup);
      setOrbitPatch(project.orbitPatch ?? makeOrbit());
      setPolyBank(project.polyBank ?? createBank(createPattern({ name: 'Poly pattern', lanes: [] })));
      instrumentPluginStatesRef.current = { ...(project.instrumentPluginStates ?? {}) };

      // Apply saved state to reused plugin instances across master, pad, and tracks.
      void mpcAudio.setMasterInserts(nextChains.master ?? [], { applyState: true });
      const activeTrackKeys = new Set(Object.keys(nextChains).filter((k) => k.startsWith('track:')));
      for (const k of activeTrackKeys) {
        void mpcAudio.setTrackInserts(k.slice(6), nextChains[k], { applyState: true });
      }
      for (const existingTrackId of mpcAudio.getTrackInsertTargetIds()) {
        if (!activeTrackKeys.has(`track:${existingTrackId}`)) {
          void mpcAudio.setTrackInserts(existingTrackId, []);
        }
      }

      if (migratedPad.length === 0 || isLegacySinglePadFxChain(migratedPad)) {
        void mpcAudio.setPadInsertChain([], false, { applyState: true });
        const saved = extractLegacyPadFxState(migratedPad) ?? project.activePadFx;
        const wantedId = saved ? (idMap.get(saved.pluginId) ?? saved.pluginId) : null;
        const plugin = wantedId ? ([...BUILTIN_FX_PLUGINS, ...restored].find((p) => p.id === wantedId) ?? null) : null;
        void loadPadFxPlugin(plugin, plugin ? saved?.params : undefined, plugin ? (saved?.bypass ?? false) : false);
      } else {
        void loadPadFxPlugin(null);
        void mpcAudio.setPadInsertChain(migratedPad, true, { applyState: true });
      }
    },
    [loadPadFxPlugin, clearPadFxPickupState]
  );

  /** K1..K8 (CC20..27) while the controller targets Focused Plugin / Pad FX: soft-takeover per parameter. */
  const handlePadFxKnob = (knobIndex: number, norm: number) => {
    // 0. If a WAM instrument panel has K1–K8 focus, route directly to its parameters.
    const focusedInstKey = focusedWamInstrumentKeyRef.current;
    if (focusedInstKey) {
      const inst = mpcAudio.getWamInstrument(focusedInstKey);
      const descriptors = inst?.getParamDescriptors() ?? [];
      const mapped = mapKnobToParamList(descriptors, knobIndex, norm);
      if (inst && mapped) {
        inst.setParamValue(mapped.paramId, mapped.value);
        return;
      }
    }

    // 1. If a plugin slot is explicitly focused in the Plugin Inserts panel, route K1–K8 there first.
    const focused = focusedPluginSlotRef.current;
    if (focused) {
      const chainRuntime =
        focused.targetKey === 'master'
          ? mpcAudio.getMasterInsertChain()
          : focused.targetKey === 'pad'
            ? mpcAudio.getPadInsertChain()
            : focused.targetKey.startsWith('track:')
              ? mpcAudio.getTrackInsertChain(focused.targetKey.slice(6))
              : null;
      const slot = (pluginChainsRef.current[focused.targetKey] ?? []).find((s) => s.id === focused.slotId);
      if (chainRuntime && slot) {
        const descriptors = chainRuntime.getParamDescriptors(focused.slotId);
        const mapped = mapKnobToSlotTarget(descriptors, knobIndex, norm);
        if (!mapped) return;
        const targetObj: ChainTarget =
          focused.targetKey === 'master'
            ? { type: 'master' }
            : focused.targetKey === 'pad'
              ? { type: 'pad' }
              : { type: 'track', trackId: focused.targetKey.slice(6) };
        if (mapped.kind === 'bypass') {
          if (mapped.bypass !== slot.bypass) {
            const nextChains = setSlotBypass(pluginChainsRef.current, targetObj, slot.id, mapped.bypass);
            pluginChainsRef.current = nextChains;
            setChainForTarget(targetObj, getChain(nextChains, targetObj));
          }
          return;
        }
        if (mapped.kind === 'mix') {
          if (Math.abs(mapped.mix - slot.mix) > 1e-4) {
            const nextChains = setSlotMix(pluginChainsRef.current, targetObj, slot.id, mapped.mix);
            pluginChainsRef.current = nextChains;
            setChainForTarget(targetObj, getChain(nextChains, targetObj));
          }
          return;
        }
        const currentParams = slot.source === 'builtin' ? readBuiltinParamsFromState(slot.state) : {};
        const range = Math.max(0.0001, mapped.descriptor.max - mapped.descriptor.min);
        const current = currentParams[mapped.paramId] ?? mapped.descriptor.defaultValue;
        const res = processKnobPickup({
          state: knobPickupRef.current,
          paramId: `padfx:${focused.targetKey}:${focused.slotId}:k${knobIndex}:${mapped.paramId}`,
          physicalNorm: norm,
          storedNorm: (current - mapped.descriptor.min) / range,
          mode: slot.source === 'wam' ? 'immediate' : padFxPickupModeRef.current,
        });
        knobPickupRef.current = res.nextState;
        if (res.applied) {
          chainRuntime.setParamValue(focused.slotId, mapped.paramId, mapped.value);
          if (slot.source === 'builtin') {
            const prevChain = getChain(pluginChainsRef.current, targetObj);
            const nextChain = prevChain.map((s) =>
              s.id === slot.id
                ? { ...s, state: { params: { ...readBuiltinParamsFromState(s.state), [mapped.paramId]: mapped.value } } }
                : s,
            );
            const nextChains: PluginChains = { ...pluginChainsRef.current, [focused.targetKey]: nextChain };
            pluginChainsRef.current = nextChains;
            setChainForTarget(targetObj, nextChain);
          }
        }
        return;
      }
    }

    // 2. Fallback: active legacy Pad FX plugin.
    const state = activePadFxStateRef.current;
    const plugin = state ? padFxPluginsRef.current.find((p) => p.id === state.pluginId) : undefined;
    if (!state || !plugin) {
      const now = Date.now();
      if (now - padFxNoticeAtRef.current > 2500) {
        padFxNoticeAtRef.current = now;
        notify('No plugin focused. Click K1–K8 on a Mixer insert or pick a Pad FX plugin.', 'info');
      }
      return;
    }
    const target = mapKnobCcToPluginParam(plugin, knobIndex, false, norm);
    if (!target) return;
    if (target.kind === 'bypass') {
      if (target.bypass !== state.bypass) handlePadFxBypassChange(target.bypass);
      return;
    }
    const { descriptor } = target;
    if (descriptor.id.startsWith('__unused')) return;
    const range = Math.max(0.0001, descriptor.max - descriptor.min);
    const current = state.params[descriptor.id] ?? descriptor.defaultValue;
    const res = processKnobPickup({
      state: knobPickupRef.current,
      paramId: `padfx:${plugin.id}:k${knobIndex}:${descriptor.id}`,
      physicalNorm: norm,
      storedNorm: (current - descriptor.min) / range,
      mode: padFxPickupModeRef.current,
    });
    knobPickupRef.current = res.nextState;
    if (res.applied) handlePadFxParamChange(descriptor.id, target.value);
  };
  const handlePadFxKnobRef = useRef(handlePadFxKnob);
  handlePadFxKnobRef.current = handlePadFxKnob;

  const activeSequenceId = sequences[activeSeqIndex]?.id;
  useEffect(() => {
    setSelectedPianoNoteIds(new Set());
  }, [activeSequenceId]);

  const ensureAudioReady = useCallback(() => {
    const ok = mpcAudio.init();
    setAudioState(mpcAudio.getState());
    if (ok) {
      // Pre-ensure selected pad waveform buffer exists for immediate LCD inspection
      const pad = findPadById(selectedPadIdRef.current);
      if (!mpcAudio.getPadBuffer(pad.id)) {
        mpcAudio.ensurePadBuffer(pad);
        setBufferRevision((r) => r + 1);
      }
    }
    return ok;
  }, [findPadById]);

  const polyTargetOptions = useMemo(
    () => [
      { kind: 'synth' as const, label: 'Project synth' },
      { kind: 'midi' as const, label: 'MIDI out (external)' },
      ...quickPatchSlots.map((q) => ({ kind: 'patch' as const, id: q.catalogId, label: `Patch: ${q.label}` })),
      ...Array.from({ length: 16 }, (_, i) => ({ kind: 'drum' as const, id: `A${String(i + 1).padStart(2, '0')}`, label: `Pad A${String(i + 1).padStart(2, '0')}` })),
    ],
    [quickPatchSlots]
  );

  const togglePolyPlay = useCallback(() => {
    if (polyDriverRef.current?.running) {
      polyDriverRef.current.stop();
      polyMidiPanic();
      mpcAudio.cancelScheduledNotes();
      setPolyPlaying(false);
      setPolyPlayheads({});
      setPolyQueuedPlayId(null);
      return;
    }
    if (!ensureAudioReady() || !mpcAudio.ctx) return;
    const ctx = mpcAudio.ctx;
    void ctx.resume();
    polyLastMidiRef.current.clear();
    const driver = new PolySeqDriver(() => playFamily(polyBankRef.current).pattern, {
      now: () => ctx.currentTime,
      onEvent: (e, cc) => {
        if (e.target.kind === 'midi') {
          const port = polyMidiOutRef.current;
          if (!port) return;
          polyMidiChannelsRef.current.add(e.channel);
          const nowMs = performance.now();
          for (const m of eventToMidiMessages(e)) polySendMidiRef.current(port, m.bytes, nowMs + (m.timeSec - ctx.currentTime) * 1000);
          return;
        }
        if (e.type !== 'note') return;
        const vel = Math.min(1, e.velocity * (cc[7] != null ? cc[7] / 127 : 1));
        if (e.target.kind === 'drum') {
          const pad = e.target.id ? lookupPadById(e.target.id) : undefined;
          if (pad) mpcAudio.triggerPad(pad, vel, { when: e.time, padLookup: lookupPadById });
          return;
        }
        let patchOverride;
        if (e.target.kind === 'patch' && e.target.id) patchOverride = getSoundDesignPatchById(e.target.id);
        if (cc[74] != null) {
          const base = patchOverride ?? patchRef.current;
          patchOverride = { ...base, filter: { ...base.filter, frequency: 200 * Math.pow(2, (cc[74] / 127) * 6) } };
        }
        const prevMidi = polyLastMidiRef.current.get(e.laneId);
        polyLastMidiRef.current.set(e.laneId, e.midi);
        mpcAudio.scheduleSynthNote(
          midiNumberToNoteName(e.midi),
          vel,
          e.time,
          e.durationSec,
          `poly:${e.laneId}:${e.midi}`,
          undefined,
          patchOverride,
          e.glide && prevMidi !== undefined && prevMidi !== e.midi ? midiNumberToNoteName(prevMidi) : undefined
        );
      },
      onPlayhead: (laneId, step, time) => {
        window.setTimeout(() => setPolyPlayheads((p) => (p[laneId] === step ? p : { ...p, [laneId]: step })), Math.max(0, (time - ctx.currentTime) * 1000));
      },
    });
    polyDriverRef.current = driver;
    driver.start();
    setPolyPlaying(true);
  }, [ensureAudioReady, lookupPadById, polyMidiPanic]);

  useEffect(() => () => polyDriverRef.current?.stop(), []);

  // Switching the play target restarts the lanes from step 1 unless already committed cleanly at a bar boundary.
  useEffect(() => {
    if (polySkipPhaseResetRef.current) {
      polySkipPhaseResetRef.current = false;
      return;
    }
    polyDriverRef.current?.resetPhase();
  }, [polyBank.playId]);

  const handleRequestPolyPlayFamily = useCallback((familyId: string) => {
    const driver = polyDriverRef.current;
    if (driver?.running && polySwitchModeRef.current === 'nextBar' && polyBankRef.current.playId !== familyId) {
      setPolyQueuedPlayId(familyId);
      driver.queueSwitch(() => {
        polySkipPhaseResetRef.current = true;
        setPolyBank((b) => setPlayTarget(b, familyId));
        setPolyQueuedPlayId(null);
      });
      return;
    }
    driver?.cancelQueuedSwitch();
    setPolyQueuedPlayId(null);
    setPolyBank((b) => setPlayTarget(b, familyId));
  }, []);

  const handlePolyAlignAll = useCallback(() => {
    polyDriverRef.current?.resetPhase();
    setPolyPlayheads({});
  }, []);

  const handlePolyEvolveNow = useCallback((laneId?: string) => {
    polyDriverRef.current?.evolveNow(laneId);
  }, []);

  const handlePolyResetEvolved = useCallback((laneId?: string) => {
    polyDriverRef.current?.resetEvolved(laneId);
  }, []);

  const capturePolySnapshot = useCallback(() => {
    const b = polyBankRef.current;
    const live = b.editId === b.playId && polyDriverRef.current?.running ? polyDriverRef.current.snapshotLanes() : null;
    setPolyBank(captureSnapshot(b, b.editId, live ?? editFamily(b).pattern.lanes));
  }, []);

  const exportPolyMidi = useCallback((cycles: number) => {
    const fam = playFamily(polyBankRef.current);
    const running = polyDriverRef.current?.running;
    // While playing, export the live evolved moment exactly as it sounds now (frozen), otherwise render the authored pattern.
    const lanes = running ? polyDriverRef.current!.snapshotLanes().map((l) => ({ ...l, evolve: undefined })) : fam.pattern.lanes;
    downloadMidi(buildPolyMidi({ ...fam.pattern, lanes }, { cycles }), `poly-seq-${fam.letter}`);
  }, []);
  const polyActionsRef = useRef({ togglePlay: () => {}, snapshot: () => {} });
  polyActionsRef.current = { togglePlay: togglePolyPlay, snapshot: capturePolySnapshot };

  const openWamInstrumentGui = useCallback(
    (key: string, pluginId: string, title: string, dest: 'synth' | 'drum' | { trackId: string } = 'synth') => {
      ensureAudioReady();
      void mpcAudio.ensureWamInstrument(key, pluginId, dest, instrumentPluginStatesRef.current[key]);
      setWamInstrumentModal({ key, pluginId, title });
    },
    [ensureAudioReady]
  );

  // -------------------------
  // GLOBAL UNDO / REDO
  // -------------------------
  const captureHistoryEntry = useCallback((): HistoryEntry => {
    const seqs = sequencesRef.current;
    const active = seqs[activeSeqIndexRef.current] ?? seqs[0];
    return {
      padBanks: padBanksRef.current,
      sequences: seqs,
      activeSeqId: active?.id ?? '',
      songBlocks: songBlocksRef.current,
      liveLayers: liveLayersRef.current,
      patch: patchRef.current,
      mixer: { ...mixerRef.current },
      padBufferRefs: mpcAudio.snapshotPadBuffers(),
      flowArrangement: flowArrangementRef.current,
      takes: takesRef.current,
      timelineSession: timelineSessionRef.current,
      automationLanes: automationLanesRef.current,
    };
  }, []);

  const circleLooper = useCircleLooper({
    ensureAudioReady,
    bpmRef,
    isPlayingRef,
    mainMetronomeOnRef: metronomeRef,
    barAnchorAudioTimeRef,
    selectedUsbInputId,
    notify,
  });

  const syncHistoryCounts = useCallback(() => {
    const h = historyRef.current;
    setHistoryCounts({ undo: h ? h.past.length : 0, redo: h ? h.future.length : 0 });
  }, []);

  /**
   * Requests an undo checkpoint for the edit just made. The entry is captured
   * after React commits the edit, so it always holds the post-edit state.
   */
  const commitHistory = useCallback((coalesceKey: string | null = null, windowMs = 800) => {
    projectEpochRef.current += 1;
    const prev = pendingCommitRef.current;
    pendingCommitRef.current =
      prev && prev.coalesceKey !== coalesceKey ? { coalesceKey: null, windowMs: 0 } : { coalesceKey, windowMs };
    setHistoryTick((t) => t + 1);
  }, []);

  /** Starts a fresh history whose baseline is the state after the next commit. */
  const resetHistory = useCallback(() => {
    resetHistoryPendingRef.current = true;
    pendingCommitRef.current = null;
    setHistoryTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (resetHistoryPendingRef.current) {
      resetHistoryPendingRef.current = false;
      pendingCommitRef.current = null;
      recordDirtyRef.current = false;
      historyRef.current = createHistory(captureHistoryEntry());
      lastCommitRef.current = { key: null, at: 0 };
      syncHistoryCounts();
      return;
    }
    const req = pendingCommitRef.current;
    if (!req) return;
    pendingCommitRef.current = null;
    const h = historyRef.current;
    // Before startup restore finishes there is no baseline yet; the reset captures this state.
    if (!h) return;
    const entry = captureHistoryEntry();
    const now = Date.now();
    const last = lastCommitRef.current;
    const coalesce =
      req.coalesceKey !== null && last.key === req.coalesceKey && now - last.at <= req.windowMs && h.past.length > 0;
    historyRef.current = coalesce ? { ...h, present: entry, future: [] } : pushHistory(h, entry);
    lastCommitRef.current = { key: req.coalesceKey, at: now };
    syncHistoryCounts();
  }, [historyTick, captureHistoryEntry, syncHistoryCounts]);

  // Live layers and mixer edits become undo steps (slider drags coalesce within 800 ms).
  // Declared after the history effect so undo/redo and project loads, which already match
  // `present`, never push a checkpoint of their own.
  useEffect(() => {
    const present = historyRef.current?.present;
    if (!present) return;
    if (present.liveLayers !== liveLayers) {
      commitHistory('live-layers');
      return;
    }
    const m = present.mixer;
    if (
      m.drumVolume !== drumVolume ||
      m.synthVolume !== synthVolume ||
      m.masterVolume !== masterVolume ||
      m.drumMuted !== drumMuted ||
      m.synthMuted !== synthMuted
    ) {
      commitHistory('mixer');
    }
  }, [commitHistory, liveLayers, drumVolume, synthVolume, masterVolume, drumMuted, synthMuted]);

  /** Commits live-recorded hits as one undo step (end of a pass, or when recording stops). */
  const commitRecordPass = useCallback(() => {
    if (!recordDirtyRef.current) return;
    recordDirtyRef.current = false;
    commitHistory();
  }, [commitHistory]);
  const commitRecordPassRef = useRef(commitRecordPass);
  commitRecordPassRef.current = commitRecordPass;

  const applyHistoryEntry = useCallback((entry: HistoryEntry) => {
    const banks = carryPadMutes(entry.padBanks, padBanksRef.current);
    const seqs = carryTrackMutes(entry.sequences, sequencesRef.current);
    padBanksRef.current = banks;
    sequencesRef.current = seqs;
    setPadBanks(banks);
    setSequences(seqs);
    const found = seqs.findIndex((s) => s.id === entry.activeSeqId);
    const seqIdx = Math.max(0, Math.min(seqs.length - 1, found >= 0 ? found : activeSeqIndexRef.current));
    activeSeqIndexRef.current = seqIdx;
    setActiveSeqIndex(seqIdx);
    setSongBlocks(entry.songBlocks);
    setLiveLayers(entry.liveLayers);
    setPatch(entry.patch);
    mpcAudio.applyPatch(entry.patch);
    const m = entry.mixer;
    setDrumVolume(m.drumVolume);
    setSynthVolume(m.synthVolume);
    setMasterVolume(m.masterVolume);
    setDrumMuted(m.drumMuted);
    setSynthMuted(m.synthMuted);
    mpcAudio.setBusMix(m);
    mpcAudio.restorePadBuffers(entry.padBufferRefs);
    flowArrangementRef.current = entry.flowArrangement ?? null;
    setFlowArrangement(entry.flowArrangement ?? null);
    takesRef.current = entry.takes ?? [];
    setTakes(entry.takes ?? []);
    timelineSessionRef.current = entry.timelineSession ?? null;
    setTimelineSession(entry.timelineSession ?? null);
    automationLanesRef.current = entry.automationLanes ?? [];
    setAutomationLanes(entry.automationLanes ?? []);
    setBufferRevision((r) => r + 1);
  }, []);

  const handleUndo = useCallback(() => {
    let h = historyRef.current;
    if (!h) return;
    // Hits recorded in the current pass are not committed yet: checkpoint them so undo removes them.
    if (recordDirtyRef.current) {
      recordDirtyRef.current = false;
      h = pushHistory(h, captureHistoryEntry());
    }
    if (!canUndo(h)) {
      historyRef.current = h;
      syncHistoryCounts();
      return;
    }
    const next = undoHistory(h);
    historyRef.current = next;
    pendingCommitRef.current = null;
    lastCommitRef.current = { key: null, at: 0 };
    applyHistoryEntry(next.present);
    syncHistoryCounts();
    notify(`Undo${next.past.length > 0 ? ` (${next.past.length} more)` : ''}`, 'info');
  }, [applyHistoryEntry, captureHistoryEntry, notify, syncHistoryCounts]);

  const handleRedo = useCallback(() => {
    const h = historyRef.current;
    if (!h || !canRedo(h)) return;
    const next = redoHistory(h);
    historyRef.current = next;
    pendingCommitRef.current = null;
    lastCommitRef.current = { key: null, at: 0 };
    applyHistoryEntry(next.present);
    syncHistoryCounts();
    notify(`Redo${next.future.length > 0 ? ` (${next.future.length} more)` : ''}`, 'info');
  }, [applyHistoryEntry, notify, syncHistoryCounts]);

  // -------------------------
  // PAD MUTE, PAD UTILITY (COPY / SWAP / CLEAR) & ERASE
  // -------------------------
  const replacePadBanks = useCallback((next: Record<PadBankId, PadConfig[]>) => {
    padBanksRef.current = next;
    setPadBanks(next);
  }, []);

  // Paint Color / Bulk Select edits (color, choke group, submix) across any banks
  const handleBulkUpdatePads = useCallback(
    (padIds: string[], patch: Partial<Pick<PadConfig, 'color' | 'chokeGroup' | 'submix'>>) => {
      if (padIds.length === 0) return;
      const next = bulkUpdatePads(padBanksRef.current, padIds, patch);
      replacePadBanks(next);
      commitHistory(patch.color !== undefined ? 'bulk-pad-color' : null, 600);
    },
    [commitHistory, replacePadBanks]
  );

  // -------------------------
  // MULTI-PROGRAM DRUM KITS (instant song switching)
  // -------------------------
  // Keep the active slot in step with the live pad banks
  useEffect(() => {
    setDrumPrograms((prev) => {
      const idx = prev.findIndex((p) => p.id === activeProgramId);
      if (idx < 0 || prev[idx].padBanks === padBanks) return prev;
      const next = prev.slice();
      next[idx] = { ...prev[idx], padBanks };
      return next;
    });
  }, [padBanks, activeProgramId]);

  /** Program list with the active slot's banks taken from the live pads. */
  const getSyncedPrograms = useCallback((): DrumProgramSlot[] => {
    const activeId = activeProgramIdRef.current;
    return drumProgramsRef.current.map((p) =>
      p.id === activeId && p.padBanks !== padBanksRef.current ? { ...p, padBanks: padBanksRef.current } : p
    );
  }, []);

  /** Makes `target` the live kit. Undo history restarts: pad edits never cross a program switch. */
  const activateProgram = useCallback(
    (programs: DrumProgramSlot[], target: DrumProgramSlot) => {
      // Silence the previous program's voices before its buffers are swapped out
      mpcAudio.stopAll();
      resetLiveLoops(target.padBanks);
      const snapshot = programBufferSnapshotsRef.current.get(target.id);
      // Programs without a stored snapshot (loaded from a project) start from factory sounds
      mpcAudio.restorePadBuffers(snapshot ?? { buffers: new Map(), pendingPcm: new Map() });
      mpcAudio.resetLayerCycles();
      drumProgramsRef.current = programs;
      activeProgramIdRef.current = target.id;
      setDrumPrograms(programs);
      setActiveProgramId(target.id);
      replacePadBanks(target.padBanks);
      setBufferRevision((r) => r + 1);
      setProjectAudioRev((r) => r + 1);
      projectEpochRef.current += 1;
      // Pending async renders (Synth → Pads, bounces) were aimed at the previous program
      projectGenerationRef.current += 1;
      resetHistory();
    },
    [replacePadBanks, resetHistory, resetLiveLoops]
  );

  const handleSelectProgram = useCallback(
    (id: string) => {
      if (id === activeProgramIdRef.current) return;
      const programs = getSyncedPrograms();
      const target = programs.find((p) => p.id === id);
      if (!target) return;
      programBufferSnapshotsRef.current.set(activeProgramIdRef.current, mpcAudio.snapshotPadBuffers());
      activateProgram(programs, target);
      notify(`Program: ${target.name}`, 'info');
    },
    [activateProgram, getSyncedPrograms, notify]
  );

  const handleCreateProgram = useCallback(() => {
    const programs = getSyncedPrograms();
    programBufferSnapshotsRef.current.set(activeProgramIdRef.current, mpcAudio.snapshotPadBuffers());
    const slot = createDefaultProgramSlot(createDefaultPadConfigs(), `Program ${programs.length + 1}`);
    activateProgram([...programs, slot], slot);
    notify(`Created ${slot.name} (factory kit).`, 'success');
  }, [activateProgram, getSyncedPrograms, notify]);

  const handleDuplicateProgram = useCallback(() => {
    const programs = getSyncedPrograms();
    const current = programs.find((p) => p.id === activeProgramIdRef.current);
    if (!current) return;
    const snapshot = mpcAudio.snapshotPadBuffers();
    programBufferSnapshotsRef.current.set(current.id, snapshot);
    const copy = duplicateProgramSlot(current);
    // Buffers are immutable and shared, so the copy starts with the very same samples
    programBufferSnapshotsRef.current.set(copy.id, {
      buffers: new Map(snapshot.buffers),
      pendingPcm: new Map(snapshot.pendingPcm),
    });
    activateProgram([...programs, copy], copy);
    notify(`Duplicated as ${copy.name}.`, 'success');
  }, [activateProgram, getSyncedPrograms, notify]);

  const handleRenameProgram = useCallback(
    (id: string, name: string) => {
      const renamed = renameProgramSlot(getSyncedPrograms(), id, name);
      drumProgramsRef.current = renamed;
      setDrumPrograms(renamed);
      projectEpochRef.current += 1;
    },
    [getSyncedPrograms]
  );

  const handleDeleteProgram = useCallback(
    (id: string) => {
      const programs = getSyncedPrograms();
      const remaining = deleteProgramSlot(programs, id);
      if (remaining === programs) {
        notify('A project needs at least one drum program.', 'info');
        return;
      }
      const removedIdx = programs.findIndex((p) => p.id === id);
      programBufferSnapshotsRef.current.delete(id);
      if (id === activeProgramIdRef.current) {
        activateProgram(remaining, remaining[Math.max(0, removedIdx - 1)]);
      } else {
        drumProgramsRef.current = remaining;
        setDrumPrograms(remaining);
        projectEpochRef.current += 1;
        projectGenerationRef.current += 1;
      }
      notify('Program deleted.', 'info');
    },
    [activateProgram, getSyncedPrograms, notify]
  );

  // Bounce → Chop: render one timeline track to a stereo sample and open it in Chop Studio
  const handleBounceTrackToChop = useCallback(
    async (trackId: string) => {
      const session = timelineSessionRef.current;
      if (!session) {
        notify('Build or load an arrangement timeline before bouncing a track.', 'info');
        return;
      }
      const trackName = session.tracks.find((t) => t.id === trackId)?.name ?? 'track';
      const generation = projectGenerationRef.current;
      ensureAudioReady();
      notify(`Bouncing ${trackName} to Chop Studio…`, 'info');
      try {
        const sample = await renderTimelineTrackToAudioSample({
          session,
          trackId,
          padBanks: padBanksRef.current,
          getPadBuffer: (p) => mpcAudio.ensurePadBuffer(p),
          getAudioAssetBuffer: (id) => mpcAudio.getTimelineAudioBuffer(id),
          synthPatch: patchRef.current,
        });
        // A project swap while rendering must not drop a stale sample into the new project
        if (projectGenerationRef.current !== generation) return;
        addSamples([sample]);
        setActiveScreen('chop');
        notify(`Bounced ${trackName} → Chop Studio (${sample.name}).`, 'success');
      } catch (err) {
        notify(err instanceof Error ? err.message : `Could not bounce ${trackName}.`, 'error');
      }
    },
    [ensureAudioReady, notify]
  );

  const handleTogglePadMute = useCallback(
    (padId: string) => {
      const pad = findPadById(padId);
      if (pad.id === padId && !pad.muted) mpcAudio.stopPadVoices(padId);
      const next = togglePadMute(padBanksRef.current, padId);
      if (next !== padBanksRef.current) replacePadBanks(next);
    },
    [findPadById, replacePadBanks]
  );

  const handleUnmuteAll = useCallback(() => {
    const next = unmuteAllPads(padBanksRef.current);
    if (next === padBanksRef.current) return;
    replacePadBanks(next);
    notify('All pads unmuted.', 'info');
  }, [notify, replacePadBanks]);

  const handleCopyPad = useCallback(
    (sourcePadId: string, targetPadId: string) => {
      const next = copyPadConfig(padBanksRef.current, sourcePadId, targetPadId);
      if (next === padBanksRef.current) return;
      mpcAudio.stopPadVoices(targetPadId);
      mpcAudio.copyPadBuffer(sourcePadId, targetPadId);
      replacePadBanks(next);
      setBufferRevision((r) => r + 1);
      commitHistory();
      notify(`Copied pad ${sourcePadId} → ${targetPadId}.`, 'success');
    },
    [commitHistory, notify, replacePadBanks]
  );

  const handleSwapPads = useCallback(
    (padAId: string, padBId: string) => {
      const next = swapPadConfigs(padBanksRef.current, padAId, padBId);
      if (next === padBanksRef.current) return;
      mpcAudio.stopPadVoices(padAId);
      mpcAudio.stopPadVoices(padBId);
      mpcAudio.swapPadBuffers(padAId, padBId);
      replacePadBanks(next);
      setBufferRevision((r) => r + 1);
      commitHistory();
      notify(`Swapped pads ${padAId} ⇄ ${padBId}.`, 'success');
    },
    [commitHistory, notify, replacePadBanks]
  );

  const handleResetPad = useCallback(
    (padId: string) => {
      const next = resetPadConfig(padBanksRef.current, padId);
      if (next === padBanksRef.current) return;
      mpcAudio.stopPadVoices(padId);
      mpcAudio.clearPadBuffer(padId);
      replacePadBanks(next);
      setBufferRevision((r) => r + 1);
      commitHistory();
      notify(`Pad ${padId} reset to factory default.`, 'success');
    },
    [commitHistory, notify, replacePadBanks]
  );

  const replaceActiveSequence = useCallback((nextSeq: SequencePattern) => {
    const seqIdx = activeSeqIndexRef.current;
    const nextSeqs = sequencesRef.current.map((s, i) => (i === seqIdx ? nextSeq : s));
    sequencesRef.current = nextSeqs;
    setSequences(nextSeqs);
  }, []);

  // -------------------------
  // PIANO ROLL
  // -------------------------
  /** Replaces one sequence's piano-roll notes; the field is dropped when there are none. */
  const setPianoRollNotes = useCallback((seqId: string, notes: PianoRollNote[]) => {
    setSequences((prev) =>
      prev.map((seq) => {
        if (seq.id !== seqId) return seq;
        const { pianoRollNotes: _replaced, ...rest } = seq;
        return notes.length > 0 ? { ...rest, pianoRollNotes: notes } : rest;
      })
    );
  }, []);

  const handleUpdatePianoRollTarget = useCallback(
    (target: 'synth' | 'keygroup' | 'wam', padId?: string, instrumentId?: string) => {
      const seq = sequencesRef.current[activeSeqIndexRef.current];
      if (!seq) return;
      const nextPadId =
        padId ?? seq.pianoRollPadId ?? (target === 'keygroup' ? selectedPadIdRef.current : undefined);
      const nextWamId = target === 'wam' ? (instrumentId ?? seq.pianoRollInstrumentId ?? 'com.mpcDiy.polySynth') : seq.pianoRollInstrumentId;
      if (
        (seq.pianoRollTarget ?? 'synth') === target &&
        seq.pianoRollPadId === nextPadId &&
        seq.pianoRollInstrumentId === nextWamId
      ) {
        return;
      }
      if (target === 'wam' && nextWamId) {
        ensureAudioReady();
        const key = `pianoroll:${seq.id}`;
        void mpcAudio.ensureWamInstrument(key, nextWamId, 'synth', instrumentPluginStatesRef.current[key]);
      }
      setSequences((prev) =>
        prev.map((s) =>
          s.id === seq.id
            ? {
                ...s,
                pianoRollTarget: target,
                ...(nextPadId ? { pianoRollPadId: nextPadId } : {}),
                ...(nextWamId ? { pianoRollInstrumentId: nextWamId } : {}),
              }
            : s
        )
      );
      commitHistory();
    },
    [commitHistory, ensureAudioReady]
  );

  const handlePianoAuditionDown = useCallback(
    (midi: number, velocity: number) => {
      ensureAudioReady();
      const seq = sequencesRef.current[activeSeqIndexRef.current];
      const target = seq?.pianoRollTarget ?? 'synth';
      const noteName = midiNumberToNoteName(midi);
      if (target === 'keygroup') {
        pianoAuditionRef.current.set(midi, { target });
        const targetPad = findPadById(seq?.pianoRollPadId ?? selectedPadIdRef.current);
        mpcAudio.triggerKeygroupNote(targetPad, noteName, velocity, PIANO_ROLL_AUDITION_VOICE, lookupPadById);
      } else if (target === 'wam' && seq?.pianoRollInstrumentId) {
        const instKey = `pianoroll:${seq.id}`;
        pianoAuditionRef.current.set(midi, { target: 'wam', instKey });
        mpcAudio.triggerWamInstrumentNoteOn(instKey, seq.pianoRollInstrumentId, midi, velocity, 'synth', 0);
      } else {
        pianoAuditionRef.current.set(midi, { target: 'synth' });
        mpcAudio.triggerSynthNoteOn(noteName, velocity, PIANO_ROLL_AUDITION_VOICE);
      }
    },
    [ensureAudioReady, findPadById]
  );

  const handlePianoAuditionUp = useCallback((midi: number) => {
    const entry = pianoAuditionRef.current.get(midi);
    pianoAuditionRef.current.delete(midi);
    const noteName = midiNumberToNoteName(midi);
    if (entry?.target === 'keygroup') mpcAudio.releaseKeygroupNote(noteName, PIANO_ROLL_AUDITION_VOICE);
    else if (entry?.target === 'wam' && entry.instKey) mpcAudio.triggerWamInstrumentNoteOff(entry.instKey, midi, 0);
    else mpcAudio.releaseSynthNote(noteName, false, PIANO_ROLL_AUDITION_VOICE);
  }, []);

  const handleSendHarmonyToPianoRoll = useCallback(
    (
      events: (NoteEvent & { harmonyInstrument?: InstrumentId })[],
      label: string,
      instrument: InstrumentId
    ) => {
      const seq = sequencesRef.current[activeSeqIndexRef.current];
      if (!seq) return;
      const maxEventStep = events.reduce(
        (max, ev) => (Number.isFinite(ev.time) ? Math.max(max, Math.round(ev.time * 4)) : max),
        0
      );
      const neededBars: 2 | 4 | null =
        maxEventStep >= 32 && seq.stepsCount < 64
          ? 4
          : maxEventStep >= 16 && seq.stepsCount < 32
            ? 2
            : null;
      const targetSteps = neededBars ? neededBars * 16 : seq.stepsCount;
      const { notes, truncatedCount } = importHarmonyEventsToPianoRoll(events, targetSteps);
      if (notes.length === 0) {
        notify('Nothing to send: Harmony Lab has no notes for the Piano Roll.', 'info');
        return;
      }
      // Preserve per-note instrument overrides by matching (midi, rounded step) when supplied.
      const instByKey = new Map<string, InstrumentId>();
      for (const ev of events) {
        if (!ev.harmonyInstrument || !Number.isFinite(ev.midi) || !Number.isFinite(ev.time)) continue;
        const step = Math.max(0, Math.round(ev.time * 4));
        instByKey.set(`${ev.midi}:${step}`, ev.harmonyInstrument);
      }
      const taggedNotes = notes.map((note) => ({
        ...note,
        harmonyInstrument: instByKey.get(`${note.midi}:${note.step}`) ?? instrument,
      }));
      if (neededBars) {
        setSequences((prev) =>
          prev.map((s) => {
            if (s.id !== seq.id) return s;
            const resized = setSequenceBarLength(s, neededBars);
            return { ...resized, pianoRollNotes: taggedNotes };
          })
        );
      } else {
        setPianoRollNotes(seq.id, taggedNotes);
      }
      handleUpdatePianoRollTarget('synth');
      setSelectedPianoNoteIds(new Set());
      commitHistory();
      setActiveScreen('pianoroll');
      const expandMsg = neededBars ? ` (expanded to ${neededBars} bars)` : '';
      notify(
        `Sent ${label} to the Piano Roll of "${seq.name}" (${notes.length} notes)${expandMsg}.` +
          (truncatedCount > 0
            ? ` Warning: ${truncatedCount} notes past the end of the sequence were left out.`
            : ''),
        truncatedCount > 0 ? 'info' : 'success'
      );
    },
    [commitHistory, notify, setPianoRollNotes, handleUpdatePianoRollTarget]
  );

  // -------------------------
  // RELEASE 2 (PR 07–10): HARMONY SCENE BRIDGE, MULTITRACK TIMELINE, AUTOMATION & EXPORT
  // -------------------------
  const handleSendHarmonyToScene = useCallback(
    (request: SendHarmonyToSceneRequest) => {
      try {
        const res = applyHarmonySendToScene({
          request,
          sequences: sequencesRef.current,
          flowArrangement: flowArrangementRef.current,
        });
        sequencesRef.current = res.sequences;
        setSequences(res.sequences);
        flowArrangementRef.current = res.flowArrangement;
        setFlowArrangement(res.flowArrangement);
        const newIdx = res.sequences.findIndex((s) => s.id === res.sequenceId);
        if (newIdx >= 0) {
          activeSeqIndexRef.current = newIdx;
          setActiveSeqIndex(newIdx);
        }
        commitHistory();
        notify(res.summary, 'success');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Failed to send Harmony Lab parts to scene.', 'error');
      }
    },
    [commitHistory, notify]
  );

  const handleBuildTimelineFromPlan = useCallback(() => {
    const arr = flowArrangementRef.current;
    if (!arr || arr.nodes.length === 0) {
      notify('Load Night Line or create a Flow Plan first.', 'info');
      return;
    }
    const compiled = compileFlowPlan(arr, sequencesRef.current);
    if (!compiled.ok) {
      notify(`Flow Plan cannot expand: ${compiled.error}`, 'error');
      return;
    }
    const next = createTimelineFromSpans({
      name: `${projectNameRef.current || 'Arrangement'} (Plan)`,
      sourceType: 'plan',
      bpm: bpmRef.current,
      swing: swingRef.current,
      spans: compiled.spans,
      scenes: arr.scenes,
      sequences: sequencesRef.current,
    });
    timelineSessionRef.current = next;
    setTimelineSession(next);
    setTimelinePlayheadTick(0);
    commitHistory();
    notify(`Built multitrack timeline (${next.tracks.length} tracks · ${next.sectionMarkers.length} markers).`, 'success');
  }, [commitHistory, notify]);

  const handleBuildTimelineFromActiveTake = useCallback(() => {
    const active =
      takesRef.current.find((t) => t.id === selectedTakeId) ??
      takesRef.current[takesRef.current.length - 1] ??
      null;
    if (!active) {
      notify('Capture a Performance Take first.', 'info');
      return;
    }
    const next = createTimelineFromTake(
      active,
      flowArrangementRef.current,
      sequencesRef.current
    );
    timelineSessionRef.current = next;
    setTimelineSession(next);
    setTimelinePlayheadTick(0);
    commitHistory();
    notify(`Loaded take "${active.name}" into multitrack timeline.`, 'success');
  }, [commitHistory, notify, selectedTakeId]);

  const handleUpdateTimelineSession = useCallback(
    (next: TimelineSession) => {
      const prev = timelineSessionRef.current;
      timelineSessionRef.current = next;
      setTimelineSession(next);
      commitHistory();

      // Immediately propagate live track mix changes (volume/pan/mute/solo) to audio buses
      const mixMap = resolveEffectiveTrackMixMap(
        next,
        timelinePlayheadTickRef.current,
        automationLanesRef.current,
        automationModeRef.current !== 'off'
      );
      syncTrackMixToAudio(next, mixMap);

      // If clips, instruments, or loop settings changed while playing Timeline, immediately resync lookahead
      if (
        isPlayingRef.current &&
        playbackSourceRef.current === 'timeline' &&
        (!prev ||
          prev.clips !== next.clips ||
          prev.loopEnabled !== next.loopEnabled ||
          prev.loopStartTick !== next.loopStartTick ||
          prev.loopEndTick !== next.loopEndTick ||
          prev.tracks.some((t, i) => next.tracks[i]?.instrument !== t.instrument))
      ) {
        timelineResyncRef.current += 1;
      }
    },
    [commitHistory]
  );

  const handleUpdateTimelineTrack = useCallback(
    (trackId: string, patchTrack: Partial<TimelineTrack>) => {
      const current = timelineSessionRef.current;
      if (!current) return;
      const track = current.tracks.find((t) => t.id === trackId);
      const next = updateTimelineTrack(current, trackId, patchTrack);
      timelineSessionRef.current = next;
      setTimelineSession(next);
      commitHistory(`mixer-track-${trackId}`, 600);

      const mixMap = resolveEffectiveTrackMixMap(
        next,
        timelinePlayheadTickRef.current,
        automationLanesRef.current,
        automationModeRef.current !== 'off'
      );
      syncTrackMixToAudio(next, mixMap);

      if (patchTrack.monitor !== undefined && isAudioRecordingRef.current && audioRecordingTrackIdRef.current === trackId) {
        mpcAudio.setTimelineAudioMonitor(Boolean(patchTrack.monitor));
      }

      if (
        patchTrack.instrument !== undefined &&
        isPlayingRef.current &&
        playbackSourceRef.current === 'timeline'
      ) {
        timelineResyncRef.current += 1;
      }

      if (automationModeRef.current === 'touch' && track) {
        const tick = timelinePlayheadTickRef.current;
        let lanes = automationLanesRef.current;
        if (typeof patchTrack.gain === 'number') {
          lanes = recordAutomationPoint(lanes, {
            target: `track:${trackId}:gain`,
            label: `${track.name} Gain`,
            tick,
            value: patchTrack.gain,
            min: 0,
            max: 1.4,
          });
        }
        if (typeof patchTrack.pan === 'number') {
          lanes = recordAutomationPoint(lanes, {
            target: `track:${trackId}:pan`,
            label: `${track.name} Pan`,
            tick,
            value: patchTrack.pan,
            min: -1,
            max: 1,
          });
        }
        if (typeof patchTrack.reverbSend === 'number') {
          lanes = recordAutomationPoint(lanes, {
            target: `track:${trackId}:reverbSend`,
            label: `${track.name} Reverb`,
            tick,
            value: patchTrack.reverbSend,
            min: 0,
            max: 1,
          });
        }
        if (typeof patchTrack.delaySend === 'number') {
          lanes = recordAutomationPoint(lanes, {
            target: `track:${trackId}:delaySend`,
            label: `${track.name} Delay`,
            tick,
            value: patchTrack.delaySend,
            min: 0,
            max: 1,
          });
        }
        if (typeof patchTrack.muted === 'boolean') {
          lanes = recordAutomationPoint(lanes, {
            target: `track:${trackId}:mute`,
            label: `${track.name} Mute`,
            tick,
            value: patchTrack.muted ? 1 : 0,
            kind: 'step',
            min: 0,
            max: 1,
          });
        }
        automationLanesRef.current = lanes;
        setAutomationLanes(lanes);
      }
    },
    [commitHistory]
  );

  const handleClearAutomationLane = useCallback(
    (target: string) => {
      const next = clearAutomationLane(automationLanesRef.current, target);
      automationLanesRef.current = next;
      setAutomationLanes(next);
      commitHistory();
    },
    [commitHistory]
  );

  // ── PR #12 (Release 3): Audio Tracks, Mic Input, Latency Calibration, Punch-In & Comping ──
  const [audioDevices, setAudioDevices] = useState<AudioInputDeviceOption[]>([]);
  const [audioPermission, setAudioPermission] = useState<AudioPermissionState>('prompt');
  const [audioPermissionNotice, setAudioPermissionNotice] = useState<string | null>(null);
  const [isAudioRecording, setIsAudioRecording] = useState<boolean>(false);
  const [audioRecordingTrackId, setAudioRecordingTrackId] = useState<string | null>(null);
  const [audioInputLevel, setAudioInputLevel] = useState<number>(0);

  // Machine-local multichannel output settings (not part of the project file).
  const [audioOutputMode, setAudioOutputMode] = useState<AudioOutputMode>(readStoredAudioOutputMode);
  const [audioOutputDeviceId, setAudioOutputDeviceId] = useState<string>(readStoredAudioOutputDeviceId);
  const [audioOutputDevices, setAudioOutputDevices] = useState<{ deviceId: string; label: string }[]>([]);
  const [maxOutputChannels, setMaxOutputChannels] = useState<number>(() => mpcAudio.getMaxOutputChannels());
  const [outputStatusMessage, setOutputStatusMessage] = useState<string | null>(null);
  // Last device the engine actually switched to ('' = system default), and a requested-but-not-yet-applied id.
  const appliedOutputDeviceRef = useRef<string>('');
  const pendingOutputDeviceIdRef = useRef<string | null>(audioOutputDeviceId !== '' ? audioOutputDeviceId : null);

  const refreshAudioOutputs = useCallback(async () => {
    const devices = await mpcAudio.enumerateAudioOutputs();
    setAudioOutputDevices(devices);
    setMaxOutputChannels(mpcAudio.getMaxOutputChannels());
  }, []);

  // Persist the device id only after the engine confirms the switch (ok === true).
  const applyAudioOutputDevice = useCallback(async (deviceId: string) => {
    const result = await mpcAudio.setOutputDevice(deviceId);
    setMaxOutputChannels(result.maxChannels);
    if (result.ok) {
      appliedOutputDeviceRef.current = deviceId;
      if (pendingOutputDeviceIdRef.current === deviceId) pendingOutputDeviceIdRef.current = null;
      try {
        window.localStorage.setItem(AUDIO_OUTPUT_DEVICE_STORAGE_KEY, deviceId);
      } catch (_) {
        // storage unavailable: setting stays session-only
      }
      setOutputStatusMessage(null);
    } else if (!result.reason?.startsWith('superseded')) {
      // Real failure: show the device that is actually in use again and drop the stale request.
      if (pendingOutputDeviceIdRef.current === deviceId) pendingOutputDeviceIdRef.current = null;
      setAudioOutputDeviceId(appliedOutputDeviceRef.current);
      setOutputStatusMessage(result.reason ?? 'Could not switch output device.');
    }
  }, []);

  const handleAudioOutputDeviceChange = useCallback(
    (deviceId: string) => {
      setAudioOutputDeviceId(deviceId);
      pendingOutputDeviceIdRef.current = deviceId;
      // Without a running AudioContext there is nothing to switch yet: the effect below retries once running.
      if (audioState === 'running') void applyAudioOutputDevice(deviceId);
    },
    [applyAudioOutputDevice, audioState]
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(AUDIO_OUTPUT_MODE_STORAGE_KEY, audioOutputMode);
    } catch (_) {
      // storage unavailable: setting stays session-only
    }
    mpcAudio.setAudioOutputMode(audioOutputMode);
    setMaxOutputChannels(mpcAudio.getMaxOutputChannels());
  }, [audioOutputMode, audioState]);

  // Apply the remembered / requested output device as soon as the AudioContext is running.
  useEffect(() => {
    if (audioState !== 'running') return;
    const pending = pendingOutputDeviceIdRef.current;
    if (pending === null || pending === appliedOutputDeviceRef.current) {
      pendingOutputDeviceIdRef.current = null;
      return;
    }
    void applyAudioOutputDevice(pending);
  }, [audioState, applyAudioOutputDevice]);

  useEffect(() => {
    if (activeScreen === 'mixer') void refreshAudioOutputs();
  }, [activeScreen, refreshAudioOutputs]);

  // Drop channel strips for removed tracks (delete / project load / new project) and re-apply routes.
  const timelineTracksForRouting = timelineSession?.tracks;
  useEffect(() => {
    mpcAudio.cleanupRemovedTimelineTrackBuses(new Set((timelineTracksForRouting ?? []).map((t) => t.id)));
    const session = timelineSessionRef.current;
    if (session && session.tracks.length > 0) {
      syncTrackMixToAudio(
        session,
        resolveEffectiveTrackMixMap(
          session,
          timelinePlayheadTickRef.current,
          automationLanesRef.current,
          automationModeRef.current !== 'off'
        )
      );
    }
  }, [timelineTracksForRouting]);

  const isAudioRecordingRef = useRef<boolean>(false);
  const audioRecordingTrackIdRef = useRef<string | null>(null);
  const audioRecordStartTickRef = useRef<number>(0);

  useEffect(() => {
    let active = true;
    const refreshDevices = async () => {
      const info = await mpcAudio.enumerateAudioInputs();
      if (!active) return;
      setAudioDevices(info.devices);
      setAudioPermission((prev) => (prev === 'denied' ? 'denied' : info.permission));
    };
    void refreshDevices();
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    const onChange = () => void refreshDevices();
    md?.addEventListener?.('devicechange', onChange);
    return () => {
      active = false;
      md?.removeEventListener?.('devicechange', onChange);
    };
  }, []);

  useEffect(() => {
    if (!isAudioRecording) {
      setAudioInputLevel(0);
      return;
    }
    const id = window.setInterval(() => {
      setAudioInputLevel(mpcAudio.getAudioInputMeterLevel());
    }, 60);
    return () => window.clearInterval(id);
  }, [isAudioRecording]);

  const handleRequestMicPermission = useCallback(
    async (deviceId?: string) => {
      const res = await mpcAudio.requestMicrophoneAccess(deviceId);
      if (res.ok) {
        setAudioDevices(res.devices);
        setAudioPermission('granted');
        setAudioPermissionNotice(null);
        notify('Microphone access granted — input monitoring stays OFF by default to prevent feedback.', 'success');
      } else {
        setAudioPermission(res.permission);
        setAudioPermissionNotice(res.reason);
        notify(res.reason, 'info');
      }
    },
    [notify]
  );

  const commitRecordedAudioBufferToTrack = useCallback(
    (
      trackId: string,
      rawChannels: Float32Array[],
      sampleRate: number,
      startTick: number,
      labelOverride?: string
    ) => {
      const session = timelineSessionRef.current;
      if (!session) return;
      const track = session.tracks.find((t) => t.id === trackId);
      if (!track) return;

      const latencyMs = track.latencyOffsetMs ?? DEFAULT_RECORDING_LATENCY_MS;
      const compensated = compensateRecordingLatency(rawChannels, sampleRate, latencyMs);
      const frames = compensated[0]?.length ?? 0;
      if (frames <= 0) return;

      const durationSec = frames / sampleRate;
      const audioAssetId = createUniqueId('aud-tl');
      mpcAudio.setTimelineAudioFromPcm(audioAssetId, { sampleRate, channels: compensated });

      const activeBpm = Math.max(40, Math.min(240, bpmRef.current || session.bpm));
      const punch = resolvePunchWindow(session);
      const rawLengthTicks = Math.max(TICKS_PER_QUARTER, secondsToTicks(durationSec, activeBpm));
      const lengthTicks = punch.enabled
        ? Math.min(rawLengthTicks, Math.max(TICKS_PER_QUARTER, punch.endTick - startTick))
        : rawLengthTicks;

      const peaks = computeWaveformPeaks(compensated, 64);
      const res = appendAudioTakeToTrack(session, trackId, {
        name: labelOverride,
        audioAssetId,
        startTick,
        lengthTicks,
        durationSec,
        sampleRate,
        channels: compensated.length,
        latencyCompMs: latencyMs,
        waveformPeaks: peaks,
      });
      timelineSessionRef.current = res.session;
      setTimelineSession(res.session);
      commitHistory();
      if (isPlayingRef.current && playbackSourceRef.current === 'timeline') {
        timelineResyncRef.current += 1;
      }
      notify(
        `Captured ${res.take.name} on "${track.name}" (${durationSec.toFixed(1)}s, -${latencyMs}ms latency comp).`,
        'success'
      );
    },
    [commitHistory, notify]
  );

  const finalizeLiveAudioRecordingRef = useRef<() => Promise<void>>(async () => {});
  finalizeLiveAudioRecordingRef.current = async () => {
    const trackId = audioRecordingTrackIdRef.current;
    isAudioRecordingRef.current = false;
    audioRecordingTrackIdRef.current = null;
    setIsAudioRecording(false);
    setAudioRecordingTrackId(null);

    if (!trackId) {
      mpcAudio.cancelTimelineAudioRecording();
      return;
    }
    try {
      const captured = await mpcAudio.stopTimelineAudioRecording();
      if (!captured) return;
      const channels: Float32Array[] = [];
      for (let ch = 0; ch < captured.audioBuffer.numberOfChannels; ch++) {
        channels.push(captured.audioBuffer.getChannelData(ch).slice());
      }
      commitRecordedAudioBufferToTrack(
        trackId,
        channels,
        captured.audioBuffer.sampleRate,
        audioRecordStartTickRef.current
      );
    } catch (err) {
      notify(
        `Audio recording stop failed: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
    }
  };

  const handleToggleAudioRecord = useCallback(
    async (trackId: string) => {
      if (isAudioRecordingRef.current) {
        await finalizeLiveAudioRecordingRef.current();
        return;
      }
      const session = timelineSessionRef.current;
      if (!session) return;
      const track = session.tracks.find((t) => t.id === trackId);
      if (!track) return;

      ensureAudioReady();
      const punch = resolvePunchWindow(session);
      const startTick = punch.enabled
        ? punch.startTick
        : Math.max(0, Math.round(timelinePlayheadTickRef.current));

      const started = await mpcAudio.startTimelineAudioRecording({
        deviceId: track.audioInputDeviceId || undefined,
        monitor: Boolean(track.monitor),
      });
      if (!started.ok) {
        setAudioPermission(started.permission);
        setAudioPermissionNotice(started.reason);
        notify(started.reason, 'info');
        return;
      }

      setAudioPermission('granted');
      setAudioPermissionNotice(null);
      audioRecordStartTickRef.current = startTick;
      audioRecordingTrackIdRef.current = trackId;
      isAudioRecordingRef.current = true;
      setAudioRecordingTrackId(trackId);
      setIsAudioRecording(true);

      // Start timeline playback if not already running so the musician records in sync with the arrangement
      if (!isPlayingRef.current || playbackSourceRef.current !== 'timeline') {
        timelinePlayheadTickRef.current = startTick;
        setTimelinePlayheadTick(startTick);
        playbackSourceRef.current = 'timeline';
        setPlaybackSource('timeline');
        isTimelinePausedRef.current = false;
        setIsTimelinePaused(false);
        setIsPlaying(true);
        setTransportRun((n) => n + 1);
      }
      notify(
        `Recording audio on "${track.name}" (Monitor ${track.monitor ? 'ON' : 'OFF'}${punch.enabled ? `, Punch Bar ${Math.floor(punch.startTick / TICKS_PER_BAR) + 1}→${Math.ceil(punch.endTick / TICKS_PER_BAR) + 1}` : ''}).`,
        'info'
      );
    },
    [ensureAudioReady, notify]
  );

  const handleRecordTestTake = useCallback(
    (trackId: string) => {
      const session = timelineSessionRef.current;
      if (!session) return;
      const track = session.tracks.find((t) => t.id === trackId);
      if (!track) return;

      ensureAudioReady();
      const activeBpm = Math.max(40, Math.min(240, bpmRef.current || session.bpm));
      const punch = resolvePunchWindow(session);
      const startTick = punch.enabled
        ? punch.startTick
        : Math.floor(Math.max(0, timelinePlayheadTickRef.current) / TICKS_PER_BAR) * TICKS_PER_BAR;
      const targetTicks = punch.enabled
        ? Math.max(TICKS_PER_BAR, punch.endTick - punch.startTick)
        : Math.min(TICKS_PER_BAR * 4, Math.max(TICKS_PER_BAR, session.totalTicks - startTick));

      const latencyMs = track.latencyOffsetMs ?? DEFAULT_RECORDING_LATENCY_MS;
      const targetSec = ticksToSeconds(targetTicks, activeBpm);
      const variant = (track.takeLanes?.length ?? 0) + 1;
      const sampleRate = mpcAudio.ctx?.sampleRate ?? 44100;
      // Add leading latency lead-in so latency compensation trims it accurately back to exact phrase length
      const synth = synthesizeVocalTestPhrase(sampleRate, targetSec + latencyMs / 1000, variant);
      commitRecordedAudioBufferToTrack(trackId, synth.channels, synth.sampleRate, startTick);
    },
    [commitRecordedAudioBufferToTrack, ensureAudioReady]
  );

  const handleImportAudioFile = useCallback(
    async (trackId: string, file: File) => {
      const session = timelineSessionRef.current;
      if (!session) return;
      ensureAudioReady();
      if (!mpcAudio.ctx) {
        notify('Audio engine not ready yet — click Enable Audio first.', 'info');
        return;
      }
      try {
        const arr = await file.arrayBuffer();
        const decoded = await mpcAudio.ctx.decodeAudioData(arr);
        const channels: Float32Array[] = [];
        for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
          channels.push(decoded.getChannelData(ch).slice());
        }
        const punch = resolvePunchWindow(session);
        const startTick = punch.enabled
          ? punch.startTick
          : Math.floor(Math.max(0, timelinePlayheadTickRef.current) / TICKS_PER_BAR) * TICKS_PER_BAR;
        const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 32) || undefined;
        commitRecordedAudioBufferToTrack(trackId, channels, decoded.sampleRate, startTick, cleanName);
      } catch (err) {
        notify(
          `Could not decode audio file "${file.name}": ${err instanceof Error ? err.message : String(err)}`,
          'error'
        );
      }
    },
    [commitRecordedAudioBufferToTrack, ensureAudioReady, notify]
  );

  const handleAutoCalibrateLatency = useCallback(
    (trackId: string) => {
      const measuredMs = mpcAudio.measureAudioLatencyHintMs();
      handleUpdateTimelineTrack(trackId, { latencyOffsetMs: measuredMs });
      notify(`Calibrated audio input latency compensation to ${measuredMs} ms.`, 'success');
    },
    [handleUpdateTimelineTrack, notify]
  );

  const handleLoadDemoLoop = useCallback(
    (trackId: string) => {
      const session = timelineSessionRef.current;
      if (!session) return;
      const track = session.tracks.find((t) => t.id === trackId);
      if (!track) return;

      ensureAudioReady();
      const activeBpm = Math.max(40, Math.min(240, bpmRef.current || session.bpm));
      const sampleRate = mpcAudio.ctx?.sampleRate ?? 44100;
      const synth = synthesizeFourBarDrumLoop(100, sampleRate);
      const assetId = createUniqueId('tl-loop');
      mpcAudio.setTimelineAudioFromPcm(assetId, {
        sampleRate: synth.sampleRate,
        channels: synth.channels,
      });

      const peaks = computeWaveformPeaks(synth.channels, 64);
      const transients = detectTransients(synth.channels, synth.sampleRate, 0.55);
      const startTick =
        Math.floor(Math.max(0, timelinePlayheadTickRef.current) / TICKS_PER_BAR) * TICKS_PER_BAR;

      const { session: withTake, take } = appendAudioTakeToTrack(session, trackId, {
        name: '4-Bar Break (100 BPM)',
        audioAssetId: assetId,
        startTick,
        lengthTicks: TICKS_PER_BAR * 4,
        durationSec: synth.durationSec,
        sampleRate: synth.sampleRate,
        channels: synth.channels.length,
        latencyCompMs: 0,
        waveformPeaks: peaks,
      });

      const loopCfg = createDefaultLoopEditConfig(synth.durationSec, activeBpm, transients, 4);
      const finalSession = updateTakeLoopEdit(withTake, trackId, take.id, {
        ...loopCfg,
        sourceBpm: 100,
        barsCount: 4,
        followProjectTempo: true,
        stretchMode: 'granular',
      });

      timelineSessionRef.current = finalSession;
      setTimelineSession(finalSession);
      setProjectAudioRev((v) => v + 1);
      notify(
        `Loaded 4-bar 100 BPM loop (${transients.length} transients detected) synced to ${Math.round(activeBpm)} BPM.`,
        'success'
      );
    },
    [ensureAudioReady, notify]
  );

  const handleFreezeTakeLoop = useCallback(
    (trackId: string, takeId: string) => {
      const session = timelineSessionRef.current;
      if (!session) return;
      const track = session.tracks.find((t) => t.id === trackId);
      const take = track?.takeLanes?.find((tk) => tk.id === takeId);
      if (!track || !take) return;

      const sourcePcm = mpcAudio.getTimelineAudioPcm(take.audioAssetId);
      if (!sourcePcm) {
        notify('Source audio buffer is still loading — try again in a moment.', 'info');
        return;
      }

      const activeBpm = Math.max(40, Math.min(240, bpmRef.current || session.bpm));
      const cfg = take.loopEdit ?? createDefaultLoopEditConfig(take.durationSec, activeBpm);
      const rendered = renderLoopEditPcm(sourcePcm, { ...cfg, enabled: true, bypass: false }, activeBpm);

      const frozenAssetId = createUniqueId('tl-frz');
      mpcAudio.setTimelineAudioFromPcm(frozenAssetId, {
        sampleRate: rendered.sampleRate,
        channels: rendered.channels,
      });

      const nextSession = freezeTakeLoopAudio(session, trackId, takeId, {
        frozenAudioAssetId: frozenAssetId,
        frozenWaveformPeaks: rendered.peaks,
        frozenAtBpm: activeBpm,
        frozenDurationSec: rendered.durationSec,
        lastRenderCpuMs: rendered.renderMs,
        lastRenderRealtimePercent: rendered.realtimeCpuPercent,
      });

      timelineSessionRef.current = nextSession;
      setTimelineSession(nextSession);
      setProjectAudioRev((v) => v + 1);
      notify(
        `Rendered & froze "${take.name}" @ ${Math.round(activeBpm)} BPM in ${rendered.renderMs.toFixed(1)} ms (${rendered.realtimeCpuPercent.toFixed(2)}% RT CPU).`,
        'success'
      );
    },
    [notify]
  );

  const handleRedetectTakeTransients = useCallback(
    (trackId: string, takeId: string, sensitivity: number) => {
      const session = timelineSessionRef.current;
      if (!session) return;
      const track = session.tracks.find((t) => t.id === trackId);
      const take = track?.takeLanes?.find((tk) => tk.id === takeId);
      if (!track || !take) return;

      const sourcePcm = mpcAudio.getTimelineAudioPcm(take.audioAssetId);
      if (!sourcePcm) return;

      const markers = detectTransients(sourcePcm.channels, sourcePcm.sampleRate, sensitivity);
      const nextSession = updateTakeLoopEdit(session, trackId, takeId, {
        transientSensitivity: sensitivity,
        transientMarkersSec: markers,
      });
      timelineSessionRef.current = nextSession;
      setTimelineSession(nextSession);
      notify(`Detected ${markers.length} transient markers on "${take.name}".`, 'info');
    },
    [notify]
  );

  const handleSeekTimelineTick = useCallback((tick: number) => {
    const maxTick = timelineSessionRef.current?.totalTicks;
    const clamped =
      typeof maxTick === 'number' && maxTick > 0
        ? Math.min(maxTick, Math.max(0, Math.round(tick)))
        : Math.max(0, Math.round(tick));
    timelinePlayheadTickRef.current = clamped;
    setTimelinePlayheadTick(clamped);
    setCurrentStep(Math.floor(clamped / TICKS_PER_SIXTEENTH));

    if (automationModeRef.current !== 'off' && automationLanesRef.current.length > 0) {
      const evaluated = evaluateAllAutomationAtTick(automationLanesRef.current, clamped);
      let nextSession = timelineSessionRef.current;
      let sessionChanged = false;
      for (const [target, val] of Object.entries(evaluated)) {
        if (target.startsWith('fx:')) {
          const fxId = target.slice(3) as PerformFxId;
          mpcAudio.setPerformFx(fxId, val);
          setPerformFx((prev) => ({ ...prev, [fxId]: val }));
        } else if (target.startsWith('track:') && nextSession) {
          const [, trackId, field] = target.split(':');
          if (trackId && field) {
            if (field === 'gain') {
              nextSession = updateTimelineTrack(nextSession, trackId, { gain: val });
              sessionChanged = true;
            } else if (field === 'pan') {
              nextSession = updateTimelineTrack(nextSession, trackId, { pan: val });
              sessionChanged = true;
            } else if (field === 'reverbSend') {
              nextSession = updateTimelineTrack(nextSession, trackId, { reverbSend: val });
              sessionChanged = true;
            } else if (field === 'delaySend') {
              nextSession = updateTimelineTrack(nextSession, trackId, { delaySend: val });
              sessionChanged = true;
            } else if (field === 'mute') {
              nextSession = updateTimelineTrack(nextSession, trackId, { muted: val >= 0.5 });
              sessionChanged = true;
            }
          }
        }
      }
      if (sessionChanged && nextSession) {
        timelineSessionRef.current = nextSession;
        setTimelineSession(nextSession);
      }
    }

    // If actively playing the multitrack timeline, immediately jump the live audio scheduler to the new seek tick
    if (isPlayingRef.current && playbackSourceRef.current === 'timeline') {
      mpcAudio.cancelScheduledNotes();
      setTransportRun((n) => n + 1);
    }
  }, []);

  const getCurrentOverdubTick = useCallback((): number => {
    // When recording MIDI overdub while playing the multitrack timeline, lock directly to the live playhead clock
    if (isPlayingRef.current && playbackSourceRef.current === 'timeline') {
      return Math.max(0, Math.round(timelinePlayheadTickRef.current));
    }
    const elapsedSec = Math.max(0, (performance.now() - overdubStartWallMsRef.current) / 1000);
    const ticksPerSec = (bpmRef.current / 60) * 480;
    return Math.round((overdubBufferRef.current?.startTick ?? timelinePlayheadTickRef.current) + elapsedSec * ticksPerSec);
  }, []);

  const handleToggleOverdubRecord = useCallback(() => {
    if (!isOverdubRecordingRef.current) {
      let current = timelineSessionRef.current;
      if (!current && flowArrangementRef.current) {
        const compiled = compileFlowPlan(flowArrangementRef.current, sequencesRef.current);
        if (compiled.ok) {
          current = createTimelineFromSpans({
            name: `${projectNameRef.current || 'Arrangement'} (Plan)`,
            sourceType: 'plan',
            bpm: bpmRef.current,
            swing: swingRef.current,
            spans: compiled.spans,
            scenes: flowArrangementRef.current.scenes,
            sequences: sequencesRef.current,
          });
          timelineSessionRef.current = current;
          setTimelineSession(current);
        }
      }
      if (!current) {
        notify('Build or load an arrangement timeline before recording MIDI overdubs.', 'info');
        return;
      }
      // Ensure at least one track is armed so immediate keyboard/pad play records right away
      if (!current.tracks.some((t) => t.armed)) {
        const firstTrack = current.tracks[0];
        if (firstTrack) {
          current = updateTimelineTrack(current, firstTrack.id, { armed: true });
          timelineSessionRef.current = current;
          setTimelineSession(current);
        }
      }
      overdubBufferRef.current = createMidiOverdubBuffer(timelinePlayheadTickRef.current, 0);
      overdubStartWallMsRef.current = performance.now();
      isOverdubRecordingRef.current = true;
      setIsOverdubRecording(true);
      notify('MIDI Overdub recording armed tracks — play keys or pads, then click Stop Overdub.', 'info');
    } else {
      isOverdubRecordingRef.current = false;
      setIsOverdubRecording(false);
      const buf = overdubBufferRef.current;
      const current = timelineSessionRef.current;
      const stopTick = getCurrentOverdubTick();
      overdubBufferRef.current = null;
      if (buf && current) {
        const { session: committed, createdClipIds } = commitMidiOverdubToSession(current, buf, stopTick);
        if (createdClipIds.length > 0) {
          timelineSessionRef.current = committed;
          setTimelineSession(committed);
          commitHistory();
          notify(`Committed ${createdClipIds.length} recorded MIDI overdub clip(s).`, 'success');
        } else {
          notify('Overdub stopped (no armed track input received).', 'info');
        }
      }
    }
  }, [commitHistory, getCurrentOverdubTick, notify]);

  const handleQLinkBankChange = useCallback((nextBank: QLinkBank) => {
    knobPickupRef.current = switchKnobPage(knobPickupRef.current, nextBank, {});
    setQLinkBank(nextBank);
    setKnobPickupVersion((v) => v + 1);
  }, []);

  const handleDuplicateSongBlock = useCallback(
    (blockId: string) => {
      setSongBlocks((prev) => duplicateBlockClip(prev, blockId));
      commitHistory();
    },
    [commitHistory]
  );

  /**
   * Hold-to-Erase: clears one pad's hit at `step` (one undo step per hold). `seqId` pins the
   * target sequence chosen when the erase was scheduled; it defaults to the active sequence.
   */
  const eraseStepForPad = useCallback(
    (padId: string, step: number, seqId?: string) => {
      const seqs = sequencesRef.current;
      const seqIdx = seqId !== undefined ? seqs.findIndex((s) => s.id === seqId) : activeSeqIndexRef.current;
      const seq = seqIdx >= 0 ? seqs[seqIdx] : undefined;
      if (!seq) return;
      const nextSeq = erasePadStepInSequence(seq, padId, step);
      if (nextSeq === seq) return;
      const nextSeqs = seqs.map((s, i) => (i === seqIdx ? nextSeq : s));
      sequencesRef.current = nextSeqs;
      setSequences(nextSeqs);
      commitHistory(`erase:${eraseHoldIdRef.current}`, Number.POSITIVE_INFINITY);
    },
    [commitHistory]
  );
  const eraseStepForPadRef = useRef(eraseStepForPad);
  eraseStepForPadRef.current = eraseStepForPad;

  const handleErasePadTrack = useCallback(
    (padId: string) => {
      const seq = sequencesRef.current[activeSeqIndexRef.current];
      if (!seq) return;
      const nextSeq = erasePadTrackInSequence(seq, padId);
      if (nextSeq === seq) {
        notify(`Pad ${padId} has no track in "${seq.name}".`, 'info');
        return;
      }
      mpcAudio.stopPadVoices(padId);
      replaceActiveSequence(nextSeq);
      commitHistory();
      notify(`Erased every hit of pad ${padId} in "${seq.name}".`, 'success');
    },
    [commitHistory, notify, replaceActiveSequence]
  );

  // Each ERASE activation (button or held Backspace) groups its erasures into one undo step
  useEffect(() => {
    if (eraseActive) eraseHoldIdRef.current += 1;
    else erasingPadsRef.current.clear();
  }, [eraseActive]);

  const handlePerformFx = useCallback(
    (id: PerformFxId, value: number) => {
      ensureAudioReady();
      mpcAudio.setPerformFx(id, value);
      setPerformFx((prev) => ({ ...prev, [id]: value }));
      if (automationModeRef.current === 'touch') {
        const fxMeta = PERFORM_FX.find((f) => f.id === id);
        const nextLanes = recordAutomationPoint(automationLanesRef.current, {
          target: `fx:${id}`,
          label: fxMeta ? `FX: ${fxMeta.name}` : `FX: ${id}`,
          tick: timelinePlayheadTickRef.current,
          value,
          min: 0,
          max: 1,
        });
        automationLanesRef.current = nextLanes;
        setAutomationLanes(nextLanes);
      }
    },
    [ensureAudioReady]
  );
  const handlePerformFxRef = useRef(handlePerformFx);
  handlePerformFxRef.current = handlePerformFx;

  const handlePerformReset = useCallback(() => {
    mpcAudio.resetPerformFx();
    setPerformFx({ ...EMPTY_PERFORM_FX });
  }, []);

  // Subscribe to real AudioContext state and unlock audio on the first trusted browser gesture
  useEffect(() => {
    const unsub = mpcAudio.onStateChange((st) => {
      setAudioState(st);
    });

    const handleGlobalUnlock = () => {
      if (mpcAudio.getState() !== 'running') {
        mpcAudio.unlockFromGesture();
      } else {
        mpcAudio.unlockMobileAudioSession();
      }
    };

    window.addEventListener('touchstart', handleGlobalUnlock, { passive: true, capture: true });
    window.addEventListener('touchend', handleGlobalUnlock, { passive: true, capture: true });
    window.addEventListener('mousedown', handleGlobalUnlock, { passive: true, capture: true });
    window.addEventListener('click', handleGlobalUnlock, { passive: true, capture: true });
    window.addEventListener('keydown', handleGlobalUnlock, { passive: true, capture: true });

    return () => {
      unsub();
      window.removeEventListener('touchstart', handleGlobalUnlock, { capture: true });
      window.removeEventListener('touchend', handleGlobalUnlock, { capture: true });
      window.removeEventListener('mousedown', handleGlobalUnlock, { capture: true });
      window.removeEventListener('click', handleGlobalUnlock, { capture: true });
      window.removeEventListener('keydown', handleGlobalUnlock, { capture: true });
    };
  }, []);

  // Pre-synthesize selected pad buffer as soon as Web Audio is available or pad changes
  useEffect(() => {
    if (audioReady) {
      const pad = findPadById(selectedPadId);
      if (!mpcAudio.getPadBuffer(pad.id) && pad.recipeId !== 'empty') {
        mpcAudio.ensurePadBuffer(pad);
        setBufferRevision((r) => r + 1);
      }
    }
  }, [audioReady, selectedPadId, findPadById]);

  // Output level meter animation
  useEffect(() => {
    let rafId = 0;
    let lastUpdate = 0;
    const tick = (now: number) => {
      if (now - lastUpdate > 65) {
        setMeterLevel(mpcAudio.getMeterLevel());
        lastUpdate = now;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const flashPadVisual = useCallback((flashKey: string) => {
    setFlashingPads((prev) => {
      const next = new Set(prev);
      next.add(flashKey);
      return next;
    });
    window.setTimeout(() => {
      setFlashingPads((prev) => {
        const next = new Set(prev);
        next.delete(flashKey);
        return next;
      });
    }, 130);
  }, []);

  // -------------------------
  // SYNTH & KEYGROUP NOTE ROUTING
  // -------------------------
  const triggerNoteOn = useCallback(
    (noteName: string, velocity = 0.84, bypassMirror = false, source = 'key') => {
      const inputId = source + ':' + noteName;
      ensureAudioReady();
      if (keybedTargetRef.current === 'keygroup' && !bypassMirror) {
        const pad = findPadById(selectedPadIdRef.current);
        mpcAudio.triggerKeygroupNote(pad, noteName, velocity, undefined, lookupPadById);
        sourceNoteMapRef.current.set(inputId, [noteName]);
        setActiveNotes((prev) => {
          const next = new Set(prev);
          next.add(noteName);
          return next;
        });
        return;
      }

      const targets = bypassMirror ? [noteName] : resolveMirroredNotes(noteName, mirrorModeRef.current);
      sourceNoteMapRef.current.set(inputId, targets);
      const gainScale = targets.length > 1 ? 0.78 : 1.0;

      const activeSeq = sequencesRef.current[activeSeqIndexRef.current];
      const liveWamTarget =
        activeSeq?.pianoRollTarget === 'wam' && activeSeq.pianoRollInstrumentId
          ? { key: `pianoroll:${activeSeq.id}`, pluginId: activeSeq.pianoRollInstrumentId }
          : (() => {
              const melodic = activeSeq?.tracks.find(
                (t) => (t.type === 'synth' || t.type === 'chordProg') && t.instrumentPluginId
              );
              return melodic && melodic.instrumentPluginId && activeSeq
                ? { key: `seq:${activeSeq.id}:${melodic.id}`, pluginId: melodic.instrumentPluginId }
                : null;
            })();
      if (liveWamTarget) {
        targets.forEach((n) =>
          mpcAudio.triggerWamInstrumentNoteOn(
            liveWamTarget.key,
            liveWamTarget.pluginId,
            noteNameToMidi(n),
            velocity * gainScale,
            'synth',
            0
          )
        );
      } else {
        targets.forEach((n) => mpcAudio.triggerSynthNoteOn(n, velocity * gainScale));
      }
      if (isOverdubRecordingRef.current && overdubBufferRef.current && timelineSessionRef.current) {
        const tick = getCurrentOverdubTick();
        targets.forEach((n) => {
          recordMidiOverdubEvent(overdubBufferRef.current!, timelineSessionRef.current!.tracks, {
            source: 'live',
            inputKind: 'keys',
            type: 'noteOn',
            tick,
            channel: 0,
            midi: noteNameToMidi(n),
            velocity: velocity * gainScale,
          });
        });
      }
      setActiveNotes((prev) => {
        const next = new Set(prev);
        targets.forEach((n) => next.add(n));
        return next;
      });
    },
    [ensureAudioReady, findPadById, getCurrentOverdubTick]
  );

  const triggerNoteOff = useCallback((noteName: string, source = 'key') => {
    const inputId = source + ':' + noteName;
    const targets = sourceNoteMapRef.current.get(inputId);
    if (!targets) return;
    sourceNoteMapRef.current.delete(inputId);

    if (isOverdubRecordingRef.current && overdubBufferRef.current && timelineSessionRef.current) {
      const tick = getCurrentOverdubTick();
      targets.forEach((n) => {
        recordMidiOverdubEvent(overdubBufferRef.current!, timelineSessionRef.current!.tracks, {
          source: 'live',
          inputKind: 'keys',
          type: 'noteOff',
          tick,
          channel: 0,
          midi: noteNameToMidi(n),
        });
      });
    }

    const stillHeld = new Set<string>();
    for (const list of sourceNoteMapRef.current.values()) {
      list.forEach((n) => stillHeld.add(n));
    }

    targets.forEach((n) => {
      if (!stillHeld.has(n)) {
        mpcAudio.releaseSynthNote(n);
        mpcAudio.releaseKeygroupNote(n);
        const midi = noteNameToMidi(n);
        for (const k of mpcAudio.getWamInstrumentKeys()) {
          mpcAudio.triggerWamInstrumentNoteOff(k, midi, 0);
        }
      }
    });

    setActiveNotes((prev) => {
      const next = new Set(prev);
      targets.forEach((n) => {
        if (!stillHeld.has(n)) next.delete(n);
      });
      return next;
    });
  }, [getCurrentOverdubTick]);

  // -------------------------
  // MPC PAD TRIGGERING & LIVE RECORDING
  // -------------------------
  const recordPadHitToSequence = useCallback(
    (
      pad: PadConfig,
      velocity: number,
      override?: { tuneSemitones?: number; filterCutoff?: number }
    ) => {
      if (!isPlayingRef.current || (!isRecordingRef.current && !isOverdubRef.current)) return;
      const step = getLiveRecordStep();
      if (step === null) return;
      const seqIdx = activeSeqIndexRef.current;
      recordDirtyRef.current = true;

      setSequences((prev) =>
        prev.map((seq, idx) =>
          idx === seqIdx ? recordPadStepToSequence(seq, pad, step, velocity, override) : seq
        )
      );
    },
    [getLiveRecordStep]
  );

  const recordChordHitToSequence = useCallback(
    (chord: ChordStepEvent, stepIndex: number, velocity: number) => {
      const seqIdx = activeSeqIndexRef.current;
      setSequences((prev) =>
        prev.map((seq, idx) =>
          idx === seqIdx ? recordChordToSequence(seq, stepIndex, chord, velocity) : seq
        )
      );
    },
    []
  );

  const handleToggleChordStepRec = useCallback(() => {
    ensureAudioReady();
    setChordStepRec((prev) => {
      const next = !prev;
      if (next) {
        setPerformMode('chords');
        setActiveScreen('sequencer');
        setChordStepCursor(0);
        notify('Chord Step-Rec armed at Step 1 — tap Chord pads to record your progression.', 'info');
      } else {
        notify('Chord Step-Rec stopped.', 'info');
      }
      return next;
    });
  }, [ensureAudioReady, notify]);

  const handleExportSequenceWav = useCallback(async () => {
    if (isExportingWav) return;
    setIsExportingWav(true);
    try {
      const seq = sequencesRef.current[activeSeqIndexRef.current];
      const layers = resolveLayerStack(seq.id, liveLayersRef.current, sequencesRef.current).filter(
        (l) => !l.isMain
      );
      const result = await renderSequenceToWavBlob({
        sequence: seq,
        layers,
        bpm: bpmRef.current,
        swing: swingRef.current,
        bars: exportBars,
        patch,
        mirrorMode: mirrorModeRef.current,
        drumVolume,
        synthVolume,
        masterVolume,
        drumMuted,
        synthMuted,
        findPadById,
        getLivePadBuffer: (padId) => mpcAudio.getPadBuffer(padId),
        performFx: mpcAudio.getPerformFx(),
        submixMix: submixMixRef.current,
        padFx: buildPadFxExportOptions(padFxPluginsRef.current),
      });

      const url = URL.createObjectURL(result.blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = result.filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);

      const kb = Math.round(result.byteLength / 1024);
      notify(`Downloaded ${result.filename} (${result.durationSec}s · ${kb} KB)`, 'success');
    } catch (err: any) {
      notify(err?.message || 'Failed to render WAV export.', 'error');
    } finally {
      setIsExportingWav(false);
    }
  }, [
    drumMuted,
    drumVolume,
    exportBars,
    findPadById,
    isExportingWav,
    masterVolume,
    notify,
    patch,
    synthMuted,
    synthVolume,
  ]);

  // Live master WAV recording
  const beginMasterRecording = useCallback(
    async (waitForBar: boolean) => {
      if (masterRecBusyRef.current || mpcAudio.isMasterRecording()) return;
      masterRecBusyRef.current = true;
      try {
        ensureAudioReady();
        // With "next bar", capture starts right away (pre-roll) and is trimmed to the downbeat's
        // audio time later, so the first hit of the bar is never cut off.
        const start = await mpcAudio.startMasterRecording();
        masterRecClockRef.current = { start, waitForBar, barTime: null };
        setMasterRecElapsedSec(0);
        setIsMasterRecording(true);
        setMasterRecArmed(waitForBar);
        notify(
          waitForBar
            ? 'Rec WAV armed - the take starts at the next bar line.'
            : 'Recording master output... click Rec WAV again to stop and download.',
          'info'
        );
      } catch (err: any) {
        masterRecClockRef.current = null;
        setMasterRecArmed(false);
        notify(err?.message || 'Could not start master recording.', 'error');
      } finally {
        masterRecBusyRef.current = false;
      }
    },
    [ensureAudioReady, notify]
  );

  const handleToggleMasterRecording = useCallback(async () => {
    if (masterRecArmed) {
      // Cancel before the bar arrived: throw the pre-roll away
      mpcAudio.discardMasterRecording();
      masterRecClockRef.current = null;
      setMasterRecArmed(false);
      setIsMasterRecording(false);
      notify('Rec WAV cancelled.', 'info');
      return;
    }
    if (!isMasterRecording) {
      await beginMasterRecording(masterRecStartOnBar && isPlayingRef.current);
      return;
    }
    if (masterRecBusyRef.current) return;
    masterRecBusyRef.current = true;
    try {
      const raw = await mpcAudio.stopMasterRecording();
      setIsMasterRecording(false);
      const clock = masterRecClockRef.current;
      masterRecClockRef.current = null;
      const trimSec = clock && clock.barTime !== null ? Math.max(0, clock.barTime - clock.start) : 0;
      const skip = Math.min(raw.length, Math.round(trimSec * raw.sampleRate));
      const leftAll = raw.getChannelData(0);
      const rightAll = raw.numberOfChannels > 1 ? raw.getChannelData(1) : leftAll;
      const left = leftAll.subarray(skip);
      const right = rightAll.subarray(skip);
      const durationSec = left.length / raw.sampleRate;
      const bytes = encodeStereoPcmToWav(left, right, raw.sampleRate);
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' });
      const filename = buildLiveRecordingFilename(bpmRef.current);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      notify(`Downloaded ${filename} (${durationSec.toFixed(1)}s · ${Math.round(bytes.byteLength / 1024)} KB)`, 'success');
    } catch (err: any) {
      setIsMasterRecording(false);
      notify(err?.message || 'Failed to save master recording.', 'error');
    } finally {
      masterRecBusyRef.current = false;
    }
  }, [beginMasterRecording, isMasterRecording, masterRecArmed, masterRecStartOnBar, notify]);

  // If playback stops while a take waits for its bar, start the take where it is
  useEffect(() => {
    const clock = masterRecClockRef.current;
    if (!isPlaying && clock && clock.waitForBar && clock.barTime === null) {
      clock.waitForBar = false;
      setMasterRecArmed(false);
    }
  }, [isPlaying]);

  useEffect(() => {
    if (!isMasterRecording || masterRecArmed) return;
    const t0 = Date.now();
    setMasterRecElapsedSec(0);
    const id = window.setInterval(() => setMasterRecElapsedSec((Date.now() - t0) / 1000), 250);
    return () => window.clearInterval(id);
  }, [isMasterRecording, masterRecArmed]);

  useEffect(() => () => mpcAudio.discardMasterRecording(), []);

  const handleExportSongWav = useCallback(async () => {
    if (isExportingWav) return;
    setIsExportingWav(true);
    try {
      const result = await renderSongToWavBlob({
        blocks: songBlocksRef.current,
        sequences: sequencesRef.current,
        bpm: bpmRef.current,
        swing: swingRef.current,
        patch,
        mirrorMode: mirrorModeRef.current,
        drumVolume,
        synthVolume,
        masterVolume,
        drumMuted,
        synthMuted,
        findPadById,
        getLivePadBuffer: (padId) => mpcAudio.getPadBuffer(padId),
        performFx: mpcAudio.getPerformFx(),
        submixMix: submixMixRef.current,
        padFx: buildPadFxExportOptions(padFxPluginsRef.current),
      });

      const url = URL.createObjectURL(result.blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = result.filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);

      const kb = Math.round(result.byteLength / 1024);
      notify(`Downloaded Song WAV: ${result.filename} (${result.durationSec}s · ${kb} KB)`, 'success');
    } catch (err: any) {
      notify(err?.message || 'Failed to render Song WAV export.', 'error');
    } finally {
      setIsExportingWav(false);
    }
  }, [
    drumMuted,
    drumVolume,
    findPadById,
    isExportingWav,
    masterVolume,
    notify,
    patch,
    synthMuted,
    synthVolume,
  ]);

  const firePadOnce = useCallback(
    (padIndex: number, velocity: number, zoneIndex?: number, shiftKey?: boolean) => {
      ensureAudioReady();

      if (performMode === 'chords') {
        const chord = CHORD_PAD_BANK[padIndex];
        if (!chord) return;
        flashPadVisual(`chords-${padIndex}`);
        activeChordPadRef.current.set(padIndex, chord.notes);
        chord.notes.forEach((n) => triggerNoteOn(n, velocity * 0.85, false, 'chord-' + padIndex));

        const chordEvent: ChordStepEvent = {
          symbol: chord.symbol,
          notes: chord.notes.slice(),
          padIndex,
        };
        lastChordRef.current = chordEvent;

        if (chordStepRecRef.current) {
          const seqSteps = sequencesRef.current[activeSeqIndexRef.current]?.stepsCount || 16;
          const targetStep = chordStepCursorRef.current % seqSteps;
          recordChordHitToSequence(chordEvent, targetStep, velocity);
          const nextStep = getNextChordStepCursor(targetStep, chordStepAdvanceRef.current, seqSteps);
          chordStepCursorRef.current = nextStep;
          setChordStepCursor(nextStep);
          notify(`Recorded ${chord.symbol} at Step ${targetStep + 1} → Next: Step ${nextStep + 1}`, 'success');
          commitHistory();
        } else if (isPlayingRef.current && (isRecordingRef.current || isOverdubRef.current)) {
          const step = getLiveRecordStep();
          if (step !== null) {
            recordDirtyRef.current = true;
            recordChordHitToSequence(chordEvent, step, velocity);
          }
        }
        return;
      }

      if (performMode === '16levels') {
        const basePad = findPadById(selectedPadIdRef.current);
        const ov = getSixteenLevelsOverride(
          padIndex,
          sixteenLevelsMode,
          basePad.tune,
          velocity,
          basePad.filterCutoff
        );
        flashPadVisual(`16levels-${padIndex}`);
        mpcAudio.triggerPad(basePad, ov.velocity, {
          tuneSemitones: ov.tuneSemitones,
          filterCutoff: ov.filterCutoff,
          padLookup: lookupPadById,
        });
        recordPadHitToSequence(basePad, ov.velocity, {
          tuneSemitones: ov.tuneSemitones,
          filterCutoff: ov.filterCutoff,
        });
        return;
      }

      // Standard Drum / Sample Pad Mode
      const bankPads = padBanksRef.current[activeBank];
      const pad = bankPads[padIndex];
      if (!pad) return;

      // PAD MUTE mode: pad hits toggle mute instead of playing or recording
      if (performMode === 'mute') {
        handleTogglePadMute(pad.id);
        flashPadVisual(pad.id);
        return;
      }

      setSelectedPadId(pad.id);

      // Hold-to-Erase while playing: erase this pad's hit at the playhead instead of playing it
      if (eraseActiveRef.current && isPlayingRef.current) {
        erasingPadsRef.current.set(padIndex, pad.id);
        mpcAudio.stopPadVoices(pad.id);
        const step = countingInRef.current ? null : getRecordStep();
        if (step !== null) eraseStepForPad(pad.id, step);
        flashPadVisual(pad.id);
        return;
      }

      // Loop pads in standard Pads mode toggle their loop on / off
      if (performMode === 'drums' && pad.triggerMode === 'loop') {
        flashPadVisual(pad.id);
        liveLoopTapRef.current(pad);
        return;
      }

      flashPadVisual(pad.id);
      mpcAudio.triggerPad(pad, velocity, { zoneIndex, padLookup: lookupPadById });
      setBufferRevision((r) => r + 1);
      recordPadHitToSequence(pad, velocity);
      if (isOverdubRecordingRef.current && overdubBufferRef.current && timelineSessionRef.current) {
        const tick = getCurrentOverdubTick();
        const padMidi = 36 + (padIndex % 16);
        recordMidiOverdubEvent(overdubBufferRef.current, timelineSessionRef.current.tracks, {
          source: 'live',
          inputKind: 'pads',
          type: 'noteOn',
          tick,
          channel: 9,
          midi: padMidi,
          velocity,
          padId: pad.id,
        });
        recordMidiOverdubEvent(overdubBufferRef.current, timelineSessionRef.current.tracks, {
          source: 'live',
          inputKind: 'pads',
          type: 'noteOff',
          tick: tick + 120,
          channel: 9,
          midi: padMidi,
          padId: pad.id,
        });
      }
    },
    [
      activeBank,
      commitHistory,
      ensureAudioReady,
      eraseStepForPad,
      findPadById,
      flashPadVisual,
      getLiveRecordStep,
      getRecordStep,
      handleTogglePadMute,
      lookupPadById,
      notify,
      performMode,
      recordChordHitToSequence,
      recordPadHitToSequence,
      sixteenLevelsMode,
      triggerNoteOn,
    ]
  );

  const handlePadDown = useCallback(
    (padIndex: number, velocity: number, zoneIndex?: number, shiftKey?: boolean) => {
      if (chopTapRef.current) {
        chopTapRef.current();
        return;
      }
      firePadOnce(padIndex, velocity, zoneIndex, shiftKey);
      // Mute toggles and erase holds must not retrigger: the scheduler erases a held pad's hits.
      const erasing = eraseActiveRef.current && isPlayingRef.current;
      if (noteRepeatOn && performMode !== 'chords' && performMode !== 'mute' && !erasing) {
        const existing = noteRepeatTimersRef.current.get(padIndex);
        if (existing) window.clearInterval(existing);
        const intervalMs = Math.max(45, Math.round(getNoteRepeatIntervalMs(bpmRef.current, noteRepeatDiv)));
        const id = window.setInterval(() => {
          firePadOnce(padIndex, velocity, zoneIndex);
        }, intervalMs);
        noteRepeatTimersRef.current.set(padIndex, id);
      }
    },
    [firePadOnce, noteRepeatDiv, noteRepeatOn, performMode]
  );

  const handlePadUp = useCallback(
    (padIndex: number) => {
      erasingPadsRef.current.delete(padIndex);
      const existing = noteRepeatTimersRef.current.get(padIndex);
      if (existing) {
        window.clearInterval(existing);
        noteRepeatTimersRef.current.delete(padIndex);
      }
      const heldChord = activeChordPadRef.current.get(padIndex);
      if (heldChord) {
        heldChord.forEach((n) => triggerNoteOff(n, 'chord-' + padIndex));
        activeChordPadRef.current.delete(padIndex);
      }
    },
    [triggerNoteOff]
  );

  // -------------------------
  // STEP SEQUENCER CLOCK (WITH MPC SWING)
  // -------------------------
  const releaseSeqChordVoice = useCallback((voiceKey: string) => {
    const timer = seqChordReleaseTimerRef.current.get(voiceKey);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      seqChordReleaseTimerRef.current.delete(voiceKey);
    }
    const notes = activeSeqChordNotesRef.current.get(voiceKey);
    if (notes && notes.length > 0) {
      notes.forEach((n) => mpcAudio.releaseSynthNote(n, false, voiceKey));
    }
    activeSeqChordNotesRef.current.delete(voiceKey);
  }, []);

  const releaseActiveSeqChord = useCallback(() => {
    Array.from(
      new Set([
        ...activeSeqChordNotesRef.current.keys(),
        ...seqChordReleaseTimerRef.current.keys(),
      ])
    ).forEach((key) => releaseSeqChordVoice(key));
  }, [releaseSeqChordVoice]);

  const finalizeActiveTakeCapture = useCallback(() => {
    const buf = liveTakeBufferRef.current;
    if (!buf) return;
    liveTakeBufferRef.current = null;
    const endTick = captureStopTick(
      flowClockRef.current, mpcAudio.ctx?.currentTime ?? 0, liveTakeLastTickRef.current
    );
    const take = finalizeTakeCapture(buf, endTick);
    if (!take) return;
    setTakes((prev) => [...prev, take]);
    setSelectedTakeId(take.id);
    setTakeConvertNotice(null);
    commitHistory();
    notify(`Captured Performance Take "${take.name}" (${take.spans.length} sections).`, 'success');
  }, [commitHistory, notify]);

  const stopSequencer = useCallback(() => {
    stopOrbit.current?.();
    finalizeActiveTakeCapture();
    flowClockRef.current = null;
    if (isOverdubRecordingRef.current) handleToggleOverdubRecord();
    setIsPlaying(false);
    setIsRecording(false);
    setIsTimelinePaused(false);
    isTimelinePausedRef.current = false;
    setSongModePlaying(false);
    songModePlayingRef.current = false;
    if (playbackSourceRef.current === 'song') {
      playbackSourceRef.current = 'pattern';
      setPlaybackSource('pattern');
    }
    if (playbackSourceRef.current === 'timeline') {
      const resetCursor = stopTimelineCursor(timelineSessionRef.current);
      timelinePlayheadTickRef.current = resetCursor.playheadTick;
      setTimelinePlayheadTick(resetCursor.playheadTick);
      setCurrentStep(Math.floor(resetCursor.playheadTick / TICKS_PER_SIXTEENTH));
    } else {
      setCurrentStep(0);
    }
    if (seqTimerRef.current !== null) {
      window.clearInterval(seqTimerRef.current);
      seqTimerRef.current = null;
    }
    releaseActiveSeqChord();
    flowStateRef.current = null;
    setFlowRuntime(null);
    stackStepRef.current = 0;
    setStackStep(0);
    setTakePlayheadTick(0);
  }, [finalizeActiveTakeCapture, handleToggleOverdubRecord, releaseActiveSeqChord]);

  const handleToggleSongPlay = useCallback(() => {
    ensureAudioReady();
    if (songModePlayingRef.current) {
      stopSequencer();
      return;
    }
    const blocks = songBlocksRef.current;
    if (blocks.length === 0) {
      notify('Add at least one sequence block in Song Mode first.', 'info');
      return;
    }
    if (playbackSourceRef.current === 'flow' || playbackSourceRef.current === 'timeline') stopSequencer();
    setIsTimelinePaused(false);
    isTimelinePausedRef.current = false;
    const firstSeqIdx = sequencesRef.current.findIndex((s) => s.id === blocks[0].seqId);
    const resolvedIdx = firstSeqIdx >= 0 ? firstSeqIdx : 0;
    activeSeqIndexRef.current = resolvedIdx;
    setActiveSeqIndex(resolvedIdx);
    activeSongBlockIndexRef.current = 0;
    setActiveSongBlockIndex(0);
    activeSongRepeatRef.current = 0;
    setActiveSongRepeat(0);
    currentStepRef.current = 0;
    stackStepRef.current = 0;
    setCurrentStep(0);
    songModePlayingRef.current = true;
    setSongModePlaying(true);
    playbackSourceRef.current = 'song';
    setPlaybackSource('song');
    // The running scheduler keeps its own song position: restart it so the song begins at block 1
    if (isPlayingRef.current) setTransportRun((n) => n + 1);
    setIsPlaying(true);
  }, [ensureAudioReady, notify, stopSequencer]);

  /** Pattern ↔ Song. Leaving Song mode keeps the transport running on the current pattern. */
  const handleToggleSongMode = useCallback(() => {
    if (!songModePlayingRef.current) {
      handleToggleSongPlay();
      return;
    }
    songModePlayingRef.current = false;
    setSongModePlaying(false);
    playbackSourceRef.current = 'pattern';
    setPlaybackSource('pattern');
    // The lookahead already holds Song notes and block switches: drop them and restart the
    // scheduler at the current step. A count-in has scheduled neither, so it is left to finish.
    if (isPlayingRef.current && !countingInRef.current) {
      mpcAudio.cancelScheduledNotes();
      recordTimelineRef.current = [];
      setTransportRun((n) => n + 1);
    }
    notify('Pattern mode.', 'info');
  }, [handleToggleSongPlay, notify]);

  // -------------------------
  // FLOW PERFORMANCE & TAKE HANDLERS (RELEASE 1)
  // -------------------------
  const handleUpdateFlowArrangement = useCallback(
    (next: FlowArrangement) => {
      flowSourceRevisionRef.current += 1;
      flowArrangementRef.current = next;
      setFlowArrangement(next);
      commitHistory('flow-graph', 500);
    },
    [commitHistory]
  );

  const handleGroupSongBlocksIntoFlow = useCallback(() => {
    const seqs = sequencesRef.current;
    const blocks =
      songBlocksRef.current.length > 0
        ? songBlocksRef.current
        : seqs[0]
          ? [{ id: createUniqueId('song-b'), seqId: seqs[0].id, repeats: 1 }]
          : [];
    if (blocks.length === 0) {
      notify('Add at least one sequence before creating a Flow graph.', 'info');
      return;
    }
    const palette: ('sky' | 'amber' | 'violet' | 'rose' | 'emerald')[] = [
      'sky',
      'amber',
      'violet',
      'rose',
      'emerald',
    ];
    const scenes: FlowScene[] = [];
    const sceneByStack = new Map<string, FlowScene>();
    const nodes = blocks.map((blk, idx) => {
      const seq = seqs.find((s) => s.id === blk.seqId);
      // Repeated patterns may have different backing layers in each Song block.
      const sceneKey = JSON.stringify([blk.seqId, blk.layers ?? []]);
      let scene = sceneByStack.get(sceneKey);
      if (!scene) {
        scene = {
          id: createUniqueId('scene'),
          name: seq?.name || `Scene ${scenes.length + 1}`,
          color: palette[scenes.length % palette.length],
          blocks: [{ ...blk, id: createUniqueId('sb'), repeats: 1 }],
        };
        sceneByStack.set(sceneKey, scene);
        scenes.push(scene);
      }
      return {
        id: createUniqueId('node'),
        sceneId: scene.id,
        label: scene.name,
        localRepeats: Math.max(1, blk.repeats),
        x: 60 + (idx % 4) * 240,
        y: 100 + Math.floor(idx / 4) * 160,
      };
    });
    const transitions = nodes.map((node, idx) => ({
      id: createUniqueId('tr'),
      sourceNodeId: node.id,
      targetNodeId: idx + 1 < nodes.length ? nodes[idx + 1].id : FLOW_END_TARGET,
      rule: 'default' as const,
      priority: 1,
      label: idx + 1 < nodes.length ? undefined : 'End',
    }));
    const arr: FlowArrangement = {
      enabled: true,
      startNodeId: nodes[0].id,
      scenes,
      nodes,
      transitions,
      bankBSlots: scenes.slice(0, 7).map((s) => s.id),
    };
    handleUpdateFlowArrangement(arr);
    notify(`Created Flow graph with ${scenes.length} reusable scenes and ${nodes.length} nodes.`, 'success');
  }, [handleUpdateFlowArrangement, notify]);

  const startFlowPlayback = useCallback(
    (startNodeIdOverride?: string) => {
      const arr = flowArrangementRef.current;
      if (!arr || arr.nodes.length === 0) {
        notify('Load Night Line or create a Flow graph first.', 'info');
        return;
      }
      ensureAudioReady();
      const targetNodeId =
        startNodeIdOverride && arr.nodes.some((n) => n.id === startNodeIdOverride)
          ? startNodeIdOverride
          : arr.startNodeId;
      const initial = createFlowState(
        { ...arr, startNodeId: targetNodeId },
        { useAlternateExits: !!arr.useAlternateExits }
      );
      if (!initial) {
        notify('Start node could not be resolved in Flow graph.', 'error');
        return;
      }
      if (playbackSourceRef.current === 'timeline' && isPlayingRef.current) {
        mpcAudio.cancelScheduledNotes();
      }
      isTimelinePausedRef.current = false;
      setIsTimelinePaused(false);
      songModePlayingRef.current = false;
      setSongModePlaying(false);
      playbackSourceRef.current = 'flow';
      setPlaybackSource('flow');
      flowStateRef.current = initial;
      setFlowRuntime(initial);
      liveTakeLastTickRef.current = 0;
      flowClockRef.current = null;
      stackStepRef.current = 0;
      currentStepRef.current = 0;
      setStackStep(0);
      setCurrentStep(0);
      if (isPlayingRef.current) setTransportRun((n) => n + 1);
      setIsPlaying(true);
    },
    [ensureAudioReady, notify]
  );

  const handleTogglePlayFlow = useCallback(() => {
    if (isPlayingRef.current && playbackSourceRef.current === 'flow') {
      stopSequencer();
      return;
    }
    startFlowPlayback();
  }, [startFlowPlayback, stopSequencer]);

  const handleLaunchScene = useCallback(
    (sceneId: string) => {
      const arr = flowArrangementRef.current;
      if (!arr) return;
      const node = arr.nodes.find((n) => n.sceneId === sceneId);
      if (!node) return;
      if (!isPlayingRef.current || playbackSourceRef.current !== 'flow' || !flowStateRef.current) {
        startFlowPlayback(node.id);
        return;
      }
      const prevQueuedNode = flowStateRef.current.pendingLaunch?.nodeId ?? null;
      const nextState = requestSceneLaunch(flowStateRef.current, arr, {
        nodeId: node.id,
        sceneId,
      });
      flowStateRef.current = nextState;
      setFlowRuntime(nextState);
      const sceneName = arr.scenes.find((s) => s.id === sceneId)?.name ?? 'Scene';
      if (prevQueuedNode && !nextState.pendingLaunch) {
        notify(`Cancelled queued launch of ${sceneName}.`, 'info');
      } else if (nextState.pendingLaunch) {
        notify(
          `Queued ${sceneName} for Bar ${nextState.pendingLaunch.targetBar}.`,
          'info'
        );
      }
    },
    [notify, startFlowPlayback]
  );

  const handleLaunchFlowNode = useCallback(
    (nodeId: string) => {
      const arr = flowArrangementRef.current;
      if (!arr) return;
      const node = arr.nodes.find((n) => n.id === nodeId);
      if (!node) return;
      if (!isPlayingRef.current || playbackSourceRef.current !== 'flow' || !flowStateRef.current) {
        startFlowPlayback(node.id);
        return;
      }
      const nextState = requestSceneLaunch(flowStateRef.current, arr, {
        nodeId: node.id,
        sceneId: node.sceneId,
      });
      flowStateRef.current = nextState;
      setFlowRuntime(nextState);
    },
    [startFlowPlayback]
  );

  const handleLaunchSceneSlot = useCallback(
    (slotIndex: number) => {
      const arr = flowArrangementRef.current;
      if (!arr) return;
      const sceneId = arr.bankBSlots?.[slotIndex] ?? arr.scenes[slotIndex]?.id;
      if (sceneId) handleLaunchScene(sceneId);
    },
    [handleLaunchScene]
  );

  const handleToggleFlowHold = useCallback(() => {
    const cur = flowStateRef.current;
    if (!cur) return;
    const next = toggleFlowHold(cur);
    flowStateRef.current = next;
    setFlowRuntime(next);
    notify(next.hold ? 'Hold ON: repeating active scene.' : 'Hold OFF: normal transitions resumed.', 'info');
  }, [notify]);

  const handleToggleCaptureRoute = useCallback(() => {
    // Avoid audio and history side effects in a React state updater.
    const next = !captureRouteArmedRef.current;
    setCaptureRouteArmed(next);
    captureRouteArmedRef.current = next;
    if (next && isPlayingRef.current && playbackSourceRef.current === 'flow' && flowStateRef.current && flowArrangementRef.current) {
      const buf = startTakeCapture(bpmRef.current, swingRef.current, flowSourceRevisionRef.current);
      const sc = findScene(flowArrangementRef.current, flowStateRef.current.currentSceneId);
      if (sc && !flowStateRef.current.ended) {
        recordTakeSpanEntry(buf, {
          scene: sc,
          nodeId: flowStateRef.current.currentNodeId,
          startTick: flowStateRef.current.globalTick,
          sourceOffsetTicks: flowStateRef.current.localStep * TICKS_PER_SIXTEENTH,
          reason: 'start',
        });
      }
      liveTakeBufferRef.current = buf;
    } else if (!next && liveTakeBufferRef.current) {
      finalizeActiveTakeCapture();
    }
  }, [finalizeActiveTakeCapture]);

  const handleToggleUseAlternateExits = useCallback(() => {
    const arr = flowArrangementRef.current;
    if (!arr) return;
    const nextAlt = !arr.useAlternateExits;
    const nextArr: FlowArrangement = { ...arr, useAlternateExits: nextAlt };
    handleUpdateFlowArrangement(nextArr);
    if (flowStateRef.current) {
      flowStateRef.current = { ...flowStateRef.current, useAlternateExits: nextAlt };
      setFlowRuntime(flowStateRef.current);
    }
    notify(nextAlt ? 'Alternate exits ON (Skip Bridge).' : 'Alternate exits OFF (Full Plan).', 'info');
  }, [handleUpdateFlowArrangement, notify]);

  const handlePlayTake = useCallback(
    (takeId: string) => {
      const take = takesRef.current.find((t) => t.id === takeId);
      if (!take) return;
      ensureAudioReady();
      if (playbackSourceRef.current === 'flow' || playbackSourceRef.current === 'timeline') stopSequencer();
      setIsTimelinePaused(false);
      isTimelinePausedRef.current = false;
      selectedTakeIdRef.current = take.id;
      setSelectedTakeId(take.id);
      songModePlayingRef.current = false;
      setSongModePlaying(false);
      playbackSourceRef.current = 'take';
      setPlaybackSource('take');
      stackStepRef.current = 0;
      currentStepRef.current = 0;
      setStackStep(0);
      setCurrentStep(0);
      setTakePlayheadTick(take.startTick);
      if (isPlayingRef.current) setTransportRun((n) => n + 1);
      setIsPlaying(true);
    },
    [ensureAudioReady, stopSequencer]
  );

  const handlePlayPauseTimeline = useCallback(() => {
    ensureAudioReady();

    // Pause if already playing the multitrack timeline — preserves exact playhead tick
    if (isPlayingRef.current && playbackSourceRef.current === 'timeline') {
      const paused = pauseTimelineCursor(
        { status: 'playing', playheadTick: timelinePlayheadTickRef.current },
        timelinePlayheadTickRef.current
      );
      timelinePlayheadTickRef.current = paused.playheadTick;
      setTimelinePlayheadTick(paused.playheadTick);
      setCurrentStep(Math.floor(paused.playheadTick / TICKS_PER_SIXTEENTH));
      isTimelinePausedRef.current = true;
      setIsTimelinePaused(true);
      mpcAudio.cancelScheduledNotes();
      setIsPlaying(false);
      return;
    }

    // Build a timeline from Flow Plan on the fly if none exists yet
    let session = timelineSessionRef.current;
    if (!session && flowArrangementRef.current && flowArrangementRef.current.nodes.length > 0) {
      const compiled = compileFlowPlan(flowArrangementRef.current, sequencesRef.current);
      if (compiled.ok) {
        session = createTimelineFromSpans({
          name: `${projectNameRef.current || 'Arrangement'} (Plan)`,
          sourceType: 'plan',
          bpm: bpmRef.current,
          swing: swingRef.current,
          spans: compiled.spans,
          scenes: flowArrangementRef.current.scenes,
          sequences: sequencesRef.current,
        });
        timelineSessionRef.current = session;
        setTimelineSession(session);
      }
    }

    if (!session) {
      notify('Build or load a Multitrack Arrangement Timeline first.', 'info');
      return;
    }

    if (isPlayingRef.current && playbackSourceRef.current !== 'timeline') {
      stopSequencer();
    }

    const nextCursor = startOrResumeTimelineCursor(
      {
        status: isTimelinePausedRef.current ? 'paused' : 'stopped',
        playheadTick: timelinePlayheadTickRef.current,
      },
      session
    );

    timelinePlayheadTickRef.current = nextCursor.playheadTick;
    setTimelinePlayheadTick(nextCursor.playheadTick);
    setCurrentStep(Math.floor(nextCursor.playheadTick / TICKS_PER_SIXTEENTH));
    isTimelinePausedRef.current = false;
    setIsTimelinePaused(false);
    songModePlayingRef.current = false;
    setSongModePlaying(false);
    playbackSourceRef.current = 'timeline';
    setPlaybackSource('timeline');
    if (isPlayingRef.current) setTransportRun((n) => n + 1);
    setIsPlaying(true);
  }, [ensureAudioReady, notify, stopSequencer]);

  const handleStopTimeline = useCallback(() => {
    if (isAudioRecordingRef.current) {
      void finalizeLiveAudioRecordingRef.current();
    }
    const wasTimeline = playbackSourceRef.current === 'timeline';
    stopSequencer();
    if (!wasTimeline && timelineSessionRef.current) {
      const resetCursor = stopTimelineCursor(timelineSessionRef.current);
      timelinePlayheadTickRef.current = resetCursor.playheadTick;
      setTimelinePlayheadTick(resetCursor.playheadTick);
      setCurrentStep(Math.floor(resetCursor.playheadTick / TICKS_PER_SIXTEENTH));
    }
    handleSeekTimelineTick(stopTimelineCursor(timelineSessionRef.current).playheadTick);
  }, [handleSeekTimelineTick, stopSequencer]);

  const handleExportFlowPlanWav = useCallback(async () => {
    const arr = flowArrangementRef.current;
    if (!arr || isExportingWav) return;
    const compiled = compileFlowPlan(arr, sequencesRef.current);
    if (!compiled.ok) {
      notify(compiled.error, 'error');
      return;
    }
    setIsExportingWav(true);
    try {
      const result = await renderFlowSpansToWavBlob({
        kind: 'plan',
        label: projectNameRef.current || 'Flow_Plan',
        spans: compiled.spans,
        scenes: arr.scenes,
        sequences: sequencesRef.current,
        bpm: bpmRef.current,
        swing: swingRef.current,
        patch,
        mirrorMode: mirrorModeRef.current,
        drumVolume,
        synthVolume,
        masterVolume,
        drumMuted,
        synthMuted,
        findPadById,
        getLivePadBuffer: (padId) => mpcAudio.getPadBuffer(padId),
        performFx: mpcAudio.getPerformFx(),
        submixMix: submixMixRef.current,
        padFx: buildPadFxExportOptions(padFxPluginsRef.current),
      });
      downloadBlob(result.blob, result.filename);
      notify(
        `Downloaded Plan WAV: ${result.filename} (${result.durationSec}s · ${Math.round(result.byteLength / 1024)} KB)`,
        'success'
      );
    } catch (err: any) {
      notify(err?.message || 'Failed to render Plan WAV.', 'error');
    } finally {
      setIsExportingWav(false);
    }
  }, [drumMuted, drumVolume, findPadById, isExportingWav, masterVolume, notify, patch, synthMuted, synthVolume]);

  const handleExportTakeWav = useCallback(
    async (takeId: string) => {
      const take = takesRef.current.find((t) => t.id === takeId);
      if (!take || isExportingWav) return;
      const scenes = take.sceneSnapshots ?? flowArrangementRef.current?.scenes ?? [];
      setIsExportingWav(true);
      try {
        const result = await renderFlowSpansToWavBlob({
          kind: 'take',
          label: take.name,
          spans: relativeTakeSpans(take),
          scenes,
          sequences: sequencesRef.current,
          bpm: take.bpm,
          swing: take.swing,
          patch,
          mirrorMode: mirrorModeRef.current,
          drumVolume,
          synthVolume,
          masterVolume,
          drumMuted,
          synthMuted,
          findPadById,
          getLivePadBuffer: (padId) => mpcAudio.getPadBuffer(padId),
          performFx: mpcAudio.getPerformFx(),
          submixMix: submixMixRef.current,
          padFx: buildPadFxExportOptions(padFxPluginsRef.current),
        });
        downloadBlob(result.blob, result.filename);
        notify(
          `Downloaded Take WAV: ${result.filename} (${result.durationSec}s · ${Math.round(result.byteLength / 1024)} KB)`,
          'success'
        );
      } catch (err: any) {
        notify(err?.message || 'Failed to render Take WAV.', 'error');
      } finally {
        setIsExportingWav(false);
      }
    },
    [drumMuted, drumVolume, findPadById, isExportingWav, masterVolume, notify, patch, synthMuted, synthVolume]
  );

  const handleRenameTake = useCallback(
    (takeId: string, name: string) => {
      setTakes((prev) => renameTake(prev, takeId, name));
      commitHistory();
    },
    [commitHistory]
  );

  const handleDuplicateTake = useCallback(
    (takeId: string) => {
      setTakes((prev) => {
        const next = duplicateTake(prev, takeId);
        const created = next[next.length - 1];
        if (created) setSelectedTakeId(created.id);
        return next;
      });
      commitHistory();
      notify('Duplicated Performance Take.', 'info');
    },
    [commitHistory, notify]
  );

  const handleDeleteTake = useCallback(
    (takeId: string) => {
      setTakes((prev) => {
        const next = deleteTake(prev, takeId);
        if (selectedTakeIdRef.current === takeId) {
          setSelectedTakeId(next[next.length - 1]?.id ?? null);
        }
        return next;
      });
      setTakeConvertNotice(null);
      commitHistory();
      notify('Discarded Performance Take.', 'info');
    },
    [commitHistory, notify]
  );

  const handleConvertTakeToSong = useCallback(
    (takeId: string) => {
      const take = takesRef.current.find((t) => t.id === takeId);
      if (!take) return;
      const scenes = flowArrangementRef.current?.scenes ?? [];
      const res = convertTakeToSongBlocks(take, scenes, sequencesRef.current);
      if (!res.ok) {
        setTakeConvertNotice({ ok: false, message: res.reason });
        notify('Take has partial blocks and stays safely in V2.', 'info');
        return;
      }
      setSongBlocks(res.blocks);
      commitHistory();
      setTakeConvertNotice({
        ok: true,
        message: `Converted "${take.name}" into ${res.blocks.length} Song blocks without loss.`,
      });
      notify(`Converted take to ${res.blocks.length} linear Song blocks.`, 'success');
    },
    [commitHistory, notify]
  );

  useEffect(() => {
    if (!isPlaying) {
      if (seqTimerRef.current !== null) {
        window.clearInterval(seqTimerRef.current);
        seqTimerRef.current = null;
      }
      releaseActiveSeqChord();
      return;
    }

    ensureAudioReady();
    const ctx = mpcAudio.ctx;
    if (!ctx) return;

    let cancelled = false;
    const sourceNow = playbackSourceRef.current;

    // ── INDEPENDENT MULTITRACK TIMELINE SCHEDULER (PR #11) ──
    if (sourceNow === 'timeline') {
      const initialSession = timelineSessionRef.current;
      if (!initialSession) {
        setIsPlaying(false);
        return;
      }

      let scheduledTick = Math.max(0, Math.round(timelinePlayheadTickRef.current));
      let scheduledAudioTime = ctx.currentTime + START_OFFSET_SEC;
      const reservedTimelineAnchor = pendingBarAnchorRef.current;
      pendingBarAnchorRef.current = null;
      if (reservedTimelineAnchor !== null && reservedTimelineAnchor >= scheduledAudioTime) {
        scheduledAudioTime = reservedTimelineAnchor;
      }
      let resyncSeen = timelineResyncRef.current;
      let runFinished = false;
      let isBoundaryStart = true;
      const lastAppliedFx: Record<string, number> = {};
      const playheadSegments: { startTime: number; endTime: number; fromTick: number; toTick: number }[] = [];
      const uiQueue: { time: number; run: () => void }[] = [];
      const queueUi = (time: number, run: () => void) => uiQueue.push({ time, run });

      mpcAudio.setTransportAnchor(scheduledAudioTime);
      barAnchorAudioTimeRef.current = scheduledAudioTime;

      const computeAudibleTick = (now: number): number => {
        while (playheadSegments.length > 1 && playheadSegments[0].endTime <= now) {
          playheadSegments.shift();
        }
        const seg = playheadSegments[0];
        if (!seg) return timelinePlayheadTickRef.current;
        if (now <= seg.startTime) return seg.fromTick;
        if (now >= seg.endTime) return seg.toTick;
        const span = Math.max(0.0001, seg.endTime - seg.startTime);
        const ratio = Math.max(0, Math.min(1, (now - seg.startTime) / span));
        return Math.round(seg.fromTick + ratio * (seg.toTick - seg.fromTick));
      };

      let rafId = 0;
      const drainUi = () => {
        if (cancelled) return;
        const now = ctx.currentTime;
        while (uiQueue.length > 0 && uiQueue[0].time <= now) {
          uiQueue.shift()!.run();
        }
        if (!runFinished && playheadSegments.length > 0) {
          const audibleTick = computeAudibleTick(now);
          if (audibleTick !== timelinePlayheadTickRef.current) {
            timelinePlayheadTickRef.current = audibleTick;
            setTimelinePlayheadTick(audibleTick);
            const nextStep = Math.floor(audibleTick / TICKS_PER_SIXTEENTH);
            if (nextStep !== currentStepRef.current) {
              currentStepRef.current = nextStep;
              setCurrentStep(nextStep);
            }
          }
        }
        rafId = window.requestAnimationFrame(drainUi);
      };
      rafId = window.requestAnimationFrame(drainUi);

      const CHUNK_SEC = 0.04;
      const TIMELINE_LOOKAHEAD_SEC = 0.11;

      const tickTimeline = () => {
        if (cancelled || runFinished) return;
        const liveSession = timelineSessionRef.current;
        if (!liveSession) {
          runFinished = true;
          setIsPlaying(false);
          return;
        }
        const now = ctx.currentTime;
        const activeBpm = Math.max(40, Math.min(240, bpmRef.current || liveSession.bpm));
        const autoEnabled = automationModeRef.current !== 'off';

        // Live edit resync: moving/trimming/splitting/duplicating/comping/instrument changes take effect immediately
        if (resyncSeen !== timelineResyncRef.current) {
          resyncSeen = timelineResyncRef.current;
          const audibleNow = computeAudibleTick(now);
          mpcAudio.cancelScheduledNotes();
          playheadSegments.length = 0;
          scheduledTick = audibleNow;
          scheduledAudioTime = now + 0.015;
          isBoundaryStart = true;
        }

        // Background tab catchup
        if (scheduledAudioTime < now - 1.5) {
          scheduledAudioTime = now + 0.02;
        }

        while (!runFinished && scheduledAudioTime < now + TIMELINE_LOOKAHEAD_SEC) {
          const deltaTicks = Math.max(1, Math.round((CHUNK_SEC * activeBpm * TICKS_PER_QUARTER) / 60));
          const adv = advanceTimelineWindow(liveSession, scheduledTick, deltaTicks);

          let scheduledChunkTicks = 0;
          for (const seg of adv.segments) {
            const segTicks = Math.max(0, seg.toTick - seg.fromTick);
            if (segTicks <= 0) continue;
            scheduledChunkTicks += segTicks;
            const segStartAudioTime =
              scheduledAudioTime + ticksToSeconds(seg.offsetTicksFromWindowStart, activeBpm);
            const segDurSec = ticksToSeconds(segTicks, activeBpm);
            const segEndAudioTime = segStartAudioTime + segDurSec;

            playheadSegments.push({
              startTime: segStartAudioTime,
              endTime: segEndAudioTime,
              fromTick: seg.fromTick,
              toTick: seg.toTick,
            });

            // Optional metronome click aligned to quarter-note grid
            if (metronomeRef.current) {
              const firstBeat = Math.ceil(seg.fromTick / TICKS_PER_QUARTER) * TICKS_PER_QUARTER;
              for (let bt = firstBeat; bt < seg.toTick; bt += TICKS_PER_QUARTER) {
                const btTime = segStartAudioTime + ticksToSeconds(bt - seg.fromTick, activeBpm);
                mpcAudio.triggerMetronomeClick(bt % TICKS_PER_BAR === 0, btTime);
              }
            }

            // Per-track mix & automation sync
            const mixMap = resolveEffectiveTrackMixMap(
              liveSession,
              seg.fromTick,
              automationLanesRef.current,
              autoEnabled
            );
            syncTrackMixToAudio(liveSession, mixMap);

            const fxValues = resolveTimelineFxAutomationAtTick(
              seg.fromTick,
              automationLanesRef.current,
              autoEnabled
            );
            for (const [fxKey, val] of Object.entries(fxValues)) {
              if (Math.abs((lastAppliedFx[fxKey] ?? -999) - val) > 0.004) {
                lastAppliedFx[fxKey] = val;
                const fxId = fxKey as PerformFxId;
                queueUi(segStartAudioTime, () => {
                  mpcAudio.setPerformFx(fxId, val);
                  setPerformFx((prev) => ({ ...prev, [fxId]: val }));
                });
              }
            }

            // Collect & schedule audible multitrack note events with preserved instruments & track buses
            const events = collectTimelineEventsInWindow(
              liveSession,
              seg.fromTick,
              seg.toTick,
              automationLanesRef.current,
              autoEnabled
            );
            for (const ev of events) {
              const when = segStartAudioTime + ticksToSeconds(ev.startTick - seg.fromTick, activeBpm);
              if (when < now - 0.03) continue;
              const durSec = Math.max(0.03, ticksToSeconds(ev.durationTicks, activeBpm));
              const pad = ev.padId ? findPadById(ev.padId) : null;
              mpcAudio.scheduleTimelineNote({
                trackId: ev.trackId,
                instrument: ev.instrument,
                instrumentPluginId: ev.instrumentPluginId,
                isDrum: ev.isDrum,
                midi: ev.midi,
                when,
                durationSec: durSec,
                velocity: ev.velocity,
                trackGain: ev.trackGain,
                trackPan: ev.trackPan,
                pad,
                voiceId: `tl:${ev.trackId}:${ev.clipId}`,
                padLookup: lookupPadById,
              });
              if (ev.padId) {
                const flashId = ev.padId;
                queueUi(when, () => flashPadVisual(flashId));
              }
            }

            // Collect & schedule Audio Track comp slices synchronized with MIDI tracks
            const audioSlices = collectAudioPlaybackSlicesInWindow(
              liveSession,
              seg.fromTick,
              seg.toTick,
              activeBpm,
              automationLanesRef.current,
              autoEnabled,
              isBoundaryStart || seg.wrapped
            );
            for (const slice of audioSlices) {
              const when = segStartAudioTime + ticksToSeconds(slice.startTick - seg.fromTick, activeBpm);
              if (when < now - 0.03) continue;
              mpcAudio.scheduleTimelineAudioSlice({
                trackId: slice.trackId,
                audioAssetId: slice.audioAssetId,
                when,
                audioOffsetSec: slice.audioOffsetSec,
                playDurationSec: slice.playDurationSec,
                clipGain: slice.clipGain,
                trackGain: slice.trackGain,
                trackPan: slice.trackPan,
                playbackRate: slice.playbackRate,
                fadeInSec: slice.fadeInSec,
                fadeOutSec: slice.fadeOutSec,
              });
            }
            isBoundaryStart = false;

            // Automatic Punch-Out: finalize live audio recording cleanly when playhead reaches punchOutTick
            if (isAudioRecordingRef.current) {
              const punch = resolvePunchWindow(liveSession);
              if (punch.enabled && seg.fromTick < punch.endTick && seg.toTick >= punch.endTick) {
                const punchOutTime =
                  segStartAudioTime + ticksToSeconds(punch.endTick - seg.fromTick, activeBpm);
                queueUi(punchOutTime, () => {
                  if (isAudioRecordingRef.current) {
                    void finalizeLiveAudioRecordingRef.current();
                  }
                });
              }
            }
          }

          scheduledTick = adv.nextTick;
          scheduledAudioTime +=
            scheduledChunkTicks > 0 ? ticksToSeconds(scheduledChunkTicks, activeBpm) : CHUNK_SEC;

          if (adv.ended) {
            runFinished = true;
            const endAt = scheduledAudioTime;
            queueUi(endAt, () => {
              const resetCursor = stopTimelineCursor(timelineSessionRef.current);
              timelinePlayheadTickRef.current = resetCursor.playheadTick;
              setTimelinePlayheadTick(resetCursor.playheadTick);
              setCurrentStep(Math.floor(resetCursor.playheadTick / TICKS_PER_SIXTEENTH));
              isTimelinePausedRef.current = false;
              setIsTimelinePaused(false);
              setIsPlaying(false);
            });
          }
        }
      };

      tickTimeline();
      seqTimerRef.current = window.setInterval(tickTimeline, SCHEDULER_TICK_MS);

      return () => {
        cancelled = true;
        window.cancelAnimationFrame(rafId);
        if (seqTimerRef.current !== null) {
          window.clearInterval(seqTimerRef.current);
          seqTimerRef.current = null;
        }
        if (!runFinished) {
          mpcAudio.cancelScheduledNotes();
        }
      };
    }

    const takeToPlay = sourceNow === 'take'
      ? takesRef.current.find((t) => t.id === selectedTakeIdRef.current) ?? takesRef.current.at(-1)
      : undefined;
    const runBpm = () => takeToPlay?.bpm ?? bpmRef.current;
    const runSwing = () => takeToPlay?.swing ?? swingRef.current;
    let stepIdx = stackStepRef.current;
    let gridTime = ctx.currentTime + START_OFFSET_SEC;
    // A Live Loop tap that auto-started the transport already armed its capture on this downbeat
    const reservedAnchor = pendingBarAnchorRef.current;
    pendingBarAnchorRef.current = null;
    if (stepIdx === 0 && reservedAnchor !== null && reservedAnchor >= gridTime) gridTime = reservedAnchor;

    // Count-in pre-roll (Record / Overdub from stop): quarter-note clicks on the audio clock,
    // then bar 1 beat 1 lands exactly where the pre-roll ends.
    const countInBarsNow: CountInBars = stepIdx === 0 ? countInPendingRef.current : 0;
    countInPendingRef.current = 0;
    const countInTotal = getCountInBeats(countInBarsNow);
    const countInStart = gridTime;
    const countInBeatSec = stepDurationSec(runBpm()) * 4;
    const countInEnd = countInStart + countInTotal * countInBeatSec;
    let countInNext = 0;
    if (countInTotal > 0) {
      gridTime = countInEnd;
      countingInRef.current = true;
      countInEndTimeRef.current = countInEnd;
    }

    // Lock stutter/cutter gates to beat 1 of this run (only when starting from the top)
    if (stepIdx === 0) {
      mpcAudio.setTransportAnchor(gridTime);
      barAnchorAudioTimeRef.current = gridTime;
    }

    // Song position lives here while playing: the refs are rewritten from React state on
    // every render, and that state only catches up when a scheduled step actually sounds.
    let songBlockIdx = activeSongBlockIndexRef.current;
    let songRepeat = activeSongRepeatRef.current;
    let songSeqIdx = activeSeqIndexRef.current;
    let pendingSongAdvance = false;

    // UI work (playhead, pad flashes, song position) waits until its step is heard.
    const uiQueue: { time: number; run: () => void }[] = [];
    const queueUi = (time: number, run: () => void) => uiQueue.push({ time, run });
    let rafId = 0;
    const drainUi = () => {
      if (cancelled) return;
      const now = ctx.currentTime;
      while (uiQueue.length > 0 && uiQueue[0].time <= now) {
        uiQueue.shift()!.run();
      }
      rafId = window.requestAnimationFrame(drainUi);
    };
    rafId = window.requestAnimationFrame(drainUi);

    const inSongMode = () => sourceNow === 'song' && songModePlayingRef.current && songBlocksRef.current.length > 0;

    // Keep missing source blocks silent without shifting later sections earlier.
    const takeSteps: {
      globalTick: number;
      stack: ReturnType<typeof resolveLayerStack>;
      stackStep: number;
    }[] = [];
    if (takeToPlay) {
      const sceneList = takeToPlay.sceneSnapshots ?? flowArrangementRef.current?.scenes ?? [];
      const sceneById = new Map(sceneList.map((s) => [s.id, s]));
      for (const span of takeToPlay.spans) {
        const sc = sceneById.get(span.sceneId);
        const startStep = Math.floor(span.startTick / TICKS_PER_SIXTEENTH);
        const stepCount = Math.ceil(Math.max(0, span.endTick - span.startTick) / TICKS_PER_SIXTEENTH);
        const offsetSteps = Math.floor((span.sourceOffsetTicks || 0) / TICKS_PER_SIXTEENTH);
        for (let r = 0; r < stepCount; r++) {
          const blkRes = sc && getSceneBlockAtStep(sc, offsetSteps + r, sequencesRef.current);
          takeSteps.push({
            globalTick: (startStep + r) * TICKS_PER_SIXTEENTH,
            stack: blkRes?.stack ?? [],
            stackStep: blkRes?.stackStep ?? 0,
          });
        }
      }
    }
    const takeEndTime = takeToPlay
      ? gridTime + (takeToPlay.endTick - takeToPlay.startTick) / TICKS_PER_SIXTEENTH * stepDurationSec(runBpm())
      : gridTime;
    let takeCursor = 0;
    let runFinished = false;
    let lastFlowSpanNodeId: string | null = null;
    let lastFlowSpanLocalStep = -1;

    // Initialize Flow runtime & optional live Capture Route buffer when starting Flow playback
    if (sourceNow === 'flow') {
      const arr = flowArrangementRef.current;
      if (arr && (!flowStateRef.current || flowStateRef.current.ended)) {
        flowStateRef.current = createFlowState(arr, { useAlternateExits: !!arr.useAlternateExits });
      }
      if (arr && flowStateRef.current && captureRouteArmedRef.current && !liveTakeBufferRef.current) {
        const buf = startTakeCapture(runBpm(), runSwing(), flowSourceRevisionRef.current);
        const startScene = findScene(arr, flowStateRef.current.currentSceneId);
        if (startScene) {
          recordTakeSpanEntry(buf, {
            scene: startScene,
            nodeId: flowStateRef.current.currentNodeId,
            startTick: 0,
            sourceOffsetTicks: 0,
            reason: 'start',
          });
        }
        liveTakeBufferRef.current = buf;
        liveTakeLastTickRef.current = 0;
      }
    }

    /** Shared audio trigger for any resolved LayerStack at a given step index & audio clock time. */
    const triggerStackAudioAtStep = (
      stack: ReturnType<typeof resolveLayerStack>,
      localStepIdx: number,
      time: number,
      activeSeqForErase: SequencePattern | undefined,
      flashes: string[]
    ) => {
      if (metronomeRef.current && localStepIdx % 4 === 0) {
        mpcAudio.triggerMetronomeClick(localStepIdx % 16 === 0, time);
      }
      const stepSec = stepDurationSec(runBpm());
      const erasingPadIds =
        activeSeqForErase && eraseActiveRef.current && erasingPadsRef.current.size > 0
          ? new Set(erasingPadsRef.current.values())
          : null;

      for (const layer of stack) {
        const seq = layer.seq;
        const layerStep = getLayerStepIndex(localStepIdx, seq);
        const layerVol = layer.volume;
        if (layerVol <= 0) continue;
        for (const track of seq.tracks) {
          if (track.muted) continue;
          const vel = Math.min(1.2, (track.steps[layerStep] || 0) * layerVol);
          if (vel <= 0) continue;

          if (track.type === 'pad' && track.padId && erasingPadIds?.has(track.padId) && seq.id === activeSeqForErase?.id) {
            const padId = track.padId;
            const eraseSeqId = seq.id;
            queueUi(time, () => eraseStepForPadRef.current(padId, layerStep, eraseSeqId));
            continue;
          }

          if (track.type === 'pad' && track.padId) {
            const pad = findPadById(track.padId);
            const drumMidi = harmonyDrumMidi(track);
            if (track.harmonyKit && drumMidi !== undefined) {
              if (!pad.muted) {
                mpcAudio.scheduleHarmonyNote(track.harmonyKit, drumMidi, time, stepSec, vel, true);
                flashes.push(pad.id);
              }
              continue;
            }
            const stepTune = track.stepTunes?.[layerStep];
            const stepCutoff = track.stepCutoffs?.[layerStep];
            mpcAudio.triggerPad(pad, vel, {
              tuneSemitones: typeof stepTune === 'number' ? stepTune : undefined,
              filterCutoff: typeof stepCutoff === 'number' ? stepCutoff : undefined,
              when: time,
              padLookup: lookupPadById,
            });
            flashes.push(pad.id);
          } else if (track.type === 'chordProg') {
            const stepChord = track.stepChords?.[layerStep];
            if (stepChord && stepChord.notes.length > 0) {
              const voiceKey = `${seq.id}:${track.id}`;
              mpcAudio.cutScheduledVoiceGroup(voiceKey, time);
              const gateSteps = track.stepGates?.[layerStep] ?? getChordGateSteps(track, layerStep);
              const gateSec = Math.max(0.12, stepSec * gateSteps * 0.92);
              const resolvedNotes = Array.from(
                new Set(stepChord.notes.flatMap((n) => resolveMirroredNotes(n, mirrorModeRef.current)))
              );
              const gainScale = resolvedNotes.length > stepChord.notes.length ? 0.56 : 0.72;
              resolvedNotes.forEach((note) => {
                if (track.instrumentPluginId) {
                  mpcAudio.scheduleWamInstrumentNote(
                    `seq:${seq.id}:${track.id}`,
                    track.instrumentPluginId,
                    noteNameToMidi(note),
                    Math.min(1, vel * gainScale),
                    time,
                    gateSec,
                    'synth',
                    0
                  );
                } else {
                  mpcAudio.scheduleSynthNote(note, vel * gainScale, time, gateSec, voiceKey);
                }
              });
              flashes.push(`chords-${stepChord.padIndex}`);
            }
          } else if (track.type === 'synth' && track.synthNotes?.length) {
            const gateSec = Math.max(0.09, stepSec * 1.6);
            const synthVoiceId = `${seq.id}:${track.id}`;
            track.synthNotes.forEach((note) => {
              if (track.instrumentPluginId) {
                mpcAudio.scheduleWamInstrumentNote(
                  `seq:${seq.id}:${track.id}`,
                  track.instrumentPluginId,
                  noteNameToMidi(note),
                  Math.min(1, vel * 0.72),
                  time,
                  gateSec,
                  'synth',
                  0
                );
              } else {
                mpcAudio.scheduleSynthNote(note, vel * 0.72, time, gateSec, synthVoiceId);
              }
            });
          }
        }

        const dueNotes = seq.pianoRollNotes && buildPianoRollStepMap(seq.pianoRollNotes).get(layerStep);
        if (dueNotes) {
          const keygroupPad =
            seq.pianoRollTarget === 'keygroup'
              ? findPadById(seq.pianoRollPadId ?? selectedPadIdRef.current)
              : null;
          const wamInstId = seq.pianoRollTarget === 'wam' ? seq.pianoRollInstrumentId : undefined;
          const voiceId = `${seq.id}:pianoroll`;
          const nextTime = stepPlayTime(gridTime + stepSec, stepIdx + 1, runBpm(), runSwing());
          for (const note of dueNotes) {
            const onset = pianoRollOnsetSec(note.step, time, nextTime - time);
            if (takeToPlay && onset >= takeEndTime) continue;
            const noteName = midiNumberToNoteName(note.midi);
            const gateSec = note.durationSteps * stepSec;
            if (keygroupPad) {
              mpcAudio.scheduleKeygroupNote(
                keygroupPad,
                noteName,
                note.velocity * layerVol,
                onset,
                gateSec,
                voiceId,
                lookupPadById
              );
            } else if (wamInstId) {
              mpcAudio.scheduleWamInstrumentNote(
                `pianoroll:${seq.id}`,
                wamInstId,
                note.midi,
                Math.min(1, note.velocity * layerVol),
                onset,
                gateSec,
                'synth',
                0
              );
            } else if (note.harmonyInstrument) {
              mpcAudio.scheduleHarmonyNote(note.harmonyInstrument, note.midi, onset, gateSec, note.velocity * layerVol);
            } else {
              mpcAudio.scheduleSynthNote(noteName, note.velocity * 0.72 * layerVol, onset, gateSec, voiceId);
            }
          }
          if (keygroupPad && !keygroupPad.muted) flashes.push(keygroupPad.id);
        }
      }
    };

    // The sequences that sound right now: the song block's stack in Song Mode,
    // otherwise the sequence being edited plus any live layers.
    const getPlayingStack = () => {
      const seqs = sequencesRef.current;
      if (inSongMode()) {
        const blocks = songBlocksRef.current;
        const blk = blocks[songBlockIdx % blocks.length];
        const stack = resolveLayerStack(blk.seqId, blk.layers, seqs);
        if (stack.length > 0) return stack;
      }
      const active = seqs[inSongMode() ? songSeqIdx : activeSeqIndexRef.current];
      return resolveLayerStack(active?.id, liveLayersRef.current, seqs);
    };

    const advanceSongPass = (time: number) => {
      if (!inSongMode()) return;
      const blocks = songBlocksRef.current;
      const curBlockIdx = songBlockIdx % blocks.length;
      const curBlock = blocks[curBlockIdx];
      const nextRep = songRepeat + 1;
      if (nextRep < Math.max(1, curBlock.repeats)) {
        songRepeat = nextRep;
        queueUi(time, () => setActiveSongRepeat(nextRep));
      } else {
        const nextBlockIdx = (curBlockIdx + 1) % blocks.length;
        songBlockIdx = nextBlockIdx;
        songRepeat = 0;
        const targetSeqIdx = sequencesRef.current.findIndex((s) => s.id === blocks[nextBlockIdx].seqId);
        if (targetSeqIdx >= 0) songSeqIdx = targetSeqIdx;
        queueUi(time, () => {
          setActiveSongBlockIndex(nextBlockIdx);
          setActiveSongRepeat(0);
          if (targetSeqIdx >= 0) setActiveSeqIndex(targetSeqIdx);
        });
      }
    };

    /**
     * Schedules everything on one step at audio time `time`; returns the next step index.
     * Supports Pattern, Song, branching Flow (with live scene launches & route capture), and Take replay.
     */
    const scheduleStep = (time: number, silent = false): number => {
      if (runFinished) return stepIdx;

      // ── 1. FLOW PLAYBACK ──
      if (sourceNow === 'flow') {
        const arr = flowArrangementRef.current;
        const curState = flowStateRef.current;
        if (!arr || !curState || curState.ended) {
          runFinished = true;
          queueUi(gridTime, () => {
            finalizeActiveTakeCapture();
            flowStateRef.current = null;
            setFlowRuntime(null);
            setIsPlaying(false);
          });
          return stepIdx;
        }

        const stepRes = advanceOneFlowStep(curState, arr, sequencesRef.current);
        if (!stepRes) {
          runFinished = true;
          liveTakeLastTickRef.current = curState.globalTick;
          queueUi(gridTime, () => {
            finalizeActiveTakeCapture();
            flowStateRef.current = null;
            setFlowRuntime(null);
            setIsPlaying(false);
          });
          return stepIdx;
        }
        flowStateRef.current = stepRes.nextState;
        const active = stepRes.activeState;
        flowClockRef.current = { gridTime, tick: active.globalTick, stepSec: stepDurationSec(runBpm()) };

        // Record transition span entry into active Take Capture buffer when entering a new section
        const enteredNewSection =
          stepRes.sectionChanged ||
          (lastFlowSpanNodeId !== null &&
            (active.currentNodeId !== lastFlowSpanNodeId || active.localStep < lastFlowSpanLocalStep));
        if (enteredNewSection && liveTakeBufferRef.current) {
          const enteredScene = findScene(arr, active.currentSceneId);
          if (enteredScene) {
            recordTakeSpanEntry(liveTakeBufferRef.current, {
              scene: enteredScene,
              nodeId: active.currentNodeId,
              startTick: active.globalTick,
              sourceOffsetTicks: 0,
              reason: stepRes.enteredReason ?? (active.hold ? 'holdRepeat' : 'defaultExit'),
            });
          }
        }
        lastFlowSpanNodeId = active.currentNodeId;
        lastFlowSpanLocalStep = active.localStep;
        liveTakeLastTickRef.current = active.globalTick + TICKS_PER_SIXTEENTH;

        const flashes: string[] = [];
        const scene = findScene(arr, active.currentSceneId);
        let audibleLocalStep = active.localStep;
        if (!silent && scene) {
          const blkRes = getSceneBlockAtStep(scene, active.localStep, sequencesRef.current);
          if (blkRes) {
            audibleLocalStep = blkRes.stackStep;
            triggerStackAudioAtStep(blkRes.stack, blkRes.stackStep, time, undefined, flashes);
          }
        }

        const audibleStateSnapshot: FlowRuntimeState = {
          ...stepRes.nextState,
          currentNodeId: active.currentNodeId,
          currentSceneId: active.currentSceneId,
          localStep: active.localStep,
          globalTick: active.globalTick,
        };
        const globalStepNum = Math.floor(active.globalTick / TICKS_PER_SIXTEENTH);
        queueUi(time, () => {
          setFlowRuntime(audibleStateSnapshot);
          setCurrentStep(globalStepNum);
          setTimelinePlayheadTick(active.globalTick);
          currentStepRef.current = audibleLocalStep;
          flashes.forEach((id) => flashPadVisual(id));
        });

        if (stepRes.nextState.ended) {
          runFinished = true;
          liveTakeLastTickRef.current = stepRes.nextState.globalTick;
          queueUi(gridTime + stepDurationSec(runBpm()), () => {
            finalizeActiveTakeCapture();
            flowStateRef.current = null;
            setFlowRuntime(null);
            setIsPlaying(false);
          });
        }

        return stepIdx + 1;
      }

      // ── 2. PERFORMANCE TAKE REPLAY ──
      if (sourceNow === 'take') {
        if (takeCursor >= takeSteps.length) {
          runFinished = true;
          queueUi(takeEndTime, () => {
            setIsPlaying(false);
          });
          return stepIdx;
        }
        const tStep = takeSteps[takeCursor];
        takeCursor += 1;
        const flashes: string[] = [];
        if (!silent && time < takeEndTime) {
          triggerStackAudioAtStep(tStep.stack, tStep.stackStep, time, undefined, flashes);
        }
        const elapsedTicks = tStep.globalTick - (takeToPlay?.startTick ?? 0);
        const gStep = Math.floor(elapsedTicks / TICKS_PER_SIXTEENTH);
        if (time < takeEndTime) queueUi(time, () => {
          setTakePlayheadTick(tStep.globalTick);
          setTimelinePlayheadTick(elapsedTicks);
          setCurrentStep(gStep);
          currentStepRef.current = tStep.stackStep;
          flashes.forEach((id) => flashPadVisual(id));
        });
        if (takeCursor >= takeSteps.length) {
          runFinished = true;
          queueUi(takeEndTime, () => {
            setIsPlaying(false);
          });
        }
        return stepIdx + 1;
      }

      // ── 3. PATTERN & LINEAR SONG PLAYBACK (LEGACY PRESERVED) ──
      if (pendingSongAdvance) {
        pendingSongAdvance = false;
        advanceSongPass(time);
      }
      const stack = getPlayingStack();
      const stackSteps = getStackLengthSteps(stack);
      if (stepIdx >= stackSteps) stepIdx = 0;

      const seqIdxNow = inSongMode() ? songSeqIdx : activeSeqIndexRef.current;
      const activeSeq = sequencesRef.current[seqIdxNow];
      const activeLocal = activeSeq ? getLayerStepIndex(stepIdx, activeSeq) : stepIdx;
      const thisStack = stepIdx;
      recordTimelineRef.current.push({ time, localStep: activeLocal });
      const flashes: string[] = [];

      // A take armed for "next bar" begins at the first downbeat scheduled after capture started
      const recClock = masterRecClockRef.current;
      if (!silent && recClock && recClock.waitForBar && recClock.barTime === null && thisStack % 16 === 0 && time > recClock.start) {
        recClock.barTime = time;
        recClock.waitForBar = false;
        queueUi(time, () => setMasterRecArmed(false));
      }

      if (silent) {
        let nextSilent = stepIdx + 1;
        if (nextSilent >= stackSteps) {
          nextSilent = 0;
          pendingSongAdvance = true;
        }
        return nextSilent;
      }

      triggerStackAudioAtStep(stack, stepIdx, time, activeSeq, flashes);

      queueUi(time, () => {
        stackStepRef.current = thisStack;
        setStackStep(thisStack);
        setCurrentStep(activeLocal);
        currentStepRef.current = activeLocal;
        flashes.forEach((id) => flashPadVisual(id));
      });

      let nextStep = stepIdx + 1;
      if (nextStep >= stackSteps) {
        nextStep = 0;
        // Move to the next pass/block when the next step actually sounds,
        // so the playhead never pairs this pass's last step with the next pass.
        pendingSongAdvance = true;
        // Each completed recording pass becomes one undo step
        queueUi(time, () => commitRecordPassRef.current());
      }
      return nextStep;
    };

    const tick = () => {
      if (cancelled || runFinished) return;
      const now = ctx.currentTime;
      while (countInNext < countInTotal) {
        const beat = countInNext;
        const beatTime = countInStart + beat * countInBeatSec;
        if (!isDue(beatTime, now)) break;
        if (beatTime >= now - 0.03) mpcAudio.triggerMetronomeClick(isCountInAccentBeat(beat), beatTime);
        queueUi(beatTime, () => setCountInBeat(beat));
        countInNext += 1;
      }
      // Count-in ends on the audio clock inside the scheduler tick (rAF stalls in background tabs)
      if (countInTotal > 0 && countingInRef.current && countInNext >= countInTotal && now >= countInEnd) {
        countingInRef.current = false;
        setCountInBeat(null);
      }
      const stepSec = stepDurationSec(runBpm());
      // Page slept for a long time (background tab): jump whole steps so the groove keeps its phase.
      if (gridTime < now - 2) {
        let skip = Math.floor((now - gridTime) / stepSec);
        gridTime += skip * stepSec;
        // Walk the skipped steps silently so loop wraps and song blocks advance as they would have
        skip = Math.min(skip, 20000);
        for (let i = 0; i < skip && !runFinished; i++) stepIdx = scheduleStep(gridTime, true);
      }
      while (!runFinished && isDue(gridTime, now)) {
        const playAt = stepPlayTime(gridTime, stepIdx, runBpm(), runSwing());
        // A step that is already late (the page was blocked) is skipped, not played out of time
        stepIdx = scheduleStep(playAt, playAt < now - 0.03);
        gridTime += stepDurationSec(runBpm());
      }
      recordTimelineRef.current = pruneTimeline(recordTimelineRef.current, now);
    };

    recordTimelineRef.current = [];
    tick();
    seqTimerRef.current = window.setInterval(tick, SCHEDULER_TICK_MS);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      if (seqTimerRef.current !== null) {
        window.clearInterval(seqTimerRef.current);
        seqTimerRef.current = null;
      }
      recordTimelineRef.current = [];
      // Let audio tails decay cleanly when a Flow or Take ended naturally
      if (!runFinished) {
        mpcAudio.cancelScheduledNotes();
      }
      releaseActiveSeqChord();
      if (countInTotal > 0) {
        countingInRef.current = false;
        setCountInBeat(null);
      }
    };
  }, [isPlaying, transportRun, ensureAudioReady, finalizeActiveTakeCapture, findPadById, lookupPadById, flashPadVisual, releaseActiveSeqChord]);

  // Stopping the transport ends the recording pass
  useEffect(() => {
    if (!isPlaying) commitRecordPassRef.current();
  }, [isPlaying]);

  // -------------------------
  // CHOP FLIP LIVE ARRANGER LOOP
  // -------------------------
  const stopChopFlip = useCallback(() => {
    setIsFlipPlaying(false);
    setPlayingFlipSlotIndex(-1);
    if (chopFlipTimerRef.current !== null) {
      window.clearInterval(chopFlipTimerRef.current);
      chopFlipTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!isFlipPlaying) {
      if (chopFlipTimerRef.current !== null) {
        window.clearInterval(chopFlipTimerRef.current);
        chopFlipTimerRef.current = null;
      }
      setPlayingFlipSlotIndex(-1);
      return;
    }

    ensureAudioReady();
    const ctx = mpcAudio.ctx;
    if (!ctx) return;

    let cancelled = false;
    let slotIdx = 0;
    let gridTime = ctx.currentTime + START_OFFSET_SEC;
    const uiTimers = new Set<number>();
    const atSoundTime = (time: number, run: () => void) => {
      const id = window.setTimeout(() => {
        uiTimers.delete(id);
        if (!cancelled) run();
      }, Math.max(0, (time - ctx.currentTime) * 1000));
      uiTimers.add(id);
    };

    // Schedules one slot at audio time `gridTime` (plus swing); returns its length in seconds.
    const scheduleSlot = (): number | null => {
      const slots = chopFlipSlotsRef.current;
      const slices = chopFlipSlicesRef.current;
      if (!slots.length || !slices.length) return null;

      const safeIdx = slotIdx % slots.length;
      const stepsPerSlot = Math.max(1, Math.floor(16 / slots.length));
      const playAt = stepPlayTime(gridTime, safeIdx * stepsPerSlot, bpmRef.current, swingRef.current);

      const slot = slots[safeIdx];
      const pad = findPadById(selectedPadIdRef.current);
      let flashId: string | null = null;
      if (slot && !slot.muted && pad) {
        const slice = slices[slot.sliceIndex % slices.length];
        if (slice) {
          const velocity = safeIdx % 4 === 0 ? 0.95 : 0.85;
          mpcAudio.triggerPad(pad, velocity, {
            startNorm: slice.startNorm,
            endNorm: slice.endNorm,
            reverse: slot.reverse !== pad.reverse,
            tuneSemitones: pad.tune + slot.pitch,
            chokeGroupOverride: 9,
            when: playAt,
            padLookup: lookupPadById,
          });
          flashId = pad.id;
        }
      }
      atSoundTime(playAt, () => {
        setPlayingFlipSlotIndex(safeIdx);
        if (flashId) flashPadVisual(flashId);
      });

      slotIdx = (safeIdx + 1) % slots.length;
      return stepDurationSec(bpmRef.current) * stepsPerSlot;
    };

    const tick = () => {
      if (cancelled) return;
      const now = ctx.currentTime;
      const slotSec = stepDurationSec(bpmRef.current);
      if (gridTime < now - 0.25) gridTime += Math.ceil((now - gridTime) / slotSec) * slotSec;
      while (isDue(gridTime, now)) {
        const len = scheduleSlot();
        if (len === null) {
          setIsFlipPlaying(false);
          return;
        }
        gridTime += len;
      }
    };

    tick();
    chopFlipTimerRef.current = window.setInterval(tick, SCHEDULER_TICK_MS);

    return () => {
      cancelled = true;
      uiTimers.forEach((id) => window.clearTimeout(id));
      if (chopFlipTimerRef.current !== null) {
        window.clearInterval(chopFlipTimerRef.current);
        chopFlipTimerRef.current = null;
      }
      setPlayingFlipSlotIndex(-1);
    };
  }, [isFlipPlaying, ensureAudioReady, findPadById, flashPadVisual]);

  // -------------------------
  // LYDIAN LATCH & ARPEGGIATOR ENGINE
  // -------------------------
  const clearLydian = useCallback(() => {
    if (lydianStepTimerRef.current !== null) {
      window.clearTimeout(lydianStepTimerRef.current);
      lydianStepTimerRef.current = null;
    }
    if (lydianReleaseTimerRef.current !== null) {
      window.clearTimeout(lydianReleaseTimerRef.current);
      lydianReleaseTimerRef.current = null;
    }
    lydianNotesRef.current.forEach((n) => triggerNoteOff(n));
    lydianNotesRef.current = [];
  }, [triggerNoteOff]);

  const scheduleLydianTick = useCallback(() => {
    const st = lydianStateRef.current;
    if (!st.latched) return;

    clearLydian();

    if (st.arpOn) {
      const { stepMs, stepsPerBar } = getArpTiming(bpmRef.current, st.rate);
      if (st.arpBarStep === 0) {
        const chord = LYDIAN_PROGRESSION[st.chordIdx % LYDIAN_PROGRESSION.length];
        setLydianChordName(chord.name);
        st.chordIdx = (st.chordIdx + 1) % LYDIAN_PROGRESSION.length;
        st.arpCursor = 0;
      }
      const activeChord =
        LYDIAN_PROGRESSION[(st.chordIdx - 1 + LYDIAN_PROGRESSION.length) % LYDIAN_PROGRESSION.length];
      const pool = getArpPoolForChord(activeChord.notes, st.octaves);
      const note = pickArpNote(pool, st.arpCursor, st.pattern);
      const gateMs = Math.max(70, Math.round(stepMs * 0.78));

      lydianNotesRef.current = [note];
      triggerNoteOn(note, st.arpBarStep % 4 === 0 ? 0.84 : 0.66);

      lydianReleaseTimerRef.current = window.setTimeout(() => {
        lydianNotesRef.current.forEach((n) => triggerNoteOff(n));
        lydianNotesRef.current = [];
      }, gateMs);

      st.arpCursor += 1;
      st.arpBarStep = (st.arpBarStep + 1) % stepsPerBar;
      lydianStepTimerRef.current = window.setTimeout(scheduleLydianTick, stepMs);
    } else {
      const chord = LYDIAN_PROGRESSION[st.chordIdx % LYDIAN_PROGRESSION.length];
      setLydianChordName(chord.name);
      st.chordIdx = (st.chordIdx + 1) % LYDIAN_PROGRESSION.length;

      const barMs = Math.round((60000 / Math.max(50, bpmRef.current)) * 4);
      const holdMs = Math.max(300, barMs - 200);

      lydianNotesRef.current = chord.notes.slice();
      chord.notes.forEach((n, idx) => {
        window.setTimeout(() => {
          if (lydianStateRef.current.latched && !lydianStateRef.current.arpOn) {
            triggerNoteOn(n, 0.72);
          }
        }, idx * 32);
      });

      lydianReleaseTimerRef.current = window.setTimeout(() => {
        lydianNotesRef.current.forEach((n) => triggerNoteOff(n));
        lydianNotesRef.current = [];
      }, holdMs);

      lydianStepTimerRef.current = window.setTimeout(scheduleLydianTick, barMs);
    }
  }, [clearLydian, triggerNoteOff, triggerNoteOn]);

  const handleToggleLydianLatch = useCallback(() => {
    ensureAudioReady();
    if (isLydianLatched) {
      lydianStateRef.current.latched = false;
      setIsLydianLatched(false);
      clearLydian();
      notify('Lydian latch stopped.', 'info');
    } else {
      lydianStateRef.current.latched = true;
      lydianStateRef.current.chordIdx = 0;
      lydianStateRef.current.arpBarStep = 0;
      lydianStateRef.current.arpCursor = 0;
      setIsLydianLatched(true);
      scheduleLydianTick();
      notify('C Lydian chord latch started.', 'success');
    }
  }, [clearLydian, ensureAudioReady, isLydianLatched, notify, scheduleLydianTick]);

  const handleToggleLydianArp = useCallback(() => {
    ensureAudioReady();
    const nextArp = !isLydianArpOn;
    lydianStateRef.current.arpOn = nextArp;
    setIsLydianArpOn(nextArp);

    if (!isLydianLatched && nextArp) {
      lydianStateRef.current.latched = true;
      lydianStateRef.current.chordIdx = 0;
      lydianStateRef.current.arpBarStep = 0;
      lydianStateRef.current.arpCursor = 0;
      setIsLydianLatched(true);
      scheduleLydianTick();
      notify('Lydian arpeggiator started.', 'success');
    } else if (isLydianLatched) {
      lydianStateRef.current.arpBarStep = 0;
      lydianStateRef.current.arpCursor = 0;
      scheduleLydianTick();
      notify(nextArp ? 'Switched to Lydian arpeggiator.' : 'Switched to sustained chords.', 'info');
    }
  }, [ensureAudioReady, isLydianArpOn, isLydianLatched, notify, scheduleLydianTick]);

  // -------------------------
  // 12-RAY AUM PULSE ACCELERATOR
  // -------------------------
  const stopAum = useCallback((silent = false) => {
    aumRunningRef.current = false;
    if (aumTimerRef.current !== null) {
      window.clearTimeout(aumTimerRef.current);
      aumTimerRef.current = null;
    }
    mpcAudio.stopAumDrone(false);
    setAumPhase('idle');
    setAumActiveRay(-1);
    if (!silent) notify('AUM harmonic drone stopped.', 'info');
  }, [notify]);

  const handleToggleAum = useCallback(() => {
    ensureAudioReady();
    if (aumRunningRef.current) {
      stopAum(false);
      return;
    }

    aumRunningRef.current = true;
    aumStepMsRef.current = 320;
    aumRayRef.current = 0;
    aumRingRef.current = 0;
    setAumPhase('pulse');
    notify('12-Ray AUM pulse accelerating into D-axis fusion.', 'info');

    const step = () => {
      if (!aumRunningRef.current) return;
      const rayA = aumRayRef.current % 12;
      const rayB = (12 - rayA) % 12;
      const oct = Math.min(6, baseOctave + (aumRingRef.current % 3));
      const noteA = `${TORUS_FIFTHS_ORDER[rayA]}${oct}`;
      const noteB = `${TORUS_FIFTHS_ORDER[rayB]}${oct}`;

      setAumActiveRay(rayA);
      const ms = aumStepMsRef.current;
      triggerNoteOn(noteA, 0.62, true);
      if (noteB !== noteA) triggerNoteOn(noteB, 0.52, true);

      window.setTimeout(() => {
        triggerNoteOff(noteA);
        if (noteB !== noteA) triggerNoteOff(noteB);
      }, Math.max(45, Math.round(ms * 0.8)));

      aumRayRef.current = (aumRayRef.current + 1) % 12;
      if (aumRayRef.current === 0) aumRingRef.current = (aumRingRef.current + 1) % 3;

      aumStepMsRef.current = ms * 0.935;
      if (aumStepMsRef.current <= 52) {
        setAumPhase('drone');
        mpcAudio.startAumDrone();
        notify('12 rays fused into D-axis AUM harmonic drone.', 'success');
        return;
      }

      aumTimerRef.current = window.setTimeout(step, Math.round(aumStepMsRef.current));
    };

    step();
  }, [baseOctave, ensureAudioReady, notify, stopAum, triggerNoteOff, triggerNoteOn]);

  // -------------------------
  // PANIC / ALL NOTES OFF
  // -------------------------
  /** Stops transport, chop flip, note repeat, Lydian latch/arp, AUM and every sounding voice. */
  const haltAllPlayback = useCallback(() => {
    stopStudio.current?.();
    if (isAudioRecordingRef.current) {
      isAudioRecordingRef.current = false;
      audioRecordingTrackIdRef.current = null;
      setIsAudioRecording(false);
      setAudioRecordingTrackId(null);
      mpcAudio.cancelTimelineAudioRecording();
    }
    polyDriverRef.current?.stop();
    polyMidiPanic();
    setPolyPlaying(false);
    setPolyPlayheads({});
    stopSequencer();
    stopChopFlip();
    lydianStateRef.current.latched = false;
    setIsLydianLatched(false);
    clearLydian();
    stopAum(true);
    mpcAudio.stopAumDrone(true);
    for (const id of noteRepeatTimersRef.current.values()) {
      window.clearInterval(id);
    }
    noteRepeatTimersRef.current.clear();
    sourceNoteMapRef.current.clear();
    activeChordPadRef.current.clear();
    midiPanicRef.current();
    mpcAudio.stopAll();
    resetLiveLoops();
    circleLooper.stopAllCircles(true);
    setActiveNotes(new Set());
  }, [circleLooper.stopAllCircles, clearLydian, resetLiveLoops, stopAum, stopChopFlip, stopSequencer]);

  const handlePanic = useCallback(() => {
    haltAllPlayback();
    notify('All voices and transport stopped.', 'info');
  }, [haltAllPlayback, notify]);

  // -------------------------
  // TRANSPORT: PLAY / RECORD / OVERDUB WITH COUNT-IN
  // -------------------------
  /** Starts from bar 1; the scheduler plays the count-in first when one is selected. */
  const startTransportWithCountIn = useCallback(() => {
    countInPendingRef.current = countInBarsRef.current;
    stackStepRef.current = 0;
    currentStepRef.current = 0;
    setStackStep(0);
    setCurrentStep(0);
    setIsPlaying(true);
  }, []);

  const handleTogglePlay = useCallback(() => {
    ensureAudioReady();
    if (playbackSourceRef.current === 'timeline' && timelineSessionRef.current) {
      handlePlayPauseTimeline();
      return;
    }
    if (countingInRef.current || (isPlayingRef.current && playbackSourceRef.current === 'flow')) {
      stopSequencer();
      return;
    }
    setIsPlaying((p) => !p);
  }, [ensureAudioReady, handlePlayPauseTimeline, stopSequencer]);

  const handleToggleRecord = useCallback(() => {
    ensureAudioReady();
    if (countingInRef.current) {
      stopSequencer();
      return;
    }
    const next = !isRecordingRef.current;
    setIsRecording(next);
    if (!next) {
      commitRecordPass();
      return;
    }
    if (!isPlayingRef.current) {
      if (countInBarsRef.current > 0) startTransportWithCountIn();
      else setIsPlaying(true);
    }
  }, [commitRecordPass, ensureAudioReady, startTransportWithCountIn, stopSequencer]);

  const handleToggleOverdub = useCallback(() => {
    ensureAudioReady();
    const next = !isOverdubRef.current;
    setIsOverdub(next);
    if (!next) {
      commitRecordPass();
      return;
    }
    if (!isPlayingRef.current && countInBarsRef.current > 0) startTransportWithCountIn();
  }, [commitRecordPass, ensureAudioReady, startTransportWithCountIn]);

  // -------------------------
  // PROJECT PERSISTENCE: RESTORE, AUTOSAVE, .mpc.json, NEW PROJECT
  // -------------------------
  const saveTimerRef = useRef<number | null>(null);
  const saveInFlightRef = useRef<Promise<void> | null>(null);
  const saveQueuedRef = useRef(false);
  const storageOffRef = useRef(false);
  const restoreDoneRef = useRef(false);
  // Startup restore could not read the stored project: never autosave over it this session
  const autosaveBlockedRef = useRef(false);
  const skipNextAutosaveRef = useRef(false);
  const [projectAudioRev, setProjectAudioRev] = useState(0);

  // The transport tempo/swing belong to the active sequence: keep it in step so saves restore them
  useEffect(() => {
    const seqs = sequencesRef.current;
    const idx = activeSeqIndexRef.current;
    const seq = seqs[idx];
    if (!seq || (seq.bpm === bpm && seq.swing === swing)) return;
    const nextSeqs = seqs.map((s, i) => (i === idx ? { ...s, bpm, swing } : s));
    sequencesRef.current = nextSeqs;
    setSequences(nextSeqs);
  }, [bpm, swing]);

  const buildProjectState = useCallback((): ProjectStateWithoutAudio => {
    const activeIdx = activeSeqIndexRef.current;
    const seqs = sequencesRef.current.map((s, i) =>
      i === activeIdx && (s.bpm !== bpmRef.current || s.swing !== swingRef.current)
        ? { ...s, bpm: bpmRef.current, swing: swingRef.current }
        : s
    );
    return {
      name: projectNameRef.current,
      padBanks: padBanksRef.current,
      sequences: seqs,
      activeSequenceId: (seqs[activeIdx] ?? seqs[0])?.id ?? '',
      songBlocks: songBlocksRef.current,
      liveLayers: liveLayersRef.current,
      patch: patchRef.current,
      mixer: { ...mixerRef.current },
      flowArrangement: flowArrangementRef.current ?? undefined,
      takes: takesRef.current.length > 0 ? takesRef.current : undefined,
      timelineSession: timelineSessionRef.current ?? undefined,
      automationLanes: automationLanesRef.current.length > 0 ? automationLanesRef.current : undefined,
      submixMix: { ...submixMixRef.current },
      padFxScope: padFxScopeRef.current,
      polyBank: polyBankRef.current,
      orbitPatch: orbitPatchRef.current,
      layerSetup: layerSetupRef.current,
      ...(Object.keys(pluginChainsRef.current).length > 0 ? { pluginChains: { ...pluginChainsRef.current } } : {}),
      ...(Object.keys(instrumentPluginStatesRef.current).length > 0
        ? { instrumentPluginStates: { ...instrumentPluginStatesRef.current } }
        : {}),
      ...(activePadFxStateRef.current
        ? { activePadFx: { ...activePadFxStateRef.current } }
        : extractLegacyPadFxState(pluginChainsRef.current.pad ?? [])
          ? { activePadFx: extractLegacyPadFxState(pluginChainsRef.current.pad ?? [])! }
          : {}),
      ...(padFxPluginsRef.current.some((p) => !p.builtIn)
        ? {
            communityFxPlugins: padFxPluginsRef.current
              .filter((p) => !p.builtIn)
              .map((p) => ({
                id: p.id,
                name: p.name,
                author: p.author,
                sourceCode: communityFxSourcesRef.current.get(p.id) ?? p.sourceCode,
              })),
          }
        : {}),
      // A lone, unrenamed program is just the pad banks: only store programs once they carry information
      ...(drumProgramsRef.current.length > 1 || drumProgramsRef.current[0]?.name !== 'Program 1'
        ? {
            drumPrograms: drumProgramsRef.current.map((p) =>
              p.id === activeProgramIdRef.current ? { ...p, padBanks: padBanksRef.current } : p
            ),
            activeProgramId: activeProgramIdRef.current,
          }
        : {}),
    };
  }, []);

  const flushSaveRef = useRef<() => Promise<void>>(async () => {});
  flushSaveRef.current = async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!restoreDoneRef.current || autosaveBlockedRef.current) return;
    if (saveInFlightRef.current) {
      saveQueuedRef.current = true;
      return saveInFlightRef.current;
    }
    const run = (async () => {
      setSaveStatus('saving');
      let ok = false;
      try {
        const state = buildProjectState();
        const result = await saveProjectToStorage({
          ...state,
          ...collectInactiveProgramAudio(state, programBufferSnapshotsRef.current),
          padAudio: collectPadAudioSources(state.padBanks),
          timelineAudio: collectTimelineAudioSources(state.timelineSession),
        });
        ok = result.ok;
        if (!result.ok) console.warn('[autosave]', result.reason);
      } catch (err) {
        console.warn('[autosave] failed', err);
      }
      storageOffRef.current = !ok;
      const moreChanges = saveTimerRef.current !== null || saveQueuedRef.current;
      setSaveStatus(!ok ? 'local-off' : moreChanges ? 'unsaved' : 'saved');
    })();
    saveInFlightRef.current = run;
    try {
      await run;
    } finally {
      saveInFlightRef.current = null;
      if (saveQueuedRef.current) {
        saveQueuedRef.current = false;
        void flushSaveRef.current().catch(() => {});
      }
    }
  };

  /** Replaces the whole live project (startup restore, .mpc.json load, New Project). */
  const applyProject = useCallback(
    (project: MpcProjectV1, audio: Record<string, DecodedAudio>) => {
      haltAllPlayback();
      // A take still running belongs to the project being replaced: drop it so it can't land on the new project's pad.
      fm1Host.cancelRecording();
      dx7Host.cancelRecording();
      projectGenerationRef.current += 1;
      mpcAudio.resetPadBuffers();
      mpcAudio.clearTimelineAudioBuffers();
      // One AudioBuffer per audioId, shared by every pad that references it
      const built = new Map<string, AudioBuffer>();
      for (const [padId, audioId] of Object.entries(project.padAudioRefs)) {
        const decoded = audio[audioId];
        if (!decoded) continue;
        const shared = built.get(audioId);
        if (shared) {
          mpcAudio.setPadBuffer(padId, shared);
          continue;
        }
        const buffer = mpcAudio.setPadBufferFromPcm(padId, decoded);
        if (buffer) {
          bufferAudioIds.set(buffer, audioId);
          built.set(audioId, buffer);
        } else {
          // Kept as pending PCM until audio unlocks; saving before then reuses the same audioId
          bufferAudioIds.set(decoded, audioId);
        }
      }
      // Hydrate all recorded/imported Audio Track take lanes referenced by timelineSession
      for (const audioId of collectReferencedTimelineAudioIds(project.timelineSession)) {
        const decoded = audio[audioId];
        if (decoded) {
          mpcAudio.setTimelineAudioFromPcm(audioId, decoded);
        }
      }

      const seqs = project.sequences;
      const found = seqs.findIndex((s) => s.id === project.activeSequenceId);
      const seqIdx = found >= 0 ? found : 0;
      padBanksRef.current = project.padBanks;
      // Drum programs: the active slot always mirrors the project's live pad banks.
      // Inactive programs get buffer snapshots from their own stored sample refs (PCM stays pending
      // until an AudioContext exists; `restorePadBuffers` hydrates it when the program is selected).
      programBufferSnapshotsRef.current.clear();
      const loadedPrograms = project.drumPrograms ?? [];
      const loadedActiveId = loadedPrograms.some((p) => p.id === project.activeProgramId)
        ? (project.activeProgramId as string)
        : loadedPrograms[0]?.id;
      for (const slot of loadedPrograms) {
        if (slot.id === loadedActiveId || !slot.padAudioRefs) continue;
        const pendingPcm = new Map<string, DecodedAudio>();
        for (const [padId, audioId] of Object.entries(slot.padAudioRefs)) {
          const decoded = audio[audioId];
          if (!decoded) continue;
          // Pads sharing an audioId share one decoded object, hence one identity on save
          bufferAudioIds.set(decoded, audioId);
          pendingPcm.set(padId, decoded);
        }
        if (pendingPcm.size > 0) programBufferSnapshotsRef.current.set(slot.id, { buffers: new Map(), pendingPcm });
      }
      const nextPrograms: DrumProgramSlot[] =
        loadedPrograms.length > 0 && loadedActiveId
          ? loadedPrograms.map((p) => {
              if (p.id !== loadedActiveId) return p;
              const { padAudioRefs: _live, ...live } = p;
              return { ...live, padBanks: project.padBanks };
            })
          : [createDefaultProgramSlot(project.padBanks, 'Program 1')];
      const nextActiveId = loadedPrograms.length > 0 && loadedActiveId ? loadedActiveId : nextPrograms[0].id;
      drumProgramsRef.current = nextPrograms;
      activeProgramIdRef.current = nextActiveId;
      setDrumPrograms(nextPrograms);
      setActiveProgramId(nextActiveId);
      sequencesRef.current = seqs;
      activeSeqIndexRef.current = seqIdx;
      setPadBanks(project.padBanks);
      resetLiveLoops(project.padBanks);
      setSequences(seqs);
      setActiveSeqIndex(seqIdx);
      setBpm(seqs[seqIdx].bpm);
      setSwing(seqs[seqIdx].swing);
      setCurrentStep(0);
      setChordStepCursor(0);
      chordStepCursorRef.current = 0;
      setSongBlocks(project.songBlocks);
      setActiveSongBlockIndex(0);
      setActiveSongRepeat(0);
      setLiveLayers(project.liveLayers);
      setPatch(project.patch);
      mpcAudio.applyPatch(project.patch);
      const m = project.mixer;
      setDrumVolume(m.drumVolume);
      setSynthVolume(m.synthVolume);
      setMasterVolume(m.masterVolume);
      setDrumMuted(m.drumMuted);
      setSynthMuted(m.synthMuted);
      mpcAudio.setBusMix(m);
      // Submix buses: restore the saved levels; projects without them start at unity
      const sm = project.submixMix;
      setSub1Volume(sm?.sub1Volume ?? 1);
      setSub2Volume(sm?.sub2Volume ?? 1);
      setSub1Muted(sm?.sub1Muted ?? false);
      setSub2Muted(sm?.sub2Muted ?? false);
      mpcAudio.resetLayerCycles();
      mpcAudio.resetPerformFx();
      setPerformFx({ ...EMPTY_PERFORM_FX });
      setEraseToggled(false);
      setProjectName(project.name);
      flowArrangementRef.current = project.flowArrangement ?? null;
      setFlowArrangement(project.flowArrangement ?? null);
      const loadedTakes = project.takes ?? [];
      takesRef.current = loadedTakes;
      setTakes(loadedTakes);
      setSelectedTakeId(loadedTakes[loadedTakes.length - 1]?.id ?? null);
      setTakeConvertNotice(null);
      timelineSessionRef.current = project.timelineSession ?? null;
      setTimelineSession(project.timelineSession ?? null);
      setTimelinePlayheadTick(0);
      automationLanesRef.current = project.automationLanes ?? [];
      setAutomationLanes(project.automationLanes ?? []);
      playbackSourceRef.current = project.flowArrangement?.enabled ? 'flow' : 'pattern';
      setPlaybackSource(project.flowArrangement?.enabled ? 'flow' : 'pattern');
      restorePadFxFromProject(project);
      setBufferRevision((r) => r + 1);
    },
    [haltAllPlayback, resetLiveLoops, restorePadFxFromProject]
  );

  const handleLoadNightLine = useCallback(() => {
    const snap = createNightLineProjectSnapshot({ includeFlow: true });
    let initialTimeline: TimelineSession | undefined;
    if (snap.flowArrangement) {
      const compiled = compileFlowPlan(snap.flowArrangement, snap.sequences);
      if (compiled.ok) {
        initialTimeline = createTimelineFromSpans({
          name: 'Night Line · 64-Bar Arrangement',
          sourceType: 'plan',
          bpm: 96,
          swing: 54,
          spans: compiled.spans,
          scenes: snap.flowArrangement.scenes,
          sequences: snap.sequences,
        });
      }
    }
    const serialized = serializeProject({ ...snap, timelineSession: initialTimeline }, { includeAudio: false });
    projectEpochRef.current += 1;
    applyProject(serialized, {});
    resetHistory();
    notify('Loaded Night Line (64 bars · 7 scenes · 4 multitrack stems · 96 BPM).', 'success');
  }, [applyProject, notify, resetHistory]);

  const handleGenerateFullSongTemplate = useCallback(
    (options: FullSongTemplateOptions) => {
      const bundle = generateFullSongTemplate(options);
      const serialized = serializeProject(bundle.snapshot, { includeAudio: false });
      projectEpochRef.current += 1;
      applyProject(serialized, {});
      resetHistory();
      setActiveScreen('sequencer');
      setSequencerSubViewRequest({ view: 'flow', nonce: Date.now() });
      notify(bundle.summary, 'success');
    },
    [applyProject, notify, resetHistory]
  );

  const handleLoadFullSongDemo = useCallback(
    (openFlow = false) => {
      const demo = createFullSongDemo();
      const serialized = serializeProject(demo.snapshot, { includeAudio: false });
      projectEpochRef.current += 1;
      applyProject(serialized, {});
      resetHistory();
      if (openFlow) {
        setActiveScreen('sequencer');
        setSequencerSubViewRequest({ view: 'flow', nonce: Date.now() });
      }
      notify(demo.summary, 'success');
    },
    [applyProject, notify, resetHistory]
  );

  // Startup restore from IndexedDB. Autosave stays off until it finishes, so the default
  // project can never overwrite a saved one; the restored state is the undo baseline.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let restoredProject = false;
      // Turns browser storage off for this session; `blockWrites` also keeps autosave from
      // replacing a stored project that exists but could not be read.
      const disableStorage = (blockWrites: boolean) => {
        storageOffRef.current = true;
        if (blockWrites) autosaveBlockedRef.current = true;
        setSaveStatus('local-off');
      };
      // Opaque / file:// origins throw SecurityError on merely reading window.indexedDB
      let idbAvailable = false;
      try {
        idbAvailable = typeof indexedDB !== 'undefined' && indexedDB !== null;
      } catch (_) {
        idbAvailable = false;
      }
      if (!idbAvailable) {
        disableStorage(false);
      } else {
        const epochAtStart = projectEpochRef.current;
        const before = {
          name: projectNameRef.current,
          padBanks: padBanksRef.current,
          sequences: sequencesRef.current,
          songBlocks: songBlocksRef.current,
          liveLayers: liveLayersRef.current,
          patch: patchRef.current,
          mixer: { ...mixerRef.current },
          bpm: bpmRef.current,
          swing: swingRef.current,
        };
        const userChangedProject = () => {
          if (projectEpochRef.current !== epochAtStart) return true;
          const m = mixerRef.current;
          return (
            projectNameRef.current !== before.name ||
            padBanksRef.current !== before.padBanks ||
            sequencesRef.current !== before.sequences ||
            songBlocksRef.current !== before.songBlocks ||
            liveLayersRef.current !== before.liveLayers ||
            patchRef.current !== before.patch ||
            bpmRef.current !== before.bpm ||
            swingRef.current !== before.swing ||
            m.drumVolume !== before.mixer.drumVolume ||
            m.synthVolume !== before.mixer.synthVolume ||
            m.masterVolume !== before.mixer.masterVolume ||
            m.drumMuted !== before.mixer.drumMuted ||
            m.synthMuted !== before.mixer.synthMuted
          );
        };
        try {
          const result = await loadProjectFromStorage();
          if (cancelled) return;
          if (result.ok) {
            if (userChangedProject()) {
              // The user already edited, imported or started a new project: keep their newer work
              console.warn('[restore] skipped: the project changed while the saved copy was loading');
              notify('Kept your current edits instead of restoring the project saved in this browser.', 'info');
            } else {
              applyProject(result.project, result.audio);
              restoredProject = true;
              skipNextAutosaveRef.current = true;
              setSaveStatus('saved');
              if (result.warnings.length > 0) console.warn('[restore]', result.warnings);
              notify(`Restored "${result.project.name}" from this browser.`, 'success');
            }
          } else if (result.reason === 'No saved project found.') {
            // Empty store: safe to start autosaving the current project
          } else if (/unavailable/i.test(result.reason)) {
            console.warn('[restore]', result.reason);
            disableStorage(false);
          } else {
            // Blocked / open / read / parse failure: a saved project may still exist, so never
            // let autosave overwrite it on a timer.
            console.warn('[restore]', result.reason);
            disableStorage(true);
            notify(
              `Could not restore the saved project (${result.reason}). Autosave is paused so it is not overwritten; use "Save .mpc.json" to keep your work.`,
              'error'
            );
          }
        } catch (err) {
          if (cancelled) return;
          console.warn('[restore] failed', err);
          disableStorage(true);
          notify('Could not read the saved project. Autosave is paused so it is not overwritten.', 'error');
        }
      }
      if (cancelled) return;
      restoreDoneRef.current = true;
      setRestoreState('done');
      // Keep the undo history a New Project / file load started while this restore was pending
      if (restoredProject || !historyRef.current) resetHistory();
    })();
    return () => {
      cancelled = true;
    };
    // Runs once on mount; applyProject/notify/resetHistory are stable callbacks.
  }, []);

  // Latest-project snapshot for the emergency backup + debounced autosave
  useEffect(() => {
    latestProjectState = buildProjectState();
    latestProgramBufferSnapshots = programBufferSnapshotsRef.current;
    if (restoreState !== 'done') return;
    if (skipNextAutosaveRef.current) {
      skipNextAutosaveRef.current = false;
      return;
    }
    setSaveStatus(storageOffRef.current ? 'local-off' : 'unsaved');
    if (autosaveBlockedRef.current) return;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void flushSaveRef.current().catch(() => {});
    }, AUTOSAVE_DEBOUNCE_MS);
  }, [
    buildProjectState,
    orbitPatch,
    layerSetup,
    polyBank,
    restoreState,
    projectName,
    padBanks,
    sequences,
    activeSeqIndex,
    songBlocks,
    liveLayers,
    patch,
    drumVolume,
    synthVolume,
    masterVolume,
    drumMuted,
    synthMuted,
    flowArrangement,
    takes,
    timelineSession,
    automationLanes,
    bpm,
    swing,
    projectAudioRev,
    drumPrograms,
    activeProgramId,
    sub1Volume,
    sub2Volume,
    sub1Muted,
    sub2Muted,
    padFxScope,
    activePadFxPluginId,
    padFxBypass,
    padFxParams,
    communityFxPlugins,
    pluginChains,
    pluginStateRev,
  ]);

  // Flush a pending autosave when the tab hides or something throws
  useEffect(() => {
    const flushIfPending = () => {
      try {
        if (saveTimerRef.current !== null) void flushSaveRef.current().catch(() => {});
      } catch (_) {
        // never let the safety net throw
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushIfPending();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flushIfPending);
    window.addEventListener('error', flushIfPending);
    window.addEventListener('unhandledrejection', flushIfPending);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flushIfPending);
      window.removeEventListener('error', flushIfPending);
      window.removeEventListener('unhandledrejection', flushIfPending);
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, []);

  const handleSaveProjectFile = useCallback(async () => {
    try {
      await capturePluginStates(); // fresh plugin knob state, not the last 1.5 s poll
      const state = buildProjectState();
      const project = serializeProject({
        ...state,
        ...collectInactiveProgramAudio(state, programBufferSnapshotsRef.current),
        padAudio: collectPadAudioSources(state.padBanks),
        timelineAudio: collectTimelineAudioSources(state.timelineSession),
        savedAt: new Date(),
      });
      const filename = `${safeFileStem(project.name)}.mpc.json`;
      const blob = new Blob([projectToJsonString(project)], { type: 'application/json' });
      downloadBlob(blob, filename);
      const samples = Object.keys(project.audioAssets).length;
      notify(
        `Saved ${filename} (${samples} sample${samples === 1 ? '' : 's'} · ${Math.round(blob.size / 1024)} KB).`,
        'success'
      );
    } catch (err: any) {
      notify(err?.message || 'Could not save the project file.', 'error');
    }
  }, [buildProjectState, notify, capturePluginStates]);

  const handleLoadProjectFile = useCallback(
    async (file: File, destination?: 'timeline' | 'orbit') => {
      try {
        const parsed = parseProjectJsonString(await file.text());
        if (!parsed.ok) {
          if (destination) throw Error(parsed.error);
          notify(`Could not load ${file.name}: ${parsed.error}`, 'error');
          return;
        }
        let project = parsed.project;
        const incomingPlugins = project.communityFxPlugins ?? [];
        if (incomingPlugins.length > 0) {
          const names = incomingPlugins.map((p) => `• ${p.name} (by ${p.author})`).join('\n');
          const trusted = window.confirm(
            `"${file.name}" contains ${incomingPlugins.length} community Pad FX plugin${incomingPlugins.length === 1 ? '' : 's'} ` +
              `(JavaScript that will run in the audio engine):\n\n${names}\n\n` +
              'Only load plugins from sources you trust. OK = load them, Cancel = load the project without them.'
          );
          if (!trusted) {
            const droppedIds = new Set(incomingPlugins.map((p) => p.id));
            const { communityFxPlugins: _dropped, ...rest } = project;
            project = {
              ...rest,
              activePadFx: project.activePadFx && droppedIds.has(project.activePadFx.pluginId) ? null : project.activePadFx,
            };
            notify('Loaded the project without its community Pad FX plugins.', 'info');
          }
        }
        const audio = decodeProjectAudio(project);
        projectEpochRef.current += 1;
        applyProject(project, audio);
        resetHistory();
        if (destination === 'orbit') {
          orbitLaunchGeneration.current = projectGenerationRef.current;
          setActiveScreen('harmony');
          setMobileDeck('screen');
        } else if (destination === 'timeline') {
          setActiveScreen('sequencer');
          setSequencerSubViewRequest({view:'timeline',nonce:Date.now()});
        }
        const warn = parsed.warnings.length;
        if (warn > 0) console.warn('[load]', parsed.warnings);
        notify(
          `Loaded "${parsed.project.name}"${warn > 0 ? ` with ${warn} warning${warn === 1 ? '' : 's'} (see console)` : ''}.`,
          warn > 0 ? 'info' : 'success'
        );
      } catch (err: any) {
        if (destination) throw err;
        notify(err?.message || `Could not load ${file.name}.`, 'error');
      }
    },
    [applyProject, notify, resetHistory]
  );

  const handleNewProject = useCallback(async () => {
    if (resettingProject) return;
    setResettingProject(true);
    try {
      projectEpochRef.current += 1;
      // Hold autosave while browser storage is wiped so the old project cannot be written back
      restoreDoneRef.current = false;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      try {
        await saveInFlightRef.current;
      } catch (_) {
        // a failed save does not block a new project
      }
      const blank = createBlankSequence(0, DEMO_SEQUENCES[0].bpm, DEMO_SEQUENCES[0].swing);
      const fresh = serializeProject(
        {
          name: DEFAULT_PROJECT_NAME,
          padBanks: createDefaultPadConfigs(),
          sequences: [blank],
          activeSequenceId: blank.id,
          songBlocks: [],
          liveLayers: [],
          patch: JSON.parse(JSON.stringify(DEFAULT_PATCH)),
          mixer: { drumVolume: 0.92, synthVolume: 0.85, masterVolume: 0.92, drumMuted: false, synthMuted: false },
        },
        { includeAudio: false }
      );
      // Remove the previous project and persist Beat 1 in one transaction. A
      // reload before the usual debounce must not bring back the demo patterns.
      const cleared = await clearProjectStorage({ replacement: fresh });
      storageOffRef.current = !cleared.ok;
      autosaveBlockedRef.current = !cleared.ok;
      skipNextAutosaveRef.current = cleared.ok;
      setSaveStatus(cleared.ok ? 'saved' : 'local-off');
      applyProject(fresh, {});
      setActiveBank('A');
      setSelectedPadId('A01');
      setPerformMode('drums');
      setSelectedPianoNoteIds(new Set());
      setCaptureRouteArmed(false);
      captureRouteArmedRef.current = false;
      setActiveScreen('sequencer');
      setSequencerSubViewRequest({ view: 'grid', nonce: Date.now() });
      resetHistory();
      if (cleared.ok) notify('New project started.', 'success');
      else notify('New project opened in memory. Browser storage could not be reset. Save a file before reloading.', 'error');
    } catch (err) {
      console.warn('[new project]', err);
      notify('Could not start a new project. Save your work before retrying.', 'error');
    } finally {
      restoreDoneRef.current = true;
      setResettingProject(false);
      newProjectDialog.current?.close();
    }
  }, [applyProject, notify, resetHistory, resettingProject]);

  // -------------------------
  // SYNTH PATCH UPDATE & AI DESIGNER
  // -------------------------
  const applyNewPatch = useCallback(
    (nextPatch: SynthPatch) => {
      const clean = sanitizePatch(nextPatch);
      setPatch(clean);
      mpcAudio.applyPatch(clean);
      commitHistory('patch', 800);
    },
    [commitHistory]
  );

  const handleAuditionChord = useCallback(() => {
    ensureAudioReady();
    const isBass = patch.name.toLowerCase().includes('bass');
    const notes = isBass ? ['C2', 'G2', 'Bb2', 'C3'] : ['C3', 'G3', 'B3', 'D4', 'E4'];
    if (isBass) {
      notes.forEach((n, idx) => {
        window.setTimeout(() => {
          triggerNoteOn(n, 0.88);
          window.setTimeout(() => triggerNoteOff(n), 260);
        }, idx * 280);
      });
    } else {
      notes.forEach((n, idx) => {
        window.setTimeout(() => triggerNoteOn(n, 0.74), idx * 55);
      });
      window.setTimeout(() => {
        notes.forEach((n) => triggerNoteOff(n));
      }, 1150);
    }
  }, [ensureAudioReady, patch.name, triggerNoteOff, triggerNoteOn]);

  const handlePromptDesign = useCallback(
    async (promptText: string) => {
      ensureAudioReady();
      setIsDesigning(true);
      try {
        // The Gemini endpoint needs the Express server; the single-file build
        // (opened from file://) has none, so it falls back to the built-in designer.
        const serverless = import.meta.env.MODE === 'single' || window.location.protocol === 'file:';
        if (aiEngineMode === 'builtin' || serverless) {
          const exactEntry = findSoundDesignByName(promptText);
          const designed = exactEntry
            ? JSON.parse(JSON.stringify(getSoundDesignPatchById(exactEntry.id)!))
            : runOfflineSoundDesigner(promptText, patch);
          applyNewPatch(designed);
          notify(
            serverless && aiEngineMode !== 'builtin'
              ? `Gemini needs the server, which the offline file doesn't have. Used the built-in designer: "${designed.name}".`
              : `Loaded patch "${designed.name}".`,
            serverless && aiEngineMode !== 'builtin' ? 'info' : 'success'
          );
          if (!isLydianLatched && !isPlaying) handleAuditionChord();
        } else {
          const res = await fetch('/api/ai/design-patch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prompt: promptText, currentPatch: patch }),
          });
          const data = await res.json();
          if (!res.ok) {
            throw new Error(data.error || `Request failed (${res.status})`);
          }
          const designed = sanitizePatch(data.patch);
          applyNewPatch(designed);
          notify(`Gemini designed "${designed.name}".`, 'success');
          if (!isLydianLatched && !isPlaying) handleAuditionChord();
        }
      } catch (err: any) {
        notify(err?.message || 'Patch design failed.', 'error');
      } finally {
        setIsDesigning(false);
      }
    },
    [aiEngineMode, applyNewPatch, ensureAudioReady, handleAuditionChord, isLydianLatched, isPlaying, notify, patch]
  );

  const handleLoadPreset = useCallback(
    (presetKey: string) => {
      const preset = PRESET_PATCHES[presetKey] ?? getSoundDesignPatchById(presetKey);
      if (!preset) return;
      ensureAudioReady();
      applyNewPatch(JSON.parse(JSON.stringify(preset)));
      notify(`Loaded sound "${preset.name}".`, 'success');
    },
    [applyNewPatch, ensureAudioReady, notify]
  );

  // -------------------------
  // QUICK PATCH BAR (8 one-tap Sound Design slots on the keybed)
  // -------------------------
  /** Catalog id of the loaded patch; follows the patch name so the dropdown, bar and MIDI PC stay in sync. */
  const activeCatalogId = useMemo(() => findSoundDesignByName(patch.name)?.id, [patch.name]);

  const handleSelectQuickPatch = useCallback(
    (slot: QuickPatchSlot) => {
      const preset = getSoundDesignPatchById(slot.catalogId);
      if (!preset) {
        notify(`Quick patch ${slot.slotIndex + 1} points to a missing sound.`, 'error');
        return;
      }
      ensureAudioReady();
      applyNewPatch(JSON.parse(JSON.stringify(preset)));
      notify(`Quick patch ${slot.slotIndex + 1}: ${preset.name}`, 'info');
    },
    [applyNewPatch, ensureAudioReady, notify]
  );

  const handleAssignQuickPatch = useCallback(
    (slotIndex: number) => {
      const entry = activeCatalogId ? findSoundDesignByName(patch.name) : undefined;
      if (!entry) {
        notify('Load a Sound Design preset first, then save it to a slot.', 'info');
        return;
      }
      const next = assignQuickPatchSlot(quickPatchSlots, slotIndex, entry.id, entry.name);
      setQuickPatchSlots(next);
      const persisted = saveQuickPatchSlots(next);
      notify(`Saved "${entry.name}" to quick patch ${slotIndex + 1}.`, 'success');
      if (!persisted) notify('Quick patch updated for this session only (browser storage unavailable).', 'info');
    },
    [activeCatalogId, notify, patch.name, quickPatchSlots]
  );

  const handleResetQuickPatches = useCallback(() => {
    const persisted = resetQuickPatchSlots();
    setQuickPatchSlots(getDefaultQuickPatchSlots());
    notify('Quick patches restored to defaults.', 'info');
    if (!persisted) notify('Quick patch updated for this session only (browser storage unavailable).', 'info');
  }, [notify]);

  // -------------------------
  // PAD SAMPLE EDITING, SLICING, UPLOAD & RECORDING
  // -------------------------
  const handleUpdatePad = useCallback(
    (padId: string, changes: Partial<PadConfig>) => {
      setPadBanks((prev) => {
        const next = { ...prev };
        for (const b of ['A', 'B', 'C', 'D'] as PadBankId[]) {
          if (prev[b].some((p) => p.id === padId)) {
            next[b] = prev[b].map((p) => (p.id === padId ? { ...p, ...changes } : p));
            break;
          }
        }
        return next;
      });
      // Mute / solo are performance state, not undoable edits. Slider drags coalesce.
      const editedKeys = Object.keys(changes).filter((k) => k !== 'muted' && k !== 'solo');
      if (editedKeys.length > 0) commitHistory(`pad:${padId}:${editedKeys.sort().join(',')}`, 800);
    },
    [commitHistory]
  );

  // -------------------------
  // EPIC 3 / 4: VIDEO → KIT, AI MIX COACH, AUDIO → MIDI
  // -------------------------
  const [showVideoToKitModal, setShowVideoToKitModal] = useState(false);
  const [mixCoachResult, setMixCoachResult] = useState<MixAssistResult | null>(null);
  const [isAnalyzingMix, setIsAnalyzingMix] = useState(false);
  const [mixCoachAbMode, setMixCoachAbMode] = useState<'original' | 'ai'>('original');
  const [canUndoMixCoach, setCanUndoMixCoach] = useState(false);
  /** Pre-AI mix values per timeline track; kept until Undo so A/B never loses the original. */
  const mixCoachSnapshotRef = useRef<
    Pick<TimelineTrack, 'id' | 'gain' | 'pan' | 'eqLowDb' | 'eqMidDb' | 'eqHighDb'>[] | null
  >(null);
  const [isExtractingMidi, setIsExtractingMidi] = useState(false);
  const isExtractingMidiRef = useRef(false);

  const handleApplyVideoKit = useCallback(
    ({ bank, audioBuffer, kit, loadStarterPattern }: VideoToKitApplyOptions) => {
      ensureAudioReady();
      const banks = padBanksRef.current;
      const padIdByIndex = new Map<number, string>();
      const nextBank = banks[bank].map((pad, i) => {
        const kp = kit.pads.find((p) => p.index === i);
        if (!kp) return pad;
        mpcAudio.stopPadVoices(pad.id);
        mpcAudio.setPadBuffer(pad.id, audioBuffer);
        padIdByIndex.set(i, pad.id);
        const { thumbnailDataUrl: _oldThumb, ...rest } = pad;
        return {
          ...rest,
          recipeId: 'custom',
          name: kp.name,
          shortLabel: kp.shortLabel,
          startNorm: kp.startNorm,
          endNorm: kp.endNorm,
          reverse: false,
          tune: kp.pitchSemitones,
          fineTune: 0,
          decay: kp.decayMs / 1000,
          filterCutoff: kp.cutoffHz,
          gain: kp.gain,
          pan: kp.pan,
          hasCustomSample: true,
          ...(isSafeThumbnailDataUrl(kp.thumbnailDataUrl) ? { thumbnailDataUrl: kp.thumbnailDataUrl } : {}),
        } as PadConfig;
      });
      if (padIdByIndex.size === 0) {
        notify('Video → Kit produced no pads to apply.', 'info');
        return;
      }
      replacePadBanks({ ...banks, [bank]: nextBank });

      let patternNote = '';
      if (loadStarterPattern && kit.starterPattern && kit.starterPattern.length > 0) {
        const seq = sequencesRef.current[activeSeqIndexRef.current];
        if (seq) {
          const total = Math.max(16, seq.stepsCount || 16);
          let tracks = seq.tracks;
          let filled = 0;
          for (const row of kit.starterPattern) {
            const padId = padIdByIndex.get(row.padIndex);
            const pad = nextBank.find((p) => p.id === padId);
            if (!pad) continue;
            const hits = new Set(row.steps.filter((s) => Number.isInteger(s) && s >= 0 && s < 16));
            const steps = Array.from({ length: total }, (_, i) => (hits.has(i % 16) ? 0.85 : 0));
            const existing = tracks.findIndex((t) => t.type === 'pad' && t.padId === pad.id);
            tracks =
              existing >= 0
                ? tracks.map((t, i) => (i === existing ? { ...t, steps, muted: false } : t))
                : [
                    ...tracks,
                    {
                      id: `pad-${pad.id}-${Date.now()}-${filled}`,
                      label: `${pad.id} ${pad.name}`,
                      type: 'pad' as const,
                      padId: pad.id,
                      color: pad.color,
                      muted: false,
                      steps,
                    },
                  ];
            filled += 1;
          }
          if (filled > 0) {
            replaceActiveSequence({ ...seq, tracks });
            patternNote = ` + starter beat (${filled} pad tracks)`;
          }
        }
      }

      setActiveBank(bank);
      setSelectedPadId(padIdByIndex.values().next().value as string);
      setBufferRevision((r) => r + 1);
      setProjectAudioRev((r) => r + 1);
      commitHistory();
      setShowVideoToKitModal(false);
      notify(`Loaded "${kit.title}" into Bank ${bank} (${padIdByIndex.size} pads${patternNote}).`, 'success');
    },
    [commitHistory, ensureAudioReady, notify, replaceActiveSequence, replacePadBanks]
  );

  /** Writes per-track mix values into the live session, resyncs the audio buses, and checkpoints undo. */
  const commitTimelineTrackMix = useCallback(
    (
      values: Map<string, Partial<Pick<TimelineTrack, 'gain' | 'pan' | 'eqLowDb' | 'eqMidDb' | 'eqHighDb'>>>
    ) => {
      const current = timelineSessionRef.current;
      if (!current) return;
      const next: TimelineSession = {
        ...current,
        tracks: current.tracks.map((t) => {
          const v = values.get(t.id);
          return v ? { ...t, ...v } : t;
        }),
      };
      timelineSessionRef.current = next;
      setTimelineSession(next);
      commitHistory();
      syncTrackMixToAudio(
        next,
        resolveEffectiveTrackMixMap(
          next,
          timelinePlayheadTickRef.current,
          automationLanesRef.current,
          automationModeRef.current !== 'off'
        )
      );
    },
    [commitHistory]
  );

  const handleAnalyzeMixCoach = useCallback(async () => {
    if (isAnalyzingMix) return;
    const session = timelineSessionRef.current;
    if (!session || session.tracks.length === 0) {
      notify('Build or load a multitrack timeline before running the AI Mix Coach.', 'info');
      return;
    }
    setIsAnalyzingMix(true);
    try {
      ensureAudioReady();
      const bars = 4;
      const trackInfos: MixAssistTrackInfo[] = session.tracks.slice(0, MAX_MIX_TRACKS).map((t) => ({
        id: t.id,
        name: t.name,
        kind: t.kind,
        gain: t.gain,
        pan: t.pan,
        eqLowDb: t.eqLowDb,
        eqMidDb: t.eqMidDb,
        eqHighDb: t.eqHighDb,
      }));

      // Bounce a 4-bar loop: the arrangement timeline when it has tracks, else the active sequence.
      let loop: { samples: Float32Array; sampleRate: number } | null = null;
      try {
        const sampleRate = 44100;
        const frames = Math.ceil(((bars * 4 * 60) / Math.max(40, session.bpm)) * sampleRate);
        const mix = new Float32Array(frames);
        const anySolo = session.tracks.some((t) => t.solo);
        let rendered = 0;
        for (const track of session.tracks.slice(0, MAX_MIX_TRACKS)) {
          if (anySolo ? !track.solo : track.muted) continue;
          const sample = await renderTimelineTrackToAudioSample({
            session,
            trackId: track.id,
            padBanks: padBanksRef.current,
            getPadBuffer: (p) => mpcAudio.ensurePadBuffer(p),
            getAudioAssetBuffer: (id) => mpcAudio.getTimelineAudioBuffer(id),
            synthPatch: patchRef.current,
            sampleRate,
            bpm: bpmRef.current,
          });
          const n = Math.min(frames, sample.totalFrames);
          const chans = sample.channels;
          for (let i = 0; i < n; i++) {
            let sum = 0;
            for (const ch of chans) sum += ch[i];
            mix[i] += sum / chans.length;
          }
          rendered += 1;
        }
        const peak = mix.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
        if (rendered > 0 && peak > 1e-4) {
          if (peak > 1) for (let i = 0; i < mix.length; i++) mix[i] /= peak;
          loop = { samples: mix, sampleRate };
        }
      } catch {
        loop = null;
      }
      if (!loop) {
        const seq = sequencesRef.current[activeSeqIndexRef.current];
        const layers = resolveLayerStack(seq.id, liveLayersRef.current, sequencesRef.current).filter(
          (l) => !l.isMain
        );
        const result = await renderSequenceToWavBlob({
          sequence: seq,
          layers,
          bpm: bpmRef.current,
          swing: swingRef.current,
          bars,
          patch: patchRef.current,
          mirrorMode: mirrorModeRef.current,
          drumVolume,
          synthVolume,
          masterVolume,
          drumMuted,
          synthMuted,
          findPadById,
          getLivePadBuffer: (padId) => mpcAudio.getPadBuffer(padId),
          performFx: mpcAudio.getPerformFx(),
          submixMix: submixMixRef.current,
          padFx: buildPadFxExportOptions(padFxPluginsRef.current),
        });
        loop = { samples: channelsToMono(audioBufferChannels(result.buffer)), sampleRate: result.buffer.sampleRate };
      }

      let recommendation: MixAssistResult | null = null;
      try {
        const wav = encodeStereoPcmToWav(loop.samples, loop.samples, loop.sampleRate);
        const json = await postAiJson('/api/ai/mix-assist', {
          loop: { mimeType: 'audio/wav', data: bytesToBase64(wav) },
          tracks: trackInfos,
          bpm: bpmRef.current,
        });
        const raw = (json as { recommendation?: unknown } | null)?.recommendation;
        if (raw) {
          const parsed = sanitizeMixAssistResult(raw, 'gemini', new Set(trackInfos.map((t) => t.id)));
          if (parsed.tracks.length > 0) recommendation = parsed;
        }
      } catch {
        recommendation = null;
      }
      if (!recommendation) recommendation = analyzeMixLocally({ tracks: trackInfos, loop });

      setMixCoachResult(recommendation);
      notify(
        `Mix Coach (${recommendation.source === 'gemini' ? 'Gemini AI' : 'Local DSP'}): ${recommendation.tracks.length} track suggestions ready.`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'AI Mix Coach failed.', 'error');
    } finally {
      setIsAnalyzingMix(false);
    }
  }, [
    drumMuted,
    drumVolume,
    ensureAudioReady,
    findPadById,
    isAnalyzingMix,
    masterVolume,
    notify,
    synthMuted,
    synthVolume,
  ]);

  const handleApplyMixCoach = useCallback(() => {
    const session = timelineSessionRef.current;
    if (!session || !mixCoachResult) return;
    // Keep the very first (pre-AI) values so re-applying never overwrites the original.
    if (!mixCoachSnapshotRef.current) {
      mixCoachSnapshotRef.current = session.tracks.map((t) => ({
        id: t.id,
        gain: t.gain,
        pan: t.pan,
        eqLowDb: t.eqLowDb,
        eqMidDb: t.eqMidDb,
        eqHighDb: t.eqHighDb,
      }));
    }
    commitTimelineTrackMix(mixCoachRecommendationValues(mixCoachResult));
    setMixCoachAbMode('ai');
    setCanUndoMixCoach(true);
    notify('Applied AI mix (gain · pan · 3-band EQ). Toggle A/B to compare, or Undo to revert.', 'success');
  }, [commitTimelineTrackMix, mixCoachResult, notify]);

  const handleToggleMixCoachAb = useCallback(() => {
    const snapshot = mixCoachSnapshotRef.current;
    if (!snapshot || !mixCoachResult) return;
    const next = mixCoachAbMode === 'ai' ? 'original' : 'ai';
    commitTimelineTrackMix(
      next === 'original' ? new Map(snapshot.map((s) => [s.id, s])) : mixCoachRecommendationValues(mixCoachResult)
    );
    setMixCoachAbMode(next);
  }, [commitTimelineTrackMix, mixCoachAbMode, mixCoachResult]);

  const handleUndoMixCoach = useCallback(() => {
    const snapshot = mixCoachSnapshotRef.current;
    if (!snapshot) return;
    commitTimelineTrackMix(new Map(snapshot.map((s) => [s.id, s])));
    mixCoachSnapshotRef.current = null;
    setMixCoachAbMode('original');
    setCanUndoMixCoach(false);
    notify('Restored your original mix.', 'info');
  }, [commitTimelineTrackMix, notify]);

  /** Shared Audio → MIDI pipeline: Gemini first, local YIN fallback, then append a keys track + clip. */
  const extractMidiToTimeline = useCallback(
    async (mono: Float32Array, sampleRate: number, label: string, startTick = 0) => {
      if (isExtractingMidiRef.current) return;
      isExtractingMidiRef.current = true;
      setIsExtractingMidi(true);
      try {
        const bpmNow = Math.max(40, Math.min(240, bpmRef.current || 120));
        const maxFrames = Math.floor(sampleRate * 60);
        const samples = mono.length > maxFrames ? mono.subarray(0, maxFrames) : mono;
        if (samples.length < 64) {
          notify('Nothing to extract: the audio is empty.', 'info');
          return;
        }
        let result: AudioToMidiResult | null = null;
        try {
          const wav = encodeStereoPcmToWav(samples, samples, sampleRate);
          const json = await postAiJson('/api/ai/audio-to-midi', {
            mimeType: 'audio/wav',
            data: bytesToBase64(wav),
            bpm: bpmNow,
          });
          const raw = (json as { result?: unknown } | null)?.result;
          if (raw) {
            const parsed = sanitizeAudioToMidiResult(raw, 'gemini');
            if (parsed.notes.length > 0) result = parsed;
          }
        } catch {
          result = null;
        }
        if (!result) result = extractMidiLocally(samples, sampleRate, { bpm: bpmNow });
        if (result.notes.length === 0) {
          notify('No pitched notes found in that audio.', 'info');
          return;
        }

        const base: TimelineSession = timelineSessionRef.current ?? {
          id: createUniqueId('tl'),
          name: projectNameRef.current || 'Timeline',
          sourceType: 'custom',
          bpm: bpmRef.current,
          swing: swingRef.current,
          totalTicks: 0,
          tracks: [],
          clips: [],
          sectionMarkers: [],
        };
        const { track, clip } = buildTimelineTrackFromExtractedMidi(result, {
          name: `${label} MIDI`,
          startTick,
          usedMidiChannels: base.tracks.map((t) => t.midiChannel),
        });
        const grown: TimelineSession = { ...base, tracks: [...base.tracks, track], clips: [...base.clips, clip] };
        const next: TimelineSession = { ...grown, totalTicks: recomputeTotalTicks(grown) };
        timelineSessionRef.current = next;
        setTimelineSession(next);
        commitHistory();
        syncTrackMixToAudio(
          next,
          resolveEffectiveTrackMixMap(
            next,
            timelinePlayheadTickRef.current,
            automationLanesRef.current,
            automationModeRef.current !== 'off'
          )
        );
        notify(
          `Extracted ${result.notes.length} MIDI notes (${result.source === 'gemini' ? 'Gemini AI' : 'Local DSP'}) → "${track.name}".`,
          'success'
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : 'MIDI extraction failed.', 'error');
      } finally {
        isExtractingMidiRef.current = false;
        setIsExtractingMidi(false);
      }
    },
    [commitHistory, notify]
  );

  const handleExtractPadMidi = useCallback(async () => {
    const pad = findPadById(selectedPadIdRef.current);
    const buffer = mpcAudio.getPadBuffer(pad.id) ?? getPreviewPadBuffer(pad.recipeId);
    if (!buffer) {
      notify('Select a pad with a sample before extracting MIDI.', 'info');
      return;
    }
    const mono = channelsToMono(audioBufferChannels(buffer));
    const from = Math.floor(mono.length * Math.max(0, Math.min(0.95, pad.startNorm ?? 0)));
    const to = Math.ceil(mono.length * Math.max(0.05, Math.min(1, pad.endNorm ?? 1)));
    await extractMidiToTimeline(to - from > 64 ? mono.subarray(from, to) : mono, buffer.sampleRate, pad.name);
  }, [extractMidiToTimeline, findPadById, notify]);

  const handleExtractTrackMidi = useCallback(
    async (trackId: string, takeId?: string) => {
      const track = timelineSessionRef.current?.tracks.find((t) => t.id === trackId);
      const lanes = track?.takeLanes ?? [];
      const take = (takeId ? lanes.find((l) => l.id === takeId) : undefined) ?? lanes[lanes.length - 1];
      if (!track || !take) {
        notify('That track has no recorded audio take to extract.', 'info');
        return;
      }
      const pcm = mpcAudio.getTimelineAudioPcm(take.audioAssetId);
      if (!pcm || pcm.channels.length === 0) {
        notify('Take audio is still loading — try again in a moment.', 'info');
        return;
      }
      await extractMidiToTimeline(channelsToMono(pcm.channels), pcm.sampleRate, track.name, take.startTick);
    },
    [extractMidiToTimeline, notify]
  );

  const handleResampleSequenceToPad = useCallback(
    async (targetPadId: string) => {
      if (isExportingWav) return;
      setIsExportingWav(true);
      try {
        ensureAudioReady();
        const seq = sequencesRef.current[activeSeqIndexRef.current];
        const layers = resolveLayerStack(seq.id, liveLayersRef.current, sequencesRef.current).filter(
          (l) => !l.isMain
        );
        const result = await renderSequenceToWavBlob({
          sequence: seq,
          layers,
          bpm: bpmRef.current,
          swing: swingRef.current,
          bars: exportBars,
          patch,
          mirrorMode: mirrorModeRef.current,
          drumVolume,
          synthVolume,
          masterVolume,
          drumMuted,
          synthMuted,
          findPadById,
          getLivePadBuffer: (padId) => mpcAudio.getPadBuffer(padId),
          performFx: mpcAudio.getPerformFx(),
          submixMix: submixMixRef.current,
          padFx: buildPadFxExportOptions(padFxPluginsRef.current),
        });
        mpcAudio.setPadBuffer(targetPadId, result.buffer);
        const cleanName = `RS ${seq.name}`.slice(0, 20);
        handleUpdatePad(targetPadId, {
          name: cleanName,
          shortLabel: cleanName.toUpperCase().slice(0, 8),
          recipeId: 'custom',
          startNorm: 0,
          endNorm: 1,
          reverse: false,
          tune: 0,
          hasCustomSample: true,
        });
        setBufferRevision((r) => r + 1);
        if (resampleMuteSource) {
          // Mute the rendered sequence's tracks, except any track that plays the target pad
          // (otherwise the new sample would be silenced too). Layer sequences are left untouched.
          const seqId = seq.id;
          setSequences((prev) =>
            prev.map((sq) =>
              sq.id === seqId
                ? {
                    ...sq,
                    tracks: sq.tracks.map((t) =>
                      t.type === 'pad' && t.padId === targetPadId ? t : { ...t, muted: true }
                    ),
                  }
                : sq
            )
          );
        }
        setSelectedPadId(targetPadId);
        setActiveScreen('sampler');
        notify(
          `Resampled "${seq.name}" (${result.durationSec}s) onto ${targetPadId}${
            resampleMuteSource ? ' - source tracks muted' : ''
          }.`,
          'success'
        );
      } catch (err: any) {
        notify(err?.message || 'Resample to pad failed.', 'error');
      } finally {
        setIsExportingWav(false);
      }
    },
    [
      drumMuted,
      drumVolume,
      ensureAudioReady,
      exportBars,
      findPadById,
      handleUpdatePad,
      isExportingWav,
      masterVolume,
      notify,
      patch,
      resampleMuteSource,
      synthMuted,
      synthVolume,
    ]
  );

  const handleUploadFile = useCallback(
    async (file: File) => {
      try {
        ensureAudioReady();
        const padId = selectedPadIdRef.current;
        await mpcAudio.decodeAudioFileToPad(padId, file);
        const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 20);
        handleUpdatePad(padId, {
          name: cleanName,
          shortLabel: cleanName.toUpperCase().slice(0, 8),
          recipeId: 'custom',
          startNorm: 0,
          endNorm: 1,
          hasCustomSample: true,
        });
        setBufferRevision((r) => r + 1);
        notify(`Loaded "${cleanName}" onto ${padId}.`, 'success');
      } catch {
        notify('Could not decode audio file. Try WAV, MP3, or OGG.', 'error');
      }
    },
    [ensureAudioReady, handleUpdatePad, notify]
  );

  const handleToggleMicRecord = useCallback(async () => {
    const padId = selectedPadIdRef.current;
    if (isMicRecording) {
      try {
        await mpcAudio.stopRecordingToPad(padId);
        handleUpdatePad(padId, {
          name: `Mic Sample ${padId}`,
          shortLabel: 'MIC REC',
          recipeId: 'custom',
          startNorm: 0,
          endNorm: 1,
          hasCustomSample: true,
        });
        setBufferRevision((r) => r + 1);
        notify(`Captured microphone sample into ${padId}.`, 'success');
      } catch (err: any) {
        notify(err?.message || 'Could not save microphone recording.', 'error');
      } finally {
        setIsMicRecording(false);
      }
      return;
    }

    try {
      ensureAudioReady();
      await mpcAudio.startRecordingToPad('mic');
      setIsMicRecording(true);
      notify(`Recording microphone to ${padId}... Click Stop Mic when done.`, 'info');
    } catch (err: any) {
      notify(err?.message || 'Microphone access denied or unavailable.', 'error');
    }
  }, [ensureAudioReady, handleUpdatePad, isMicRecording, notify]);

  const handleToggleResample = useCallback(async () => {
    const padId = selectedPadIdRef.current;
    if (isResampling) {
      try {
        await mpcAudio.stopRecordingToPad(padId);
        handleUpdatePad(padId, {
          name: `Resample ${padId}`,
          shortLabel: 'RESAMPLE',
          recipeId: 'custom',
          startNorm: 0,
          endNorm: 1,
          hasCustomSample: true,
        });
        setBufferRevision((r) => r + 1);
        notify(`Resampled live audio output onto ${padId}.`, 'success');
      } catch (err: any) {
        notify(err?.message || 'Resampling failed.', 'error');
      } finally {
        setIsResampling(false);
      }
      return;
    }

    try {
      ensureAudioReady();
      await mpcAudio.startRecordingToPad('resample');
      setIsResampling(true);
      notify(`Resampling master output into ${padId}... Play keys or pads, then stop.`, 'info');
    } catch (err: any) {
      notify(err?.message || 'Resampling unavailable in this browser.', 'error');
    }
  }, [ensureAudioReady, handleUpdatePad, isResampling, notify]);

  const refreshUsbAudioInputs = useCallback(async () => {
    const info = await mpcAudio.enumerateAudioInputs();
    setUsbAudioInputs(info.devices);
    setSelectedUsbInputId((prev) => (prev && !info.devices.some((d) => d.deviceId === prev) ? '' : prev));
    if (info.permission === 'unsupported') {
      notify('Audio input enumeration is not supported in this browser.', 'error');
    }
  }, [notify]);

  useEffect(() => {
    if (recordSource === 'usb') void refreshUsbAudioInputs();
  }, [recordSource, refreshUsbAudioInputs]);

  const describeCaptureError = (err: any, source: 'system' | 'usb'): string => {
    const name = err?.name as string | undefined;
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return source === 'system'
        ? 'System/tab audio capture was cancelled or permission was denied.'
        : 'USB audio input permission was denied.';
    }
    if (name === 'NotFoundError' || name === 'OverconstrainedError') {
      return 'Selected USB audio input was not found. Press Refresh and pick another input.';
    }
    if (name === 'NotReadableError') {
      return 'Audio input is busy or unavailable (in use by another application?).';
    }
    return err?.message || 'Audio capture failed.';
  };

  const finalizeExtCapture = useCallback(
    async (source: 'system' | 'usb', unexpected: boolean) => {
      if (extCaptureSourceRef.current !== source) return;
      extCaptureSourceRef.current = null;
      const padId = extCapturePadRef.current;
      const label = source === 'system' ? 'System Audio' : 'USB Audio';
      try {
        await mpcAudio.stopRecordingToPad(padId);
        handleUpdatePad(padId, {
          name: `${label} ${padId}`,
          shortLabel: source === 'system' ? 'SYS REC' : 'USB REC',
          recipeId: 'custom',
          startNorm: 0,
          endNorm: 1,
          hasCustomSample: true,
        });
        setBufferRevision((r) => r + 1);
        notify(
          unexpected
            ? `Sharing stopped. Captured ${label.toLowerCase()} into ${padId}.`
            : `Captured ${label.toLowerCase()} into ${padId}.`,
          'success'
        );
      } catch (err: any) {
        mpcAudio.cancelRecordingToPad();
        notify(
          unexpected
            ? 'Sharing stopped before any audio was captured; the pad was left unchanged.'
            : err?.message || `Could not save ${label.toLowerCase()} recording.`,
          unexpected ? 'info' : 'error'
        );
      } finally {
        setExtCaptureSource(null);
      }
    },
    [handleUpdatePad, notify]
  );

  const handleTogglePadCapture = useCallback(() => {
    const active: PadCaptureSource | null = isMicRecording
      ? 'mic'
      : isResampling
        ? 'resample'
        : extCaptureSource;
    const source = active ?? recordSource;
    if (source === 'mic') {
      void handleToggleMicRecord();
      return;
    }
    if (source === 'resample') {
      void handleToggleResample();
      return;
    }
    if (active) {
      void finalizeExtCapture(source, false);
      return;
    }

    // Start: no `await` before getDisplayMedia so the click's user activation is preserved.
    const padId = selectedPadIdRef.current;
    try {
      ensureAudioReady();
    } catch (err: any) {
      notify(err?.message || 'Audio engine unavailable.', 'error');
      return;
    }
    // Capture lock: a second click while permission is pending, recording or finalizing must not
    // overwrite extCapturePadRef before the engine would reject it.
    if (extCapturePendingRef.current || mpcAudio.isPadRecordingActive()) {
      notify('A pad capture is already starting or finishing. Wait a moment and try again.', 'info');
      return;
    }
    extCapturePendingRef.current = true;
    extCapturePadRef.current = padId;
    mpcAudio
      .startRecordingToPad(source, {
        deviceId: source === 'usb' && selectedUsbInputId ? selectedUsbInputId : undefined,
        onUnexpectedEnd: () => void finalizeExtCapture(source, true),
      })
      .then(() => {
        extCapturePendingRef.current = false;
        extCaptureSourceRef.current = source;
        setExtCaptureSource(source);
        notify(
          source === 'system'
            ? `Capturing system/tab audio to ${padId}... Click Stop System when done.`
            : `Capturing USB audio input to ${padId}... Click Stop USB when done.`,
          'info'
        );
        if (source === 'usb') void refreshUsbAudioInputs();
      })
      .catch((err: any) => {
        extCapturePendingRef.current = false;
        notify(describeCaptureError(err, source), 'error');
      });
  }, [
    ensureAudioReady,
    extCaptureSource,
    finalizeExtCapture,
    handleToggleMicRecord,
    handleToggleResample,
    isMicRecording,
    isResampling,
    notify,
    recordSource,
    refreshUsbAudioInputs,
    selectedUsbInputId,
  ]);

  // -------------------------
  // LOOP-TRIGGER PADS: tap toggles the loop in Pads mode. Loops are recorded in Loop Circles and
  // copied to a pad with "Send to pad".
  // -------------------------
  const setLiveLoopPadState = useCallback(
    (padId: string, next: LiveLoopPadState | null) => {
      const copy = { ...liveLoopStatesRef.current };
      if (next) copy[padId] = next;
      else delete copy[padId];
      publishLiveLoopStates(copy);
    },
    [publishLiveLoopStates]
  );

  const handleLoopPadToggle = useCallback(
    (pad: PadConfig) => {
      if (!ensureAudioReady()) {
        notify('Audio engine unavailable.', 'error');
        return;
      }
      mpcAudio.unlockFromGesture();
      const ctx = mpcAudio.ctx;
      if (!ctx) return;
      const now = ctx.currentTime;
      const base: LiveLoopPadState = liveLoopStatesRef.current[pad.id] ?? {
        padId: pad.id,
        status: 'stopped',
        lengthBars: 4,
        recordedBars: pad.loopBars ?? 0,
        progress: 0,
        captureSource: 'synth',
        token: ++liveLoopTokenCounterRef.current,
      };
      if (barAnchorAudioTimeRef.current === null) barAnchorAudioTimeRef.current = now;
      if (pad.muted) {
        notify(`Pad ${pad.id} is muted.`, 'info');
        return;
      }
      if (mpcAudio.isPadLooping(pad.id)) {
        mpcAudio.stopLoopingPad(pad.id);
        setLiveLoopPadState(pad.id, { ...base, status: 'stopped', progress: 0, transitionAt: undefined, token: ++liveLoopTokenCounterRef.current });
      } else {
        const startAt = now + 0.01;
        mpcAudio.startLoopingPad(pad, 0.95, startAt, { padLookup: lookupPadById });
        setLiveLoopPadState(pad.id, {
          ...base,
          status: 'playing',
          recordedBars: pad.loopBars ?? base.recordedBars,
          progress: 0,
          loopStartAt: startAt,
          transitionAt: undefined,
          token: ++liveLoopTokenCounterRef.current,
        });
      }
    },
    [ensureAudioReady, lookupPadById, notify, setLiveLoopPadState]
  );

  useEffect(() => {
    liveLoopTapRef.current = handleLoopPadToggle;
  }, [handleLoopPadToggle]);

  /** Loop Circles → pad: copies the circle's loop into the selected pad as a loop-trigger pad. */
  const handleSendCircleToPad = useCallback(
    (circleId: string) => {
      const slot = circleLooper.circles.find((c) => c.id === circleId);
      const source = mpcAudio.getCircleLoopBuffer(circleId);
      const ctx = mpcAudio.ctx;
      if (!slot || !source || !ctx) {
        notify('This circle has no recorded loop to send.', 'info');
        return;
      }
      const padId = selectedPadIdRef.current;
      const target = findPadById(padId);
      if (!target) {
        notify('Select a pad first.', 'info');
        return;
      }
      // Copy so later circle overdub / clear never shares sample data with the pad.
      const buffer = ctx.createBuffer(source.numberOfChannels, source.length, source.sampleRate);
      for (let ch = 0; ch < source.numberOfChannels; ch++) {
        buffer.copyToChannel(source.getChannelData(ch), ch);
      }
      if (mpcAudio.isPadLooping(padId)) {
        mpcAudio.stopLoopingPad(padId);
        setLiveLoopPadState(padId, null);
      }
      mpcAudio.setPadBuffer(padId, buffer);
      const bars = slot.recordedBars;
      handleUpdatePad(padId, {
        name: `Loop ${slot.name}`,
        shortLabel: `LOOP ${bars}B`,
        recipeId: 'custom',
        triggerMode: 'loop',
        hasCustomSample: true,
        startNorm: 0,
        endNorm: 1,
        loopBpm: slot.recordedBpm,
        loopBars: bars,
        // Drop stale layer / zone / slice config so playback uses the new single buffer
        layers: undefined,
        layerPlayMode: undefined,
        zoneLayout: undefined,
        sourcePadId: undefined,
        chopSampleId: undefined,
        release: undefined,
      });
      setBufferRevision((r) => r + 1);
      setProjectAudioRev((r) => r + 1);
      notify(`Sent ${slot.name} to pad ${padId} as a loop pad.`, 'success');
    },
    [circleLooper.circles, findPadById, handleUpdatePad, notify, setLiveLoopPadState]
  );

  const handleBounceTextureToPad = useCallback(
    (buffer: AudioBuffer, bars: number, label: string, padId: string, sourceBpm: number, engine = 'CRTE') => {
      const target = findPadById(padId);
      if (!target) {
        notify(`Select a pad first to receive the bounced ${engine} texture.`, 'info');
        return;
      }
      if (mpcAudio.isPadLooping(padId)) {
        mpcAudio.stopLoopingPad(padId);
        setLiveLoopPadState(padId, null);
      }
      mpcAudio.setPadBuffer(padId, buffer);
      handleUpdatePad(padId, {
        name: label,
        shortLabel: `${engine} ${bars}B`,
        recipeId: 'custom',
        triggerMode: 'loop',
        hasCustomSample: true,
        startNorm: 0,
        endNorm: 1,
        loopBpm: sourceBpm,
        loopBars: bars,
        layers: undefined,
        layerPlayMode: undefined,
        zoneLayout: undefined,
        sourcePadId: undefined,
        chopSampleId: undefined,
        release: undefined,
      });
      setBufferRevision((r) => r + 1);
      setProjectAudioRev((r) => r + 1);
      notify(`Bounced ${bars}-bar ${engine} texture to pad ${padId}.`, 'success');
    },
    [findPadById, handleUpdatePad, notify, setLiveLoopPadState]
  );

  const handleBounceFm1ToPad = useCallback(
    (buffer: AudioBuffer, name: string): number | undefined => {
      const padId = selectedPadIdRef.current;
      const isDx7 = name.startsWith('DX7');
      const engineLabel = isDx7 ? 'DX7' : 'FM-1';
      const target = findPadById(padId);
      if (!target) {
        notify(`Select a pad first to receive the ${engineLabel} recording.`, 'info');
        return undefined;
      }
      if (mpcAudio.isPadLooping(padId)) {
        mpcAudio.stopLoopingPad(padId);
        setLiveLoopPadState(padId, null);
      }
      // Trim leading/trailing silence and normalize so the pad's decay envelope starts at the first note
      // and the take isn't left at a whisper-quiet recording level.
      let take = buffer;
      const prepared = mpcAudio.ctx
        ? prepareTakeChannels(
            Array.from({ length: buffer.numberOfChannels }, (_, ch) => buffer.getChannelData(ch)),
            buffer.sampleRate
          )
        : null;
      if (prepared && mpcAudio.ctx) {
        take = mpcAudio.ctx.createBuffer(prepared.length, prepared[0].length, buffer.sampleRate);
        prepared.forEach((c, ch) => take.copyToChannel(c as Float32Array<ArrayBuffer>, ch));
      }
      mpcAudio.setPadBuffer(padId, take);
      handleUpdatePad(padId, {
        name,
        shortLabel: engineLabel,
        recipeId: 'custom',
        triggerMode: 'oneshot',
        hasCustomSample: true,
        startNorm: 0,
        endNorm: 1,
        // A previous sound's settings must not shape the take: the default 1.4 s decay faded every
        // longer recording out, and tune/reverse/filter/choke would colour or cut it.
        decay: Math.max(2.2, take.duration + 1),
        tune: 0,
        fineTune: 0,
        reverse: false,
        filterCutoff: 16000,
        chokeGroup: 0,
        layers: undefined,
        layerPlayMode: undefined,
        zoneLayout: undefined,
        sourcePadId: undefined,
        chopSampleId: undefined,
        release: undefined,
      });
      setBufferRevision((r) => r + 1);
      setProjectAudioRev((r) => r + 1);
      notify(`Recorded ${engineLabel} (${take.duration.toFixed(1)}s) to pad ${padId}.`, 'success');
      return take.duration;
    },
    [findPadById, handleUpdatePad, notify, setLiveLoopPadState]
  );

  // Tempo-synced 4/4 sidechain pump: push settings to the engine, then keep quarter-note ducks queued
  useEffect(() => {
    mpcAudio.setSidechainPump(sidechainPumpDepth, sidechainPumpTarget);
  }, [sidechainPumpDepth, sidechainPumpTarget]);

  const liveLoopBusy = useMemo(
    () => Object.values(liveLoopStates).some((s) => s.status === 'playing'),
    [liveLoopStates]
  );

  // Pump scheduler: while the transport runs (or loops are sounding) queue ~250 ms of quarter-note ducks
  // ahead of the audio clock, anchored to bar 1 so the pump stays locked to the sequencer grid.
  useEffect(() => {
    if (sidechainPumpDepth <= 0.001 || !(isPlaying || liveLoopBusy)) return;
    const schedule = () => {
      const ctx = mpcAudio.ctx;
      if (!ctx) return;
      const now = ctx.currentTime;
      mpcAudio.scheduleSidechainPump(now, now + 0.25, barAnchorAudioTimeRef.current ?? now, bpmRef.current);
    };
    schedule();
    const id = window.setInterval(schedule, 60);
    return () => {
      window.clearInterval(id);
      // Cancel pending ducks and glide back to unity so stopping never leaves the buses ducked.
      mpcAudio.clearSidechainPumpSchedule();
    };
  }, [isPlaying, liveLoopBusy, sidechainPumpDepth, sidechainPumpTarget]);

  // Audio-clock UI loop: advances the progress bar of playing loop pads from ctx.currentTime.
  useEffect(() => {
    if (!liveLoopBusy) return;
    let rafId = 0;
    let cancelled = false;
    let lastPublishAt = 0;

    const tick = () => {
      if (cancelled) return;
      const ctx = mpcAudio.ctx;
      if (ctx) {
        const now = ctx.currentTime;
        const current = liveLoopStatesRef.current;
        const next: Record<string, LiveLoopPadState> = { ...current };
        let progressed = false;
        const barNow = barDurationSec(bpmRef.current);
        for (const st of Object.values(current)) {
          if (st.status !== 'playing') continue;
          const progress = computeBarProgress(now, st.loopStartAt ?? now, barNow, Math.max(1, st.recordedBars));
          if (progress !== st.progress) {
            next[st.padId] = { ...st, progress };
            progressed = true;
          }
        }
        if (progressed && now - lastPublishAt >= 0.05) {
          lastPublishAt = now;
          publishLiveLoopStates(next);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [liveLoopBusy, publishLiveLoopStates]);

  const handleSliceToBankC = useCallback(
    (slices: SampleSlice[], modeLabel: string) => {
      ensureAudioReady();
      const sourcePad = findPadById(selectedPadIdRef.current);
      const sourceBuf = mpcAudio.ensurePadBuffer(sourcePad);
      if (!sourceBuf) {
        notify('Select a non-empty pad before slicing.', 'error');
        return;
      }

      setPadBanks((prev) => {
        const nextC = prev.C.map((p, idx) => {
          const sl = slices[idx];
          if (!sl) return p;
          mpcAudio.setPadBuffer(p.id, sourceBuf);
          return {
            ...p,
            name: `${sourcePad.shortLabel} Slice ${idx + 1}`,
            shortLabel: `SLC ${String(idx + 1).padStart(2, '0')}`,
            recipeId: sourcePad.recipeId,
            sourcePadId: sourcePad.id,
            startNorm: sl.startNorm,
            endNorm: sl.endNorm,
            chokeGroup: 3,
            color: 'violet' as const,
          };
        });
        return { ...prev, C: nextC };
      });
      setActiveBank('C');
      setSelectedPadId('C01');
      setBufferRevision((r) => r + 1);
      commitHistory();
      notify(`${modeLabel}: assigned ${slices.length} slices of ${sourcePad.name} to Bank C.`, 'success');
    },
    [commitHistory, ensureAudioReady, findPadById, notify]
  );

  const handleAuditionSlice = useCallback(
    (slice: SampleSlice, opts?: { reverse?: boolean; pitch?: number }) => {
      ensureAudioReady();
      const pad = findPadById(selectedPadIdRef.current);
      mpcAudio.ensurePadBuffer(pad);
      mpcAudio.triggerPad(pad, 0.92, {
        startNorm: slice.startNorm,
        endNorm: slice.endNorm,
        reverse: opts?.reverse ? !pad.reverse : pad.reverse,
        tuneSemitones: pad.tune + (opts?.pitch ?? 0),
        chokeGroupOverride: 9,
        padLookup: lookupPadById,
      });
      flashPadVisual(pad.id);
      setBufferRevision((r) => r + 1);
    },
    [ensureAudioReady, findPadById, flashPadVisual]
  );

  const handleChopFlipStateSync = useCallback((slices: SampleSlice[], slots: ChopSlot[]) => {
    chopFlipSlicesRef.current = slices;
    chopFlipSlotsRef.current = slots;
  }, []);

  const handleToggleChopFlipPlay = useCallback(
    (slices: SampleSlice[], slots: ChopSlot[]) => {
      ensureAudioReady();
      chopFlipSlicesRef.current = slices;
      chopFlipSlotsRef.current = slots;
      if (isFlipPlaying) {
        stopChopFlip();
      } else {
        if (isPlayingRef.current) stopSequencer();
        const pad = findPadById(selectedPadIdRef.current);
        if (!mpcAudio.ensurePadBuffer(pad)) {
          notify('Select or load a non-empty sample before playing Chop Flip.', 'error');
          return;
        }
        setIsFlipPlaying(true);
      }
    },
    [ensureAudioReady, findPadById, isFlipPlaying, notify, stopChopFlip, stopSequencer]
  );

  const handleSendChopFlipToSequencer = useCallback(
    (slices: SampleSlice[], slots: ChopSlot[]) => {
      ensureAudioReady();
      const sourcePad = findPadById(selectedPadIdRef.current);
      const sourceBuf = mpcAudio.ensurePadBuffer(sourcePad);
      if (!sourceBuf) {
        notify('Select a non-empty pad before sending Chop Flip to Sequencer.', 'error');
        return;
      }
      stopChopFlip();

      const reversedSliceSet = new Set<number>();
      slots.forEach((slot) => {
        if (!slot.muted && slot.reverse) reversedSliceSet.add(slot.sliceIndex);
      });

      const currentBankC = padBanksRef.current.C;
      const nextBankC = currentBankC.map((p, idx) => {
        const sl = slices[idx];
        if (!sl) return p;
        mpcAudio.setPadBuffer(p.id, sourceBuf);
        return {
          ...p,
          name: `${sourcePad.shortLabel} Chop ${idx + 1}`,
          shortLabel: `CHP ${String(idx + 1).padStart(2, '0')}`,
          recipeId: sourcePad.recipeId,
          sourcePadId: sourcePad.id,
          startNorm: sl.startNorm,
          endNorm: sl.endNorm,
          reverse: reversedSliceSet.has(idx) ? !sourcePad.reverse : sourcePad.reverse,
          chokeGroup: 3,
          color: 'violet' as const,
        };
      });

      setPadBanks((prev) => ({ ...prev, C: nextBankC }));
      const seqIdx = activeSeqIndexRef.current;
      setSequences((prev) =>
        prev.map((seq, idx) =>
          idx === seqIdx ? applyChopArrangementToSequence(seq, slots, slices, nextBankC) : seq
        )
      );
      setBufferRevision((r) => r + 1);
      setActiveScreen('sequencer');
      commitHistory();
      notify(
        `Sent ${slots.filter((s) => !s.muted).length} rearranged chops of "${sourcePad.name}" to Bank C & Sequencer.`,
        'success'
      );
    },
    [commitHistory, ensureAudioReady, findPadById, notify, stopChopFlip]
  );

  // -------------------------
  // SEND SYNTH TO PADS: render the current patch as a scale across pads
  // -------------------------
  const handleBounceSynthToPads = useCallback(
    async (opts: {
      mode: 'single' | 'scale8' | 'scale16';
      bank: PadBankId;
      rootPitchClass: string;
      startOctave: number;
      scale: SynthPadScaleId;
      holdSec: number;
    }) => {
      if (isBouncingSynthToPads) return;
      setIsBouncingSynthToPads(true);
      try {
        ensureAudioReady();
        const sourcePatch = patchRef.current;
        const singlePadId = selectedPadIdRef.current;
        const generation = projectGenerationRef.current;
        const notes = buildPadScaleNotes({
          rootPitchClass: opts.rootPitchClass,
          startOctave: opts.startOctave,
          scale: opts.scale,
          count: opts.mode === 'single' ? 1 : opts.mode === 'scale8' ? 8 : 16,
        });
        const padIds =
          opts.mode === 'single'
            ? [findPadById(singlePadId).id]
            : padBanksRef.current[opts.bank].slice(0, notes.length).map((p) => p.id);

        // Render everything before touching any pad, so a failed note leaves the kit unchanged
        const buffers: AudioBuffer[] = [];
        for (const noteName of notes) {
          buffers.push(await renderSynthNoteToBuffer({ patch: sourcePatch, noteName, holdSec: opts.holdSec }));
        }
        if (projectGenerationRef.current !== generation) {
          notify('Project changed while rendering. No pads were written.', 'info');
          return;
        }

        padIds.forEach((padId, i) => {
          mpcAudio.stopPadVoices(padId);
          mpcAudio.clearPadBuffer(padId);
          mpcAudio.setPadBuffer(padId, buffers[i]);
        });
        // Built from the latest banks so edits made during the render survive
        const nextBanks = { ...padBanksRef.current };
        for (const bank of PAD_BANK_IDS) {
          if (!nextBanks[bank].some((p) => padIds.includes(p.id))) continue;
          nextBanks[bank] = nextBanks[bank].map((pad) => {
            const i = padIds.indexOf(pad.id);
            return i >= 0 ? buildSynthPadPatch(pad, sourcePatch.name, notes[i]) : pad;
          });
        }
        replacePadBanks(nextBanks);
        if (opts.mode !== 'single') setActiveBank(opts.bank);
        setSelectedPadId(padIds[0]);
        setBufferRevision((r) => r + 1);
        commitHistory();
        notify(
          opts.mode === 'single'
            ? `Sent "${sourcePatch.name}" (${notes[0]}) to pad ${padIds[0]}.`
            : `Sent "${sourcePatch.name}" (${notes.join(' ')}) to Bank ${opts.bank} pads ${padIds[0]}–${padIds[padIds.length - 1]}.`,
          'success'
        );
      } catch (err: any) {
        notify(err?.message || 'Could not send the synth to pads.', 'error');
      } finally {
        setIsBouncingSynthToPads(false);
      }
    },
    [commitHistory, ensureAudioReady, findPadById, isBouncingSynthToPads, notify, replacePadBanks]
  );

  // -------------------------
  // CHOP STUDIO: slices -> Drum Program -> pads (+ track)
  // -------------------------
  const applyChopProgram = useCallback(
    (req: ProgramRequest) => {
      ensureAudioReady();
      const trimmed = req.sample.trimStartFrame > 0 || req.sample.trimEndFrame < req.sample.totalFrames;
      const { sample: progSample, slices: progSlices } =
        req.autoCrop && trimmed ? cropSampleToTrimWithSlices(req.sample, req.slices) : { sample: req.sample, slices: req.slices };
      const buffer = sampleToAudioBuffer(progSample);
      if (!buffer) {
        notify('Audio is not ready yet. Tap any pad once, then try again.', 'error');
        return null;
      }
      const program = slicesToDrumProgram(progSample, progSlices, {
        name: req.name,
        attackMs: req.attackMs,
        releaseMs: req.releaseMs,
      });
      const patches = programToPadPatches(progSample, program, req.startBank, { chokeGroup: req.chokeGroup });
      if (patches.length === 0) {
        notify('No slices to convert.', 'error');
        return null;
      }
      const byId = new Map(patches.map((p) => [p.padId, p.patch]));
      patches.forEach((p) => {
        mpcAudio.stopPadVoices(p.padId);
        mpcAudio.setPadBuffer(p.padId, buffer);
      });
      const nextBanks = { ...padBanksRef.current };
      (Object.keys(nextBanks) as PadBankId[]).forEach((bank) => {
        if (!patches.some((p) => p.bank === bank)) return;
        nextBanks[bank] = nextBanks[bank].map((pad) => {
          const patch = byId.get(pad.id);
          return patch ? { ...pad, ...patch } : pad;
        });
      });
      padBanksRef.current = nextBanks;
      setPadBanks(nextBanks);
      setActiveBank(req.startBank);
      setSelectedPadId(patches[0].padId);
      setBufferRevision((r) => r + 1);
      return { program, padIds: patches.map((p) => p.padId), dropped: program.pads.length - patches.length };
    },
    [ensureAudioReady, notify]
  );

  const handleCreateChopProgram = useCallback(
    (req: ProgramRequest) => {
      const res = applyChopProgram(req);
      if (!res) return;
      if (req.assignToTrack) {
        const seqIdx = activeSeqIndexRef.current;
        setSequences((prev) =>
          prev.map((seq, idx) => (idx === seqIdx ? addProgramTracks(seq, res.padIds, res.program.name) : seq))
        );
      }
      commitHistory();
      const first = res.padIds[0];
      const last = res.padIds[res.padIds.length - 1];
      notify(
        `Program "${res.program.name}": ${res.padIds.length} slices on pads ${first}–${last}` +
          (req.assignToTrack ? ', tracks added to the current sequence.' : '.') +
          (res.dropped > 0 ? ` ${res.dropped} slices didn't fit.` : ''),
        'success'
      );
    },
    [applyChopProgram, commitHistory, notify]
  );

  const handleSendChopArrangement = useCallback(
    (req: ProgramRequest & { slots: ArrangeSlot[]; stepsPerSlot: 1 | 2 | 4 }) => {
      const bpmNow = bpmRef.current;
      // Pads stop where the arrangement slot ends (like the preview), and the program
      // starts on a bank with room for every slice.
      const res = applyChopProgram({
        ...req,
        startBank: bankForSliceCount(req.slices.length, req.startBank),
        slices: clipSlicesToSlot(req.slices, req.stepsPerSlot, bpmNow, req.sample.sampleRate),
      });
      if (!res) return;
      stopChopPlayback();
      const padIdsBySlice: (string | null)[] = req.slices.map((_, i) => res.padIds[i] ?? null);
      const nextIdx = sequencesRef.current.length;
      const seqs = arrangementToSequences(req.slots, req.stepsPerSlot, padIdsBySlice, {
        id: `seq-chop-${Date.now().toString(36)}`,
        name: `${res.program.name} Flip`,
        bpm: bpmNow,
        swing,
      });
      setSequences((prev) => [...prev, ...seqs]);
      setActiveSeqIndex(nextIdx);
      setCurrentStep(0);
      setActiveScreen('sequencer');
      commitHistory();
      const first = res.padIds[0];
      const last = res.padIds[res.padIds.length - 1];
      notify(
        seqs.length === 1
          ? `Sent the arrangement to new sequence "${seqs[0].name}" (pads ${first}–${last}).`
          : `Sent the arrangement to ${seqs.length} new sequences "${seqs[0].name}"… (pads ${first}–${last}). Chain them in Song mode.`,
        'success'
      );
    },
    [applyChopProgram, commitHistory, notify, swing]
  );

  const handleBounceChopFlipToBankD = useCallback(
    async (slices: SampleSlice[], slots: ChopSlot[]) => {
      if (isBouncingFlip) return;
      ensureAudioReady();
      const sourcePad = findPadById(selectedPadIdRef.current);
      const sourceBuf = mpcAudio.ensurePadBuffer(sourcePad);
      if (!sourceBuf) {
        notify('Select a non-empty pad before saving a Chop Flip.', 'error');
        return;
      }
      setIsBouncingFlip(true);
      try {
        const result = await renderChopFlipToWav({
          pad: sourcePad,
          sourceBuffer: sourceBuf,
          slices,
          slots,
          bpm: bpmRef.current,
          swing: swingRef.current,
          bars: 1,
          masterVolume,
        });

        const bankD = padBanksRef.current.D;
        const emptyPad = bankD.find((p) => p.recipeId === 'empty' && !p.hasCustomSample);
        const targetPad = emptyPad || bankD[0];

        mpcAudio.setPadBuffer(targetPad.id, result.audioBuffer);
        const cleanLabel = `${sourcePad.shortLabel.slice(0, 4)} FLP`.toUpperCase();
        handleUpdatePad(targetPad.id, {
          name: `${sourcePad.shortLabel} Flip (${bpmRef.current} BPM)`,
          shortLabel: cleanLabel,
          recipeId: 'custom',
          startNorm: 0,
          endNorm: 1,
          reverse: false,
          tune: 0,
          fineTune: 0,
          hasCustomSample: true,
          color: 'amber',
        });
        setActiveBank('D');
        setSelectedPadId(targetPad.id);
        setBufferRevision((r) => r + 1);
        notify(
          `Saved rearranged flip (${result.durationSec}s) to Bank D pad ${targetPad.id}.`,
          'success'
        );
      } catch (err: any) {
        notify(err?.message || 'Could not bounce Chop Flip to Bank D.', 'error');
      } finally {
        setIsBouncingFlip(false);
      }
    },
    [ensureAudioReady, findPadById, handleUpdatePad, isBouncingFlip, masterVolume, notify]
  );

  const handleExportChopFlipWav = useCallback(
    async (slices: SampleSlice[], slots: ChopSlot[]) => {
      if (isBouncingFlip) return;
      ensureAudioReady();
      const sourcePad = findPadById(selectedPadIdRef.current);
      const sourceBuf = mpcAudio.ensurePadBuffer(sourcePad);
      if (!sourceBuf) {
        notify('Select a non-empty pad before exporting a Chop Flip WAV.', 'error');
        return;
      }
      setIsBouncingFlip(true);
      try {
        const result = await renderChopFlipToWav({
          pad: sourcePad,
          sourceBuffer: sourceBuf,
          slices,
          slots,
          bpm: bpmRef.current,
          swing: swingRef.current,
          bars: 2,
          masterVolume,
        });

        const url = URL.createObjectURL(result.blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = result.filename;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);

        const kb = Math.round(result.byteLength / 1024);
        notify(`Downloaded Chop Flip WAV: ${result.filename} (${result.durationSec}s · ${kb} KB)`, 'success');
      } catch (err: any) {
        notify(err?.message || 'Failed to export Chop Flip WAV.', 'error');
      } finally {
        setIsBouncingFlip(false);
      }
    },
    [ensureAudioReady, findPadById, isBouncingFlip, masterVolume, notify]
  );

  const handleDetectRootNote = useCallback(() => {
    const pad = selectedPadConfig;
    ensureAudioReady();
    // The factory preview is only a valid stand-in when the pad still plays its recipe sound.
    const buffer =
      mpcAudio.ensurePadBuffer(pad) || (pad.hasCustomSample ? null : getPreviewPadBuffer(pad.recipeId));
    if (!buffer || buffer.length === 0) {
      notify(`No audio on ${pad.name} to analyse yet.`, 'error');
      return;
    }

    let samples: Float32Array;
    if (buffer.numberOfChannels > 1) {
      samples = new Float32Array(buffer.length);
      for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
        const data = buffer.getChannelData(ch);
        for (let i = 0; i < data.length; i++) samples[i] += data[i];
      }
      const scale = 1 / buffer.numberOfChannels;
      for (let i = 0; i < samples.length; i++) samples[i] *= scale;
    } else {
      samples = buffer.getChannelData(0);
    }

    const detected = detectSampleRootNote(samples, buffer.sampleRate, pad.startNorm, pad.endNorm);
    if (!detected) {
      notify('No clear pitch detected — sample looks percussive/unpitched. You can set a keynote manually.', 'info');
      return;
    }
    const cents = Math.round(detected.centsOffset);
    const centsLabel = `${cents > 0 ? '+' : cents < 0 ? '−' : '±'}${Math.abs(cents)}¢`;
    handleUpdatePad(pad.id, { rootNote: detected.noteName });
    notify(`Detected keynote ${detected.noteName} (${detected.frequencyHz.toFixed(1)} Hz, ${centsLabel})`, 'success');
  }, [ensureAudioReady, handleUpdatePad, notify, selectedPadConfig]);

  // -------------------------
  // WEB MIDI HARDWARE ROUTER & EXTERNAL SYNC (PR 02 + PR 13)
  // -------------------------
  // Program Change bursts (e.g. knob sweeps) coalesce: only the newest request is applied ("last one wins")
  // so a slow kit/buffer swap can never leave stale audio from an earlier program behind.
  // Drum (padChannel) and Synth (keyChannel) Program Changes use independent counters so a
  // simultaneous pair in the same event-loop turn never suppresses each other.
  const drumProgramChangeSeqRef = useRef(0);
  const synthProgramChangeSeqRef = useRef(0);
  const padChannelForProgramChangeRef = useRef(10);
  const applyProgramChangeRef = useRef<(program: number, channel: number) => void>(() => {});
  const handleMidiProgramChange = useCallback((program: number, channel: number) => {
    const isDrum = channel === padChannelForProgramChangeRef.current;
    const seqRef = isDrum ? drumProgramChangeSeqRef : synthProgramChangeSeqRef;
    const seq = ++seqRef.current;
    window.setTimeout(() => {
      if (seq !== seqRef.current) return;
      applyProgramChangeRef.current(program, channel);
    }, 0);
  }, []);

  // Emulators screen: FM-1 / DX7 take live notes from MIDI keyboards, computer keys and the on-screen keybed.
  const sendEmulatorNote = useCallback((midiNote: number, down: boolean, velocity = 100): boolean => {
    const target = resolveEmulatorNoteTarget(
      activeScreenRef.current,
      emulatorViewRef.current,
      fm1Host.getTelemetry().status === 'running'
    );
    if (!target) return false;
    const host = target === 'dx7' ? dx7Host : fm1Host;
    if (down) host.noteOn(midiNote, velocity);
    else host.noteOff(midiNote);
    return true;
  }, []);
  const heldEmulatorKeysRef = useRef(new HeldKeyNotes());
  // On-screen keybed: note name -> MIDI note actually sent to an emulator, so noteOff always matches
  const keybedEmulatorNotesRef = useRef(new Map<string, number>());
  // MIDI-keyboard notes sent to an emulator, so their note-off still reaches it after a screen change
  const midiEmulatorNotesRef = useRef(new Set<number>());
  // Release even if the screen changed since the press: a stuck note is worse than a redundant noteOff
  const releaseEmulatorMidi = useCallback((midiNote: number) => {
    fm1Host.noteOff(midiNote);
    dx7Host.noteOff(midiNote);
  }, []);
  const releaseAllEmulatorNotes = useCallback(() => {
    for (const m of heldEmulatorKeysRef.current.releaseAll()) releaseEmulatorMidi(m);
    for (const m of keybedEmulatorNotesRef.current.values()) releaseEmulatorMidi(m);
    keybedEmulatorNotesRef.current.clear();
    for (const m of midiEmulatorNotesRef.current) releaseEmulatorMidi(m);
    midiEmulatorNotesRef.current.clear();
  }, [releaseEmulatorMidi]);
  // Stage Rack (3-Section Live Rack): receives live notes from MIDI keyboards, computer keys, and MpcKeybed.
  const stageRackRef = useRef<StageRackHandle | null>(null);
  const heldStageRackKeysRef = useRef(new HeldKeyNotes());
  const keybedStageRackNotesRef = useRef(new Map<string, number>());
  const midiStageRackNotesRef = useRef(new Set<number>());
  const resolveStageRackAudioTarget = useCallback(() => {
    ensureAudioReady();
    return {
      ctx: mpcAudio.ctx,
      destination: mpcAudio.getSubmixBus('sub1') ?? mpcAudio.ctx?.destination ?? null,
    };
  }, [ensureAudioReady]);

  // HyperRiff Audio-to-MIDI & Yamaha Style Maker state + handoffs
  const [incomingStyleMidi, setIncomingStyleMidi] = useState<{
    parsed: ParsedMidiFile;
    name: string;
    token: number;
  } | null>(null);
  const [styleLiveChord, setStyleLiveChord] = useState<LiveChord | null>(null);
  const heldStyleNotesRef = useRef<Set<number>>(new Set());

  const handleLoadSelectedPadForRiff = useCallback(async () => {
    ensureAudioReady();
    const pad = findPadById(selectedPadIdRef.current);
    const buffer = mpcAudio.ensurePadBuffer(pad);
    if (!buffer) return null;
    const mono = new Float32Array(buffer.length);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const ch = buffer.getChannelData(c);
      for (let i = 0; i < buffer.length; i++) mono[i] += ch[i] / buffer.numberOfChannels;
    }
    return { samples: mono, sampleRate: buffer.sampleRate, name: pad.name };
  }, [ensureAudioReady, findPadById]);

  const handleSendRiffToPolySeq = useCallback(
    (nextPattern: PolyPattern) => {
      setPolyPattern(nextPattern);
      setActiveScreen('polyseq');
      notify(`Sent "${nextPattern.name}" to Poly Seq.`, 'success');
    },
    [notify, setPolyPattern]
  );

  const handleSendRiffToStyleMaker = useCallback(
    (parsed: ParsedMidiFile, name: string) => {
      setIncomingStyleMidi({ parsed, name, token: Date.now() });
      setActiveScreen('stylemaker');
    },
    []
  );
  const releaseAllStageRackNotes = useCallback(() => {
    for (const m of heldStageRackKeysRef.current.releaseAll()) stageRackRef.current?.noteOff(m);
    for (const m of keybedStageRackNotesRef.current.values()) stageRackRef.current?.noteOff(m);
    keybedStageRackNotesRef.current.clear();
    for (const m of midiStageRackNotesRef.current) stageRackRef.current?.noteOff(m);
    midiStageRackNotesRef.current.clear();
    stageRackRef.current?.stopAll();
  }, []);

  // Whenever the screen or emulator changes, drop every held emulator or Stage Rack note.
  useEffect(() => {
    releaseAllEmulatorNotes();
    if (activeScreen !== 'stagerack') {
      releaseAllStageRackNotes();
    }
  }, [activeScreen, emulatorView, releaseAllEmulatorNotes, releaseAllStageRackNotes]);

  const midi = useMidiInputs({
    bpm,
    onNoteOn: (noteName, velocity) => {
      ensureAudioReady();
      {
        const m = noteNameToMidi(noteName);
        if (activeScreenRef.current === 'stagerack') {
          stageRackRef.current?.noteOn(m, velocity);
          midiStageRackNotesRef.current.add(m);
          return;
        }
        if (sendEmulatorNote(m, true, Math.round(velocity * 127))) {
          midiEmulatorNotesRef.current.add(m);
          return;
        }
      }
      triggerNoteOn(noteName, velocity, false, 'midi');
    },
    onNoteOff: (noteName) => {
      {
        const m = noteNameToMidi(noteName);
        if (midiStageRackNotesRef.current.delete(m)) {
          stageRackRef.current?.noteOff(m);
          return;
        }
        if (midiEmulatorNotesRef.current.delete(m)) {
          releaseEmulatorMidi(m);
          return;
        }
      }
      triggerNoteOff(noteName, 'midi');
    },
    onPadDown: (padIndex, velocity) => {
      ensureAudioReady();
      handlePadDown(padIndex, velocity);
    },
    onPadUp: (padIndex) => {
      handlePadUp(padIndex);
    },
    onSceneLaunch: (slotIndex) => {
      handleLaunchSceneSlot(slotIndex);
    },
    onToggleHold: () => {
      handleToggleFlowHold();
    },
    onPerformFx: (fxId, normalized) => {
      handlePerformFxRef.current(fxId, normalized);
    },
    onPadFxKnob: (knobIndex, normalized) => {
      handlePadFxKnobRef.current(knobIndex, normalized);
    },
    onModWheel: (norm) => {
      if (activeScreenRef.current === 'stagerack') {
        stageRackRef.current?.setRotarySpeed(norm >= 0.5 ? 'fast' : 'slow');
        setModWheel(norm);
        return;
      }
      if (resolveEmulatorNoteTarget(activeScreenRef.current, emulatorViewRef.current, fm1Host.getTelemetry().status === 'running') === 'fm1') {
        fm1Host.sendModWheel(norm);
        setModWheel(norm);
        return;
      }
      setModWheel(norm);
      const cutoff = Math.round(180 + norm * norm * 10500);
      setPatch((prev) => {
        const next = { ...prev, filter: { ...prev.filter, frequency: cutoff } };
        mpcAudio.applyPatch(next);
        return next;
      });
    },
    onPitchBend: (semitones) => {
      if (resolveEmulatorNoteTarget(activeScreenRef.current, emulatorViewRef.current, fm1Host.getTelemetry().status === 'running') === 'fm1') {
        fm1Host.sendPitchBend(semitones);
        setPitchBend(semitones);
        return;
      }
      setPitchBend(semitones);
      mpcAudio.setPitchBend(semitones);
    },
    onTransportAction: (action) => {
      if (action === 'play') handleTogglePlay();
      else if (action === 'stop') stopSequencer();
      else if (action === 'record') handleToggleRecord();
      else if (action === 'overdub') handleToggleOverdub();
      else if (action === 'loop') handleToggleSongMode();
      else if (action === 'undo') handleUndo();
      else if (action === 'hold') handleToggleFlowHold();
    },
    onChopTap: () => {
      if (chopTapRef.current) {
        chopTapRef.current();
        return true;
      }
      return false;
    },
    onPolyCc: (channel, cc, value) => {
      const learn = polyLearnRef.current;
      if (learn) {
        updatePolyBindings(bindControl(polyBindingsRef.current, learn, { channel, cc }));
        setPolyLearn(null);
        return true;
      }
      const id = findControlForCc(polyBindingsRef.current, channel, cc);
      if (!id) return false;
      const pressed = controlKind(id) === 'button' ? polyCcTrackerRef.current.press(id, value) : false;
      const res = applyPolyControl(polyBankRef.current, id, value, pressed);
      if (res.bank !== polyBankRef.current) setPolyBank(res.bank);
      if (res.command === 'togglePlay') polyActionsRef.current.togglePlay();
      if (res.command === 'snapshot') polyActionsRef.current.snapshot();
      return true;
    },
    onExternalBpm: (extBpm) => {
      if (polyFollowClockRef.current) {
        const tempo = Math.max(30, Math.min(300, Math.round(extBpm)));
        setPolyBank((b) => ({
          ...b,
          families: b.families.map((f) => (f.id === b.playId && f.pattern.bpm !== tempo ? { ...f, pattern: { ...f.pattern, bpm: tempo } } : f)),
        }));
      }
      const clamped = Math.max(40, Math.min(200, Math.round(extBpm)));
      if (clamped !== bpmRef.current) {
        setBpm(clamped);
        if (timelineSessionRef.current) {
          const updated = { ...timelineSessionRef.current, bpm: clamped };
          timelineSessionRef.current = updated;
          setTimelineSession(updated);
        }
      }
    },
    onExternalStart: () => {
      polyPendingBeatsRef.current = 0;
      if (polyFollowClockRef.current && !polyDriverRef.current?.running) polyActionsRef.current.togglePlay();
      ensureAudioReady();
      if (playbackSourceRef.current === 'timeline' && timelineSessionRef.current) {
        const startTick = timelineSessionRef.current.loopEnabled
          ? (timelineSessionRef.current.loopStartTick ?? 0)
          : 0;
        timelinePlayheadTickRef.current = startTick;
        setTimelinePlayheadTick(startTick);
        setCurrentStep(Math.floor(startTick / TICKS_PER_SIXTEENTH));
        isTimelinePausedRef.current = false;
        setIsTimelinePaused(false);
        if (isPlayingRef.current) setTransportRun((n) => n + 1);
        setIsPlaying(true);
        return;
      }
      if (playbackSourceRef.current === 'flow' && flowArrangementRef.current?.enabled) {
        startFlowPlayback();
        return;
      }
      currentStepRef.current = 0;
      stackStepRef.current = 0;
      setCurrentStep(0);
      setStackStep(0);
      if (isPlayingRef.current) setTransportRun((n) => n + 1);
      setIsPlaying(true);
    },
    onExternalContinue: () => {
      if (polyFollowClockRef.current && !polyDriverRef.current?.running) {
        polyActionsRef.current.togglePlay();
        if (polyPendingBeatsRef.current > 0) polyDriverRef.current?.seekBeats(polyPendingBeatsRef.current);
      }
      ensureAudioReady();
      if (isPlayingRef.current) return;
      if (playbackSourceRef.current === 'timeline' && timelineSessionRef.current) {
        isTimelinePausedRef.current = false;
        setIsTimelinePaused(false);
        setIsPlaying(true);
        return;
      }
      setIsPlaying(true);
    },
    onExternalStop: () => {
      if (polyFollowClockRef.current && polyDriverRef.current?.running) polyActionsRef.current.togglePlay();
      if (isPlayingRef.current) {
        stopSequencer();
      }
    },
    onExternalSongPosition: (midiBeats, tick) => {
      if (polyFollowClockRef.current) {
        // MIDI beats are 16th notes; Poly Seq positions are in quarter-note beats
        const beats = Math.max(0, midiBeats) / 4;
        polyPendingBeatsRef.current = beats;
        if (polyDriverRef.current?.running) polyDriverRef.current.seekBeats(beats);
      }
      if (playbackSourceRef.current === 'timeline' && timelineSessionRef.current) {
        handleSeekTimelineTick(tick);
      } else {
        const step = Math.max(0, Math.round(midiBeats));
        currentStepRef.current = step;
        stackStepRef.current = step;
        setCurrentStep(step);
        setStackStep(step);
      }
    },
    onClockLost: (reason) => {
      if (polyFollowClockRef.current && polyDriverRef.current?.running) polyActionsRef.current.togglePlay();
      mpcAudio.cancelScheduledNotes();
      if (isPlayingRef.current || countingInRef.current) {
        stopSequencer();
      }
      notify(reason, 'error');
    },
    onProgramChange: handleMidiProgramChange,
  });
  midiPanicRef.current = midi.panicMidi;
  polySendMidiRef.current = midi.sendMidiOut;
  // Always applies with the latest render's closures (the debounce below fires after a tick)
  padChannelForProgramChangeRef.current = midi.profile.padChannel;
  applyProgramChangeRef.current = (program, channel) => {
    if (channel === midi.profile.padChannel) {
      const programs = getSyncedPrograms();
      if (programs.length === 0) return;
      const target = programs[program % programs.length];
      ensureAudioReady();
      handleSelectProgram(target.id);
      notify(`PC ${program} → Kit "${target.name}"`, 'info');
      return;
    }
    const entry = SOUND_DESIGN_CATALOG[program % SOUND_DESIGN_CATALOG.length];
    const preset = entry ? getSoundDesignPatchById(entry.id) : null;
    if (!entry || !preset) return;
    ensureAudioReady();
    applyNewPatch(JSON.parse(JSON.stringify(preset)));
    notify(`PC ${program} → Patch "${entry.name}"`, 'info');
  };

  // Sync visible bank's loop-pad LEDs to the selected MIDI LED output port (controller-dependent)
  const [ledBlinkOn, setLedBlinkOn] = useState(true);
  const hasQueuedVisiblePad = useMemo(
    () =>
      padBanks[activeBank].some((p) => {
        const st = liveLoopStates[p.id]?.status;
        return st === 'queued-start' || st === 'queued-stop';
      }),
    [activeBank, liveLoopStates, padBanks]
  );

  useEffect(() => {
    if (!midi.profile.ledFeedbackEnabled || !midi.resolvedLedOutPortId || !hasQueuedVisiblePad) {
      setLedBlinkOn(true);
      return;
    }
    const id = window.setInterval(() => setLedBlinkOn((v) => !v), 250);
    return () => window.clearInterval(id);
  }, [hasQueuedVisiblePad, midi.profile.ledFeedbackEnabled, midi.resolvedLedOutPortId]);

  const sendPadLedStateRef = useRef(midi.sendPadLedState);
  sendPadLedStateRef.current = midi.sendPadLedState;
  const clearPadLedsRef = useRef(midi.clearPadLeds);
  clearPadLedsRef.current = midi.clearPadLeds;

  useEffect(() => {
    if (!midi.profile.ledFeedbackEnabled || !midi.resolvedLedOutPortId) {
      clearPadLedsRef.current();
      return;
    }
    const bankPads = padBanks[activeBank];
    for (const pad of bankPads) {
      const hasAudio = pad.triggerMode === 'loop' && !!pad.hasCustomSample;
      const status: LiveLoopPadStatus = liveLoopStates[pad.id]?.status ?? (hasAudio ? 'stopped' : 'empty');
      const isQueued = status === 'queued-start' || status === 'queued-stop';
      const velocity = isQueued && !ledBlinkOn ? 0 : getLoopPadLedVelocity(status, hasAudio);
      sendPadLedStateRef.current(pad.index, velocity);
    }
  }, [
    activeBank,
    ledBlinkOn,
    liveLoopStates,
    midi.profile.bankBMode,
    midi.profile.ledFeedbackEnabled,
    midi.profile.padChannel,
    midi.profile.padMapPreset,
    midi.resolvedLedOutPortId,
    padBanks,
  ]);

  // Transmit MIDI Start (0xFA) / Continue (0xFB) / Stop (0xFC) when role === 'send'
  const prevSyncPlayingRef = useRef(false);
  const prevSyncRunRef = useRef(transportRun);
  padFxPickupModeRef.current = midi.profile.pickupMode;
  const notifySyncStartRef = useRef(midi.notifySyncTransportStart);
  notifySyncStartRef.current = midi.notifySyncTransportStart;
  const notifySyncStopRef = useRef(midi.notifySyncTransportStop);
  notifySyncStopRef.current = midi.notifySyncTransportStop;

  useEffect(() => {
    const wasPlaying = prevSyncPlayingRef.current;
    const runChanged = prevSyncRunRef.current !== transportRun;
    prevSyncPlayingRef.current = isPlaying;
    prevSyncRunRef.current = transportRun;

    if (isPlaying && (!wasPlaying || runChanged)) {
      const isTimelineResume =
        playbackSourceRef.current === 'timeline' && timelinePlayheadTickRef.current > 0;
      const sppBeats = isTimelineResume
        ? Math.floor(timelinePlayheadTickRef.current / TICKS_PER_SIXTEENTH)
        : 0;
      notifySyncStartRef.current(isTimelineResume, sppBeats);
    } else if (!isPlaying && wasPlaying) {
      notifySyncStopRef.current();
    }
  }, [isPlaying, transportRun]);

  // -------------------------
  // COMPUTER KEYBOARD SHORTCUTS (PADS vs PIANO + SPACE TRANSPORT)
  // -------------------------
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // The shortcuts dialog owns the keyboard (it closes itself on Escape)
      if (showShortcutsRef.current || newProjectDialog.current?.open) return;
      // Only text entry swallows keys: range faders and buttons still play pads
      if (isTextEntryTarget(document.activeElement)) return;

      const key = e.key.toLowerCase();

      const onPianoRoll = activeScreenRef.current === 'pianoroll';
      const pianoSeq = sequencesRef.current[activeSeqIndexRef.current];
      const pianoNotes = pianoSeq?.pianoRollNotes ?? [];

      // Modifier chords first, so Ctrl+Z / Ctrl+Y never reach Pad Z or the piano
      if (e.ctrlKey || e.metaKey || e.altKey) {
        if ((e.ctrlKey || e.metaKey) && !e.altKey) {
          if (key === 'z' && !e.shiftKey) {
            e.preventDefault();
            if (!e.repeat) handleUndo();
          } else if ((key === 'z' && e.shiftKey) || key === 'y') {
            e.preventDefault();
            if (!e.repeat) handleRedo();
          } else if (onPianoRoll && pianoSeq && key === 'b' && !e.shiftKey) {
            e.preventDefault();
            if (e.repeat) return;
            // An undo can leave stale ids selected; like the Duplicate button, only count real notes
            const selected = selectedPianoNoteIdsRef.current;
            const liveIds = pianoNotes.filter((n) => selected.has(n.id)).map((n) => n.id);
            const result = duplicateSelectionNextBar(pianoNotes, liveIds, pianoSeq.stepsCount);
            if (result.newIds.length === 0) {
              notify('No room to duplicate: lengthen the sequence or move the notes earlier.', 'info');
              return;
            }
            setPianoRollNotes(pianoSeq.id, result.notes);
            setSelectedPianoNoteIds(new Set(result.newIds));
            commitHistory();
            notify(
              `Duplicated ${result.newIds.length} ${result.newIds.length === 1 ? 'note' : 'notes'} to the next bar.`,
              'success'
            );
          } else if (onPianoRoll && key === 'a' && !e.shiftKey) {
            e.preventDefault();
            setSelectedPianoNoteIds(new Set(pianoNotes.map((n) => n.id)));
          }
        } else if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
          // `code`, because Alt changes the typed character on some layouts
          const digit = /^Digit([1-8])$/.exec(e.code);
          if (digit) {
            e.preventDefault();
            setActiveScreen(SCREEN_HOTKEY_ORDER[Number(digit[1]) - 1]);
          }
        }
        return;
      }

      const functionKeyScreen = e.shiftKey ? undefined : FUNCTION_KEY_SCREENS[e.key];
      if (functionKeyScreen) {
        e.preventDefault();
        setActiveScreen(functionKeyScreen);
        return;
      }

      // Space belongs to a focused form control (checkbox/radio/range/select/...): let it act natively
      if (e.code === 'Space') {
        const target = (e.target instanceof HTMLElement ? e.target : document.activeElement) as HTMLElement | null;
        if (target?.closest('button') && ['harmony', 'crte'].includes(activeScreenRef.current)) return;
        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable ||
            ['checkbox', 'radio', 'switch', 'slider', 'textbox', 'combobox', 'option', 'menuitemcheckbox'].includes(
              target.getAttribute('role') ?? ''
            ))
        ) {
          return;
        }
      }

      // Piano-roll selection keys come first, so Backspace deletes notes instead of arming Hold-to-Erase
      if (onPianoRoll && pianoSeq && selectedPianoNoteIdsRef.current.size > 0) {
        const selected = selectedPianoNoteIdsRef.current;
        if (e.key === 'Escape') {
          setSelectedPianoNoteIds(new Set());
          return;
        }
        // An undo can leave ids behind that no longer match a note: those keys keep their usual job
        const hasSelection = pianoNotes.some((n) => selected.has(n.id));
        if (hasSelection && (e.key === 'Delete' || e.key === 'Backspace')) {
          e.preventDefault();
          if (e.repeat) return;
          setPianoRollNotes(pianoSeq.id, removePianoNotes(pianoNotes, selected));
          setSelectedPianoNoteIds(new Set());
          commitHistory();
          return;
        }
        if (hasSelection && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          // A focused fader keeps its arrow keys
          const el = e.target instanceof HTMLElement ? e.target : null;
          if (el && (el.getAttribute('type') === 'range' || el.getAttribute('role') === 'slider')) return;
          e.preventDefault();
          if (e.repeat) return;
          const semitones = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 12 : 1);
          const next = transposePianoNotes(pianoNotes, selected, semitones);
          if (next === pianoNotes) return;
          setPianoRollNotes(pianoSeq.id, next);
          commitHistory();
          return;
        }
      }

      if (e.repeat) {
        // Keep held Space / Backspace from scrolling or navigating back
        if (e.code === 'Space' || e.key === 'Backspace') e.preventDefault();
        return;
      }

      if (chopTapRef.current && e.key !== 'Escape' && e.key !== 'Tab') {
        e.preventDefault();
        chopTapRef.current();
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setShowShortcuts(true);
        return;
      }

      if (e.key === 'Backspace') {
        e.preventDefault();
        setEraseKeyHeld(true);
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        // A focused button would also "click" on Space keyup: blur it so Space toggles transport once
        const focused = document.activeElement as HTMLElement | null;
        if (
          focused &&
          focused !== document.body &&
          (focused.tagName === 'BUTTON' || ['button', 'tab'].includes(focused.getAttribute('role') ?? ''))
        ) {
          focused.blur();
        }
        handleTogglePlay();
        return;
      }

      // Stage Rack screen: computer keys play the 3-section live rack directly
      if (activeScreenRef.current === 'stagerack') {
        if (key === 'z') {
          setBaseOctave((o) => Math.max(1, o - 1));
          return;
        }
        if (key === 'x') {
          setBaseOctave((o) => Math.min(5, o + 1));
          return;
        }
        if (PIANO_KEY_MAP_OFFSETS[key] === undefined && PAD_KEYBOARD_SHORTCUTS[key] !== undefined) {
          e.preventDefault();
          return;
        }
        const stageMapping = PIANO_KEY_MAP_OFFSETS[key];
        if (stageMapping) {
          e.preventDefault();
          const midiNote = noteNameToMidi(`${stageMapping.note}${baseOctave + stageMapping.octaveAdd}`);
          if (heldStageRackKeysRef.current.press(key, midiNote)) {
            stageRackRef.current?.noteOn(midiNote, 0.85);
          }
          return;
        }
      }

      // Emulators screen (FM-1 / DX7): computer keys always play notes, never pads
      if (
        resolveEmulatorNoteTarget(
          activeScreenRef.current,
          emulatorViewRef.current,
          fm1Host.getTelemetry().status === 'running'
        )
      ) {
        if (key === 'z') {
          setBaseOctave((o) => Math.max(1, o - 1));
          return;
        }
        if (key === 'x') {
          setBaseOctave((o) => Math.min(5, o + 1));
          return;
        }
        // Pad shortcuts that are not note keys (Q, R, C, V, 1-4...) must not hit pads here
        if (PIANO_KEY_MAP_OFFSETS[key] === undefined && PAD_KEYBOARD_SHORTCUTS[key] !== undefined) {
          e.preventDefault();
          return;
        }
        const emuMapping = PIANO_KEY_MAP_OFFSETS[key];
        if (emuMapping) {
          e.preventDefault();
          const midi = noteNameToMidi(`${emuMapping.note}${baseOctave + emuMapping.octaveAdd}`);
          if (heldEmulatorKeysRef.current.press(key, midi)) sendEmulatorNote(midi, true, 104);
          return;
        }
      }

      if (key === 'm') {
        e.preventDefault();
        setPerformMode((m) => (m === 'mute' ? 'drums' : 'mute'));
        return;
      }

      // In Piano focus a plain L is a note, so only Shift+L switches modes there
      if (key === 'l' && (e.shiftKey || keyFocus !== 'piano')) {
        e.preventDefault();
        handleToggleSongMode();
        return;
      }

      if (keyFocus === 'pads') {
        const padIdx = PAD_KEYBOARD_SHORTCUTS[key];
        if (padIdx !== undefined) {
          e.preventDefault();
          handlePadDown(padIdx, fullLevel ? 1.0 : halfLevel ? 0.5 : 0.88);
        }
      } else {
        if (key === 'z') {
          setBaseOctave((o) => Math.max(1, o - 1));
          return;
        }
        if (key === 'x') {
          setBaseOctave((o) => Math.min(5, o + 1));
          return;
        }
        const mapping = PIANO_KEY_MAP_OFFSETS[key];
        if (mapping) {
          e.preventDefault();
          triggerNoteOn(`${mapping.note}${baseOctave + mapping.octaveAdd}`, 0.82);
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Backspace') {
        setEraseKeyHeld(false);
        return;
      }
      const key = e.key.toLowerCase();
      const heldStageMidi = heldStageRackKeysRef.current.release(key);
      if (heldStageMidi !== null) {
        stageRackRef.current?.noteOff(heldStageMidi);
        return;
      }
      // Emulator notes release by the MIDI note stored at press time, whatever the screen/octave is now
      const heldEmuMidi = heldEmulatorKeysRef.current.release(key);
      if (heldEmuMidi !== null) {
        releaseEmulatorMidi(heldEmuMidi);
        return;
      }
      if (keyFocus === 'pads') {
        const padIdx = PAD_KEYBOARD_SHORTCUTS[key];
        if (padIdx !== undefined) handlePadUp(padIdx);
      } else {
        const mapping = PIANO_KEY_MAP_OFFSETS[key];
        if (mapping) {
          triggerNoteOff(`${mapping.note}${baseOctave + mapping.octaveAdd}`);
        }
      }
    };

    // Keys released while the window is unfocused never send keyup: drop every held state
    const onBlur = () => {
      setEraseKeyHeld(false);
      releaseAllEmulatorNotes();
      releaseAllStageRackNotes();
      erasingPadsRef.current.clear();
      for (const id of noteRepeatTimersRef.current.values()) window.clearInterval(id);
      noteRepeatTimersRef.current.clear();
      for (const [padIndex, notes] of activeChordPadRef.current) {
        notes.forEach((n) => triggerNoteOff(n, 'chord-' + padIndex));
      }
      activeChordPadRef.current.clear();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    baseOctave,
    commitHistory,
    fullLevel,
    halfLevel,
    handlePadDown,
    handlePadUp,
    handleRedo,
    handleTogglePlay,
    handleToggleSongMode,
    handleUndo,
    keyFocus,
    notify,
    releaseAllEmulatorNotes,
    releaseAllStageRackNotes,
    releaseEmulatorMidi,
    sendEmulatorNote,
    setPianoRollNotes,
    triggerNoteOff,
    triggerNoteOn,
  ]);

  // -------------------------
  // TAP TEMPO & Q-LINK DEFINITIONS
  // -------------------------
  const handleTapTempo = () => {
    const now = performance.now();
    const recent = tapTimesRef.current.filter((t) => now - t < 2200);
    recent.push(now);
    tapTimesRef.current = recent.slice(-5);
    if (recent.length >= 2) {
      let total = 0;
      for (let i = 1; i < recent.length; i++) total += recent[i] - recent[i - 1];
      const avgMs = total / (recent.length - 1);
      const nextBpm = Math.max(40, Math.min(200, Math.round(60000 / avgMs)));
      setBpm(nextBpm);
    }
  };

  const qLinkParams: QLinkParam[] = useMemo(() => {
    if (qLinkBank === 'perform') {
      return PERFORM_FX.map((fx) => ({
        id: `q-perform-${fx.id}`,
        label: fx.name,
        value: performFx[fx.id],
        min: 0,
        max: 1,
        step: 0.01,
        display: `${Math.round(performFx[fx.id] * 100)}%`,
        onChange: (v: number) => handlePerformFx(fx.id, v),
      }));
    }
    if (qLinkBank === 'pad') {
      return [
        {
          id: 'q-pad-tune',
          label: 'Tune',
          value: selectedPadConfig.tune,
          min: -12,
          max: 12,
          step: 1,
          display: `${selectedPadConfig.tune >= 0 ? '+' : ''}${selectedPadConfig.tune}st`,
          onChange: (v) => handleUpdatePad(selectedPadConfig.id, { tune: v }),
        },
        {
          id: 'q-pad-cutoff',
          label: 'Cutoff',
          value: selectedPadConfig.filterCutoff,
          min: 160,
          max: 16000,
          step: 40,
          display:
            selectedPadConfig.filterCutoff >= 1000
              ? `${(selectedPadConfig.filterCutoff / 1000).toFixed(1)}k`
              : `${selectedPadConfig.filterCutoff}Hz`,
          onChange: (v) => handleUpdatePad(selectedPadConfig.id, { filterCutoff: v }),
        },
        {
          id: 'q-pad-decay',
          label: 'Decay',
          value: selectedPadConfig.decay,
          min: 0.05,
          max: 2.2,
          step: 0.05,
          display: `${selectedPadConfig.decay.toFixed(2)}s`,
          onChange: (v) => handleUpdatePad(selectedPadConfig.id, { decay: v }),
        },
        {
          id: 'q-pad-gain',
          label: 'Level',
          value: selectedPadConfig.gain,
          min: 0.1,
          max: 1.4,
          step: 0.02,
          display: `${Math.round(selectedPadConfig.gain * 100)}%`,
          onChange: (v) => handleUpdatePad(selectedPadConfig.id, { gain: v }),
        },
      ];
    }

    if (qLinkBank === 'synth') {
      return [
        {
          id: 'q-syn-cutoff',
          label: 'Cutoff',
          value: patch.filter.frequency,
          min: 100,
          max: 12000,
          step: 20,
          display: `${Math.round(patch.filter.frequency)}Hz`,
          onChange: (v) => applyNewPatch({ ...patch, filter: { ...patch.filter, frequency: v } }),
        },
        {
          id: 'q-syn-res',
          label: 'Res Q',
          value: patch.filter.Q,
          min: 0.5,
          max: 14,
          step: 0.1,
          display: patch.filter.Q.toFixed(1),
          onChange: (v) => applyNewPatch({ ...patch, filter: { ...patch.filter, Q: v } }),
        },
        {
          id: 'q-syn-atk',
          label: 'Attack',
          value: patch.envelope.attack,
          min: 0.005,
          max: 2.0,
          step: 0.01,
          display: `${patch.envelope.attack.toFixed(2)}s`,
          onChange: (v) => applyNewPatch({ ...patch, envelope: { ...patch.envelope, attack: v } }),
        },
        {
          id: 'q-syn-rel',
          label: 'Release',
          value: patch.envelope.release,
          min: 0.05,
          max: 4.0,
          step: 0.05,
          display: `${patch.envelope.release.toFixed(2)}s`,
          onChange: (v) => applyNewPatch({ ...patch, envelope: { ...patch.envelope, release: v } }),
        },
      ];
    }

    return [
      {
        id: 'q-fx-chorus',
        label: 'Chorus',
        value: patch.effects.chorus,
        min: 0,
        max: 1,
        step: 0.01,
        display: `${Math.round(patch.effects.chorus * 100)}%`,
        onChange: (v) => applyNewPatch({ ...patch, effects: { ...patch.effects, chorus: v } }),
      },
      {
        id: 'q-fx-delay',
        label: 'Delay',
        value: patch.effects.delay,
        min: 0,
        max: 0.8,
        step: 0.01,
        display: `${Math.round(patch.effects.delay * 100)}%`,
        onChange: (v) => applyNewPatch({ ...patch, effects: { ...patch.effects, delay: v } }),
      },
      {
        id: 'q-fx-reverb',
        label: 'Reverb',
        value: patch.effects.reverb,
        min: 0,
        max: 0.95,
        step: 0.01,
        display: `${Math.round(patch.effects.reverb * 100)}%`,
        onChange: (v) => applyNewPatch({ ...patch, effects: { ...patch.effects, reverb: v } }),
      },
      {
        id: 'q-fx-drive',
        label: 'Drive',
        value: patch.effects.distortion,
        min: 0,
        max: 0.75,
        step: 0.01,
        display: `${Math.round(patch.effects.distortion * 100)}%`,
        onChange: (v) => applyNewPatch({ ...patch, effects: { ...patch.effects, distortion: v } }),
      },
    ];
  }, [
    applyNewPatch,
    handleUpdatePad,
    handlePerformFx,
    handleUpdateTimelineTrack,
    patch,
    performFx,
    qLinkBank,
    selectedPadConfig,
    timelineSession,
    drumVolume,
    synthVolume,
    masterVolume,
    swing,
    knobPickupVersion,
  ]);

  // Enrich Q-Link params for Mixer & Harmony pages and attach pickup direction indicators
  const resolvedQLinkParams: QLinkParam[] = useMemo(() => {
    let base: QLinkParam[] = qLinkParams;
    if (qLinkBank === 'mixer') {
      const tracks = timelineSession?.tracks ?? [];
      if (tracks.length > 0) {
        base = tracks.slice(0, 4).map((trk) => ({
          id: `q-mix-${trk.id}`,
          label: trk.name.slice(0, 11),
          value: trk.gain,
          min: 0,
          max: 1.4,
          step: 0.02,
          display: `${Math.round(trk.gain * 100)}%`,
          onChange: (v) => handleUpdateTimelineTrack(trk.id, { gain: v }),
        }));
      } else {
        base = [
          {
            id: 'q-mix-drums',
            label: 'Drums',
            value: drumVolume,
            min: 0,
            max: 1.2,
            step: 0.02,
            display: `${Math.round(drumVolume * 100)}%`,
            onChange: (v) => {
              setDrumVolume(v);
              mpcAudio.setBusMix({ drumVolume: v });
            },
          },
          {
            id: 'q-mix-synth',
            label: 'Synth',
            value: synthVolume,
            min: 0,
            max: 1.2,
            step: 0.02,
            display: `${Math.round(synthVolume * 100)}%`,
            onChange: (v) => {
              setSynthVolume(v);
              mpcAudio.setBusMix({ synthVolume: v });
            },
          },
          {
            id: 'q-mix-master',
            label: 'Master',
            value: masterVolume,
            min: 0,
            max: 1.2,
            step: 0.02,
            display: `${Math.round(masterVolume * 100)}%`,
            onChange: (v) => {
              setMasterVolume(v);
              mpcAudio.setBusMix({ masterVolume: v });
            },
          },
          {
            id: 'q-mix-reverb',
            label: 'Reverb',
            value: patch.effects.reverb,
            min: 0,
            max: 0.95,
            step: 0.01,
            display: `${Math.round(patch.effects.reverb * 100)}%`,
            onChange: (v) => applyNewPatch({ ...patch, effects: { ...patch.effects, reverb: v } }),
          },
        ];
      }
    } else if (qLinkBank === 'harmony') {
      base = [
        {
          id: 'q-harm-swing',
          label: 'Swing',
          value: swing,
          min: 50,
          max: 75,
          step: 1,
          display: `${swing}%`,
          onChange: (v) => setSwing(v),
        },
        {
          id: 'q-harm-bpm',
          label: 'BPM',
          value: bpm,
          min: 60,
          max: 180,
          step: 1,
          display: `${bpm}`,
          onChange: (v) => setBpm(v),
        },
        {
          id: 'q-harm-rev',
          label: 'Space',
          value: patch.effects.reverb,
          min: 0,
          max: 0.95,
          step: 0.01,
          display: `${Math.round(patch.effects.reverb * 100)}%`,
          onChange: (v) => applyNewPatch({ ...patch, effects: { ...patch.effects, reverb: v } }),
        },
        {
          id: 'q-harm-del',
          label: 'Echo',
          value: patch.effects.delay,
          min: 0,
          max: 0.8,
          step: 0.01,
          display: `${Math.round(patch.effects.delay * 100)}%`,
          onChange: (v) => applyNewPatch({ ...patch, effects: { ...patch.effects, delay: v } }),
        },
      ];
    }

    const pickupMode = midi.profile.pickupMode;
    return base.map((p) => {
      const slot = knobPickupRef.current.slots[p.id];
      const range = Math.max(0.0001, p.max - p.min);
      const storedNorm = (p.value - p.min) / range;
      return {
        ...p,
        pickupDirection: slot && !slot.pickedUp ? slot.direction : 'matched',
        onChange: (val: number) => {
          const physNorm = (val - p.min) / range;
          const res = processKnobPickup({
            state: knobPickupRef.current,
            paramId: p.id,
            physicalNorm: physNorm,
            storedNorm,
            mode: pickupMode,
          });
          knobPickupRef.current = res.nextState;
          setKnobPickupVersion((v) => v + 1);
          if (res.applied) {
            p.onChange(val);
          }
        },
      };
    });
  }, [
    qLinkParams,
    qLinkBank,
    timelineSession,
    handleUpdateTimelineTrack,
    drumVolume,
    synthVolume,
    masterVolume,
    patch,
    applyNewPatch,
    swing,
    bpm,
    midi.profile.pickupMode,
    knobPickupVersion,
  ]);

  const planTimelineSession = useMemo(() => {
    if (!flowArrangement || flowArrangement.nodes.length === 0) return null;
    const compiled = compileFlowPlan(flowArrangement, sequences);
    if (!compiled.ok) return null;
    return createTimelineFromSpans({
      name: `${projectName || 'Arrangement'} (Plan)`,
      sourceType: 'plan',
      bpm,
      swing,
      spans: compiled.spans,
      scenes: flowArrangement.scenes,
      sequences,
    });
  }, [flowArrangement, sequences, projectName, bpm, swing]);

  const takeTimelineSession = useMemo(() => {
    const active = takes.find((t) => t.id === selectedTakeId) ?? takes[takes.length - 1] ?? null;
    if (!active) return null;
    return createTimelineFromTake(
      active,
      flowArrangement,
      sequences
    );
  }, [takes, selectedTakeId, flowArrangement, sequences]);

  const navItems: { id: ActiveScreen; label: string }[] = [
    { id: 'sampler', label: 'Sampler' },
    { id: 'chop', label: 'Chop Studio' },
    { id: 'sequencer', label: 'Sequencer' },
    { id: 'pianoroll', label: 'Piano Roll' },
    { id: 'synth', label: 'Synth & AI' },
    { id: 'torus', label: 'Torus Matrix' },
    { id: 'mixer', label: 'Mixer' },
    { id: 'harmony', label: 'Harmony Lab' },
    { id: 'loops', label: 'Loop Circles' },
    { id: 'crte', label: 'CRTE Granular' },
    { id: 'stagerack', label: 'Stage Rack' },
    { id: 'polyseq', label: 'Poly Seq' },
    { id: 'audiotomidi', label: 'Audio→MIDI' },
    { id: 'stylemaker', label: 'Style Maker' },
    { id: 'fm1', label: 'Emulators' },
  ];

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[#0b0d12] text-[#e8ecf4]">
      {/* Toast Feedback Layer */}
      <div
        aria-live="polite"
        className="fixed top-16 right-3 sm:right-4 z-50 flex flex-col gap-2 pointer-events-none max-w-xs w-[calc(100vw-1.5rem)] sm:w-full safe-top"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto px-3.5 py-2.5 rounded-md border text-xs font-medium shadow-xl ${
              t.tone === 'success'
                ? 'bg-[#0e1f1a] border-emerald-500/50 text-emerald-200'
                : t.tone === 'error'
                  ? 'bg-[#261217] border-rose-500/50 text-rose-200'
                  : 'bg-[#141824] border-[#303950] text-[#e2e8f0]'
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>

      {/* Strict 3-Zone Top Bar */}
      <header className="bg-[#0e1118] border-b border-[#222836] sticky top-0 z-40 safe-top safe-x">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-4 h-12 flex items-center justify-between gap-3 xl:gap-5">
          {/* Zone 1: Single-line Brand Wordmark */}
          <h1 className="font-display text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            MPC Key Studio
          </h1>

          {/* Zone 2: Clean Single-Line Navigation Links (Desktop) */}
          <div className="hidden md:flex items-center gap-4 xl:gap-5 min-w-0">
            <nav
              ref={desktopViews}
              aria-label="Workstation Views"
              className="flex items-center gap-2.5 2xl:gap-4 overflow-x-auto no-scrollbar min-w-0"
            >
              {navItems
                .filter((item) => item.id !== 'fm1')
                .map((item) => {
                  const active = activeScreen === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveScreen(item.id);
                        setEmulatorMenuOpen(false);
                        setMobileDeck((cur) => resolveMobileDeckForScreenNavigation(cur));
                      }}
                      aria-current={active ? 'page' : undefined}
                      className={`py-1 text-xs 2xl:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                        active
                          ? 'text-white border-rose-500'
                          : 'text-[#8e9ab0] hover:text-white border-transparent'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
            </nav>

            {/* Emulators Dropdown (kept outside overflow-x-auto so popover never clips) */}
            <div ref={emulatorMenuRef} className="relative shrink-0">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={emulatorMenuOpen}
                onClick={() => setEmulatorMenuOpen((open) => !open)}
                className={`inline-flex items-center gap-1 py-1 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer border-b-2 ${
                  activeScreen === 'fm1'
                    ? 'text-white border-amber-400'
                    : 'text-[#8e9ab0] hover:text-white border-transparent'
                }`}
              >
                <span>Emulators</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${emulatorMenuOpen ? 'rotate-180 text-amber-300' : ''}`}
                />
              </button>

              {emulatorMenuOpen && (
                <div
                  role="menu"
                  aria-label="Emulators Menu"
                  className="absolute right-0 top-full mt-2 w-80 rounded-lg border border-[#2a3245] bg-[#10141f] p-1.5 shadow-2xl z-50"
                >
                  {EMULATOR_MENU_ITEMS.map((item) => {
                    const selected = activeScreen === 'fm1' && emulatorView === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setEmulatorView(item.id);
                          setActiveScreen('fm1');
                          setEmulatorMenuOpen(false);
                          setMobileDeck((cur) => resolveMobileDeckForScreenNavigation(cur));
                        }}
                        className={`flex w-full flex-col gap-0.5 rounded-md px-2.5 py-2 text-left transition-colors cursor-pointer ${
                          selected
                            ? 'bg-amber-500/15 border border-amber-400/50 text-white'
                            : 'border border-transparent text-[#cbd5e1] hover:bg-[#182032] hover:text-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold">{item.label}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ${
                              item.badge === 'Live'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-[#1c2333] text-amber-300'
                            }`}
                          >
                            {item.badge}
                          </span>
                        </div>
                        <span className="text-[11px] leading-snug text-[#8e9ab0]">
                          {item.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Zone 3: Single Primary Action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => {
                mpcAudio.unlockFromGesture();
                ensureAudioReady();
                mpcAudio.playTestChime();
                notify(
                  htmlAudioFallback
                    ? 'Playing chime via Mobile <audio> mode.'
                    : 'Audio unlocked — test chime played.',
                  'success'
                );
              }}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                audioReady
                  ? 'bg-[#1c2231] hover:bg-[#262e42] text-emerald-300 border border-emerald-500/40'
                  : 'bg-rose-600 hover:bg-rose-500 text-white'
              }`}
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>
                {htmlAudioFallback ? 'Mobile Audio' : audioReady ? 'Audio On' : 'Enable Audio'}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Hardware Transport Strip */}
      <RebuildSong open={showRebuild} onClose={()=>setShowRebuild(false)}
        onOpenProject={handleLoadProjectFile}/>
      <TransportBar
        onRebuildSong={()=>{haltAllPlayback(); setShowRebuild(true);}}
        isPlaying={isPlaying}
        isRecording={isRecording}
        isOverdub={isOverdub}
        metronomeOn={metronomeOn}
        bpm={bpm}
        swing={swing}
        currentStep={currentStep}
        meterLevel={meterLevel}
        midiStatus={midi.statusLabel}
        midiSyncStatus={midi.syncStatus}
        onDismissSyncWarning={midi.dismissSyncWarning}
        playbackSource={playbackSource}
        onOpenMidiSettings={() => setShowMidiSettings(true)}
        onTogglePlay={handleTogglePlay}
        onStop={stopSequencer}
        onToggleRecord={handleToggleRecord}
        onToggleOverdub={handleToggleOverdub}
        onToggleMetronome={() => setMetronomeOn((m) => !m)}
        onTapTempo={handleTapTempo}
        onBpmChange={(nextBpm) => {
          setBpm(nextBpm);
          if (timelineSessionRef.current) {
            const updated = { ...timelineSessionRef.current, bpm: nextBpm };
            timelineSessionRef.current = updated;
            setTimelineSession(updated);
          }
        }}
        onSwingChange={(nextSwing) => setSwing(nextSwing)}
        onPanic={handlePanic}
        isMasterRecording={isMasterRecording}
        masterRecArmed={masterRecArmed}
        masterRecElapsedSec={masterRecElapsedSec}
        masterRecStartOnBar={masterRecStartOnBar}
        onToggleMasterRecording={handleToggleMasterRecording}
        onMasterRecStartOnBarChange={setMasterRecStartOnBar}
        canUndo={historyCounts.undo > 0}
        canRedo={historyCounts.redo > 0}
        undoSteps={historyCounts.undo}
        redoSteps={historyCounts.redo}
        onUndo={handleUndo}
        onRedo={handleRedo}
        eraseActive={eraseActive}
        onToggleErase={() => setEraseToggled((v) => !v)}
        countInBars={countInBars}
        onCountInBarsChange={setCountInBars}
        countInBeat={countInBeat}
        projectName={projectName}
        saveStatus={saveStatus}
        onSaveProjectFile={handleSaveProjectFile}
        onLoadProjectFile={(file) => void handleLoadProjectFile(file)}
        onNewProject={() => newProjectDialog.current?.showModal()}
        onOpenHelp={() => setShowShortcuts(true)}
        htmlAudioFallback={htmlAudioFallback}
        onToggleHtmlAudioFallback={(enabled) => {
          setHtmlAudioFallback(enabled);
          mpcAudio.setHtmlAudioFallback(enabled);
          if (!enabled) mpcAudio.unlockFromGesture();
          mpcAudio.playTestChime();
          notify(
            enabled
              ? 'Switched to Mobile <audio> fallback mode.'
              : 'Switched to low-latency Web Audio engine.',
            'info',
          );
        }}
      />

      {/* iPhone Safari One-Tap Audio Unlock Banner */}
      {isIos && !audioReady && !iosAudioBannerDismissed && (
        <div
          data-testid="ios-audio-unlock-banner"
          className="bg-amber-500/12 border-b border-amber-500/35 px-3 py-2 flex items-center justify-between gap-2 text-xs text-amber-100 safe-x"
        >
          <span className="leading-snug">
            Tap to unlock iPhone audio (check that the side Silent switch is off).
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                mpcAudio.unlockFromGesture();
                ensureAudioReady();
                mpcAudio.playTestChime();
                setIosAudioBannerDismissed(true);
              }}
              className="px-2.5 py-1.5 rounded bg-amber-500 text-slate-950 font-semibold text-xs cursor-pointer"
            >
              Enable Sound
            </button>
            <button
              type="button"
              aria-label="Dismiss iPhone audio hint"
              onClick={() => setIosAudioBannerDismissed(true)}
              className="px-2 py-1.5 rounded bg-[#1c212e] text-[#9aa5ba] text-xs cursor-pointer"
            >
              ×
            </button>
          </div>
        </div>
      )}

      <dialog
        ref={newProjectDialog}
        aria-labelledby="new-project-title"
        onCancel={(event) => { if (resettingProject) event.preventDefault(); }}
        className="m-auto w-[min(92vw,420px)] rounded-xl border border-slate-600 bg-[#111622] p-5 text-slate-100 shadow-xl backdrop:bg-black/70"
      >
        <h2 id="new-project-title" className="text-base font-semibold">Start a new project?</h2>
        <p className="mt-2 text-sm text-slate-300">
          Replace “{projectName}” and its browser autosave with one empty sequence.
          This clears all sequences, scenes, recordings and edits. This cannot be undone.
        </p>
        <p className="mt-2 text-sm text-slate-300">To keep a copy, cancel and choose Save .mpc.json first.</p>
        <div className="mt-5 flex flex-wrap justify-end gap-3 text-sm">
          <button type="button" disabled={resettingProject} onClick={() => newProjectDialog.current?.close()}
            className="rounded-md border border-slate-600 px-3 py-2">Cancel</button>
          <button type="button" disabled={resettingProject} onClick={() => void handleNewProject()}
            className="rounded-md bg-amber-500 px-3 py-2 font-semibold text-slate-950 disabled:opacity-60">
            {resettingProject ? 'Starting…' : 'Start New Project'}
          </button>
        </div>
      </dialog>
      <ShortcutsModal open={showShortcuts} onClose={() => setShowShortcuts(false)} />
      <MidiSettings
        open={showMidiSettings}
        onClose={() => setShowMidiSettings(false)}
        supported={midi.supported}
        permissionState={midi.permissionState}
        ports={midi.ports}
        outputPorts={midi.outputPorts}
        resolvedPerfPortId={midi.resolvedPerfPortId}
        resolvedCtrlPortId={midi.resolvedCtrlPortId}
        resolvedClockOutPortId={midi.resolvedClockOutPortId}
        resolvedClockInPortId={midi.resolvedClockInPortId}
        profile={midi.profile}
        onProfileChange={midi.setProfile}
        syncConfig={midi.syncConfig}
        onSyncConfigChange={midi.setSyncConfig}
        syncStatus={midi.syncStatus}
        syncFeedbackWarning={midi.syncFeedbackWarning}
        onDismissSyncWarning={midi.dismissSyncWarning}
        projectBpm={bpm}
        learnAction={midi.learnAction}
        onStartLearn={midi.startLearn}
        onClearBinding={midi.clearBinding}
        learnKnobIndex={midi.learnKnobIndex}
        onStartLearnKnob={midi.startLearnKnob}
        onClearKnobBinding={midi.clearKnobBinding}
        onClearAllKnobBindings={midi.clearAllKnobBindings}
        monitorLog={midi.monitorLog}
        onClearMonitor={midi.clearMonitor}
        onPanic={handlePanic}
      />
      <VideoToKitModal
        open={showVideoToKitModal}
        onClose={() => setShowVideoToKitModal(false)}
        activeBank={activeBank}
        bpm={bpm}
        onApplyKit={handleApplyVideoKit}
      />
      <FlStudioExportModal
        open={flExportOpen}
        onClose={() => setFlExportOpen(false)}
        projectName={projectName}
        planSession={planTimelineSession}
        takeSession={takeTimelineSession}
        editedTimelineSession={timelineSession}
        automationLanes={automationLanes}
        performFx={performFx}
        masterVolume={masterVolume}
        patch={patch}
        onNotify={notify}
      />

      {/* Main Hardware Workstation Chassis */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-2.5 sm:px-4 py-2.5 sm:py-3 pb-24 lg:pb-3 safe-x flex flex-col gap-3">
        {/* Mobile Studio Screen Switcher (shown on < md inside Studio deck, or quick jump on mobile) */}
        <div
          role="tablist"
          ref={mobileViews}
          aria-label="Mobile Workstation Views"
          data-testid="mobile-screen-switcher"
          className={`${mobileDeck === 'screen' ? 'flex' : 'hidden'} md:hidden items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5`}
        >
          {navItems.map((item) => {
            const active = activeScreen === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setActiveScreen(item.id);
                  setMobileDeck('screen');
                }}
                className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-rose-600 text-white'
                    : 'bg-[#151926] text-[#9aa5ba] border border-[#242b3c]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Mobile Live Loop Recording Banner (visible while performing on Pads / Keys on iPhone) */}
        {circleLooper.activeCaptureCircle && mobileDeck !== 'screen' && (
          <div
            data-testid="mobile-loop-rec-banner"
            className="lg:hidden flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-rose-500/15 border border-rose-500/50 text-xs text-rose-100"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
              <span className="font-semibold truncate">
                {circleLooper.activeCaptureCircle.status === 'armed'
                  ? circleLooper.activeCaptureCircle.loopStartAt === undefined
                    ? `Waiting for input · ${circleLooper.activeCaptureCircle.name} (Beat ${circleLooper.looperBeat}/4)`
                    : `Armed · ${circleLooper.activeCaptureCircle.name}`
                  : `Recording · ${circleLooper.activeCaptureCircle.name} (Beat ${circleLooper.looperBeat}/4)`}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => circleLooper.tapCircle(circleLooper.activeCaptureCircle!.id)}
                className="px-2.5 py-1 rounded bg-rose-600 text-white font-semibold cursor-pointer"
              >
                {circleLooper.activeCaptureCircle.status === 'armed' ? 'Cancel' : 'Finish'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveScreen('loops');
                  setMobileDeck('screen');
                }}
                className="px-2.5 py-1 rounded bg-[#1c2232] border border-[#343f57] text-[#e2e8f0] font-semibold cursor-pointer"
              >
                Loops
              </button>
            </div>
          </div>
        )}

        {/* Upper Deck: 16 MPC Pads + Central Multi-Mode Touchscreen + Q-Link Encoders */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
          {/* Left: 4x4 MPC Pad Matrix */}
          <div
            data-testid="deck-pads-panel"
            className={`${mobileDeck === 'pads' ? 'flex' : 'hidden'} ${wideStudio ? 'lg:hidden' : 'lg:flex'} lg:col-span-4 xl:col-span-4 flex-col min-w-0`}
          >
            <MpcPadMatrix
              padFxScope={padFxScope}
              activeBank={activeBank}
              pads={padBanks[activeBank]}
              selectedPadId={selectedPadId}
              selectedPadConfig={selectedPadConfig}
              flashingPads={flashingPads}
              performMode={performMode}
              sixteenLevelsMode={sixteenLevelsMode}
              fullLevel={fullLevel}
              halfLevel={halfLevel}
              noteRepeatOn={noteRepeatOn}
              noteRepeatDiv={noteRepeatDiv}
              keyFocus={keyFocus}
              chordStepRec={chordStepRec}
              chordStepCursor={chordStepCursor}
              onBankChange={(b) => {
                setActiveBank(b);
                setSelectedPadId(padBanks[b][0].id);
              }}
              onPerformModeChange={setPerformMode}
              onSixteenLevelsModeChange={setSixteenLevelsMode}
              onToggleFullLevel={() => {
                setFullLevel((f) => {
                  if (!f) setHalfLevel(false);
                  return !f;
                });
              }}
              onToggleHalfLevel={() => {
                setHalfLevel((h) => {
                  if (!h) setFullLevel(false);
                  return !h;
                });
              }}
              onToggleNoteRepeat={() => setNoteRepeatOn((n) => !n)}
              onNoteRepeatDivChange={setNoteRepeatDiv}
              onKeyFocusChange={setKeyFocus}
              onToggleChordStepRec={handleToggleChordStepRec}
              onPadDown={handlePadDown}
              onPadUp={handlePadUp}
              mutedPadCount={mutedPadCount}
              onTogglePadMute={handleTogglePadMute}
              onUnmuteAll={handleUnmuteAll}
              onCopyPad={handleCopyPad}
              onSwapPads={handleSwapPads}
              onResetPad={handleResetPad}
              eraseActive={eraseActive}
              onErasePadTrack={handleErasePadTrack}
              onBulkUpdatePads={handleBulkUpdatePads}
              drumPrograms={drumPrograms}
              activeProgramId={activeProgramId}
              onSelectProgram={handleSelectProgram}
              onCreateProgram={handleCreateProgram}
              onDuplicateProgram={handleDuplicateProgram}
              onRenameProgram={handleRenameProgram}
              onDeleteProgram={handleDeleteProgram}
              liveLoopStates={liveLoopStates}
            />
          </div>

          {/* Center: Multi-Mode MPC Touchscreen LCD */}
          <section
            aria-label="MPC Touchscreen Display"
            data-testid="deck-screen-panel"
            className={`${mobileDeck === 'screen' ? 'flex' : 'hidden'} lg:flex ${
              wideStudio ? 'lg:col-span-12' : rightSidebarTab === 'layers' ? 'lg:col-span-5 xl:col-span-5' : 'lg:col-span-6 xl:col-span-6'
            } bg-[#131722] border border-[#232938] rounded-lg p-3 sm:p-4 flex-col min-w-0 overflow-x-hidden`}
          >
            {(studioOpened || musicView) && (
              <ErrorBoundary key={projectGenerationRef.current} variant="screen" label="Harmony Lab & CRTE">
                <HarmonyLabScreen
                  view={musicView}
                  onViewChange={setActiveScreen}
                  stopRef={stopStudio}
                  showPads={showStudioPads}
                  onTogglePads={() => setShowStudioPads((visible) => !visible)}
                  layers={{
                    openRebuild: orbitLaunchGeneration.current === projectGenerationRef.current,
                    patch: orbitPatch, onChange: setOrbitPatch, stopRef: stopOrbit,
                    saved: layerSetup, onSave: setLayerSetup, session: timelineSession,
                    onBounce: (buffer, bars, label, pad, tempo) =>
                      handleBounceTextureToPad(buffer, bars, label, pad, tempo, 'Layers'),
                    onAdd: (source, bar, pcm) => {
                      if (source !== timelineSessionRef.current || isPlayingRef.current) {
                        notify('The timeline changed or is playing. Stop and render the section again.', 'info');
                        return;
                      }
                      const asset = createUniqueId('aud-layers');
                      const next = addLayerBacking(source, bar, pcm, 44100, asset);
                      mpcAudio.setTimelineAudioFromPcm(asset, {sampleRate: 44100, channels: pcm});
                      timelineSessionRef.current = next;
                      setTimelineSession(next);
                      setProjectAudioRev(r => r + 1);
                      commitHistory();
                      notify('Added a separate backing track at bar ' + bar + '. The vocal track is unchanged.', 'success');
                    },
                  }}
                  crte={{
                    bpm,
                    targetPadLabel: selectedPadId,
                    samplerPads: Object.values(padBanks).flat().map((p) => ({ id: p.id, name: p.name })),
                    onBounceToPad: handleBounceTextureToPad,
                  }}
                  onNotify={notify}
                  ensureAudioReady={ensureAudioReady}
                  onSendToPianoRoll={handleSendHarmonyToPianoRoll}
                  flowScenes={(flowArrangement?.scenes ?? []).map((s) => ({ id: s.id, name: s.name }))}
                  onSendToScene={handleSendHarmonyToScene}
                  onGenerateFullSongTemplate={handleGenerateFullSongTemplate}
                  onLoadFullSongDemo={() => handleLoadFullSongDemo(true)}
                  projectTransportPlaying={isPlaying}
                  onOpenWamGui={(part, pluginId) =>
                    openWamInstrumentGui(`harmony:${part}`, pluginId, `Harmony Lab · ${part}`)
                  }
                />
              </ErrorBoundary>
            )}
            <ErrorBoundary
              key={activeScreen}
              variant="screen"
              label={navItems.find((item) => item.id === activeScreen)?.label}
            >
            {activeScreen === 'sampler' && (
              <SampleEditorScreen
                padFx={{
                  scope: padFxScope,
                  onScopeChange: handlePadFxScopeChange,
                  fxEnabledCount: padFxFxEnabledCount,
                  plugins: padFxPlugins,
                  activePluginId: activePadFxPluginId,
                  onPluginChange: handlePadFxPluginChange,
                  bypass: padFxBypass,
                  onBypassChange: handlePadFxBypassChange,
                  params: padFxParams,
                  onParamChange: handlePadFxParamChange,
                  onImportPlugin: (file) => void handleImportCommunityFxPlugin(file),
                  error: padFxError,
                }}
                pad={selectedPadConfig}
                allPads={allPadsFlat}
                audioBuffer={mpcAudio.getPadBuffer(selectedPadConfig.id)}
                bufferRevision={bufferRevision}
                isMicRecording={isMicRecording}
                isResampling={isResampling}
                isFlipPlaying={isFlipPlaying}
                playingFlipSlotIndex={playingFlipSlotIndex}
                isBouncingFlip={isBouncingFlip}
                onUpdatePad={handleUpdatePad}
                onAuditionPad={() => {
                  ensureAudioReady();
                  mpcAudio.triggerPad(selectedPadConfig, 0.92, { padLookup: lookupPadById });
                  flashPadVisual(selectedPadConfig.id);
                  setBufferRevision((r) => r + 1);
                }}
                onAuditionSlice={handleAuditionSlice}
                onUploadFile={handleUploadFile}
                onToggleMicRecord={handleToggleMicRecord}
                onToggleResample={handleToggleResample}
                recordSource={recordSource}
                onRecordSourceChange={setRecordSource}
                activeCaptureSource={
                  isMicRecording ? 'mic' : isResampling ? 'resample' : extCaptureSource
                }
                onTogglePadCapture={handleTogglePadCapture}
                usbAudioInputs={usbAudioInputs}
                selectedUsbInputId={selectedUsbInputId}
                onSelectUsbInput={setSelectedUsbInputId}
                onRefreshUsbInputs={() => void refreshUsbAudioInputs()}
                onNormalize={() => {
                  ensureAudioReady();
                  mpcAudio.ensurePadBuffer(selectedPadConfig);
                  const normalized = mpcAudio.normalizePadBuffer(selectedPadConfig.id);
                  if (!normalized) {
                    notify(`Could not normalize ${selectedPadConfig.name}: audio is not ready.`, 'error');
                    return;
                  }
                  // A normalized factory sound is no longer reproducible from its recipe: store its audio
                  if (!selectedPadConfig.hasCustomSample) {
                    handleUpdatePad(selectedPadConfig.id, { hasCustomSample: true });
                  }
                  setBufferRevision((r) => r + 1);
                  setProjectAudioRev((r) => r + 1);
                  commitHistory();
                  notify(`Normalized ${selectedPadConfig.name}.`, 'success');
                }}
                onSliceToBankC={handleSliceToBankC}
                onToggleChopFlipPlay={handleToggleChopFlipPlay}
                onChopFlipStateSync={handleChopFlipStateSync}
                onSendChopFlipToSequencer={handleSendChopFlipToSequencer}
                onBounceChopFlipToBankD={handleBounceChopFlipToBankD}
                onExportChopFlipWav={handleExportChopFlipWav}
                onDetectRootNote={handleDetectRootNote}
                onOpenVideoToKit={() => setShowVideoToKitModal(true)}
                onExtractPadMidi={() => void handleExtractPadMidi()}
                isExtractingMidi={isExtractingMidi}
                layersDockedRight
                isLayersOpen={rightSidebarTab === 'layers'}
                onToggleLayers={() => setRightSidebarTab((t) => (t === 'layers' ? 'qlinks' : 'layers'))}
              />
            )}

            {activeScreen === 'chop' && (
              <ChopStudioScreen
                projectBpm={bpm}
                ensureAudioReady={ensureAudioReady}
                notify={notify}
                onCreateProgram={handleCreateChopProgram}
                onSendArrangement={handleSendChopArrangement}
                registerChopTap={registerChopTap}
              />
            )}

            {activeScreen === 'sequencer' && (
              <SequencerScreen
                sequences={sequences}
                activeSeqIndex={activeSeqIndex}
                currentStep={currentStep}
                isPlaying={isPlaying}
                isRecording={isRecording || isOverdub}
                selectedPadLabel={selectedPadConfig.id}
                chordStepRec={chordStepRec}
                chordStepCursor={chordStepCursor}
                chordStepAdvance={chordStepAdvance}
                exportBars={exportBars}
                isExportingWav={isExportingWav}
                songBlocks={songBlocks}
                songModePlaying={songModePlaying}
                activeSongBlockIndex={activeSongBlockIndex}
                activeSongRepeat={activeSongRepeat}
                bpm={bpm}
                onToggleChordStepRec={handleToggleChordStepRec}
                onChordStepAdvanceChange={setChordStepAdvance}
                onSelectChordStepCursor={(stepIdx) => {
                  setChordStepCursor(stepIdx);
                  chordStepCursorRef.current = stepIdx;
                }}
                onExportBarsChange={setExportBars}
                onExportWav={handleExportSequenceWav}
                bankPads={padBanks[activeBank]}
                selectedPadId={selectedPadId}
                resampleMuteSource={resampleMuteSource}
                onResampleMuteSourceChange={setResampleMuteSource}
                onResampleToPad={handleResampleSequenceToPad}
                onExportSongWav={handleExportSongWav}
                onSelectSequence={(idx) => {
                  // Opening a pattern editor must not change the running scheduler's source.
                  if (isPlayingRef.current && playbackSourceRef.current !== 'pattern') {
                    setActiveSeqIndex(idx);
                    return;
                  }
                  setSongModePlaying(false);
                  songModePlayingRef.current = false;
                  playbackSourceRef.current = 'pattern';
                  setPlaybackSource('pattern');
                  setActiveSeqIndex(idx);
                  setBpm(sequences[idx].bpm);
                  setSwing(sequences[idx].swing);
                }}
                onCreateBlankSequence={() => {
                  const nextIdx = sequences.length;
                  const blank = createBlankSequence(nextIdx, bpm, swing);
                  setSequences((prev) => [...prev, blank]);
                  setActiveSeqIndex(nextIdx);
                  setCurrentStep(0);
                  commitHistory();
                  notify(`Created new blank sequence "${blank.name}" (1 Bar).`, 'success');
                }}
                onSetSequenceBars={(bars) => {
                  setSequences((prev) =>
                    prev.map((seq, idx) =>
                      idx === activeSeqIndex ? setSequenceBarLength(seq, bars) : seq
                    )
                  );
                  commitHistory();
                  notify(`Sequence length set to ${bars} ${bars === 1 ? 'Bar' : 'Bars'} (${bars * 16} steps).`, 'info');
                }}
                onDoubleSequenceLength={() => {
                  const curBars = Math.max(1, Math.round((sequences[activeSeqIndex]?.stepsCount || 16) / 16));
                  const nextBars = Math.min(4, curBars * 2);
                  setSequences((prev) =>
                    prev.map((seq, idx) =>
                      idx === activeSeqIndex ? doubleSequenceLength(seq) : seq
                    )
                  );
                  commitHistory();
                  notify(`Doubled sequence length to ${nextBars} Bars (${nextBars * 16} steps).`, 'success');
                }}
                onToggleStep={(trackId, stepIdx) => {
                  setSequences((prev) =>
                    prev.map((seq, idx) => {
                      if (idx !== activeSeqIndex) return seq;
                      return {
                        ...seq,
                        tracks: seq.tracks.map((tr) => {
                          if (tr.id !== trackId) return tr;
                          if (tr.type === 'chordProg') {
                            return toggleChordProgStep(tr, stepIdx, lastChordRef.current, 0.85);
                          }
                          return toggleTrackStep(tr, stepIdx, 0.85);
                        }),
                      };
                    })
                  );
                  commitHistory();
                }}
                onToggleTrackMute={(trackId) => {
                  setSequences((prev) =>
                    prev.map((seq, idx) => {
                      if (idx !== activeSeqIndex) return seq;
                      return {
                        ...seq,
                        tracks: seq.tracks.map((tr) =>
                          tr.id === trackId ? { ...tr, muted: !tr.muted } : tr
                        ),
                      };
                    })
                  );
                }}
                onAddSelectedPadTrack={() => {
                  const pad = selectedPadConfig;
                  setSequences((prev) =>
                    prev.map((seq, idx) => {
                      if (idx !== activeSeqIndex) return seq;
                      if (seq.tracks.some((t) => t.padId === pad.id)) {
                        notify(`${pad.id} is already in this sequence.`, 'info');
                        return seq;
                      }
                      const totalSteps = Math.max(16, seq.stepsCount || 16);
                      return {
                        ...seq,
                        tracks: [
                          ...seq.tracks,
                          {
                            id: `pad-${pad.id}-${Date.now()}`,
                            label: `${pad.id} ${pad.name}`,
                            type: 'pad',
                            padId: pad.id,
                            color: pad.color,
                            muted: false,
                            steps: Array(totalSteps).fill(0),
                          },
                        ],
                      };
                    })
                  );
                  commitHistory();
                }}
                onClearPattern={() => {
                  setSequences((prev) =>
                    prev.map((seq, idx) => {
                      if (idx !== activeSeqIndex) return seq;
                      const totalSteps = Math.max(16, seq.stepsCount || 16);
                      return {
                        ...seq,
                        tracks: seq.tracks.map((tr) => ({
                          ...tr,
                          steps: Array(totalSteps).fill(0),
                          ...(tr.stepTunes ? { stepTunes: Array(totalSteps).fill(null) } : {}),
                          ...(tr.stepCutoffs ? { stepCutoffs: Array(totalSteps).fill(null) } : {}),
                          ...(tr.type === 'chordProg'
                            ? { stepChords: Array(totalSteps).fill(null) }
                            : {}),
                        })),
                      };
                    })
                  );
                  setChordStepCursor(0);
                  chordStepCursorRef.current = 0;
                  commitHistory();
                  notify('Cleared all steps in current sequence.', 'info');
                }}
                liveLayers={liveLayers}
                stackStep={stackStep}
                onReorderSongBlock={(fromIdx, toIdx) => {
                  setSongBlocks((prev) => reorderSongBlocks(prev, fromIdx, toIdx));
                  commitHistory();
                }}
                onToggleLiveLayer={(seqId) => {
                  setLiveLayers((prev) => toggleLayerSlot(prev, seqId));
                }}
                onUpdateLiveLayer={(seqId, changes) => {
                  setLiveLayers((prev) => updateLayerSlot(prev, seqId, changes));
                }}
                onClearLiveLayers={() => setLiveLayers([])}
                onMergeLayersDown={() => {
                  const active = sequences[activeSeqIndex];
                  const stack = resolveLayerStack(active?.id, liveLayers, sequences);
                  if (stack.length < 2) {
                    notify('Layer at least one other sequence before merging down.', 'info');
                    return;
                  }
                  const merged = mergeLayerStack(stack, {
                    name: `${active.name} + ${stack.length - 1} Layer${stack.length > 2 ? 's' : ''}`,
                  });
                  if (!merged) return;
                  const nextIdx = sequences.length;
                  setSequences((prev) => [...prev, merged]);
                  setActiveSeqIndex(nextIdx);
                  setLiveLayers([]);
                  commitHistory();
                  notify(
                    `Merged ${stack.length} sequences into "${merged.name}" (${merged.tracks.length} tracks). Originals kept.`,
                    'success'
                  );
                }}
                onToggleSongBlockLayer={(blockId, seqId) => {
                  setSongBlocks((prev) =>
                    prev.map((b) =>
                      b.id === blockId ? { ...b, layers: toggleLayerSlot(b.layers, seqId) } : b
                    )
                  );
                  commitHistory();
                }}
                onUpdateSongBlockLayer={(blockId, seqId, changes) => {
                  setSongBlocks((prev) =>
                    prev.map((b) =>
                      b.id === blockId ? { ...b, layers: updateLayerSlot(b.layers, seqId, changes) } : b
                    )
                  );
                  commitHistory(`song-layer:${blockId}:${seqId}`, 800);
                }}
                onToggleSongPlay={handleToggleSongPlay}
                onToggleSongMode={handleToggleSongMode}
                onDuplicateSongBlock={handleDuplicateSongBlock}
                onAddSongBlock={(seqId) => {
                  // A new block starts with whatever is layered live right now
                  const layers = liveLayers.filter((l) => l.seqId !== seqId).map((l) => ({ ...l }));
                  setSongBlocks((prev) => [
                    ...prev,
                    {
                      id: `song-b-${Date.now()}`,
                      seqId,
                      repeats: 1,
                      ...(layers.length > 0 ? { layers } : {}),
                    },
                  ]);
                  commitHistory();
                }}
                onUpdateSongBlock={(blockId, patchObj) => {
                  setSongBlocks((prev) =>
                    prev.map((b) => (b.id === blockId ? { ...b, ...patchObj } : b))
                  );
                  commitHistory(`song-block:${blockId}`, 800);
                }}
                onMoveSongBlock={(blockId, dir) => {
                  setSongBlocks((prev) => {
                    const idx = prev.findIndex((b) => b.id === blockId);
                    if (idx < 0) return prev;
                    const target = idx + dir;
                    if (target < 0 || target >= prev.length) return prev;
                    const next = prev.slice();
                    const [item] = next.splice(idx, 1);
                    next.splice(target, 0, item);
                    return next;
                  });
                  commitHistory();
                }}
                onRemoveSongBlock={(blockId) => {
                  setSongBlocks((prev) => prev.filter((b) => b.id !== blockId));
                  commitHistory();
                }}
                onAuditionTrack={(trackId) => {
                  ensureAudioReady();
                  const track = sequences[activeSeqIndex].tracks.find((t) => t.id === trackId);
                  if (!track) return;
                  if (track.type === 'pad' && track.padId) {
                    const pad = findPadById(track.padId);
                    mpcAudio.triggerPad(pad, 0.9, { padLookup: lookupPadById });
                    flashPadVisual(pad.id);
                  } else if (track.type === 'chordProg') {
                    const firstChord =
                      track.stepChords?.find((c) => c !== null) || lastChordRef.current;
                    if (track.instrumentPluginId) {
                      const key = `seq:${sequences[activeSeqIndex].id}:${track.id}`;
                      firstChord.notes.forEach((n) => {
                        const midi = noteNameToMidi(n);
                        mpcAudio.triggerWamInstrumentNoteOn(key, track.instrumentPluginId!, midi, 0.75, 'synth', 0);
                        window.setTimeout(() => mpcAudio.triggerWamInstrumentNoteOff(key, midi, 0), 550);
                      });
                    } else {
                      firstChord.notes.forEach((n) => {
                        triggerNoteOn(n, 0.75);
                        window.setTimeout(() => triggerNoteOff(n), 550);
                      });
                    }
                  } else if (track.synthNotes?.length) {
                    if (track.instrumentPluginId) {
                      const key = `seq:${sequences[activeSeqIndex].id}:${track.id}`;
                      track.synthNotes.forEach((n) => {
                        const midi = noteNameToMidi(n);
                        mpcAudio.triggerWamInstrumentNoteOn(key, track.instrumentPluginId!, midi, 0.75, 'synth', 0);
                        window.setTimeout(() => mpcAudio.triggerWamInstrumentNoteOff(key, midi, 0), 450);
                      });
                    } else {
                      track.synthNotes.forEach((n) => {
                        triggerNoteOn(n, 0.75);
                        window.setTimeout(() => triggerNoteOff(n), 450);
                      });
                    }
                  }
                }}
                flowArrangement={flowArrangement}
                flowRuntime={flowRuntime}
                playbackSource={playbackSource}
                captureRouteArmed={captureRouteArmed}
                bankBMode={midi.profile.bankBMode}
                takes={takes}
                selectedTakeId={selectedTakeId}
                takePlayheadTick={takePlayheadTick}
                takeConvertNotice={takeConvertNotice}
                onLoadNightLine={handleLoadNightLine}
                onLoadFullSongDemo={() => handleLoadFullSongDemo(false)}
                requestedSubView={sequencerSubViewRequest}
                onUpdateFlowArrangement={handleUpdateFlowArrangement}
                onGroupSongBlocksIntoFlow={handleGroupSongBlocksIntoFlow}
                onTogglePlayFlow={handleTogglePlayFlow}
                onLaunchScene={handleLaunchScene}
                onLaunchFlowNode={handleLaunchFlowNode}
                onToggleFlowHold={handleToggleFlowHold}
                onToggleCaptureRoute={handleToggleCaptureRoute}
                onToggleUseAlternateExits={handleToggleUseAlternateExits}
                onBankBModeChange={(mode) =>
                  midi.setProfile((prev) => ({ ...prev, bankBMode: mode }))
                }
                onExportPlanWav={() => void handleExportFlowPlanWav()}
                onOpenMidiSettings={() => setShowMidiSettings(true)}
                onSelectTake={(takeId) => {
                  setSelectedTakeId(takeId);
                  setTakeConvertNotice(null);
                }}
                onPlayTake={handlePlayTake}
                onStopPlayback={stopSequencer}
                onRenameTake={handleRenameTake}
                onDuplicateTake={handleDuplicateTake}
                onDeleteTake={handleDeleteTake}
                onExportTakeWav={(takeId) => void handleExportTakeWav(takeId)}
                onConvertTakeToSong={handleConvertTakeToSong}
                timelineSession={timelineSession}
                timelinePlayheadTick={timelinePlayheadTick}
                isTimelinePaused={isTimelinePaused}
                isOverdubRecording={isOverdubRecording}
                onUpdateTimelineSession={handleUpdateTimelineSession}
                onUpdateTimelineTrack={handleUpdateTimelineTrack}
                onPlayPauseTimeline={handlePlayPauseTimeline}
                onStopTimeline={handleStopTimeline}
                onBuildTimelineFromPlan={handleBuildTimelineFromPlan}
                onBuildTimelineFromActiveTake={handleBuildTimelineFromActiveTake}
                onSeekTimelineTick={handleSeekTimelineTick}
                onToggleOverdubRecord={handleToggleOverdubRecord}
                onOpenFlStudioExport={() => setFlExportOpen(true)}
                audioDevices={audioDevices}
                audioPermission={audioPermission}
                audioPermissionNotice={audioPermissionNotice}
                isAudioRecording={isAudioRecording}
                audioRecordingTrackId={audioRecordingTrackId}
                audioInputLevel={audioInputLevel}
                onRequestMicPermission={(deviceId) => void handleRequestMicPermission(deviceId)}
                onToggleAudioRecord={(trackId) => void handleToggleAudioRecord(trackId)}
                onRecordTestTake={handleRecordTestTake}
                onImportAudioFile={(trackId, file) => void handleImportAudioFile(trackId, file)}
                onAutoCalibrateLatency={handleAutoCalibrateLatency}
                onLoadDemoLoop={handleLoadDemoLoop}
                onFreezeTakeLoop={handleFreezeTakeLoop}
                onRedetectTakeTransients={handleRedetectTakeTransients}
                onBounceTrackToChop={handleBounceTrackToChop}
                onExtractTrackMidi={(trackId, takeId) => void handleExtractTrackMidi(trackId, takeId)}
                arrangerPadSources={arrangerPadSources}
                onUpdateTrackInstrument={(trackId, pluginId) => {
                  const seq = sequencesRef.current[activeSeqIndexRef.current];
                  if (!seq) return;
                  const key = `seq:${seq.id}:${trackId}`;
                  if (pluginId) {
                    ensureAudioReady();
                    void mpcAudio.ensureWamInstrument(
                      key,
                      pluginId,
                      'synth',
                      instrumentPluginStatesRef.current[key]
                    );
                  } else {
                    mpcAudio.removeWamInstrument(key);
                  }
                  setSequences((prev) =>
                    prev.map((s) =>
                      s.id === seq.id
                        ? {
                            ...s,
                            tracks: s.tracks.map((tr) =>
                              tr.id === trackId
                                ? {
                                    ...tr,
                                    instrumentPluginId: pluginId ?? undefined,
                                  }
                                : tr
                            ),
                          }
                        : s
                    )
                  );
                  commitHistory();
                }}
                onOpenTrackInstrumentGui={(trackId, pluginId) => {
                  const seq = sequencesRef.current[activeSeqIndexRef.current];
                  if (!seq) return;
                  const track = seq.tracks.find((t) => t.id === trackId);
                  openWamInstrumentGui(
                    `seq:${seq.id}:${trackId}`,
                    pluginId,
                    `${seq.name} · ${track?.label ?? trackId}`
                  );
                }}
              />
            )}

            {activeScreen === 'pianoroll' && sequences[activeSeqIndex] && (
              <PianoRollScreen
                sequence={sequences[activeSeqIndex]}
                currentStep={currentStep}
                isPlaying={isPlaying}
                patchName={patch.name}
                pads={allPadsFlat}
                selectedPadId={selectedPadId}
                selectedNoteIds={selectedPianoNoteIds}
                onSelectedNoteIdsChange={setSelectedPianoNoteIds}
                onUpdateNotes={(notes, coalesce) => {
                  // Mid-drag updates (coalesce) only change state; the drag's final call records the undo step
                  setPianoRollNotes(sequences[activeSeqIndex].id, notes);
                  if (!coalesce) commitHistory();
                }}
                onUpdateTarget={handleUpdatePianoRollTarget}
                onOpenWamGui={(pluginId) => {
                  const seq = sequences[activeSeqIndex];
                  if (!seq) return;
                  openWamInstrumentGui(`pianoroll:${seq.id}`, pluginId, `Piano Roll · ${seq.name}`);
                }}
                onAuditionNoteDown={handlePianoAuditionDown}
                onAuditionNoteUp={handlePianoAuditionUp}
                onNotify={notify}
              />
            )}

            {activeScreen === 'synth' && (
              <SynthAiScreen
                selectedPadId={selectedPadId}
                isBouncingToPads={isBouncingSynthToPads}
                onBounceSynthToPads={handleBounceSynthToPads}
                patch={patch}
                aiEngineMode={aiEngineMode}
                isDesigning={isDesigning}
                mirrorMode={mirrorMode}
                isLydianLatched={isLydianLatched}
                isLydianArpOn={isLydianArpOn}
                lydianChordName={lydianChordName}
                arpPattern={arpPattern}
                arpRate={arpRate}
                arpOctaves={arpOctaves}
                onAiEngineModeChange={setAiEngineMode}
                onPromptDesign={handlePromptDesign}
                onLoadPreset={handleLoadPreset}
                onUpdatePatch={applyNewPatch}
                onCycleMirror={() => {
                  const order: MirrorMode[] = ['off', 'mirror', 'dual'];
                  const next = order[(order.indexOf(mirrorMode) + 1) % order.length];
                  setMirrorMode(next);
                  notify(
                    next === 'off'
                      ? 'D–A♭ Mirror OFF.'
                      : next === 'mirror'
                        ? 'D–A♭ Mirror ON: major chords invert to minor twins.'
                        : 'D–A♭ Dual Counterpoint active.',
                    'info'
                  );
                }}
                onToggleLydianLatch={handleToggleLydianLatch}
                onToggleLydianArp={handleToggleLydianArp}
                onArpPatternChange={setArpPattern}
                onArpRateChange={setArpRate}
                onArpOctavesChange={setArpOctaves}
                onAuditionChord={handleAuditionChord}
                onNotify={notify}
              />
            )}

            {activeScreen === 'torus' && (
              <TorusMatrixScreen
                activeNotes={activeNotes}
                baseOctave={baseOctave}
                mirrorMode={mirrorMode}
                aumPhase={aumPhase}
                aumActiveRay={aumActiveRay}
                onCycleMirror={() => {
                  const order: MirrorMode[] = ['off', 'mirror', 'dual'];
                  setMirrorMode(order[(order.indexOf(mirrorMode) + 1) % order.length]);
                }}
                onToggleAum={handleToggleAum}
                onNoteOn={(n, v) => triggerNoteOn(n, v)}
                onNoteOff={triggerNoteOff}
              />
            )}

            {activeScreen === 'loops' && (
              <LoopCirclesScreen
                circles={circleLooper.circles}
                selectedCircleId={circleLooper.selectedCircleId}
                captureSource={circleLooper.captureSource}
                loopBars={circleLooper.loopBars}
                tapMode={circleLooper.tapMode}
                waitForInput={circleLooper.waitForInput}
                metronomeOn={circleLooper.metronomeOn}
                looperBeat={circleLooper.looperBeat}
                looperClockActive={circleLooper.looperClockActive}
                bpm={bpm}
                currentStep={currentStep}
                isPlaying={isPlaying}
                onSelectCircle={circleLooper.setSelectedCircleId}
                onTapCircle={circleLooper.tapCircle}
                onCaptureSourceChange={circleLooper.setCaptureSource}
                onLoopBarsChange={circleLooper.setLoopBars}
                onTapModeChange={circleLooper.setTapMode}
                onWaitForInputChange={circleLooper.setWaitForInput}
                onMetronomeOnChange={circleLooper.setMetronomeOn}
                onUpdateCircle={circleLooper.updateCircle}
                onArmOverdubCircle={circleLooper.armOverdubCircle}
                onUndoCircleOverdub={circleLooper.undoCircleOverdub}
                onClearCircle={circleLooper.clearCircle}
                onPlayAllCircles={circleLooper.playAllCircles}
                onStopAllCircles={() => circleLooper.stopAllCircles(false)}
                onClearAllCircles={circleLooper.clearAllCircles}
                onSendCircleToPad={handleSendCircleToPad}
                targetPadLabel={selectedPadId}
              />
            )}

            {activeScreen === 'polyseq' && (
              <PolySeqScreen
                pattern={polyPattern}
                onChange={setPolyPattern}
                bank={polyBank}
                onBankChange={setPolyBank}
                onCapture={capturePolySnapshot}
                midi={{
                  onExportMidi: exportPolyMidi,
                  cycleBeats: exportLengthBeats(playFamily(polyBank).pattern),
                  followClock: polyFollowClock,
                  onFollowClockChange: setPolyFollowClock,
                  midiOut: {
                    ports: midi.outputPorts.filter((o) => o.state !== 'disconnected').map((o) => ({ id: o.id, name: o.name })),
                    portId: polyMidiOutPortId,
                    onPortChange: (id: string) => {
                      polyMidiPanic();
                      setPolyMidiOutPortId(id);
                      try {
                        window.localStorage.setItem('mpc_diy_polyseq_midiout_v1', id);
                      } catch {
                        // storage unavailable: the choice lasts for this session
                      }
                    },
                  },
                  clockStatus:
                    midi.syncStatus.role === 'receive' && midi.syncStatus.lockState === 'locked' && midi.syncStatus.externalBpm
                      ? `External clock locked at ${Math.round(midi.syncStatus.externalBpm)} BPM`
                      : 'No external clock: set MIDI Sync to Receive in the MIDI settings',
                  controls: listControls(playFamily(polyBank).pattern.lanes.length, polyBank.families.map((f) => f.letter)),
                  bindings: polyBindings,
                  learnTarget: polyLearn,
                  onLearn: setPolyLearn,
                  onClearBinding: (id) => updatePolyBindings(unbindControl(polyBindings, id)),
                  onClearAllBindings: () => updatePolyBindings({}),
                }}
                isPlaying={polyPlaying}
                onTogglePlay={togglePolyPlay}
                playheads={polyPlayheads}
                targetOptions={polyTargetOptions}
                onAlignAll={handlePolyAlignAll}
                onEvolveNow={handlePolyEvolveNow}
                onResetEvolved={handlePolyResetEvolved}
                switchMode={polySwitchMode}
                onSwitchModeChange={setPolySwitchMode}
                queuedPlayId={polyQueuedPlayId}
                onRequestPlayFamily={handleRequestPolyPlayFamily}
              />
            )}

            {activeScreen === 'fm1' && (
              <EmulatorHubScreen
                activeView={emulatorView}
                onChangeView={setEmulatorView}
                targetPadLabel={selectedPadId}
                ensureAudioReady={ensureAudioReady}
                onNotify={notify}
                onBounceToPad={handleBounceFm1ToPad}
              />
            )}

            {activeScreen === 'stagerack' && (
              <StageRackPanel
                ref={stageRackRef}
                resolveAudioTarget={resolveStageRackAudioTarget}
              />
            )}

            {activeScreen === 'audiotomidi' && (
              <HyperRiffScreen
                resolveAudioTarget={resolveStageRackAudioTarget}
                selectedPadLabel={selectedPadId}
                onLoadSelectedPad={handleLoadSelectedPadForRiff}
                onSendToPolySeq={handleSendRiffToPolySeq}
                onSendToPianoRoll={(evs, riffBpm) => {
                  if (Number.isFinite(riffBpm) && riffBpm >= 40 && riffBpm <= 240) {
                    setBpm(Math.round(riffBpm));
                  }
                  handleSendHarmonyToPianoRoll(evs, 'HyperRiff', 'pluck');
                }}
                onSendToStyleMaker={handleSendRiffToStyleMaker}
                onNotify={notify}
              />
            )}

            {activeScreen === 'stylemaker' && (
              <StyleMakerScreen
                resolveAudioTarget={resolveStageRackAudioTarget}
                incomingMidi={incomingStyleMidi}
                externalChord={styleLiveChord}
                onNotify={notify}
              />
            )}

            {activeScreen === 'mixer' && (
              <MixerScreen
                activeBank={activeBank}
                pads={padBanks[activeBank]}
                drumVolume={drumVolume}
                synthVolume={synthVolume}
                masterVolume={masterVolume}
                drumMuted={drumMuted}
                synthMuted={synthMuted}
                sub1Volume={sub1Volume}
                sub2Volume={sub2Volume}
                sub1Muted={sub1Muted}
                sub2Muted={sub2Muted}
                onSubmixVolumeChange={(id, v) => (id === 'sub1' ? setSub1Volume(v) : setSub2Volume(v))}
                onToggleSubmixMute={(id) => (id === 'sub1' ? setSub1Muted((m) => !m) : setSub2Muted((m) => !m))}
                audioState={audioState}
                htmlAudioFallback={htmlAudioFallback}
                onToggleHtmlAudioFallback={(enabled) => {
                  setHtmlAudioFallback(enabled);
                  mpcAudio.setHtmlAudioFallback(enabled);
                  if (!enabled) mpcAudio.unlockFromGesture();
                  mpcAudio.playTestChime();
                  notify(
                    enabled
                      ? 'Switched to Mobile <audio> fallback mode.'
                      : 'Switched to low-latency Web Audio engine.',
                    'info'
                  );
                }}
                onTestSound={() => {
                  mpcAudio.unlockFromGesture();
                  mpcAudio.playTestChime();
                }}
                onDrumVolumeChange={(v) => {
                  setDrumVolume(v);
                  mpcAudio.setBusMix({ drumVolume: v });
                }}
                onSynthVolumeChange={(v) => {
                  setSynthVolume(v);
                  mpcAudio.setBusMix({ synthVolume: v });
                }}
                onMasterVolumeChange={(v) => {
                  setMasterVolume(v);
                  mpcAudio.setBusMix({ masterVolume: v });
                }}
                onToggleDrumMute={() => {
                  setDrumMuted((m) => {
                    mpcAudio.setBusMix({ drumMuted: !m });
                    return !m;
                  });
                }}
                onToggleSynthMute={() => {
                  setSynthMuted((m) => {
                    mpcAudio.setBusMix({ synthMuted: !m });
                    return !m;
                  });
                }}
                onUpdatePad={handleUpdatePad}
                timelineTracks={timelineSession?.tracks ?? []}
                onUpdateTimelineTrack={handleUpdateTimelineTrack}
                mixCoachResult={mixCoachResult}
                isAnalyzingMix={isAnalyzingMix}
                mixCoachAbMode={mixCoachAbMode}
                canUndoMixCoach={canUndoMixCoach}
                onAnalyzeMixCoach={() => void handleAnalyzeMixCoach()}
                onApplyMixCoach={handleApplyMixCoach}
                onToggleMixCoachAb={handleToggleMixCoachAb}
                onUndoMixCoach={handleUndoMixCoach}
                automationMode={automationMode}
                onAutomationModeChange={setAutomationMode}
                automationLanes={automationLanes}
                onClearAutomationLane={handleClearAutomationLane}
                audioOutputMode={audioOutputMode}
                onAudioOutputModeChange={setAudioOutputMode}
                audioOutputDevices={audioOutputDevices}
                audioOutputDeviceId={audioOutputDeviceId}
                onAudioOutputDeviceChange={handleAudioOutputDeviceChange}
                onRefreshAudioOutputs={() => void refreshAudioOutputs()}
                outputStatusMessage={outputStatusMessage}
                maxOutputChannels={maxOutputChannels}
                trackInsertCounts={Object.fromEntries(
                  (timelineSession?.tracks ?? []).map((t) => [t.id, getChain(pluginChains, { type: 'track', trackId: t.id }).length]),
                )}
                selectedInsertTrackId={activeInsertTarget.type === 'track' ? activeInsertTarget.trackId : null}
                onOpenTrackInserts={(trackId) => {
                  setActiveInsertTarget({ type: 'track', trackId });
                  setInsertsPanelOpen(true);
                }}
              />
            )}
            {activeScreen === 'mixer' && (
              <details
                open={insertsPanelOpen}
                onToggle={(e) => setInsertsPanelOpen((e.currentTarget as HTMLDetailsElement).open)}
                className="shrink-0 border-t border-[#2a3142] bg-[#0a0d14] px-3 py-2"
                data-testid="plugin-inserts-details"
              >
                <summary className="cursor-pointer select-none text-xs font-bold uppercase tracking-wider text-amber-300">
                  Plugin inserts (WAM &amp; FX) {totalInsertSlotCount > 0 ? `· ${totalInsertSlotCount}` : ''}
                </summary>
                <div className="mt-2 flex flex-col gap-2">
                  <div
                    role="tablist"
                    aria-label="Insert chain target"
                    className="flex flex-wrap items-center gap-1"
                    data-testid="plugin-insert-targets"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeInsertTarget.type === 'master'}
                      data-testid="insert-tab-master"
                      onClick={() => setActiveInsertTarget({ type: 'master' })}
                      className={`min-h-[34px] rounded border px-2.5 text-[11px] font-semibold cursor-pointer ${
                        activeInsertTarget.type === 'master'
                          ? 'border-amber-400 bg-amber-500/20 text-amber-100'
                          : 'border-[#2a3142] bg-[#141824] text-[#96a2b8] hover:text-white'
                      }`}
                    >
                      Master{masterInserts.length > 0 ? ` (${masterInserts.length})` : ''}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeInsertTarget.type === 'pad'}
                      data-testid="insert-tab-pad"
                      onClick={() => setActiveInsertTarget({ type: 'pad' })}
                      className={`min-h-[34px] rounded border px-2.5 text-[11px] font-semibold cursor-pointer ${
                        activeInsertTarget.type === 'pad'
                          ? 'border-violet-400 bg-violet-500/20 text-violet-100'
                          : 'border-[#2a3142] bg-[#141824] text-[#96a2b8] hover:text-white'
                      }`}
                    >
                      Pad FX{padInserts.length > 0 ? ` (${padInserts.length})` : ''}
                    </button>
                    {(timelineSession?.tracks ?? []).map((t) => {
                      const count = getChain(pluginChains, { type: 'track', trackId: t.id }).length;
                      const selected = activeInsertTarget.type === 'track' && activeInsertTarget.trackId === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          data-testid={`insert-tab-track-${t.id}`}
                          onClick={() => setActiveInsertTarget({ type: 'track', trackId: t.id })}
                          className={`min-h-[34px] max-w-[160px] truncate rounded border px-2.5 text-[11px] font-semibold cursor-pointer ${
                            selected
                              ? 'border-sky-400 bg-sky-500/20 text-sky-100'
                              : 'border-[#2a3142] bg-[#141824] text-[#96a2b8] hover:text-white'
                          }`}
                        >
                          {t.name}
                          {count > 0 ? ` (${count})` : ''}
                        </button>
                      );
                    })}
                  </div>

                  {(() => {
                    const activeKey = targetKey(activeInsertTarget);
                    const activeTrack =
                      activeInsertTarget.type === 'track'
                        ? (timelineSession?.tracks ?? []).find((t) => t.id === activeInsertTarget.trackId)
                        : undefined;
                    const activeChain = getChain(pluginChains, activeInsertTarget);
                    const activeRuntime =
                      activeInsertTarget.type === 'master'
                        ? mpcAudio.getMasterInsertChain()
                        : activeInsertTarget.type === 'pad'
                          ? isLegacySinglePadFxChain(activeChain)
                            ? null
                            : mpcAudio.getPadInsertChain()
                          : mpcAudio.getTrackInsertChain(activeInsertTarget.trackId);
                    const activeTitle =
                      activeInsertTarget.type === 'master'
                        ? 'Master Inserts'
                        : activeInsertTarget.type === 'pad'
                          ? 'Pad FX Inserts'
                          : `${activeTrack?.name ?? 'Track'} Inserts`;
                    return (
                      <PluginSlotsPanel
                        target={activeInsertTarget}
                        title={activeTitle}
                        chain={activeChain}
                        onChange={(next) => {
                          ensureAudioReady();
                          setChainForTarget(activeInsertTarget, next);
                        }}
                        runtime={activeRuntime}
                        builtinPlugins={padFxPlugins}
                        focusedSlotId={focusedPluginSlot?.targetKey === activeKey ? focusedPluginSlot.slotId : null}
                        onFocusSlot={(slotId) =>
                          setFocusedPluginSlot(slotId ? { targetKey: activeKey, slotId } : null)
                        }
                        padFxScope={activeInsertTarget.type === 'pad' ? padFxScope : undefined}
                        onPadFxScopeChange={activeInsertTarget.type === 'pad' ? handlePadFxScopeChange : undefined}
                        onParamChange={
                          activeInsertTarget.type === 'pad'
                            ? (slotId, paramId, value) => {
                                if (isLegacySinglePadFxChain(activeChain) && activeChain[0]?.id === slotId) {
                                  handlePadFxParamChange(paramId, value);
                                }
                              }
                            : undefined
                        }
                      />
                    );
                  })()}
                </div>
              </details>
            )}

            {(activeScreen === 'sampler' || activeScreen === 'chop' || activeScreen === 'sequencer') && (
              <PerformFxStrip
                values={performFx}
                hold={performHold}
                onChange={handlePerformFx}
                onHoldChange={setPerformHold}
                onReset={handlePerformReset}
              />
            )}
            </ErrorBoundary>
          </section>

          {/* Right: Q-Link Encoders or Docked Pad Layers Sidebar */}
          <div
            data-testid="deck-fx-panel"
            className={`${mobileDeck === 'fx' ? 'flex' : 'hidden'} ${wideStudio ? 'lg:hidden' : 'lg:flex'} ${
              rightSidebarTab === 'layers' ? 'lg:col-span-3 xl:col-span-3' : 'lg:col-span-2 xl:col-span-2'
            } flex-col gap-2 min-w-0`}
          >
            <div
              role="tablist"
              aria-label="Right Sidebar View"
              className="grid grid-cols-2 gap-1 bg-[#131722] border border-[#232938] rounded-lg p-1 text-[11px]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={rightSidebarTab === 'qlinks'}
                onClick={() => setRightSidebarTab('qlinks')}
                className={`px-2 py-1 rounded font-semibold cursor-pointer transition-colors ${
                  rightSidebarTab === 'qlinks'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-[#9aa5ba] hover:text-white'
                }`}
              >
                Q-Links
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rightSidebarTab === 'layers'}
                onClick={() => setRightSidebarTab('layers')}
                className={`px-2 py-1 rounded font-semibold cursor-pointer transition-colors truncate ${
                  rightSidebarTab === 'layers'
                    ? 'bg-violet-500 text-slate-950'
                    : 'text-[#9aa5ba] hover:text-white'
                }`}
              >
                Layers{(selectedPadConfig.layers?.length ?? 0) > 0 ? ` (${selectedPadConfig.layers!.length})` : ''}
                {(selectedPadConfig.linkedPadIds?.length ?? 0) > 0 ? ' · LNK' : ''}
              </button>
            </div>
            {rightSidebarTab === 'qlinks' ? (
              <QLinkPanel
                bank={qLinkBank}
                onBankChange={handleQLinkBankChange}
                params={resolvedQLinkParams}
                automationMode={automationMode}
              />
            ) : (
              <aside
                aria-label="Pad Layers Sidebar"
                className="bg-[#131722] border border-[#232938] rounded-lg p-3 flex flex-col gap-2 lg:h-[540px] lg:max-h-[540px] overflow-y-auto"
              >
                <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#1f2533]">
                  <span className="font-display text-xs font-semibold text-[#f1f5f9] truncate">
                    Pad Layers · {selectedPadConfig.id} {selectedPadConfig.name}
                  </span>
                  <span className="font-mono text-[10px] text-violet-300 shrink-0">
                    {selectedPadConfig.submix === 'sub1' ? 'S1' : selectedPadConfig.submix === 'sub2' ? 'S2' : 'DRM'}
                  </span>
                </div>
                <PadLayersPanel
                  pad={selectedPadConfig}
                  allPads={allPadsFlat}
                  onUpdatePad={handleUpdatePad}
                  compact
                />
              </aside>
            )}
            {/* Mobile-only PerformFX Strip inside Q-Links / FX deck for direct touch performance */}
            <div className="lg:hidden">
              <PerformFxStrip
                values={performFx}
                hold={performHold}
                onChange={handlePerformFx}
                onHoldChange={setPerformHold}
                onReset={handlePerformReset}
              />
            </div>
          </div>
        </div>

        {/* Lower Deck: Full-Width MPC Keybed MIDI Controller */}
        <div
          data-testid="deck-keys-panel"
          className={`${mobileDeck === 'keys' ? 'block' : 'hidden'} lg:block min-w-0`}
        >
        <MpcKeybed
          baseOctave={baseOctave}
          activeNotes={activeNotes}
          keybedTarget={keybedTarget}
          selectedPadName={selectedPadConfig.shortLabel}
          activePatchName={patch.name}
          pitchBend={pitchBend}
          modWheel={modWheel}
          keyFocus={keyFocus}
          onOctaveChange={(delta) => setBaseOctave((o) => Math.max(1, Math.min(5, o + delta)))}
          onKeybedTargetChange={setKeybedTarget}
          onSelectSoundDesign={handleLoadPreset}
          quickPatchSlots={quickPatchSlots}
          activeCatalogId={activeCatalogId}
          onSelectQuickPatch={handleSelectQuickPatch}
          onAssignQuickPatch={handleAssignQuickPatch}
          onResetQuickPatches={handleResetQuickPatches}
          onPitchBendChange={(st) => {
            setPitchBend(st);
            if (
              resolveEmulatorNoteTarget(activeScreenRef.current, emulatorViewRef.current, fm1Host.getTelemetry().status === 'running') === 'fm1'
            ) {
              fm1Host.sendPitchBend(st);
              return;
            }
            mpcAudio.setPitchBend(st);
          }}
          onModWheelChange={(norm) => {
            setModWheel(norm);
            if (activeScreenRef.current === 'stagerack') {
              stageRackRef.current?.setRotarySpeed(norm >= 0.5 ? 'fast' : 'slow');
              return;
            }
            if (
              resolveEmulatorNoteTarget(activeScreenRef.current, emulatorViewRef.current, fm1Host.getTelemetry().status === 'running') === 'fm1'
            ) {
              fm1Host.sendModWheel(norm);
              return;
            }
            const cutoff = Math.round(180 + norm * norm * 10500);
            // Mod wheel is a performance controller: it moves the filter without undo steps
            const next = sanitizePatch({ ...patch, filter: { ...patch.filter, frequency: cutoff } });
            setPatch(next);
            mpcAudio.applyPatch(next);
          }}
          onNoteOn={(n, v) => {
            const midi = noteNameToMidi(n);
            if (activeScreenRef.current === 'stylemaker') {
              heldStyleNotesRef.current.add(midi);
              const held = [...heldStyleNotesRef.current];
              if (held.length >= 2) {
                setStyleLiveChord(detectChordFromPitches(held));
              } else {
                setStyleLiveChord({ root: ((midi % 12) + 12) % 12, quality: 'maj' });
              }
            }
            if (activeScreenRef.current === 'stagerack') {
              stageRackRef.current?.noteOn(midi, v ?? 0.84);
              keybedStageRackNotesRef.current.set(n, midi);
              return;
            }
            if (sendEmulatorNote(midi, true, Math.round((v ?? 0.84) * 127))) {
              keybedEmulatorNotesRef.current.set(n, midi);
              return;
            }
            triggerNoteOn(n, v);
          }}
          onNoteOff={(n) => {
            heldStyleNotesRef.current.delete(noteNameToMidi(n));
            const stageMidi = keybedStageRackNotesRef.current.get(n);
            if (stageMidi !== undefined) {
              keybedStageRackNotesRef.current.delete(n);
              stageRackRef.current?.noteOff(stageMidi);
              return;
            }
            const midi = keybedEmulatorNotesRef.current.get(n);
            if (midi !== undefined) {
              keybedEmulatorNotesRef.current.delete(n);
              releaseEmulatorMidi(midi);
              return;
            }
            triggerNoteOff(n);
          }}
        />
        </div>
      </main>

      <WamInstrumentGuiModal
        open={wamInstrumentModal !== null}
        title={wamInstrumentModal?.title ?? ''}
        pluginId={wamInstrumentModal?.pluginId ?? ''}
        instrument={wamInstrumentModal ? mpcAudio.getWamInstrument(wamInstrumentModal.key) : null}
        isKnobFocused={
          wamInstrumentModal !== null && focusedWamInstrumentKey === wamInstrumentModal.key
        }
        onToggleKnobFocus={() => {
          if (!wamInstrumentModal) return;
          setFocusedWamInstrumentKey((cur) =>
            cur === wamInstrumentModal.key ? null : wamInstrumentModal.key
          );
        }}
        onClose={() => setWamInstrumentModal(null)}
      />

      {/* Fixed Thumb-Friendly Bottom Deck Navigation for iPhone / Mobile (< lg) */}
      <MobileBottomDock
        activeDeck={mobileDeck}
        onSelectDeck={setMobileDeck}
        activeBank={activeBank}
        baseOctave={baseOctave}
        activeScreen={activeScreen}
        isRecording={isRecording || isOverdub}
        isPlaying={isPlaying}
      />
    </div>
  );
}
