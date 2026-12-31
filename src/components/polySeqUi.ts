import { sanitizeBounds, createEvolve, type Bounds, type EvolveParam, type LaneEvolve } from '../engine/polyseq/evolve';
import { DEFAULT_KEY, quantizeMidi, sanitizeIntervals, stepInKey, type ScaleKey } from '../engine/polyseq/scales';
import { clampInt, polyId, type PolyPattern } from '../engine/polyseq/types';

export type BoundedParam = Exclude<EvolveParam, 'glide'>;

export const EVOLVE_RANGES: Record<BoundedParam, { lo: number; hi: number; step: number; label: string }> = {
  pitch: { lo: 0, hi: 127, step: 1, label: 'Pitch (MIDI note)' },
  octave: { lo: -4, hi: 4, step: 1, label: 'Octave' },
  probability: { lo: 0, hi: 1, step: 0.05, label: 'Probability' },
  velocity: { lo: 0.01, hi: 1, step: 0.05, label: 'Velocity' },
  gate: { lo: 0.05, hi: 8, step: 0.05, label: 'Gate' },
  ratchets: { lo: 1, hi: 8, step: 1, label: 'Ratchets' },
  cc: { lo: 0, hi: 127, step: 1, label: 'CC value' },
};

export const keyOf = (p: PolyPattern): ScaleKey => p.key ?? DEFAULT_KEY;

/** Snap a note to the pattern's key. */
export function snapToPatternKey(p: PolyPattern, midi: number): number {
  return quantizeMidi(midi, keyOf(p), p.customScales ?? []);
}

/** Build an in-key diatonic triad (3 notes) or 7th chord (4 notes) above `rootMidi`. */
export function buildScaleChord(p: PolyPattern, rootMidi: number, voices: 3 | 4): number[] {
  const key = keyOf(p);
  const custom = p.customScales ?? [];
  const root = quantizeMidi(rootMidi, key, custom);
  // In chromatic scale, build a minor triad/7th; in any named/custom scale, stack scale thirds (+2, +4, +6 degrees)
  if (key.scaleId === 'chromatic') {
    const offsets = voices === 4 ? [0, 3, 7, 10] : [0, 3, 7];
    return offsets.map((o) => clampInt(root + o, 0, 127));
  }
  const degrees = voices === 4 ? [0, 2, 4, 6] : [0, 2, 4];
  return Array.from(new Set(degrees.map((d) => stepInKey(root, d, key, custom)))).sort((a, b) => a - b);
}

/** Generative is ON unless explicitly false. */
export const isGenerative = (p: PolyPattern) => p.generative !== false;

export function withGenerative(p: PolyPattern, on: boolean): PolyPattern {
  const { generative: _drop, ...rest } = p;
  return on ? rest : { ...rest, generative: false };
}

export function toggleInterval(intervals: number[], i: number): number[] {
  if (i === 0) return sanitizeIntervals(intervals);
  return sanitizeIntervals(intervals.includes(i) ? intervals.filter((v) => v !== i) : [...intervals, i]);
}

export function withSavedScale(p: PolyPattern, name: string, intervals: number[]): PolyPattern {
  const id = polyId('scale');
  const scale = { id, name: name.trim() || 'Custom scale', intervals: sanitizeIntervals(intervals) };
  return { ...p, customScales: [...(p.customScales ?? []), scale], key: { ...keyOf(p), scaleId: id } };
}

export function withDeletedScale(p: PolyPattern, id: string): PolyPattern {
  const customScales = (p.customScales ?? []).filter((s) => s.id !== id);
  const key = keyOf(p).scaleId === id ? { ...keyOf(p), scaleId: 'chromatic' } : p.key;
  return { ...p, customScales, ...(key ? { key } : {}) };
}

export function withBound(e: LaneEvolve | undefined, param: BoundedParam, edge: 'min' | 'max', value: number): LaneEvolve {
  const ev = e ?? createEvolve();
  const r = EVOLVE_RANGES[param];
  const b: Bounds = { ...ev.bounds[param], [edge]: Number.isFinite(value) ? value : r[edge === 'min' ? 'lo' : 'hi'] };
  // keep the edge being edited authoritative: push the other edge instead of swapping
  const clamped = Math.min(r.hi, Math.max(r.lo, b[edge]));
  const other = edge === 'min' ? Math.max(b.max, clamped) : Math.min(b.min, clamped);
  const next = edge === 'min' ? { min: clamped, max: other } : { min: other, max: clamped };
  return { ...ev, bounds: { ...ev.bounds, [param]: sanitizeBounds(next, r.lo, r.hi) } };
}

export function withSwitch(e: LaneEvolve | undefined, param: EvolveParam, on: boolean): LaneEvolve {
  const ev = e ?? createEvolve();
  return { ...ev, enabled: { ...ev.enabled, [param]: on } };
}

export function withAmount(e: LaneEvolve | undefined, pct: number): LaneEvolve {
  const ev = e ?? createEvolve();
  return { ...ev, amount: Math.min(1, Math.max(0, pct / 100)) };
}

export function withEveryLoops(e: LaneEvolve | undefined, loops: number): LaneEvolve {
  const ev = e ?? createEvolve();
  const n = clampInt(loops, 1, 16);
  const { everyLoops: _drop, ...rest } = ev;
  return n > 1 ? { ...rest, everyLoops: n } : rest;
}
