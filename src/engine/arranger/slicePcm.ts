/**
 * Reads an `AudioSlice` as mono PCM from the audio engine. Kept apart from
 * ./transcribe so that module stays importable without the engine.
 */
import { mpcAudio } from '../audioEngine';
import type { AudioSlice } from './source';

export function readSlicePcm(slice: AudioSlice): { samples: Float32Array; sampleRate: number } | { error: string } {
  let sampleRate: number;
  let channels: Float32Array[];
  if (slice.from.kind === 'pad') {
    const buffer = mpcAudio.getPadBuffer(slice.from.padId);
    if (!buffer) return { error: 'That pad has no sample loaded' };
    sampleRate = buffer.sampleRate;
    channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  } else {
    const pcm = mpcAudio.getTimelineAudioPcm(slice.from.audioAssetId);
    if (!pcm || pcm.channels.length === 0) return { error: 'Audio is still loading — try again in a moment.' };
    ({ sampleRate, channels } = pcm);
  }

  const total = channels[0]?.length ?? 0;
  // Pads play only between their trim points; slice seconds count from the trim start.
  const regionStart = slice.from.kind === 'pad' ? Math.floor(total * slice.from.startNorm) : 0;
  const length = slice.from.kind === 'pad' ? Math.ceil(total * slice.from.endNorm) : total;
  const start = Math.min(length, Math.max(regionStart, regionStart + Math.round(slice.sourceStartSec * sampleRate)));
  const end = Math.min(length, Math.max(start, regionStart + Math.round(slice.sourceEndSec * sampleRate)));
  const samples = new Float32Array(end - start); // a copy: never a view into the engine's buffer
  for (const channel of channels) {
    for (let i = start; i < end; i++) samples[i - start] += channel[i] / channels.length;
  }
  return { samples, sampleRate };
}
