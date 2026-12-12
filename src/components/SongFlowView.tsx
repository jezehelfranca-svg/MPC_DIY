import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Circle,
  Download,
  GitBranch,
  Layers,
  Lock,
  Maximize2,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Repeat,
  Sparkles,
  Square,
  Trash2,
  Unlock,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  computeLiveFlow,
  computeSongFlow,
  fitFlowToViewport,
  getDropIndexForPoint,
  getFlowNodesPerRow,
  getFlowNodeProgress,
  panToShowNode,
  type FlowGraph,
  type FlowNode,
} from '../engine/flowLayout';
import {
  compileFlowPlan,
  FLOW_END_TARGET,
  getSceneDurationSteps,
  validateFlowArrangement,
  type FlowArrangement,
  type FlowGraphNode,
  type FlowRuntimeState,
  type PlaybackSource,
} from '../engine/flow';
import {
  createUniqueId,
  type LayerSlot,
  type PadAccentColor,
  type SequencePattern,
  type SongBlock,
} from '../engine/sequencerLogic';
import { LayerChip } from './LayerChip';
import { TransitionInspector } from './TransitionInspector';

type LayerChanges = Partial<Pick<LayerSlot, 'muted' | 'volume'>>;

export interface SongFlowViewProps {
  sequences: SequencePattern[];
  activeSeqIndex: number;
  songBlocks: SongBlock[];
  liveLayers: LayerSlot[];
  isPlaying: boolean;
  songModePlaying: boolean;
  activeSongBlockIndex: number;
  activeSongRepeat: number;
  stackStep: number;
  bpm: number;
  onOpenSequence: (seqIndex: number) => void;
  onAddSongBlock: (seqId: string) => void;
  onReorderSongBlock: (fromIdx: number, toIdx: number) => void;
  onUpdateSongBlock: (blockId: string, patch: Partial<Pick<SongBlock, 'seqId' | 'repeats'>>) => void;
  onRemoveSongBlock: (blockId: string) => void;
  onToggleSongBlockLayer: (blockId: string, seqId: string) => void;
  onUpdateSongBlockLayer: (blockId: string, seqId: string, changes: LayerChanges) => void;
  onToggleLiveLayer: (seqId: string) => void;
  onUpdateLiveLayer: (seqId: string, changes: LayerChanges) => void;
  // ── Branching Graph Flow (PR 05) ──
  flowArrangement: FlowArrangement | null;
  flowRuntime: FlowRuntimeState | null;
  playbackSource: PlaybackSource;
  captureRouteArmed: boolean;
  isExportingWav: boolean;
  onUpdateFlowArrangement: (next: FlowArrangement) => void;
  onLoadNightLine: () => void;
  onLoadFullSongDemo: () => void;
  onGroupSongBlocksIntoFlow: () => void;
  onTogglePlayFlow: () => void;
  onLaunchFlowNode: (nodeId: string) => void;
  onToggleFlowHold: () => void;
  onToggleCaptureRoute: () => void;
  onToggleUseAlternateExits: () => void;
  onExportPlanWav: () => void;
}

/** Zoom the chain is wrapped for, so node text stays readable. */
const FLOW_TARGET_ZOOM = 0.85;

const NODE_ACCENT: Record<PadAccentColor, string> = {
  rose: 'bg-rose-500',
  amber: 'bg-amber-500',
  sky: 'bg-sky-500',
  emerald: 'bg-emerald-500',
  violet: 'bg-violet-500',
};

const GRAPH_NODE_W = 196;
const GRAPH_NODE_H = 104;

/** The colour of the sequence's first track, so nodes match the grid. */
function seqAccent(seq: SequencePattern | undefined): string {
  const color = seq?.tracks[0]?.color;
  return color ? NODE_ACCENT[color] : 'bg-slate-500';
}

interface DragState {
  nodeId: string;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  dx: number;
  dy: number;
  moved: boolean;
}

interface PanState {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startPanX: number;
  startPanY: number;
}

function buildCurvedEdgePath(
  from: FlowGraphNode,
  to: FlowGraphNode,
  isBackward: boolean,
  offsetIdx: number
): { path: string; labelX: number; labelY: number } {
  const x1 = from.x + GRAPH_NODE_W;
  const y1 = from.y + GRAPH_NODE_H / 2 + offsetIdx * 10;
  const x2 = to.x;
  const y2 = to.y + GRAPH_NODE_H / 2 + offsetIdx * 10;

  if (isBackward || to.x <= from.x + 20) {
    // Arc over the top or bottom for return/loopback edges
    const sx = from.x + GRAPH_NODE_W / 2;
    const sy = from.y;
    const tx = to.x + GRAPH_NODE_W / 2;
    const ty = to.y;
    const arcY = Math.min(sy, ty) - 70 - offsetIdx * 24;
    const path = `M ${sx} ${sy} C ${sx} ${arcY}, ${tx} ${arcY}, ${tx} ${ty}`;
    return { path, labelX: (sx + tx) / 2, labelY: arcY + 14 };
  }

  const dx = Math.max(40, (x2 - x1) * 0.45);
  const path = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  return { path, labelX: (x1 + x2) / 2, labelY: (y1 + y2) / 2 - 8 };
}

export const SongFlowView: React.FC<SongFlowViewProps> = ({
  sequences,
  activeSeqIndex,
  songBlocks,
  liveLayers,
  isPlaying,
  songModePlaying,
  activeSongBlockIndex,
  activeSongRepeat,
  stackStep,
  bpm,
  onOpenSequence,
  onAddSongBlock,
  onReorderSongBlock,
  onUpdateSongBlock,
  onRemoveSongBlock,
  onToggleSongBlockLayer,
  onUpdateSongBlockLayer,
  onToggleLiveLayer,
  onUpdateLiveLayer,
  flowArrangement,
  flowRuntime,
  playbackSource,
  captureRouteArmed,
  isExportingWav,
  onUpdateFlowArrangement,
  onLoadNightLine,
  onLoadFullSongDemo,
  onGroupSongBlocksIntoFlow,
  onTogglePlayFlow,
  onLaunchFlowNode,
  onToggleFlowHold,
  onToggleCaptureRoute,
  onToggleUseAlternateExits,
  onExportPlanWav,
}) => {
  const [mode, setMode] = useState<'graph' | 'song' | 'live'>(() =>
    flowArrangement?.enabled ? 'graph' : songBlocks.length > 0 ? 'song' : 'live'
  );
  const [graphSubMode, setGraphSubMode] = useState<'edit' | 'perform'>('edit');
  const [selectedGraphNodeId, setSelectedGraphNodeId] = useState<string | null>(
    () => flowArrangement?.startNodeId ?? flowArrangement?.nodes[0]?.id ?? null
  );
  const [graphDrag, setGraphDrag] = useState<DragState | null>(null);

  const [view, setView] = useState({ zoom: 1, panX: 0, panY: 0 });
  const [drag, setDrag] = useState<DragState | null>(null);
  const [menuNodeId, setMenuNodeId] = useState<string | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewportW, setViewportW] = useState(0);
  const [viewportH, setViewportH] = useState(0);

  // Switch automatically into Graph mode when a FlowArrangement becomes enabled
  useEffect(() => {
    if (flowArrangement?.enabled) {
      setMode('graph');
      setSelectedGraphNodeId((prev) =>
        prev && flowArrangement.nodes.some((n) => n.id === prev)
          ? prev
          : flowArrangement.startNodeId || flowArrangement.nodes[0]?.id || null
      );
    }
  }, [flowArrangement?.enabled, flowArrangement?.startNodeId, flowArrangement?.nodes]);

  const flowPlaying = isPlaying && playbackSource === 'flow';

  // Wrap the chain into rows that fit the canvas at a readable zoom
  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    setViewportW(el.clientWidth);
    setViewportH(el.clientHeight);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      setViewportW(el.clientWidth);
      setViewportH(el.clientHeight);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode]);
  const perRow = viewportW > 0 ? getFlowNodesPerRow(viewportW / FLOW_TARGET_ZOOM - 100) : 4;
  const panRef = useRef<PanState | null>(null);

  // Song playback shows the song chain unless Flow is playing
  useEffect(() => {
    if (songModePlaying) setMode('song');
    else if (flowPlaying) setMode('graph');
  }, [songModePlaying, flowPlaying]);

  const activeSeq = sequences[activeSeqIndex] ?? sequences[0];
  const graph: FlowGraph = useMemo(
    () =>
      mode === 'song'
        ? computeSongFlow(songBlocks, sequences, perRow)
        : computeLiveFlow(activeSeq, liveLayers, sequences),
    [mode, songBlocks, sequences, activeSeq, liveLayers, perRow]
  );

  // Validation & compilation for Graph Flow mode
  const graphValidation = useMemo(
    () =>
      flowArrangement
        ? validateFlowArrangement(flowArrangement, sequences)
        : { valid: false, exportable: false, diagnostics: [] },
    [flowArrangement, sequences]
  );
  const graphCompiled = useMemo(
    () =>
      flowArrangement
        ? compileFlowPlan(flowArrangement, sequences)
        : { ok: false as const, error: 'No Flow graph loaded.', diagnostics: [] },
    [flowArrangement, sequences]
  );

  const graphBounds = useMemo(() => {
    if (!flowArrangement || flowArrangement.nodes.length === 0) {
      return { width: 960, height: 380 };
    }
    const maxX = Math.max(...flowArrangement.nodes.map((n) => n.x + GRAPH_NODE_W + 48));
    const maxY = Math.max(...flowArrangement.nodes.map((n) => n.y + GRAPH_NODE_H + 64));
    return { width: Math.max(760, maxX), height: Math.max(340, maxY) };
  }, [flowArrangement]);

  const fit = useCallback(
    (minZoom = 0.3) => {
      const el = viewportRef.current;
      if (!el) return;
      if (mode === 'graph') {
        setView(fitFlowToViewport(graphBounds, el.clientWidth, el.clientHeight, minZoom));
        return;
      }
      const extra = mode === 'song' ? 100 : 0;
      setView(
        fitFlowToViewport({ width: graph.width + extra, height: graph.height }, el.clientWidth, el.clientHeight, minZoom)
      );
    },
    [graph.width, graph.height, graphBounds, mode]
  );

  const shapeKey =
    mode === 'graph'
      ? `graph:${flowArrangement?.nodes.length ?? 0}:${graphSubMode}:${viewportW}`
      : `${mode}:${perRow}:${graph.nodes.length}:${graph.nodes.map((n) => n.layers.length).join(',')}`;
  useLayoutEffect(() => {
    fit(mode === 'graph' ? 0.35 : 0.65);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shapeKey]);

  const zoomBy = useCallback((factor: number, originX?: number, originY?: number) => {
    setView((v) => {
      const el = viewportRef.current;
      const ox = originX ?? (el ? el.clientWidth / 2 : 0);
      const oy = originY ?? (el ? el.clientHeight / 2 : 0);
      const zoom = Math.max(0.3, Math.min(2, v.zoom * factor));
      const k = zoom / v.zoom;
      return { zoom, panX: ox - (ox - v.panX) * k, panY: oy - (oy - v.panY) * k };
    });
  }, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('[data-testid="flow-node-menu"]')) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - rect.left, e.clientY - rect.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomBy]);

  // ---- Background panning ----
  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('[data-flow-node]') || target.closest('[data-flow-ui]')) return;
    setMenuNodeId(null);
    panRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPanX: view.panX,
      startPanY: view.panY,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer events without an active browser pointer ID
    }
  };
  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== e.pointerId) return;
    setView((v) => ({
      ...v,
      panX: pan.startPanX + (e.clientX - pan.startClientX),
      panY: pan.startPanY + (e.clientY - pan.startClientY),
    }));
  };
  const handleViewportPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (panRef.current?.pointerId === e.pointerId) panRef.current = null;
  };

  // ---- Legacy Song Chain Node click / drag-to-reorder ----
  const handleNodePointerDown = (e: React.PointerEvent<HTMLDivElement>, node: FlowNode) => {
    if ((e.target as HTMLElement).closest('button, select, input')) return;
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer events
    }
    setDrag({
      nodeId: node.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      dx: 0,
      dy: 0,
      moved: false,
    });
  };
  const handleNodePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    setDrag((d) => {
      if (!d || d.pointerId !== e.pointerId) return d;
      const dx = (e.clientX - d.startClientX) / view.zoom;
      const dy = (e.clientY - d.startClientY) / view.zoom;
      return { ...d, dx, dy, moved: d.moved || Math.hypot(dx, dy) > 5 };
    });
  };
  const handleNodePointerUp = (e: React.PointerEvent<HTMLDivElement>, node: FlowNode) => {
    const d = drag;
    setDrag(null);
    if (!d || d.pointerId !== e.pointerId) return;
    if (!d.moved) {
      if (node.seqIndex >= 0) onOpenSequence(node.seqIndex);
      return;
    }
    if (mode !== 'song') return;
    const toIdx = getDropIndexForPoint(graph, node.x + node.width / 2 + d.dx, node.y + node.height / 2 + d.dy);
    if (toIdx !== node.index) onReorderSongBlock(node.index, toIdx);
  };

  // ---- Graph Flow Node click / free-position drag (never reorders playback!) ----
  const handleGraphNodePointerDown = (e: React.PointerEvent<HTMLDivElement>, node: FlowGraphNode) => {
    if ((e.target as HTMLElement).closest('button, select, input')) return;
    e.stopPropagation();
    if (graphSubMode === 'edit') {
      setSelectedGraphNodeId(node.id);
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer events
    }
    setGraphDrag({
      nodeId: node.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      dx: 0,
      dy: 0,
      moved: false,
    });
  };
  const handleGraphNodePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    setGraphDrag((d) => {
      if (!d || d.pointerId !== e.pointerId) return d;
      const dx = (e.clientX - d.startClientX) / view.zoom;
      const dy = (e.clientY - d.startClientY) / view.zoom;
      return { ...d, dx, dy, moved: d.moved || Math.hypot(dx, dy) > 5 };
    });
  };
  const handleGraphNodePointerUp = (e: React.PointerEvent<HTMLDivElement>, node: FlowGraphNode) => {
    const d = graphDrag;
    setGraphDrag(null);
    if (!d || d.pointerId !== e.pointerId) return;
    if (!d.moved) {
      if (graphSubMode === 'perform') {
        onLaunchFlowNode(node.id);
      } else {
        setSelectedGraphNodeId(node.id);
      }
      return;
    }
    // Drag updates visual x/y only, preserving transition order
    if (graphSubMode === 'edit' && flowArrangement) {
      onUpdateFlowArrangement({
        ...flowArrangement,
        nodes: flowArrangement.nodes.map((n) =>
          n.id === node.id
            ? {
                ...n,
                x: Math.max(20, Math.round(n.x + d.dx)),
                y: Math.max(60, Math.round(n.y + d.dy)),
              }
            : n
        ),
      });
    }
  };

  const handleAddGraphNode = () => {
    if (!flowArrangement || flowArrangement.scenes.length === 0 || flowPlaying) return;
    const defaultScene = flowArrangement.scenes[0];
    const maxX = flowArrangement.nodes.reduce((m, n) => Math.max(m, n.x), 40);
    const newNode: FlowGraphNode = {
      id: createUniqueId('node'),
      sceneId: defaultScene.id,
      label: defaultScene.name,
      localRepeats: 1,
      x: maxX + 240,
      y: 120,
    };
    onUpdateFlowArrangement({
      ...flowArrangement,
      nodes: [...flowArrangement.nodes, newNode],
      transitions: [
        ...flowArrangement.transitions,
        {
          id: createUniqueId('tr'),
          sourceNodeId: newNode.id,
          targetNodeId: FLOW_END_TARGET,
          rule: 'default',
          priority: 1,
          label: 'End',
        },
      ],
    });
    setSelectedGraphNodeId(newNode.id);
  };

  const dropIndex =
    drag && drag.moved && mode === 'song'
      ? (() => {
          const node = graph.nodes.find((n) => n.id === drag.nodeId);
          return node
            ? getDropIndexForPoint(graph, node.x + node.width / 2 + drag.dx, node.y + node.height / 2 + drag.dy)
            : -1;
        })()
      : -1;

  // ---- Playhead ----
  const isNodeLive = (node: FlowNode) =>
    mode === 'song' ? songModePlaying && node.index === activeSongBlockIndex : isPlaying && !songModePlaying;
  const playingNode = graph.nodes.find(isNodeLive);
  const onLastPass = playingNode ? activeSongRepeat >= playingNode.repeats - 1 : false;

  const playingNodeId = playingNode?.id;
  useEffect(() => {
    if (mode === 'graph' || !playingNodeId || drag) return;
    const node = graph.nodes.find((n) => n.id === playingNodeId);
    const el = viewportRef.current;
    if (!node || !el) return;
    setView((v) => {
      const pan = panToShowNode(node, v, el.clientWidth, el.clientHeight);
      return pan === null ? v : { ...v, ...pan };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playingNodeId, mode]);

  const lastNode = graph.nodes[graph.nodes.length - 1];
  const centerY = lastNode ? lastNode.y + lastNode.height / 2 : 0;
  const addX = lastNode ? lastNode.x + lastNode.width + 52 : 48;
  const menuNode = graph.nodes.find((n) => n.id === menuNodeId) ?? null;

  const selectedGraphNode =
    flowArrangement?.nodes.find((n) => n.id === selectedGraphNodeId) ?? null;

  return (
    <div className="flex-1 flex flex-col gap-2 min-h-[480px]">
      {/* Flow toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Flow Source"
            className="flex items-center bg-[#0c0f16] border border-[#222836] rounded p-0.5 text-[11px]"
          >
            <button
              type="button"
              data-testid="flow-mode-graph"
              onClick={() => setMode('graph')}
              aria-pressed={mode === 'graph'}
              className={`px-2 py-1 rounded font-semibold flex items-center gap-1 cursor-pointer ${
                mode === 'graph' ? 'bg-teal-500 text-slate-950' : 'text-[#9aa5ba] hover:text-white'
              }`}
            >
              <GitBranch className="w-3 h-3" />
              <span>Graph Flow</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('song')}
              aria-pressed={mode === 'song'}
              className={`px-2 py-1 rounded font-semibold cursor-pointer ${
                mode === 'song' ? 'bg-sky-500 text-slate-950' : 'text-[#9aa5ba] hover:text-white'
              }`}
            >
              Song Chain
            </button>
            <button
              type="button"
              onClick={() => setMode('live')}
              disabled={songModePlaying}
              aria-pressed={mode === 'live'}
              className={`px-2 py-1 rounded font-semibold cursor-pointer disabled:opacity-40 ${
                mode === 'live' ? 'bg-amber-500 text-slate-950' : 'text-[#9aa5ba] hover:text-white'
              }`}
            >
              Live Loop
            </button>
          </div>

          {mode === 'graph' && flowArrangement && (
            <div
              role="group"
              aria-label="Graph Flow Mode"
              className="flex items-center bg-[#0c0f16] border border-[#222836] rounded p-0.5 text-[11px]"
            >
              <button
                type="button"
                data-testid="flow-submode-edit"
                onClick={() => setGraphSubMode('edit')}
                aria-pressed={graphSubMode === 'edit'}
                className={`px-2 py-1 rounded font-semibold cursor-pointer ${
                  graphSubMode === 'edit' ? 'bg-amber-500 text-slate-950' : 'text-[#9aa5ba] hover:text-white'
                }`}
              >
                Edit
              </button>
              <button
                type="button"
                data-testid="flow-submode-perform"
                onClick={() => setGraphSubMode('perform')}
                aria-pressed={graphSubMode === 'perform'}
                className={`px-2 py-1 rounded font-semibold cursor-pointer ${
                  graphSubMode === 'perform' ? 'bg-emerald-500 text-slate-950' : 'text-[#9aa5ba] hover:text-white'
                }`}
              >
                Perform
              </button>
            </div>
          )}

          <span className="font-mono text-[11px] text-[#7f8ba3]" data-testid="flow-summary">
            {mode === 'graph'
              ? flowArrangement
                ? graphCompiled.ok
                  ? `${flowArrangement.nodes.length} nodes · ${graphCompiled.totalBars} bars · ${flowArrangement.scenes.length} scenes`
                  : `${flowArrangement.nodes.length} nodes · ${graphCompiled.error}`
                : 'No Flow graph yet'
              : mode === 'song'
                ? `${graph.nodes.length} ${graph.nodes.length === 1 ? 'node' : 'nodes'} · ${graph.totalBars} ${graph.totalBars === 1 ? 'bar' : 'bars'} · loops to start`
                : `${activeSeq?.name ?? ''} · ${graph.nodes[0]?.bars ?? 1} bar loop`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5" data-flow-ui>
          {mode === 'graph' && flowArrangement && (
            <>
              <button
                type="button"
                data-testid="flow-play-btn"
                onClick={onTogglePlayFlow}
                className={`px-2.5 py-1 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer ${
                  flowPlaying
                    ? 'bg-rose-600 hover:bg-rose-500 text-white'
                    : 'bg-teal-500 hover:bg-teal-400 text-slate-950'
                }`}
              >
                {flowPlaying ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
                <span>{flowPlaying ? 'Stop' : 'Play Flow'}</span>
              </button>

              <button
                type="button"
                data-testid="flow-capture-route-btn"
                aria-pressed={captureRouteArmed}
                onClick={onToggleCaptureRoute}
                className={`px-2 py-1 rounded text-[11px] font-semibold flex items-center gap-1 border cursor-pointer ${
                  captureRouteArmed
                    ? 'bg-rose-600/25 border-rose-400 text-rose-200'
                    : 'bg-[#171c29] hover:bg-[#222a3d] border-[#2a3348] text-[#cbd5e1]'
                }`}
              >
                <Circle className={`w-2.5 h-2.5 ${captureRouteArmed ? 'fill-rose-500 text-rose-400' : 'fill-current'}`} />
                <span>{captureRouteArmed ? 'Capturing' : 'Capture Route'}</span>
              </button>

              <button
                type="button"
                data-testid="flow-hold-btn"
                aria-pressed={!!flowRuntime?.hold}
                onClick={onToggleFlowHold}
                className={`px-2 py-1 rounded text-[11px] font-semibold flex items-center gap-1 border cursor-pointer ${
                  flowRuntime?.hold
                    ? 'bg-amber-500 text-slate-950 border-amber-300'
                    : 'bg-[#171c29] hover:bg-[#222a3d] border-[#2a3348] text-amber-200'
                }`}
              >
                {flowRuntime?.hold ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                <span>Hold</span>
              </button>

              <button
                type="button"
                data-testid="flow-alt-exit-btn"
                aria-pressed={!!flowArrangement.useAlternateExits}
                onClick={onToggleUseAlternateExits}
                className={`px-2 py-1 rounded text-[11px] font-semibold border cursor-pointer ${
                  flowArrangement.useAlternateExits
                    ? 'bg-violet-600/25 border-violet-400 text-violet-200'
                    : 'bg-[#171c29] hover:bg-[#222a3d] border-[#2a3348] text-[#9aa5ba]'
                }`}
              >
                Skip Bridge
              </button>

              {graphSubMode === 'edit' && (
                <button
                  type="button"
                  disabled={flowPlaying}
                  onClick={handleAddGraphNode}
                  className="px-2 py-1 rounded bg-[#1a2233] hover:bg-[#25314a] disabled:opacity-40 border border-teal-500/40 text-teal-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Node</span>
                </button>
              )}

              <button
                type="button"
                onClick={onExportPlanWav}
                disabled={isExportingWav || !graphCompiled.ok}
                className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                <span>Plan WAV</span>
              </button>
            </>
          )}

          <button
            type="button"
            data-testid="flow-load-full-demo-btn"
            onClick={onLoadFullSongDemo}
            title="Load Midnight Skyline — 9-section full song demo (56 bars · 102 BPM)"
            className="px-2 py-1 rounded bg-violet-600/25 hover:bg-violet-600/40 border border-violet-400/50 text-violet-100 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Sparkles className="w-3 h-3" />
            <span>Full Demo</span>
          </button>

          <button
            type="button"
            onClick={onLoadNightLine}
            title="Load Night Line 64-bar branching reference song"
            className="px-2 py-1 rounded bg-[#1a2030] hover:bg-[#252e44] border border-amber-500/40 text-amber-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Sparkles className="w-3 h-3" />
            <span>Night Line</span>
          </button>

          <div className="inline-flex items-center gap-0.5 rounded bg-[#151a27] border border-[#242c40] p-0.5 ml-auto">
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => zoomBy(1 / 1.2)}
              className="p-1 rounded hover:bg-[#252e44] text-[#b8c3d8] cursor-pointer"
            >
              <ZoomOut className="w-3 h-3" />
            </button>
            <span className="font-mono text-[10px] text-[#8b97b0] w-8 text-center">{Math.round(view.zoom * 100)}%</span>
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => zoomBy(1.2)}
              className="p-1 rounded hover:bg-[#252e44] text-[#b8c3d8] cursor-pointer"
            >
              <ZoomIn className="w-3 h-3" />
            </button>
            <button
              type="button"
              aria-label="Fit to screen"
              onClick={() => fit(mode === 'graph' ? 0.35 : 0.65)}
              className="p-1 rounded hover:bg-[#252e44] text-[#b8c3d8] cursor-pointer"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Area: Branching Graph Flow OR Legacy Song Chain / Live Loop */}
      {mode === 'graph' ? (
        !flowArrangement || flowArrangement.nodes.length === 0 ? (
          <div
            data-testid="flow-graph-empty"
            className="flex-1 min-h-[440px] flex flex-col items-center justify-center gap-3 rounded-md border border-[#212736] bg-[#090c12] p-6 text-center"
          >
            <GitBranch className="w-6 h-6 text-teal-400" />
            <div className="max-w-md">
              <h3 className="text-sm font-semibold text-white">Create a Branching Flow Graph</h3>
              <p className="text-xs text-[#8d98ae] mt-1">
                Load <strong>Night Line</strong> to inspect a 64-bar song with counted returns, Skip Bridge alternate exits, and End rules — or group your current Song blocks into reusable Scenes.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                data-testid="flow-load-full-demo-btn"
                onClick={onLoadFullSongDemo}
                className="px-3.5 py-2 rounded bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Load Full Demo (9 Sections · 56 Bars)</span>
              </button>
              <button
                type="button"
                data-testid="flow-load-night-line-btn"
                onClick={onLoadNightLine}
                className="px-3.5 py-2 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Load Night Line (64 Bars)</span>
              </button>
              <button
                type="button"
                onClick={onGroupSongBlocksIntoFlow}
                className="px-3.5 py-2 rounded bg-teal-600/25 hover:bg-teal-600/40 border border-teal-500/50 text-teal-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Group Song Blocks → Flow</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col lg:flex-row gap-2.5 min-h-[440px]">
            {/* Branching Graph Canvas */}
            <div
              ref={viewportRef}
              data-testid="flow-graph-canvas"
              onPointerDown={handleViewportPointerDown}
              onPointerMove={handleViewportPointerMove}
              onPointerUp={handleViewportPointerUp}
              onPointerCancel={handleViewportPointerUp}
              className="relative flex-1 min-h-[440px] overflow-hidden rounded-md border border-[#212736] cursor-grab active:cursor-grabbing select-none touch-none"
              style={{
                backgroundColor: '#090c12',
                backgroundImage: 'radial-gradient(circle, #1c2332 1px, transparent 1px)',
                backgroundSize: `${20 * view.zoom}px ${20 * view.zoom}px`,
                backgroundPosition: `${view.panX}px ${view.panY}px`,
              }}
            >
              {/* Live Perform HUD */}
              {flowPlaying && flowRuntime && (
                <div
                  data-flow-ui
                  data-testid="flow-perform-hud"
                  className="absolute top-2.5 left-2.5 right-2.5 z-30 flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded bg-[#0c121e]/95 border border-teal-500/45 font-mono text-[11px]"
                >
                  <div className="flex flex-wrap items-center gap-2 text-[#e5ebf5]">
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500 text-slate-950 font-bold">LIVE</span>
                    <span>
                      Section:{' '}
                      <strong className="text-sky-300">
                        {flowArrangement.scenes.find((s) => s.id === flowRuntime.currentSceneId)?.name}
                      </strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Bar {Math.floor(flowRuntime.localStep / 16) + 1}</span>
                    {flowRuntime.pendingLaunch && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-300 font-bold">
                          QUEUED →{' '}
                          {flowArrangement.scenes.find((s) => s.id === flowRuntime.pendingLaunch!.sceneId)?.name} (Bar{' '}
                          {flowRuntime.pendingLaunch.targetBar})
                        </span>
                      </>
                    )}
                    {flowRuntime.hold && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 font-bold">HELD</span>
                    )}
                  </div>
                  <span className="text-[#8894aa]">
                    {graphSubMode === 'perform' ? 'Click any node to queue next bar' : 'Switch to Perform to launch nodes'}
                  </span>
                </div>
              )}

              <div
                className="absolute left-0 top-0 origin-top-left"
                style={{
                  width: graphBounds.width,
                  height: graphBounds.height,
                  transform: `translate(${view.panX}px, ${view.panY}px) scale(${view.zoom})`,
                }}
              >
                {/* Branching Transition Arrows */}
                <svg
                  width={graphBounds.width}
                  height={graphBounds.height}
                  className="absolute inset-0 overflow-visible pointer-events-none"
                >
                  <defs>
                    <marker id="gf-arrow-default" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                      <path d="M 0 0 L 10 5 L 0 10 z" fill="#5b6b8a" />
                    </marker>
                    <marker id="gf-arrow-return" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                      <path d="M 0 0 L 10 5 L 0 10 z" fill="#f59e0b" />
                    </marker>
                    <marker id="gf-arrow-alt" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                      <path d="M 0 0 L 10 5 L 0 10 z" fill="#a78bfa" />
                    </marker>
                  </defs>

                  {flowArrangement.transitions.map((tr, trIdx) => {
                    const from = flowArrangement.nodes.find((n) => n.id === tr.sourceNodeId);
                    if (!from) return null;
                    if (tr.targetNodeId === FLOW_END_TARGET) {
                      const sx = from.x + GRAPH_NODE_W;
                      const sy = from.y + GRAPH_NODE_H / 2;
                      return (
                        <g key={tr.id}>
                          <path
                            d={`M ${sx} ${sy} L ${sx + 44} ${sy}`}
                            stroke="#fb7185"
                            strokeWidth={2}
                            fill="none"
                          />
                          <rect
                            x={sx + 44}
                            y={sy - 11}
                            width={42}
                            height={22}
                            rx={4}
                            fill="#3f1120"
                            stroke="#fb7185"
                            strokeWidth={1.5}
                          />
                          <text
                            x={sx + 65}
                            y={sy + 4}
                            textAnchor="middle"
                            className="fill-rose-200 font-mono font-bold"
                            fontSize="10"
                          >
                            END
                          </text>
                        </g>
                      );
                    }
                    const to = flowArrangement.nodes.find((n) => n.id === tr.targetNodeId);
                    if (!to) return null;

                    const isReturn = tr.rule === 'countedReturn';
                    const isAlt = tr.rule === 'alternate';
                    const { path, labelX, labelY } = buildCurvedEdgePath(from, to, isReturn, trIdx % 2);
                    const stroke = isReturn ? '#f59e0b' : isAlt ? '#a78bfa' : '#5b6b8a';
                    const markerId = isReturn ? 'gf-arrow-return' : isAlt ? 'gf-arrow-alt' : 'gf-arrow-default';
                    const edgeLabel =
                      tr.label ||
                      (isReturn ? `Return ×${tr.limit ?? 1}` : isAlt ? 'Alternate' : '');

                    return (
                      <g key={tr.id}>
                        <path
                          d={path}
                          fill="none"
                          stroke={stroke}
                          strokeWidth={isAlt && flowArrangement.useAlternateExits ? 3 : 2}
                          strokeDasharray={isAlt ? '6 5' : undefined}
                          markerEnd={`url(#${markerId})`}
                        />
                        {edgeLabel && (
                          <text
                            x={labelX}
                            y={labelY}
                            textAnchor="middle"
                            className="font-mono"
                            fontSize="10"
                            fill={isReturn ? '#fcd34d' : isAlt ? '#c4b5fd' : '#94a3b8'}
                          >
                            {edgeLabel}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>

                {/* Graph Nodes */}
                {flowArrangement.nodes.map((node) => {
                  const scene = flowArrangement.scenes.find((s) => s.id === node.sceneId);
                  const bars = scene ? Math.max(1, Math.round(getSceneDurationSteps(scene, sequences) / 16)) : 0;
                  const isStart = flowArrangement.startNodeId === node.id;
                  const isSelected = graphSubMode === 'edit' && selectedGraphNodeId === node.id;
                  const isActive = flowPlaying && flowRuntime?.currentNodeId === node.id;
                  const isQueued = flowPlaying && flowRuntime?.pendingLaunch?.nodeId === node.id;
                  const isDragging = graphDrag?.nodeId === node.id && graphDrag.moved;
                  const displayName = node.label || scene?.name || node.id;
                  const firstSeqId = scene?.blocks[0]?.seqId;
                  const firstSeqIdx = firstSeqId ? sequences.findIndex((s) => s.id === firstSeqId) : -1;

                  return (
                    <div
                      key={node.id}
                      data-flow-node
                      data-testid={`graph-node-${node.id}`}
                      onPointerDown={(e) => handleGraphNodePointerDown(e, node)}
                      onPointerMove={handleGraphNodePointerMove}
                      onPointerUp={(e) => handleGraphNodePointerUp(e, node)}
                      onPointerCancel={() => setGraphDrag(null)}
                      style={{
                        left: node.x,
                        top: node.y,
                        width: GRAPH_NODE_W,
                        height: GRAPH_NODE_H,
                        transform: isDragging ? `translate(${graphDrag!.dx}px, ${graphDrag!.dy}px)` : undefined,
                      }}
                      className={`absolute rounded-lg border p-2.5 flex flex-col justify-between shadow-lg select-none ${
                        isDragging ? 'z-30 cursor-grabbing opacity-80' : 'z-10 cursor-pointer'
                      } ${
                        isActive
                          ? 'bg-sky-950/65 border-sky-400 ring-2 ring-sky-400/45'
                          : isQueued
                            ? 'bg-amber-950/55 border-amber-400 ring-2 ring-amber-400/40'
                            : isSelected
                              ? 'bg-[#161e30] border-teal-400 ring-2 ring-teal-400/35'
                              : 'bg-[#121722] border-[#2a3348] hover:border-[#425070]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                              scene ? NODE_ACCENT[scene.color] : 'bg-slate-500'
                            }`}
                          />
                          <span className="text-xs font-bold text-white truncate" title={displayName}>
                            {displayName}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {isStart && (
                            <span className="px-1 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/50 font-mono text-[9px] font-bold text-emerald-300">
                              START
                            </span>
                          )}
                          {firstSeqIdx >= 0 && graphSubMode === 'edit' && (
                            <button
                              type="button"
                              aria-label={`Edit ${displayName} in Grid`}
                              onClick={() => onOpenSequence(firstSeqIdx)}
                              className="p-0.5 rounded text-[#8d98ae] hover:text-amber-300 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="font-mono text-[10px] text-[#8d98ae] flex items-center justify-between">
                        <span>
                          {bars} {bars === 1 ? 'bar' : 'bars'} · ×{node.localRepeats}
                        </span>
                        {isActive && (
                          <span className="px-1.5 py-0.5 rounded bg-sky-400 text-slate-950 font-bold">
                            {flowRuntime?.hold ? 'HELD' : 'PLAYING'}
                          </span>
                        )}
                        {!isActive && isQueued && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 font-bold">
                            QUEUED · B{flowRuntime?.pendingLaunch?.targetBar}
                          </span>
                        )}
                      </div>

                      <div className="font-mono text-[9px] text-[#6d7990] truncate">
                        {scene ? `${scene.blocks.length} block${scene.blocks.length === 1 ? '' : 's'}` : 'Missing scene'}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="absolute left-2 bottom-2 font-mono text-[10px] text-[#5c6884] pointer-events-none">
                {graphSubMode === 'edit'
                  ? 'Drag nodes to arrange layout (never changes playback order) · click a node to edit transitions'
                  : 'Perform mode: click any node to queue on the next bar (click again to cancel)'}
              </div>
            </div>

            {/* Docked Transition Inspector (Edit mode) */}
            {graphSubMode === 'edit' && (
              <TransitionInspector
                arrangement={flowArrangement}
                selectedNode={selectedGraphNode}
                validation={graphValidation}
                compiled={graphCompiled}
                bpm={bpm}
                isLockedWhilePlaying={flowPlaying}
                onUpdateArrangement={onUpdateFlowArrangement}
                onSelectNode={setSelectedGraphNodeId}
              />
            )}
          </div>
        )
      ) : (
        /* Legacy Song Chain / Live Loop Canvas (Preserved 100%) */
        <div
          ref={viewportRef}
          data-testid="flow-canvas"
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handleViewportPointerMove}
          onPointerUp={handleViewportPointerUp}
          onPointerCancel={handleViewportPointerUp}
          className="relative flex-1 min-h-[440px] overflow-hidden rounded-md border border-[#212736] cursor-grab active:cursor-grabbing select-none touch-none"
          style={{
            backgroundColor: '#090c12',
            backgroundImage: 'radial-gradient(circle, #1c2332 1px, transparent 1px)',
            backgroundSize: `${20 * view.zoom}px ${20 * view.zoom}px`,
            backgroundPosition: `${view.panX}px ${view.panY}px`,
          }}
        >
          {mode === 'song' && graph.nodes.length === 0 ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs text-[#7c88a1]">
              <span>No blocks in the song yet.</span>
              <button
                type="button"
                data-flow-ui
                onClick={() => activeSeq && onAddSongBlock(activeSeq.id)}
                className="px-2.5 py-1 rounded bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/45 text-sky-200 font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Start with {activeSeq?.name}
              </button>
            </div>
          ) : (
            <div
              className="absolute left-0 top-0 origin-top-left"
              style={{
                width: graph.width + 160,
                height: graph.height,
                transform: `translate(${view.panX}px, ${view.panY}px) scale(${view.zoom})`,
              }}
            >
              {/* Arrows */}
              <svg width={graph.width + 160} height={graph.height} className="absolute inset-0 overflow-visible pointer-events-none">
                <defs>
                  <marker id="flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                    <path d="M 0 0 L 10 5 L 0 10 z" fill="#5b6b8a" />
                  </marker>
                  <marker id="flow-arrow-hot" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                    <path d="M 0 0 L 10 5 L 0 10 z" fill="#38bdf8" />
                  </marker>
                </defs>
                {graph.edges.map((edge) => {
                  const hot = playingNode?.id === edge.from && onLastPass;
                  return (
                    <g key={edge.id} data-testid={`flow-edge-${edge.kind}`}>
                      <path
                        d={edge.path}
                        fill="none"
                        stroke={hot ? '#38bdf8' : edge.kind === 'loop' ? '#3a4560' : '#4a5878'}
                        strokeWidth={hot ? 3 : 2}
                        strokeDasharray={edge.kind === 'loop' ? '6 6' : undefined}
                        markerEnd={`url(#${hot ? 'flow-arrow-hot' : 'flow-arrow'})`}
                        className={hot ? 'animate-pulse' : undefined}
                      />
                      {edge.kind === 'loop' && (
                        <text x={edge.labelX} y={edge.labelY} textAnchor="middle" className="fill-[#6d7a96] font-mono" fontSize="11">
                          ↺ loop back to start
                        </text>
                      )}
                    </g>
                  );
                })}
                {mode === 'song' && lastNode && (
                  <path
                    d={`M ${lastNode.x + lastNode.width} ${centerY} L ${addX - 18} ${centerY}`}
                    stroke="#2b3447"
                    strokeWidth={2}
                    strokeDasharray="3 5"
                    fill="none"
                  />
                )}
                {dropIndex >= 0 && graph.nodes[dropIndex] && (
                  <rect
                    x={graph.nodes[dropIndex].x - 6}
                    y={graph.nodes[dropIndex].y - 6}
                    width={graph.nodes[dropIndex].width + 12}
                    height={graph.nodes[dropIndex].height + 12}
                    rx={12}
                    fill="none"
                    stroke="#f59e0b"
                    strokeDasharray="5 4"
                    strokeWidth={2}
                  />
                )}
              </svg>

              {/* Nodes */}
              {graph.nodes.map((node) => {
                const seq = node.seqIndex >= 0 ? sequences[node.seqIndex] : undefined;
                const live = isNodeLive(node);
                const progress = live
                  ? mode === 'song'
                    ? getFlowNodeProgress(node, activeSongRepeat, stackStep)
                    : getFlowNodeProgress(node, 0, stackStep % (node.bars * 16))
                  : 0;
                const isDragging = drag?.nodeId === node.id && drag.moved;
                const isEditing = mode === 'live' || node.seqIndex === activeSeqIndex;
                return (
                  <div
                    key={node.id}
                    data-flow-node
                    data-testid={`flow-node-${node.index}`}
                    aria-label={`Node ${node.index + 1}: ${node.seqName}`}
                    onPointerDown={(e) => handleNodePointerDown(e, node)}
                    onPointerMove={handleNodePointerMove}
                    onPointerUp={(e) => handleNodePointerUp(e, node)}
                    onPointerCancel={() => setDrag(null)}
                    title={mode === 'song' ? 'Click to edit this sequence · drag to reorder' : 'Click to edit this sequence'}
                    className={`absolute rounded-lg border flex flex-col overflow-hidden shadow-lg transition-shadow ${
                      isDragging ? 'z-30 cursor-grabbing opacity-70 shadow-2xl' : 'z-10 cursor-pointer'
                    } ${
                      node.missing
                        ? 'border-rose-500/60 bg-[#1a0f14]'
                        : live
                          ? 'border-sky-400 bg-[#0f1b2a] ring-2 ring-sky-400/40'
                          : 'border-[#2a3348] bg-[#121722] hover:border-[#3e4a66]'
                    }`}
                    style={{
                      left: node.x,
                      top: node.y,
                      width: node.width,
                      height: node.height,
                      transform: isDragging ? `translate(${drag!.dx}px, ${drag!.dy}px)` : undefined,
                      transition: isDragging ? 'none' : undefined,
                    }}
                  >
                    <div className="flex items-center gap-2 px-2.5 pt-2">
                      <span
                        className={`font-mono text-[11px] font-bold px-1.5 py-0.5 rounded ${
                          live ? 'bg-sky-500 text-slate-950' : 'bg-[#1c2233] text-[#9aa5ba]'
                        }`}
                      >
                        {mode === 'song' ? String(node.index + 1).padStart(2, '0') : 'LIVE'}
                      </span>
                      <span className={`w-2 h-2 rounded-full shrink-0 ${seqAccent(seq)}`} />
                      <span className="text-xs font-semibold text-[#e5ebf5] truncate flex-1" title={node.seqName}>
                        {node.seqName}
                      </span>
                      <button
                        type="button"
                        aria-label={`Node ${node.index + 1} options`}
                        onClick={() => setMenuNodeId((id) => (id === node.id ? null : node.id))}
                        className="p-0.5 rounded text-[#8c97ad] hover:text-white hover:bg-[#222a3c] cursor-pointer"
                      >
                        <MoreHorizontal className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 px-2.5 pt-1.5 font-mono text-[10px] text-[#8a96ad]">
                      <span>
                        {node.seqIndex >= 0 ? `Seq ${node.seqIndex + 1}` : 'Missing'} · {node.bars}{' '}
                        {node.bars === 1 ? 'bar' : 'bars'}
                      </span>
                      {mode === 'song' ? (
                        node.repeats > 1 && (
                          <span className="flex items-center gap-0.5 px-1 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 font-semibold">
                            <Repeat className="w-2.5 h-2.5" />×{node.repeats}
                          </span>
                        )
                      ) : (
                        <span className="flex items-center gap-0.5 px-1 rounded bg-teal-500/15 border border-teal-500/40 text-teal-300 font-semibold">
                          <Repeat className="w-2.5 h-2.5" />loop
                        </span>
                      )}
                      {isEditing && mode === 'song' && (
                        <span className="flex items-center gap-0.5 text-amber-300/80" title="Open in Grid">
                          <Pencil className="w-2.5 h-2.5" />
                        </span>
                      )}
                    </div>

                    <div className="flex flex-col gap-1 px-2.5 pt-2">
                      {node.layers.map((layer) => (
                        <div
                          key={layer.seqId}
                          className={`flex items-center gap-1.5 h-5 px-1.5 rounded border text-[10px] ${
                            layer.missing
                              ? 'border-rose-500/40 text-rose-300'
                              : layer.muted
                                ? 'border-[#252d3e] text-[#5f6a80] line-through'
                                : 'border-teal-500/40 bg-teal-950/40 text-teal-200'
                          }`}
                        >
                          <Layers className="w-2.5 h-2.5 shrink-0" />
                          <span className="truncate flex-1">{layer.name}</span>
                          <span className="font-mono text-[9px] opacity-75">
                            {layer.bars}B · {Math.round(layer.volume * 100)}%
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="mt-auto px-2.5 pb-2">
                      <div className="flex items-center justify-between font-mono text-[10px] text-[#6d7890] pb-1">
                        <span>
                          {mode === 'song'
                            ? `Bar ${node.startBar + 1}–${node.startBar + Math.max(1, node.totalBars)}`
                            : `${node.layers.filter((l) => !l.muted && !l.missing).length + 1} playing`}
                        </span>
                        {live && mode === 'song' && (
                          <span className="text-sky-300" data-testid="flow-pass">
                            Pass {Math.min(node.repeats, activeSongRepeat + 1)}/{node.repeats}
                          </span>
                        )}
                      </div>
                      <div className="h-1 rounded bg-[#1c2333] overflow-hidden">
                        <div className="h-full bg-sky-400" style={{ width: `${Math.round(progress * 100)}%` }} />
                      </div>
                    </div>
                  </div>
                );
              })}

              {mode === 'song' && lastNode && (
                <button
                  type="button"
                  data-flow-ui
                  aria-label="Add block to chain"
                  title={`Add ${activeSeq?.name ?? 'sequence'} to the end of the chain`}
                  onClick={() => activeSeq && onAddSongBlock(activeSeq.id)}
                  className="absolute z-10 w-9 h-9 -translate-y-1/2 rounded-full border-2 border-dashed border-[#3a4560] bg-[#0f131c] hover:border-sky-400 hover:text-sky-300 text-[#7f8ba3] flex items-center justify-center cursor-pointer"
                  style={{ left: addX - 18, top: centerY }}
                >
                  <Plus className="w-4 h-4" />
                </button>
              )}
            </div>
          )}

          {/* Node options menu */}
          {menuNode && (() => {
            const nodeLeft = menuNode.x * view.zoom + view.panX;
            const nodeTop = menuNode.y * view.zoom + view.panY;
            const nodeBottom = (menuNode.y + menuNode.height) * view.zoom + view.panY;
            const menuLeft = Math.max(8, Math.min(nodeLeft, viewportW - 268));
            const spaceBelow = viewportH - (nodeBottom + 8) - 8;
            const spaceAbove = nodeTop - 8 - 8;
            const above = nodeBottom + 8 + 230 > viewportH && spaceAbove > spaceBelow;
            const menuMaxH = Math.max(80, Math.min(viewportH - 16, above ? spaceAbove : spaceBelow));
            return (
              <div
                data-flow-ui
                data-testid="flow-node-menu"
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute z-40 w-[260px] rounded-lg border border-[#2f3a52] bg-[#0f131c] shadow-2xl p-2.5 flex flex-col gap-2 text-xs"
                style={{
                  left: menuLeft,
                  ...(above ? { bottom: Math.max(8, viewportH - nodeTop + 8) } : { top: nodeBottom + 8 }),
                  maxHeight: menuMaxH,
                  overflowY: 'auto',
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#e5ebf5]">
                    {mode === 'song' ? `Node ${menuNode.index + 1}` : 'Live loop'}
                  </span>
                  <button
                    type="button"
                    aria-label="Close node options"
                    onClick={() => setMenuNodeId(null)}
                    className="p-0.5 text-[#8c97ad] hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {mode === 'song' && (
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Node sequence"
                      value={menuNode.seqId}
                      onChange={(e) => onUpdateSongBlock(menuNode.id, { seqId: e.target.value })}
                      className="flex-1 min-w-0 bg-[#0b0e15] border border-[#2a3348] rounded px-1.5 py-1 text-[11px] text-[#e5ebf5] cursor-pointer"
                    >
                      {sequences.map((s, sIdx) => (
                        <option key={s.id} value={s.id}>
                          Seq {sIdx + 1}: {s.name}
                        </option>
                      ))}
                    </select>
                    <label className="flex items-center gap-1 font-mono text-[#a6b2c7]">
                      <Repeat className="w-3 h-3" />
                      <select
                        aria-label="Node repeats"
                        value={menuNode.repeats}
                        onChange={(e) => onUpdateSongBlock(menuNode.id, { repeats: Number(e.target.value) })}
                        className="bg-[#0b0e15] border border-[#2a3348] rounded px-1 py-1 text-[11px] text-amber-300 cursor-pointer"
                      >
                        {[1, 2, 3, 4, 6, 8].map((r) => (
                          <option key={r} value={r}>
                            ×{r}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}

                <div className="flex flex-col gap-1">
                  <span className="flex items-center gap-1 text-[10px] font-mono uppercase tracking-wide text-teal-300/80">
                    <Layers className="w-3 h-3" /> Layers
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {sequences.map((s, sIdx) => {
                      if (s.id === menuNode.seqId) return null;
                      const slots = mode === 'song' ? songBlocks.find((b) => b.id === menuNode.id)?.layers : liveLayers;
                      return (
                        <LayerChip
                          key={s.id}
                          label={`Seq ${sIdx + 1}`}
                          title={`Layer "${s.name}"`}
                          slot={slots?.find((l) => l.seqId === s.id)}
                          onToggle={() =>
                            mode === 'song' ? onToggleSongBlockLayer(menuNode.id, s.id) : onToggleLiveLayer(s.id)
                          }
                          onUpdate={(changes) =>
                            mode === 'song'
                              ? onUpdateSongBlockLayer(menuNode.id, s.id, changes)
                              : onUpdateLiveLayer(s.id, changes)
                          }
                        />
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1 border-t border-[#1f2636]">
                  {menuNode.seqIndex >= 0 ? (
                    <button
                      type="button"
                      onClick={() => onOpenSequence(menuNode.seqIndex)}
                      className="flex items-center gap-1 text-amber-300 hover:text-amber-200 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" /> Edit in Grid
                    </button>
                  ) : (
                    <span />
                  )}
                  {mode === 'song' && (
                    <button
                      type="button"
                      onClick={() => {
                        onRemoveSongBlock(menuNode.id);
                        setMenuNodeId(null);
                      }}
                      className="flex items-center gap-1 text-rose-300 hover:text-rose-200 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" /> Remove node
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

          <div className="absolute left-2 bottom-2 font-mono text-[10px] text-[#55607a] pointer-events-none">
            Drag empty space to pan · scroll to zoom{mode === 'song' ? ' · drag a node to reorder' : ''}
          </div>
        </div>
      )}
    </div>
  );
};
