// CONTRACT STUB — implemented by the engine task. Keep these exact signatures.
// All functions are pure: they return a NEW AudioSample with new channel arrays and never mutate the input.
import type { AudioSample, FadeCurve } from './types';

/** Deep copy (new id, name + " Copy" unless a name is given). */
export function cloneSample(sample: AudioSample, newId: string, name?: string): AudioSample {
  throw new Error('not implemented');
}

/** Peak normalize [trimStart, trimEnd) to 0 dBFS. Silent region -> unchanged copy. */
export function normalizeRegion(sample: AudioSample): AudioSample {
  throw new Error('not implemented');
}

/** Reverse every channel inside [trimStart, trimEnd). */
export function reverseRegion(sample: AudioSample): AudioSample {
  throw new Error('not implemented');
}

/** Fade in or out across [trimStart, trimEnd). linear w=t / 1-t, exponential w=t^k / (1-t)^k (k default 2). */
export function fadeRegion(sample: AudioSample, direction: 'in' | 'out', curve: FadeCurve, k?: number): AudioSample {
  throw new Error('not implemented');
}

/** Keep only [trimStart, trimEnd) ; trimStart becomes 0, trimEnd = new totalFrames. */
export function cropToTrim(sample: AudioSample): AudioSample {
  throw new Error('not implemented');
}

/** Replace [trimStart, trimEnd) with `region` (per channel), keeping audio around it; trimEnd moves to trimStart + region length. */
export function replaceRegion(sample: AudioSample, region: Float32Array[]): AudioSample {
  throw new Error('not implemented');
}

/** Peak absolute amplitude across all channels inside the trim region. */
export function regionPeak(sample: AudioSample): number {
  throw new Error('not implemented');
}
