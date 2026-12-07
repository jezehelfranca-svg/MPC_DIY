/**
 * Audio-clock transport helpers.
 *
 * The sequencer schedules every hit a little ahead of time on the AudioContext clock
 * (the "two clocks" pattern): a coarse JS timer wakes up every TICK_MS and schedules
 * all steps that start inside the next LOOKAHEAD_SEC at their exact audio time.
 * Everything here is pure so it can be unit tested outside the browser.
 */
import { getStepDurationMs, getSwingOffsetMs } from './sequencerLogic';

/** How often the scheduler timer wakes up. */
export const SCHEDULER_TICK_MS = 25;
/** How far ahead of the audio clock steps are scheduled. */
export const LOOKAHEAD_SEC = 0.1;
/** Delay before the first step so it is never scheduled in the past. */
export const START_OFFSET_SEC = 0.06;

/** Length of one 16th-note step in seconds. */
export function stepDurationSec(bpm: number): number {
  return getStepDurationMs(bpm, 4) / 1000;
}

/** Swing delay of a step in seconds (odd 16ths only), using the app's MPC swing curve. */
export function swingOffsetSec(stepIndex: number, bpm: number, swingPercent: number): number {
  return getSwingOffsetMs(stepIndex, bpm, swingPercent) / 1000;
}

/** Audio time at which a step sounds: its straight grid time plus its swing delay. */
export function stepPlayTime(gridTime: number, stepIndex: number, bpm: number, swingPercent: number): number {
  return gridTime + swingOffsetSec(stepIndex, bpm, swingPercent);
}

/**
 * True while the step at `gridTime` (plus swing) still falls inside the lookahead window.
 * Uses the grid time, not the swung time, so swing never makes the loop skip a step.
 */
export function isDue(gridTime: number, now: number, lookahead = LOOKAHEAD_SEC): boolean {
  return gridTime < now + lookahead;
}

/**
 * Steps that a scheduler tick should play: starting at grid time `nextGridTime` with step
 * `nextStep`, every step whose grid time is before `now + lookahead`.
 * `wrapAt` is the loop length in steps. A tick that fell far behind (tab in the background)
 * skips forward instead of firing a burst of late notes: steps more than `maxLateSec` late are dropped.
 */
export function collectDueSteps(params: {
  nextGridTime: number;
  nextStep: number;
  now: number;
  bpm: number;
  swing: number;
  wrapAt: number;
  lookahead?: number;
  maxLateSec?: number;
}): { due: { step: number; time: number }[]; nextGridTime: number; nextStep: number } {
  const lookahead = params.lookahead ?? LOOKAHEAD_SEC;
  const maxLate = params.maxLateSec ?? 0.25;
  const dur = stepDurationSec(params.bpm);
  const wrap = Math.max(1, params.wrapAt);
  let grid = params.nextGridTime;
  let step = params.nextStep % wrap;
  const due: { step: number; time: number }[] = [];
  let guard = 0;
  while (isDue(grid, params.now, lookahead) && guard < 512) {
    guard += 1;
    if (grid >= params.now - maxLate) {
      due.push({ step, time: stepPlayTime(grid, step, params.bpm, params.swing) });
    }
    grid += dur;
    step = (step + 1) % wrap;
  }
  return { due, nextGridTime: grid, nextStep: step };
}

export interface TimelineEntry {
  /** Audio time the step sounds at (swing included). */
  time: number;
  /** Step index in the sequence being recorded into. */
  localStep: number;
}

/**
 * The step a live hit at audio time `t` belongs to: the nearest scheduled step,
 * so a hit slightly before a step lands on that step instead of the one before.
 * `timeline` must be sorted by time. Returns null when the timeline is empty.
 */
export function nearestStep(timeline: TimelineEntry[], t: number): number | null {
  if (timeline.length === 0) return null;
  let best = timeline[0];
  let bestDist = Math.abs(t - best.time);
  for (let i = 1; i < timeline.length; i++) {
    const d = Math.abs(t - timeline[i].time);
    if (d < bestDist) {
      best = timeline[i];
      bestDist = d;
    }
  }
  return best.localStep;
}

/** Keeps only timeline entries newer than `keepSec` before `now` (bounded memory). */
export function pruneTimeline(timeline: TimelineEntry[], now: number, keepSec = 2): TimelineEntry[] {
  const cutoff = now - keepSec;
  let i = 0;
  while (i < timeline.length && timeline[i].time < cutoff) i++;
  return i === 0 ? timeline : timeline.slice(i);
}
