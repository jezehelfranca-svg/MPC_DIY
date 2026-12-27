export type PlayMode = 'swarm' | 'walk' | 'chop' | 'drift';

export interface ParamBound {
  min: number;      // full hardware range min
  max: number;      // full hardware range max
  safeMin: number;  // musical sweet-spot min (used by Dice)
  safeMax: number;  // musical sweet-spot max (used by Dice)
  curve?: 'linear' | 'exp';
  unit?: string;
}

export interface GrainsParams {
  size: number;      // seconds (0.02 - 0.35)
  density: number;   // grains per second (4 - 36)
  position: number;  // 0 - 1 inside sample
  spread: number;    // 0 - 1 position jitter
  pitch: number;     // semitones (-12 to +12)
  cutoff: number;    // Hz (200 - 14000)
}

export interface SynthParams {
  detune: number;    // cents (0 - 35)
  subLevel: number;  // 0 - 1
  attack: number;    // seconds (0.005 - 1.5)
  release: number;   // seconds (0.05 - 2.5)
  cutoff: number;    // Hz (250 - 12000)
  drive: number;     // 0 - 1
}

export interface CrtePatch {
  mode: PlayMode;
  blend: number; // 0 = 100% Grains, 1 = 100% Synth
  grains: GrainsParams;
  synth: SynthParams;
}

export interface EngineLocks {
  grains: boolean;
  synth: boolean;
  map: boolean;
}

export interface SampleCell {
  id: string;
  name: string;
  buffer: AudioBuffer;
  x: number;          // 0..1 (normalized brightness / spectral centroid)
  y: number;          // 0..1 (normalized energy / percussiveness)
  color: string;
  wave?: PeriodicWave;
}

export const GRAINS_BOUNDS: Record<keyof GrainsParams, ParamBound> = {
  size:     { min: 0.015, max: 0.4,   safeMin: 0.045, safeMax: 0.22,  curve: 'exp',    unit: 's' },
  density:  { min: 2,     max: 40,    safeMin: 8,     safeMax: 24,    curve: 'linear', unit: '/s' },
  position: { min: 0,     max: 1,     safeMin: 0.1,   safeMax: 0.8,   curve: 'linear' },
  spread:   { min: 0,     max: 1,     safeMin: 0.05,  safeMax: 0.45,  curve: 'linear' },
  pitch:    { min: -12,   max: 12,    safeMin: -5,    safeMax: 7,     curve: 'linear', unit: 'st' },
  cutoff:   { min: 200,   max: 16000, safeMin: 900,   safeMax: 9500,  curve: 'exp',    unit: 'Hz' },
};

export const SYNTH_BOUNDS: Record<keyof SynthParams, ParamBound> = {
  detune:   { min: 0,     max: 50,    safeMin: 4,     safeMax: 22,    curve: 'linear', unit: 'ct' },
  subLevel: { min: 0,     max: 1,     safeMin: 0.1,   safeMax: 0.55,  curve: 'linear' },
  attack:   { min: 0.005, max: 2.0,   safeMin: 0.015, safeMax: 0.45,  curve: 'exp',    unit: 's' },
  release:  { min: 0.05,  max: 3.0,   safeMin: 0.2,   safeMax: 1.4,   curve: 'exp',    unit: 's' },
  cutoff:   { min: 200,   max: 14000, safeMin: 600,   safeMax: 7500,  curve: 'exp',    unit: 'Hz' },
  drive:    { min: 0,     max: 1,     safeMin: 0.05,  safeMax: 0.4,   curve: 'linear' },
};

export const PLAY_MODE_META: Readonly<
  Record<PlayMode, { label: string; short: string; description: string }>
> = {
  swarm: { label: 'Swarm', short: 'SWM', description: 'Overlapping stochastic cloud around position' },
  walk:  { label: 'Walk',  short: 'WLK', description: 'Continuous smooth cursor sweeping the sample' },
  chop:  { label: 'Chop',  short: 'CHP', description: 'Rhythmic slice jumping across 16 quantized slices' },
  drift: { label: 'Drift', short: 'DRF', description: 'Slow ambient texture with gentle reverse drift' },
};

export function clampParam(value: number, bound: ParamBound): number {
  return Math.min(bound.max, Math.max(bound.min, value));
}

/** Maps a parameter value into normalized [0, 1] slider space honoring linear/exp curves. */
export function paramToSlider(value: number, bound: ParamBound): number {
  const v = clampParam(value, bound);
  if (bound.curve === 'exp' && bound.min > 0) {
    const logMin = Math.log(bound.min);
    const logMax = Math.log(bound.max);
    return (Math.log(v) - logMin) / Math.max(1e-9, logMax - logMin);
  }
  return (v - bound.min) / Math.max(1e-9, bound.max - bound.min);
}

/** Maps normalized [0, 1] slider space back into physical parameter units. */
export function sliderToParam(norm: number, bound: ParamBound): number {
  const t = Math.min(1, Math.max(0, norm));
  if (bound.curve === 'exp' && bound.min > 0) {
    const logMin = Math.log(bound.min);
    const logMax = Math.log(bound.max);
    return Math.exp(logMin + t * (logMax - logMin));
  }
  return bound.min + t * (bound.max - bound.min);
}
