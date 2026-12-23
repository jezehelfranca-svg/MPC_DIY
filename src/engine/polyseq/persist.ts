import { createLane, createPattern, createStep, polyId, LANE_DIVISIONS, type PolyLane, type PolyPattern, type PolyStep } from './types';

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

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
          return createStep({
            on: o.on === true,
            midi: num(o.midi, 60),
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
    const kind = isObj(l.target) && (l.target.kind === 'drum' || l.target.kind === 'patch') ? l.target.kind : 'synth';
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
      })
    );
  }
  return createPattern({
    id: typeof raw.id === 'string' ? raw.id.slice(0, 64) : undefined,
    name: typeof raw.name === 'string' ? raw.name.slice(0, 60) : undefined,
    bpm: num(raw.bpm, 100),
    seed: num(raw.seed, 1),
    lanes,
  });
}
