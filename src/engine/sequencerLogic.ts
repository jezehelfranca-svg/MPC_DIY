import { midiNumberToNoteName } from './musicTheory';

export type PadBankId = 'A' | 'B' | 'C' | 'D';
export type PadTriggerMode = 'oneshot' | 'noteon' | 'loop';
export type NoteRepeatDivision = '4n' | '8n' | '8t' | '16n' | '16t' | '32n';

export type PadAccentColor = 'rose' | 'amber' | 'sky' | 'emerald' | 'violet';

export type PadLayerPlayMode = 'stack' | 'cycle' | 'velocity' | 'random';
export type PadSubmixId = 'drum' | 'sub1' | 'sub2';
export type PadZoneLayout = 'off' | 'split' | 'quad';

export interface PadLayerConfig {
  id: string;
  label?: string;
  sourcePadId?: string;
  startNorm: number;
  endNorm: number;
  gain: number;
  tune?: number;
  velMin?: number;
  velMax?: number;
  muted?: boolean;
}

export interface DrumProgramSlot {
  id: string;
  name: string;
  padBanks: Record<PadBankId, PadConfig[]>;
  /** Persisted custom-sample references for this program (padId -> audioId). */
  padAudioRefs?: Record<string, string>;
}

export interface PadConfig {
  id: string; // e.g., "A01"
  bank: PadBankId;
  index: number; // 0..15 (0 = bottom-left Pad 1, 15 = top-right Pad 16)
  name: string;
  shortLabel: string;
  recipeId: string; // Procedural synthesis recipe or 'custom' / 'slice'
  color: PadAccentColor;
  tune: number; // -12 to +12 semitones
  fineTune: number; // -50 to +50 cents
  gain: number; // 0.0 to 1.5
  pan: number; // -1.0 to 1.0
  filterCutoff: number; // 120 to 18000 Hz
  filterQ: number; // 0.5 to 12
  startNorm: number; // 0.0 to 0.95
  endNorm: number; // 0.05 to 1.0
  attack: number; // 0.001 to 0.5 s
  decay: number; // 0.05 to 2.5 s
  reverse: boolean;
  triggerMode: PadTriggerMode;
  chokeGroup: number; // 0 = off, 1..4 = choke group
  muted: boolean;
  solo: boolean;
  hasCustomSample?: boolean;
  sourcePadId?: string; // If created via Slice from another pad
  release?: number; // optional fade-out (s) at the end of the played region (Chop Studio slices)
  chopSampleId?: string; // set when the pad plays a Chop Studio slice
  rootNote?: string; // keynote of the sample ('C1'..'C6'); undefined = unset (keygroup assumes C4)
  layers?: PadLayerConfig[]; // up to 4 sample layers triggered together / cycled / by velocity
  layerPlayMode?: PadLayerPlayMode; // default 'stack'
  linkedPadIds?: string[]; // pads that also fire when this pad is hit (simultaneous trigger)
  submix?: PadSubmixId; // drum sub-mix routing; undefined = 'drum'
  zoneLayout?: PadZoneLayout; // finger-drumming pad zones; undefined = 'off'
  loopBpm?: number; // tempo the loop sample was captured at; loop pads follow project tempo via bpm / loopBpm
  loopBars?: number; // captured loop length in bars (UI label)
  fxEnabled?: boolean; // routes this pad through the Pad FX insert when padFxScope is 'selected'; undefined = off
  thumbnailDataUrl?: string; // tiny (<= 32 KB) jpeg/png/webp data URL shown behind the pad label (Video -> Kit)
}

const ROOT_NOTE_MIN_MIDI = 24; // C1
const ROOT_NOTE_MAX_MIDI = 84; // C6

/** Chromatic keynote choices C1..C6 (61 notes, sharps as in musicTheory). */
export const PAD_ROOT_NOTE_OPTIONS: readonly string[] = Object.freeze(
  Array.from({ length: ROOT_NOTE_MAX_MIDI - ROOT_NOTE_MIN_MIDI + 1 }, (_, i) =>
    midiNumberToNoteName(ROOT_NOTE_MIN_MIDI + i)
  )
);

const ROOT_NOTE_SET: ReadonlySet<string> = new Set(PAD_ROOT_NOTE_OPTIONS);

export function isValidRootNote(value: unknown): value is string {
  return typeof value === 'string' && ROOT_NOTE_SET.has(value);
}

export interface SampleSlice {
  index: number;
  startNorm: number;
  endNorm: number;
}

export interface ChordStepEvent {
  symbol: string;
  notes: string[];
  padIndex: number;
}

export interface SequenceTrack {
  id: string;
  label: string;
  type: 'pad' | 'synth' | 'chordProg';
  harmonyKit?: import('./harmony/types').DrumInstrumentId;
  /** Optional WAM 2.0 instrument plugin ID for 'synth' / 'chordProg' tracks (unset = built-in MPC synth). */
  instrumentPluginId?: string;
  padId?: string; // e.g., 'A01'
  synthNote?: string; // e.g., 'C3' or chord label
  synthNotes?: string[]; // optional chord notes
  stepChords?: (ChordStepEvent | null)[]; // per-step chords for 'chordProg' tracks
  stepTunes?: (number | null)[]; // per-step semitone tune override (from 16 Levels recording)
  stepCutoffs?: (number | null)[]; // per-step filter cutoff override (from 16 Levels recording)
  stepGates?: (number | null)[]; // per-step chord gate in steps (kept when Merge Down tiles a shorter chord track)
  color: PadAccentColor;
  steps: number[]; // length 16, 32, or 64 (0 = off, 0.01..1.0 = velocity)
  muted: boolean;
}

export interface PianoRollNote {
  /** Voice chosen in Harmony Lab. Unassigned notes use the project synth. */
  harmonyInstrument?: import('./harmony/types').InstrumentId;
  id: string;
  midi: number;
  step: number; // 16th-note step the note starts on
  durationSteps: number;
  velocity: number; // 0.01..1
}

export interface SequencePattern {
  id: string;
  name: string;
  bpm: number;
  swing: number; // 50..75 (%)
  stepsCount: number; // 16 (1 bar), 32 (2 bars), or 64 (4 bars)
  tracks: SequenceTrack[];
  pianoRollNotes?: PianoRollNote[];
  pianoRollTarget?: 'synth' | 'keygroup' | 'wam'; // unset = synth
  pianoRollPadId?: string; // pad played chromatically when the target is 'keygroup'
  pianoRollInstrumentId?: string; // WAM 2.0 instrument plugin ID when target is 'wam'
  /** PR 07: Optional native Harmony Lab clips preserving exact beat timing & instruments. */
  harmonyClips?: import('./harmony/sceneBridge').HarmonyNoteClip[];
}

let uniqueIdCounter = 0;

/** Collision-proof id: random UUID, or timestamp + counter where `crypto.randomUUID` is missing. */
export function createUniqueId(prefix: string): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof cryptoApi?.randomUUID === 'function') return `${prefix}-${cryptoApi.randomUUID()}`;
  uniqueIdCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${uniqueIdCounter}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * A sequence stacked on top of another one so they play together
 * (MPC-style layering). Each layer loops at its own length.
 */
export interface LayerSlot {
  seqId: string;
  muted: boolean;
  volume: number; // 0..1.2, scales every step velocity of the layer
}

export interface SongBlock {
  id: string;
  seqId: string; // main sequence of the block
  repeats: number; // 1..8
  layers?: LayerSlot[]; // extra sequences that play together with seqId
}

/**
 * Classic Akai MPC visual layout:
 * Row 0 (top):    Pad 13, 14, 15, 16 (indices 12, 13, 14, 15)
 * Row 1:          Pad  9, 10, 11, 12 (indices  8,  9, 10, 11)
 * Row 2:          Pad  5,  6,  7,  8 (indices  4,  5,  6,  7)
 * Row 3 (bottom): Pad  1,  2,  3,  4 (indices  0,  1,  2,  3)
 */
export const MPC_PAD_VISUAL_ORDER: readonly number[] = [
  12, 13, 14, 15,
  8, 9, 10, 11,
  4, 5, 6, 7,
  0, 1, 2, 3,
];

export const PAD_KEYBOARD_SHORTCUTS: Record<string, number> = {
  '1': 12, '2': 13, '3': 14, '4': 15,
  q: 8, w: 9, e: 10, r: 11,
  a: 4, s: 5, d: 6, f: 7,
  z: 0, x: 1, c: 2, v: 3,
};

export const PAD_INDEX_TO_KEY_LABEL: Record<number, string> = {
  12: '1', 13: '2', 14: '3', 15: '4',
  8: 'Q', 9: 'W', 10: 'E', 11: 'R',
  4: 'A', 5: 'S', 6: 'D', 7: 'F',
  0: 'Z', 1: 'X', 2: 'C', 3: 'V',
};

export function getStepDurationMs(bpm: number, stepsPerBeat = 4): number {
  const safeBpm = Math.max(40, Math.min(240, bpm));
  return 60000 / safeBpm / stepsPerBeat;
}

/**
 * Authentic MPC Swing (50% = straight, 66% = classic triplet swing, up to 75%).
 * Applies delay strictly to odd 16th-note subdivisions (steps 1, 3, 5, 7, ...).
 */
export function getSwingOffsetMs(stepIndex: number, bpm: number, swingPercent: number): number {
  if (stepIndex % 2 === 0) return 0;
  const clampedSwing = Math.max(50, Math.min(75, swingPercent));
  const sixteenthMs = getStepDurationMs(bpm, 4);
  const swingRatio = (clampedSwing - 50) / 50; // 0..0.5
  return Number((sixteenthMs * swingRatio * 0.66).toFixed(2));
}

export function getNoteRepeatIntervalMs(bpm: number, division: NoteRepeatDivision): number {
  const beatMs = 60000 / Math.max(40, Math.min(240, bpm));
  switch (division) {
    case '4n':
      return beatMs;
    case '8n':
      return beatMs / 2;
    case '8t':
      return beatMs / 3;
    case '16n':
      return beatMs / 4;
    case '16t':
      return beatMs / 6;
    case '32n':
      return beatMs / 8;
  }
}

export function computeSampleSlices(startNorm: number, endNorm: number, sliceCount: number): SampleSlice[] {
  const safeStart = Math.max(0, Math.min(0.95, startNorm));
  const safeEnd = Math.max(safeStart + 0.02, Math.min(1, endNorm));
  const count = Math.max(1, Math.min(16, Math.floor(sliceCount)));
  const span = safeEnd - safeStart;
  const step = span / count;

  const slices: SampleSlice[] = [];
  for (let i = 0; i < count; i++) {
    slices.push({
      index: i,
      startNorm: Number((safeStart + i * step).toFixed(4)),
      endNorm: Number((i === count - 1 ? safeEnd : safeStart + (i + 1) * step).toFixed(4)),
    });
  }
  return slices;
}

/**
 * Transient / Threshold Auto-Chop (Akai MPC Sample Chop Mode):
 * Detects sharp energy rises in waveform peaks within [startNorm, endNorm]
 * and places slice boundaries on the detected transients.
 */
export function computeTransientSlices(
  peaks: ArrayLike<number>,
  startNorm: number,
  endNorm: number,
  sensitivity = 0.55,
  maxSlices = 8
): SampleSlice[] {
  const safeStart = Math.max(0, Math.min(0.95, startNorm));
  const safeEnd = Math.max(safeStart + 0.02, Math.min(1, endNorm));
  const targetMax = Math.max(1, Math.min(16, Math.floor(maxSlices)));
  const sens = Math.max(0.1, Math.min(0.95, sensitivity));

  if (!peaks || peaks.length < 8 || targetMax === 1) {
    return computeSampleSlices(safeStart, safeEnd, targetMax);
  }

  const startIdx = Math.max(0, Math.floor(safeStart * peaks.length));
  const endIdx = Math.min(peaks.length - 1, Math.ceil(safeEnd * peaks.length));
  const spanBins = endIdx - startIdx;
  if (spanBins < 4) {
    return computeSampleSlices(safeStart, safeEnd, targetMax);
  }

  // Compute local peak max inside region for threshold normalization
  let maxPeak = 0.001;
  for (let i = startIdx; i <= endIdx; i++) {
    if (peaks[i] > maxPeak) maxPeak = peaks[i];
  }

  // Higher sensitivity => lower threshold & smaller minimum gap
  const fluxThreshold = maxPeak * (0.42 - sens * 0.34);
  const absThreshold = maxPeak * (0.28 - sens * 0.2);
  const minGapBins = Math.max(2, Math.floor(spanBins / (targetMax * 2.1)));

  const candidates: { idx: number; score: number }[] = [];
  for (let i = startIdx + 2; i < endIdx - 1; i++) {
    const prevAvg = (peaks[i - 1] + peaks[i - 2]) * 0.5;
    const flux = peaks[i] - prevAvg;
    if (flux >= fluxThreshold && peaks[i] >= absThreshold) {
      // Local onset peak check
      if (peaks[i] >= peaks[i - 1]) {
        candidates.push({ idx: i, score: flux + peaks[i] * 0.35 });
      }
    }
  }

  // Greedy non-maximum suppression sorted by transient strength
  candidates.sort((a, b) => b.score - a.score);
  const chosenBins: number[] = [];
  for (const cand of candidates) {
    if (chosenBins.length >= targetMax - 1) break;
    if (cand.idx - startIdx < minGapBins || endIdx - cand.idx < minGapBins) continue;
    const tooClose = chosenBins.some((b) => Math.abs(b - cand.idx) < minGapBins);
    if (!tooClose) {
      chosenBins.push(cand.idx);
    }
  }

  if (chosenBins.length === 0) {
    return computeSampleSlices(safeStart, safeEnd, targetMax);
  }

  chosenBins.sort((a, b) => a - b);
  const boundaries = [
    safeStart,
    ...chosenBins.map((b) => Number((b / peaks.length).toFixed(4))),
    safeEnd,
  ];

  const slices: SampleSlice[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const s = boundaries[i];
    const e = boundaries[i + 1];
    if (e - s >= 0.005) {
      slices.push({ index: slices.length, startNorm: s, endNorm: e });
    }
  }

  return slices.length > 0 ? slices : computeSampleSlices(safeStart, safeEnd, targetMax);
}

export function quantizeTimeToStep(elapsedMs: number, bpm: number, totalSteps = 16): number {
  const stepMs = getStepDurationMs(bpm, 4);
  const rawStep = Math.round(elapsedMs / stepMs);
  return ((rawStep % totalSteps) + totalSteps) % totalSteps;
}

export function toggleTrackStep(track: SequenceTrack, stepIndex: number, velocity = 0.85): SequenceTrack {
  const nextSteps = track.steps.slice();
  const nextTunes = track.stepTunes ? track.stepTunes.slice() : undefined;
  const nextCutoffs = track.stepCutoffs ? track.stepCutoffs.slice() : undefined;
  if (stepIndex >= 0 && stepIndex < nextSteps.length) {
    const turningOff = nextSteps[stepIndex] > 0;
    nextSteps[stepIndex] = turningOff ? 0 : velocity;
    if (turningOff) {
      if (nextTunes) nextTunes[stepIndex] = null;
      if (nextCutoffs) nextCutoffs[stepIndex] = null;
    }
  }
  return {
    ...track,
    steps: nextSteps,
    ...(nextTunes ? { stepTunes: nextTunes } : {}),
    ...(nextCutoffs ? { stepCutoffs: nextCutoffs } : {}),
  };
}

function resizeArrayTiled<T>(arr: T[], targetLen: number, fallback: T): T[] {
  const srcLen = arr.length;
  const out = new Array<T>(targetLen);
  for (let i = 0; i < targetLen; i++) {
    if (srcLen > 0) {
      const val = arr[i % srcLen];
      if (val && typeof val === 'object') {
        out[i] = JSON.parse(JSON.stringify(val));
      } else {
        out[i] = val;
      }
    } else {
      out[i] = fallback;
    }
  }
  return out;
}

export function setSequenceBarLength(seq: SequencePattern, bars: 1 | 2 | 4): SequencePattern {
  const targetSteps = bars * 16;
  if (seq.stepsCount === targetSteps) return seq;

  const nextTracks: SequenceTrack[] = seq.tracks.map((tr) => ({
    ...tr,
    steps: resizeArrayTiled(tr.steps, targetSteps, 0),
    ...(tr.stepChords
      ? { stepChords: resizeArrayTiled<ChordStepEvent | null>(tr.stepChords, targetSteps, null) }
      : {}),
    ...(tr.stepTunes
      ? { stepTunes: resizeArrayTiled<number | null>(tr.stepTunes, targetSteps, null) }
      : {}),
    ...(tr.stepCutoffs
      ? { stepCutoffs: resizeArrayTiled<number | null>(tr.stepCutoffs, targetSteps, null) }
      : {}),
    ...(tr.stepGates
      ? { stepGates: resizeArrayTiled<number | null>(tr.stepGates, targetSteps, null) }
      : {}),
  }));

  return {
    ...seq,
    stepsCount: targetSteps,
    tracks: nextTracks,
    // Piano-roll notes are not tiled when growing; shrinking drops or trims what no longer fits.
    ...(seq.pianoRollNotes
      ? {
          pianoRollNotes: seq.pianoRollNotes
            .filter((n) => n.step < targetSteps)
            .map((n) => ({ ...n, durationSteps: Math.min(n.durationSteps, targetSteps - n.step) })),
        }
      : {}),
  };
}

export function doubleSequenceLength(seq: SequencePattern): SequencePattern {
  const currentBars = Math.max(1, Math.round((seq.stepsCount || 16) / 16));
  const nextBars = (currentBars >= 4 ? 4 : currentBars * 2) as 1 | 2 | 4;
  return setSequenceBarLength(seq, nextBars);
}

export function recordPadStepToSequence(
  seq: SequencePattern,
  pad: PadConfig,
  stepIndex: number,
  velocity: number,
  override?: { tuneSemitones?: number; filterCutoff?: number }
): SequencePattern {
  const totalSteps = seq.stepsCount || 16;
  const safeStep = ((Math.floor(stepIndex) % totalSteps) + totalSteps) % totalSteps;
  const safeVel = Math.max(0.35, Math.min(1, Number(velocity.toFixed(2))));
  const hasTuneOverride =
    override?.tuneSemitones !== undefined && override.tuneSemitones !== pad.tune;
  const hasCutoffOverride =
    override?.filterCutoff !== undefined && Math.abs(override.filterCutoff - pad.filterCutoff) > 1;

  const existingIdx = seq.tracks.findIndex((t) => t.type === 'pad' && t.padId === pad.id);
  if (existingIdx >= 0) {
    const nextTracks = seq.tracks.map((tr, tIdx) => {
      if (tIdx !== existingIdx) return tr;
      const steps = resizeArrayTiled(tr.steps, totalSteps, 0);
      steps[safeStep] = safeVel;

      let stepTunes = tr.stepTunes ? resizeArrayTiled(tr.stepTunes, totalSteps, null) : undefined;
      if (hasTuneOverride || stepTunes) {
        if (!stepTunes) stepTunes = Array<number | null>(totalSteps).fill(null);
        stepTunes[safeStep] = hasTuneOverride ? Math.round(override!.tuneSemitones!) : null;
      }

      let stepCutoffs = tr.stepCutoffs
        ? resizeArrayTiled(tr.stepCutoffs, totalSteps, null)
        : undefined;
      if (hasCutoffOverride || stepCutoffs) {
        if (!stepCutoffs) stepCutoffs = Array<number | null>(totalSteps).fill(null);
        stepCutoffs[safeStep] = hasCutoffOverride ? Math.round(override!.filterCutoff!) : null;
      }

      return {
        ...tr,
        steps,
        ...(stepTunes ? { stepTunes } : {}),
        ...(stepCutoffs ? { stepCutoffs } : {}),
      };
    });
    return { ...seq, tracks: nextTracks };
  }

  const steps = Array<number>(totalSteps).fill(0);
  steps[safeStep] = safeVel;
  const stepTunes = hasTuneOverride ? Array<number | null>(totalSteps).fill(null) : undefined;
  if (stepTunes) stepTunes[safeStep] = Math.round(override!.tuneSemitones!);
  const stepCutoffs = hasCutoffOverride ? Array<number | null>(totalSteps).fill(null) : undefined;
  if (stepCutoffs) stepCutoffs[safeStep] = Math.round(override!.filterCutoff!);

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
        steps,
        ...(stepTunes ? { stepTunes } : {}),
        ...(stepCutoffs ? { stepCutoffs } : {}),
      },
    ],
  };
}

export function createBlankSequence(index: number, bpm = 92, swing = 58): SequencePattern {
  const num = index + 1;
  return {
    id: `seq-custom-${Date.now()}-${num}`,
    name: `Beat ${num}`,
    bpm,
    swing,
    stepsCount: 16,
    tracks: [
      { id: `t-kick-${num}`, label: 'A01 808 Kick', type: 'pad', padId: 'A01', color: 'rose', muted: false, steps: Array(16).fill(0) },
      { id: `t-snare-${num}`, label: 'A03 Crisp Snare', type: 'pad', padId: 'A03', color: 'amber', muted: false, steps: Array(16).fill(0) },
      { id: `t-hat-${num}`, label: 'A05 Closed Hat', type: 'pad', padId: 'A05', color: 'sky', muted: false, steps: Array(16).fill(0) },
      { id: `t-sub-${num}`, label: 'A16 Sub 808', type: 'pad', padId: 'A16', color: 'emerald', muted: false, steps: Array(16).fill(0) },
    ],
  };
}

export function createDefaultSongBlocks(): SongBlock[] {
  return [
    { id: 'song-b1', seqId: 'seq-boombap', repeats: 2 },
    { id: 'song-b2', seqId: 'seq-neosoul', repeats: 1 },
    { id: 'song-b3', seqId: 'seq-boombap', repeats: 1 },
  ];
}

export function computeSongTotalBars(blocks: SongBlock[], sequences: SequencePattern[]): number {
  let total = 0;
  for (const blk of blocks) {
    const stack = resolveLayerStack(blk.seqId, blk.layers, sequences);
    if (stack.length === 0) continue;
    const blockBars = Math.max(1, Math.round(getStackLengthSteps(stack) / 16));
    total += blockBars * Math.max(1, Math.min(8, Math.floor(blk.repeats)));
  }
  return total;
}

// ---------------------------------------------------------------------------
// Sequence layering (layer stacks + song scenes)
// ---------------------------------------------------------------------------

export interface ResolvedLayer {
  seq: SequencePattern;
  volume: number;
  isMain: boolean;
}

export function clampLayerVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 1;
  return Math.max(0, Math.min(1.2, Number(volume.toFixed(2))));
}

/**
 * Resolves a main sequence plus its layer slots into the list of sequences
 * that should sound together. The main sequence always comes first; missing,
 * muted, and duplicate layers are dropped.
 */
export function resolveLayerStack(
  mainSeqId: string | null | undefined,
  layers: LayerSlot[] | undefined,
  sequences: SequencePattern[]
): ResolvedLayer[] {
  const out: ResolvedLayer[] = [];
  const seen = new Set<string>();
  const main = mainSeqId ? sequences.find((s) => s.id === mainSeqId) : undefined;
  if (main) {
    out.push({ seq: main, volume: 1, isMain: true });
    seen.add(main.id);
  }
  for (const layer of layers || []) {
    if (layer.muted || seen.has(layer.seqId)) continue;
    const seq = sequences.find((s) => s.id === layer.seqId);
    if (!seq) continue;
    seen.add(seq.id);
    out.push({ seq, volume: clampLayerVolume(layer.volume), isMain: false });
  }
  return out;
}

/** Length of a layer stack in steps: the longest layer decides. */
export function getStackLengthSteps(stack: { seq: SequencePattern }[]): number {
  let max = 16;
  for (const layer of stack) {
    max = Math.max(max, layer.seq.stepsCount || 16);
  }
  return max;
}

/** Which step of a layer plays at a given step of the stack (shorter layers loop). */
export function getLayerStepIndex(stackStep: number, seq: SequencePattern): number {
  const len = Math.max(16, seq.stepsCount || 16);
  return ((Math.floor(stackStep) % len) + len) % len;
}

/** Adds the sequence as a layer, or removes it if it is already layered. */
export function toggleLayerSlot(layers: LayerSlot[] | undefined, seqId: string): LayerSlot[] {
  const list = layers || [];
  if (list.some((l) => l.seqId === seqId)) {
    return list.filter((l) => l.seqId !== seqId);
  }
  return [...list, { seqId, muted: false, volume: 1 }];
}

export function updateLayerSlot(
  layers: LayerSlot[] | undefined,
  seqId: string,
  changes: Partial<Pick<LayerSlot, 'muted' | 'volume'>>
): LayerSlot[] {
  return (layers || []).map((l) =>
    l.seqId === seqId
      ? {
          ...l,
          ...changes,
          ...(changes.volume !== undefined ? { volume: clampLayerVolume(changes.volume) } : {}),
        }
      : l
  );
}

/** Drops layer slots that point at deleted sequences. */
export function pruneLayerSlots(layers: LayerSlot[] | undefined, sequences: SequencePattern[]): LayerSlot[] {
  return (layers || []).filter((l) => sequences.some((s) => s.id === l.seqId));
}

/**
 * Tiles every layer's piano-roll notes across `totalSteps`, scaled by layer
 * volume. Notes sharing a pitch and start step are combined (loudest wins).
 */
function mergePianoRollNotes(stack: ResolvedLayer[], totalSteps: number): PianoRollNote[] {
  const byPosition = new Map<string, PianoRollNote>();
  let serial = 0;
  for (const layer of stack) {
    const vol = clampLayerVolume(layer.volume);
    if (vol <= 0) continue;
    const loopLen = Math.max(16, layer.seq.stepsCount || 16);
    for (let offset = 0; offset < totalSteps; offset += loopLen) {
      for (const note of layer.seq.pianoRollNotes ?? []) {
        const step = offset + note.step;
        if (note.step >= loopLen || step >= totalSteps) continue;
        const velocity = Math.max(0.01, Math.min(1, Number((note.velocity * vol).toFixed(2))));
        const key = `${note.midi}:${step}:${note.harmonyInstrument ?? ''}`;
        const existing = byPosition.get(key);
        if (existing && existing.velocity >= velocity) continue;
        byPosition.set(key, {
          ...note,
          id: `${layer.seq.id}-${note.id}-m${serial++}`,
          midi: note.midi,
          step,
          durationSteps: Math.max(1, Math.min(note.durationSteps, loopLen - note.step, totalSteps - step)),
          velocity,
        });
      }
    }
  }
  return Array.from(byPosition.values()).sort((a, b) => a.step - b.step || a.midi - b.midi);
}

/**
 * MPC "merge down": bakes every layer of a stack into one new sequence.
 * The result is as long as the longest layer, shorter layers are tiled,
 * velocities are scaled by layer volume, and pad tracks that hit the same
 * pad are combined (loudest hit wins on a shared step).
 */
export function mergeLayerStack(
  stack: ResolvedLayer[],
  options: { id?: string; name?: string } = {}
): SequencePattern | null {
  if (stack.length === 0) return null;
  const main = stack.find((l) => l.isMain)?.seq ?? stack[0].seq;
  const rawLen = getStackLengthSteps(stack);
  const totalSteps = rawLen <= 16 ? 16 : rawLen <= 32 ? 32 : 64;

  const tracks: SequenceTrack[] = [];
  const padTrackIdx = new Map<string, number>();

  for (const layer of stack) {
    const vol = clampLayerVolume(layer.volume);
    for (const tr of layer.seq.tracks) {
      if (tr.muted) continue;
      const steps = resizeArrayTiled(tr.steps, totalSteps, 0).map((v) =>
        v > 0 ? Math.max(0.01, Math.min(1, Number((v * vol).toFixed(2)))) : 0
      );
      if (vol <= 0 || !steps.some((v) => v > 0)) continue;
      const stepTunes = tr.stepTunes ? resizeArrayTiled(tr.stepTunes, totalSteps, null) : undefined;
      const stepCutoffs = tr.stepCutoffs ? resizeArrayTiled(tr.stepCutoffs, totalSteps, null) : undefined;
      const stepChords = tr.stepChords
        ? resizeArrayTiled<ChordStepEvent | null>(tr.stepChords, totalSteps, null)
        : undefined;
      // Tiling a shorter chord track would change how long each chord rings
      // (the gate runs to the next hit), so bake the source gates in.
      const srcLen = tr.steps.length || 16;
      const stepGates =
        tr.type === 'chordProg' && (srcLen !== totalSteps || tr.stepGates)
          ? resizeArrayTiled<number | null>(
              tr.steps.map((v, i) =>
                v > 0 ? (tr.stepGates?.[i] ?? getChordGateSteps(tr, i)) : null
              ),
              totalSteps,
              null
            )
          : undefined;

      const padKey = `${tr.padId}:${tr.harmonyKit ?? ''}`;
      if (tr.type === 'pad' && tr.padId && padTrackIdx.has(padKey)) {
        const existing = tracks[padTrackIdx.get(padKey)!];
        for (let i = 0; i < totalSteps; i++) {
          if (steps[i] > existing.steps[i]) {
            existing.steps[i] = steps[i];
            if (stepTunes || existing.stepTunes) {
              if (!existing.stepTunes) existing.stepTunes = Array<number | null>(totalSteps).fill(null);
              existing.stepTunes[i] = stepTunes?.[i] ?? null;
            }
            if (stepCutoffs || existing.stepCutoffs) {
              if (!existing.stepCutoffs) existing.stepCutoffs = Array<number | null>(totalSteps).fill(null);
              existing.stepCutoffs[i] = stepCutoffs?.[i] ?? null;
            }
          }
        }
        continue;
      }

      const merged: SequenceTrack = {
        ...tr,
        id: `${layer.seq.id}-${tr.id}-m${tracks.length}`,
        label: layer.isMain ? tr.label : `${tr.label} (${layer.seq.name})`,
        muted: false,
        steps,
        ...(stepTunes ? { stepTunes } : {}),
        ...(stepCutoffs ? { stepCutoffs } : {}),
        ...(stepChords ? { stepChords } : {}),
        ...(stepGates ? { stepGates } : {}),
      };
      if (tr.type === 'pad' && tr.padId) padTrackIdx.set(padKey, tracks.length);
      tracks.push(merged);
    }
  }

  const pianoRollNotes = mergePianoRollNotes(stack, totalSteps);
  // A sequence has one piano-roll instrument: the main sequence's when it has
  // notes, otherwise that of the first audible layer that does.
  const hasNotes = (l: ResolvedLayer) =>
    clampLayerVolume(l.volume) > 0 && (l.seq.pianoRollNotes?.length ?? 0) > 0;
  const instrument =
    (stack.find((l) => l.seq === main && hasNotes(l)) ?? stack.find(hasNotes))?.seq ?? main;

  return {
    id: options.id ?? `seq-merge-${Date.now()}`,
    name: options.name ?? `${main.name} (Merged)`,
    bpm: main.bpm,
    swing: main.swing,
    stepsCount: totalSteps,
    tracks,
    ...(pianoRollNotes.length > 0 ? { pianoRollNotes } : {}),
    ...(instrument.pianoRollTarget ? { pianoRollTarget: instrument.pianoRollTarget } : {}),
    ...(instrument.pianoRollPadId ? { pianoRollPadId: instrument.pianoRollPadId } : {}),
  };
}

export function getNextChordStepCursor(
  currentStep: number,
  advanceBy: 1 | 2 | 4,
  totalSteps = 16
): number {
  return (((currentStep + advanceBy) % totalSteps) + totalSteps) % totalSteps;
}

export function recordChordToSequence(
  seq: SequencePattern,
  stepIndex: number,
  chord: ChordStepEvent,
  velocity = 0.85
): SequencePattern {
  const safeStep = ((Math.floor(stepIndex) % seq.stepsCount) + seq.stepsCount) % seq.stepsCount;
  const safeVel = Math.max(0.35, Math.min(1, Number(velocity.toFixed(2))));
  const chordCopy: ChordStepEvent = {
    symbol: chord.symbol,
    notes: chord.notes.slice(),
    padIndex: chord.padIndex,
  };

  const existingIdx = seq.tracks.findIndex((t) => t.type === 'chordProg');
  if (existingIdx >= 0) {
    const nextTracks = seq.tracks.map((tr, idx) => {
      if (idx !== existingIdx) return tr;
      const steps = tr.steps.slice();
      const stepChords = (tr.stepChords ? tr.stepChords.slice() : Array<ChordStepEvent | null>(seq.stepsCount).fill(null));
      steps[safeStep] = safeVel;
      stepChords[safeStep] = chordCopy;
      return { ...tr, steps, stepChords };
    });
    return { ...seq, tracks: nextTracks };
  }

  const steps = Array<number>(seq.stepsCount).fill(0);
  const stepChords = Array<ChordStepEvent | null>(seq.stepsCount).fill(null);
  steps[safeStep] = safeVel;
  stepChords[safeStep] = chordCopy;

  const newTrack: SequenceTrack = {
    id: `chord-prog-${seq.id}`,
    label: 'Chord Prog',
    type: 'chordProg',
    color: 'violet',
    muted: false,
    steps,
    stepChords,
  };

  return {
    ...seq,
    tracks: [...seq.tracks, newTrack],
  };
}

export function toggleChordProgStep(
  track: SequenceTrack,
  stepIndex: number,
  fallbackChord: ChordStepEvent,
  velocity = 0.85
): SequenceTrack {
  const steps = track.steps.slice();
  const stepChords = track.stepChords
    ? track.stepChords.slice()
    : Array<ChordStepEvent | null>(steps.length).fill(null);
  const stepGates = track.stepGates ? track.stepGates.slice() : undefined;

  if (stepIndex >= 0 && stepIndex < steps.length) {
    if (steps[stepIndex] > 0) {
      steps[stepIndex] = 0;
      stepChords[stepIndex] = null;
      if (stepGates) stepGates[stepIndex] = null;
    } else {
      steps[stepIndex] = velocity;
      stepChords[stepIndex] = {
        symbol: fallbackChord.symbol,
        notes: fallbackChord.notes.slice(),
        padIndex: fallbackChord.padIndex,
      };
    }
  }
  return { ...track, steps, stepChords, ...(stepGates ? { stepGates } : {}) };
}

export function getChordGateSteps(track: SequenceTrack, startStep: number): number {
  const total = track.steps.length || 16;
  for (let offset = 1; offset < total; offset++) {
    const idx = (startStep + offset) % total;
    if (track.steps[idx] > 0) {
      return Math.max(1, offset);
    }
  }
  return Math.min(8, total);
}

function makePad(
  bank: PadBankId,
  index: number,
  name: string,
  shortLabel: string,
  recipeId: string,
  color: PadAccentColor,
  overrides: Partial<PadConfig> = {}
): PadConfig {
  const num = String(index + 1).padStart(2, '0');
  return {
    id: `${bank}${num}`,
    bank,
    index,
    name,
    shortLabel,
    recipeId,
    color,
    tune: 0,
    fineTune: 0,
    gain: 0.9,
    pan: 0,
    filterCutoff: 16000,
    filterQ: 1.0,
    startNorm: 0,
    endNorm: 1,
    attack: 0.002,
    decay: 1.4,
    reverse: false,
    triggerMode: 'oneshot',
    chokeGroup: 0,
    muted: false,
    solo: false,
    ...overrides,
  };
}

// Bass-note keynotes of sampleFactory's 'chordLoop' segments (Cmaj7, Dadd9, Bm7, Am7):
// 16 slices span 4 equal segments, so slice i plays segment floor(i / 4).
const CHORD_LOOP_SEGMENT_ROOTS = ['C4', 'D4', 'B3', 'A3'] as const;

export function createDefaultPadConfigs(): Record<PadBankId, PadConfig[]> {
  const bankA: PadConfig[] = [
    makePad('A', 0, '808 Sub Kick', 'KICK 808', 'kick808', 'rose', { gain: 1.0, chokeGroup: 2, rootNote: 'F#1' }),
    makePad('A', 1, 'MPC Punch Kick', 'KICK MPC', 'kickPunch', 'rose', { gain: 0.98 }),
    makePad('A', 2, 'Crisp Snare', 'SNARE', 'snareCrisp', 'amber', { gain: 0.95 }),
    makePad('A', 3, 'Vintage Clap', 'CLAP', 'clapVintage', 'amber', { gain: 0.9 }),
    makePad('A', 4, 'Closed Hi-Hat', 'CH HAT', 'hatClosed', 'sky', { gain: 0.78, chokeGroup: 1 }),
    makePad('A', 5, 'Open Hi-Hat', 'OP HAT', 'hatOpen', 'sky', { gain: 0.75, chokeGroup: 1 }),
    makePad('A', 6, 'Rimshot Click', 'RIM', 'rimshot', 'amber', { gain: 0.85 }),
    makePad('A', 7, '16th Shaker', 'SHAKER', 'shaker', 'sky', { gain: 0.68 }),
    makePad('A', 8, 'Low Analog Tom', 'LO TOM', 'tomLow', 'emerald', { gain: 0.88 }),
    makePad('A', 9, 'Mid Analog Tom', 'MID TOM', 'tomMid', 'emerald', { gain: 0.88 }),
    makePad('A', 10, '808 Cowbell', 'COWBELL', 'cowbell', 'emerald', { gain: 0.76 }),
    makePad('A', 11, 'Shimmer Crash', 'CRASH', 'crash', 'sky', { gain: 0.72 }),
    makePad('A', 12, 'Rhodes Maj9 Chop', 'CHOP 1', 'chopRhodes1', 'violet', { chokeGroup: 3, rootNote: 'C4' }),
    makePad('A', 13, 'Rhodes Min11 Chop', 'CHOP 2', 'chopRhodes2', 'violet', { chokeGroup: 3, rootNote: 'A3' }),
    makePad('A', 14, 'Soul Brass Stab', 'BRASS', 'chopBrass', 'violet', { chokeGroup: 3, rootNote: 'D4' }),
    makePad('A', 15, 'Sub Bass Drop', 'SUB 808', 'subDrop', 'rose', { chokeGroup: 2, rootNote: 'A1' }),
  ];

  const bankB: PadConfig[] = [
    makePad('B', 0, 'Dusty Vinyl Kick', 'DUST KCK', 'kickDusty', 'rose'),
    makePad('B', 1, 'Tape Boom Kick', 'TAPE KCK', 'kick808', 'rose', { tune: -2, filterCutoff: 4200, rootNote: 'F#1' }),
    makePad('B', 2, 'Brush Snare', 'BRUSH SN', 'snareBrush', 'amber'),
    makePad('B', 3, 'Lo-Fi Snap', 'SNAP', 'clapVintage', 'amber', { tune: 4, filterCutoff: 5800 }),
    makePad('B', 4, 'Pedal Hat', 'PEDAL HH', 'hatClosed', 'sky', { tune: -3, chokeGroup: 1 }),
    makePad('B', 5, 'Sizzle Ride', 'RIDE', 'hatOpen', 'sky', { tune: 2, chokeGroup: 1 }),
    makePad('B', 6, 'Woodblock', 'WOOD', 'woodblock', 'emerald'),
    makePad('B', 7, 'Vinyl Crackle', 'VINYL', 'vinylCrackle', 'sky', { gain: 0.55 }),
    makePad('B', 8, 'Lydian Bell C', 'BELL C', 'bellChop1', 'violet', { chokeGroup: 4, rootNote: 'C5' }),
    makePad('B', 9, 'Lydian Bell F#', 'BELL F#', 'bellChop2', 'violet', { chokeGroup: 4, rootNote: 'F#4' }),
    makePad('B', 10, 'Tape Pad Swell', 'PAD SWL', 'padChop1', 'violet', { chokeGroup: 4, rootNote: 'G3' }),
    makePad('B', 11, 'Warm Bass Pluck', 'BASS PLK', 'bassPluck', 'emerald', { chokeGroup: 2, rootNote: 'A2' }),
    makePad('B', 12, 'Vocal Formant Ah', 'VOX AH', 'voxChop1', 'violet', { chokeGroup: 3, rootNote: 'C4' }),
    makePad('B', 13, 'Vocal Formant Oh', 'VOX OH', 'voxChop2', 'violet', { chokeGroup: 3, rootNote: 'A3' }),
    makePad('B', 14, 'Chord Loop Bar', 'CHORD LP', 'chordLoop', 'violet', { chokeGroup: 3, rootNote: 'C4' }),
    makePad('B', 15, 'Breakbeat Loop', 'BREAK LP', 'breakLoop', 'amber', { chokeGroup: 4 }),
  ];

  const bankC: PadConfig[] = Array.from({ length: 16 }, (_, i) =>
    makePad('C', i, `Slice Slot ${i + 1}`, `SLICE ${String(i + 1).padStart(2, '0')}`, 'chordLoop', 'violet', {
      startNorm: Number((i / 16).toFixed(4)),
      endNorm: Number(((i + 1) / 16).toFixed(4)),
      chokeGroup: 3,
      rootNote: CHORD_LOOP_SEGMENT_ROOTS[Math.floor(i / 4)],
    })
  );

  const bankD: PadConfig[] = Array.from({ length: 16 }, (_, i) =>
    makePad('D', i, `User Sample ${i + 1}`, `USER ${String(i + 1).padStart(2, '0')}`, 'empty', 'emerald', {
      gain: 0.9,
    })
  );

  return { A: bankA, B: bankB, C: bankC, D: bankD };
}

export const DEMO_SEQUENCES: SequencePattern[] = [
  {
    id: 'seq-boombap',
    name: 'Boom Bap 92',
    bpm: 92,
    swing: 58,
    stepsCount: 16,
    tracks: [
      { id: 't1', label: 'A01 808 Kick', type: 'pad', padId: 'A01', color: 'rose', muted: false,
        steps: [1, 0, 0, 0, 0, 0, 0, 0.82, 0, 0, 0.95, 0, 0, 0, 0.72, 0] },
      { id: 't2', label: 'A03 Crisp Snare', type: 'pad', padId: 'A03', color: 'amber', muted: false,
        steps: [0, 0, 0, 0, 0.95, 0, 0, 0, 0, 0, 0, 0, 0.92, 0, 0, 0.45] },
      { id: 't3', label: 'A05 Closed Hat', type: 'pad', padId: 'A05', color: 'sky', muted: false,
        steps: [0.8, 0.45, 0.75, 0.4, 0.85, 0.45, 0.75, 0.5, 0.82, 0.42, 0.78, 0.45, 0.85, 0.4, 0.72, 0.55] },
      { id: 't4', label: 'A06 Open Hat', type: 'pad', padId: 'A06', color: 'sky', muted: false,
        steps: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.78, 0] },
      { id: 't5', label: 'A13 Rhodes Chop', type: 'pad', padId: 'A13', color: 'violet', muted: false,
        steps: [0.85, 0, 0, 0, 0, 0, 0.72, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
      { id: 't6', label: 'A14 Min11 Chop', type: 'pad', padId: 'A14', color: 'violet', muted: false,
        steps: [0, 0, 0, 0, 0, 0, 0, 0, 0.82, 0, 0, 0.68, 0, 0, 0, 0] },
      { id: 't7', label: 'Synth Chord', type: 'synth', synthNote: 'Cmaj9', synthNotes: ['C3', 'E3', 'G3', 'B3', 'D4'], color: 'emerald', muted: false,
        steps: [0.7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.65, 0, 0, 0, 0, 0] },
    ],
  },
  {
    id: 'seq-neosoul',
    name: 'Neo-Soul Keys 86',
    bpm: 86,
    swing: 63,
    stepsCount: 16,
    tracks: [
      { id: 't1', label: 'B01 Dusty Kick', type: 'pad', padId: 'B01', color: 'rose', muted: false,
        steps: [0.95, 0, 0, 0.65, 0, 0, 0, 0, 0, 0.88, 0, 0, 0, 0, 0.7, 0] },
      { id: 't2', label: 'B03 Brush Snare', type: 'pad', padId: 'B03', color: 'amber', muted: false,
        steps: [0, 0, 0, 0, 0.88, 0, 0, 0.35, 0, 0, 0, 0, 0.9, 0, 0, 0] },
      { id: 't3', label: 'A08 Shaker', type: 'pad', padId: 'A08', color: 'sky', muted: false,
        steps: [0.6, 0.3, 0.65, 0.35, 0.7, 0.3, 0.65, 0.4, 0.6, 0.32, 0.68, 0.35, 0.72, 0.3, 0.6, 0.42] },
      { id: 't4', label: 'A07 Rimshot', type: 'pad', padId: 'A07', color: 'amber', muted: false,
        steps: [0, 0, 0, 0, 0, 0, 0.7, 0, 0, 0, 0, 0.65, 0, 0, 0, 0.5] },
      { id: 't5', label: 'B12 Bass Pluck', type: 'pad', padId: 'B12', color: 'emerald', muted: false,
        steps: [0.88, 0, 0, 0.72, 0, 0, 0, 0, 0, 0.84, 0, 0, 0.76, 0, 0, 0] },
      { id: 't6', label: 'Synth Lydian', type: 'synth', synthNote: 'Cmaj7#11', synthNotes: ['C3', 'G3', 'B3', 'E4', 'F#4'], color: 'violet', muted: false,
        steps: [0.74, 0, 0, 0, 0, 0, 0.62, 0, 0, 0, 0, 0, 0, 0, 0.68, 0] },
    ],
  },
  {
    id: 'seq-trap',
    name: 'Trap 808 140',
    bpm: 140,
    swing: 50,
    stepsCount: 16,
    tracks: [
      { id: 't1', label: 'A01 808 Kick', type: 'pad', padId: 'A01', color: 'rose', muted: false,
        steps: [1, 0, 0, 0, 0, 0, 0.9, 0, 0, 0, 0.95, 0, 0, 0, 0, 0] },
      { id: 't2', label: 'A04 Vintage Clap', type: 'pad', padId: 'A04', color: 'amber', muted: false,
        steps: [0, 0, 0, 0, 0, 0, 0, 0, 0.96, 0, 0, 0, 0, 0, 0, 0] },
      { id: 't3', label: 'A05 Closed Hat', type: 'pad', padId: 'A05', color: 'sky', muted: false,
        steps: [0.85, 0.6, 0.8, 0.6, 0.85, 0.7, 0.9, 0.75, 0.85, 0.6, 0.8, 0.55, 0.9, 0.8, 0.92, 0.85] },
      { id: 't4', label: 'A16 Sub Drop', type: 'pad', padId: 'A16', color: 'rose', muted: false,
        steps: [0.95, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.85, 0, 0, 0, 0, 0] },
      { id: 't5', label: 'A15 Brass Stab', type: 'pad', padId: 'A15', color: 'violet', muted: false,
        steps: [0.82, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.76, 0, 0] },
      { id: 't6', label: 'Synth Pluck', type: 'synth', synthNote: 'Em9', synthNotes: ['E3', 'G3', 'B3', 'D4', 'F#4'], color: 'emerald', muted: false,
        steps: [0, 0, 0.7, 0, 0, 0, 0.72, 0, 0, 0, 0, 0.75, 0, 0, 0.7, 0] },
    ],
  },
  {
    id: 'seq-house',
    name: 'Lydian House 122',
    bpm: 122,
    swing: 54,
    stepsCount: 16,
    tracks: [
      { id: 't1', label: 'A02 Punch Kick', type: 'pad', padId: 'A02', color: 'rose', muted: false,
        steps: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] },
      { id: 't2', label: 'A04 Vintage Clap', type: 'pad', padId: 'A04', color: 'amber', muted: false,
        steps: [0, 0, 0, 0, 0.92, 0, 0, 0, 0, 0, 0, 0, 0.92, 0, 0, 0] },
      { id: 't3', label: 'A06 Open Hat', type: 'pad', padId: 'A06', color: 'sky', muted: false,
        steps: [0, 0, 0.8, 0, 0, 0, 0.8, 0, 0, 0, 0.8, 0, 0, 0, 0.82, 0] },
      { id: 't4', label: 'A08 Shaker', type: 'pad', padId: 'A08', color: 'sky', muted: false,
        steps: [0.4, 0.55, 0.45, 0.65, 0.4, 0.55, 0.45, 0.65, 0.4, 0.55, 0.45, 0.65, 0.4, 0.55, 0.45, 0.68] },
      { id: 't5', label: 'B09 Bell C', type: 'pad', padId: 'B09', color: 'violet', muted: false,
        steps: [0.75, 0, 0, 0.68, 0, 0, 0.72, 0, 0, 0, 0.68, 0, 0, 0, 0, 0] },
      { id: 't6', label: 'Synth Chord', type: 'synth', synthNote: 'D/C', synthNotes: ['C3', 'F#3', 'A3', 'D4', 'E4'], color: 'emerald', muted: false,
        steps: [0, 0, 0, 0.78, 0, 0, 0.72, 0, 0, 0, 0, 0.76, 0, 0, 0.7, 0] },
    ],
  },
];
