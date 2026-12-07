/**
 * Node-graph ("flow") layout for the Song arrangement: one node per song
 * block, laid out left to right in play order, with arrows for what plays
 * next and a loop-back arrow from the last block to the first.
 * Pure functions only, so the layout can be unit tested.
 */
import {
  getStackLengthSteps,
  resolveLayerStack,
  type LayerSlot,
  type SequencePattern,
  type SongBlock,
} from './sequencerLogic';

export const FLOW_NODE_WIDTH = 208;
export const FLOW_NODE_GAP = 84;
export const FLOW_PADDING = 48;
const NODE_HEADER_H = 74;
const LAYER_ROW_H = 24;
const NODE_FOOTER_H = 30;
const LOOP_DROP = 46;

export interface FlowLayer {
  seqId: string;
  seqIndex: number;
  name: string;
  bars: number;
  muted: boolean;
  volume: number;
  missing: boolean;
}

export interface FlowNode {
  id: string; // song block id, or 'live' in live mode
  index: number; // play order, 0-based
  x: number;
  y: number;
  width: number;
  height: number;
  seqId: string;
  seqIndex: number; // -1 when the sequence no longer exists
  seqName: string;
  seqBars: number; // length of the main sequence alone
  bars: number; // length of one pass of the whole layer stack
  repeats: number;
  totalBars: number; // bars * repeats
  startBar: number; // where the block starts in the song (0-based)
  layers: FlowLayer[];
  missing: boolean;
}

export interface FlowEdge {
  id: string;
  from: string;
  to: string;
  kind: 'next' | 'loop';
  path: string;
  labelX: number;
  labelY: number;
}

export interface FlowGraph {
  nodes: FlowNode[];
  edges: FlowEdge[];
  width: number;
  height: number;
  totalBars: number;
  perRow: number; // nodes per row (the chain wraps onto new rows)
}

function barsOf(seq: SequencePattern | undefined): number {
  return Math.max(1, Math.round((seq?.stepsCount || 16) / 16));
}

function clampRepeats(repeats: number): number {
  return Math.max(1, Math.min(8, Math.floor(repeats) || 1));
}

export function getFlowNodeHeight(layerCount: number): number {
  return NODE_HEADER_H + Math.max(0, layerCount) * LAYER_ROW_H + NODE_FOOTER_H;
}

function buildLayers(layers: LayerSlot[] | undefined, mainSeqId: string, sequences: SequencePattern[]): FlowLayer[] {
  const seen = new Set<string>([mainSeqId]);
  const out: FlowLayer[] = [];
  for (const slot of layers || []) {
    if (seen.has(slot.seqId)) continue;
    seen.add(slot.seqId);
    const seqIndex = sequences.findIndex((s) => s.id === slot.seqId);
    const seq = sequences[seqIndex];
    out.push({
      seqId: slot.seqId,
      seqIndex,
      name: seq?.name ?? 'Missing sequence',
      bars: barsOf(seq),
      muted: slot.muted,
      volume: slot.volume,
      missing: !seq,
    });
  }
  return out;
}

/** Smooth left-to-right arrow between the right edge of one node and the left edge of the next. */
export function buildNextEdgePath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(30, (x2 - x1) * 0.5);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

/** Arrow that leaves the last node, runs under every node, and enters the first one. */
export function buildLoopEdgePath(x1: number, y1: number, x0: number, y0: number, bottomY: number): string {
  const r = 34;
  return [
    `M ${x1} ${y1}`,
    `C ${x1 + r * 1.6} ${y1}, ${x1 + r * 1.6} ${bottomY}, ${x1} ${bottomY}`,
    `L ${x0} ${bottomY}`,
    `C ${x0 - r * 1.6} ${bottomY}, ${x0 - r * 1.6} ${y0}, ${x0} ${y0}`,
  ].join(' ');
}

export const FLOW_ROW_GAP = 72;

/** How many nodes fit on one row of a canvas this wide (in graph units). */
export function getFlowNodesPerRow(canvasWidth: number): number {
  const usable = canvasWidth - FLOW_PADDING * 2 - 60 + FLOW_NODE_GAP;
  return Math.max(1, Math.floor(usable / (FLOW_NODE_WIDTH + FLOW_NODE_GAP)));
}

function layoutNodes(
  drafts: Omit<FlowNode, 'x' | 'y' | 'width' | 'height'>[],
  loop: boolean,
  perRow = Number.POSITIVE_INFINITY
): FlowGraph {
  const cols = Math.max(1, Math.min(Number.isFinite(perRow) ? Math.floor(perRow) : drafts.length || 1, drafts.length || 1));
  const heights = drafts.map((d) => getFlowNodeHeight(d.layers.length));

  // Rows wrap left to right, like reading a page
  const rowCount = Math.max(1, Math.ceil(drafts.length / cols));
  const rowHeights: number[] = [];
  for (let r = 0; r < rowCount; r++) {
    const slice = heights.slice(r * cols, (r + 1) * cols);
    rowHeights.push(slice.length ? Math.max(...slice) : getFlowNodeHeight(0));
  }
  const rowTop: number[] = [];
  let cursorY = FLOW_PADDING;
  for (let r = 0; r < rowCount; r++) {
    rowTop.push(cursorY);
    cursorY += rowHeights[r] + FLOW_ROW_GAP;
  }
  const rowCenter = (r: number) => rowTop[r] + rowHeights[r] / 2;

  const nodes: FlowNode[] = drafts.map((d, i) => {
    const r = Math.floor(i / cols);
    const c = i % cols;
    return {
      ...d,
      x: FLOW_PADDING + c * (FLOW_NODE_WIDTH + FLOW_NODE_GAP),
      y: Math.round(rowCenter(r) - heights[i] / 2),
      width: FLOW_NODE_WIDTH,
      height: heights[i],
    };
  });

  const edges: FlowEdge[] = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    const ra = Math.floor(i / cols);
    const rb = Math.floor((i + 1) / cols);
    const x1 = a.x + a.width;
    const y1 = rowCenter(ra);
    const y2 = rowCenter(rb);
    if (ra === rb) {
      edges.push({
        id: `e-${a.id}-${b.id}`,
        from: a.id,
        to: b.id,
        kind: 'next',
        path: buildNextEdgePath(x1, y1, b.x, y2),
        labelX: (x1 + b.x) / 2,
        labelY: y1 - 10,
      });
    } else {
      // Wrap to the start of the next row through the gap between rows
      const midY = rowTop[ra] + rowHeights[ra] + FLOW_ROW_GAP / 2;
      edges.push({
        id: `e-${a.id}-${b.id}`,
        from: a.id,
        to: b.id,
        kind: 'next',
        path: buildLoopEdgePath(x1, y1, b.x, y2, midY),
        labelX: (x1 + b.x) / 2,
        labelY: midY - 6,
      });
    }
  }

  const lastRow = rowCount - 1;
  const bottomY = rowTop[lastRow] + rowHeights[lastRow] + LOOP_DROP;
  if (loop && nodes.length > 0) {
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const x1 = last.x + last.width;
    edges.push({
      id: `loop-${last.id}-${first.id}`,
      from: last.id,
      to: first.id,
      kind: 'loop',
      path: buildLoopEdgePath(x1, rowCenter(lastRow), first.x, rowCenter(0), bottomY),
      labelX: (first.x + x1) / 2,
      labelY: bottomY - 8,
    });
  }

  const usedCols = Math.min(cols, Math.max(1, nodes.length));
  const width = FLOW_PADDING * 2 + usedCols * FLOW_NODE_WIDTH + (usedCols - 1) * FLOW_NODE_GAP + 60;
  const height = bottomY + FLOW_PADDING;
  const totalBars = nodes.reduce((sum, n) => sum + n.totalBars, 0);
  return { nodes, edges, width, height, totalBars, perRow: cols };
}

/** Song Mode graph: one node per block, chained in play order, looping back to the start. */
export function computeSongFlow(
  blocks: SongBlock[],
  sequences: SequencePattern[],
  perRow = Number.POSITIVE_INFINITY
): FlowGraph {
  let startBar = 0;
  const drafts = blocks.map((blk, index) => {
    const seqIndex = sequences.findIndex((s) => s.id === blk.seqId);
    const seq = sequences[seqIndex];
    const stack = resolveLayerStack(blk.seqId, blk.layers, sequences);
    const bars = stack.length > 0 ? Math.max(1, Math.round(getStackLengthSteps(stack) / 16)) : 1;
    const repeats = clampRepeats(blk.repeats);
    const totalBars = stack.length > 0 ? bars * repeats : 0;
    const draft = {
      id: blk.id,
      index,
      seqId: blk.seqId,
      seqIndex,
      seqName: seq?.name ?? 'Missing sequence',
      seqBars: barsOf(seq),
      bars,
      repeats,
      totalBars,
      startBar,
      layers: buildLayers(blk.layers, blk.seqId, sequences),
      missing: !seq,
    };
    startBar += totalBars;
    return draft;
  });
  return layoutNodes(drafts, true, perRow);
}

/** Live (non-song) graph: the sequence being edited, with its live layers, looping on itself. */
export function computeLiveFlow(
  activeSeq: SequencePattern | undefined,
  liveLayers: LayerSlot[],
  sequences: SequencePattern[]
): FlowGraph {
  if (!activeSeq) return layoutNodes([], false);
  const seqIndex = sequences.findIndex((s) => s.id === activeSeq.id);
  const stack = resolveLayerStack(activeSeq.id, liveLayers, sequences);
  const bars = Math.max(1, Math.round(getStackLengthSteps(stack) / 16));
  return layoutNodes(
    [
      {
        id: 'live',
        index: 0,
        seqId: activeSeq.id,
        seqIndex,
        seqName: activeSeq.name,
        seqBars: barsOf(activeSeq),
        bars,
        repeats: 1,
        totalBars: bars,
        startBar: 0,
        layers: buildLayers(liveLayers, activeSeq.id, sequences),
        missing: false,
      },
    ],
    false
  );
}

/**
 * How far the playhead is through a node, 0..1, counting every repeat.
 * stackStep is the step inside one pass of the block's layer stack.
 */
export function getFlowNodeProgress(node: FlowNode, repeatIdx: number, stackStep: number): number {
  const passSteps = Math.max(16, node.bars * 16);
  const total = passSteps * Math.max(1, node.repeats);
  const rep = Math.max(0, Math.min(node.repeats - 1, Math.floor(repeatIdx)));
  const step = Math.max(0, Math.min(passSteps - 1, Math.floor(stackStep)));
  return Math.max(0, Math.min(1, (rep * passSteps + step + 1) / total));
}

/** Moves a block from one place in the chain to another. */
export function reorderSongBlocks(blocks: SongBlock[], fromIdx: number, toIdx: number): SongBlock[] {
  if (fromIdx < 0 || fromIdx >= blocks.length) return blocks;
  const target = Math.max(0, Math.min(blocks.length - 1, toIdx));
  if (target === fromIdx) return blocks;
  const next = blocks.slice();
  const [item] = next.splice(fromIdx, 1);
  next.splice(target, 0, item);
  return next;
}

/** Which chain position a node dragged to (x, y) on the canvas should drop into. */
export function getDropIndexForPoint(graph: Pick<FlowGraph, 'nodes'>, x: number, y: number): number {
  let best = -1;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const n of graph.nodes) {
    const dx = x - (n.x + n.width / 2);
    const dy = (y - (n.y + n.height / 2)) * 1.5; // rows matter more than columns
    const dist = dx * dx + dy * dy;
    if (dist < bestDist) {
      bestDist = dist;
      best = n.index;
    }
  }
  return Math.max(0, best);
}

/**
 * Zoom and offset that fit the graph inside a viewport. Zoom never drops
 * below minZoom so nodes stay readable; a chain wider than that starts at
 * the left edge and can be panned.
 */
export function fitFlowToViewport(
  graph: { width: number; height: number },
  viewportW: number,
  viewportH: number,
  minZoom = 0.3
): { zoom: number; panX: number; panY: number } {
  if (viewportW <= 0 || viewportH <= 0) return { zoom: 1, panX: 0, panY: 0 };
  const raw = Math.min(viewportW / graph.width, viewportH / graph.height);
  const zoom = Number(Math.max(minZoom, Math.min(1.1, raw)).toFixed(3));
  const scaledW = graph.width * zoom;
  return {
    zoom,
    panX: scaledW <= viewportW ? Math.round((viewportW - scaledW) / 2) : 16,
    panY: graph.height * zoom <= viewportH ? Math.round((viewportH - graph.height * zoom) / 2) : 16,
  };
}

/** Pan offsets that bring a node into view, or null if it is already visible. */
export function panToShowNode(
  node: { x: number; y: number; width: number; height: number },
  view: { zoom: number; panX: number; panY: number },
  viewportW: number,
  viewportH: number
): { panX: number; panY: number } | null {
  const left = node.x * view.zoom + view.panX;
  const right = (node.x + node.width) * view.zoom + view.panX;
  const top = node.y * view.zoom + view.panY;
  const bottom = (node.y + node.height) * view.zoom + view.panY;
  const xOk = left >= 8 && right <= viewportW - 8;
  const yOk = top >= 8 && bottom <= viewportH - 8;
  if (xOk && yOk) return null;
  return {
    panX: xOk ? view.panX : Math.round(viewportW / 3 - node.x * view.zoom),
    panY: yOk ? view.panY : Math.round(viewportH / 2 - (node.y + node.height / 2) * view.zoom),
  };
}
