/**
 * Compiles a finite FlowArrangement plan into ordered half-open TimedSectionSpans.
 * Never truncates silently: rejects unbounded cycles with actionable diagnostics.
 */
import type { SequencePattern } from '../sequencerLogic';
import {
  createFlowState,
  evaluateNodeBoundary,
  findScene,
  getSceneDurationTicks,
} from './advance';
import {
  TICKS_PER_BAR,
  type FlowArrangement,
  type TimedSectionSpan,
  type TransitionReason,
} from './model';
import { validateFlowArrangement, type FlowDiagnostic } from './validate';

export interface CompiledFlowPlan {
  ok: true;
  spans: TimedSectionSpan[];
  totalTicks: number;
  totalBars: number;
}

export interface CompiledFlowError {
  ok: false;
  error: string;
  diagnostics: FlowDiagnostic[];
}

export type CompileFlowResult = CompiledFlowPlan | CompiledFlowError;

export function compileFlowPlan(
  arrangement: FlowArrangement,
  sequences: SequencePattern[],
  options?: { useAlternateExits?: boolean; maxSpans?: number }
): CompileFlowResult {
  const effectiveArrangement: FlowArrangement =
    options?.useAlternateExits !== undefined
      ? { ...arrangement, useAlternateExits: options.useAlternateExits }
      : arrangement;

  const validation = validateFlowArrangement(effectiveArrangement, sequences);
  if (!validation.valid || !validation.exportable) {
    const firstErr = validation.diagnostics.find((d) => d.severity === 'error');
    return {
      ok: false,
      error: firstErr?.message ?? 'Flow arrangement cannot be compiled into a finite plan.',
      diagnostics: validation.diagnostics,
    };
  }

  let state = createFlowState(effectiveArrangement, {
    useAlternateExits: effectiveArrangement.useAlternateExits,
  });
  if (!state) {
    return {
      ok: false,
      error: 'Start node could not be resolved.',
      diagnostics: validation.diagnostics,
    };
  }

  const maxSpans = options?.maxSpans ?? 256;
  const spans: TimedSectionSpan[] = [];
  let cursorTick = 0;
  let enterReason: TransitionReason = 'start';

  for (let i = 0; i < maxSpans && !state.ended; i++) {
    const scene = findScene(effectiveArrangement, state.currentSceneId);
    if (!scene) {
      return {
        ok: false,
        error: `Scene "${state.currentSceneId}" is missing.`,
        diagnostics: validation.diagnostics,
      };
    }

    const durTicks = getSceneDurationTicks(scene, sequences);
    const startTick = cursorTick;
    const endTick = startTick + durTicks;

    spans.push({
      id: `span-${i + 1}-${state.currentNodeId}`,
      sceneId: scene.id,
      nodeId: state.currentNodeId,
      sceneName: scene.name,
      color: scene.color,
      startTick,
      endTick,
      sourceOffsetTicks: 0,
      reason: enterReason,
    });

    cursorTick = endTick;
    const boundary = evaluateNodeBoundary(
      { ...state, globalTick: endTick, scheduledThroughTick: endTick },
      effectiveArrangement
    );
    state = boundary.nextState;
    enterReason = boundary.reason;
  }

  if (!state.ended) {
    return {
      ok: false,
      error: `Flow plan exceeded ${maxSpans} sections without reaching End.`,
      diagnostics: validation.diagnostics,
    };
  }

  return {
    ok: true,
    spans,
    totalTicks: cursorTick,
    totalBars: cursorTick / TICKS_PER_BAR,
  };
}
