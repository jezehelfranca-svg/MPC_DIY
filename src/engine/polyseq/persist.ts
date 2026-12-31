import { createBank, FAMILY_LETTERS, MAX_SNAPSHOTS_PER_FAMILY, type PolyBank, type PolyFamily, type PolySnapshot } from './bank';
import { createEvolve, EVOLVE_PARAMS, sanitizeBounds, type LaneEvolve } from './evolve';
import { BUILTIN_SCALES, sanitizeIntervals, type ScaleDef } from './scales';
import { createLane, createPattern, createStep, polyId, LANE_DIVISIONS, type PolyLane, type PolyPattern, type PolyStep } from './types';

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

function sanitizeEvolve(raw: unknown): LaneEvolve | undefined {
  if (!isObj(raw)) return undefined;
  const base = createEvolve();
  const enabled = { ...base.enabled };
  const rawEn = isObj(raw.enabled) ? raw.enabled : {};
  for (const p of EVOLVE_PARAMS) enabled[p] = rawEn[p] === true;
  const range: Record<string, [number, number]> = {
    pitch: [0, 127], octave: [-4, 4], probability: [0, 1], velocity: [0.01, 1], gate: [0.05, 8], ratchets: [1, 8], cc: [0, 127],
  };
  const bounds = { ...base.bounds };
  const rawB = isObj(raw.bounds) ? raw.bounds : {};
  for (const k of Object.keys(range) as (keyof typeof bounds)[]) {
    const b = rawB[k];
    if (isObj(b)) bounds[k] = sanitizeBounds({ min: num(b.min, bounds[k].min), max: num(b.max, bounds[k].max) }, range[k][0], range[k][1]);
  }
  return createEvolve({
    enabled,
    bounds,
    amount: num(raw.amount, 0.3),
    ...(raw.everyLoops != null ? { everyLoops: num(raw.everyLoops, 1) } : {}),
  });
}

/** Rebuild a PolyPattern from untrusted saved JSON; returns undefined when nothing usable is there. */
export function sanitizePolyPattern(raw: unknown): PolyPattern | undefined {
  if (!isObj(raw) || !Array.isArray(raw.lanes)) return undefined;
  const lanes: PolyLane[] = [];
  for (const l of raw.lanes.slice(0, 32)) {
    if (!isObj(l)) continue;
    const steps: PolyStep[] = Array.isArray(l.steps)
      ? l.steps.slice(0, 64).map((s) => {
          const o = isObj(s) ? s : {};
          const loop = isObj(o.loop) ? { n: num(o.loop.n, 1), m: num(o.loop.m, 1) } : undefined;
          const notes = Array.isArray(o.notes)
            ? o.notes.slice(0, 8).filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
            : undefined;
          return createStep({
            on: o.on === true,
            midi: num(o.midi, 60),
            ...(notes && notes.length > 1 ? { notes } : {}),
            velocity: num(o.velocity, 0.8),
            gate: num(o.gate, 0.9),
            probability: num(o.probability, 1),
            ratchets: num(o.ratchets, 1),
            glide: o.glide === true,
            tie: o.tie === true,
            ...(loop ? { loop } : {}),
          });
        })
      : [];
    const division = LANE_DIVISIONS.find((d) => d === l.division) ?? '1/16';
    const kind = isObj(l.target) && (l.target.kind === 'drum' || l.target.kind === 'patch' || l.target.kind === 'midi') ? l.target.kind : 'synth';
    const id = isObj(l.target) && typeof l.target.id === 'string' ? l.target.id.slice(0, 80) : undefined;
    const ccLanes = Array.isArray(l.ccLanes)
      ? l.ccLanes.slice(0, 16).filter(isObj).map((c) => ({
          id: typeof c.id === 'string' ? c.id.slice(0, 64) : polyId('cc'),
          cc: num(c.cc, 74),
          values: Array.isArray(c.values) ? c.values.slice(0, 64).map((v) => (typeof v === 'number' ? v : null)) : [],
        }))
      : [];
    lanes.push(
      createLane({
        id: typeof l.id === 'string' ? l.id.slice(0, 64) : undefined,
        name: typeof l.name === 'string' ? l.name.slice(0, 40) : 'Lane',
        length: num(l.length, steps.length || 16),
        division,
        midiChannel: num(l.midiChannel, 1),
        target: { kind, ...(id ? { id } : {}) },
        mute: l.mute === true,
        solo: l.solo === true,
        collapsed: l.collapsed === true,
        steps,
        ccLanes,
        ...(sanitizeEvolve(l.evolve) ? { evolve: sanitizeEvolve(l.evolve) } : {}),
      })
    );
  }
  const customScales: ScaleDef[] = Array.isArray(raw.customScales)
    ? raw.customScales.slice(0, 32).filter(isObj).map((c, i) => ({
        id: typeof c.id === 'string' ? c.id.slice(0, 64) : `custom-${i}`,
        name: typeof c.name === 'string' ? c.name.slice(0, 40) : 'Custom',
        intervals: sanitizeIntervals(c.intervals),
      }))
    : [];
  const rawKey = isObj(raw.key) ? raw.key : undefined;
  const scaleId = rawKey && typeof rawKey.scaleId === 'string' ? rawKey.scaleId : 'chromatic';
  const knownScale = BUILTIN_SCALES.some((b) => b.id === scaleId) || customScales.some((c) => c.id === scaleId);
  return createPattern({
    id: typeof raw.id === 'string' ? raw.id.slice(0, 64) : undefined,
    name: typeof raw.name === 'string' ? raw.name.slice(0, 60) : undefined,
    bpm: num(raw.bpm, 100),
    seed: num(raw.seed, 1),
    lanes,
    ...(rawKey ? { key: { root: ((Math.round(num(rawKey.root, 0)) % 12) + 12) % 12, scaleId: knownScale ? scaleId : 'chromatic' } } : {}),
    ...(customScales.length > 0 ? { customScales } : {}),
    ...(raw.generative === false ? { generative: false } : {}),
  });
}

/** Rebuild a PolyBank from untrusted saved JSON. A bare legacy pattern becomes family A. */
export function sanitizePolyBank(raw: unknown, legacyPattern?: unknown): PolyBank | undefined {
  if (isObj(raw) && Array.isArray(raw.families)) {
    const seen = new Set<string>();
    const families: PolyFamily[] = [];
    for (const f of raw.families.slice(0, 26)) {
      if (!isObj(f)) continue;
      const letter = typeof f.letter === 'string' ? f.letter.toUpperCase() : '';
      if (!FAMILY_LETTERS.includes(letter) || seen.has(letter)) continue;
      const pattern = sanitizePolyPattern(f.pattern);
      if (!pattern) continue;
      seen.add(letter);
      const snapshots: PolySnapshot[] = Array.isArray(f.snapshots)
        ? f.snapshots.slice(0, MAX_SNAPSHOTS_PER_FAMILY).filter(isObj).flatMap((s, i) => {
            const lanes = sanitizePolyPattern({ lanes: s.lanes })?.lanes;
            if (!lanes) return [];
            return [{
              id: typeof s.id === 'string' ? s.id.slice(0, 64) : polyId('snap'),
              name: typeof s.name === 'string' ? s.name.slice(0, 40) : `${letter}${i + 1}`,
              lanes,
              seed: num(s.seed, pattern.seed),
            }];
          })
        : [];
      families.push({ id: typeof f.id === 'string' ? f.id.slice(0, 64) : polyId('fam'), letter, pattern, snapshots });
    }
    if (families.length === 0) return undefined;
    families.sort((a, b) => a.letter.localeCompare(b.letter));
    const has = (id: unknown) => typeof id === 'string' && families.some((f) => f.id === id);
    return {
      families,
      playId: has(raw.playId) ? (raw.playId as string) : families[0].id,
      editId: has(raw.editId) ? (raw.editId as string) : families[0].id,
    };
  }
  const legacy = sanitizePolyPattern(legacyPattern);
  return legacy ? createBank(legacy) : undefined;
}
