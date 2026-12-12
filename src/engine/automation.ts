/**
 * PR 09 — Tick-stamped Automation Lanes & Absolute-Encoder Knob Pickup Engine.
 *
 * - Automation modes: 'off' | 'read' | 'touch'.
 * - Restores exact interpolated (or stepped for mute) values on any timeline seek.
 * - Knob pickup prevents sudden parameter jumps when switching controller knob pages
 *   (Perform / Mixer / Synth / Sampler / Harmony) by waiting until physical value crosses
 *   the stored parameter value, reporting pickup direction ('up' | 'down' | 'matched').
 */
import { createUniqueId } from './sequencerLogic';

export type AutomationMode = 'off' | 'read' | 'touch';

export type AutomationLaneKind = 'continuous' | 'step';

export interface AutomationPoint {
  id: string;
  /** Timeline tick (480 PPQ). */
  tick: number;
  /** Normalized or native parameter value. */
  value: number;
}

export interface AutomationLane {
  id: string;
  /** Stable target key, e.g. 'fx:lpf', 'track:trk-chords:gain', 'track:trk-drums:mute', 'synth:cutoff'. */
  target: string;
  label: string;
  kind: AutomationLaneKind;
  min: number;
  max: number;
  enabled: boolean;
  /** Sorted ascending by tick. */
  points: AutomationPoint[];
}

export function createAutomationLane(spec: {
  target: string;
  label: string;
  kind?: AutomationLaneKind;
  min?: number;
  max?: number;
  points?: AutomationPoint[];
}): AutomationLane {
  return {
    id: createUniqueId('auto'),
    target: spec.target,
    label: spec.label,
    kind: spec.kind ?? 'continuous',
    min: spec.min ?? 0,
    max: spec.max ?? 1,
    enabled: true,
    points: [...(spec.points ?? [])].sort((a, b) => a.tick - b.tick),
  };
}

/**
 * Record a tick-stamped automation point in Touch mode.
 * Replaces any existing point at the exact same tick and keeps points sorted.
 */
export function recordAutomationPoint(
  lanes: AutomationLane[],
  spec: {
    target: string;
    label: string;
    tick: number;
    value: number;
    kind?: AutomationLaneKind;
    min?: number;
    max?: number;
  }
): AutomationLane[] {
  const safeTick = Math.max(0, Math.round(spec.tick));
  const min = spec.min ?? 0;
  const max = spec.max ?? 1;
  const clamped = Math.max(min, Math.min(max, spec.value));

  const idx = lanes.findIndex((l) => l.target === spec.target);
  if (idx < 0) {
    return [
      ...lanes,
      createAutomationLane({
        target: spec.target,
        label: spec.label,
        kind: spec.kind,
        min,
        max,
        points: [{ id: createUniqueId('pt'), tick: safeTick, value: clamped }],
      }),
    ];
  }

  return lanes.map((lane, i) => {
    if (i !== idx) return lane;
    const filtered = lane.points.filter((p) => p.tick !== safeTick);
    const nextPoints = [...filtered, { id: createUniqueId('pt'), tick: safeTick, value: clamped }].sort(
      (a, b) => a.tick - b.tick
    );
    return { ...lane, enabled: true, points: nextPoints };
  });
}

/**
 * Evaluate a single automation lane at any timeline tick (used for live playback,
 * timeline seek restoration, and offline WAV stem rendering).
 */
export function evaluateAutomationAtTick(
  lane: AutomationLane,
  tick: number,
  fallbackValue: number
): number {
  if (!lane.enabled || lane.points.length === 0) return fallbackValue;
  const pts = lane.points;
  if (tick <= pts[0].tick) return pts[0].value;
  if (tick >= pts[pts.length - 1].tick) return pts[pts.length - 1].value;

  // Binary search for surrounding points [left, right]
  let lo = 0;
  let hi = pts.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].tick <= tick) lo = mid;
    else hi = mid;
  }

  const a = pts[lo];
  const b = pts[hi];
  if (lane.kind === 'step' || b.tick === a.tick) {
    return a.value;
  }
  const t = (tick - a.tick) / (b.tick - a.tick);
  return a.value + (b.value - a.value) * t;
}

/**
 * Evaluate all enabled automation lanes at a given tick (e.g. after seeking).
 */
export function evaluateAllAutomationAtTick(
  lanes: AutomationLane[],
  tick: number,
  fallbacks: Record<string, number> = {}
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const lane of lanes) {
    if (!lane.enabled || lane.points.length === 0) continue;
    out[lane.target] = evaluateAutomationAtTick(lane, tick, fallbacks[lane.target] ?? lane.min);
  }
  return out;
}

export function clearAutomationLane(lanes: AutomationLane[], target: string): AutomationLane[] {
  return lanes.filter((l) => l.target !== target);
}

// ---------------------------------------------------------------------------
// Knob Page Pickup / Takeover State Machine (Absolute Encoders)
// ---------------------------------------------------------------------------

export type KnobPageId = 'pad' | 'synth' | 'fx' | 'perform' | 'mixer' | 'harmony';

export type PickupDirection = 'matched' | 'up' | 'down';

export interface KnobPickupSlotState {
  pickedUp: boolean;
  lastPhysicalNorm: number | null;
  storedNorm: number;
  direction: PickupDirection;
}

export interface KnobPickupState {
  page: KnobPageId;
  slots: Record<string, KnobPickupSlotState>;
}

const PICKUP_TOLERANCE = 0.03;

export function createKnobPickupState(page: KnobPageId): KnobPickupState {
  return { page, slots: {} };
}

/**
 * Reset pickup locks when switching to a new knob page so turning a physical encoder
 * never causes a sudden parameter jump until it crosses the stored value.
 */
export function switchKnobPage(
  _prev: KnobPickupState,
  nextPage: KnobPageId,
  storedNorms: Record<string, number>
): KnobPickupState {
  const slots: Record<string, KnobPickupSlotState> = {};
  for (const [paramId, storedNorm] of Object.entries(storedNorms)) {
    slots[paramId] = {
      pickedUp: false,
      lastPhysicalNorm: null,
      storedNorm: Math.max(0, Math.min(1, storedNorm)),
      direction: 'matched',
    };
  }
  return { page: nextPage, slots };
}

/**
 * Process an incoming physical knob value (0..1) against the stored parameter value (0..1).
 *
 * - In `'immediate'` mode: always applies `physicalNorm` immediately.
 * - In `'pickup'` mode: waits until `physicalNorm` either lands within tolerance of
 *   `storedNorm` OR crosses `storedNorm` between `lastPhysicalNorm` and `physicalNorm`.
 */
export function processKnobPickup(params: {
  state: KnobPickupState;
  paramId: string;
  physicalNorm: number;
  storedNorm: number;
  mode: 'immediate' | 'pickup';
}): {
  nextState: KnobPickupState;
  applied: boolean;
  valueNorm: number;
  direction: PickupDirection;
} {
  const { state, paramId, mode } = params;
  const physical = Math.max(0, Math.min(1, params.physicalNorm));
  const stored = Math.max(0, Math.min(1, params.storedNorm));

  if (mode === 'immediate') {
    return {
      nextState: {
        ...state,
        slots: {
          ...state.slots,
          [paramId]: {
            pickedUp: true,
            lastPhysicalNorm: physical,
            storedNorm: physical,
            direction: 'matched',
          },
        },
      },
      applied: true,
      valueNorm: physical,
      direction: 'matched',
    };
  }

  const prev = state.slots[paramId] ?? {
    pickedUp: false,
    lastPhysicalNorm: null,
    storedNorm: stored,
    direction: 'matched' as PickupDirection,
  };

  if (prev.pickedUp) {
    return {
      nextState: {
        ...state,
        slots: {
          ...state.slots,
          [paramId]: {
            pickedUp: true,
            lastPhysicalNorm: physical,
            storedNorm: physical,
            direction: 'matched',
          },
        },
      },
      applied: true,
      valueNorm: physical,
      direction: 'matched',
    };
  }

  const withinTolerance = Math.abs(physical - stored) <= PICKUP_TOLERANCE;
  const crossed =
    prev.lastPhysicalNorm !== null &&
    ((prev.lastPhysicalNorm < stored && physical >= stored) ||
      (prev.lastPhysicalNorm > stored && physical <= stored));

  if (withinTolerance || crossed) {
    return {
      nextState: {
        ...state,
        slots: {
          ...state.slots,
          [paramId]: {
            pickedUp: true,
            lastPhysicalNorm: physical,
            storedNorm: physical,
            direction: 'matched',
          },
        },
      },
      applied: true,
      valueNorm: physical,
      direction: 'matched',
    };
  }

  const direction: PickupDirection = physical < stored ? 'up' : 'down';
  return {
    nextState: {
      ...state,
      slots: {
        ...state.slots,
        [paramId]: {
          pickedUp: false,
          lastPhysicalNorm: physical,
          storedNorm: stored,
          direction,
        },
      },
    },
    applied: false,
    valueNorm: stored,
    direction,
  };
}
