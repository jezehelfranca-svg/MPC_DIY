/**
 * Pure transition engine for branching Song Flow.
 *
 * One transition engine serves live playback, timeline capture, and finite plan rendering.
 * Enforces all six musician rules:
 * 1. Stop clears runtime state and pending launches.
 * 2. Scene launch takes effect at the next bar whose first event has not yet been
 *    committed to the audio clock. Second tap cancels; different tap replaces.
 * 3. Hold repeats the whole active scene without consuming counted returns.
 *    Manual launch clears Hold.
 * 4. At a natural scene boundary: finish local repeats -> evaluate counted return
 *    (increment only when traversed) -> alternate (if enabled) -> default exit.
 * 5. End stops new musical events.
 * 6. Manual jumps preserve return counters; new performances reset them.
 */
import {
  getStackLengthSteps,
  resolveLayerStack,
  type ResolvedLayer,
  type SequencePattern,
  type SongBlock,
} from '../sequencerLogic';
import {
  FLOW_END_TARGET,
  TICKS_PER_BAR,
  TICKS_PER_SIXTEENTH,
  type FlowArrangement,
  type FlowGraphNode,
  type FlowRuntimeState,
  type FlowScene,
  type FlowTransition,
  type PendingSceneLaunch,
  type TransitionReason,
} from './model';
import {
  computeNextLaunchTargetTick,
  ticksPerBarForSignature,
  type SceneLaunchQuantize,
} from '../timeline/musicalTiming';

export interface ResolvedBlockStep {
  blockIndex: number;
  block: SongBlock;
  repeatIndex: number;
  stack: ResolvedLayer[];
  stackStep: number;
}

/** Computes one block's step count (stack length * repeats). */
export function getBlockTotalSteps(block: SongBlock, sequences: SequencePattern[]): number {
  const stack = resolveLayerStack(block.seqId, block.layers, sequences);
  if (stack.length === 0) return 0;
  const passSteps = getStackLengthSteps(stack);
  const repeats = Math.max(1, Math.min(8, Math.floor(block.repeats || 1)));
  return passSteps * repeats;
}

/** Total 16th-note steps in one pass of a FlowScene. */
export function getSceneDurationSteps(scene: FlowScene, sequences: SequencePattern[]): number {
  if (typeof scene.explicitBars === 'number' && scene.explicitBars > 0) {
    return Math.max(16, Math.round(scene.explicitBars) * 16);
  }
  let total = 0;
  for (const blk of scene.blocks) {
    total += getBlockTotalSteps(blk, sequences);
  }
  return Math.max(16, total);
}

export function getSceneDurationTicks(scene: FlowScene, sequences: SequencePattern[]): number {
  return getSceneDurationSteps(scene, sequences) * TICKS_PER_SIXTEENTH;
}

/**
 * Resolves which block, repeat, layer stack, and stack step play at `localStep`
 * inside one pass of a scene.
 */
export function getSceneBlockAtStep(
  scene: FlowScene,
  localStep: number,
  sequences: SequencePattern[]
): ResolvedBlockStep | null {
  const safeStep = Math.max(0, Math.floor(localStep));
  let cursor = 0;
  for (let blockIndex = 0; blockIndex < scene.blocks.length; blockIndex++) {
    const block = scene.blocks[blockIndex];
    const stack = resolveLayerStack(block.seqId, block.layers, sequences);
    if (stack.length === 0) continue;
    const passSteps = getStackLengthSteps(stack);
    const repeats = Math.max(1, Math.min(8, Math.floor(block.repeats || 1)));
    const blockSteps = passSteps * repeats;
    if (safeStep < cursor + blockSteps) {
      const offsetInBlock = safeStep - cursor;
      const repeatIndex = Math.floor(offsetInBlock / passSteps);
      const stackStep = offsetInBlock % passSteps;
      return { blockIndex, block, repeatIndex, stack, stackStep };
    }
    cursor += blockSteps;
  }
  // If explicitBars exceeds block sum, wrap modulo cursor
  if (cursor > 0) {
    return getSceneBlockAtStep(scene, safeStep % cursor, sequences);
  }
  return null;
}

export function findNode(arrangement: FlowArrangement, nodeId: string): FlowGraphNode | undefined {
  return arrangement.nodes.find((n) => n.id === nodeId);
}

export function findScene(arrangement: FlowArrangement, sceneId: string): FlowScene | undefined {
  return arrangement.scenes.find((s) => s.id === sceneId);
}

/** Finds the canonical node for a sceneId (prefers startNode if it matches, else first node). */
export function findNodeForScene(arrangement: FlowArrangement, sceneId: string): FlowGraphNode | undefined {
  const start = findNode(arrangement, arrangement.startNodeId);
  if (start && start.sceneId === sceneId) return start;
  return arrangement.nodes.find((n) => n.sceneId === sceneId);
}

export function createFlowState(
  arrangement: FlowArrangement,
  options?: { startNodeId?: string; useAlternateExits?: boolean }
): FlowRuntimeState | null {
  const startId = options?.startNodeId ?? arrangement.startNodeId;
  const startNode = findNode(arrangement, startId) ?? arrangement.nodes[0];
  if (!startNode) return null;
  return {
    currentNodeId: startNode.id,
    currentSceneId: startNode.sceneId,
    localStep: 0,
    localRepeat: 0,
    globalTick: 0,
    scheduledThroughTick: 0,
    returnCounts: {},
    pendingLaunch: null,
    hold: false,
    ended: false,
    useAlternateExits: options?.useAlternateExits ?? !!arrangement.useAlternateExits,
  };
}

/**
 * Computes the next eligible bar boundary tick whose first event has NOT yet been
 * committed to the audio clock.
 *
 * Example: if `scheduledThroughTick` is 1920 (bar 1 steps 0..15 committed, bar 2 downbeat
 * at tick 1920 NOT committed yet), the next eligible bar tick is 1920 (Bar 2).
 * If bar 2 downbeat (tick 1920) has ALREADY been committed (`scheduledThroughTick === 2040`),
 * the next eligible bar tick is 3840 (Bar 3).
 */
export function computeNextEligibleBarTick(scheduledThroughTick: number): number {
  const safe = Math.max(0, Math.floor(scheduledThroughTick));
  if (safe === 0) return TICKS_PER_BAR;
  const nextBarIndex = Math.ceil(safe / TICKS_PER_BAR);
  return Math.max(1, nextBarIndex) * TICKS_PER_BAR;
}

/**
 * Requests a manual launch to a target node or scene.
 * - Tapping the already-queued target cancels the request.
 * - Tapping a different target replaces it.
 * - Manual launch clears Hold.
 * - Honors `arrangement.launchQuantize` (default `'1bar'`) and `arrangement.timeSignature` (default `4/4`).
 */
export function requestSceneLaunch(
  state: FlowRuntimeState,
  arrangement: FlowArrangement,
  target: {
    nodeId?: string;
    sceneId?: string;
    quantize?: SceneLaunchQuantize;
    sceneEndTick?: number;
  },
  sequences?: SequencePattern[]
): FlowRuntimeState {
  if (state.ended) return state;

  let node: FlowGraphNode | undefined;
  if (target.nodeId) {
    node = findNode(arrangement, target.nodeId);
  } else if (target.sceneId) {
    node = findNodeForScene(arrangement, target.sceneId);
  }
  if (!node) return state;

  // Scene instances can have different exits. Cancel only the exact node.
  if (state.pendingLaunch?.nodeId === node.id) {
    return { ...state, pendingLaunch: null };
  }

  const quantize: SceneLaunchQuantize = target.quantize ?? arrangement.launchQuantize ?? '1bar';
  const barTicks = arrangement.timeSignature
    ? ticksPerBarForSignature(arrangement.timeSignature)
    : TICKS_PER_BAR;

  let resolvedSceneEndTick = target.sceneEndTick;
  if (quantize === 'sceneEnd' && resolvedSceneEndTick === undefined && sequences) {
    const activeScene = findScene(arrangement, state.currentSceneId);
    if (activeScene) {
      const sceneSteps = getSceneDurationSteps(activeScene, sequences);
      const remainingSteps = Math.max(1, sceneSteps - state.localStep);
      const candidateEnd = state.globalTick + remainingSteps * TICKS_PER_SIXTEENTH;
      resolvedSceneEndTick = Math.max(state.scheduledThroughTick, candidateEnd);
    }
  }

  const { targetTick, targetBar } = computeNextLaunchTargetTick({
    scheduledThroughTick: state.scheduledThroughTick,
    quantize,
    barTicks,
    sceneEndTick: resolvedSceneEndTick,
  });

  const pendingLaunch: PendingSceneLaunch = {
    nodeId: node.id,
    sceneId: node.sceneId,
    targetTick,
    targetBar,
    quantize,
  };

  return {
    ...state,
    pendingLaunch,
    hold: false, // Rule 3: manual launch clears Hold
  };
}

/** Toggles Hold on the active scene. */
export function toggleFlowHold(state: FlowRuntimeState, force?: boolean): FlowRuntimeState {
  if (state.ended) return state;
  const nextHold = force !== undefined ? force : !state.hold;
  return {
    ...state,
    hold: nextHold,
    // Engaging hold cancels any conflicting queued launch
    ...(nextHold ? { pendingLaunch: null } : {}),
  };
}

export interface BoundaryTransitionResult {
  nextState: FlowRuntimeState;
  reason: TransitionReason;
  transitionId?: string;
}

/**
 * Evaluates what happens when the current scene completes its final step naturally.
 */
export function evaluateNodeBoundary(
  state: FlowRuntimeState,
  arrangement: FlowArrangement
): BoundaryTransitionResult {
  const curNode = findNode(arrangement, state.currentNodeId);
  if (!curNode) {
    return {
      nextState: { ...state, ended: true, pendingLaunch: null },
      reason: 'noExit',
    };
  }

  // Rule 3: Hold repeats the whole active scene without consuming local repeats or return counters
  if (state.hold) {
    return {
      nextState: {
        ...state,
        localStep: 0,
      },
      reason: 'holdRepeat',
    };
  }

  // Rule 4a: Finish local repeats first
  const maxRepeats = Math.max(1, Math.min(8, Math.floor(curNode.localRepeats || 1)));
  if (state.localRepeat + 1 < maxRepeats) {
    return {
      nextState: {
        ...state,
        localStep: 0,
        localRepeat: state.localRepeat + 1,
      },
      reason: 'localRepeat',
    };
  }

  const outgoing: FlowTransition[] = arrangement.transitions.filter((t) => t.sourceNodeId === curNode.id);

  // Rule 4b: Evaluate counted returns (sorted by priority)
  const counted = outgoing
    .filter((t) => t.rule === 'countedReturn' && (state.returnCounts[t.id] ?? 0) < Math.max(0, t.limit ?? 1))
    .sort((a, b) => a.priority - b.priority)[0];

  if (counted) {
    const nextCounts = {
      ...state.returnCounts,
      [counted.id]: (state.returnCounts[counted.id] ?? 0) + 1,
    };
    if (counted.targetNodeId === FLOW_END_TARGET) {
      return {
        nextState: { ...state, returnCounts: nextCounts, ended: true, pendingLaunch: null },
        reason: 'end',
        transitionId: counted.id,
      };
    }
    const targetNode = findNode(arrangement, counted.targetNodeId);
    if (!targetNode) {
      return {
        nextState: { ...state, returnCounts: nextCounts, ended: true, pendingLaunch: null },
        reason: 'noExit',
        transitionId: counted.id,
      };
    }
    return {
      nextState: {
        ...state,
        currentNodeId: targetNode.id,
        currentSceneId: targetNode.sceneId,
        localStep: 0,
        localRepeat: 0,
        returnCounts: nextCounts,
      },
      reason: 'countedReturn',
      transitionId: counted.id,
    };
  }

  // Rule 4c: Alternate exit when enabled (e.g., Skip bridge)
  if (state.useAlternateExits) {
    const alt = outgoing
      .filter((t) => t.rule === 'alternate')
      .sort((a, b) => a.priority - b.priority)[0];
    if (alt) {
      if (alt.targetNodeId === FLOW_END_TARGET) {
        return {
          nextState: { ...state, ended: true, pendingLaunch: null },
          reason: 'end',
          transitionId: alt.id,
        };
      }
      const targetNode = findNode(arrangement, alt.targetNodeId);
      if (targetNode) {
        return {
          nextState: {
            ...state,
            currentNodeId: targetNode.id,
            currentSceneId: targetNode.sceneId,
            localStep: 0,
            localRepeat: 0,
          },
          reason: 'alternateExit',
          transitionId: alt.id,
        };
      }
    }
  }

  // Rule 4d: Default exit
  const def = outgoing
    .filter((t) => t.rule === 'default')
    .sort((a, b) => a.priority - b.priority)[0];

  if (!def) {
    return {
      nextState: { ...state, ended: true, pendingLaunch: null },
      reason: 'noExit',
    };
  }

  if (def.targetNodeId === FLOW_END_TARGET) {
    return {
      nextState: { ...state, ended: true, pendingLaunch: null },
      reason: 'end',
      transitionId: def.id,
    };
  }

  const targetNode = findNode(arrangement, def.targetNodeId);
  if (!targetNode) {
    return {
      nextState: { ...state, ended: true, pendingLaunch: null },
      reason: 'noExit',
      transitionId: def.id,
    };
  }

  return {
    nextState: {
      ...state,
      currentNodeId: targetNode.id,
      currentSceneId: targetNode.sceneId,
      localStep: 0,
      localRepeat: 0,
    },
    reason: 'defaultExit',
    transitionId: def.id,
  };
}

export interface StepAdvanceResult {
  /** State representing the step that is ABOUT to be scheduled right now. */
  activeState: FlowRuntimeState;
  /** Next state AFTER this step has been committed to the audio clock. */
  nextState: FlowRuntimeState;
  /** Transition that occurred entering this step (if any). */
  enteredReason?: TransitionReason;
  /** True if a new section span began on this step. */
  sectionChanged: boolean;
}

/**
 * Advances one 16th-note step in the Flow engine.
 *
 * Evaluates pending manual launches BEFORE committing the step at `state.globalTick`
 * so that the old and new sections NEVER double-trigger on the downbeat.
 */
export function advanceOneFlowStep(
  state: FlowRuntimeState,
  arrangement: FlowArrangement,
  sequences: SequencePattern[]
): StepAdvanceResult | null {
  if (state.ended) return null;

  let active = state;
  let enteredReason = state.entryReason;
  let sectionChanged = !!enteredReason;

  // Check if a queued manual launch takes effect right at this tick (before committing this step)
  if (active.pendingLaunch && active.globalTick >= active.pendingLaunch.targetTick) {
    const targetNode = findNode(arrangement, active.pendingLaunch.nodeId);
    if (targetNode) {
      active = {
        ...active,
        currentNodeId: targetNode.id,
        currentSceneId: targetNode.sceneId,
        localStep: 0,
        localRepeat: 0,
        pendingLaunch: null,
        hold: false,
      };
      enteredReason = 'manualLaunch';
      sectionChanged = true;
    } else {
      active = { ...active, pendingLaunch: null };
    }
  }

  // If the queued override was cancelled between the final step and the
  // downbeat, take the original exit now, including counted returns and Hold.
  if (state.deferredExit && enteredReason !== 'manualLaunch') {
    const boundary = evaluateNodeBoundary(active, arrangement);
    if (boundary.nextState.ended) return null;
    active = boundary.nextState;
    enteredReason = boundary.reason;
    sectionChanged = true;
  }

  const scene = findScene(arrangement, active.currentSceneId);
  if (!scene) {
    return null;
  }

  const sceneSteps = getSceneDurationSteps(scene, sequences);
  const nextGlobalTick = active.globalTick + TICKS_PER_SIXTEENTH;
  const nextLocalStep = active.localStep + 1;

  // Commit this step's tick to scheduledThroughTick
  let nextState: FlowRuntimeState = {
    ...active,
    globalTick: nextGlobalTick,
    scheduledThroughTick: Math.max(active.scheduledThroughTick, nextGlobalTick),
    localStep: nextLocalStep,
    entryReason: undefined,
    deferredExit: false,
  };

  // If this was the final step of the scene, prepare the transition for the next tick
  // UNLESS a pendingLaunch is already scheduled for exactly `nextGlobalTick`
  if (nextLocalStep >= sceneSteps) {
    if (nextState.pendingLaunch && nextState.pendingLaunch.targetTick <= nextGlobalTick) {
      // Let the next call's manualLaunch check handle the jump cleanly at the downbeat
      nextState = { ...nextState, localStep: 0, deferredExit: true };
    } else {
      const boundary = evaluateNodeBoundary(nextState, arrangement);
      nextState = { ...boundary.nextState, entryReason: boundary.reason };
    }
  }

  return {
    activeState: active,
    nextState,
    enteredReason,
    sectionChanged,
  };
}
