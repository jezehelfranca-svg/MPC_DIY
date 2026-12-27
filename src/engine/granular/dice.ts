import {
  type CrtePatch,
  type EngineLocks,
  GRAINS_BOUNDS,
  type GrainsParams,
  type ParamBound,
  type PlayMode,
  SYNTH_BOUNDS,
  type SynthParams,
} from './types';

export const MODES: PlayMode[] = ['swarm', 'walk', 'chop', 'drift'];
export const MUSICAL_PITCHES = [-12, -7, -5, 0, 0, 0, 5, 7, 12];

function rollBound(bound: ParamBound, rng: () => number): number {
  const r = rng();
  if (bound.curve === 'exp' && bound.safeMin > 0) {
    const logMin = Math.log(bound.safeMin);
    const logMax = Math.log(bound.safeMax);
    return Math.exp(logMin + r * (logMax - logMin));
  }
  return bound.safeMin + r * (bound.safeMax - bound.safeMin);
}

export function createDefaultPatch(): CrtePatch {
  return {
    mode: 'swarm',
    blend: 0.45,
    grains: {
      size: 0.11,
      density: 14,
      position: 0.25,
      spread: 0.18,
      pitch: 0,
      cutoff: 4200,
    },
    synth: {
      detune: 12,
      subLevel: 0.3,
      attack: 0.08,
      release: 0.65,
      cutoff: 2800,
      drive: 0.15,
    },
  };
}

export function rollCrtePatch(
  current: CrtePatch,
  locks: EngineLocks,
  rng: () => number = Math.random,
): CrtePatch {
  const nextGrains: GrainsParams = locks.grains
    ? { ...current.grains }
    : {
        size: rollBound(GRAINS_BOUNDS.size, rng),
        density: rollBound(GRAINS_BOUNDS.density, rng),
        position: rollBound(GRAINS_BOUNDS.position, rng),
        spread: rollBound(GRAINS_BOUNDS.spread, rng),
        pitch: MUSICAL_PITCHES[Math.floor(rng() * MUSICAL_PITCHES.length)],
        cutoff: rollBound(GRAINS_BOUNDS.cutoff, rng),
      };

  const nextSynth: SynthParams = locks.synth
    ? { ...current.synth }
    : {
        detune: rollBound(SYNTH_BOUNDS.detune, rng),
        subLevel: rollBound(SYNTH_BOUNDS.subLevel, rng),
        attack: rollBound(SYNTH_BOUNDS.attack, rng),
        release: rollBound(SYNTH_BOUNDS.release, rng),
        cutoff: rollBound(SYNTH_BOUNDS.cutoff, rng),
        drive: rollBound(SYNTH_BOUNDS.drive, rng),
      };

  const nextMode = locks.map
    ? current.mode
    : MODES[Math.floor(rng() * MODES.length)];

  const nextBlend =
    locks.grains && locks.synth
      ? current.blend
      : 0.2 + rng() * 0.6; // keep both engines audible

  return {
    mode: nextMode,
    blend: nextBlend,
    grains: nextGrains,
    synth: nextSynth,
  };
}
