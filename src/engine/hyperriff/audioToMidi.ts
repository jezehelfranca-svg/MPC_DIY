/**
 * HyperRiff Audio-to-MIDI Engine (pure, browser + Node safe).
 *
 * Local DSP transcription tuned for interactive loop flipping:
 * - Onset-aware autocorrelation pitch tracking (YIN-style CMNDF)
 * - Live re-extraction parameters: sensitivity, minDurationBeats, quantize, scale snap
 * - Waveform peak envelope builder for synced waveform + piano roll preview
 * - Deterministic demo synth riff generator for instant out-of-the-box audition
 * - Exporters to SMF (.mid), PolyPattern (Poly Seq), and ParsedMidiFile (Style Maker)
 */
import { writeMidiFile } from '../harmony/midiFile';
import type { ParsedMidiFile, ParsedMidiNote } from '../harmony/midiImporter';
import { createLane, createPattern, createStep, type PolyPattern } from '../polyseq/types';
import { quantizeMidi, type ScaleKey } from '../polyseq/scales';

export interface RiffNote {
  id: string;
  midi: number; // 24..96
  startBeat: number; // >= 0
  durationBeats: number; // >= 0.0625
  velocity: number; // 0.1..1
  confidence: number; // 0..1
}

export type QuantizeGrid = 'off' | '1/4' | '1/8' | '1/8T' | '1/16' | '1/32';

export interface RiffExtractParams {
  bpm: number;
  /** 0.1 (strict, fewer notes) .. 1.0 (sensitive, catches softer notes). Default 0.6. */
  sensitivity: number;
  /** Minimum note length in beats (e.g. 0.125 = 32nd, 0.25 = 16th). Default 0.18. */
  minDurationBeats: number;
  /** Quantize start/duration grid. Default '1/16'. */
  quantize: QuantizeGrid;
  /** Optional scale snapping. */
  scaleSnap: boolean;
  key: ScaleKey;
  /** Pitch range clamp. */
  minMidi?: number;
  maxMidi?: number;
}

export const DEFAULT_RIFF_PARAMS: RiffExtractParams = {
  bpm: 112,
  sensitivity: 0.62,
  minDurationBeats: 0.18,
  quantize: '1/16',
  scaleSnap: false,
  key: { root: 9, scaleId: 'minor' }, // A minor
  minMidi: 36,
  maxMidi: 88,
};

export interface RiffWaveform {
  peaks: number[]; // normalized 0..1 per bucket
  durationSec: number;
  totalBeats: number;
}

const QUANTIZE_BEATS: Record<QuantizeGrid, number> = {
  off: 0,
  '1/4': 1,
  '1/8': 0.5,
  '1/8T': 1 / 3,
  '1/16': 0.25,
  '1/32': 0.125,
};

export const NOTE_LABELS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export function midiLabel(midi: number): string {
  const m = Math.max(0, Math.min(127, Math.round(midi)));
  return `${NOTE_LABELS[m % 12]}${Math.floor(m / 12) - 1}`;
}

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Downsample mono audio samples to normalized waveform peaks for the synced overlay. */
export function computeWaveformPeaks(
  samples: Float32Array,
  sampleRate: number,
  bpm: number,
  buckets = 240
): RiffWaveform {
  const safeSr = Math.max(1, sampleRate);
  const safeBpm = Math.max(30, Math.min(300, bpm || 120));
  const durationSec = samples.length / safeSr;
  const totalBeats = Math.max(1, durationSec * (safeBpm / 60));
  const count = Math.max(16, Math.min(1024, Math.floor(buckets)));
  const peaks: number[] = new Array(count).fill(0);
  if (samples.length === 0) return { peaks, durationSec, totalBeats };

  const blockSize = Math.max(1, Math.floor(samples.length / count));
  let maxPeak = 0;
  for (let i = 0; i < count; i++) {
    const start = i * blockSize;
    const end = i === count - 1 ? samples.length : Math.min(samples.length, start + blockSize);
    let peak = 0;
    for (let j = start; j < end; j++) {
      const a = Math.abs(samples[j]);
      if (a > peak) peak = a;
    }
    peaks[i] = peak;
    if (peak > maxPeak) maxPeak = peak;
  }
  const norm = maxPeak > 1e-5 ? maxPeak : 1;
  for (let i = 0; i < count; i++) peaks[i] = Math.round((peaks[i] / norm) * 1000) / 1000;
  return { peaks, durationSec, totalBeats };
}

/** YIN-like CMNDF pitch detector for a mono analysis window. */
function detectPitchHz(
  samples: Float32Array,
  start: number,
  frameSize: number,
  sampleRate: number,
  minHz: number,
  maxHz: number
): { hz: number; confidence: number } {
  const end = Math.min(samples.length, start + frameSize);
  const len = end - start;
  if (len < 64) return { hz: 0, confidence: 0 };

  const minLag = Math.max(2, Math.floor(sampleRate / maxHz));
  const maxLag = Math.min(Math.floor(len / 2), Math.floor(sampleRate / minHz));
  if (maxLag <= minLag) return { hz: 0, confidence: 0 };

  const diff = new Float32Array(maxLag + 1);
  for (let tau = 1; tau <= maxLag; tau++) {
    let sum = 0;
    const limit = len - tau;
    for (let i = 0; i < limit; i++) {
      const d = samples[start + i] - samples[start + i + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  // Cumulative mean normalized difference function (CMNDF)
  const cmndf = new Float32Array(maxLag + 1);
  cmndf[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxLag; tau++) {
    running += diff[tau];
    cmndf[tau] = running > 1e-12 ? (diff[tau] * tau) / running : 1;
  }

  let bestTau = -1;
  let bestVal = 1;
  const threshold = 0.22;
  for (let tau = minLag; tau <= maxLag; tau++) {
    if (cmndf[tau] < threshold) {
      while (tau + 1 <= maxLag && cmndf[tau + 1] < cmndf[tau]) tau++;
      bestTau = tau;
      bestVal = cmndf[tau];
      break;
    }
    if (cmndf[tau] < bestVal) {
      bestVal = cmndf[tau];
      bestTau = tau;
    }
  }

  if (bestTau <= 0 || bestVal > 0.55) return { hz: 0, confidence: 0 };

  // Parabolic interpolation for sub-sample accuracy
  let betterTau = bestTau;
  if (bestTau > minLag && bestTau < maxLag) {
    const s0 = cmndf[bestTau - 1];
    const s1 = cmndf[bestTau];
    const s2 = cmndf[bestTau + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-9) {
      betterTau = bestTau + (s2 - s0) / denom;
    }
  }

  const hz = sampleRate / betterTau;
  if (!Number.isFinite(hz) || hz < minHz || hz > maxHz) return { hz: 0, confidence: 0 };
  const confidence = Math.max(0, Math.min(1, 1 - bestVal));
  return { hz, confidence };
}

/**
 * Post-process raw notes with quantize grid, min duration, and optional scale snapping.
 * Pure & fast so sliders update the piano roll in real time without re-running DSP!
 */
export function postProcessRiffNotes(raw: readonly RiffNote[], params: RiffExtractParams): RiffNote[] {
  const grid = QUANTIZE_BEATS[params.quantize];
  const minDur = Math.max(0.0625, params.minDurationBeats);
  const minMidi = params.minMidi ?? 24;
  const maxMidi = params.maxMidi ?? 96;

  const out: RiffNote[] = [];
  for (const n of raw) {
    let start = n.startBeat;
    let dur = n.durationBeats;
    if (grid > 0) {
      start = Math.round(start / grid) * grid;
      dur = Math.max(grid, Math.round(dur / grid) * grid);
    }
    if (dur < minDur) continue;
    let midi = Math.max(minMidi, Math.min(maxMidi, Math.round(n.midi)));
    if (params.scaleSnap) {
      midi = Math.max(minMidi, Math.min(maxMidi, quantizeMidi(midi, params.key)));
    }
    out.push({
      ...n,
      midi,
      startBeat: Math.max(0, Math.round(start * 1000) / 1000),
      durationBeats: Math.round(dur * 1000) / 1000,
      velocity: Math.max(0.1, Math.min(1, Math.round(n.velocity * 100) / 100)),
    });
  }

  // Deduplicate exact overlapping notes on the same pitch + quantized start
  out.sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi);
  const deduped: RiffNote[] = [];
  for (const n of out) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.midi === n.midi && Math.abs(prev.startBeat - n.startBeat) < 0.02) {
      if (n.velocity > prev.velocity) deduped[deduped.length - 1] = n;
      continue;
    }
    deduped.push(n);
  }
  return deduped;
}

/**
 * Extract raw MIDI notes from mono audio samples.
 * Returns raw notes (pre-quantize) so UI sliders can re-process instantaneously.
 */
export function extractRawRiffNotes(
  samples: Float32Array,
  sampleRate: number,
  bpm: number,
  sensitivity = 0.62,
  opts?: { minMidi?: number; maxMidi?: number; maxNotes?: number }
): RiffNote[] {
  if (samples.length === 0 || sampleRate <= 0) return [];
  const safeBpm = Math.max(30, Math.min(300, bpm || 120));
  const sens = Math.max(0.1, Math.min(1, sensitivity));
  const minMidi = opts?.minMidi ?? 36;
  const maxMidi = opts?.maxMidi ?? 88;
  const maxNotes = opts?.maxNotes ?? 256;
  const minHz = midiToHz(minMidi) * 0.96;
  const maxHz = midiToHz(maxMidi) * 1.04;

  // Find global peak RMS for adaptive noise gating
  const frameSize = Math.min(2048, Math.max(512, Math.round(sampleRate * 0.046)));
  const hopSize = Math.max(256, Math.round(sampleRate * 0.02));
  const frameCount = Math.floor((samples.length - frameSize) / hopSize) + 1;
  if (frameCount <= 0) return [];

  const rmsList = new Float32Array(frameCount);
  let maxRms = 0;
  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSize;
    let sumSq = 0;
    for (let i = 0; i < frameSize; i++) {
      const v = samples[start + i];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / frameSize);
    rmsList[f] = rms;
    if (rms > maxRms) maxRms = rms;
  }
  if (maxRms < 1e-4) return [];

  // Sensitivity controls RMS threshold and confidence floor
  const rmsGate = maxRms * (0.34 - sens * 0.28); // 0.312 (strict) -> 0.06 (sensitive)
  const confGate = 0.62 - sens * 0.32; // 0.588 -> 0.30

  const frames: { midi: number; rms: number; conf: number; timeSec: number; onset: boolean }[] = [];
  for (let f = 0; f < frameCount; f++) {
    const rms = rmsList[f];
    const prevRms = f > 0 ? rmsList[f - 1] : 0;
    const onset = rms > prevRms * 1.45 && rms > rmsGate * 1.15;
    const timeSec = (f * hopSize) / sampleRate;
    if (rms < rmsGate) {
      frames.push({ midi: -1, rms, conf: 0, timeSec, onset: false });
      continue;
    }
    const { hz, confidence } = detectPitchHz(samples, f * hopSize, frameSize, sampleRate, minHz, maxHz);
    if (hz <= 0 || confidence < confGate) {
      frames.push({ midi: -1, rms, conf: confidence, timeSec, onset: false });
      continue;
    }
    const midi = Math.max(minMidi, Math.min(maxMidi, Math.round(69 + 12 * Math.log2(hz / 440))));
    frames.push({ midi, rms, conf: confidence, timeSec, onset });
  }

  // Segment contiguous frames into note events (split on pitch change or strong onset)
  const notes: RiffNote[] = [];
  const secPerBeat = 60 / safeBpm;
  let activeMidi = -1;
  let startSec = 0;
  let rmsSum = 0;
  let confSum = 0;
  let count = 0;

  const flush = (endSec: number) => {
    if (activeMidi < 0 || count === 0) return;
    const startBeat = startSec / secPerBeat;
    const durationBeats = Math.max(0.0625, (endSec - startSec) / secPerBeat);
    const avgRms = rmsSum / count;
    const velocity = Math.max(0.15, Math.min(1, avgRms / Math.max(1e-4, maxRms)));
    if (count >= 2 && notes.length < maxNotes) {
      notes.push({
        id: `hr_${notes.length + 1}_${Math.round(startBeat * 100)}`,
        midi: activeMidi,
        startBeat: Math.round(startBeat * 1000) / 1000,
        durationBeats: Math.round(durationBeats * 1000) / 1000,
        velocity: Math.round(velocity * 100) / 100,
        confidence: Math.round((confSum / count) * 100) / 100,
      });
    }
    activeMidi = -1;
    count = 0;
    rmsSum = 0;
    confSum = 0;
  };

  for (let i = 0; i < frames.length; i++) {
    const fr = frames[i];
    if (fr.midi < 0) {
      flush(fr.timeSec);
      continue;
    }
    if (activeMidi < 0) {
      activeMidi = fr.midi;
      startSec = fr.timeSec;
      rmsSum = fr.rms;
      confSum = fr.conf;
      count = 1;
    } else if (fr.midi !== activeMidi || (fr.onset && count >= 3)) {
      flush(fr.timeSec);
      activeMidi = fr.midi;
      startSec = fr.timeSec;
      rmsSum = fr.rms;
      confSum = fr.conf;
      count = 1;
    } else {
      rmsSum += fr.rms;
      confSum += fr.conf;
      count++;
    }
  }
  flush(samples.length / sampleRate);

  return notes;
}

/** Synthesize a clean, musical 2-bar A-minor pluck riff so HyperRiff works immediately on load. */
export function generateDemoRiffAudio(sampleRate = 22050, bpm = 112): {
  samples: Float32Array;
  sampleRate: number;
  bpm: number;
  name: string;
} {
  const secPerBeat = 60 / bpm;
  const totalBeats = 8;
  const totalSamples = Math.round(totalBeats * secPerBeat * sampleRate);
  const samples = new Float32Array(totalSamples);

  // Expressive synth riff: [midi, startBeat, durBeats, vel]
  const events: [number, number, number, number][] = [
    [57, 0.0, 0.5, 0.92], // A3
    [64, 0.5, 0.5, 0.78], // E4
    [67, 1.0, 0.75, 0.88], // G4
    [64, 1.75, 0.25, 0.65], // E4
    [60, 2.0, 0.75, 0.86], // C4
    [62, 3.0, 0.5, 0.75], // D4
    [64, 3.5, 0.5, 0.8], // E4
    [57, 4.0, 0.5, 0.95], // A3
    [69, 4.5, 0.5, 0.9], // A4
    [67, 5.0, 0.5, 0.84], // G4
    [64, 5.5, 0.5, 0.76], // E4
    [62, 6.0, 0.75, 0.88], // D4
    [60, 7.0, 0.5, 0.78], // C4
    [59, 7.5, 0.5, 0.72], // B3
  ];

  for (const [midi, startBeat, durBeats, vel] of events) {
    const hz = midiToHz(midi);
    const startIdx = Math.round(startBeat * secPerBeat * sampleRate);
    const len = Math.round(durBeats * 0.88 * secPerBeat * sampleRate);
    const attack = Math.max(1, Math.round(0.008 * sampleRate));
    for (let i = 0; i < len && startIdx + i < totalSamples; i++) {
      const t = i / sampleRate;
      const env = i < attack ? i / attack : Math.exp(-t * 4.8);
      // Warm fundamental + gentle 2nd & 3rd harmonics so pitch tracker locks cleanly
      const sig = Math.sin(2 * Math.PI * hz * t) * 0.72 + Math.sin(4 * Math.PI * hz * t) * 0.2 + Math.sin(6 * Math.PI * hz * t) * 0.08;
      samples[startIdx + i] += sig * env * vel * 0.55;
    }
  }
  return { samples, sampleRate, bpm, name: 'Demo Synth Pluck (Am · 112 BPM)' };
}

/** Simple note list edit helpers. */
export function toggleNoteAt(notes: RiffNote[], midi: number, beat: number, gridBeats = 0.25): RiffNote[] {
  const existing = notes.find(
    (n) => n.midi === midi && beat >= n.startBeat - 0.01 && beat < n.startBeat + n.durationBeats + 0.01
  );
  if (existing) {
    return notes.filter((n) => n.id !== existing.id);
  }
  const snapped = gridBeats > 0 ? Math.floor(beat / gridBeats) * gridBeats : beat;
  const dur = gridBeats > 0 ? gridBeats : 0.25;
  return [
    ...notes,
    {
      id: `hr_u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      midi: Math.max(24, Math.min(96, Math.round(midi))),
      startBeat: Math.round(snapped * 1000) / 1000,
      durationBeats: dur,
      velocity: 0.85,
      confidence: 1,
    },
  ].sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi);
}

/** Estimate root pitch class & scale from extracted notes via pitch-class histogram matching. */
export function detectKeyFromNotes(notes: readonly { midi: number; durationBeats?: number }[]): ScaleKey {
  if (notes.length === 0) return { root: 0, scaleId: 'major' };
  const hist = new Array(12).fill(0);
  for (const n of notes) {
    const pc = ((Math.round(n.midi) % 12) + 12) % 12;
    hist[pc] += Math.max(0.25, n.durationBeats ?? 0.5);
  }
  const major = [0, 2, 4, 5, 7, 9, 11];
  const minor = [0, 2, 3, 5, 7, 8, 10];
  let bestScore = -1;
  let best: ScaleKey = { root: 0, scaleId: 'major' };
  for (let root = 0; root < 12; root++) {
    let majScore = hist[root] * 0.35;
    let minScore = hist[root] * 0.35;
    for (const iv of major) majScore += hist[(root + iv) % 12];
    for (const iv of minor) minScore += hist[(root + iv) % 12];
    if (majScore > bestScore) {
      bestScore = majScore;
      best = { root, scaleId: 'major' };
    }
    if (minScore > bestScore) {
      bestScore = minScore;
      best = { root, scaleId: 'minor' };
    }
  }
  return best;
}

/** Export extracted notes as a Standard MIDI File (.mid). */
export function buildRiffMidiBytes(notes: readonly RiffNote[], bpm: number, name = 'HyperRiff'): Uint8Array {
  const safeBpm = Math.max(30, Math.min(300, bpm || 120));
  const lastEnd = notes.reduce((m, n) => Math.max(m, n.startBeat + n.durationBeats), 4);
  const bars = Math.max(1, Math.ceil(lastEnd / 4));
  return writeMidiFile({
    bpm: safeBpm,
    ppq: 480,
    endTick: bars * 4 * 480,
    markers: [{ tick: 0, text: name }],
    tracks: [
      {
        name,
        channel: 0,
        program: 81, // Synth Lead
        notes: notes.map((n) => ({
          midi: n.midi,
          time: n.startBeat,
          duration: Math.max(0.0625, n.durationBeats),
          velocity: n.velocity,
        })),
      },
    ],
  });
}

/** Convert extracted riff notes into a 16-step (or 32-step) PolyPattern lane for Poly Seq. */
export function riffToPolyPattern(notes: readonly RiffNote[], bpm: number, name = 'HyperRiff'): PolyPattern {
  const lastEnd = notes.reduce((m, n) => Math.max(m, n.startBeat + n.durationBeats), 4);
  const stepCount = lastEnd > 4 ? 32 : 16;
  const steps = Array.from({ length: stepCount }, () => createStep({ on: false, midi: 60 }));
  for (const n of notes) {
    const idx = Math.round(n.startBeat * 4);
    if (idx < 0 || idx >= stepCount) continue;
    const prev = steps[idx];
    if (prev.on) {
      const merged = Array.from(new Set([...(prev.notes ?? [prev.midi]), n.midi])).sort((a, b) => a - b);
      steps[idx] = createStep({ ...prev, on: true, midi: merged[0], notes: merged });
    } else {
      steps[idx] = createStep({
        on: true,
        midi: n.midi,
        velocity: n.velocity,
        gate: Math.max(0.2, Math.min(2, n.durationBeats * 4)),
      });
    }
  }
  return createPattern({
    name,
    bpm: Math.max(30, Math.min(300, Math.round(bpm))),
    key: detectKeyFromNotes(notes),
    lanes: [
      createLane({
        name: 'Riff',
        length: stepCount,
        division: '1/16',
        midiChannel: 1,
        steps,
      }),
    ],
  });
}

/** Convert extracted riff notes into a ParsedMidiFile so it feeds straight into Style Maker! */
export function riffToParsedMidi(notes: readonly RiffNote[], bpm: number, name = 'HyperRiff'): ParsedMidiFile {
  const ppq = 480;
  const parsedNotes: ParsedMidiNote[] = notes.map((n) => ({
    trackIndex: 0,
    trackName: name,
    channel: 0,
    midi: Math.max(0, Math.min(127, Math.round(n.midi))),
    startTick: Math.round(n.startBeat * ppq),
    durationTicks: Math.max(1, Math.round(n.durationBeats * ppq)),
    timeBeats: n.startBeat,
    durationBeats: n.durationBeats,
    velocity: Math.max(0.05, Math.min(1, n.velocity)),
  }));
  const lastBeat = notes.reduce((m, n) => Math.max(m, n.startBeat + n.durationBeats), 4);
  const endBeats = Math.max(4, Math.ceil(lastBeat / 4) * 4);
  return {
    format: 1,
    ppq,
    bpm: Math.max(30, Math.min(300, Math.round(bpm))),
    timeSignature: [4, 4],
    tracks: [
      {
        index: 0,
        name,
        notes: parsedNotes,
        endTick: Math.round(endBeats * ppq),
        endBeats,
      },
    ],
  };
}
