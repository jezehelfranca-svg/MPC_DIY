// CONTRACT STUB — implemented by the lead. Plays AudioSample regions on the app's AudioContext.
import type { AudioSample } from './types';

export interface RegionPlayback {
  stop(): void;
  /** Current playhead as a frame index in the sample (updates while playing). */
  getPlayheadFrame(): number;
  isPlaying(): boolean;
}

/** Decode any browser-supported audio file (wav, mp3, ogg, flac, m4a...) into an AudioSample. */
export async function decodeFileToSample(file: File): Promise<AudioSample> {
  throw new Error('not implemented');
}

/** Play [startFrame, endFrame) once (or looped). Stops any other chop playback. Returns null if audio is unavailable. */
export function playSampleRegion(
  sample: AudioSample,
  startFrame: number,
  endFrame: number,
  opts?: { loop?: boolean; onEnded?: () => void; gain?: number }
): RegionPlayback | null {
  throw new Error('not implemented');
}

export function stopChopPlayback(): void {
  throw new Error('not implemented');
}

/** Compute min/max peaks for drawing frames [fromFrame, toFrame) into `buckets` columns. */
export function computePeaks(sample: AudioSample, fromFrame: number, toFrame: number, buckets: number): { min: Float32Array; max: Float32Array } {
  throw new Error('not implemented');
}
