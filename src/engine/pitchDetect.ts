/**
 * Sample keynote detection (YIN) and keygroup transposition helpers.
 *
 * `detectSampleRootNote` analyses the pad's trimmed region, picks the loudest
 * steady frame after the silent lead-in, and runs YIN (de Cheveigné & Kawahara,
 * 2002) over C1..C6 with parabolic interpolation of the dip.
 */
import { midiNumberToNoteName, noteNameToMidi } from './musicTheory';
import { isValidRootNote } from './sequencerLogic';

export interface DetectedPitch {
  noteName: string;
  midi: number;
  frequencyHz: number;
  centsOffset: number;
  confidence: number;
}

const MIN_MIDI = 24; // C1
const MAX_MIDI = 84; // C6
const DEFAULT_ROOT_NOTE = 'C4';

const midiToHz = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

// Search half a semitone past each end so notes at C1 / C6 still resolve to themselves.
const MIN_FREQ_HZ = midiToHz(MIN_MIDI - 0.5);
const MAX_FREQ_HZ = midiToHz(MAX_MIDI + 0.5);

const MAX_FRAME = 4096;
const FRAME_HOP = 512;
const SILENCE_PEAK = 1e-4; // below this the region is treated as silent
const ONSET_RATIO = 0.1; // lead-in ends at the first sample reaching 10% of the peak (-20 dB)
const YIN_THRESHOLD = 0.15; // absolute CMNDF threshold for the first acceptable dip
const MAX_APERIODICITY = 0.35; // a best dip above this is unpitched / noise
const MIN_CONFIDENCE = 1 - MAX_APERIODICITY;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Picks the start of the highest-RMS frame of `frameLen` samples at or after `from`. */
function loudestFrameStart(x: Float32Array, frameLen: number, from: number): number {
  const lastStart = x.length - frameLen;
  const first = Math.min(from, lastStart);
  if (first >= lastStart) return Math.max(0, lastStart);

  const prefix = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) prefix[i + 1] = prefix[i] + x[i] * x[i];

  let best = first;
  let bestEnergy = -1;
  for (let s = first; s <= lastStart; s += FRAME_HOP) {
    const energy = prefix[s + frameLen] - prefix[s];
    if (energy > bestEnergy) {
      bestEnergy = energy;
      best = s;
    }
  }
  // Also consider the frame flush with the end, which the hop may skip.
  if (prefix[lastStart + frameLen] - prefix[lastStart] > bestEnergy) best = lastStart;
  return best;
}

/**
 * Detects the fundamental of `samples[startNorm..endNorm]`. Returns null for
 * silence, regions too short to analyse, or unpitched / percussive material.
 */
export function detectSampleRootNote(
  samples: Float32Array,
  sampleRate: number,
  startNorm = 0,
  endNorm = 1
): DetectedPitch | null {
  if (!(sampleRate > 0) || !Number.isFinite(sampleRate) || samples.length === 0) return null;

  const lo = clamp(Number.isFinite(startNorm) ? startNorm : 0, 0, 1);
  const hi = clamp(Number.isFinite(endNorm) ? endNorm : 1, 0, 1);
  const startIdx = Math.floor(Math.min(lo, hi) * samples.length);
  const endIdx = Math.ceil(Math.max(lo, hi) * samples.length);
  const region = samples.subarray(startIdx, endIdx);

  const tauMin = Math.max(2, Math.floor(sampleRate / MAX_FREQ_HZ));
  if (region.length < 4 * tauMin) return null;

  let peak = 0;
  let onset = -1;
  for (let i = 0; i < region.length; i++) {
    const a = Math.abs(region[i]);
    if (Number.isFinite(a) && a > peak) peak = a;
  }
  if (peak < SILENCE_PEAK) return null;
  const onsetLevel = peak * ONSET_RATIO;
  for (let i = 0; i < region.length; i++) {
    if (Math.abs(region[i]) >= onsetLevel) {
      onset = i;
      break;
    }
  }

  const frameLen = Math.min(MAX_FRAME, region.length);
  const frameStart = loudestFrameStart(region, frameLen, Math.max(0, onset));
  const frame = new Float64Array(frameLen);
  for (let i = 0; i < frameLen; i++) {
    const v = region[frameStart + i];
    frame[i] = Number.isFinite(v) ? v : 0;
  }

  // Lag range: keep at least half the frame as the integration window.
  const tauMax = Math.min(Math.ceil(sampleRate / MIN_FREQ_HZ), Math.floor(frameLen / 2));
  if (tauMax <= tauMin + 2) return null;
  const windowLen = frameLen - tauMax;

  // Step 1-2: difference function and cumulative mean normalized difference.
  const cmnd = new Float64Array(tauMax + 1);
  cmnd[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    let d = 0;
    for (let j = 0; j < windowLen; j++) {
      const diff = frame[j] - frame[j + tau];
      d += diff * diff;
    }
    runningSum += d;
    cmnd[tau] = runningSum > 0 ? (d * tau) / runningSum : 1;
  }

  // Step 3: first dip under the absolute threshold, followed to its local minimum.
  let tauEst = -1;
  for (let tau = tauMin; tau <= tauMax; tau++) {
    if (cmnd[tau] < YIN_THRESHOLD) {
      while (tau + 1 <= tauMax && cmnd[tau + 1] < cmnd[tau]) tau++;
      tauEst = tau;
      break;
    }
  }
  // Fallback: global minimum, accepted only if it is periodic enough.
  if (tauEst < 0) {
    let best = tauMin;
    for (let tau = tauMin + 1; tau <= tauMax; tau++) if (cmnd[tau] < cmnd[best]) best = tau;
    tauEst = best;
  }
  const aperiodicity = cmnd[tauEst];
  if (!(aperiodicity <= MAX_APERIODICITY)) return null;
  // A minimum pinned to the search edge is not a real dip.
  if (tauEst === tauMax || (tauEst === tauMin && cmnd[tauMin - 1] < aperiodicity)) return null;

  // Step 4: parabolic interpolation around the dip.
  let refinedTau = tauEst;
  if (tauEst > 0 && tauEst < tauMax) {
    const a = cmnd[tauEst - 1];
    const b = cmnd[tauEst];
    const c = cmnd[tauEst + 1];
    const denom = a - 2 * b + c;
    if (denom > 0) refinedTau = tauEst + clamp((a - c) / (2 * denom), -0.5, 0.5);
  }

  const frequencyHz = sampleRate / refinedTau;
  if (frequencyHz < MIN_FREQ_HZ || frequencyHz > MAX_FREQ_HZ) return null;

  const exactMidi = 69 + 12 * Math.log2(frequencyHz / 440);
  const midi = clamp(Math.round(exactMidi), MIN_MIDI, MAX_MIDI);
  const centsOffset = clamp((exactMidi - midi) * 100, -50, 50);
  const confidence = clamp(1 - aperiodicity, 0, 1);
  if (confidence < MIN_CONFIDENCE) return null;

  return {
    noteName: midiNumberToNoteName(midi),
    midi,
    frequencyHz,
    centsOffset,
    confidence,
  };
}

/** Semitones to shift a pad so that `targetNoteName` sounds at pitch; unset keynote = C4. */
export function getKeygroupSemitoneOffset(targetNoteName: string, padRootNote?: string): number {
  const root = isValidRootNote(padRootNote) ? padRootNote : DEFAULT_ROOT_NOTE;
  return noteNameToMidi(targetNoteName) - noteNameToMidi(root);
}
