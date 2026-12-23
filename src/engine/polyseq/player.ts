import { audibleLanes, laneStepSec, type PolyLane, type PolyPattern } from './types';

export type PolyEvent =
  | {
      type: 'note';
      laneId: string;
      time: number;
      midi: number;
      velocity: number;
      durationSec: number;
      glide: boolean;
      channel: number;
      step: number;
      target: PolyLane['target'];
    }
  | { type: 'cc'; laneId: string; time: number; cc: number; value: number; channel: number; step: number };

export interface LaneClock {
  /** Next step index (0-based) to schedule. */
  step: number;
  /** Audio time of that step. */
  time: number;
  /** How many times the lane has wrapped; drives loop N-of-M conditions. */
  loopCount: number;
}
export interface PlayerState {
  clocks: Record<string, LaneClock>;
  startTime: number;
}

export function createPlayerState(startTime: number): PlayerState {
  return { clocks: {}, startTime };
}

/** Deterministic 0..1 roll for (seed, lane, absolute step), so probability repeats per take. */
export function rollChance(seed: number, laneIndex: number, absStep: number): number {
  let t = (seed ^ Math.imul(laneIndex + 1, 0x9e3779b1) ^ Math.imul(absStep + 1, 0x85ebca6b)) >>> 0;
  t = (t + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Length in lane steps a note sounds: its gate, plus every directly following tie step. */
function noteSteps(lane: PolyLane, i: number): number {
  const s = lane.steps[i];
  let total = s.gate;
  let k = 1;
  while (k < lane.length) {
    const nxt = lane.steps[(i + k) % lane.length];
    if (!nxt.tie) break;
    total = k + nxt.gate;
    k += 1;
  }
  return total;
}

/**
 * Collect every event whose time falls before `windowEnd`, advancing each audible lane's own
 * clock. Lanes of different length or division drift against each other automatically.
 * Muted lanes still advance so they stay in phase when unmuted. Pure: call once per timer tick.
 */
export function collectEvents(
  state: PlayerState,
  pattern: PolyPattern,
  windowEnd: number,
  maxStepsPerLane = 256
): PolyEvent[] {
  const events: PolyEvent[] = [];
  const known = Object.values(state.clocks).map((c) => c.time);
  const frontier = known.length > 0 ? Math.max(state.startTime, Math.min(...known)) : undefined;
  const audible = new Set(audibleLanes(pattern.lanes).map((l) => l.id));
  pattern.lanes.forEach((lane, laneIndex) => {
    const stepSec = laneStepSec(pattern.bpm, lane.division);
    let clock = state.clocks[lane.id];
    if (!clock) {
      // A lane added while playing joins at the scheduling frontier instead of replaying elapsed steps.
      const time = frontier ?? state.startTime;
      clock = state.clocks[lane.id] = { step: 0, time, loopCount: 0 };
    }
    let guard = 0;
    while (clock.time < windowEnd && guard++ < maxStepsPerLane) {
      if (clock.step >= lane.length) clock.step = 0;
      const idx = clock.step;
      const s = lane.steps[idx];
      const abs = clock.loopCount * lane.length + idx;
      if (audible.has(lane.id) && s) {
        for (const cc of lane.ccLanes) {
          const v = cc.values[idx];
          if (v != null) {
            events.push({ type: 'cc', laneId: lane.id, time: clock.time, cc: cc.cc, value: v, channel: lane.midiChannel, step: idx });
          }
        }
        const prevTied = s.tie && lane.steps[(idx - 1 + lane.length) % lane.length]?.on;
        const loopOk = !s.loop || clock.loopCount % s.loop.m === s.loop.n - 1;
        if (s.on && !prevTied && loopOk && rollChance(pattern.seed, laneIndex, abs) < s.probability) {
          const total = noteSteps(lane, idx) * stepSec;
          const hits = s.ratchets;
          const hitSec = stepSec / hits;
          for (let r = 0; r < hits; r++) {
            events.push({
              type: 'note',
              laneId: lane.id,
              time: clock.time + r * hitSec,
              midi: s.midi,
              velocity: s.velocity,
              durationSec: hits > 1 ? Math.min(hitSec * s.gate, hitSec) : total,
              glide: s.glide && r === 0,
              channel: lane.midiChannel,
              step: idx,
              target: lane.target,
            });
          }
        }
      }
      clock.time += stepSec;
      clock.step += 1;
      if (clock.step >= lane.length) {
        clock.step = 0;
        clock.loopCount += 1;
      }
    }
  });
  return events.sort((a, b) => a.time - b.time);
}
