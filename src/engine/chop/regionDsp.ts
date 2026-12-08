// All functions are pure: they return a NEW AudioSample with new channel arrays and never mutate the input.
import type { AudioSample, FadeCurve } from './types';

function copyChannels(sample: AudioSample): Float32Array[] {
  return sample.channels.map((c) => new Float32Array(c));
}

/** Deep copy (new id, name + " Copy" unless a name is given). */
export function cloneSample(sample: AudioSample, newId: string, name?: string): AudioSample {
  return { ...sample, id: newId, name: name ?? `${sample.name} Copy`, channels: copyChannels(sample) };
}

/** Peak absolute amplitude across all channels inside the trim region. */
export function regionPeak(sample: AudioSample): number {
  let peak = 0;
  for (const ch of sample.channels) {
    for (let i = sample.trimStartFrame; i < sample.trimEndFrame; i++) {
      const a = Math.abs(ch[i]);
      if (a > peak) peak = a;
    }
  }
  return peak;
}

/** Peak normalize [trimStart, trimEnd) to 0 dBFS. Silent region -> unchanged copy. */
export function normalizeRegion(sample: AudioSample): AudioSample {
  const out = { ...sample, channels: copyChannels(sample) };
  const peak = regionPeak(sample);
  if (!(peak > 0)) return out;
  const g = 1 / peak;
  for (const ch of out.channels) {
    for (let i = sample.trimStartFrame; i < sample.trimEndFrame; i++) ch[i] *= g;
  }
  return out;
}

/** Reverse every channel inside [trimStart, trimEnd). */
export function reverseRegion(sample: AudioSample): AudioSample {
  const out = { ...sample, channels: copyChannels(sample) };
  for (const ch of out.channels) {
    let a = sample.trimStartFrame;
    let b = sample.trimEndFrame - 1;
    while (a < b) {
      const t = ch[a];
      ch[a] = ch[b];
      ch[b] = t;
      a++;
      b--;
    }
  }
  return out;
}

/** Fade in or out across [trimStart, trimEnd). linear w=t / 1-t, exponential w=t^k / (1-t)^k (k default 2). */
export function fadeRegion(sample: AudioSample, direction: 'in' | 'out', curve: FadeCurve, k: number = 2): AudioSample {
  const out = { ...sample, channels: copyChannels(sample) };
  const s = sample.trimStartFrame;
  const L = sample.trimEndFrame - s;
  for (let n = 0; n < L; n++) {
    const t = L > 1 ? n / (L - 1) : 0;
    const base = direction === 'in' ? t : 1 - t;
    const w = curve === 'exponential' ? Math.pow(base, k) : base;
    for (const ch of out.channels) ch[s + n] *= w;
  }
  return out;
}

/** Keep only [trimStart, trimEnd) ; trimStart becomes 0, trimEnd = new totalFrames. */
export function cropToTrim(sample: AudioSample): AudioSample {
  const L = sample.trimEndFrame - sample.trimStartFrame;
  return {
    ...sample,
    channels: sample.channels.map((c) => c.slice(sample.trimStartFrame, sample.trimEndFrame)),
    totalFrames: L,
    trimStartFrame: 0,
    trimEndFrame: L,
  };
}

/** Replace [trimStart, trimEnd) with `region` (per channel), keeping audio around it; trimEnd moves to trimStart + region length. */
export function replaceRegion(sample: AudioSample, region: Float32Array[]): AudioSample {
  const s = sample.trimStartFrame;
  const e = sample.trimEndFrame;
  const regionLen = region.length > 0 ? region[0].length : 0;
  const total = sample.totalFrames - (e - s) + regionLen;
  const channels = sample.channels.map((ch, c) => {
    const r = region[c] ?? region[0] ?? new Float32Array(0);
    const out = new Float32Array(total);
    out.set(ch.subarray(0, s), 0);
    out.set(r.subarray(0, regionLen), s);
    out.set(ch.subarray(e, sample.totalFrames), s + regionLen);
    return out;
  });
  return { ...sample, channels, totalFrames: total, trimStartFrame: s, trimEndFrame: s + regionLen };
}
