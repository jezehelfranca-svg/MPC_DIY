/**
 * Shared event resolver for Song Flow plans, captured Takes, and offline WAV rendering.
 *
 * Expands half-open TimedSectionSpans [startTick, endTick) into ScheduledStepTime[]
 * using exact audio-clock step timing & MPC swing. Handles mid-scene early exits
 * cleanly without leaking a single hit past `span.endTick`.
 */
import {
  getLayerStepIndex,
  getStepDurationMs,
  getSwingOffsetMs,
  type SequencePattern,
} from '../sequencerLogic';
import type { ScheduledStepTime } from '../wavExporter';
import { getSceneBlockAtStep } from './advance';
import {
  TICKS_PER_BAR,
  TICKS_PER_SIXTEENTH,
  type FlowScene,
  type TimedSectionSpan,
} from './model';

export interface ResolvedSpanSchedule {
  events: ScheduledStepTime[];
  totalTicks: number;
  totalBars: number;
  totalDurationSec: number;
}

export function resolveSpansToScheduledSteps(
  spans: TimedSectionSpan[],
  scenes: FlowScene[],
  sequences: SequencePattern[],
  bpm: number,
  swing: number
): ResolvedSpanSchedule {
  const sceneMap = new Map<string, FlowScene>(scenes.map((s) => [s.id, s]));
  const events: ScheduledStepTime[] = [];
  const baseStepSec = getStepDurationMs(bpm, 4) / 1000;
  let maxEndTick = 0;

  for (const span of spans) {
    const scene = sceneMap.get(span.sceneId);
    if (!scene) continue;
    const spanTicks = Math.max(0, span.endTick - span.startTick);
    if (spanTicks <= 0) continue;

    maxEndTick = Math.max(maxEndTick, span.endTick);

    const startStepGlobal = Math.floor(span.startTick / TICKS_PER_SIXTEENTH);
    const stepCount = Math.ceil(spanTicks / TICKS_PER_SIXTEENTH);
    const sourceOffsetSteps = Math.floor((span.sourceOffsetTicks || 0) / TICKS_PER_SIXTEENTH);

    for (let relStep = 0; relStep < stepCount; relStep++) {
      const globalStep = startStepGlobal + relStep;
      const localSceneStep = sourceOffsetSteps + relStep;
      const resolved = getSceneBlockAtStep(scene, localSceneStep, sequences);
      if (!resolved) continue;

      const swingSec = getSwingOffsetMs(globalStep, bpm, swing) / 1000;
      const timeSec = globalStep * baseStepSec + swingSec;
      if (timeSec >= (span.endTick / TICKS_PER_SIXTEENTH) * baseStepSec) continue;
      const bar = Math.floor(globalStep / 16);

      for (const layer of resolved.stack) {
        events.push({
          bar,
          stepIdx: getLayerStepIndex(resolved.stackStep, layer.seq),
          timeSec,
          stepDurationSec: baseStepSec,
          stepWindowSec: baseStepSec + getSwingOffsetMs(globalStep + 1, bpm, swing) / 1000 - swingSec,
          spanEndSec: (span.endTick / TICKS_PER_SIXTEENTH) * baseStepSec,
          sequence: layer.seq,
          velocityScale: layer.volume,
        });
      }
    }
  }

  const totalSteps = maxEndTick / TICKS_PER_SIXTEENTH;
  return {
    events,
    totalTicks: maxEndTick,
    totalBars: maxEndTick / TICKS_PER_BAR,
    totalDurationSec: totalSteps * baseStepSec,
  };
}
