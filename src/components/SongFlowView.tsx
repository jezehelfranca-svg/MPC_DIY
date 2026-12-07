import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Layers,
  Maximize2,
  MoreHorizontal,
  Pencil,
  Plus,
  Repeat,
  Trash2,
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
import type { LayerSlot, PadAccentColor, SequencePattern, SongBlock } from '../engine/sequencerLogic';
import { LayerChip } from './LayerChip';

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
  onOpenSequence: (seqIndex: number) => void;
  onAddSongBlock: (seqId: string) => void;
  onReorderSongBlock: (fromIdx: number, toIdx: number) => void;
  onUpdateSongBlock: (blockId: string, patch: Partial<Pick<SongBlock, 'seqId' | 'repeats'>>) => void;
  onRemoveSongBlock: (blockId: string) => void;
  onToggleSongBlockLayer: (blockId: string, seqId: string) => void;
  onUpdateSongBlockLayer: (blockId: string, seqId: string, changes: LayerChanges) => void;
  onToggleLiveLayer: (seqId: string) => void;
  onUpdateLiveLayer: (seqId: string, changes: LayerChanges) => void;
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
  onOpenSequence,
  onAddSongBlock,
  onReorderSongBlock,
  onUpdateSongBlock,
  onRemoveSongBlock,
  onToggleSongBlockLayer,
  onUpdateSongBlockLayer,
  onToggleLiveLayer,
  onUpdateLiveLayer,
}) => {
  const [mode, setMode] = useState<'song' | 'live'>(() => (songBlocks.length > 0 ? 'song' : 'live'));
  const [view, setView] = useState({ zoom: 1, panX: 0, panY: 0 });
  const [drag, setDrag] = useState<DragState | null>(null);
  const [menuNodeId, setMenuNodeId] = useState<string | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewportW, setViewportW] = useState(0);
  const [viewportH, setViewportH] = useState(0);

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
  }, []);
  const perRow = viewportW > 0 ? getFlowNodesPerRow(viewportW / FLOW_TARGET_ZOOM - 100) : 4;
  const panRef = useRef<PanState | null>(null);

  // Song playback always shows the song chain
  useEffect(() => {
    if (songModePlaying) setMode('song');
  }, [songModePlaying]);

  const activeSeq = sequences[activeSeqIndex] ?? sequences[0];
  const graph: FlowGraph = useMemo(
    () =>
      mode === 'song'
        ? computeSongFlow(songBlocks, sequences, perRow)
        : computeLiveFlow(activeSeq, liveLayers, sequences),
    [mode, songBlocks, sequences, activeSeq, liveLayers, perRow]
  );

  // minZoom 0.75 keeps nodes readable on auto-fit; the Fit button shows everything
  const fit = useCallback(
    (minZoom = 0.3) => {
      const el = viewportRef.current;
      if (!el) return;
      // Leave room for the "+" node after the chain
      const extra = mode === 'song' ? 100 : 0;
      setView(
        fitFlowToViewport({ width: graph.width + extra, height: graph.height }, el.clientWidth, el.clientHeight, minZoom)
      );
    },
    [graph.width, graph.height, mode]
  );

  // Re-fit when the chain changes shape
  const shapeKey = `${mode}:${perRow}:${graph.nodes.length}:${graph.nodes.map((n) => n.layers.length).join(',')}`;
  useLayoutEffect(() => {
    fit(0.75);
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

  // Wheel zoom around the cursor (non-passive so the page doesn't scroll)
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      // Let the node menu scroll its own contents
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
    e.currentTarget.setPointerCapture(e.pointerId);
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

  // ---- Node click / drag-to-reorder ----
  const handleNodePointerDown = (e: React.PointerEvent<HTMLDivElement>, node: FlowNode) => {
    if ((e.target as HTMLElement).closest('button, select, input')) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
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

  // Follow the playhead: bring the playing node into view when it changes
  const playingNodeId = playingNode?.id;
  useEffect(() => {
    if (!playingNodeId || drag) return;
    const node = graph.nodes.find((n) => n.id === playingNodeId);
    const el = viewportRef.current;
    if (!node || !el) return;
    setView((v) => {
      const pan = panToShowNode(node, v, el.clientWidth, el.clientHeight);
      return pan === null ? v : { ...v, ...pan };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playingNodeId]);

  const lastNode = graph.nodes[graph.nodes.length - 1];
  const centerY = lastNode ? lastNode.y + lastNode.height / 2 : 0;
  const addX = lastNode ? lastNode.x + lastNode.width + 52 : 48;
  const menuNode = graph.nodes.find((n) => n.id === menuNodeId) ?? null;

  return (
    <div className="flex-1 flex flex-col gap-2 min-h-[480px]">
      {/* Flow toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Flow Source"
            className="flex items-center bg-[#0c0f16] border border-[#222836] rounded p-0.5 text-[11px]"
          >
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
                mode === 'live' ? 'bg-teal-500 text-slate-950' : 'text-[#9aa5ba] hover:text-white'
              }`}
            >
              Live Loop
            </button>
          </div>
          <span className="font-mono text-[11px] text-[#7f8ba3]" data-testid="flow-summary">
            {mode === 'song'
              ? `${graph.nodes.length} ${graph.nodes.length === 1 ? 'node' : 'nodes'} · ${graph.totalBars} ${graph.totalBars === 1 ? 'bar' : 'bars'} · loops to start`
              : `${activeSeq?.name ?? ''} · ${graph.nodes[0]?.bars ?? 1} bar loop`}
          </span>
        </div>

        <div className="flex items-center gap-1" data-flow-ui>
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => zoomBy(1 / 1.2)}
            className="p-1.5 rounded bg-[#1a2030] hover:bg-[#252e44] text-[#b8c3d8] cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono text-[10px] text-[#7f8ba3] w-9 text-center">{Math.round(view.zoom * 100)}%</span>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => zoomBy(1.2)}
            className="p-1.5 rounded bg-[#1a2030] hover:bg-[#252e44] text-[#b8c3d8] cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Fit to screen"
            onClick={() => fit()}
            className="p-1.5 rounded bg-[#1a2030] hover:bg-[#252e44] text-[#b8c3d8] cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Canvas */}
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
              {/* Add-node stub */}
              {mode === 'song' && lastNode && (
                <path
                  d={`M ${lastNode.x + lastNode.width} ${centerY} L ${addX - 18} ${centerY}`}
                  stroke="#2b3447"
                  strokeWidth={2}
                  strokeDasharray="3 5"
                  fill="none"
                />
              )}
              {/* Drop marker while dragging */}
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
                  {/* Header */}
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

                  {/* Layers */}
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

                  {/* Footer: position in song + playhead */}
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

            {/* Add node */}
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

        {/* Node options menu (screen-space, outside the zoomed layer) */}
            {menuNode && (() => {
              const nodeLeft = menuNode.x * view.zoom + view.panX;
              const nodeTop = menuNode.y * view.zoom + view.panY;
              const nodeBottom = (menuNode.y + menuNode.height) * view.zoom + view.panY;
              const menuLeft = Math.max(8, Math.min(nodeLeft, viewportW - 268));
              const spaceBelow = viewportH - (nodeBottom + 8) - 8;
              const spaceAbove = nodeTop - 8 - 8;
              // Flip above only when the menu doesn't fit below and there is more room above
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
    </div>
  );
};
