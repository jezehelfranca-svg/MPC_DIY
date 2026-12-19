/**
 * Tier 3 CRTE-style Multi-Sample Granular Engine (pure analysis, 2D sonic map, morph math).
 *
 * Reuses the app's YIN pitch detector (`detectSampleRootNote`) to separate playable
 * pitched material (`tonal_pool/`) from drums/noise (`drums_noise/`), embeds tonal
 * samples onto a 2D similarity map via deterministic PCA, computes smooth raised-cosine
 * circle morph weights for Circles A & B, and retunes every grain to the played MIDI key.
 */
import { detectSampleRootNote } from '../pitchDetect';
import { midiNumberToNoteName } from '../musicTheory';

export type CrtePoolBucket = 'tonal' | 'drums_noise';
export type CrteSonicFamily = 'bass' | 'keys' | 'voice' | 'air' | 'perc';

export interface CrteSampleNode {
  id: string;
  name: string;
  durationSec: number;
  sampleRate: number;
  detectedMidi: number | null;
  noteName: string;
  frequencyHz: number | null;
  centsOffset: number;
  pitchConfidence: number;
  brightness: number; // 0..1 normalized spectral centroid
  spectralFlatness: number; // 0..1 (0 = pure tone, 1 = white noise)
  attackCrest: number; // ratio of transient energy to steady energy
  zcr: number; // 0..1 zero crossing rate
  lowRatio: number; // 0..1 (<300 Hz)
  midRatio: number; // 0..1 (300 Hz..2.2 kHz)
  highRatio: number; // 0..1 (>2.2 kHz)
  rms: number;
  autoBucket: CrtePoolBucket;
  bucket: CrtePoolBucket;
  manualOverride?: boolean;
  reason: string;
  family: CrteSonicFamily;
  /** Normalized 2D map coordinates in [0.08, 0.92]. */
  x: number;
  y: number;
}

export interface CrteCircle {
  x: number;
  y: number;
  /** Normalized radius in [0.05, 0.55]. */
  radius: number;
  enabled: boolean;
  /** 0..1.5 linear layer gain. */
  gain: number;
}

export interface CrteCircleWeightResult {
  weightsA: Map<string, number>;
  weightsB: Map<string, number>;
  combined: { id: string; weightA: number; weightB: number; total: number }[];
  activeAIds: string[];
  activeBIds: string[];
}

export interface CrteGrainParams {
  grainSizeMs: number; // 30..450
  densityHz: number; // 4..32
  position: number; // 0..1
  spray: number; // 0..1
  reverseProb: number; // 0..1
  cutoffHz: number; // 200..16000
}

export const DEFAULT_CIRCLE_A: CrteCircle = {
  x: 0.34,
  y: 0.48,
  radius: 0.24,
  enabled: true,
  gain: 0.85,
};

export const DEFAULT_CIRCLE_B: CrteCircle = {
  x: 0.72,
  y: 0.44,
  radius: 0.2,
  enabled: false,
  gain: 0.65,
};

export const DEFAULT_GRAIN_PARAMS: CrteGrainParams = {
  grainSizeMs: 165,
  densityHz: 14,
  position: 0.28,
  spray: 0.24,
  reverseProb: 0.12,
  cutoffHz: 9500,
};

export const CRTE_FAMILY_META: Readonly<
  Record<CrteSonicFamily, { label: string; color: string }>
> = {
  bass: { label: 'Bass', color: '#38bdf8' },
  keys: { label: 'Keys / Warm', color: '#a78bfa' },
  voice: { label: 'Voice / Mid', color: '#34d399' },
  air: { label: 'Air / Bright', color: '#fbbf24' },
  perc: { label: 'Drum / Noise', color: '#f87171' },
};

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function findLoudestWindow(samples: Float32Array, winLen: number): Float32Array {
  if (samples.length <= winLen) return samples;
  const hop = Math.max(64, Math.floor(winLen / 4));
  let bestStart = 0;
  let bestEnergy = -1;
  for (let start = 0; start + winLen <= samples.length; start += hop) {
    let e = 0;
    for (let i = 0; i < winLen; i += 2) {
      const s = samples[start + i];
      e += s * s;
    }
    if (e > bestEnergy) {
      bestEnergy = e;
      bestStart = start;
    }
  }
  return samples.subarray(bestStart, bestStart + winLen);
}

/**
 * Compact 256-bin log-spaced DFT spectrum using Goertzel / direct cosine-sine projection.
 * Fast enough for folder imports of dozens of files without external FFT libraries.
 */
function analyzeSpectrum(frame: Float32Array, sampleRate: number): {
  brightness: number;
  spectralFlatness: number;
  lowRatio: number;
  midRatio: number;
  highRatio: number;
} {
  const n = Math.min(1024, frame.length);
  if (n < 64 || sampleRate <= 0) {
    return { brightness: 0.5, spectralFlatness: 0.5, lowRatio: 0.34, midRatio: 0.33, highRatio: 0.33 };
  }

  // Apply Hann window to minimize spectral leakage
  const win = new Float64Array(n);
  const scale = (2 * Math.PI) / Math.max(1, n - 1);
  for (let i = 0; i < n; i++) {
    win[i] = frame[i] * (0.5 - 0.5 * Math.cos(scale * i));
  }

  // Evaluate 64 log-spaced frequencies from 55 Hz to min(10 kHz, Nyquist*0.9)
  const numBins = 64;
  const fMin = 55;
  const fMax = Math.min(10000, sampleRate * 0.45);
  const ratio = fMax / fMin;

  let weightedFreqSum = 0;
  let magSum = 0;
  let logMagSum = 0;
  let lowE = 0;
  let midE = 0;
  let highE = 0;
  let totalE = 0;

  for (let b = 0; b < numBins; b++) {
    const freq = fMin * Math.pow(ratio, b / (numBins - 1));
    const omega = (2 * Math.PI * freq) / sampleRate;
    let re = 0;
    let im = 0;
    // Stride 2 keeps CPU snappy for large folders while staying well above fMax Nyquist
    const stride = sampleRate >= 40000 && freq < 8000 ? 2 : 1;
    for (let i = 0; i < n; i += stride) {
      const ang = omega * i;
      const x = win[i];
      re += x * Math.cos(ang);
      im -= x * Math.sin(ang);
    }
    const mag = Math.sqrt(re * re + im * im) * stride + 1e-12;
    const energy = mag * mag;

    weightedFreqSum += Math.log2(freq / fMin) * mag;
    magSum += mag;
    logMagSum += Math.log(mag);
    totalE += energy;

    if (freq < 300) lowE += energy;
    else if (freq < 2200) midE += energy;
    else highE += energy;
  }

  const logSpan = Math.log2(ratio);
  const brightness = magSum > 0 ? clamp(weightedFreqSum / magSum / logSpan, 0, 1) : 0.5;
  const geomMean = Math.exp(logMagSum / numBins);
  const arithMean = magSum / numBins;
  const spectralFlatness = arithMean > 0 ? clamp(geomMean / arithMean, 0, 1) : 1;
  const safeTotal = totalE > 0 ? totalE : 1;

  return {
    brightness,
    spectralFlatness,
    lowRatio: clamp(lowE / safeTotal, 0, 1),
    midRatio: clamp(midE / safeTotal, 0, 1),
    highRatio: clamp(highE / safeTotal, 0, 1),
  };
}

function classifyFamily(f: {
  autoBucket: CrtePoolBucket;
  detectedMidi: number | null;
  brightness: number;
  lowRatio: number;
  midRatio: number;
  highRatio: number;
}): CrteSonicFamily {
  if (f.autoBucket === 'drums_noise') return 'perc';
  if ((f.detectedMidi !== null && f.detectedMidi <= 50) || f.lowRatio >= 0.56) return 'bass';
  if (f.highRatio >= 0.34 || f.brightness >= 0.62) return 'air';
  if (f.midRatio >= 0.48 && f.brightness >= 0.38) return 'voice';
  return 'keys';
}

/**
 * Extracts acoustic + pitch features from mono audio samples and classifies into
 * `tonal` (`tonal_pool/`) vs `drums_noise` (`drums_noise/`).
 */
export function analyzeGranularSample(
  samples: Float32Array,
  sampleRate: number,
  id: string,
  name: string,
): CrteSampleNode {
  const durationSec = sampleRate > 0 ? samples.length / sampleRate : 0;

  let sumSq = 0;
  let peak = 0;
  let zc = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = Number.isFinite(samples[i]) ? samples[i] : 0;
    sumSq += s * s;
    const a = Math.abs(s);
    if (a > peak) peak = a;
    if (i > 0) {
      const prev = samples[i - 1];
      if ((prev >= 0 && s < 0) || (prev < 0 && s >= 0)) zc++;
    }
  }
  const rms = samples.length > 0 ? Math.sqrt(sumSq / samples.length) : 0;
  const zcr = samples.length > 1 ? clamp(zc / (samples.length - 1), 0, 1) : 0;

  // Compare early burst (first 120 ms) vs remainder RMS to detect percussive transients
  const earlyLen = Math.min(samples.length, Math.max(256, Math.floor(sampleRate * 0.12)));
  let earlySq = 0;
  for (let i = 0; i < earlyLen; i++) earlySq += samples[i] * samples[i];
  const earlyRms = earlyLen > 0 ? Math.sqrt(earlySq / earlyLen) : 0;

  const tailLen = Math.max(0, samples.length - earlyLen);
  let tailSq = 0;
  for (let i = earlyLen; i < samples.length; i++) tailSq += samples[i] * samples[i];
  const tailRms = tailLen > 0 ? Math.sqrt(tailSq / tailLen) : 0;
  const attackCrest =
    durationSec < 0.25 && peak > 0.05
      ? Math.min(12, earlyRms / Math.max(rms * 0.2, 1e-4))
      : tailRms > 1e-4
        ? Math.min(12, earlyRms / tailRms)
        : 6;

  const win = findLoudestWindow(samples, Math.min(1024, samples.length));
  const spec = analyzeSpectrum(win, sampleRate);
  const pitch = detectSampleRootNote(samples, sampleRate, 0, 1);

  const pitchConfidence = pitch?.confidence ?? 0;
  const isVeryShort = durationSec < 0.18;
  const isNoisy = spec.spectralFlatness > 0.52;
  const isPercussive =
    attackCrest > 4.2 && (durationSec < 0.85 || spec.spectralFlatness > 0.32 || pitchConfidence < 0.78);
  const isLowConfidence = pitch === null || pitchConfidence < 0.68;

  let autoBucket: CrtePoolBucket = 'tonal';
  let reason = `Pitched ${pitch?.noteName ?? 'C4'} (${Math.round(pitchConfidence * 100)}% conf.)`;
  if (rms < 1e-4) {
    autoBucket = 'drums_noise';
    reason = 'Silent file';
  } else if (isNoisy) {
    autoBucket = 'drums_noise';
    reason = 'High noisiness / foley texture';
  } else if (isVeryShort) {
    autoBucket = 'drums_noise';
    reason = 'Short transient (<180 ms)';
  } else if (isPercussive) {
    autoBucket = 'drums_noise';
    reason = 'Sharp drum / transient envelope';
  } else if (isLowConfidence) {
    autoBucket = 'drums_noise';
    reason = 'Unpitched / polyphonic low confidence';
  }

  const family = classifyFamily({
    autoBucket,
    detectedMidi: pitch?.midi ?? null,
    brightness: spec.brightness,
    lowRatio: spec.lowRatio,
    midRatio: spec.midRatio,
    highRatio: spec.highRatio,
  });

  return {
    id,
    name,
    durationSec,
    sampleRate,
    detectedMidi: pitch?.midi ?? null,
    noteName: pitch?.noteName ?? '—',
    frequencyHz: pitch?.frequencyHz ?? null,
    centsOffset: pitch?.centsOffset ?? 0,
    pitchConfidence,
    brightness: spec.brightness,
    spectralFlatness: spec.spectralFlatness,
    attackCrest,
    zcr,
    lowRatio: spec.lowRatio,
    midRatio: spec.midRatio,
    highRatio: spec.highRatio,
    rms,
    autoBucket,
    bucket: autoBucket,
    reason,
    family,
    x: 0.5,
    y: 0.5,
  };
}

/** Deterministic dominant eigenvector of a symmetric d×d matrix via power iteration. */
function topEigenVector(cov: number[][], deflVec?: number[], deflVal?: number): { vec: number[]; val: number } {
  const d = cov.length;
  // Build deflated matrix copy if extracting PC2
  const m = cov.map((row) => row.slice());
  if (deflVec && deflVal !== undefined) {
    for (let i = 0; i < d; i++) {
      for (let j = 0; j < d; j++) {
        m[i][j] -= deflVal * deflVec[i] * deflVec[j];
      }
    }
  }
  let v = Array.from({ length: d }, (_, i) => (i === (deflVec ? 1 : 0) ? 1 : 0.37 / (i + 1)));
  const norm = (arr: number[]) => Math.sqrt(arr.reduce((s, x) => s + x * x, 0)) || 1;
  let n = norm(v);
  v = v.map((x) => x / n);

  for (let iter = 0; iter < 40; iter++) {
    const next = new Array<number>(d).fill(0);
    for (let i = 0; i < d; i++) {
      let acc = 0;
      for (let j = 0; j < d; j++) acc += m[i][j] * v[j];
      next[i] = acc;
    }
    if (deflVec) {
      const dot = next.reduce((s, x, i) => s + x * deflVec[i], 0);
      for (let i = 0; i < d; i++) next[i] -= dot * deflVec[i];
    }
    n = norm(next);
    if (n < 1e-12) break;
    v = next.map((x) => x / n);
  }

  let val = 0;
  for (let i = 0; i < d; i++) {
    let rowDot = 0;
    for (let j = 0; j < d; j++) rowDot += m[i][j] * v[j];
    val += v[i] * rowDot;
  }
  return { vec: v, val: Math.max(0, val) };
}

/**
 * Projects tonal samples onto a 2D similarity map using variance-normalized PCA.
 * Similar sounds (basses, keys, voices, bright textures) cluster together.
 */
export function layoutSonicMap(nodes: readonly CrteSampleNode[]): CrteSampleNode[] {
  const tonal = nodes.filter((n) => n.bucket === 'tonal');
  const mapCoords = new Map<string, { x: number; y: number }>();

  if (tonal.length === 0) {
    return nodes.map((n) => ({ ...n }));
  }

  if (tonal.length < 3) {
    for (const n of tonal) {
      const pitchNorm = n.detectedMidi !== null ? clamp((n.detectedMidi - 24) / 60, 0, 1) : 0.5;
      mapCoords.set(n.id, {
        x: 0.14 + n.brightness * 0.72,
        y: 0.86 - pitchNorm * 0.72,
      });
    }
  } else {
    // 6D acoustic descriptor vector for clustering
    const rawVecs = tonal.map((n) => {
      const pitchNorm = n.detectedMidi !== null ? clamp((n.detectedMidi - 24) / 60, 0, 1) : 0.5;
      return [
        n.brightness * 1.6,
        n.lowRatio * 1.3,
        n.midRatio * 1.1,
        n.highRatio * 1.3,
        pitchNorm * 1.4,
        n.spectralFlatness * 0.9,
      ];
    });
    const d = rawVecs[0].length;
    const mean = new Array<number>(d).fill(0);
    for (const vec of rawVecs) for (let i = 0; i < d; i++) mean[i] += vec[i];
    for (let i = 0; i < d; i++) mean[i] /= rawVecs.length;

    const centered = rawVecs.map((vec) => vec.map((x, i) => x - mean[i]));
    const cov: number[][] = Array.from({ length: d }, () => new Array<number>(d).fill(0));
    for (const c of centered) {
      for (let i = 0; i < d; i++) {
        for (let j = 0; j < d; j++) cov[i][j] += c[i] * c[j];
      }
    }
    const denom = Math.max(1, centered.length - 1);
    for (let i = 0; i < d; i++) for (let j = 0; j < d; j++) cov[i][j] /= denom;

    const pc1 = topEigenVector(cov);
    const pc2 = topEigenVector(cov, pc1.vec, pc1.val);

    const xs = centered.map((c) => c.reduce((s, val, i) => s + val * pc1.vec[i], 0));
    const ys = centered.map((c) => c.reduce((s, val, i) => s + val * pc2.vec[i], 0));

    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = maxX - minX > 1e-6 ? maxX - minX : 1;
    const spanY = maxY - minY > 1e-6 ? maxY - minY : 1;

    // Orient PC1 left→right by brightness so bass/warm sit left and bright/air sit right
    let corrB = 0;
    const meanB = tonal.reduce((s, n) => s + n.brightness, 0) / tonal.length;
    for (let i = 0; i < tonal.length; i++) corrB += xs[i] * (tonal[i].brightness - meanB);
    const flipX = corrB < 0;

    for (let i = 0; i < tonal.length; i++) {
      const nx = (xs[i] - minX) / spanX;
      const ny = (ys[i] - minY) / spanY;
      mapCoords.set(tonal[i].id, {
        x: 0.14 + (flipX ? 1 - nx : nx) * 0.72,
        y: 0.14 + (1 - ny) * 0.72,
      });
    }
  }

  return nodes.map((n) => {
    const pos = mapCoords.get(n.id);
    if (!pos) return { ...n };
    return { ...n, x: clamp(pos.x, 0.08, 0.92), y: clamp(pos.y, 0.08, 0.92) };
  });
}

function singleCircleWeights(
  tonal: readonly CrteSampleNode[],
  circle: CrteCircle,
): Map<string, number> {
  const weights = new Map<string, number>();
  if (!circle.enabled || circle.gain <= 0 || tonal.length === 0) return weights;

  const r = Math.max(0.03, circle.radius);
  let sum = 0;
  let nearestId = tonal[0].id;
  let nearestDist = Infinity;

  for (const node of tonal) {
    const dx = node.x - circle.x;
    const dy = node.y - circle.y;
    const d = Math.hypot(dx, dy);
    if (d < nearestDist) {
      nearestDist = d;
      nearestId = node.id;
    }
    if (d <= r) {
      const w = 0.5 * (1 + Math.cos((Math.PI * d) / r));
      if (w > 1e-4) {
        weights.set(node.id, w);
        sum += w;
      }
    }
  }

  // Fallback to closest tonal sample so dragging into empty space never drops to dead silence
  if (sum <= 1e-6) {
    weights.set(nearestId, 1);
    return weights;
  }

  for (const [id, w] of weights) {
    weights.set(id, w / sum);
  }
  return weights;
}

/** Computes normalized raised-cosine blend weights for Circle A and optional Circle B. */
export function computeCircleWeights(
  nodes: readonly CrteSampleNode[],
  circleA: CrteCircle,
  circleB: CrteCircle,
): CrteCircleWeightResult {
  const tonal = nodes.filter((n) => n.bucket === 'tonal');
  const weightsA = singleCircleWeights(tonal, circleA);
  const weightsB = singleCircleWeights(tonal, circleB);

  const ids = new Set<string>([...weightsA.keys(), ...weightsB.keys()]);
  const combined = [...ids]
    .map((id) => {
      const wA = (weightsA.get(id) ?? 0) * (circleA.enabled ? circleA.gain : 0);
      const wB = (weightsB.get(id) ?? 0) * (circleB.enabled ? circleB.gain : 0);
      return { id, weightA: wA, weightB: wB, total: wA + wB };
    })
    .filter((entry) => entry.total > 1e-4)
    .sort((a, b) => b.total - a.total);

  return {
    weightsA,
    weightsB,
    combined,
    activeAIds: [...weightsA.keys()],
    activeBIds: [...weightsB.keys()],
  };
}

/** Computes exact playback rate so a grain plays in tune on any MIDI key. */
export function computeGrainPlaybackRate(
  targetMidi: number,
  rootMidi: number | null,
  centsOffset = 0,
): number {
  const effectiveRoot = (rootMidi ?? 60) + centsOffset / 100;
  const semitones = targetMidi - effectiveRoot;
  return clamp(Math.pow(2, semitones / 12), 0.125, 8);
}

/** Encodes planar Float32 channels into a standard PCM16 RIFF WAV Uint8Array. */
export function encodePcm16Wav(channels: readonly Float32Array[], sampleRate: number): Uint8Array {
  const numChannels = Math.max(1, channels.length);
  const numFrames = channels[0]?.length ?? 0;
  const bytesPerSample = 2;
  const dataSize = numFrames * numChannels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, Math.round(sampleRate), true);
  view.setUint32(28, Math.round(sampleRate) * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = clamp(channels[ch]?.[i] ?? 0, -1, 1);
      view.setInt16(offset, Math.round(sample * 0x7fff), true);
      offset += 2;
    }
  }
  return new Uint8Array(buffer);
}

/** Deterministic seeded noise helper so starter pool generation is reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface StarterSampleData {
  id: string;
  name: string;
  sampleRate: number;
  samples: Float32Array;
}

/**
 * Generates a compact, zero-network starter library: 6 distinct pitched tonal sources
 * (Sub Bass, Fretless Bass, Rhodes Keys, Warm Pad, Vocal Formant, Glass Air) plus
 * 2 percussive hits that the analyzer automatically separates into `drums_noise/`.
 */
export function buildStarterGranularPool(sampleRate = 44100): StarterSampleData[] {
  const mkTone = (
    id: string,
    name: string,
    durationSec: number,
    gen: (t: number, dur: number, rand: () => number) => number,
    seed: number,
  ): StarterSampleData => {
    const len = Math.floor(durationSec * sampleRate);
    const out = new Float32Array(len);
    const rand = mulberry32(seed);
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      const envIn = Math.min(1, t / 0.025);
      const envOut = Math.min(1, Math.max(0, (durationSec - t) / 0.08));
      out[i] = clamp(gen(t, durationSec, rand) * envIn * envOut, -1, 1);
    }
    return { id, name, sampleRate, samples: out };
  };

  const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

  return [
    mkTone(
      'starter-sub-bass',
      'Sub Bass (F1)',
      1.6,
      (t) => {
        const f = midiHz(41); // F2 ~87 Hz
        return 0.72 * Math.sin(2 * Math.PI * f * t) + 0.16 * Math.sin(4 * Math.PI * f * t);
      },
      101,
    ),
    mkTone(
      'starter-fretless',
      'Fretless Growl (D2)',
      1.6,
      (t) => {
        const f = midiHz(38); // D2
        return (
          0.55 * Math.sin(2 * Math.PI * f * t) +
          0.26 * Math.sin(4 * Math.PI * f * t) +
          0.14 * Math.sin(6 * Math.PI * f * t)
        );
      },
      102,
    ),
    mkTone(
      'starter-rhodes',
      'Rhodes Tine (C4)',
      1.8,
      (t) => {
        const f = midiHz(60);
        const tine = Math.exp(-t * 6) * 0.25 * Math.sin(2 * Math.PI * f * 3.0 * t);
        return (
          0.52 * Math.sin(2 * Math.PI * f * t) +
          0.22 * Math.sin(4 * Math.PI * f * t) * Math.exp(-t * 1.1) +
          tine
        );
      },
      103,
    ),
    mkTone(
      'starter-warm-pad',
      'Tape Pad (F3)',
      2.0,
      (t) => {
        const f = midiHz(53);
        const vib = Math.sin(2 * Math.PI * 0.9 * t) * 0.002;
        return (
          0.35 * Math.sin(2 * Math.PI * f * (1 + vib) * t) +
          0.32 * Math.sin(2 * Math.PI * f * (1 - vib) * t) +
          0.18 * Math.sin(2 * Math.PI * f * 2 * t) +
          0.12 * Math.sin(2 * Math.PI * f * 3 * t)
        );
      },
      104,
    ),
    mkTone(
      'starter-vocal',
      'Vocal Formant (A4)',
      1.8,
      (t) => {
        const f = midiHz(69); // A4
        const vib = 1 + 0.006 * Math.sin(2 * Math.PI * 5.2 * t);
        const f0 = f * vib;
        return (
          0.38 * Math.sin(2 * Math.PI * f0 * t) +
          0.32 * Math.sin(2 * Math.PI * f0 * 2 * t) +
          0.2 * Math.sin(2 * Math.PI * f0 * 3 * t) +
          0.1 * Math.sin(2 * Math.PI * f0 * 4 * t)
        );
      },
      105,
    ),
    mkTone(
      'starter-glass-air',
      'Glass Shimmer (E5)',
      1.7,
      (t) => {
        const f = midiHz(76); // E5
        return (
          0.42 * Math.sin(2 * Math.PI * f * t) +
          0.28 * Math.sin(2 * Math.PI * f * 2 * t) +
          0.18 * Math.sin(2 * Math.PI * f * 3 * t) * Math.exp(-t * 1.4) +
          0.08 * Math.sin(2 * Math.PI * f * 5 * t)
        );
      },
      106,
    ),
    mkTone(
      'starter-hat-noise',
      'Closed Hat Noise',
      0.16,
      (t, _dur, rand) => (rand() * 2 - 1) * Math.exp(-t * 28) * 0.85,
      201,
    ),
    mkTone(
      'starter-kick-hit',
      'Kick Transient',
      0.24,
      (t) => {
        const f = 48 + 110 * Math.exp(-t * 30);
        return Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 14) * 0.9;
      },
      202,
    ),
  ];
}

export function summarizePool(nodes: readonly CrteSampleNode[]): {
  tonalCount: number;
  drumsNoiseCount: number;
  familyCounts: Record<CrteSonicFamily, number>;
} {
  const familyCounts: Record<CrteSonicFamily, number> = {
    bass: 0,
    keys: 0,
    voice: 0,
    air: 0,
    perc: 0,
  };
  let tonalCount = 0;
  let drumsNoiseCount = 0;
  for (const n of nodes) {
    if (n.bucket === 'tonal') tonalCount++;
    else drumsNoiseCount++;
    familyCounts[n.family] = (familyCounts[n.family] ?? 0) + 1;
  }
  return { tonalCount, drumsNoiseCount, familyCounts };
}

export function formatMidiLabel(midi: number | null): string {
  if (midi === null || !Number.isFinite(midi)) return '—';
  return midiNumberToNoteName(Math.round(midi));
}
