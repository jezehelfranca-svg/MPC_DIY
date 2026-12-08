// CONTRACT STUB — implemented by the lead.
import type { AudioSample, DrumProgram, SliceMarker } from './types';

/** One PadAssignment per slice, padIndex 0,1,2... (16 per bank), capped at MAX_PROGRAM_PADS. Defaults attack 2 ms, release 3 ms. */
export function slicesToDrumProgram(
  sample: AudioSample,
  slices: SliceMarker[],
  opts?: { name?: string; attackMs?: number; releaseMs?: number; id?: string }
): DrumProgram {
  throw new Error('not implemented');
}
