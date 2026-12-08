/**
 * Threshold (transient / onset) chop.
 *
 * 1. Short-window RMS envelope over the trim region (hop ~2.9 ms, window ~5.8 ms).
 * 2. Onset strength = how much the log envelope rises above its recent minimum,
 *    weighted by loudness (sqrt of level), normalised 0..1.
 * 3. A marker is placed where the strength crosses the level set by `threshold`
 *    (higher threshold = more sensitive = more slices), the detector re-arms only
 *    after the strength falls back under half the level, and two markers are never
 *    closer than minTimeMs.
 * 4. Each onset is refined to the first sample of the attack (minus ~0.5 ms pre-roll)
 *    so the transient isn't clipped. No onsets -> one full-region slice.
 */
import { slicesFromBoundaries } from './markers';
import type { AudioSample, SliceMarker, ThresholdParams } from './types';

export function detectOnsetFrames(sample: AudioSample, params: ThresholdParams): number[] {
  const { trimStartFrame: start, trimEndFrame: end, sampleRate, channels } = sample;
  const len = end - start;
  if (len <= 0 || channels.length === 0) return [];
  const hop = Math.max(16, Math.round(sampleRate * 0.0029));
  const winLen = hop * 2;
  const nHops = Math.max(1, Math.floor(len / hop));

  const env = new Float32Array(nHops);
  for (let h = 0; h < nHops; h++) {
    const a = start + h * hop;
    const b = Math.min(end, a + winLen);
    let acc = 0;
    for (const c of channels) for (let i = a; i < b; i++) acc += c[i] * c[i];
    env[h] = Math.sqrt(acc / Math.max(1, (b - a) * channels.length));
  }
  // log compression relative to the region peak
  let peak = 0;
  for (let h = 0; h < nHops; h++) peak = Math.max(peak, env[h]);
  if (peak <= 1e-6) return [];
  const logEnv = new Float32Array(nHops);
  for (let h = 0; h < nHops; h++) {
    const db = 20 * Math.log10(Math.max(env[h] / peak, 1e-4)); // -80..0
    logEnv[h] = (db + 80) / 80; // 0..1
  }

  // Onset strength: rise over the minimum of the previous ~23 ms, gated by loudness.
  const look = Math.max(2, Math.round(0.023 / (hop / sampleRate)));
  const strength = new Float32Array(nHops);
  let sMax = 0;
  for (let h = 1; h < nHops; h++) {
    let lo = logEnv[h];
    for (let j = Math.max(0, h - look); j < h; j++) lo = Math.min(lo, logEnv[j]);
    const rise = Math.max(0, logEnv[h] - lo);
    const rel = env[h] / peak;
    // ignore rises in the noise floor (< -34 dB); weight by loudness so quiet ghost notes
    // need a higher threshold (more sensitivity) to become slices
    strength[h] = rel > 0.02 ? rise * Math.sqrt(rel) : 0;
    sMax = Math.max(sMax, strength[h]);
  }
  if (sMax <= 1e-6) return [];

  const t = Math.max(0, Math.min(1, params.threshold));
  const level = 0.04 + (1 - t) * 0.76; // fraction of the strongest rise needed
  const minGap = Math.floor((Math.max(0, params.minTimeMs) / 1000) * sampleRate);

  const onsets: number[] = [];
  let armed = true;
  let last = start; // the region start counts as the first marker
  for (let h = 1; h < nHops; h++) {
    const s = strength[h] / sMax;
    if (armed && s >= level) {
      armed = false;
      // refine to the first sample of the attack: first frame in the hops around h
      // whose level reaches 10% of the local peak, minus ~0.5 ms of pre-roll
      const a = start + Math.max(0, h - 2) * hop;
      const b = Math.min(end, start + (h + 3) * hop);
      let localPeak = 0;
      for (let i = a; i < b; i++) for (const c of channels) localPeak = Math.max(localPeak, Math.abs(c[i]));
      let attack = start + h * hop;
      for (let i = a; i < b; i++) {
        let v = 0;
        for (const c of channels) v = Math.max(v, Math.abs(c[i]));
        if (v >= localPeak * 0.1) {
          attack = i;
          break;
        }
      }
      const frame = Math.max(start, attack - Math.round(sampleRate * 0.0005));
      if (frame - last >= Math.max(1, minGap) && end - frame >= 1) {
        onsets.push(frame);
        last = frame;
      }
    } else if (!armed && s < level * 0.5) {
      armed = true;
    }
  }
  return onsets;
}

export function chopThreshold(sample: AudioSample, params: ThresholdParams): SliceMarker[] {
  const onsets = detectOnsetFrames(sample, params);
  return slicesFromBoundaries(onsets, sample.trimStartFrame, sample.trimEndFrame);
}
