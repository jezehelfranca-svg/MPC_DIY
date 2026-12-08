/** DSP dispatcher shared by the Web Worker and the main-thread fallback. Pure. */
import { cropToTrim, fadeRegion, normalizeRegion, replaceRegion, reverseRegion } from './regionDsp';
import { chopThreshold } from './threshold';
import { timeStretchChannels } from './timeStretch';
import type { AudioSample, FadeCurve, SliceMarker, StretchRequest, ThresholdParams } from './types';

export type DspOp =
  | { type: 'normalize' }
  | { type: 'reverse' }
  | { type: 'fade'; direction: 'in' | 'out'; curve: FadeCurve }
  | { type: 'crop' }
  | { type: 'stretch'; request: StretchRequest };

export function resolveStretchRatio(req: StretchRequest, regionFrames: number, sampleRate: number): number {
  let ratio = 1;
  if (req.mode === 'bpm') {
    if (req.originalBpm > 0 && req.newBpm > 0) ratio = req.originalBpm / req.newBpm;
  } else if (req.mode === 'beats') {
    if (req.beats > 0 && req.projectBpm > 0 && regionFrames > 0) {
      const targetFrames = (req.beats * 60 * sampleRate) / req.projectBpm;
      ratio = targetFrames / regionFrames;
    }
  } else if (req.ratio > 0) {
    ratio = req.ratio;
  }
  return Number.isFinite(ratio) ? ratio : 1;
}

export function applyDspOp(sample: AudioSample, op: DspOp): AudioSample {
  switch (op.type) {
    case 'normalize':
      return normalizeRegion(sample);
    case 'reverse':
      return reverseRegion(sample);
    case 'fade':
      return fadeRegion(sample, op.direction, op.curve);
    case 'crop':
      return cropToTrim(sample);
    case 'stretch': {
      const { trimStartFrame: a, trimEndFrame: b } = sample;
      const ratio = resolveStretchRatio(op.request, b - a, sample.sampleRate);
      const region = sample.channels.map((c) => c.subarray(a, b));
      return replaceRegion(sample, timeStretchChannels(region, sample.sampleRate, ratio));
    }
  }
}

export function thresholdSlices(sample: AudioSample, params: ThresholdParams): SliceMarker[] {
  return chopThreshold(sample, params);
}
