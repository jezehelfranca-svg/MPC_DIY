/**
 * Keyboard-accessible Transition & Node Inspector for editable Flow Graphs (PR 05).
 *
 * Allows editing a selected FlowGraphNode's scene, label, local repeats, Start flag,
 * and outgoing transitions (default, countedReturn with limit, alternate, or End),
 * while displaying live validation diagnostics and compiled plan length.
 */
import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Flag,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  FLOW_END_TARGET,
  type CompileFlowResult,
  type FlowArrangement,
  type FlowGraphNode,
  type FlowTransition,
  type FlowValidationResult,
  type TransitionRule,
} from '../engine/flow';
import { createUniqueId } from '../engine/sequencerLogic';

export interface TransitionInspectorProps {
  arrangement: FlowArrangement;
  selectedNode: FlowGraphNode | null;
  validation: FlowValidationResult;
  compiled: CompileFlowResult;
  bpm: number;
  isLockedWhilePlaying: boolean;
  onUpdateArrangement: (next: FlowArrangement) => void;
  onSelectNode: (nodeId: string | null) => void;
}

export const TransitionInspector: React.FC<TransitionInspectorProps> = ({
  arrangement,
  selectedNode,
  validation,
  compiled,
  bpm,
  isLockedWhilePlaying,
  onUpdateArrangement,
  onSelectNode,
}) => {
  const sceneNameById = new Map(arrangement.scenes.map((s) => [s.id, s.name]));
  const nodeLabel = (n: FlowGraphNode) => n.label || sceneNameById.get(n.sceneId) || n.id;

  const outgoing = selectedNode
    ? arrangement.transitions
        .filter((t) => t.sourceNodeId === selectedNode.id)
        .sort((a, b) => a.priority - b.priority)
    : [];

  const updateNode = (patch: Partial<FlowGraphNode>) => {
    if (!selectedNode || isLockedWhilePlaying) return;
    onUpdateArrangement({
      ...arrangement,
      nodes: arrangement.nodes.map((n) => (n.id === selectedNode.id ? { ...n, ...patch } : n)),
    });
  };

  const setAsStart = () => {
    if (!selectedNode || isLockedWhilePlaying) return;
    onUpdateArrangement({ ...arrangement, startNodeId: selectedNode.id });
  };

  const deleteSelectedNode = () => {
    if (!selectedNode || isLockedWhilePlaying || arrangement.nodes.length <= 1) return;
    const remainingNodes = arrangement.nodes.filter((n) => n.id !== selectedNode.id);
    const remainingTransitions = arrangement.transitions.filter(
      (t) => t.sourceNodeId !== selectedNode.id && t.targetNodeId !== selectedNode.id
    );
    const nextStart =
      arrangement.startNodeId === selectedNode.id ? remainingNodes[0].id : arrangement.startNodeId;
    onUpdateArrangement({
      ...arrangement,
      startNodeId: nextStart,
      nodes: remainingNodes,
      transitions: remainingTransitions,
    });
    onSelectNode(null);
  };

  const addTransition = () => {
    if (!selectedNode || isLockedWhilePlaying) return;
    const hasDefault = outgoing.some((t) => t.rule === 'default');
    const rule: TransitionRule = hasDefault ? 'alternate' : 'default';
    const nextTr: FlowTransition = {
      id: createUniqueId('tr'),
      sourceNodeId: selectedNode.id,
      targetNodeId: FLOW_END_TARGET,
      rule,
      priority: outgoing.length + 1,
      label: rule === 'alternate' ? 'Skip bridge' : undefined,
    };
    onUpdateArrangement({
      ...arrangement,
      transitions: [...arrangement.transitions, nextTr],
    });
  };

  const updateTransition = (trId: string, patch: Partial<FlowTransition>) => {
    if (isLockedWhilePlaying) return;
    onUpdateArrangement({
      ...arrangement,
      transitions: arrangement.transitions.map((t) => {
        if (t.id !== trId) return t;
        const merged = { ...t, ...patch };
        if (merged.rule === 'countedReturn' && (merged.limit == null || merged.limit < 1)) {
          merged.limit = 1;
        }
        return merged;
      }),
    });
  };

  const removeTransition = (trId: string) => {
    if (isLockedWhilePlaying) return;
    onUpdateArrangement({
      ...arrangement,
      transitions: arrangement.transitions.filter((t) => t.id !== trId),
    });
  };

  return (
    <aside
      aria-label="Flow Transition Inspector"
      data-testid="transition-inspector"
      className="w-full lg:w-[290px] shrink-0 rounded-md border border-[#22293b] bg-[#0c1019] p-3 flex flex-col gap-3 text-xs overflow-y-auto max-h-[540px]"
    >
      {/* Diagnostics & Plan Summary */}
      <div className="flex flex-col gap-1.5 pb-2.5 border-b border-[#1d2435]">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[10px] uppercase tracking-wider text-[#8894aa] font-semibold">
            Flow Plan Status
          </span>
          {compiled.ok ? (
            <span className="flex items-center gap-1 font-mono text-[10px] text-emerald-300 font-semibold">
              <CheckCircle2 className="w-3 h-3" />
              {compiled.totalBars} bars
            </span>
          ) : (
            <span className="flex items-center gap-1 font-mono text-[10px] text-rose-300 font-semibold">
              <AlertTriangle className="w-3 h-3" />
              Blocked
            </span>
          )}
        </div>

        {compiled.ok && (
          <div className="font-mono text-[10px] text-[#7f8ba3]" data-testid="inspector-plan-length">
            {compiled.spans.length} sections · {compiled.totalBars} bars (~
            {Math.round((compiled.totalTicks / 480) * (60 / Math.max(40, bpm)))}s @ {bpm} BPM)
          </div>
        )}

        {validation.diagnostics.length > 0 && (
          <div className="flex flex-col gap-1 mt-1" data-testid="flow-diagnostics">
            {validation.diagnostics.map((diag, idx) => (
              <div
                key={`${diag.code}-${idx}`}
                className={`px-2 py-1 rounded border text-[10px] leading-snug ${
                  diag.severity === 'error'
                    ? 'bg-rose-950/40 border-rose-500/50 text-rose-200'
                    : 'bg-amber-950/35 border-amber-500/45 text-amber-200'
                }`}
              >
                {diag.message}
              </div>
            ))}
          </div>
        )}
      </div>

      {isLockedWhilePlaying && (
        <div className="px-2 py-1.5 rounded border border-amber-500/40 bg-amber-950/30 text-[10px] text-amber-200">
          Structural edits are paused during Flow playback. Stop Flow to edit rules or connections.
        </div>
      )}

      {/* Selected Node Controls */}
      {!selectedNode ? (
        <div className="text-[11px] text-[#7f8ba3] py-4 text-center">
          Click any node in the Flow graph to inspect its scene, repeats, and outgoing transitions.
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold text-white truncate">{nodeLabel(selectedNode)}</h3>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={isLockedWhilePlaying || arrangement.startNodeId === selectedNode.id}
                onClick={setAsStart}
                title="Set as Start node"
                className={`px-1.5 py-0.5 rounded font-mono text-[10px] flex items-center gap-1 cursor-pointer disabled:opacity-45 ${
                  arrangement.startNodeId === selectedNode.id
                    ? 'bg-emerald-600/25 border border-emerald-400/50 text-emerald-200'
                    : 'bg-[#1a2030] hover:bg-[#252f46] text-[#c7d0e0]'
                }`}
              >
                <Flag className="w-2.5 h-2.5" />
                <span>{arrangement.startNodeId === selectedNode.id ? 'Start' : 'Set Start'}</span>
              </button>
              <button
                type="button"
                aria-label="Delete selected node"
                disabled={isLockedWhilePlaying || arrangement.nodes.length <= 1}
                onClick={deleteSelectedNode}
                className="p-1 rounded bg-[#1a2030] hover:bg-rose-950/70 disabled:opacity-35 text-[#8e9ab0] hover:text-rose-200 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-mono uppercase text-[#7f8ba3]">Scene</span>
            <select
              aria-label="Node Scene"
              disabled={isLockedWhilePlaying}
              value={selectedNode.sceneId}
              onChange={(e) => updateNode({ sceneId: e.target.value })}
              className="bg-[#121723] border border-[#2a3348] rounded px-2 py-1 text-xs text-white cursor-pointer disabled:opacity-50"
            >
              {arrangement.scenes.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.name}
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-[1fr_76px] gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-mono uppercase text-[#7f8ba3]">Label</span>
              <input
                type="text"
                disabled={isLockedWhilePlaying}
                value={selectedNode.label ?? ''}
                placeholder={sceneNameById.get(selectedNode.sceneId) ?? ''}
                onChange={(e) => updateNode({ label: e.target.value })}
                className="bg-[#121723] border border-[#2a3348] rounded px-2 py-1 text-xs text-white disabled:opacity-50"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-mono uppercase text-[#7f8ba3]">Repeats</span>
              <select
                aria-label="Local Repeats"
                disabled={isLockedWhilePlaying}
                value={selectedNode.localRepeats}
                onChange={(e) => updateNode({ localRepeats: Number(e.target.value) })}
                className="bg-[#121723] border border-[#2a3348] rounded px-1.5 py-1 font-mono text-xs text-amber-300 cursor-pointer disabled:opacity-50"
              >
                {[1, 2, 3, 4, 6, 8].map((r) => (
                  <option key={r} value={r}>
                    ×{r}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Outgoing Transitions */}
          <div className="flex flex-col gap-1.5 pt-1 border-t border-[#1d2435]">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-wider text-teal-300 font-semibold">
                Outgoing Transitions ({outgoing.length})
              </span>
              <button
                type="button"
                disabled={isLockedWhilePlaying}
                onClick={addTransition}
                className="px-1.5 py-0.5 rounded bg-teal-600/20 hover:bg-teal-600/35 border border-teal-500/40 text-teal-200 text-[10px] font-semibold flex items-center gap-0.5 cursor-pointer disabled:opacity-45"
              >
                <Plus className="w-3 h-3" />
                <span>Add</span>
              </button>
            </div>

            {outgoing.length === 0 ? (
              <div className="text-[10px] text-rose-300">
                No exit defined. Add a transition to another node or End.
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {outgoing.map((tr) => (
                  <div
                    key={tr.id}
                    data-testid={`inspector-transition-${tr.rule}`}
                    className="p-2 rounded border border-[#222a3d] bg-[#111623] flex flex-col gap-1.5"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <select
                        aria-label="Transition Rule"
                        disabled={isLockedWhilePlaying}
                        value={tr.rule}
                        onChange={(e) =>
                          updateTransition(tr.id, { rule: e.target.value as TransitionRule })
                        }
                        className="bg-[#0b0e15] border border-[#2a3348] rounded px-1.5 py-0.5 text-[11px] text-sky-300 font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <option value="default">Default Exit</option>
                        <option value="countedReturn">Counted Return</option>
                        <option value="alternate">Alternate (Skip)</option>
                      </select>

                      <button
                        type="button"
                        aria-label="Remove transition"
                        disabled={isLockedWhilePlaying}
                        onClick={() => removeTransition(tr.id)}
                        className="p-0.5 text-[#7f8ba3] hover:text-rose-300 cursor-pointer disabled:opacity-40"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] text-[#7f8ba3]">→</span>
                      <select
                        aria-label="Transition Target"
                        disabled={isLockedWhilePlaying}
                        value={tr.targetNodeId}
                        onChange={(e) => updateTransition(tr.id, { targetNodeId: e.target.value })}
                        className="flex-1 min-w-0 bg-[#0b0e15] border border-[#2a3348] rounded px-1.5 py-0.5 text-[11px] text-white cursor-pointer disabled:opacity-50"
                      >
                        <option value={FLOW_END_TARGET}>■ END (Stop song)</option>
                        {arrangement.nodes.map((n) => (
                          <option key={n.id} value={n.id}>
                            {nodeLabel(n)}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {tr.rule === 'countedReturn' && (
                        <label className="flex items-center gap-1 text-[10px] font-mono text-amber-300 shrink-0">
                          <span>Limit</span>
                          <input
                            type="number"
                            min={1}
                            max={16}
                            disabled={isLockedWhilePlaying}
                            value={tr.limit ?? 1}
                            onChange={(e) =>
                              updateTransition(tr.id, {
                                limit: Math.max(1, Math.min(16, Number(e.target.value) || 1)),
                              })
                            }
                            className="w-11 bg-[#0b0e15] border border-[#2a3348] rounded px-1 py-0.5 text-center text-[11px]"
                          />
                        </label>
                      )}
                      <input
                        type="text"
                        disabled={isLockedWhilePlaying}
                        value={tr.label ?? ''}
                        placeholder="Edge label (e.g. First pass)"
                        onChange={(e) => updateTransition(tr.id, { label: e.target.value })}
                        className="flex-1 min-w-0 bg-[#0b0e15] border border-[#2a3348] rounded px-1.5 py-0.5 text-[10px] text-[#cbd5e1] disabled:opacity-50"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
