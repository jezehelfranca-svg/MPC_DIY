/**
 * Chop Studio shared data model (MPC-style sample chopping engine).
 *
 * Everything here is plain data on Float32Array channels so it can run in
 * node tests and inside a Web Worker. No Web Audio types in this folder.
 */

export interface AudioSample {
  id: string;
  name: string;
  sampleRate: number;
  /** One Float32Array per channel (1 = mono, 2 = stereo). All the same length. */
  channels: Float32Array[];
  totalFrames: number;
  /** Inclusive start of the active region. Invariant: 0 <= trimStartFrame < trimEndFrame <= totalFrames */
  trimStartFrame: number;
  /** Exclusive end of the active region. */
  trimEndFrame: number;
}

export interface SliceMarker {
  id: string;
  /** Inclusive, within [trimStartFrame, trimEndFrame]. */
  startFrame: number;
  /** Exclusive. Slices are sorted, contiguous or gapped, never overlapping. */
  endFrame: number;
}

export interface PadAssignment {
  /** Zero-based pad slot across banks: 0..15 = bank 1, 16..31 = bank 2, ... */
  padIndex: number;
  sampleId: string;
  startFrame: number;
  endFrame: number;
  attackMs: number;
  releaseMs: number;
}

export interface DrumProgram {
  id: string;
  name: string;
  pads: PadAssignment[];
}

export type FadeCurve = 'linear' | 'exponential';

export type ChopMode = 'manual' | 'threshold' | 'regions' | 'bpm';

export interface ThresholdParams {
  /** 0..1 sensitivity of the onset detector (higher = more slices). */
  threshold: number;
  /** Minimum distance between markers, in ms. */
  minTimeMs: number;
}

export interface BpmGridParams {
  bars: number;
  beatsPerBar: number;
  /** 4 | 8 | 16 | 32 : quarter, eighth, sixteenth, thirty-second notes. */
  timeDivision: 4 | 8 | 16 | 32;
}

export type StretchRequest =
  | { mode: 'bpm'; originalBpm: number; newBpm: number }
  | { mode: 'beats'; beats: number; projectBpm: number }
  | { mode: 'ratio'; ratio: number };

/** Max slices the program converter will map (4 banks x 16 pads). */
export const MAX_PROGRAM_PADS = 64;
/** Max slices any slicer produces. */
export const MAX_SLICES = 64;
