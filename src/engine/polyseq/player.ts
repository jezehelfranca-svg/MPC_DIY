import { anyEvolve, evolveInterval, evolveLane } from './evolve';
import { rollChance } from './rng';
import { DEFAULT_KEY, quantizeMidi } from './scales';
import { audibleLanes, laneStepSec, stepNotes, type PolyLane, type PolyPattern, type PolyStep } from './types';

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
  | { type: 'cc'; laneId: string; time: number; cc: number; value: number; channel: number; step: number; target: PolyLane['target'] };

export interface LaneClock {
  /** Next step index (0-based) to schedule. */
  step: number;
  /** Audio time of that step. */
  time: number;
  /** How many times the lane has wrapped; drives loop N-of-M conditions and evolution interval. */
  loopCount: number;
}
export { rollChance };

/** Evolved copy of a lane's steps and CC values, rebuilt whenever the written lane is edited. */
export interface EvolvedLane {
  baseSteps: PolyStep[];
  baseCc: PolyLane['ccLanes'];
  steps: PolyStep[];
  cc: (number | null)[][];
  manualCycle: number;
}

export interface PlayerState {
  clocks: Record<string, LaneClock>;
  evolved: Record<string, EvolvedLane>;
  startTime: number;
}

export function createPlayerState(startTime: number): PlayerState {
  return { clocks: {}, evolved: {}, startTime };
}

/** Length in lane steps a note sounds: its gate, plus every directly following tie step. */
function noteSteps(lane: PolyLane, steps: PolyStep[], i: number): number {
  const s = steps[i];
  let total = s.gate;
  let k = 1;
  while (k < lane.length) {
    const nxt = steps[(i + k) % lane.length];
    if (!nxt.tie) break;
    total = k + nxt.gate;
    k += 1;
  }
  return total;
}

/** Trigger one immediate deterministic evolution pass on a lane inside `state` (Sequentive "Evolve Once"). */
export function evolveLaneInState(state: PlayerState, pattern: PolyPattern, laneId?: string): void {
  const key = pattern.key ?? DEFAULT_KEY;
  const custom = pattern.customScales ?? [];
  pattern.lanes.forEach((lane, laneIndex) => {
    if (laneId && lane.id !== laneId) return;
    if (!lane.evolve || !anyEvolve(lane.evolve)) return;
    let ov = state.evolved[lane.id];
    if (!ov || ov.baseSteps !== lane.steps || ov.baseCc !== lane.ccLanes) {
      ov = state.evolved[lane.id] = {
        baseSteps: lane.steps,
        baseCc: lane.ccLanes,
        steps: lane.steps,
        cc: lane.ccLanes.map((c) => c.values),
        manualCycle: 0,
      };
    }
    ov.manualCycle += 1;
    const cycle = (state.clocks[lane.id]?.loopCount ?? 0) + ov.manualCycle * 1000;
    const next = evolveLane(lane, ov, lane.evolve, key, custom, pattern.seed, laneIndex, cycle);
    ov.steps = next.steps;
    ov.cc = next.cc;
  });
}

/** Reset evolved state back to the written base steps/CC (Sequentive "Reset"). */
export function resetEvolvedInState(state: PlayerState, laneId?: string): void {
  if (laneId) {
    delete state.evolved[laneId];
  } else {
    state.evolved = {};
  }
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
    const key = pattern.key ?? DEFAULT_KEY;
    const custom = pattern.customScales ?? [];
    const evolving = anyEvolve(lane.evolve);
    let ov: EvolvedLane | undefined;
    if (evolving) {
      ov = state.evolved[lane.id];
      if (!ov || ov.baseSteps !== lane.steps || ov.baseCc !== lane.ccLanes) {
        ov = state.evolved[lane.id] = {
          baseSteps: lane.steps,
          baseCc: lane.ccLanes,
          steps: lane.steps,
          cc: lane.ccLanes.map((c) => c.values),
          manualCycle: 0,
        };
      }
    } else if (state.evolved[lane.id]) {
      delete state.evolved[lane.id];
    }
    let guard = 0;
    while (clock.time < windowEnd && guard++ < maxStepsPerLane) {
      if (clock.step >= lane.length) clock.step = 0;
      const idx = clock.step;
      const steps = ov ? ov.steps : lane.steps;
      const s = steps[idx];
      const abs = clock.loopCount * lane.length + idx;
      if (audible.has(lane.id) && s) {
        for (let ci = 0; ci < lane.ccLanes.length; ci++) {
          const cc = lane.ccLanes[ci];
          const v = (ov ? ov.cc[ci] : cc.values)?.[idx];
          if (v != null) {
            events.push({ type: 'cc', laneId: lane.id, time: clock.time, cc: cc.cc, value: v, channel: lane.midiChannel, step: idx, target: lane.target });
          }
        }
        const prevTied = s.tie && steps[(idx - 1 + lane.length) % lane.length]?.on;
        const loopOk = !s.loop || clock.loopCount % s.loop.m === s.loop.n - 1;
        if (s.on && !prevTied && loopOk && rollChance(pattern.seed, laneIndex, abs) < s.probability) {
          const total = noteSteps(lane, steps, idx) * stepSec;
          const hits = s.ratchets;
          const hitSec = stepSec / hits;
          const chordNotes = stepNotes(s);
          const quantizedNotes = Array.from(new Set(chordNotes.map((m) => quantizeMidi(m, key, custom))));
          for (let r = 0; r < hits; r++) {
            for (const qMidi of quantizedNotes) {
              events.push({
                type: 'note',
                laneId: lane.id,
                time: clock.time + r * hitSec,
                midi: qMidi,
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
      }
      clock.time += stepSec;
      clock.step += 1;
      if (clock.step >= lane.length) {
        clock.step = 0;
        clock.loopCount += 1;
        if (ov && lane.evolve && pattern.generative !== false) {
          const interval = evolveInterval(lane.evolve);
          if (clock.loopCount % interval === 0) {
            const next = evolveLane(lane, ov, lane.evolve, key, custom, pattern.seed, laneIndex, clock.loopCount);
            ov.steps = next.steps;
            ov.cc = next.cc;
          }
        }
      }
    }
  });
  return events.sort((a, b) => a.time - b.time);
}
