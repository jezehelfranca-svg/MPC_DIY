/**
 * Release 3 · Loop Editing (Plan Row 12) — Pure Source BPM, Transient Detection,
 * Non-Destructive Trim & Fades, Pitch-Preserving WSOLA & Repitch Time-Stretch,
 * Drift-Free Bar-Locked Repeat Scheduling, Freeze/Unfreeze, Bypass, and CPU Profiling.
 *
 * Zero DOM / Web Audio dependencies so all DSP and scheduling math is 100% deterministic
 * and unit-tested under `node:test`.
 */
import { TICKS_PER_BAR, ticksToSeconds } from '../flow/model';
import type {
  AudioLoopEditConfig,
  AudioStretchMode,
  AudioTakeLane,
  TimelineSession,
} from './model';
import { computeWaveformPeaks, syncAudioTrackClipsFromComp } from './audioTracks';

export const MIN_LOOP_BPM = 40;
export const MAX_LOOP_BPM = 240;
export const MIN_STRETCH_RATIO = 0.25;
export const MAX_STRETCH_RATIO = 4.0;
export const MAX_FADE_SEC = 2.0;

export interface LoopRenderResult {
  sampleRate: number;
  channels: Float32Array[];
  durationSec: number;
  peaks: number[];
  renderMs: number;
  realtimeCpuPercent: number;
  stretchRatio: number;
  bypassed: boolean;
}

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

export function clampLoopBpm(bpm: number, fallback = 120): number {
  if (!Number.isFinite(bpm)) return fallback;
  return Number(Math.max(MIN_LOOP_BPM, Math.min(MAX_LOOP_BPM, bpm)).toFixed(2));
}

export function clampBarsCount(bars: number): number {
  if (!Number.isFinite(bars)) return 4;
  return Math.max(1, Math.min(32, Math.round(bars)));
}

export function clampLoopRepeats(repeats: number): number {
  if (!Number.isFinite(repeats)) return 1;
  return Math.max(1, Math.min(16, Math.round(repeats)));
}

export function computeStretchRatio(sourceBpm: number, targetBpm: number): number {
  const src = clampLoopBpm(sourceBpm, 120);
  const dst = clampLoopBpm(targetBpm, 120);
  const ratio = dst / src;
  return Math.max(MIN_STRETCH_RATIO, Math.min(MAX_STRETCH_RATIO, ratio));
}

/**
 * Estimate loop source BPM from duration and musical bar count (4/4).
 * Automatically folds into a musical tempo window (65..175 BPM) when `bars` is omitted.
 */
export function estimateLoopBpm(durationSec: number, bars?: number): number {
  const safeDur = Math.max(0.25, durationSec);
  if (typeof bars === 'number' && Number.isFinite(bars) && bars > 0) {
    const raw = (bars * 4 * 60) / safeDur;
    return clampLoopBpm(raw, 120);
  }
  // Default guess assuming 4 bars, then octave-fold into [65, 175]
  let bpm = (4 * 4 * 60) / safeDur;
  while (bpm < 65 && bpm * 2 <= MAX_LOOP_BPM) bpm *= 2;
  while (bpm > 175 && bpm / 2 >= MIN_LOOP_BPM) bpm /= 2;
  return clampLoopBpm(bpm, 120);
}

/**
 * Detect percussive and melodic transient onsets in planar PCM audio using
 * short-frame RMS energy flux + adaptive local mean threshold + refractory gating.
 *
 * Returns sorted timestamps in seconds (relative to the start of the source buffer).
 */
export function detectTransients(
  channels: Float32Array[],
  sampleRate: number,
  sensitivity = 0.55
): number[] {
  if (channels.length === 0 || channels[0].length === 0) return [];
  const sr = Math.max(8000, Math.round(sampleRate || 44100));
  const totalFrames = Math.min(...channels.map((c) => c.length));
  if (totalFrames < 128) return [0];

  const sens = Math.max(0.05, Math.min(1, Number.isFinite(sensitivity) ? sensitivity : 0.55));
  const hop = Math.max(64, Math.round(sr * 0.005)); // 5 ms hop
  const win = hop * 2; // 10 ms analysis window
  const numBins = Math.floor((totalFrames - win) / hop);
  if (numBins < 3) return [0];

  const energy = new Float32Array(numBins);
  for (let b = 0; b < numBins; b++) {
    const start = b * hop;
    let sumSq = 0;
    for (let c = 0; c < channels.length; c++) {
      const ch = channels[c];
      for (let i = 0; i < win; i++) {
        const v = ch[start + i];
        sumSq += v * v;
      }
    }
    energy[b] = Math.sqrt(sumSq / (win * channels.length));
  }

  // Positive first-difference flux
  const flux = new Float32Array(numBins);
  let maxFlux = 0;
  for (let b = 1; b < numBins; b++) {
    const d = Math.max(0, energy[b] - energy[b - 1] * 0.85);
    flux[b] = d;
    if (d > maxFlux) maxFlux = d;
  }
  if (maxFlux < 1e-4) return [0];

  // Adaptive local threshold controlled by sensitivity
  // Higher sensitivity => lower multiplier => more transients detected
  const mult = 2.6 - sens * 1.75; // sens=0.1 -> 2.425, sens=0.55 -> 1.6375, sens=1.0 -> 0.85
  const floor = maxFlux * (0.28 - sens * 0.22); // sens=0.55 -> ~0.16 * maxFlux
  const localRadius = 10; // ±50 ms local mean
  const minGapBins = Math.max(4, Math.round(0.055 / (hop / sr))); // 55 ms refractory period

  const markers: number[] = [];
  let lastAcceptedBin = -minGapBins;

  // Always check if the very start has an immediate downbeat transient
  if (energy[0] >= maxFlux * 0.25 || energy[1] >= maxFlux * 0.25) {
    markers.push(0);
    lastAcceptedBin = 0;
  }

  for (let b = 1; b < numBins - 1; b++) {
    const v = flux[b];
    if (v <= floor) continue;
    if (v < flux[b - 1] || v < flux[b + 1]) continue;
    if (b - lastAcceptedBin < minGapBins) continue;

    const lo = Math.max(0, b - localRadius);
    const hi = Math.min(numBins - 1, b + localRadius);
    let mean = 0;
    for (let k = lo; k <= hi; k++) mean += flux[k];
    mean /= hi - lo + 1;

    if (v >= mean * mult) {
      const sec = Number(((b * hop) / sr).toFixed(4));
      markers.push(sec);
      lastAcceptedBin = b;
    }
  }

  // Guarantee at least beat-0 marker if audio has signal
  if (markers.length === 0) markers.push(0);
  return markers;
}

/**
 * Create default non-destructive Loop Edit config for a take/loop.
 */
export function createDefaultLoopEditConfig(
  durationSec: number,
  projectBpm: number,
  transientMarkersSec: number[] = [],
  barsCount?: number
): AudioLoopEditConfig {
  const safeDur = Math.max(0.1, durationSec);
  const resolvedBars =
    barsCount !== undefined
      ? clampBarsCount(barsCount)
      : Math.max(1, Math.min(16, Math.round((safeDur * clampLoopBpm(projectBpm, 120)) / (4 * 60)) || 4));
  const detectedBpm = estimateLoopBpm(safeDur, resolvedBars);

  return {
    enabled: true,
    bypass: false,
    sourceBpm: detectedBpm,
    barsCount: resolvedBars,
    loopRepeats: 1,
    followProjectTempo: true,
    stretchMode: 'granular',
    trimStartSec: 0,
    trimEndSec: Number(safeDur.toFixed(4)),
    fadeInSec: 0.005,
    fadeOutSec: 0.01,
    transientSensitivity: 0.55,
    transientMarkersSec: [...transientMarkersSec].sort((a, b) => a - b),
    frozen: false,
  };
}

/**
 * Sanitize trim & fade values against a source buffer duration.
 */
export function sanitizeTrimAndFades(
  durationSec: number,
  trimStartSec: number,
  trimEndSec: number,
  fadeInSec: number,
  fadeOutSec: number
): { trimStartSec: number; trimEndSec: number; fadeInSec: number; fadeOutSec: number } {
  const safeDur = Math.max(0.05, durationSec);
  const start = Math.max(0, Math.min(safeDur - 0.05, Number.isFinite(trimStartSec) ? trimStartSec : 0));
  const end = Math.max(start + 0.05, Math.min(safeDur, Number.isFinite(trimEndSec) ? trimEndSec : safeDur));
  const span = end - start;
  const maxFade = Math.min(MAX_FADE_SEC, span * 0.48);
  const fIn = Math.max(0, Math.min(maxFade, Number.isFinite(fadeInSec) ? fadeInSec : 0));
  const fOut = Math.max(0, Math.min(maxFade, Number.isFinite(fadeOutSec) ? fadeOutSec : 0));
  return {
    trimStartSec: Number(start.toFixed(4)),
    trimEndSec: Number(end.toFixed(4)),
    fadeInSec: Number(fIn.toFixed(4)),
    fadeOutSec: Number(fOut.toFixed(4)),
  };
}

/**
 * Apply non-destructive trim + raised-cosine fade-in & fade-out to planar PCM channels.
 * Never mutates the input Float32Arrays.
 */
export function applyTrimAndFadesPcm(
  channels: Float32Array[],
  sampleRate: number,
  trimStartSec: number,
  trimEndSec: number,
  fadeInSec: number,
  fadeOutSec: number
): Float32Array[] {
  if (channels.length === 0) return [];
  const sr = Math.max(8000, Math.round(sampleRate || 44100));
  const totalFrames = Math.min(...channels.map((c) => c.length));
  if (totalFrames <= 0) return channels.map(() => new Float32Array(0));

  const sourceDur = totalFrames / sr;
  const safe = sanitizeTrimAndFades(sourceDur, trimStartSec, trimEndSec, fadeInSec, fadeOutSec);

  const startIdx = Math.max(0, Math.min(totalFrames - 1, Math.round(safe.trimStartSec * sr)));
  const endIdx = Math.max(startIdx + 1, Math.min(totalFrames, Math.round(safe.trimEndSec * sr)));
  const outLen = endIdx - startIdx;
  const fadeInFrames = Math.min(Math.floor(outLen * 0.48), Math.round(safe.fadeInSec * sr));
  const fadeOutFrames = Math.min(Math.floor(outLen * 0.48), Math.round(safe.fadeOutSec * sr));

  return channels.map((src) => {
    const out = src.slice(startIdx, endIdx);
    if (fadeInFrames > 1) {
      for (let i = 0; i < fadeInFrames; i++) {
        const gain = 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeInFrames);
        out[i] *= gain;
      }
    }
    if (fadeOutFrames > 1) {
      for (let i = 0; i < fadeOutFrames; i++) {
        const gain = 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeOutFrames);
        out[outLen - 1 - i] *= gain;
      }
    }
    return out;
  });
}

/**
 * Classic sampler repitch time-stretch (linear interpolation).
 * `stretchRatio = targetBpm / sourceBpm` (>1 = faster/shorter, <1 = slower/longer).
 */
export function timeStretchPcmRepitch(
  channels: Float32Array[],
  sampleRate: number,
  stretchRatio: number
): { channels: Float32Array[]; renderMs: number; realtimeCpuPercent: number } {
  const t0 = nowMs();
  const sr = Math.max(8000, Math.round(sampleRate || 44100));
  if (channels.length === 0) return { channels: [], renderMs: 0, realtimeCpuPercent: 0 };

  const inFrames = Math.min(...channels.map((c) => c.length));
  const ratio = Math.max(MIN_STRETCH_RATIO, Math.min(MAX_STRETCH_RATIO, stretchRatio || 1));
  if (inFrames <= 1 || Math.abs(ratio - 1) < 1e-5) {
    const copy = channels.map((c) => c.slice(0, inFrames));
    const renderMs = Math.max(0.01, nowMs() - t0);
    const outDurMs = Math.max(1, (inFrames / sr) * 1000);
    return {
      channels: copy,
      renderMs: Number(renderMs.toFixed(2)),
      realtimeCpuPercent: Number(((renderMs / outDurMs) * 100).toFixed(2)),
    };
  }

  const outFrames = Math.max(1, Math.round(inFrames / ratio));
  const outChannels = channels.map((src) => {
    const out = new Float32Array(outFrames);
    const maxIdx = inFrames - 1;
    for (let i = 0; i < outFrames; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      if (idx >= maxIdx) {
        out[i] = src[maxIdx];
      } else {
        const frac = pos - idx;
        out[i] = src[idx] + (src[idx + 1] - src[idx]) * frac;
      }
    }
    return out;
  });

  const renderMs = Math.max(0.01, nowMs() - t0);
  const outDurMs = Math.max(1, (outFrames / sr) * 1000);
  return {
    channels: outChannels,
    renderMs: Number(renderMs.toFixed(2)),
    realtimeCpuPercent: Number(((renderMs / outDurMs) * 100).toFixed(2)),
  };
}

/**
 * Pitch-preserving WSOLA (Waveform Similarity Overlap-Add) + Transient-Aware Time-Stretch.
 *
 * - Exact output length = `Math.round(inFrames / stretchRatio)` (zero cumulative drift!).
 * - Uses 50%-overlap Hann grains (~28ms window) with cross-correlation similarity alignment
 *   to keep melodic/vocal content smooth and phase-coherent.
 * - Snaps grain onset phase near detected `transientMarkersSec` so kicks/snares stay punchy
 *   instead of smearing into double-hits.
 */
export function timeStretchPcmPitchPreserving(
  channels: Float32Array[],
  sampleRate: number,
  stretchRatio: number,
  transientMarkersSec: number[] = []
): { channels: Float32Array[]; renderMs: number; realtimeCpuPercent: number } {
  const t0 = nowMs();
  const sr = Math.max(8000, Math.round(sampleRate || 44100));
  if (channels.length === 0) return { channels: [], renderMs: 0, realtimeCpuPercent: 0 };

  const inFrames = Math.min(...channels.map((c) => c.length));
  const ratio = Math.max(MIN_STRETCH_RATIO, Math.min(MAX_STRETCH_RATIO, stretchRatio || 1));
  if (inFrames <= 1 || Math.abs(ratio - 1) < 1e-5) {
    const copy = channels.map((c) => c.slice(0, inFrames));
    const renderMs = Math.max(0.01, nowMs() - t0);
    const outDurMs = Math.max(1, (inFrames / sr) * 1000);
    return {
      channels: copy,
      renderMs: Number(renderMs.toFixed(2)),
      realtimeCpuPercent: Number(((renderMs / outDurMs) * 100).toFixed(2)),
    };
  }

  const outFrames = Math.max(1, Math.round(inFrames / ratio));
  // Window ~28ms (even integer) with 50% overlap synthesis hop
  const winSize = Math.max(256, Math.min(2048, Math.round((sr * 0.028) / 2) * 2));
  const synHop = winSize >> 1;
  const searchRadius = Math.max(32, Math.min(256, synHop >> 2));

  // Precompute Hann window (sums to exact 1.0 at 50% overlap)
  const hann = new Float32Array(winSize);
  for (let i = 0; i < winSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / winSize));
  }

  // Convert transient markers to sample indices for transient-preserving snap
  const transientSamples = transientMarkersSec
    .filter((s) => Number.isFinite(s) && s >= 0)
    .map((s) => Math.round(s * sr))
    .sort((a, b) => a - b);

  // Mono reference channel for fast WSOLA cross-correlation search
  const ref = channels[0];
  const outChannels = channels.map(() => new Float32Array(outFrames));
  const norm = new Float32Array(outFrames);

  let prevInEnd = 0;

  for (let outPos = 0; outPos < outFrames; outPos += synHop) {
    const idealInPos = Math.round(outPos * ratio);

    // Check if a transient sits right near idealInPos — if so, lock directly to it to keep attacks crisp!
    let lockedToTransient = false;
    let bestInPos = Math.max(0, Math.min(Math.max(0, inFrames - winSize), idealInPos));

    for (let t = 0; t < transientSamples.length; t++) {
      const dist = Math.abs(transientSamples[t] - idealInPos);
      if (dist <= searchRadius) {
        bestInPos = Math.max(0, Math.min(Math.max(0, inFrames - winSize), transientSamples[t]));
        lockedToTransient = true;
        break;
      }
    }

    // Otherwise run fast strided WSOLA cross-correlation around idealInPos against expected continuation
    if (!lockedToTransient && outPos > 0 && inFrames > winSize + searchRadius * 2) {
      const targetStart = Math.max(0, Math.min(inFrames - synHop, prevInEnd));
      const minCand = Math.max(0, idealInPos - searchRadius);
      const maxCand = Math.min(inFrames - winSize, idealInPos + searchRadius);
      const step = 4; // 4x stride keeps CPU super fast while locking phase accurately
      let bestCorr = -Infinity;
      for (let cand = minCand; cand <= maxCand; cand += 4) {
        let corr = 0;
        for (let i = 0; i < synHop; i += step) {
          corr += ref[targetStart + i] * ref[cand + i];
        }
        if (corr > bestCorr) {
          bestCorr = corr;
          bestInPos = cand;
        }
      }
    }

    const grainLen = Math.min(winSize, outFrames - outPos, inFrames - bestInPos);
    if (grainLen <= 0) break;

    for (let c = 0; c < channels.length; c++) {
      const src = channels[c];
      const dst = outChannels[c];
      for (let i = 0; i < grainLen; i++) {
        dst[outPos + i] += src[bestInPos + i] * hann[i];
      }
    }
    for (let i = 0; i < grainLen; i++) {
      norm[outPos + i] += hann[i];
    }

    prevInEnd = bestInPos + synHop;
  }

  // Normalize overlap boundaries (first/last half-window) cleanly so edges never dip
  for (let i = 0; i < outFrames; i++) {
    const n = norm[i];
    if (n > 1e-4 && Math.abs(n - 1) > 1e-4) {
      const inv = 1 / n;
      for (let c = 0; c < outChannels.length; c++) {
        outChannels[c][i] *= inv;
      }
    }
  }

  const renderMs = Math.max(0.01, nowMs() - t0);
  const outDurMs = Math.max(1, (outFrames / sr) * 1000);
  return {
    channels: outChannels,
    renderMs: Number(renderMs.toFixed(2)),
    realtimeCpuPercent: Number(((renderMs / outDurMs) * 100).toFixed(2)),
  };
}

/**
 * Full non-destructive Loop Edit render pipeline (Trim -> Fades -> Time-Stretch).
 *
 * When `config.bypass === true`, immediately returns an exact clone of the untouched
 * original source audio with zero modifications!
 */
export function renderLoopEditPcm(
  source: { sampleRate: number; channels: Float32Array[] },
  config: AudioLoopEditConfig,
  targetBpm: number
): LoopRenderResult {
  const sr = Math.max(8000, Math.round(source.sampleRate || 44100));
  const t0 = nowMs();

  if (config.bypass || !config.enabled) {
    const cloned = source.channels.map((c) => c.slice());
    const frames = cloned[0]?.length ?? 0;
    const durationSec = frames / sr;
    const renderMs = Math.max(0.01, nowMs() - t0);
    return {
      sampleRate: sr,
      channels: cloned,
      durationSec,
      peaks: computeWaveformPeaks(cloned, 64),
      renderMs: Number(renderMs.toFixed(2)),
      realtimeCpuPercent: Number(((renderMs / Math.max(1, durationSec * 1000)) * 100).toFixed(2)),
      stretchRatio: 1,
      bypassed: true,
    };
  }

  const trimmed = applyTrimAndFadesPcm(
    source.channels,
    sr,
    config.trimStartSec,
    config.trimEndSec,
    config.fadeInSec,
    config.fadeOutSec
  );

  // Shift transient markers relative to trimStartSec
  const shiftedTransients = (config.transientMarkersSec ?? [])
    .filter((s) => s >= config.trimStartSec && s <= config.trimEndSec)
    .map((s) => Math.max(0, s - config.trimStartSec));

  const stretchRatio =
    config.followProjectTempo && config.stretchMode !== 'off'
      ? computeStretchRatio(config.sourceBpm, targetBpm)
      : 1;

  let stretched: { channels: Float32Array[]; renderMs: number; realtimeCpuPercent: number };
  if (config.stretchMode === 'granular' && Math.abs(stretchRatio - 1) > 1e-4) {
    stretched = timeStretchPcmPitchPreserving(trimmed, sr, stretchRatio, shiftedTransients);
  } else if (config.stretchMode === 'repitch' && Math.abs(stretchRatio - 1) > 1e-4) {
    stretched = timeStretchPcmRepitch(trimmed, sr, stretchRatio);
  } else {
    const renderMs = Math.max(0.01, nowMs() - t0);
    const outDurMs = Math.max(1, ((trimmed[0]?.length ?? 0) / sr) * 1000);
    stretched = {
      channels: trimmed,
      renderMs: Number(renderMs.toFixed(2)),
      realtimeCpuPercent: Number(((renderMs / outDurMs) * 100).toFixed(2)),
    };
  }

  const frames = stretched.channels[0]?.length ?? 0;
  const durationSec = frames / sr;
  const totalRenderMs = Math.max(stretched.renderMs, Number((nowMs() - t0).toFixed(2)));
  const rtCpu = Number(((totalRenderMs / Math.max(1, durationSec * 1000)) * 100).toFixed(2));

  return {
    sampleRate: sr,
    channels: stretched.channels,
    durationSec,
    peaks: computeWaveformPeaks(stretched.channels, 64),
    renderMs: totalRenderMs,
    realtimeCpuPercent: rtCpu,
    stretchRatio,
    bypassed: false,
  };
}

/**
 * Deterministic 4-bar studio drum break generator at a known exact `bpm` (default 100 BPM)
 * with sample-accurate kick, snare, and hi-hat transients on every beat.
 * Ideal for both instant user testing ("Load 4-Bar Demo Loop") and drift/transient QA.
 */
export function synthesizeFourBarDrumLoop(
  bpm = 100,
  sampleRate = 44100
): {
  sampleRate: number;
  channels: Float32Array[];
  durationSec: number;
  sourceBpm: number;
  expectedBeatTimesSec: number[];
} {
  const safeBpm = clampLoopBpm(bpm, 100);
  const sr = Math.max(16000, Math.min(96000, Math.round(sampleRate)));
  const beatSec = 60 / safeBpm;
  const totalBeats = 16; // 4 bars of 4/4
  const durationSec = totalBeats * beatSec;
  const totalFrames = Math.round(durationSec * sr);

  const left = new Float32Array(totalFrames);
  const right = new Float32Array(totalFrames);
  const expectedBeatTimesSec: number[] = [];

  // Deterministic LCG noise generator for punchy snares & hats
  let rng = 0x51a7c3d9;
  const nextNoise = () => {
    rng = (Math.imul(1664525, rng) + 1013904223) >>> 0;
    return (rng / 0xffffffff) * 2 - 1;
  };

  for (let beat = 0; beat < totalBeats; beat++) {
    const beatTime = beat * beatSec;
    expectedBeatTimesSec.push(Number(beatTime.toFixed(4)));
    const beatSample = Math.round(beatTime * sr);
    const beatInBar = beat % 4;

    // Kick on beats 1 & 3 (plus syncopated ghost on bar 4 beat 3.5)
    if (beatInBar === 0 || beatInBar === 2) {
      const kickLen = Math.min(Math.round(sr * 0.22), totalFrames - beatSample);
      for (let i = 0; i < kickLen; i++) {
        const t = i / sr;
        const freq = 48 + 115 * Math.exp(-t * 28);
        const env = Math.exp(-t * 11);
        const click = Math.exp(-t * 140) * 0.45;
        const s = (Math.sin(2 * Math.PI * freq * t) * env * 0.85 + click) * 0.78;
        left[beatSample + i] += s;
        right[beatSample + i] += s;
      }
    }

    // Crisp snare on beats 2 & 4
    if (beatInBar === 1 || beatInBar === 3) {
      const snareLen = Math.min(Math.round(sr * 0.17), totalFrames - beatSample);
      for (let i = 0; i < snareLen; i++) {
        const t = i / sr;
        const body = Math.sin(2 * Math.PI * 195 * t) * Math.exp(-t * 24) * 0.42;
        const snap = nextNoise() * Math.exp(-t * 20) * 0.58;
        const s = (body + snap) * 0.72;
        left[beatSample + i] += s * 0.96;
        right[beatSample + i] += s * 1.04;
      }
    }

    // Tight 8th-note closed hats
    for (let sub = 0; sub < 2; sub++) {
      const hatSample = Math.round((beatTime + sub * beatSec * 0.5) * sr);
      const hatLen = Math.min(Math.round(sr * 0.04), totalFrames - hatSample);
      const amp = sub === 0 ? 0.22 : 0.16;
      for (let i = 0; i < hatLen; i++) {
        const t = i / sr;
        const n = nextNoise() * Math.exp(-t * 85) * amp;
        left[hatSample + i] += n * (sub === 0 ? 0.85 : 1.15);
        right[hatSample + i] += n * (sub === 0 ? 1.15 : 0.85);
      }
    }
  }

  // Soft-clip headroom safety
  for (let i = 0; i < totalFrames; i++) {
    left[i] = Math.tanh(left[i]);
    right[i] = Math.tanh(right[i]);
  }

  return {
    sampleRate: sr,
    channels: [left, right],
    durationSec,
    sourceBpm: safeBpm,
    expectedBeatTimesSec,
  };
}

/**
 * Pure session mutators for non-destructive Loop Editing on an Audio Take Lane.
 */
function mapTakeOnTrack(
  session: TimelineSession,
  trackId: string,
  takeId: string,
  updater: (take: AudioTakeLane) => AudioTakeLane
): TimelineSession {
  const track = session.tracks.find((t) => t.id === trackId);
  if (!track || !track.takeLanes) return session;
  let changed = false;

  const nextTakes = track.takeLanes.map((tk) => {
    if (tk.id !== takeId) return tk;
    changed = true;
    return updater(tk);
  });
  if (!changed) return session;

  const targetTake = nextTakes.find((tk) => tk.id === takeId)!;
  // Keep comp region length aligned when loop repeats or barsCount change on a single-take loop
  let nextCompRegions = track.compRegions ?? [];
  const cfg = targetTake.loopEdit;
  if (cfg && cfg.enabled && !cfg.bypass && cfg.followProjectTempo) {
    const desiredTicks = clampBarsCount(cfg.barsCount) * clampLoopRepeats(cfg.loopRepeats) * TICKS_PER_BAR;
    const updatedTakeLen = Math.max(TICKS_PER_BAR, desiredTicks);
    if (targetTake.lengthTicks !== updatedTakeLen) {
      targetTake.lengthTicks = updatedTakeLen;
      // Expand/adjust comp regions pointing exclusively to this take
      if (nextCompRegions.length === 1 && nextCompRegions[0].takeId === takeId) {
        nextCompRegions = [
          {
            ...nextCompRegions[0],
            startTick: targetTake.startTick,
            endTick: targetTake.startTick + updatedTakeLen,
          },
        ];
      }
    }
  } else if (cfg && cfg.bypass) {
    // When bypassed, restore natural tick span from source duration at project BPM
    const naturalTicks = Math.max(
      TICKS_PER_BAR,
      Math.round((targetTake.durationSec * session.bpm * 480) / 60)
    );
    if (nextCompRegions.length === 1 && nextCompRegions[0].takeId === takeId) {
      targetTake.lengthTicks = naturalTicks;
      nextCompRegions = [
        {
          ...nextCompRegions[0],
          startTick: targetTake.startTick,
          endTick: targetTake.startTick + naturalTicks,
        },
      ];
    }
  }

  return syncAudioTrackClipsFromComp(session, {
    ...track,
    takeLanes: nextTakes,
    compRegions: nextCompRegions,
  });
}

export function updateTakeLoopEdit(
  session: TimelineSession,
  trackId: string,
  takeId: string,
  patch: Partial<AudioLoopEditConfig>
): TimelineSession {
  return mapTakeOnTrack(session, trackId, takeId, (tk) => {
    const base = tk.loopEdit ?? createDefaultLoopEditConfig(tk.durationSec, session.bpm);
    const merged: AudioLoopEditConfig = {
      ...base,
      ...patch,
      sourceBpm:
        patch.sourceBpm !== undefined ? clampLoopBpm(patch.sourceBpm, base.sourceBpm) : base.sourceBpm,
      barsCount: patch.barsCount !== undefined ? clampBarsCount(patch.barsCount) : base.barsCount,
      loopRepeats:
        patch.loopRepeats !== undefined ? clampLoopRepeats(patch.loopRepeats) : base.loopRepeats,
    };

    const safeTrim = sanitizeTrimAndFades(
      tk.durationSec,
      merged.trimStartSec,
      merged.trimEndSec,
      merged.fadeInSec,
      merged.fadeOutSec
    );
    merged.trimStartSec = safeTrim.trimStartSec;
    merged.trimEndSec = safeTrim.trimEndSec;
    merged.fadeInSec = safeTrim.fadeInSec;
    merged.fadeOutSec = safeTrim.fadeOutSec;

    // Any DSP/trim/tempo change invalidates a stale freeze buffer unless explicitly setting frozen
    const invalidatesFreeze =
      patch.frozen === undefined &&
      (patch.sourceBpm !== undefined ||
        patch.barsCount !== undefined ||
        patch.followProjectTempo !== undefined ||
        patch.stretchMode !== undefined ||
        patch.trimStartSec !== undefined ||
        patch.trimEndSec !== undefined ||
        patch.fadeInSec !== undefined ||
        patch.fadeOutSec !== undefined ||
        patch.transientMarkersSec !== undefined);

    if (invalidatesFreeze && merged.frozen) {
      merged.frozen = false;
    }

    return {
      ...tk,
      loopEdit: merged,
    };
  });
}

export function toggleTakeLoopBypass(
  session: TimelineSession,
  trackId: string,
  takeId: string
): TimelineSession {
  return mapTakeOnTrack(session, trackId, takeId, (tk) => {
    const base = tk.loopEdit ?? createDefaultLoopEditConfig(tk.durationSec, session.bpm);
    return {
      ...tk,
      loopEdit: {
        ...base,
        enabled: true,
        bypass: !base.bypass,
      },
    };
  });
}

export function freezeTakeLoopAudio(
  session: TimelineSession,
  trackId: string,
  takeId: string,
  frozen: {
    frozenAudioAssetId: string;
    frozenWaveformPeaks: number[];
    frozenAtBpm: number;
    frozenDurationSec: number;
    lastRenderCpuMs: number;
    lastRenderRealtimePercent: number;
  }
): TimelineSession {
  return mapTakeOnTrack(session, trackId, takeId, (tk) => {
    const base = tk.loopEdit ?? createDefaultLoopEditConfig(tk.durationSec, session.bpm);
    return {
      ...tk,
      loopEdit: {
        ...base,
        enabled: true,
        bypass: false,
        frozen: true,
        frozenAudioAssetId: frozen.frozenAudioAssetId,
        frozenWaveformPeaks: frozen.frozenWaveformPeaks.slice(0, 256),
        frozenAtBpm: clampLoopBpm(frozen.frozenAtBpm, session.bpm),
        frozenDurationSec: Math.max(0.05, frozen.frozenDurationSec),
        lastRenderCpuMs: frozen.lastRenderCpuMs,
        lastRenderRealtimePercent: frozen.lastRenderRealtimePercent,
      },
    };
  });
}

export function unfreezeTakeLoopAudio(
  session: TimelineSession,
  trackId: string,
  takeId: string
): TimelineSession {
  return mapTakeOnTrack(session, trackId, takeId, (tk) => {
    if (!tk.loopEdit) return tk;
    return {
      ...tk,
      loopEdit: {
        ...tk.loopEdit,
        frozen: false,
      },
    };
  });
}

export function addTakeTransientMarker(
  session: TimelineSession,
  trackId: string,
  takeId: string,
  sec: number
): TimelineSession {
  return mapTakeOnTrack(session, trackId, takeId, (tk) => {
    const base = tk.loopEdit ?? createDefaultLoopEditConfig(tk.durationSec, session.bpm);
    const clamped = Number(Math.max(0, Math.min(tk.durationSec, sec)).toFixed(4));
    // Avoid duplicates within 20ms
    const exists = base.transientMarkersSec.some((m) => Math.abs(m - clamped) < 0.02);
    if (exists) return tk;
    const nextMarkers = [...base.transientMarkersSec, clamped].sort((a, b) => a - b);
    return {
      ...tk,
      loopEdit: {
        ...base,
        transientMarkersSec: nextMarkers,
        frozen: false,
      },
    };
  });
}

export function removeTakeTransientMarker(
  session: TimelineSession,
  trackId: string,
  takeId: string,
  markerIndex: number
): TimelineSession {
  return mapTakeOnTrack(session, trackId, takeId, (tk) => {
    if (!tk.loopEdit) return tk;
    const nextMarkers = tk.loopEdit.transientMarkersSec.filter((_, idx) => idx !== markerIndex);
    return {
      ...tk,
      loopEdit: {
        ...tk.loopEdit,
        transientMarkersSec: nextMarkers,
        frozen: false,
      },
    };
  });
}

/**
 * Compute expected bar-locked downbeat start times (in seconds) across `repeats` cycles
 * of a `barsCount`-bar loop at `targetBpm`, proving zero cumulative drift.
 */
export function computeBarLockedCycleStartsSec(
  startTick: number,
  barsCount: number,
  repeats: number,
  targetBpm: number
): number[] {
  const safeBars = clampBarsCount(barsCount);
  const safeRepeats = clampLoopRepeats(repeats);
  const cycleTicks = safeBars * TICKS_PER_BAR;
  const starts: number[] = [];
  for (let r = 0; r < safeRepeats; r++) {
    starts.push(ticksToSeconds(startTick + r * cycleTicks, targetBpm));
  }
  return starts;
}

export type { AudioStretchMode };
