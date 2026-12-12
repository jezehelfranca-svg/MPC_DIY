/**
 * Pure validation for branching FlowArrangement graphs.
 *
 * Checks:
 * - Duplicate scene, node, and transition IDs
 * - Broken references (startNodeId, node.sceneId, transition source/target, scene block seqIds)
 * - Missing exits
 * - Unreachable nodes
 * - Reachable unbounded cycles (a counted return is valid if it has a finite fallback)
 */
import type { SequencePattern } from '../sequencerLogic';
import { FLOW_END_TARGET, type FlowArrangement, type FlowGraphNode, type FlowTransition } from './model';

export type FlowDiagnosticSeverity = 'error' | 'warning';

export interface FlowDiagnostic {
  code:
    | 'empty-graph'
    | 'duplicate-scene-id'
    | 'duplicate-node-id'
    | 'duplicate-transition-id'
    | 'missing-start-node'
    | 'missing-scene-ref'
    | 'missing-sequence-ref'
    | 'empty-scene'
    | 'missing-transition-source'
    | 'missing-transition-target'
    | 'missing-exit'
    | 'unreachable-node'
    | 'unbounded-cycle';
  severity: FlowDiagnosticSeverity;
  message: string;
  nodeIds?: string[];
  sceneId?: string;
  transitionId?: string;
}

export interface FlowValidationResult {
  valid: boolean;
  /** True when the default/configured path terminates cleanly at End (exportable without truncation). */
  exportable: boolean;
  diagnostics: FlowDiagnostic[];
}

function nodeLabel(node: FlowGraphNode, sceneNames: Map<string, string>): string {
  return node.label || sceneNames.get(node.sceneId) || node.id;
}

/** Picks the outgoing transition that will fire once all countedReturn limits are exhausted. */
function selectFinalFallbackEdge(
  outgoing: FlowTransition[],
  useAlternateExits: boolean
): FlowTransition | undefined {
  if (useAlternateExits) {
    const alt = outgoing
      .filter((t) => t.rule === 'alternate')
      .sort((a, b) => a.priority - b.priority)[0];
    if (alt) return alt;
  }
  return outgoing
    .filter((t) => t.rule === 'default')
    .sort((a, b) => a.priority - b.priority)[0];
}

export function validateFlowArrangement(
  arrangement: FlowArrangement,
  sequences: SequencePattern[]
): FlowValidationResult {
  const diagnostics: FlowDiagnostic[] = [];
  const seqIds = new Set(sequences.map((s) => s.id));

  if (arrangement.nodes.length === 0) {
    diagnostics.push({
      code: 'empty-graph',
      severity: 'error',
      message: 'Flow graph has no nodes.',
    });
    return { valid: false, exportable: false, diagnostics };
  }

  // 1. Check scenes and duplicate scene IDs
  const sceneMap = new Map<string, (typeof arrangement.scenes)[number]>();
  const sceneNames = new Map<string, string>();
  for (const scene of arrangement.scenes) {
    if (sceneMap.has(scene.id)) {
      diagnostics.push({
        code: 'duplicate-scene-id',
        severity: 'error',
        sceneId: scene.id,
        message: `Duplicate scene ID "${scene.id}".`,
      });
      continue;
    }
    sceneMap.set(scene.id, scene);
    sceneNames.set(scene.id, scene.name);

    if (scene.blocks.length === 0) {
      diagnostics.push({
        code: 'empty-scene',
        severity: 'error',
        sceneId: scene.id,
        message: `Scene "${scene.name}" has no blocks.`,
      });
    }
    for (const blk of scene.blocks) {
      if (!seqIds.has(blk.seqId)) {
        diagnostics.push({
          code: 'missing-sequence-ref',
          severity: 'error',
          sceneId: scene.id,
          message: `Scene "${scene.name}" references missing sequence "${blk.seqId}".`,
        });
      }
    }
  }

  // 2. Check nodes and duplicate node IDs
  const nodeMap = new Map<string, FlowGraphNode>();
  for (const node of arrangement.nodes) {
    if (nodeMap.has(node.id)) {
      diagnostics.push({
        code: 'duplicate-node-id',
        severity: 'error',
        nodeIds: [node.id],
        message: `Duplicate node ID "${node.id}".`,
      });
      continue;
    }
    nodeMap.set(node.id, node);
    if (!sceneMap.has(node.sceneId)) {
      diagnostics.push({
        code: 'missing-scene-ref',
        severity: 'error',
        nodeIds: [node.id],
        sceneId: node.sceneId,
        message: `Node "${node.id}" references missing scene "${node.sceneId}".`,
      });
    }
  }

  // 3. Check start node
  if (!nodeMap.has(arrangement.startNodeId)) {
    diagnostics.push({
      code: 'missing-start-node',
      severity: 'error',
      message: `Start node "${arrangement.startNodeId}" does not exist.`,
    });
  }

  // 4. Check transitions
  const transitionIds = new Set<string>();
  const outgoingByNode = new Map<string, FlowTransition[]>();
  for (const node of nodeMap.values()) outgoingByNode.set(node.id, []);

  for (const tr of arrangement.transitions) {
    if (transitionIds.has(tr.id)) {
      diagnostics.push({
        code: 'duplicate-transition-id',
        severity: 'error',
        transitionId: tr.id,
        message: `Duplicate transition ID "${tr.id}".`,
      });
      continue;
    }
    transitionIds.add(tr.id);

    if (!nodeMap.has(tr.sourceNodeId)) {
      diagnostics.push({
        code: 'missing-transition-source',
        severity: 'error',
        transitionId: tr.id,
        message: `Transition "${tr.id}" starts at missing node "${tr.sourceNodeId}".`,
      });
      continue;
    }
    if (tr.targetNodeId !== FLOW_END_TARGET && !nodeMap.has(tr.targetNodeId)) {
      diagnostics.push({
        code: 'missing-transition-target',
        severity: 'error',
        transitionId: tr.id,
        nodeIds: [tr.sourceNodeId],
        message: `Transition "${tr.id}" from "${nodeLabel(nodeMap.get(tr.sourceNodeId)!, sceneNames)}" points to missing target "${tr.targetNodeId}".`,
      });
      continue;
    }
    outgoingByNode.get(tr.sourceNodeId)!.push(tr);
  }

  // 5. Missing exits per node
  for (const node of nodeMap.values()) {
    const out = outgoingByNode.get(node.id) ?? [];
    const hasDefaultOrAlt = out.some((t) => t.rule === 'default' || t.rule === 'alternate');
    if (!hasDefaultOrAlt) {
      diagnostics.push({
        code: 'missing-exit',
        severity: 'error',
        nodeIds: [node.id],
        message: `Node "${nodeLabel(node, sceneNames)}" has no default exit (connect to another node or End).`,
      });
    }
  }

  // 6. Reachability BFS from startNodeId
  const reachable = new Set<string>();
  if (nodeMap.has(arrangement.startNodeId)) {
    const queue = [arrangement.startNodeId];
    reachable.add(arrangement.startNodeId);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const tr of outgoingByNode.get(cur) ?? []) {
        if (tr.targetNodeId !== FLOW_END_TARGET && nodeMap.has(tr.targetNodeId) && !reachable.has(tr.targetNodeId)) {
          reachable.add(tr.targetNodeId);
          queue.push(tr.targetNodeId);
        }
      }
    }
    for (const node of nodeMap.values()) {
      if (!reachable.has(node.id)) {
        diagnostics.push({
          code: 'unreachable-node',
          severity: 'warning',
          nodeIds: [node.id],
          message: `Node "${nodeLabel(node, sceneNames)}" is unreachable from the Start node.`,
        });
      }
    }
  }

  // 7. Unbounded cycle detection on the active plan path
  // A countedReturn with finite limit is bounded if its fallback escapes.
  // Simulate the configured route from startNodeId with exact return counts.
  let exportable = !diagnostics.some((d) => d.severity === 'error');
  if (nodeMap.has(arrangement.startNodeId)) {
    const useAlt = !!arrangement.useAlternateExits;
    const counts: Record<string, number> = {};
    const visitedPath: string[] = [];
    const seenFallbackStates = new Set<string>();
    let curId: string | null = arrangement.startNodeId;
    const maxSteps = Math.max(128, arrangement.nodes.length * 16);

    for (let step = 0; step < maxSteps && curId && curId !== FLOW_END_TARGET; step++) {
      const node = nodeMap.get(curId);
      if (!node) {
        exportable = false;
        break;
      }
      visitedPath.push(curId);
      const out: FlowTransition[] = outgoingByNode.get(curId) ?? [];

      // Check counted returns first
      const counted = out
        .filter((t) => t.rule === 'countedReturn' && (counts[t.id] ?? 0) < Math.max(0, t.limit ?? 1))
        .sort((a, b) => a.priority - b.priority)[0];

      if (counted) {
        counts[counted.id] = (counts[counted.id] ?? 0) + 1;
        curId = counted.targetNodeId;
        continue;
      }

      const fallback = selectFinalFallbackEdge(out, useAlt);
      if (!fallback) {
        exportable = false;
        break;
      }

      // Track fallback transitions with current counts signature to detect unbounded cycles
      const countSig = Object.entries(counts)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}=${v}`)
        .join(',');
      const stateKey = `${curId}|${fallback.id}|${countSig}`;
      if (seenFallbackStates.has(stateKey)) {
        // Extract cycle node names
        const cycleStart = visitedPath.lastIndexOf(fallback.targetNodeId);
        const cycleNodeIds = cycleStart >= 0 ? visitedPath.slice(cycleStart) : [curId];
        const uniqueIds = Array.from(new Set(cycleNodeIds));
        const names = uniqueIds.map((id) => {
          const n = nodeMap.get(id);
          return n ? nodeLabel(n, sceneNames) : id;
        });
        diagnostics.push({
          code: 'unbounded-cycle',
          severity: 'error',
          nodeIds: uniqueIds,
          message: `Unbounded cycle detected (${names.join(' → ')}); add a counted return limit or connect an exit to End before exporting.`,
        });
        exportable = false;
        break;
      }
      seenFallbackStates.add(stateKey);
      curId = fallback.targetNodeId;
    }

    if (curId !== FLOW_END_TARGET && exportable) {
      // Exceeded maxSteps without reaching End
      const tailIds = Array.from(new Set(visitedPath.slice(-6)));
      const names = tailIds.map((id) => {
        const n = nodeMap.get(id);
        return n ? nodeLabel(n, sceneNames) : id;
      });
      diagnostics.push({
        code: 'unbounded-cycle',
        severity: 'error',
        nodeIds: tailIds,
        message: `Route does not reach End (${names.join(' → ')}); check loop limits or add an End transition.`,
      });
      exportable = false;
    }
  } else {
    exportable = false;
  }

  const valid = !diagnostics.some((d) => d.severity === 'error');
  return { valid, exportable: valid && exportable, diagnostics };
}
