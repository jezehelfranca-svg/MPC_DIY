/**
 * Bridges a Chop Studio DrumProgram onto the app's pad banks and sequencer.
 * Slices stay non-destructive: every pad shares the sample buffer and plays
 * [startFrame, endFrame) through startNorm/endNorm, with attack/release envelopes.
 */
import type { PadBankId, PadConfig, SequencePattern, SequenceTrack } from '../sequencerLogic';
import type { ArrangeSlot } from './arrangement';
import { programPadId } from './drumProgram';
import { normalizeMarkers } from './markers';
import { cropToTrim } from './regionDsp';
import type { AudioSample, DrumProgram, SliceMarker } from './types';

const PALETTE: PadConfig['color'][] = ['rose', 'amber', 'sky', 'emerald', 'violet'];

export interface ProgramPadPatch {
  padId: string;
  bank: PadBankId;
  patch: Partial<PadConfig>;
}

/**
 * Crops a sample to its trim region and shifts the slice markers to match.
 * Untrimmed samples are returned unchanged (same references).
 */
export function cropSampleToTrimWithSlices(
  sample: AudioSample,
  slices: SliceMarker[]
): { sample: AudioSample; slices: SliceMarker[] } {
  if (sample.trimStartFrame === 0 && sample.trimEndFrame === sample.totalFrames) return { sample, slices };
  const cropped = cropToTrim(sample);
  const shift = sample.trimStartFrame;
  const shifted = slices.map((s) => ({ ...s, startFrame: s.startFrame - shift, endFrame: s.endFrame - shift }));
  return { sample: cropped, slices: normalizeMarkers(shifted, 0, cropped.totalFrames) };
}

/** Pad patches for each program pad (pads past bank D are dropped). */
export function programToPadPatches(
  sample: AudioSample,
  program: DrumProgram,
  startBank: PadBankId,
  opts?: { chokeGroup?: number }
): ProgramPadPatch[] {
  const rawChoke = opts?.chokeGroup ?? 3;
  const chokeGroup = Number.isFinite(rawChoke) ? Math.max(0, Math.min(4, Math.round(rawChoke))) : 3;
  const total = Math.max(1, sample.totalFrames);
  const out: ProgramPadPatch[] = [];
  for (const pa of program.pads) {
    const padId = programPadId(startBank, pa.padIndex);
    if (!padId) break;
    const durSec = (pa.endFrame - pa.startFrame) / sample.sampleRate;
    const n = pa.padIndex + 1;
    out.push({
      padId,
      bank: padId[0] as PadBankId,
      patch: {
        name: `${program.name} ${n}`,
        shortLabel: `CHP ${String(n).padStart(2, '0')}`,
        recipeId: 'custom',
        hasCustomSample: true,
        sourcePadId: undefined,
        chopSampleId: sample.id,
        startNorm: pa.startFrame / total,
        endNorm: pa.endFrame / total,
        attack: Math.max(0.001, pa.attackMs / 1000),
        release: pa.releaseMs / 1000,
        decay: Math.max(2.5, durSec + 0.1), // no auto-decay: play the whole slice
        reverse: false,
        tune: 0,
        fineTune: 0,
        triggerMode: 'oneshot',
        chokeGroup,
        muted: false,
        color: PALETTE[pa.padIndex % PALETTE.length],
      },
    });
  }
  return out;
}

/** Empty pad tracks for the program's pads that the sequence doesn't have yet. */
export function addProgramTracks(seq: SequencePattern, padIds: string[], programName: string): SequencePattern {
  const have = new Set(seq.tracks.filter((t) => t.type === 'pad').map((t) => t.padId));
  const added: SequenceTrack[] = padIds
    .filter((id) => !have.has(id))
    .map((padId, i) => ({
      id: `chop-${padId}-${Date.now().toString(36)}-${i}`,
      label: `${programName} ${padId}`,
      type: 'pad',
      padId,
      color: PALETTE[i % PALETTE.length],
      steps: Array<number>(seq.stepsCount).fill(0),
      muted: false,
    }));
  return { ...seq, tracks: [...seq.tracks, ...added] };
}

/** A new sequence that plays the arrangement: slot k on step k*stepsPerSlot (max 4 bars). */
export function arrangementToSequence(
  slots: ArrangeSlot[],
  stepsPerSlot: 1 | 2 | 4,
  padIds: (string | null)[],
  opts: { id: string; name: string; bpm: number; swing: number }
): SequencePattern {
  const needed = slots.length * stepsPerSlot;
  const stepsCount = needed <= 16 ? 16 : needed <= 32 ? 32 : 64;
  const tracks = new Map<string, SequenceTrack>();
  slots.forEach((slot, k) => {
    const step = k * stepsPerSlot;
    if (slot.sliceIndex === null || step >= stepsCount) return;
    const padId = padIds[slot.sliceIndex];
    if (!padId) return;
    let tr = tracks.get(padId);
    if (!tr) {
      tr = {
        id: `arr-${padId}-${opts.id}`,
        label: `Chop ${slot.sliceIndex + 1}`,
        type: 'pad',
        padId,
        color: PALETTE[slot.sliceIndex % PALETTE.length],
        steps: Array<number>(stepsCount).fill(0),
        muted: false,
      };
      tracks.set(padId, tr);
    }
    tr.steps[step] = step % 4 === 0 ? 0.94 : 0.84;
  });
  const ordered = Array.from(tracks.values()).sort((a, b) => (a.padId! < b.padId! ? -1 : 1));
  return { id: opts.id, name: opts.name, bpm: opts.bpm, swing: opts.swing, stepsCount, tracks: ordered };
}

/** Sequencer steps one sequence can hold (4 bars). */
export const MAX_SEQUENCE_STEPS = 64;

/**
 * Splits an arrangement into as many sequences as needed (each at most 4 bars),
 * so long arrangements (e.g. 64 slots x 4 steps) keep every hit.
 */
export function arrangementToSequences(
  slots: ArrangeSlot[],
  stepsPerSlot: 1 | 2 | 4,
  padIds: (string | null)[],
  opts: { id: string; name: string; bpm: number; swing: number }
): SequencePattern[] {
  const perSeq = Math.max(1, Math.floor(MAX_SEQUENCE_STEPS / stepsPerSlot));
  const parts = Math.max(1, Math.ceil(slots.length / perSeq));
  return Array.from({ length: parts }, (_, i) =>
    arrangementToSequence(slots.slice(i * perSeq, (i + 1) * perSeq), stepsPerSlot, padIds, {
      ...opts,
      id: parts > 1 ? `${opts.id}-${i + 1}` : opts.id,
      name: parts > 1 ? `${opts.name} ${i + 1}/${parts}` : opts.name,
    })
  );
}

/** Lowest-risk start bank that still fits `sliceCount` pads (C for up to 32, then B, then A). */
export function bankForSliceCount(sliceCount: number, preferred: PadBankId = 'C'): PadBankId {
  const order: PadBankId[] = ['A', 'B', 'C', 'D'];
  const room = (b: PadBankId) => (4 - order.indexOf(b)) * 16;
  if (room(preferred) >= sliceCount) return preferred;
  return [...order].reverse().find((b) => room(b) >= sliceCount) ?? 'A';
}

/**
 * Slices clipped to one arrangement slot, so sequencer playback of the pads matches the
 * arrangement preview / WAV export (each chop stops at the end of its slot).
 */
export function clipSlicesToSlot<T extends { startFrame: number; endFrame: number }>(
  slices: T[],
  stepsPerSlot: 1 | 2 | 4,
  bpm: number,
  sampleRate: number
): T[] {
  const slotFrames = Math.max(1, Math.round((60 / Math.max(30, Math.min(300, bpm)) / 4) * stepsPerSlot * sampleRate));
  return slices.map((s) => ({ ...s, endFrame: Math.min(s.endFrame, s.startFrame + slotFrames) }));
}
