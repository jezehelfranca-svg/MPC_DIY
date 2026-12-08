// CONTRACT STUB — implemented by the lead. Heavy DSP runs in a Web Worker (falls back to main thread).
import type { AudioSample, FadeCurve, SliceMarker, StretchRequest, ThresholdParams } from './types';

export type DspOp =
  | { type: 'normalize' }
  | { type: 'reverse' }
  | { type: 'fade'; direction: 'in' | 'out'; curve: FadeCurve }
  | { type: 'crop' }
  | { type: 'stretch'; request: StretchRequest };

/** Runs a destructive DSP op on the trim region and resolves with a NEW sample (same id). */
export async function runDsp(sample: AudioSample, op: DspOp): Promise<AudioSample> {
  throw new Error('not implemented');
}

/** Threshold (onset) chop over the trim region. Always returns >= 1 slice. */
export async function detectThresholdSlices(sample: AudioSample, params: ThresholdParams): Promise<SliceMarker[]> {
  throw new Error('not implemented');
}

/** Stretch ratio a request resolves to for a region of `regionFrames` frames (output length = ratio * input). */
export function resolveStretchRatio(req: StretchRequest, regionFrames: number, sampleRate: number): number {
  throw new Error('not implemented');
}
