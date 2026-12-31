import { rollChance } from './rng';
import { quantizeMidi, stepInKey, type ScaleDef, type ScaleKey } from './scales';
import { clampInt, normalizeStep, stepNotes, type PolyLane, type PolyStep } from './types';

export type EvolveParam = 'pitch' | 'octave' | 'probability' | 'velocity' | 'gate' | 'ratchets' | 'glide' | 'cc';
export const EVOLVE_PARAMS: readonly EvolveParam[] = ['pitch', 'octave', 'probability', 'velocity', 'gate', 'ratchets', 'glide', 'cc'];

export interface Bounds {
  min: number;
  max: number;
}

/** Per-lane bounded evolution. Every parameter has its own switch and min/max, all off by default. */
export interface LaneEvolve {
  enabled: Record<EvolveParam, boolean>;
  /** pitch: MIDI note; octave: octave offset from the written note; probability/velocity: 0..1; gate: lane steps; ratchets: 1..8; cc: 0..127. */
  bounds: Record<Exclude<EvolveParam, 'glide'>, Bounds>;
  /** 0..1: chance each active step mutates, per parameter, each time an evolution cycle triggers. */
  amount: number;
  /** Mutate every N lane loops (1..16). Default 1 (every loop). */
  everyLoops?: number;
}

export function createEvolve(partial: Partial<LaneEvolve> = {}): LaneEvolve {
  const everyLoops = partial.everyLoops != null ? clampInt(partial.everyLoops, 1, 16) : undefined;
  return {
    enabled: {
      pitch: false, octave: false, probability: false, velocity: false,
      gate: false, ratchets: false, glide: false, cc: false,
      ...partial.enabled,
    },
    bounds: {
      pitch: { min: 36, max: 84 },
      octave: { min: -1, max: 1 },
      probability: { min: 0.4, max: 1 },
      velocity: { min: 0.4, max: 1 },
      gate: { min: 0.2, max: 1.5 },
      ratchets: { min: 1, max: 4 },
      cc: { min: 0, max: 127 },
      ...partial.bounds,
    },
    amount: Math.min(1, Math.max(0, partial.amount ?? 0.3)),
    ...(everyLoops && everyLoops > 1 ? { everyLoops } : {}),
  };
}

export function anyEvolve(e?: LaneEvolve): boolean {
  return !!e && EVOLVE_PARAMS.some((p) => e.enabled[p]);
}

export function evolveInterval(e?: LaneEvolve): number {
  return clampInt(e?.everyLoops ?? 1, 1, 16);
}

/** Fix min > max and out-of-range bounds. */
export function sanitizeBounds(b: Bounds, lo: number, hi: number): Bounds {
  const a = Math.min(hi, Math.max(lo, Number.isFinite(b.min) ? b.min : lo));
  const z = Math.min(hi, Math.max(lo, Number.isFinite(b.max) ? b.max : hi));
  return a <= z ? { min: a, max: z } : { min: z, max: a };
}

const clamp = (v: number, b: Bounds) => Math.min(b.max, Math.max(b.min, v));

/** Deterministic sequential random numbers for one lane cycle. */
function makeRng(seed: number, laneIndex: number, cycle: number): () => number {
  let n = 0;
  return () => rollChance((seed ^ 0x5bd1e995) >>> 0, laneIndex * 4099 + 7, cycle * 8191 + n++);
}

function clampPitchInKey(midi: number, pitchB: Bounds, key: ScaleKey, custom: readonly ScaleDef[]): number {
  let m = midi;
  while (m > pitchB.max && m - 12 >= pitchB.min) m -= 12;
  while (m < pitchB.min && m + 12 <= pitchB.max) m += 12;
  m = Math.min(pitchB.max, Math.max(pitchB.min, m));
  m = quantizeMidi(m, key, custom);
  if (m > pitchB.max) m = stepInKey(m, -1, key, custom);
  if (m < pitchB.min) m = stepInKey(m, 1, key, custom);
  return m;
}

/**
 * One evolution pass over a lane's active steps. Pure: returns new steps and cc values.
 * `base` is the written pattern (octave bounds are measured from it); `current` is the
 * evolved state being mutated. Pitches (including chord tones) always stay inside bounds and key.
 */
export function evolveLane(
  base: PolyLane,
  current: { steps: PolyStep[]; cc: (number | null)[][] },
  evolve: LaneEvolve,
  key: ScaleKey,
  custom: readonly ScaleDef[],
  seed: number,
  laneIndex: number,
  cycle: number
): { steps: PolyStep[]; cc: (number | null)[][] } {
  const rng = makeRng(seed, laneIndex, cycle);
  const en = evolve.enabled;
  const b = evolve.bounds;
  const pitchB = sanitizeBounds(b.pitch, 0, 127);
  const octB = sanitizeBounds(b.octave, -4, 4);
  const hit = () => rng() < evolve.amount;
  const steps = current.steps.map((cur, i) => {
    if (!cur.on) return cur;
    const written = base.steps[i] ?? cur;
    let s: PolyStep = { ...cur };
    const origNotes = stepNotes(cur);
    let rootMidi = cur.midi;

    if (en.pitch && hit()) {
      const dir = rng() < 0.5 ? -1 : 1;
      const deg = 1 + Math.floor(rng() * 2);
      rootMidi = stepInKey(rootMidi, dir * deg, key, custom);
    }
    if (en.octave && hit()) {
      const off = Math.round((rootMidi - quantizeMidi(written.midi, key, custom)) / 12) + (rng() < 0.5 ? -1 : 1);
      const clamped = Math.min(octB.max, Math.max(octB.min, off));
      rootMidi = quantizeMidi(written.midi, key, custom) + clamped * 12;
    }
    if (en.pitch || en.octave) {
      const nextRoot = clampPitchInKey(rootMidi, pitchB, key, custom);
      const delta = nextRoot - cur.midi;
      s.midi = nextRoot;
      if (origNotes.length > 1) {
        const shifted = Array.from(
          new Set(origNotes.map((n) => clampPitchInKey(n + delta, pitchB, key, custom)))
        ).sort((a, b) => a - b);
        s.midi = shifted[0];
        s.notes = shifted.length > 1 ? shifted : undefined;
      }
    }
    const nudge = (v: number, bd: Bounds, span: number) => clamp(v + (rng() - 0.5) * 2 * span, sanitizeBounds(bd, -1e9, 1e9));
    if (en.probability && hit()) s.probability = nudge(s.probability, sanitizeBounds(b.probability, 0, 1), 0.25);
    if (en.velocity && hit()) s.velocity = nudge(s.velocity, sanitizeBounds(b.velocity, 0.01, 1), 0.2);
    if (en.gate && hit()) s.gate = nudge(s.gate, sanitizeBounds(b.gate, 0.05, 8), 0.3);
    if (en.ratchets && hit()) {
      const rb = sanitizeBounds(b.ratchets, 1, 8);
      s.ratchets = clampInt(s.ratchets + (rng() < 0.5 ? -1 : 1), rb.min, rb.max);
    }
    if (en.glide && hit()) s.glide = !s.glide;
    return normalizeStep(s);
  });
  const cc = current.cc.map((vals) =>
    vals.map((v) => {
      if (!en.cc || v == null || !hit()) return v;
      const cb = sanitizeBounds(b.cc, 0, 127);
      return clampInt(clamp(v + (rng() - 0.5) * 40, cb), 0, 127);
    })
  );
  return { steps, cc };
}
