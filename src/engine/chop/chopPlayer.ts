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

export interface ArrangementPlayback {
  stop(): void;
}

/**
 * Plays an arrangement: slot k starts at k * stepsPerSlot sixteenth notes at `bpm`,
 * each plays its slice (rests are silent), cut at the slot length. onStep(k) fires
 * when slot k starts (-1 when finished). Loops when opts.loop.
 */
export function playArrangement(
  sample: AudioSample,
  slices: import('./types').SliceMarker[],
  slots: import('./arrangement').ArrangeSlot[],
  stepsPerSlot: 1 | 2 | 4,
  bpm: number,
  opts?: { loop?: boolean; onStep?: (slotIndex: number) => void }
): ArrangementPlayback | null {
  throw new Error('not implemented');
}

/** Offline render of an arrangement to a stereo 16-bit WAV blob + suggested filename. */
export async function renderArrangementWav(
  sample: AudioSample,
  slices: import('./types').SliceMarker[],
  slots: import('./arrangement').ArrangeSlot[],
  stepsPerSlot: 1 | 2 | 4,
  bpm: number
): Promise<{ blob: Blob; filename: string }> {
  throw new Error('not implemented');
}
