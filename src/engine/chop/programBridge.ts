/**
 * Bridges a Chop Studio DrumProgram onto the app's pad banks and sequencer.
 * Slices stay non-destructive: every pad shares the sample buffer and plays
 * [startFrame, endFrame) through startNorm/endNorm, with attack/release envelopes.
 */
import type { PadBankId, PadConfig, SequencePattern, SequenceTrack } from '../sequencerLogic';
import type { ArrangeSlot } from './arrangement';
import { programPadId } from './drumProgram';
import type { AudioSample, DrumProgram } from './types';

const PALETTE: PadConfig['color'][] = ['rose', 'amber', 'sky', 'emerald', 'violet'];

export interface ProgramPadPatch {
  padId: string;
  bank: PadBankId;
  patch: Partial<PadConfig>;
}

/** Pad patches for each program pad (pads past bank D are dropped). */
export function programToPadPatches(sample: AudioSample, program: DrumProgram, startBank: PadBankId): ProgramPadPatch[] {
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
        chokeGroup: 3,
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
