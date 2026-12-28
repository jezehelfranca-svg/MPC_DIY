/**
 * Project persistence engine.
 *
 * - `.mpc.json` export/import: a self-contained MpcProjectV1 document with
 *   every referenced sample embedded once as PCM16/base64.
 * - IndexedDB autosave (`mpc_diy_v1`): the same document without embedded
 *   audio in the `project` store, plus raw Float32 channel data in the `audio`
 *   store keyed by `audioId` (each buffer stored once, however many pads use it).
 *
 * `audioId` must identify the audio content: two pads with the same id are
 * assumed to share one buffer, and an id that is already stored is never
 * rewritten.
 */
import {
  createDefaultPadConfigs,
  isValidRootNote,
  type ChordStepEvent,
  type DrumProgramSlot,
  type LayerSlot,
  type PadAccentColor,
  type PadBankId,
  type PadConfig,
  type PadLayerConfig,
  type PadTriggerMode,
  type PianoRollNote,
  type SequencePattern,
  type SequenceTrack,
  type SongBlock,
} from './sequencerLogic';
import { isDrumInstrument, isMelodicInstrument } from './harmony/instruments';
import { readLabSetup, type LabSetup } from './orbit/layers';
import { readOrbit, type OrbitPatch } from './orbit/pattern';
import { sanitizePolyBank } from './polyseq/persist';
import type { PolyBank } from './polyseq/bank';
import { restoreHarmonyRouting } from './harmony/sceneBridge';
import { sanitizePatch, type SynthPatch } from './patchDesigner';
import {
  FLOW_END_TARGET,
  type FlowArrangement,
  type FlowGraphNode,
  type FlowScene,
  type FlowTake,
  type FlowTransition,
  type TimedSectionSpan,
  type TransitionReason,
  type TransitionRule,
} from './flow/model';
import {
  MAX_PAD_LAYERS,
  VALID_LAYER_PLAY_MODES,
  VALID_PAD_SUBMIXES,
  VALID_ZONE_LAYOUTS,
} from './padLayers';
import type { TimelineSession } from './timeline/model';
import { sanitizeTrackOutputRoute } from './audioRouting';
import { isSafeThumbnailDataUrl } from './ai/multimodal';
import { collectReferencedTimelineAudioIds } from './timeline/audioTracks';
import {
  normalizeTempoMap,
  normalizeTimeSignatures,
  sanitizeTimeSignature,
  type SceneLaunchQuantize,
} from './timeline/musicalTiming';
import type { AutomationLane } from './automation';
import type { HarmonyNoteClip } from './harmony/sceneBridge';
import {
  MAX_FX_PLUGIN_SOURCE_BYTES,
  type MpcFxPluginState,
  type PadFxScope,
  type StoredCommunityFxPlugin,
} from './fx/types';
import { sanitizeChains, type PluginChains } from './plugins/pluginSlots';

const MAX_COMMUNITY_FX_PLUGINS = 16;
const MAX_FX_STATE_PARAMS = 64;

const LAUNCH_QUANTIZE_VALUES: readonly SceneLaunchQuantize[] = [
  'immediate',
  '1/4',
  '1/2',
  '1bar',
  '2bars',
  '4bars',
  'sceneEnd',
];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export const PROJECT_SCHEMA_VERSION = 2;
export const SUPPORTED_SCHEMA_VERSIONS = [1, 2] as const;

export interface SerializedPcmAudio {
  sampleRate: number;
  channels: number;
  length: number; // frames per channel
  scale: number; // max(1, peak |sample|): PCM16 values are sample / scale
  pcm16Base64: string; // planar little-endian Int16 (channel 0, then channel 1, ...)
}

export interface ProjectMixer {
  drumVolume: number;
  synthVolume: number;
  masterVolume: number;
  drumMuted: boolean;
  synthMuted: boolean;
}

export interface MpcProjectV1 {
  schemaVersion: 1 | 2;
  name: string;
  savedAt: string; // ISO-8601
  padBanks: Record<PadBankId, PadConfig[]>;
  sequences: SequencePattern[];
  activeSequenceId: string;
  songBlocks: SongBlock[];
  liveLayers: LayerSlot[];
  patch: SynthPatch;
  mixer: ProjectMixer;
  padAudioRefs: Record<string, string>; // padId -> audioId
  audioAssets: Record<string, SerializedPcmAudio>; // audioId -> audio (empty in IndexedDB documents)
  /** V2: Branching Song Flow arrangement (scenes, graph nodes, transitions). */
  flowArrangement?: FlowArrangement;
  /** V2: Captured performance takes. */
  takes?: FlowTake[];
  /** V2 (Release 2): Multitrack arrangement timeline session. */
  timelineSession?: TimelineSession;
  /** V2 (Release 2): Tick-stamped mixer & FX automation lanes. */
  automationLanes?: AutomationLane[];
  /** Epic 5: multi-program drum kits (each slot holds a full set of pad banks). */
  drumPrograms?: DrumProgramSlot[];
  /** Epic 5: id of the active entry in `drumPrograms`. */
  activeProgramId?: string;
  /** Epic 5: submix bus levels (Sub 1 / Sub 2). */
  submixMix?: SubmixMix;
  /** Pad FX: which pads feed the Pad FX insert (default 'selected'). */
  padFxScope?: PadFxScope;
  /** Plugin insert chains (WAM slots), keyed 'master', 'pad', or 'track:<id>'. */
  pluginChains?: PluginChains;
  /** Epic 7: Poly Seq pattern families (A–Z) with snapshots. */
  polyBank?: PolyBank;
  orbitPatch?: OrbitPatch;
  layerSetup?: LabSetup;
  /** Saved state blobs for WAM 2.0 instrument plugins, keyed by slot target (e.g. 'seq:...:...', 'timeline:...', 'pianoroll:...'). */
  instrumentPluginStates?: Record<string, unknown>;
  /** Pad FX: the active plugin's id, bypass and parameter values (null = none loaded). */
  activePadFx?: MpcFxPluginState | null;
  /** Pad FX: user-imported plugins (source only; descriptors are re-derived on load). */
  communityFxPlugins?: StoredCommunityFxPlugin[];
}

/** Submix bus levels persisted with a project. */
export interface SubmixMix {
  sub1Volume: number;
  sub2Volume: number;
  sub1Muted: boolean;
  sub2Muted: boolean;
}

export type MpcProject = MpcProjectV1;

/** Decoded audio for one buffer, as used by the audio engine. */
export interface DecodedAudio {
  sampleRate: number;
  channels: Float32Array[];
}

/** Audio a pad plays. Pads that share a buffer share the same `audioId`. */
export interface PadAudioSource extends DecodedAudio {
  audioId: string;
}

/** Live app state handed to `serializeProject` / `saveProjectToStorage`. */
export interface ProjectSnapshot {
  name: string;
  padBanks: Record<PadBankId, PadConfig[]>;
  sequences: SequencePattern[];
  activeSequenceId: string;
  songBlocks: SongBlock[];
  liveLayers: LayerSlot[];
  patch: SynthPatch;
  mixer: ProjectMixer;
  padAudio?: Record<string, PadAudioSource>; // padId -> audio
  /** V2 (Release 3): Decoded audio assets referenced by TimelineSession audio tracks & take lanes (keyed by audioAssetId). */
  timelineAudio?: Record<string, DecodedAudio>;
  savedAt?: Date | string;
  flowArrangement?: FlowArrangement | null;
  takes?: FlowTake[];
  timelineSession?: TimelineSession | null;
  automationLanes?: AutomationLane[];
  drumPrograms?: DrumProgramSlot[];
  activeProgramId?: string;
  /**
   * Decoded audio for custom samples used by inactive programs, keyed by audioId.
   * Referenced through each `DrumProgramSlot.padAudioRefs`.
   */
  programAudio?: Record<string, DecodedAudio>;
  submixMix?: SubmixMix;
  padFxScope?: PadFxScope;
  activePadFx?: MpcFxPluginState | null;
  communityFxPlugins?: StoredCommunityFxPlugin[];
  /** Plugin insert chains (master, pad, tracks): WAM / built-in slots with saved plugin state. */
  pluginChains?: PluginChains;
  polyBank?: PolyBank;
  orbitPatch?: OrbitPatch;
  layerSetup?: LabSetup;
  /** Saved state blobs for WAM 2.0 instrument plugins. */
  instrumentPluginStates?: Record<string, unknown>;
}

export function projectRequiresV2(
  input: Pick<ProjectSnapshot, 'flowArrangement' | 'takes' | 'timelineSession' | 'automationLanes'>
): boolean {
  const hasFlow = !!input.flowArrangement && input.flowArrangement.nodes.length > 0;
  const hasTakes = Array.isArray(input.takes) && input.takes.length > 0;
  const hasTimeline = !!input.timelineSession && input.timelineSession.tracks.length > 0;
  const hasAuto = Array.isArray(input.automationLanes) && input.automationLanes.some((l) => l.points.length > 0);
  return hasFlow || hasTakes || hasTimeline || hasAuto;
}

export interface SerializeOptions {
  /** Embed audio as PCM16 base64 in `audioAssets` (default true). */
  includeAudio?: boolean;
}

export interface DeserializeOptions {
  /**
   * Audio ids that can be resolved by the caller. Defaults to the keys of the
   * document's `audioAssets`. Pad references to other ids are dropped.
   */
  availableAudioIds?: Iterable<string>;
}

export type DeserializeResult =
  | { ok: true; project: MpcProjectV1; warnings: string[] }
  | { ok: false; error: string };

// ---------------------------------------------------------------------------
// PCM16 base64 codec
// ---------------------------------------------------------------------------

const BASE64_CHUNK = 0x8000;

function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + BASE64_CHUNK) as unknown as number[]));
  }
  return btoa(parts.join(''));
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function expectedBase64Length(byteLength: number): number {
  return Math.ceil(byteLength / 3) * 4;
}

export function encodeChannelDataToPcm16Base64(channels: Float32Array[], sampleRate: number): SerializedPcmAudio {
  const channelCount = channels.length;
  const length = channelCount > 0 ? Math.min(...channels.map((c) => c.length)) : 0;

  let peak = 0;
  for (const data of channels) {
    for (let i = 0; i < length; i++) {
      const v = data[i];
      if (Number.isFinite(v)) {
        const a = Math.abs(v);
        if (a > peak) peak = a;
      }
    }
  }
  const scale = Math.max(1, peak);

  const bytes = new Uint8Array(channelCount * length * 2);
  const view = new DataView(bytes.buffer);
  let offset = 0;
  for (const data of channels) {
    for (let i = 0; i < length; i++) {
      const v = data[i];
      const s = Number.isFinite(v) ? Math.round((v / scale) * 32767) : 0;
      view.setInt16(offset, Math.max(-32768, Math.min(32767, s)), true);
      offset += 2;
    }
  }

  return { sampleRate, channels: channelCount, length, scale, pcm16Base64: bytesToBase64(bytes) };
}

export function decodePcm16Base64ToChannels(audio: SerializedPcmAudio): DecodedAudio {
  const bytes = base64ToBytes(audio.pcm16Base64);
  const expected = audio.channels * audio.length * 2;
  if (bytes.length < expected) {
    throw new Error(`PCM16 payload too short: expected ${expected} bytes, got ${bytes.length}`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const factor = audio.scale / 32767;
  const channels: Float32Array[] = [];
  let offset = 0;
  for (let c = 0; c < audio.channels; c++) {
    const data = new Float32Array(audio.length);
    for (let i = 0; i < audio.length; i++) {
      data[i] = view.getInt16(offset, true) * factor;
      offset += 2;
    }
    channels.push(data);
  }
  return { sampleRate: audio.sampleRate, channels };
}

// ---------------------------------------------------------------------------
// Serialization
// ---------------------------------------------------------------------------

const PAD_BANK_IDS: readonly PadBankId[] = ['A', 'B', 'C', 'D'];

/**
 * Copy of a pad as written to disk: drops the Chop Studio ref, and writes an
 * unset keynote as `''` so clearing a factory pad's `rootNote` survives JSON
 * (an absent key would re-inherit the factory value on load).
 */
function toSerializablePad(pad: PadConfig): PadConfig {
  const { chopSampleId: _drop, ...rest } = pad;
  return { ...rest, rootNote: isValidRootNote(pad.rootNote) ? pad.rootNote : '' };
}

/** Copy of a sequence as written to disk: piano-roll notes are sanitized, and omitted when empty. */
function toSerializableSequence(seq: SequencePattern): SequencePattern {
  const { pianoRollNotes, ...rest } = seq;
  const notes = sanitizePianoRollNotes(pianoRollNotes, seq.stepsCount, `sequence "${seq.id}"`, []);
  return notes.length > 0 ? { ...rest, pianoRollNotes: notes } : rest;
}

function toIsoString(value: Date | string | undefined): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) return value;
  return new Date().toISOString();
}

/**
 * Collects the unique buffers referenced by pads. Returns `padAudioRefs`
 * (padId -> audioId) and one source per audioId.
 */
function collectPadAudio(
  padBanks: Record<PadBankId, PadConfig[]>,
  padAudio: Record<string, PadAudioSource> | undefined
): { padAudioRefs: Record<string, string>; sources: Map<string, PadAudioSource> } {
  const padAudioRefs: Record<string, string> = {};
  const sources = new Map<string, PadAudioSource>();
  if (!padAudio) return { padAudioRefs, sources };
  const padIds = new Set<string>();
  for (const bank of PAD_BANK_IDS) for (const pad of padBanks[bank] || []) padIds.add(pad.id);
  for (const [padId, source] of Object.entries(padAudio)) {
    if (!source || !padIds.has(padId) || typeof source.audioId !== 'string' || !source.audioId) continue;
    padAudioRefs[padId] = source.audioId;
    if (!sources.has(source.audioId)) sources.set(source.audioId, source);
  }
  return { padAudioRefs, sources };
}

/**
 * Resolves each program's `padAudioRefs` against the decoded program audio and adds the
 * referenced buffers to `sources`. Only refs to known pads whose audio is available survive.
 */
function collectProgramAudioRefs(
  programs: DrumProgramSlot[] | undefined,
  programAudio: Record<string, DecodedAudio> | undefined,
  sources: Map<string, PadAudioSource>
): Map<string, Record<string, string>> {
  const refsBySlot = new Map<string, Record<string, string>>();
  if (!programs) return refsBySlot;
  const defaults = createDefaultPadConfigs();
  const validPadIds = new Set(PAD_BANK_IDS.flatMap((b) => defaults[b].map((p) => p.id)));
  for (const slot of programs) {
    const refs: Record<string, string> = {};
    for (const [padId, audioId] of Object.entries(slot.padAudioRefs ?? {})) {
      if (!validPadIds.has(padId) || typeof audioId !== 'string' || !audioId) continue;
      if (!sources.has(audioId)) {
        const decoded = programAudio?.[audioId];
        if (!decoded || decoded.channels.length === 0 || decoded.sampleRate <= 0) continue;
        sources.set(audioId, { audioId, sampleRate: decoded.sampleRate, channels: decoded.channels });
      }
      refs[padId] = audioId;
    }
    refsBySlot.set(slot.id, refs);
  }
  return refsBySlot;
}

const PAD_FX_SCOPES: readonly PadFxScope[] = ['all', 'selected'];

function sanitizeMpcFxPluginState(v: unknown): MpcFxPluginState | null {
  if (!isObject(v) || typeof v.pluginId !== 'string' || v.pluginId === '') return null;
  const params: Record<string, number> = {};
  if (isObject(v.params)) {
    let count = 0;
    for (const [key, value] of Object.entries(v.params)) {
      if (count >= MAX_FX_STATE_PARAMS) break;
      if (key === '__proto__' || key.length === 0 || key.length > 64) continue;
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      params[key] = value;
      count++;
    }
  }
  return { pluginId: v.pluginId.slice(0, 120), bypass: bool(v.bypass, false), params };
}

function sanitizeStoredCommunityFxPlugins(v: unknown, warnings: string[]): StoredCommunityFxPlugin[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) {
    warnings.push('communityFxPlugins is not an array; ignored.');
    return [];
  }
  const out: StoredCommunityFxPlugin[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    if (out.length >= MAX_COMMUNITY_FX_PLUGINS) {
      warnings.push(`communityFxPlugins capped at ${MAX_COMMUNITY_FX_PLUGINS}.`);
      break;
    }
    if (!isObject(item) || typeof item.id !== 'string' || item.id === '' || typeof item.sourceCode !== 'string') {
      warnings.push('communityFxPlugins entry malformed; dropped.');
      continue;
    }
    if (item.sourceCode.length === 0 || item.sourceCode.length > MAX_FX_PLUGIN_SOURCE_BYTES) {
      warnings.push(`communityFxPlugins "${item.id.slice(0, 40)}": source empty or over 512 KB; dropped.`);
      continue;
    }
    const id = item.id.slice(0, 120);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name: str(item.name, id, 80) || id,
      author: str(item.author, 'Community', 80) || 'Community',
      sourceCode: item.sourceCode,
    });
  }
  return out;
}

function sanitizeSubmixMix(v: unknown): SubmixMix | undefined {
  if (!isObject(v)) return undefined;
  return {
    sub1Volume: num(v.sub1Volume, 0, 1.5, 1),
    sub2Volume: num(v.sub2Volume, 0, 1.5, 1),
    sub1Muted: bool(v.sub1Muted, false),
    sub2Muted: bool(v.sub2Muted, false),
  };
}

export function serializeProject(input: ProjectSnapshot, options: SerializeOptions = {}): MpcProjectV1 {
  const includeAudio = options.includeAudio !== false;
  const padBanks = {} as Record<PadBankId, PadConfig[]>;
  for (const bank of PAD_BANK_IDS) padBanks[bank] = (input.padBanks[bank] || []).map(toSerializablePad);

  const { padAudioRefs, sources } = collectPadAudio(input.padBanks, input.padAudio);
  const programRefs = collectProgramAudioRefs(input.drumPrograms, input.programAudio, sources);
  const timelineAudioIds = collectReferencedTimelineAudioIds(input.timelineSession);
  if (input.timelineAudio) {
    for (const audioId of timelineAudioIds) {
      const decoded = input.timelineAudio[audioId];
      if (decoded && decoded.channels.length > 0 && decoded.sampleRate > 0 && !sources.has(audioId)) {
        sources.set(audioId, { audioId, sampleRate: decoded.sampleRate, channels: decoded.channels });
      }
    }
  }
  const audioAssets: Record<string, SerializedPcmAudio> = {};
  if (includeAudio) {
    for (const [audioId, source] of sources) {
      audioAssets[audioId] = encodeChannelDataToPcm16Base64(source.channels, source.sampleRate);
    }
  }

  // JSON round-trip yields a plain, structured-clone-safe deep copy.
  const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

  const useV2 = projectRequiresV2(input);
  const doc: MpcProjectV1 = {
    schemaVersion: useV2 ? 2 : 1,
    name: input.name,
    savedAt: toIsoString(input.savedAt),
    padBanks: plain(padBanks),
    sequences: plain(input.sequences.map(toSerializableSequence)),
    activeSequenceId: input.activeSequenceId,
    songBlocks: plain(input.songBlocks),
    liveLayers: plain(input.liveLayers),
    patch: plain(input.patch),
    mixer: {
      drumVolume: input.mixer.drumVolume,
      synthVolume: input.mixer.synthVolume,
      masterVolume: input.mixer.masterVolume,
      drumMuted: input.mixer.drumMuted,
      synthMuted: input.mixer.synthMuted,
    },
    padAudioRefs,
    audioAssets,
  };
  if (useV2 && input.flowArrangement && input.flowArrangement.nodes.length > 0) {
    doc.flowArrangement = plain(input.flowArrangement);
  }
  if (useV2 && Array.isArray(input.takes) && input.takes.length > 0) {
    doc.takes = plain(input.takes);
  }
  if (useV2 && input.timelineSession && input.timelineSession.tracks.length > 0) {
    doc.timelineSession = plain(input.timelineSession);
  }
  if (useV2 && Array.isArray(input.automationLanes) && input.automationLanes.length > 0) {
    doc.automationLanes = plain(input.automationLanes);
  }
  if (Array.isArray(input.drumPrograms) && input.drumPrograms.length > 0) {
    doc.drumPrograms = plain(
      input.drumPrograms.map((slot) => {
        const slotBanks = {} as Record<PadBankId, PadConfig[]>;
        for (const bank of PAD_BANK_IDS) slotBanks[bank] = (slot.padBanks[bank] || []).map(toSerializablePad);
        const refs = programRefs.get(slot.id) ?? {};
        return {
          id: slot.id,
          name: slot.name,
          padBanks: slotBanks,
          ...(Object.keys(refs).length > 0 ? { padAudioRefs: refs } : {}),
        };
      })
    );
    if (typeof input.activeProgramId === 'string') doc.activeProgramId = input.activeProgramId;
  }
  if (input.submixMix) {
    const mix = sanitizeSubmixMix(input.submixMix);
    if (mix) doc.submixMix = mix;
  }
  if (input.layerSetup) doc.layerSetup = readLabSetup(input.layerSetup);
  if (input.orbitPatch) doc.orbitPatch = readOrbit(input.orbitPatch);
  if (input.polyBank) {
    const polyBank = sanitizePolyBank(input.polyBank);
    if (polyBank && (polyBank.families.length > 1 || polyBank.families.some((f) => f.pattern.lanes.length > 0 || f.snapshots.length > 0))) {
      doc.polyBank = polyBank;
    }
  }
  if (input.pluginChains) {
    const pluginChains = sanitizeChains(input.pluginChains);
    if (Object.keys(pluginChains).length > 0) doc.pluginChains = pluginChains;
  }
  if (input.instrumentPluginStates) {
    const instStates = sanitizeInstrumentPluginStates(input.instrumentPluginStates);
    if (Object.keys(instStates).length > 0) doc.instrumentPluginStates = instStates;
  }
  if (input.padFxScope !== undefined) doc.padFxScope = oneOf(input.padFxScope, PAD_FX_SCOPES, 'selected');
  if (input.activePadFx !== undefined) doc.activePadFx = sanitizeMpcFxPluginState(input.activePadFx);
  if (Array.isArray(input.communityFxPlugins) && input.communityFxPlugins.length > 0) {
    const communityFxPlugins = sanitizeStoredCommunityFxPlugins(input.communityFxPlugins, []);
    if (communityFxPlugins.length > 0) doc.communityFxPlugins = communityFxPlugins;
  }
  return doc;
}

// ---------------------------------------------------------------------------
// Deserialization / validation
// ---------------------------------------------------------------------------

type Raw = Record<string, unknown>;

const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

function num(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function int(v: unknown, min: number, max: number, fallback: number): number {
  return Math.round(num(v, min, max, fallback));
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function str(v: unknown, fallback: string, maxLen = 120): string {
  return typeof v === 'string' ? v.slice(0, maxLen) : fallback;
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(v as T) ? (v as T) : fallback;
}

const PAD_COLORS: readonly PadAccentColor[] = ['rose', 'amber', 'sky', 'emerald', 'violet'];
const TRIGGER_MODES: readonly PadTriggerMode[] = ['oneshot', 'noteon', 'loop'];
const TRACK_TYPES: readonly SequenceTrack['type'][] = ['pad', 'synth', 'chordProg'];
const STEP_COUNTS = [16, 32, 64] as const;

function optionalNum(v: unknown, min: number, max: number): number | undefined {
  if (v === undefined) return undefined;
  const n = num(v, min, max, NaN);
  return Number.isFinite(n) ? n : undefined;
}

function sanitizePadLayers(
  saved: unknown,
  padId: string,
  validPadIds: ReadonlySet<string>,
  warnings: string[]
): PadLayerConfig[] {
  if (!Array.isArray(saved)) return [];
  const valid = saved.filter(isObject);
  if (valid.length > MAX_PAD_LAYERS) {
    warnings.push(`pad ${padId}: more than ${MAX_PAD_LAYERS} layers; extra layers dropped.`);
  }
  const out: PadLayerConfig[] = [];
  const usedIds = new Set<string>();
  for (const raw of valid.slice(0, MAX_PAD_LAYERS)) {
    let id = str(raw.id, '', 40) || `layer-${out.length + 1}`;
    while (usedIds.has(id)) id = `${id}-${out.length + 1}`;
    usedIds.add(id);
    const startNorm = num(raw.startNorm, 0, 0.95, 0);
    let endNorm = num(raw.endNorm, 0.05, 1, 1);
    if (endNorm <= startNorm) endNorm = Math.min(1, startNorm + 0.05);
    const layer: PadLayerConfig = { id, startNorm, endNorm, gain: num(raw.gain, 0, 1.5, 1) };
    if (typeof raw.label === 'string' && raw.label) layer.label = raw.label.slice(0, 40);
    if (typeof raw.sourcePadId === 'string' && raw.sourcePadId) {
      if (validPadIds.has(raw.sourcePadId)) {
        layer.sourcePadId = raw.sourcePadId;
      } else {
        warnings.push(`pad ${padId}: layer "${id}" references unknown pad "${raw.sourcePadId.slice(0, 16)}"; reference cleared.`);
      }
    }
    const tune = optionalNum(raw.tune, -12, 12);
    if (tune !== undefined) layer.tune = tune;
    const velMin = optionalNum(raw.velMin, 0, 1);
    let velMax = optionalNum(raw.velMax, 0, 1);
    if (velMin !== undefined && velMax !== undefined && velMax < velMin) velMax = velMin;
    if (velMin !== undefined) layer.velMin = velMin;
    if (velMax !== undefined) layer.velMax = velMax;
    if (raw.muted === true) layer.muted = true;
    out.push(layer);
  }
  return out;
}

function sanitizePad(saved: Raw, base: PadConfig, validPadIds: ReadonlySet<string>, warnings: string[]): PadConfig {
  const startNorm = num(saved.startNorm, 0, 0.95, base.startNorm);
  let endNorm = num(saved.endNorm, 0.05, 1, base.endNorm);
  if (endNorm <= startNorm) endNorm = Math.min(1, startNorm + 0.05);

  const pad: PadConfig = {
    id: base.id,
    bank: base.bank,
    index: base.index,
    name: str(saved.name, base.name, 60),
    shortLabel: str(saved.shortLabel, base.shortLabel, 24),
    recipeId: str(saved.recipeId, base.recipeId, 60),
    color: oneOf(saved.color, PAD_COLORS, base.color),
    tune: num(saved.tune, -12, 12, base.tune),
    fineTune: num(saved.fineTune, -50, 50, base.fineTune),
    gain: num(saved.gain, 0, 1.5, base.gain),
    pan: num(saved.pan, -1, 1, base.pan),
    filterCutoff: num(saved.filterCutoff, 120, 18000, base.filterCutoff),
    filterQ: num(saved.filterQ, 0.5, 12, base.filterQ),
    startNorm,
    endNorm,
    attack: num(saved.attack, 0.001, 0.5, base.attack),
    decay: num(saved.decay, 0.05, 600, base.decay),
    reverse: bool(saved.reverse, base.reverse),
    triggerMode: oneOf(saved.triggerMode, TRIGGER_MODES, base.triggerMode),
    chokeGroup: int(saved.chokeGroup, 0, 4, base.chokeGroup),
    muted: bool(saved.muted, base.muted),
    solo: bool(saved.solo, base.solo),
  };
  if (saved.hasCustomSample === true) pad.hasCustomSample = true;
  if (saved.fxEnabled === true) pad.fxEnabled = true; // anything else stays undefined (off)
  if (saved.thumbnailDataUrl !== undefined && saved.thumbnailDataUrl !== null && saved.thumbnailDataUrl !== '') {
    if (isSafeThumbnailDataUrl(saved.thumbnailDataUrl)) pad.thumbnailDataUrl = saved.thumbnailDataUrl;
    else warnings.push(`pad ${base.id}: invalid or oversized thumbnail; removed.`);
  }
  if (typeof saved.sourcePadId === 'string' && saved.sourcePadId) pad.sourcePadId = saved.sourcePadId.slice(0, 16);
  if (saved.release !== undefined) {
    const release = num(saved.release, 0, 5, NaN);
    if (Number.isFinite(release)) pad.release = release;
  }
  if ('rootNote' in saved) {
    // Explicit null / '' / undefined means the keynote was cleared: leave it unset.
    const rootNote = saved.rootNote;
    if (isValidRootNote(rootNote)) pad.rootNote = rootNote;
    else if (rootNote !== null && rootNote !== '' && rootNote !== undefined) {
      const shown = typeof rootNote === 'string' ? JSON.stringify(rootNote.slice(0, 16)) : `(${typeof rootNote})`;
      warnings.push(`pad ${base.id}: invalid rootNote ${shown}; keynote cleared.`);
    }
  } else if (!saved.hasCustomSample && base.rootNote !== undefined) {
    // Projects saved before keynotes existed: factory sounds keep their factory keynote.
    pad.rootNote = base.rootNote;
  }
  const layers = sanitizePadLayers(saved.layers, base.id, validPadIds, warnings);
  if (layers.length > 0) pad.layers = layers;
  if (VALID_LAYER_PLAY_MODES.includes(saved.layerPlayMode as never)) {
    pad.layerPlayMode = saved.layerPlayMode as PadConfig['layerPlayMode'];
  }
  if (Array.isArray(saved.linkedPadIds)) {
    const linked = new Set<string>();
    for (const id of saved.linkedPadIds) {
      if (typeof id === 'string' && id !== base.id && validPadIds.has(id)) linked.add(id);
    }
    if (linked.size > 0) pad.linkedPadIds = [...linked];
  }
  if (VALID_PAD_SUBMIXES.includes(saved.submix as never)) pad.submix = saved.submix as PadConfig['submix'];
  if (VALID_ZONE_LAYOUTS.includes(saved.zoneLayout as never)) {
    pad.zoneLayout = saved.zoneLayout as PadConfig['zoneLayout'];
  }
  const loopBpm = optionalNum(saved.loopBpm, 20, 400);
  if (loopBpm !== undefined) pad.loopBpm = loopBpm;
  const loopBars = optionalNum(saved.loopBars, 0, 64);
  if (loopBars !== undefined && loopBars > 0) pad.loopBars = Math.round(loopBars);
  // chopSampleId is intentionally never restored: Chop Studio samples are not persisted.
  return pad;
}

function deserializePadBanks(raw: Raw, warnings: string[]): Record<PadBankId, PadConfig[]> {
  const defaults = createDefaultPadConfigs();
  const out = {} as Record<PadBankId, PadConfig[]>;
  const validPadIds = new Set(PAD_BANK_IDS.flatMap((b) => defaults[b].map((p) => p.id)));
  for (const bank of PAD_BANK_IDS) {
    const savedBank = raw[bank];
    if (savedBank !== undefined && !Array.isArray(savedBank)) {
      warnings.push(`padBanks.${bank} is not an array; using factory pads.`);
    }
    const savedById = new Map<string, Raw>();
    if (Array.isArray(savedBank)) {
      for (const p of savedBank) if (isObject(p) && typeof p.id === 'string') savedById.set(p.id, p);
    }
    out[bank] = defaults[bank].map((base) => {
      const saved = savedById.get(base.id);
      return saved ? sanitizePad(saved, base, validPadIds, warnings) : base;
    });
  }
  return out;
}

function fitArray<T>(src: unknown, length: number, map: (v: unknown) => T, fill: T): T[] {
  const arr = Array.isArray(src) ? src : [];
  return Array.from({ length }, (_, i) => (i < arr.length ? map(arr[i]) : fill));
}

const nullableNumber = (min: number, max: number) => (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : null;

function sanitizeChord(v: unknown): ChordStepEvent | null {
  if (!isObject(v) || typeof v.symbol !== 'string' || !Array.isArray(v.notes)) return null;
  return {
    symbol: v.symbol.slice(0, 32),
    notes: v.notes.filter((n): n is string => typeof n === 'string').slice(0, 12),
    padIndex: int(v.padIndex, 0, 15, 0),
  };
}

function sanitizeTrack(raw: unknown, stepsCount: number, where: string, warnings: string[]): SequenceTrack | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || !raw.id) {
    warnings.push(`${where}: dropped a track without a valid id.`);
    return null;
  }
  if (!TRACK_TYPES.includes(raw.type as SequenceTrack['type'])) {
    warnings.push(`${where}: dropped track "${raw.id}" with unknown type.`);
    return null;
  }
  if (!Array.isArray(raw.steps)) warnings.push(`${where}: track "${raw.id}" had no steps; cleared.`);
  const track: SequenceTrack = {
    id: raw.id.slice(0, 80),
    label: str(raw.label, raw.id, 80),
    type: raw.type as SequenceTrack['type'],
    color: oneOf(raw.color, PAD_COLORS, 'sky'),
    steps: fitArray(raw.steps, stepsCount, (v) => num(v, 0, 1, 0), 0),
    muted: bool(raw.muted, false),
  };
  if (isDrumInstrument(raw.harmonyKit)) track.harmonyKit = raw.harmonyKit;
  if (typeof raw.instrumentPluginId === 'string' && raw.instrumentPluginId.trim() && raw.instrumentPluginId.length <= 200) {
    track.instrumentPluginId = raw.instrumentPluginId.trim();
  }
  if (typeof raw.padId === 'string') track.padId = raw.padId.slice(0, 16);
  if (typeof raw.synthNote === 'string') track.synthNote = raw.synthNote.slice(0, 32);
  if (Array.isArray(raw.synthNotes)) {
    track.synthNotes = raw.synthNotes.filter((n): n is string => typeof n === 'string').slice(0, 12);
  }
  if (Array.isArray(raw.stepChords)) track.stepChords = fitArray(raw.stepChords, stepsCount, sanitizeChord, null);
  if (Array.isArray(raw.stepTunes)) track.stepTunes = fitArray(raw.stepTunes, stepsCount, nullableNumber(-24, 24), null);
  if (Array.isArray(raw.stepCutoffs)) {
    track.stepCutoffs = fitArray(raw.stepCutoffs, stepsCount, nullableNumber(20, 20000), null);
  }
  if (Array.isArray(raw.stepGates)) track.stepGates = fitArray(raw.stepGates, stepsCount, nullableNumber(1, 64), null);
  return track;
}

function sanitizeStepsCount(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 16;
  return STEP_COUNTS.find((c) => n <= c) ?? 64;
}

/** Above every cell of a 4-bar roll (64 steps × 73 pitches), so real patterns are never cut. */
const MAX_PIANO_ROLL_NOTES = 16384;

function sanitizePianoRollNotes(raw: unknown, stepsCount: number, where: string, warnings: string[]): PianoRollNote[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    warnings.push(`${where}: pianoRollNotes malformed; cleared.`);
    return [];
  }
  if (raw.length > MAX_PIANO_ROLL_NOTES) {
    warnings.push(`${where}: piano roll truncated to ${MAX_PIANO_ROLL_NOTES} notes.`);
  }
  const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const out: PianoRollNote[] = [];
  const ids = new Set<string>();
  let dropped = 0;
  for (const n of raw.slice(0, MAX_PIANO_ROLL_NOTES)) {
    if (!isObject(n) || !isFiniteNumber(n.midi) || !isFiniteNumber(n.step)) {
      dropped++;
      continue;
    }
    const step = n.step >= stepsCount ? stepsCount - 1 : Math.max(0, n.step);
    const gate = num(n.durationSteps, 0, stepsCount, 1);
    let id = typeof n.id === 'string' ? n.id.slice(0, 80) : '';
    for (let suffix = out.length; !id || ids.has(id); suffix++) id = `pn-${suffix}`;
    ids.add(id);
    out.push({
      id,
      ...(isMelodicInstrument(n.harmonyInstrument) ? { harmonyInstrument: n.harmonyInstrument } : {}),
      midi: int(n.midi, 0, 127, 60),
      step,
      durationSteps: Math.min(gate || 1, stepsCount - step),
      velocity: num(n.velocity, 0.01, 1, 0.8),
    });
  }
  if (dropped > 0) warnings.push(`${where}: dropped ${dropped} invalid piano-roll note(s).`);
  return out;
}

function sanitizeInstrumentPluginStates(raw: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!isObject(raw)) return out;
  const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
  for (const [k, v] of Object.entries(raw)) {
    if (!k || k.length > 200 || forbidden.has(k) || v === undefined || v === null) continue;
    try {
      const json = JSON.stringify(v);
      if (!json || json.length > 256 * 1024) continue;
      out[k] = JSON.parse(json, (key, val) => (forbidden.has(key) ? undefined : val));
    } catch { /* skip unserializable entry */ }
  }
  return out;
}

/** Piano-roll fields of a saved sequence. A pad reference that does not resolve reverts to the synth. */
function sanitizePianoRoll(
  s: Raw,
  stepsCount: number,
  padIds: Set<string>,
  where: string,
  warnings: string[]
): Pick<SequencePattern, 'pianoRollNotes' | 'pianoRollTarget' | 'pianoRollPadId' | 'pianoRollInstrumentId'> {
  const out: Pick<SequencePattern, 'pianoRollNotes' | 'pianoRollTarget' | 'pianoRollPadId' | 'pianoRollInstrumentId'> = {};
  const notes = sanitizePianoRollNotes(s.pianoRollNotes, stepsCount, where, warnings);
  if (notes.length > 0) out.pianoRollNotes = notes;

  if (s.pianoRollTarget === 'synth' || s.pianoRollTarget === 'keygroup' || s.pianoRollTarget === 'wam') {
    out.pianoRollTarget = s.pianoRollTarget;
  } else if (s.pianoRollTarget !== undefined) {
    warnings.push(`${where}: unknown pianoRollTarget; using the synth.`);
  }

  if (typeof s.pianoRollInstrumentId === 'string' && s.pianoRollInstrumentId.trim() && s.pianoRollInstrumentId.length <= 200) {
    out.pianoRollInstrumentId = s.pianoRollInstrumentId.trim();
  } else if (out.pianoRollTarget === 'wam') {
    warnings.push(`${where}: pianoRollInstrumentId missing; piano roll plays the synth.`);
    out.pianoRollTarget = 'synth';
  }

  const padId = s.pianoRollPadId;
  if (typeof padId === 'string' && padIds.has(padId)) {
    out.pianoRollPadId = padId;
  } else if (padId !== undefined || out.pianoRollTarget === 'keygroup') {
    warnings.push(`${where}: pianoRollPadId missing or unknown; piano roll plays the synth.`);
    out.pianoRollTarget = 'synth';
  }
  return out;
}

function deserializeSequences(raw: unknown[], padIds: Set<string>, warnings: string[]): SequencePattern[] {
  const out: SequencePattern[] = [];
  const seen = new Set<string>();
  raw.forEach((s, i) => {
    if (!isObject(s) || typeof s.id !== 'string' || !s.id) {
      warnings.push(`sequences[${i}]: dropped a sequence without a valid id.`);
      return;
    }
    if (seen.has(s.id)) {
      warnings.push(`sequences[${i}]: dropped duplicate sequence id "${s.id}".`);
      return;
    }
    seen.add(s.id);
    const stepsCount = sanitizeStepsCount(s.stepsCount);
    if (stepsCount !== s.stepsCount) warnings.push(`sequence "${s.id}": stepsCount set to ${stepsCount}.`);
    const where = `sequence "${s.id}"`;
    const tracks = Array.isArray(s.tracks)
      ? s.tracks.map((t) => sanitizeTrack(t, stepsCount, where, warnings)).filter((t): t is SequenceTrack => t !== null)
      : [];
    if (!Array.isArray(s.tracks)) warnings.push(`${where}: tracks missing; sequence is empty.`);
    out.push(restoreHarmonyRouting({
      id: s.id.slice(0, 80),
      name: str(s.name, `Sequence ${out.length + 1}`, 60),
      bpm: num(s.bpm, 40, 240, 92),
      swing: num(s.swing, 50, 75, 50),
      stepsCount,
      tracks,
      ...sanitizePianoRoll(s, stepsCount, padIds, where, warnings),
      ...(Array.isArray(s.harmonyClips) ? { harmonyClips: s.harmonyClips as HarmonyNoteClip[] } : {}),
    }));
  });
  return out;
}

function sanitizeLayers(raw: unknown, seqIds: Set<string>, where: string, warnings: string[]): LayerSlot[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    warnings.push(`${where}: layers malformed; cleared.`);
    return [];
  }
  const out: LayerSlot[] = [];
  const seen = new Set<string>();
  for (const l of raw) {
    if (!isObject(l) || typeof l.seqId !== 'string' || !seqIds.has(l.seqId)) {
      warnings.push(`${where}: dropped a layer referencing a missing sequence.`);
      continue;
    }
    if (seen.has(l.seqId)) continue;
    seen.add(l.seqId);
    out.push({
      seqId: l.seqId,
      muted: bool(l.muted, false),
      volume: Number(num(l.volume, 0, 1.2, 1).toFixed(2)),
    });
  }
  return out;
}

function deserializeSongBlocks(raw: unknown, seqIds: Set<string>, warnings: string[]): SongBlock[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    warnings.push('songBlocks malformed; song cleared.');
    return [];
  }
  const out: SongBlock[] = [];
  const ids = new Set<string>();
  raw.forEach((b, i) => {
    if (!isObject(b) || typeof b.seqId !== 'string' || !seqIds.has(b.seqId)) {
      warnings.push(`songBlocks[${i}]: dropped a block referencing a missing sequence.`);
      return;
    }
    let id = typeof b.id === 'string' && b.id ? b.id.slice(0, 80) : `song-b${i + 1}`;
    while (ids.has(id)) id = `${id}-${i}`;
    ids.add(id);
    const block: SongBlock = { id, seqId: b.seqId, repeats: int(b.repeats, 1, 8, 1) };
    const layers = sanitizeLayers(b.layers, seqIds, `songBlocks[${i}]`, warnings);
    if (layers.length > 0) block.layers = layers;
    out.push(block);
  });
  return out;
}

function isValidSerializedAudio(v: unknown): v is SerializedPcmAudio {
  if (!isObject(v)) return false;
  const { sampleRate, channels, length, scale, pcm16Base64 } = v;
  return (
    typeof sampleRate === 'number' && Number.isFinite(sampleRate) && sampleRate >= 3000 && sampleRate <= 768000 &&
    Number.isInteger(channels) && (channels as number) >= 1 && (channels as number) <= 32 &&
    Number.isInteger(length) && (length as number) >= 0 &&
    typeof scale === 'number' && Number.isFinite(scale) && scale >= 1 &&
    typeof pcm16Base64 === 'string' &&
    pcm16Base64.length === expectedBase64Length((channels as number) * (length as number) * 2) &&
    /^[A-Za-z0-9+/]*={0,2}$/.test(pcm16Base64)
  );
}

const TRANSITION_RULES: readonly TransitionRule[] = ['default', 'countedReturn', 'alternate'];
const TRANSITION_REASONS: readonly TransitionReason[] = [
  'start',
  'localRepeat',
  'holdRepeat',
  'countedReturn',
  'alternateExit',
  'defaultExit',
  'manualLaunch',
  'end',
  'noExit',
];

function sanitizeFlowScene(raw: unknown, seqIds: Set<string>, where: string, warnings: string[]): FlowScene | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || !raw.id) {
    warnings.push(`${where}: dropped scene without valid id.`);
    return null;
  }
  const blocks = deserializeSongBlocks(raw.blocks, seqIds, warnings);
  const scene: FlowScene = {
    id: raw.id.slice(0, 80),
    name: str(raw.name, raw.id, 60),
    blocks,
    color: oneOf(raw.color, PAD_COLORS, 'sky'),
  };
  if (typeof raw.explicitBars === 'number' && Number.isFinite(raw.explicitBars) && raw.explicitBars > 0) {
    scene.explicitBars = int(raw.explicitBars, 1, 64, 4);
  }
  if (Array.isArray(raw.harmonyClips)) {
    scene.harmonyClips = raw.harmonyClips as HarmonyNoteClip[];
  }
  return scene;
}

function deserializeFlowArrangement(
  raw: unknown,
  seqIds: Set<string>,
  warnings: string[]
): FlowArrangement | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isObject(raw)) {
    warnings.push('flowArrangement malformed; ignored.');
    return undefined;
  }
  const rawScenes = Array.isArray(raw.scenes) ? raw.scenes : [];
  const scenes: FlowScene[] = [];
  const sceneIds = new Set<string>();
  rawScenes.forEach((s, i) => {
    const clean = sanitizeFlowScene(s, seqIds, `flowArrangement.scenes[${i}]`, warnings);
    if (!clean || sceneIds.has(clean.id)) return;
    sceneIds.add(clean.id);
    scenes.push(clean);
  });

  const rawNodes = Array.isArray(raw.nodes) ? raw.nodes : [];
  const nodes: FlowGraphNode[] = [];
  const nodeIds = new Set<string>();
  rawNodes.forEach((n, i) => {
    if (!isObject(n) || typeof n.id !== 'string' || !n.id || typeof n.sceneId !== 'string' || !sceneIds.has(n.sceneId)) {
      warnings.push(`flowArrangement.nodes[${i}]: dropped invalid node.`);
      return;
    }
    if (nodeIds.has(n.id)) return;
    nodeIds.add(n.id);
    nodes.push({
      id: n.id.slice(0, 80),
      sceneId: n.sceneId,
      ...(typeof n.label === 'string' && n.label ? { label: n.label.slice(0, 60) } : {}),
      localRepeats: int(n.localRepeats, 1, 8, 1),
      x: num(n.x, -4000, 12000, i * 240 + 40),
      y: num(n.y, -4000, 12000, 40),
    });
  });

  if (nodes.length === 0) return undefined;

  const rawTrans = Array.isArray(raw.transitions) ? raw.transitions : [];
  const transitions: FlowTransition[] = [];
  const trIds = new Set<string>();
  rawTrans.forEach((t, i) => {
    if (!isObject(t) || typeof t.id !== 'string' || !t.id || typeof t.sourceNodeId !== 'string' || typeof t.targetNodeId !== 'string') {
      warnings.push(`flowArrangement.transitions[${i}]: dropped malformed transition.`);
      return;
    }
    if (!nodeIds.has(t.sourceNodeId)) return;
    if (t.targetNodeId !== FLOW_END_TARGET && !nodeIds.has(t.targetNodeId)) return;
    if (trIds.has(t.id)) return;
    trIds.add(t.id);
    const rule = oneOf(t.rule, TRANSITION_RULES, 'default');
    transitions.push({
      id: t.id.slice(0, 80),
      sourceNodeId: t.sourceNodeId,
      targetNodeId: t.targetNodeId,
      rule,
      ...(rule === 'countedReturn' ? { limit: int(t.limit, 0, 16, 1) } : {}),
      priority: int(t.priority, 0, 99, i + 1),
      ...(typeof t.label === 'string' && t.label ? { label: t.label.slice(0, 40) } : {}),
    });
  });

  const startNodeId = typeof raw.startNodeId === 'string' && nodeIds.has(raw.startNodeId)
    ? raw.startNodeId
    : nodes[0].id;

  const bankBSlots = Array.isArray(raw.bankBSlots)
    ? raw.bankBSlots.slice(0, 7).map((id) => (typeof id === 'string' && sceneIds.has(id) ? id : null))
    : undefined;

  const launchQuantize =
    typeof raw.launchQuantize === 'string' &&
    (LAUNCH_QUANTIZE_VALUES as readonly string[]).includes(raw.launchQuantize)
      ? (raw.launchQuantize as SceneLaunchQuantize)
      : undefined;

  const timeSignature = isObject(raw.timeSignature)
    ? sanitizeTimeSignature({
        numerator: typeof raw.timeSignature.numerator === 'number' ? raw.timeSignature.numerator : 4,
        denominator: raw.timeSignature.denominator as 2 | 4 | 8 | 16,
      })
    : undefined;

  return {
    enabled: bool(raw.enabled, true),
    startNodeId,
    scenes,
    nodes,
    transitions,
    ...(typeof raw.useAlternateExits === 'boolean' ? { useAlternateExits: raw.useAlternateExits } : {}),
    ...(bankBSlots ? { bankBSlots } : {}),
    ...(launchQuantize ? { launchQuantize } : {}),
    ...(timeSignature ? { timeSignature } : {}),
  };
}

function deserializeFlowTakes(raw: unknown, seqIds: Set<string>, warnings: string[]): FlowTake[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) {
    warnings.push('takes malformed; ignored.');
    return undefined;
  }
  const out: FlowTake[] = [];
  const ids = new Set<string>();
  raw.forEach((t, i) => {
    if (!isObject(t) || typeof t.id !== 'string' || !t.id || !Array.isArray(t.spans)) {
      warnings.push(`takes[${i}]: dropped invalid take.`);
      return;
    }
    if (ids.has(t.id)) return;
    ids.add(t.id);
    const spans: TimedSectionSpan[] = [];
    for (const s of t.spans) {
      if (!isObject(s) || typeof s.sceneId !== 'string' || typeof s.startTick !== 'number' || typeof s.endTick !== 'number') {
        continue;
      }
      if (!Number.isFinite(s.startTick) || !Number.isFinite(s.endTick) || s.endTick <= s.startTick) continue;
      spans.push({
        id: str(s.id, `span-${spans.length + 1}`, 80),
        sceneId: s.sceneId.slice(0, 80),
        nodeId: str(s.nodeId, s.sceneId, 80),
        sceneName: str(s.sceneName, 'Section', 60),
        color: oneOf(s.color, PAD_COLORS, 'sky'),
        startTick: Math.max(0, Math.round(s.startTick)),
        endTick: Math.max(1, Math.round(s.endTick)),
        sourceOffsetTicks: Math.max(0, Math.round(typeof s.sourceOffsetTicks === 'number' ? s.sourceOffsetTicks : 0)),
        reason: oneOf(s.reason, TRANSITION_REASONS, 'defaultExit'),
      });
    }
    if (spans.length === 0) return;
    const snapshots = Array.isArray(t.sceneSnapshots)
      ? t.sceneSnapshots
          .map((s, si) => sanitizeFlowScene(s, seqIds, `takes[${i}].sceneSnapshots[${si}]`, warnings))
          .filter((s): s is FlowScene => s !== null)
      : undefined;
    out.push({
      id: t.id.slice(0, 80),
      name: str(t.name, `Take ${out.length + 1}`, 60),
      createdAt: typeof t.createdAt === 'string' && !Number.isNaN(Date.parse(t.createdAt))
        ? t.createdAt
        : new Date(0).toISOString(),
      bpm: num(t.bpm, 40, 240, 96),
      swing: num(t.swing, 50, 75, 50),
      startTick: Math.max(0, Math.round(num(t.startTick, 0, 1e9, spans[0].startTick))),
      endTick: Math.max(1, Math.round(num(t.endTick, 1, 1e9, spans[spans.length - 1].endTick))),
      sourceRevision: int(t.sourceRevision, 0, 1e9, 1),
      spans,
      ...(snapshots && snapshots.length > 0 ? { sceneSnapshots: snapshots } : {}),
    });
  });
  return out.length > 0 ? out : undefined;
}

export function deserializeProject(raw: unknown, options: DeserializeOptions = {}): DeserializeResult {
  if (!isObject(raw)) return { ok: false, error: 'Project file is not a JSON object.' };
  const version = raw.schemaVersion;
  if (version !== 1 && version !== 2) {
    return { ok: false, error: `Unsupported project schemaVersion: ${JSON.stringify(raw.schemaVersion)}.` };
  }
  if (!isObject(raw.padBanks)) return { ok: false, error: 'Project is missing padBanks.' };
  if (!Array.isArray(raw.sequences)) return { ok: false, error: 'Project is missing sequences.' };

  const warnings: string[] = [];
  // Pads load first: sequences validate their piano-roll pad against them.
  const padBanks = deserializePadBanks(raw.padBanks, warnings);
  const padIds = new Set(PAD_BANK_IDS.flatMap((b) => padBanks[b].map((p) => p.id)));

  const sequences = deserializeSequences(raw.sequences, padIds, warnings);
  if (sequences.length === 0) return { ok: false, error: 'Project contains no valid sequences.' };
  const seqIds = new Set(sequences.map((s) => s.id));

  let activeSequenceId = typeof raw.activeSequenceId === 'string' ? raw.activeSequenceId : '';
  if (!seqIds.has(activeSequenceId)) {
    warnings.push('activeSequenceId missing or unknown; using the first sequence.');
    activeSequenceId = sequences[0].id;
  }

  if (!isObject(raw.patch)) warnings.push('patch missing; using a default synth patch.');
  const patch = sanitizePatch(raw.patch);

  const m = isObject(raw.mixer) ? raw.mixer : {};
  if (!isObject(raw.mixer)) warnings.push('mixer missing; using default levels.');
  const mixer: ProjectMixer = {
    drumVolume: num(m.drumVolume, 0, 1.2, 0.92),
    synthVolume: num(m.synthVolume, 0, 1.2, 0.85),
    masterVolume: num(m.masterVolume, 0, 1.2, 0.92),
    drumMuted: bool(m.drumMuted, false),
    synthMuted: bool(m.synthMuted, false),
  };

  // Audio assets: keep valid ones, then keep pad refs that resolve.
  const audioAssets: Record<string, SerializedPcmAudio> = {};
  if (raw.audioAssets !== undefined && !isObject(raw.audioAssets)) warnings.push('audioAssets malformed; ignored.');
  if (isObject(raw.audioAssets)) {
    for (const [audioId, asset] of Object.entries(raw.audioAssets)) {
      if (isValidSerializedAudio(asset)) {
        const { sampleRate, channels, length, scale, pcm16Base64 } = asset;
        audioAssets[audioId] = { sampleRate, channels, length, scale, pcm16Base64 };
      } else {
        warnings.push(`audio "${audioId}" is corrupt; dropped.`);
      }
    }
  }
  const available = new Set(options.availableAudioIds ?? Object.keys(audioAssets));
  const padAudioRefs: Record<string, string> = {};
  if (raw.padAudioRefs !== undefined && !isObject(raw.padAudioRefs)) warnings.push('padAudioRefs malformed; ignored.');
  if (isObject(raw.padAudioRefs)) {
    for (const [padId, audioId] of Object.entries(raw.padAudioRefs)) {
      if (!padIds.has(padId) || typeof audioId !== 'string') continue;
      if (!available.has(audioId)) {
        warnings.push(`pad ${padId}: sample "${audioId}" is missing; pad reverts to its built-in sound.`);
        continue;
      }
      padAudioRefs[padId] = audioId;
    }
  }
  // Pads flagged as custom without audio would be silent: clear the flag. The
  // keynote described the missing sample, so fall back to the factory keynote
  // when the pad still plays its factory recipe (otherwise leave it unset).
  const factoryPads = createDefaultPadConfigs();
  for (const bank of PAD_BANK_IDS) {
    padBanks[bank] = padBanks[bank].map((p, i) => {
      if (!p.hasCustomSample || padAudioRefs[p.id]) return p;
      const { hasCustomSample: _drop, rootNote: _sampleRoot, ...rest } = p;
      const factory = factoryPads[bank][i];
      if (factory?.recipeId === rest.recipeId && factory.rootNote !== undefined) {
        return { ...rest, rootNote: factory.rootNote };
      }
      return rest;
    });
  }
  let savedAt = typeof raw.savedAt === 'string' ? raw.savedAt : '';
  if (Number.isNaN(Date.parse(savedAt))) {
    warnings.push('savedAt missing or invalid.');
    savedAt = new Date(0).toISOString();
  }

  if (!Array.isArray(raw.liveLayers) && raw.liveLayers !== undefined) warnings.push('liveLayers malformed; cleared.');

  const flowArrangement = deserializeFlowArrangement(raw.flowArrangement, seqIds, warnings);
  const takes = deserializeFlowTakes(raw.takes, seqIds, warnings);
  let timelineSession: TimelineSession | undefined = undefined;
  if (
    isObject(raw.timelineSession) &&
    Array.isArray(raw.timelineSession.tracks) &&
    Array.isArray(raw.timelineSession.clips) &&
    Array.isArray(raw.timelineSession.sectionMarkers)
  ) {
    const cloned = JSON.parse(JSON.stringify(raw.timelineSession)) as TimelineSession;
    const total = Math.max(1920, Math.round(num(cloned.totalTicks, 1920, 1e8, 1920 * 4)));
    cloned.totalTicks = total;
    if (typeof cloned.loopEnabled === 'boolean') {
      cloned.loopEnabled = cloned.loopEnabled;
    }
    if (typeof cloned.loopStartTick === 'number' && Number.isFinite(cloned.loopStartTick)) {
      cloned.loopStartTick = Math.max(0, Math.min(total - 480, Math.round(cloned.loopStartTick)));
    }
    if (typeof cloned.loopEndTick === 'number' && Number.isFinite(cloned.loopEndTick)) {
      const start = cloned.loopStartTick ?? 0;
      cloned.loopEndTick = Math.max(start + 480, Math.min(total, Math.round(cloned.loopEndTick)));
    }
    if (typeof cloned.punchInEnabled === 'boolean') {
      cloned.punchInEnabled = cloned.punchInEnabled;
    }
    if (typeof cloned.punchInTick === 'number' && Number.isFinite(cloned.punchInTick)) {
      cloned.punchInTick = Math.max(0, Math.min(total - 480, Math.round(cloned.punchInTick)));
    }
    if (typeof cloned.punchOutTick === 'number' && Number.isFinite(cloned.punchOutTick)) {
      const pStart = cloned.punchInTick ?? 0;
      cloned.punchOutTick = Math.max(pStart + 480, Math.min(total, Math.round(cloned.punchOutTick)));
    }
    // Validate audio track take lanes & clamp latency offsets cleanly
    for (const trk of cloned.tracks) {
      if (trk.outputRoute !== undefined) {
        const route = sanitizeTrackOutputRoute(trk.outputRoute);
        if (!route) {
          warnings.push(`track "${str(trk.name, trk.id, 60)}": invalid output route; reset to Main.`);
          trk.outputRoute = 'main';
        } else {
          trk.outputRoute = route;
        }
      }
      if (trk.routeRemoveFromMain !== undefined) {
        trk.routeRemoveFromMain = trk.routeRemoveFromMain === true;
      }
      if (trk.instrumentPluginId !== undefined) {
        if (typeof trk.instrumentPluginId === 'string' && trk.instrumentPluginId.trim() && trk.instrumentPluginId.length <= 200) {
          trk.instrumentPluginId = trk.instrumentPluginId.trim();
        } else {
          delete trk.instrumentPluginId;
        }
      }
      for (const eqKey of ['eqLowDb', 'eqMidDb', 'eqHighDb'] as const) {
        const rawEq: unknown = (trk as unknown as Raw)[eqKey];
        if (rawEq === undefined) continue;
        const eq = optionalNum(rawEq, -12, 12);
        if (eq === undefined) {
          warnings.push(`track "${str(trk.name, trk.id, 60)}": invalid ${eqKey}; reset to flat.`);
          delete trk[eqKey];
        } else {
          trk[eqKey] = eq;
        }
      }
      if (typeof trk.latencyOffsetMs === 'number') {
        trk.latencyOffsetMs = Math.max(0, Math.min(250, Math.round(trk.latencyOffsetMs)));
      }
      if (Array.isArray(trk.takeLanes)) {
        trk.takeLanes = trk.takeLanes.filter((tk) => {
          if (!tk || typeof tk.audioAssetId !== 'string' || !tk.audioAssetId) return false;
          if (!available.has(tk.audioAssetId)) {
            warnings.push(`audio track "${trk.name}": take "${tk.name}" audio asset "${tk.audioAssetId}" is missing.`);
            return false;
          }
          if (tk.loopEdit && isObject(tk.loopEdit)) {
            tk.loopEdit.sourceBpm = num(tk.loopEdit.sourceBpm, 40, 240, 120);
            tk.loopEdit.barsCount = Math.max(1, Math.min(32, Math.round(num(tk.loopEdit.barsCount, 1, 32, 4))));
            tk.loopEdit.loopRepeats = Math.max(1, Math.min(16, Math.round(num(tk.loopEdit.loopRepeats, 1, 16, 1))));
            if (
              tk.loopEdit.frozen &&
              (!tk.loopEdit.frozenAudioAssetId || !available.has(tk.loopEdit.frozenAudioAssetId))
            ) {
              warnings.push(
                `audio track "${trk.name}": take "${tk.name}" frozen audio asset missing; reverted to live source audio.`
              );
              tk.loopEdit.frozen = false;
              delete tk.loopEdit.frozenAudioAssetId;
            }
          }
          return true;
        });
      }
    }
    if (Array.isArray(cloned.tempoMap) && cloned.tempoMap.length > 0) {
      cloned.tempoMap = normalizeTempoMap(cloned.bpm, cloned.tempoMap);
    } else {
      delete cloned.tempoMap;
    }
    if (Array.isArray(cloned.timeSignatures) && cloned.timeSignatures.length > 0) {
      cloned.timeSignatures = normalizeTimeSignatures(cloned.timeSignatures);
    } else {
      delete cloned.timeSignatures;
    }
    timelineSession = cloned;
  }

  // Drop audioAssets that no pad (active or inactive program) nor timeline audio track references.
  // Inactive program refs are resolved here so their assets survive the prune below.
  const programRefsById = new Map<string, Record<string, string>>();
  if (Array.isArray(raw.drumPrograms)) {
    for (const slot of raw.drumPrograms as unknown[]) {
      if (!isObject(slot) || typeof slot.id !== 'string' || !isObject(slot.padAudioRefs)) continue;
      const refs: Record<string, string> = {};
      for (const [padId, audioId] of Object.entries(slot.padAudioRefs)) {
        if (!padIds.has(padId) || typeof audioId !== 'string') continue;
        if (!available.has(audioId)) {
          warnings.push(`program "${str(slot.name, slot.id, 60)}" pad ${padId}: sample "${audioId}" is missing; pad reverts to its built-in sound.`);
          continue;
        }
        refs[padId] = audioId;
      }
      if (Object.keys(refs).length > 0 && !programRefsById.has(slot.id)) programRefsById.set(slot.id, refs);
    }
  }
  const used = new Set<string>([
    ...Object.values(padAudioRefs),
    ...[...programRefsById.values()].flatMap((refs) => Object.values(refs)),
    ...collectReferencedTimelineAudioIds(timelineSession),
  ]);
  for (const audioId of Object.keys(audioAssets)) if (!used.has(audioId)) delete audioAssets[audioId];
  const automationLanes: AutomationLane[] | undefined =
    Array.isArray(raw.automationLanes)
      ? (raw.automationLanes as unknown[])
          .filter((l): l is Raw => isObject(l) && typeof l.target === 'string' && Array.isArray(l.points))
          .map((l, idx) => ({
            id: str(l.id, `auto-${idx + 1}`, 80),
            target: str(l.target, '', 80),
            label: str(l.label, str(l.target, 'Lane', 80), 80),
            kind: l.kind === 'step' ? ('step' as const) : ('continuous' as const),
            min: num(l.min, -100, 100000, 0),
            max: num(l.max, -100, 100000, 1),
            enabled: bool(l.enabled, true),
            points: (l.points as unknown[])
              .filter((p): p is Raw => isObject(p) && typeof p.tick === 'number' && typeof p.value === 'number')
              .map((p, pIdx) => ({
                id: str(p.id, `pt-${idx}-${pIdx}`, 80),
                tick: Math.max(0, Math.round(p.tick as number)),
                value: num(p.value, -100, 100000, 0),
              })),
          }))
          .filter((l) => l.target.length > 0 && l.points.length > 0)
      : undefined;
  let drumPrograms: DrumProgramSlot[] | undefined;
  let activeProgramId: string | undefined;
  if (raw.drumPrograms !== undefined && !Array.isArray(raw.drumPrograms)) {
    warnings.push('drumPrograms malformed; ignored.');
  }
  if (Array.isArray(raw.drumPrograms)) {
    const slots: DrumProgramSlot[] = [];
    const slotIds = new Set<string>();
    for (const [idx, slot] of (raw.drumPrograms as unknown[]).entries()) {
      if (!isObject(slot) || typeof slot.id !== 'string' || !slot.id || slotIds.has(slot.id)) {
        warnings.push(`drumPrograms[${idx}] is invalid or duplicate; dropped.`);
        continue;
      }
      slotIds.add(slot.id);
      const fallbackName = `Program ${slots.length + 1}`;
      const slotRefs = programRefsById.get(slot.id);
      slots.push({
        id: slot.id,
        name: str(slot.name, fallbackName, 60) || fallbackName,
        padBanks: deserializePadBanks(isObject(slot.padBanks) ? slot.padBanks : {}, warnings),
        ...(slotRefs ? { padAudioRefs: slotRefs } : {}),
      });
    }
    if (slots.length > 0) {
      drumPrograms = slots;
      if (slots.some((s) => s.id === raw.activeProgramId)) {
        activeProgramId = raw.activeProgramId as string;
      } else {
        warnings.push('activeProgramId missing or unknown; using the first drum program.');
        activeProgramId = slots[0].id;
      }
    }
  }
  if (raw.submixMix !== undefined && !isObject(raw.submixMix)) warnings.push('submixMix malformed; ignored.');
  const submixMix = sanitizeSubmixMix(raw.submixMix);
  const padFxScope = oneOf(raw.padFxScope, PAD_FX_SCOPES, 'selected');
  const activePadFx = sanitizeMpcFxPluginState(raw.activePadFx);
  const communityFxPlugins = sanitizeStoredCommunityFxPlugins(raw.communityFxPlugins, warnings);
  const pluginChains = sanitizeChains(raw.pluginChains);
  const polyBank = sanitizePolyBank(raw.polyBank, raw.polySeq);
  const instrumentPluginStates = sanitizeInstrumentPluginStates(raw.instrumentPluginStates);
  const resolvedVersion: 1 | 2 =
    version === 2 || flowArrangement || takes || timelineSession || (automationLanes && automationLanes.length > 0)
      ? 2
      : 1;

  return {
    ok: true,
    warnings,
    project: {
      schemaVersion: resolvedVersion,
      name: str(raw.name, 'Untitled Project', 80) || 'Untitled Project',
      savedAt,
      padBanks,
      sequences,
      activeSequenceId,
      songBlocks: deserializeSongBlocks(raw.songBlocks, seqIds, warnings),
      liveLayers: Array.isArray(raw.liveLayers) ? sanitizeLayers(raw.liveLayers, seqIds, 'liveLayers', warnings) : [],
      patch,
      mixer,
      padAudioRefs,
      audioAssets,
      ...(flowArrangement ? { flowArrangement } : {}),
      ...(takes ? { takes } : {}),
      ...(timelineSession ? { timelineSession } : {}),
      ...(automationLanes && automationLanes.length > 0 ? { automationLanes } : {}),
      ...(drumPrograms ? { drumPrograms, activeProgramId } : {}),
      ...(submixMix ? { submixMix } : {}),
      padFxScope,
      ...(activePadFx ? { activePadFx } : {}),
      ...(communityFxPlugins.length > 0 ? { communityFxPlugins } : {}),
      ...(Object.keys(pluginChains).length > 0 ? { pluginChains } : {}),
      ...(polyBank ? { polyBank } : {}),
      ...(isObject(raw.layerSetup) ? {layerSetup: readLabSetup(raw.layerSetup)} : {}),
      ...(isObject(raw.orbitPatch) ? { orbitPatch: readOrbit(raw.orbitPatch) } : {}),
      ...(Object.keys(instrumentPluginStates).length > 0 ? { instrumentPluginStates } : {}),
    },
  };
}

/** Decodes every embedded asset of a deserialized `.mpc.json` project. */
export function decodeProjectAudio(project: MpcProjectV1): Record<string, DecodedAudio> {
  const out: Record<string, DecodedAudio> = {};
  for (const [audioId, asset] of Object.entries(project.audioAssets)) out[audioId] = decodePcm16Base64ToChannels(asset);
  return out;
}

export function projectToJsonString(project: MpcProjectV1): string {
  return JSON.stringify(project, null, 2);
}

export function parseProjectJsonString(json: string): DeserializeResult {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}` };
  }
  return deserializeProject(raw);
}

// ---------------------------------------------------------------------------
// IndexedDB persistence
// ---------------------------------------------------------------------------

export const PROJECT_DB_NAME = 'mpc_diy_v1';
export const PROJECT_DB_VERSION = 1;
const PROJECT_STORE = 'project';
const AUDIO_STORE = 'audio';
const LATEST_KEY = 'latest';
const V1_BACKUP_KEY = 'v1_backup';

export type StorageFailure = { ok: false; reason: string };

export interface StorageOptions {
  /** IndexedDB factory override (defaults to `globalThis.indexedDB`). */
  indexedDB?: IDBFactory;
}

export type SaveProjectResult =
  | { ok: true; savedAt: string; audioWritten: number; audioReused: number; audioPruned: number }
  | StorageFailure;

export type LoadProjectResult =
  | { ok: true; project: MpcProjectV1; audio: Record<string, DecodedAudio>; warnings: string[] }
  | StorageFailure;

const errorText = (err: unknown): string =>
  err instanceof Error ? `${err.name}: ${err.message}` : err ? String(err) : 'unknown error';

function resolveFactory(options: StorageOptions): IDBFactory | null {
  if (options.indexedDB) return options.indexedDB;
  const g = globalThis as { indexedDB?: IDBFactory };
  try {
    return g.indexedDB ?? null;
  } catch {
    // Opaque origins can throw SecurityError even when reading the property.
    return null;
  }
}

function openProjectDb(options: StorageOptions): Promise<{ ok: true; db: IDBDatabase } | StorageFailure> {
  return new Promise((resolve) => {
    const factory = resolveFactory(options);
    if (!factory) {
      resolve({ ok: false, reason: 'IndexedDB is unavailable in this environment.' });
      return;
    }
    let settled = false;
    const finish = (result: { ok: true; db: IDBDatabase } | StorageFailure) => {
      if (settled) {
        if (result.ok) result.db.close();
        return;
      }
      settled = true;
      resolve(result);
    };
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(PROJECT_DB_NAME, PROJECT_DB_VERSION);
    } catch (err) {
      finish({ ok: false, reason: `IndexedDB open failed: ${errorText(err)}` });
      return;
    }
    request.onupgradeneeded = () => {
      try {
        const db = request.result;
        if (!db.objectStoreNames.contains(PROJECT_STORE)) db.createObjectStore(PROJECT_STORE);
        if (!db.objectStoreNames.contains(AUDIO_STORE)) db.createObjectStore(AUDIO_STORE);
      } catch (err) {
        finish({ ok: false, reason: `IndexedDB upgrade failed: ${errorText(err)}` });
      }
    };
    request.onblocked = () => {
      finish({ ok: false, reason: 'IndexedDB is blocked by another open tab; close it and retry.' });
    };
    request.onerror = (event) => {
      event?.preventDefault?.();
      finish({ ok: false, reason: `IndexedDB open failed: ${errorText(request.error)}` });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      finish({ ok: true, db });
    };
  });
}

/** Runs `body` in one transaction; resolves when it commits, never rejects. */
function runTransaction<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  body: (tx: IDBTransaction, setResult: (value: T) => void, fail: (reason: string) => void) => void
): Promise<{ ok: true; value: T } | StorageFailure> {
  return new Promise((resolve) => {
    let value: T | undefined;
    let failure: string | null = null;
    let tx: IDBTransaction;
    try {
      tx = db.transaction([PROJECT_STORE, AUDIO_STORE], mode);
    } catch (err) {
      resolve({ ok: false, reason: `IndexedDB transaction failed: ${errorText(err)}` });
      return;
    }
    const fail = (reason: string) => {
      if (failure === null) failure = reason;
      try {
        tx.abort();
      } catch {
        // already finished
      }
    };
    tx.oncomplete = () => {
      if (failure !== null) resolve({ ok: false, reason: failure });
      else resolve({ ok: true, value: value as T });
    };
    tx.onabort = () => resolve({ ok: false, reason: failure ?? `IndexedDB transaction aborted: ${errorText(tx.error)}` });
    // No preventDefault: a failed request must abort the whole transaction so a
    // partial save never commits.
    tx.onerror = (event) => {
      if (failure === null) failure = `IndexedDB request failed: ${errorText((event?.target as IDBRequest | null)?.error ?? tx.error)}`;
    };
    try {
      body(tx, (v) => (value = v), fail);
    } catch (err) {
      fail(`IndexedDB request failed: ${errorText(err)}`);
    }
  });
}

/**
 * Saves the project as the latest document. Audio buffers are stored once per
 * audioId; ids already in the `audio` store are not rewritten and ids no
 * longer referenced are pruned. Everything happens in one transaction.
 */
export async function saveProjectToStorage(
  input: ProjectSnapshot,
  options: StorageOptions = {}
): Promise<SaveProjectResult> {
  let doc: MpcProjectV1;
  let sources: Map<string, PadAudioSource>;
  try {
    doc = serializeProject(input, { includeAudio: false });
    sources = collectPadAudio(input.padBanks, input.padAudio).sources;
    collectProgramAudioRefs(input.drumPrograms, input.programAudio, sources);
    if (input.timelineAudio) {
      for (const audioId of collectReferencedTimelineAudioIds(input.timelineSession)) {
        const decoded = input.timelineAudio[audioId];
        if (decoded && decoded.channels.length > 0 && decoded.sampleRate > 0 && !sources.has(audioId)) {
          sources.set(audioId, { audioId, sampleRate: decoded.sampleRate, channels: decoded.channels });
        }
      }
    }
  } catch (err) {
    return { ok: false, reason: `Could not serialize project: ${errorText(err)}` };
  }

  const opened = await openProjectDb(options);
  if (!opened.ok) return opened;
  const { db } = opened;
  try {
    const result = await runTransaction<{ written: number; reused: number; pruned: number }>(
      db,
      'readwrite',
      (tx, setResult, fail) => {
        const audioStore = tx.objectStore(AUDIO_STORE);
        const keysReq = audioStore.getAllKeys();
        keysReq.onsuccess = () => {
          try {
            const existing = new Set(keysReq.result.map(String));
            let written = 0;
            let reused = 0;
            let pruned = 0;
            for (const [audioId, source] of sources) {
              if (existing.has(audioId)) {
                reused++;
                continue;
              }
              audioStore.put({ sampleRate: source.sampleRate, channels: source.channels }, audioId);
              written++;
            }
            for (const key of existing) {
              if (!sources.has(key)) {
                audioStore.delete(key);
                pruned++;
              }
            }
            const projStore = tx.objectStore(PROJECT_STORE);
            if (doc.schemaVersion === 2) {
              // Preserve a recoverable V1 copy when upgrading a V1 stored project to V2
              const prevReq = projStore.get(LATEST_KEY);
              prevReq.onsuccess = () => {
                const prev = prevReq.result as { schemaVersion?: number } | undefined;
                if (prev && prev.schemaVersion === 1) {
                  projStore.put(prev, V1_BACKUP_KEY);
                }
                projStore.put(doc, LATEST_KEY);
                setResult({ written, reused, pruned });
              };
            } else {
              projStore.put(doc, LATEST_KEY);
              setResult({ written, reused, pruned });
            }
          } catch (err) {
            fail(`IndexedDB write failed: ${errorText(err)}`);
          }
        };
      }
    );
    if (!result.ok) return result;
    return {
      ok: true,
      savedAt: doc.savedAt,
      audioWritten: result.value.written,
      audioReused: result.value.reused,
      audioPruned: result.value.pruned,
    };
  } finally {
    db.close();
  }
}

function toDecodedAudio(v: unknown): DecodedAudio | null {
  if (!isObject(v) || typeof v.sampleRate !== 'number' || !Number.isFinite(v.sampleRate) || v.sampleRate <= 0) {
    return null;
  }
  if (!Array.isArray(v.channels) || v.channels.length === 0) return null;
  if (!v.channels.every((c) => c instanceof Float32Array)) return null;
  return { sampleRate: v.sampleRate, channels: v.channels as Float32Array[] };
}

/** Loads and validates the latest saved project together with its audio. */
export async function loadProjectFromStorage(options: StorageOptions = {}): Promise<LoadProjectResult> {
  const opened = await openProjectDb(options);
  if (!opened.ok) return opened;
  const { db } = opened;
  try {
    const read = await runTransaction<{ doc: unknown; audio: Record<string, DecodedAudio>; corrupt: string[] }>(
      db,
      'readonly',
      (tx, setResult, fail) => {
        const docReq = tx.objectStore(PROJECT_STORE).get(LATEST_KEY);
        docReq.onsuccess = () => {
          const doc = docReq.result as unknown;
          const audio: Record<string, DecodedAudio> = {};
          const corrupt: string[] = [];
          setResult({ doc, audio, corrupt });
          if (!isObject(doc)) return;
          const ids = new Set<string>();
          if (isObject(doc.padAudioRefs)) {
            for (const id of Object.values(doc.padAudioRefs)) {
              if (typeof id === 'string' && id) ids.add(id);
            }
          }
          if (Array.isArray(doc.drumPrograms)) {
            for (const slot of doc.drumPrograms as unknown[]) {
              if (!isObject(slot) || !isObject(slot.padAudioRefs)) continue;
              for (const id of Object.values(slot.padAudioRefs)) {
                if (typeof id === 'string' && id) ids.add(id);
              }
            }
          }
          if (isObject(doc.timelineSession)) {
            for (const id of collectReferencedTimelineAudioIds(doc.timelineSession as unknown as TimelineSession)) {
              ids.add(id);
            }
          }
          const audioStore = tx.objectStore(AUDIO_STORE);
          for (const audioId of ids) {
            try {
              const req = audioStore.get(audioId);
              req.onsuccess = () => {
                if (req.result === undefined) return;
                const decoded = toDecodedAudio(req.result);
                if (decoded) audio[audioId] = decoded;
                else corrupt.push(audioId);
              };
            } catch (err) {
              fail(`IndexedDB read failed: ${errorText(err)}`);
              return;
            }
          }
        };
      }
    );
    if (!read.ok) return read;
    const { doc, audio, corrupt } = read.value;
    if (doc === undefined) return { ok: false, reason: 'No saved project found.' };
    const parsed = deserializeProject(doc, { availableAudioIds: Object.keys(audio) });
    if (!parsed.ok) return { ok: false, reason: parsed.error };
    const warnings = [...corrupt.map((id) => `stored audio "${id}" is corrupt; ignored.`), ...parsed.warnings];
    const used = new Set<string>([
      ...Object.values(parsed.project.padAudioRefs),
      ...(parsed.project.drumPrograms ?? []).flatMap((s) => Object.values(s.padAudioRefs ?? {})),
      ...collectReferencedTimelineAudioIds(parsed.project.timelineSession),
    ]);
    const usedAudio: Record<string, DecodedAudio> = {};
    for (const id of used) {
      if (audio[id]) usedAudio[id] = audio[id];
    }
    return { ok: true, project: parsed.project, audio: usedAudio, warnings };
  } finally {
    db.close();
  }
}

/** Clear stored audio and project data, optionally installing a blank project atomically. */
export async function clearProjectStorage(options: StorageOptions & { replacement?: MpcProjectV1 } = {}): Promise<{ ok: true } | StorageFailure> {
  const opened = await openProjectDb(options);
  if (!opened.ok) return opened;
  const { db } = opened;
  try {
    const result = await runTransaction<void>(db, 'readwrite', (tx) => {
      tx.objectStore(PROJECT_STORE).clear();
      tx.objectStore(AUDIO_STORE).clear();
      if (options.replacement) tx.objectStore(PROJECT_STORE).put(options.replacement, LATEST_KEY);
    });
    return result.ok ? { ok: true } : result;
  } finally {
    db.close();
  }
}
