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
  type LayerSlot,
  type PadAccentColor,
  type PadBankId,
  type PadConfig,
  type PadTriggerMode,
  type PianoRollNote,
  type SequencePattern,
  type SequenceTrack,
  type SongBlock,
} from './sequencerLogic';
import { sanitizePatch, type SynthPatch } from './patchDesigner';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export const PROJECT_SCHEMA_VERSION = 1;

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
  schemaVersion: 1;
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
}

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
  savedAt?: Date | string;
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

export function serializeProject(input: ProjectSnapshot, options: SerializeOptions = {}): MpcProjectV1 {
  const includeAudio = options.includeAudio !== false;
  const padBanks = {} as Record<PadBankId, PadConfig[]>;
  for (const bank of PAD_BANK_IDS) padBanks[bank] = (input.padBanks[bank] || []).map(toSerializablePad);

  const { padAudioRefs, sources } = collectPadAudio(input.padBanks, input.padAudio);
  const audioAssets: Record<string, SerializedPcmAudio> = {};
  if (includeAudio) {
    for (const [audioId, source] of sources) {
      audioAssets[audioId] = encodeChannelDataToPcm16Base64(source.channels, source.sampleRate);
    }
  }

  // JSON round-trip yields a plain, structured-clone-safe deep copy.
  const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

  return {
    schemaVersion: 1,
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
const TRIGGER_MODES: readonly PadTriggerMode[] = ['oneshot', 'noteon'];
const TRACK_TYPES: readonly SequenceTrack['type'][] = ['pad', 'synth', 'chordProg'];
const STEP_COUNTS = [16, 32, 64] as const;

function sanitizePad(saved: Raw, base: PadConfig, warnings: string[]): PadConfig {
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
    decay: num(saved.decay, 0.05, 2.5, base.decay),
    reverse: bool(saved.reverse, base.reverse),
    triggerMode: oneOf(saved.triggerMode, TRIGGER_MODES, base.triggerMode),
    chokeGroup: int(saved.chokeGroup, 0, 4, base.chokeGroup),
    muted: bool(saved.muted, base.muted),
    solo: bool(saved.solo, base.solo),
  };
  if (saved.hasCustomSample === true) pad.hasCustomSample = true;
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
  // chopSampleId is intentionally never restored: Chop Studio samples are not persisted.
  return pad;
}

function deserializePadBanks(raw: Raw, warnings: string[]): Record<PadBankId, PadConfig[]> {
  const defaults = createDefaultPadConfigs();
  const out = {} as Record<PadBankId, PadConfig[]>;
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
      return saved ? sanitizePad(saved, base, warnings) : base;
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
    const step = int(n.step, 0, stepsCount - 1, 0);
    let id = typeof n.id === 'string' ? n.id.slice(0, 80) : '';
    for (let suffix = out.length; !id || ids.has(id); suffix++) id = `pn-${suffix}`;
    ids.add(id);
    out.push({
      id,
      midi: int(n.midi, 0, 127, 60),
      step,
      durationSteps: int(n.durationSteps, 1, stepsCount - step, 1),
      velocity: num(n.velocity, 0.01, 1, 0.8),
    });
  }
  if (dropped > 0) warnings.push(`${where}: dropped ${dropped} invalid piano-roll note(s).`);
  return out;
}

/** Piano-roll fields of a saved sequence. A pad reference that does not resolve reverts to the synth. */
function sanitizePianoRoll(
  s: Raw,
  stepsCount: number,
  padIds: Set<string>,
  where: string,
  warnings: string[]
): Pick<SequencePattern, 'pianoRollNotes' | 'pianoRollTarget' | 'pianoRollPadId'> {
  const out: Pick<SequencePattern, 'pianoRollNotes' | 'pianoRollTarget' | 'pianoRollPadId'> = {};
  const notes = sanitizePianoRollNotes(s.pianoRollNotes, stepsCount, where, warnings);
  if (notes.length > 0) out.pianoRollNotes = notes;

  if (s.pianoRollTarget === 'synth' || s.pianoRollTarget === 'keygroup') out.pianoRollTarget = s.pianoRollTarget;
  else if (s.pianoRollTarget !== undefined) warnings.push(`${where}: unknown pianoRollTarget; using the synth.`);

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
    out.push({
      id: s.id.slice(0, 80),
      name: str(s.name, `Sequence ${out.length + 1}`, 60),
      bpm: num(s.bpm, 40, 240, 92),
      swing: num(s.swing, 50, 75, 50),
      stepsCount,
      tracks,
      ...sanitizePianoRoll(s, stepsCount, padIds, where, warnings),
    });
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

export function deserializeProject(raw: unknown, options: DeserializeOptions = {}): DeserializeResult {
  if (!isObject(raw)) return { ok: false, error: 'Project file is not a JSON object.' };
  if (raw.schemaVersion !== PROJECT_SCHEMA_VERSION) {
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
  // Drop assets no pad uses.
  const used = new Set(Object.values(padAudioRefs));
  for (const audioId of Object.keys(audioAssets)) if (!used.has(audioId)) delete audioAssets[audioId];

  let savedAt = typeof raw.savedAt === 'string' ? raw.savedAt : '';
  if (Number.isNaN(Date.parse(savedAt))) {
    warnings.push('savedAt missing or invalid.');
    savedAt = new Date(0).toISOString();
  }

  if (!Array.isArray(raw.liveLayers) && raw.liveLayers !== undefined) warnings.push('liveLayers malformed; cleared.');

  return {
    ok: true,
    warnings,
    project: {
      schemaVersion: 1,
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
  return g.indexedDB ?? null;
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
            tx.objectStore(PROJECT_STORE).put(doc, LATEST_KEY);
            setResult({ written, reused, pruned });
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
          if (!isObject(doc) || !isObject(doc.padAudioRefs)) return;
          const ids = new Set(Object.values(doc.padAudioRefs).filter((id): id is string => typeof id === 'string'));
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
    const used = new Set(Object.values(parsed.project.padAudioRefs));
    const usedAudio: Record<string, DecodedAudio> = {};
    for (const id of used) usedAudio[id] = audio[id];
    return { ok: true, project: parsed.project, audio: usedAudio, warnings };
  } finally {
    db.close();
  }
}

/** Deletes the saved project and all stored audio. */
export async function clearProjectStorage(options: StorageOptions = {}): Promise<{ ok: true } | StorageFailure> {
  const opened = await openProjectDb(options);
  if (!opened.ok) return opened;
  const { db } = opened;
  try {
    const result = await runTransaction<void>(db, 'readwrite', (tx) => {
      tx.objectStore(PROJECT_STORE).clear();
      tx.objectStore(AUDIO_STORE).clear();
    });
    return result.ok ? { ok: true } : result;
  } finally {
    db.close();
  }
}
