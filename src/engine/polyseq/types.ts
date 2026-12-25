/**
 * Poly Seq (Epic 7): rule-based polyrhythmic step lanes. No AI, everything is deterministic
 * given the pattern and its seed. Pure data and helpers so the engine is unit-testable.
 */
import type { LaneEvolve } from './evolve';
import type { ScaleDef, ScaleKey } from './scales';

export const MIN_LANE_STEPS = 1;
export const MAX_LANE_STEPS = 64;

/** Clock divisions: how many lane steps fit in one quarter-note beat. */
export const LANE_DIVISIONS = ['1/4', '1/8', '1/8T', '1/16', '1/16T', '1/32'] as const;
export type LaneDivision = (typeof LANE_DIVISIONS)[number];
export const DIVISION_STEPS_PER_BEAT: Record<LaneDivision, number> = {
  '1/4': 1,
  '1/8': 2,
  '1/8T': 3,
  '1/16': 4,
  '1/16T': 6,
  '1/32': 8,
};

export type LaneTargetKind = 'synth' | 'drum' | 'patch' | 'midi';
/** Where a lane plays: the project synth, a drum pad/kit voice, an `sd:*` sound-design patch, or an external MIDI port ('midi', silent internally). */
export interface LaneTarget {
  kind: LaneTargetKind;
  /** Pad id (drum), patch id such as `sd:warm-pad` (patch), or plugin id (synth). Unset = default. */
  id?: string;
}

/** Play only on loop `n` of `m` (1-based): `{ n: 2, m: 4 }` plays on the 2nd of every 4 loops. */
export interface LoopCondition {
  n: number;
  m: number;
}

export interface PolyStep {
  on: boolean;
  /** MIDI note number 0..127. */
  midi: number;
  /** 0.01..1 */
  velocity: number;
  /** Note length in lane steps, 0.05..8 (1 = a full step). */
  gate: number;
  /** 0..1 chance the step fires. */
  probability: number;
  /** Retriggers inside the step, 1..8 (1 = no ratchet). */
  ratchets: number;
  /** Slide into this note from the previous one (legato). */
  glide: boolean;
  /** Hold the previous note through this step instead of retriggering. */
  tie: boolean;
  loop?: LoopCondition;
}

/** Step-sequenced MIDI CC modulation for one lane. `null` = no change on that step. */
export interface CcLane {
  id: string;
  /** CC number 0..127. */
  cc: number;
  /** 0..127 per lane step. */
  values: (number | null)[];
}

export interface PolyLane {
  id: string;
  name: string;
  /** 1..64 */
  length: number;
  division: LaneDivision;
  /** 1..16 */
  midiChannel: number;
  target: LaneTarget;
  mute: boolean;
  solo: boolean;
  collapsed: boolean;
  steps: PolyStep[];
  ccLanes: CcLane[];
  /** Bounded auto-evolution settings (7.4). */
  evolve?: LaneEvolve;
}

export interface PolyPattern {
  id: string;
  name: string;
  bpm: number;
  /** Seed for probability rolls, so a take is repeatable. */
  seed: number;
  lanes: PolyLane[];
  /** Key and scale every pitch (including evolved ones) is quantized to. Default: chromatic. */
  key?: ScaleKey;
  /** User-defined scales, stored with the pattern. */
  customScales?: ScaleDef[];
  /** Master switch: false freezes lane evolution without stopping playback. Default true. */
  generative?: boolean;
}

export function clampInt(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.min(hi, Math.max(lo, Math.round(v)));
}
function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.min(hi, Math.max(lo, v));
}

export function createStep(partial: Partial<PolyStep> = {}): PolyStep {
  return normalizeStep({
    on: false,
    midi: 60,
    velocity: 0.8,
    gate: 0.9,
    probability: 1,
    ratchets: 1,
    glide: false,
    tie: false,
    ...partial,
  });
}

export function normalizeStep(s: PolyStep): PolyStep {
  const out: PolyStep = {
    on: !!s.on,
    midi: clampInt(s.midi, 0, 127),
    velocity: clamp(s.velocity, 0.01, 1),
    gate: clamp(s.gate, 0.05, 8),
    probability: clamp(s.probability, 0, 1),
    ratchets: clampInt(s.ratchets, 1, 8),
    glide: !!s.glide,
    tie: !!s.tie,
  };
  if (s.loop) {
    const m = clampInt(s.loop.m, 1, 16);
    out.loop = { n: clampInt(s.loop.n, 1, m), m };
  }
  return out;
}

let idCounter = 0;
export function polyId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

export function createLane(partial: Partial<PolyLane> = {}): PolyLane {
  const length = clampInt(partial.length ?? 16, MIN_LANE_STEPS, MAX_LANE_STEPS);
  const lane: PolyLane = {
    id: partial.id ?? polyId('lane'),
    name: partial.name ?? 'Lane',
    length,
    division: partial.division ?? '1/16',
    midiChannel: clampInt(partial.midiChannel ?? 1, 1, 16),
    target: partial.target ?? { kind: 'synth' },
    mute: !!partial.mute,
    solo: !!partial.solo,
    collapsed: !!partial.collapsed,
    steps: [],
    ccLanes: [],
    ...(partial.evolve ? { evolve: partial.evolve } : {}),
  };
  lane.steps = fitSteps(partial.steps ?? [], length);
  lane.ccLanes = (partial.ccLanes ?? []).map((c) => ({ ...c, values: fitCc(c.values, length) }));
  return lane;
}

function fitSteps(steps: PolyStep[], length: number): PolyStep[] {
  const out: PolyStep[] = [];
  for (let i = 0; i < length; i++) out.push(steps[i] ? normalizeStep(steps[i]) : createStep());
  return out;
}
function fitCc(values: (number | null)[], length: number): (number | null)[] {
  const out: (number | null)[] = [];
  for (let i = 0; i < length; i++) {
    const v = values[i];
    out.push(v == null ? null : clampInt(v, 0, 127));
  }
  return out;
}

/** Change a lane's length (1..64), keeping existing steps and padding new ones empty. */
export function setLaneLength(lane: PolyLane, length: number): PolyLane {
  const n = clampInt(length, MIN_LANE_STEPS, MAX_LANE_STEPS);
  return {
    ...lane,
    length: n,
    steps: fitSteps(lane.steps, n),
    ccLanes: lane.ccLanes.map((c) => ({ ...c, values: fitCc(c.values, n) })),
  };
}

export function createPattern(partial: Partial<PolyPattern> = {}): PolyPattern {
  return {
    id: partial.id ?? polyId('poly'),
    name: partial.name ?? 'Poly pattern',
    bpm: clamp(partial.bpm ?? 100, 30, 300),
    seed: (partial.seed ?? 1) >>> 0,
    lanes: partial.lanes ?? [],
    ...(partial.key ? { key: partial.key } : {}),
    ...(partial.customScales ? { customScales: partial.customScales } : {}),
    ...(partial.generative === false ? { generative: false } : {}),
  };
}

/** Lanes that make sound: if any lane is soloed only soloed lanes play; muted lanes never do. */
export function audibleLanes(lanes: PolyLane[]): PolyLane[] {
  const anySolo = lanes.some((l) => l.solo);
  return lanes.filter((l) => !l.mute && (!anySolo || l.solo));
}

/** Move a lane from one index to another (drag-to-reorder). */
export function reorderLane(lanes: PolyLane[], from: number, to: number): PolyLane[] {
  if (from === to || from < 0 || from >= lanes.length) return lanes;
  const dest = clampInt(to, 0, lanes.length - 1);
  const next = lanes.slice();
  const [moved] = next.splice(from, 1);
  next.splice(dest, 0, moved);
  return next;
}

/** Seconds per lane step at a tempo. */
export function laneStepSec(bpm: number, division: LaneDivision): number {
  return 60 / Math.max(1, bpm) / DIVISION_STEPS_PER_BEAT[division];
}

/** Loop (lane-wrap) counts after which all lanes realign: LCM of the lane durations in beats. */
export function realignSteps(lanes: PolyLane[]): number {
  // Express each lane's cycle in 1/24-beat ticks so all divisions are integers.
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  let l = 1;
  for (const lane of lanes) {
    const ticks = (lane.length * 24) / DIVISION_STEPS_PER_BEAT[lane.division];
    l = (l * ticks) / gcd(l, ticks);
  }
  return l / 24; // beats until every lane is back on step 1
}
