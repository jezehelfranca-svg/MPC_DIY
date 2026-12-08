/**
 * Pitch-preserving time stretch (WSOLA: waveform-similarity overlap-add).
 *
 * Output length = round(inputLength * ratio). ratio > 1 makes the audio longer
 * (slower), ratio < 1 shorter (faster); pitch stays the same.
 * Frames are Hann-windowed at 50% overlap; each new frame is taken from near
 * its nominal input position at the offset whose waveform best continues the
 * previous frame (cross-correlation on a mono mix), which avoids phasing.
 */

export const MIN_STRETCH_RATIO = 0.25;
export const MAX_STRETCH_RATIO = 4;

export interface StretchOptions {
  /** Frame length in seconds (default 0.046 s, ~2048 frames at 44.1 kHz). */
  frameSec?: number;
  /** Search tolerance as a fraction of the frame length (default 0.25). */
  tolerance?: number;
}

export function timeStretchChannels(
  channels: Float32Array[],
  sampleRate: number,
  ratio: number,
  opts: StretchOptions = {}
): Float32Array[] {
  const inLen = channels[0]?.length ?? 0;
  const r = Math.max(MIN_STRETCH_RATIO, Math.min(MAX_STRETCH_RATIO, ratio));
  const outLen = Math.max(1, Math.round(inLen * r));
  if (inLen === 0) return channels.map(() => new Float32Array(outLen));
  if (Math.abs(r - 1) < 1e-6) return channels.map((c) => c.slice());

  // Frame size: even, at least 64, never longer than the input.
  let N = Math.round((opts.frameSec ?? 0.046) * sampleRate);
  N = Math.max(64, Math.min(N, inLen));
  if (N % 2) N -= 1;
  if (N < 4) {
    // Degenerate input: plain resample-free nearest copy.
    return channels.map((c) => {
      const out = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) out[i] = c[Math.min(inLen - 1, Math.floor(i / r))];
      return out;
    });
  }
  const Hs = N / 2; // synthesis hop
  const Ha = Hs / r; // analysis hop
  const tol = Math.max(1, Math.floor(N * (opts.tolerance ?? 0.25)));

  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N); // periodic Hann: sums to 1 at 50%

  // Mono mix for similarity search.
  const mono = new Float32Array(inLen);
  for (const c of channels) for (let i = 0; i < inLen; i++) mono[i] += c[i];

  const out = channels.map(() => new Float32Array(outLen + N));
  const norm = new Float32Array(outLen + N);
  const corrLen = Math.min(N, 1024);
  const corrStep = Math.max(1, Math.floor(corrLen / 256)); // decimate the correlation for speed
  const searchStep = Math.max(1, Math.floor(tol / 128));

  const sampleAt = (arr: Float32Array, i: number) => (i >= 0 && i < inLen ? arr[i] : 0);

  let prevPos = 0;
  const frames = Math.ceil(outLen / Hs) + 1;
  for (let k = 0; k < frames; k++) {
    const outPos = k * Hs;
    const nominal = Math.round(k * Ha);
    let pos = nominal;
    if (k > 0) {
      // Natural continuation of the previously copied frame.
      const target = prevPos + Hs;
      let best = -Infinity;
      const lo = Math.max(-nominal, -tol);
      const hi = Math.min(inLen - 1 - nominal, tol);
      for (let d = lo; d <= hi; d += searchStep) {
        const cand = nominal + d;
        let acc = 0;
        for (let j = 0; j < corrLen; j += corrStep) acc += sampleAt(mono, target + j) * sampleAt(mono, cand + j);
        if (acc > best) {
          best = acc;
          pos = cand;
        }
      }
    }
    for (let ch = 0; ch < channels.length; ch++) {
      const src = channels[ch];
      const dst = out[ch];
      for (let j = 0; j < N; j++) {
        const o = outPos + j;
        if (o >= dst.length) break;
        dst[o] += sampleAt(src, pos + j) * win[j];
      }
    }
    for (let j = 0; j < N; j++) {
      const o = outPos + j;
      if (o >= norm.length) break;
      norm[o] += win[j];
    }
    prevPos = pos;
  }

  // Compensate the window sum (edges: first half frame only gets one window).
  return out.map((dst) => {
    const res = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const w = norm[i];
      res[i] = w > 1e-3 ? dst[i] / w : dst[i];
    }
    return res;
  });
}
