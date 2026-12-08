import { makeId } from './markers';
import { MAX_PROGRAM_PADS, type AudioSample, type DrumProgram, type SliceMarker } from './types';

/** One PadAssignment per slice, padIndex 0,1,2... (16 per bank), capped at MAX_PROGRAM_PADS. Defaults attack 2 ms, release 3 ms. */
export function slicesToDrumProgram(
  sample: AudioSample,
  slices: SliceMarker[],
  opts: { name?: string; attackMs?: number; releaseMs?: number; id?: string } = {}
): DrumProgram {
  const attackMs = Math.max(0, Math.min(500, opts.attackMs ?? 2));
  const releaseMs = Math.max(0, Math.min(2000, opts.releaseMs ?? 3));
  const ordered = [...slices].sort((a, b) => a.startFrame - b.startFrame).slice(0, MAX_PROGRAM_PADS);
  return {
    id: opts.id ?? makeId('prog'),
    name: opts.name?.trim() || `${sample.name} Chops`,
    pads: ordered.map((s, i) => ({
      padIndex: i,
      sampleId: sample.id,
      startFrame: Math.max(0, Math.min(sample.totalFrames - 1, s.startFrame)),
      endFrame: Math.max(1, Math.min(sample.totalFrames, s.endFrame)),
      attackMs,
      releaseMs,
    })),
  };
}

/** Bank letter + pad id for a program pad index starting at a bank ('A'..'D'). Null when past bank D. */
export function programPadId(startBank: 'A' | 'B' | 'C' | 'D', padIndex: number): string | null {
  const banks = ['A', 'B', 'C', 'D'] as const;
  const b = banks.indexOf(startBank) + Math.floor(padIndex / 16);
  if (b >= banks.length) return null;
  return `${banks[b]}${String((padIndex % 16) + 1).padStart(2, '0')}`;
}
