/**
 * Performance Take capture, management, and Take-to-Song conversion.
 *
 * Capture semantics:
 * - Stores half-open [startTick, endTick) ranges for every committed section span.
 * - On manual Stop, ends the active span at the exact transport position (no whole-bar rounding).
 * - Snapshots scene definitions so later edits to scenes never corrupt captured takes.
 * - Converting to linear V1 Song blocks succeeds only when every span maps cleanly to whole blocks;
 *   partial blocks stay safely in V2 with an actionable explanation.
 */
import {
  createUniqueId,
  getStackLengthSteps,
  resolveLayerStack,
  type SequencePattern,
  type SongBlock,
} from '../sequencerLogic';
import { getBlockTotalSteps } from './advance';
import {
  TICKS_PER_BAR,
  TICKS_PER_SIXTEENTH,
  type FlowScene,
  type FlowTake,
  type TimedSectionSpan,
  type TransitionReason,
} from './model';

export interface LiveTakeCaptureBuffer {
  bpm: number;
  swing: number;
  sourceRevision: number;
  spans: TimedSectionSpan[];
  sceneSnapshots: Map<string, FlowScene>;
}

export function startTakeCapture(bpm: number, swing: number, sourceRevision: number): LiveTakeCaptureBuffer {
  return {
    bpm,
    swing,
    sourceRevision,
    spans: [],
    sceneSnapshots: new Map(),
  };
}

/** Records entry into a section span at `startTick`, closing the prior span at `startTick`. */
export function recordTakeSpanEntry(
  buf: LiveTakeCaptureBuffer,
  params: {
    scene: FlowScene;
    nodeId: string;
    startTick: number;
    sourceOffsetTicks?: number;
    reason: TransitionReason;
  }
): void {
  const { scene, nodeId, startTick, sourceOffsetTicks = 0, reason } = params;
  // Close prior open span at exact transition tick
  if (buf.spans.length > 0) {
    const prev = buf.spans[buf.spans.length - 1];
    prev.endTick = Math.max(prev.startTick, startTick);
  }
  if (!buf.sceneSnapshots.has(scene.id)) {
    buf.sceneSnapshots.set(scene.id, JSON.parse(JSON.stringify(scene)) as FlowScene);
  }
  buf.spans.push({
    id: `take-span-${buf.spans.length + 1}`,
    sceneId: scene.id,
    nodeId,
    sceneName: scene.name,
    color: scene.color,
    startTick,
    endTick: startTick,
    sourceOffsetTicks,
    reason,
  });
}

/** Scheduled spans can be ahead of the audible clock when the player stops. */
export function captureStopTick(
  anchor: { gridTime: number; tick: number; stepSec: number } | null,
  audioTime: number,
  scheduledThrough: number
): number {
  if (!anchor) return scheduledThrough;
  const elapsed = ((audioTime - anchor.gridTime) / anchor.stepSec) * TICKS_PER_SIXTEENTH;
  return Math.max(0, Math.min(scheduledThrough, Math.round(anchor.tick + elapsed)));
}

/** Keep the original location in the take, but start its exports at elapsed time zero. */
export function relativeTakeSpans(take: FlowTake): TimedSectionSpan[] {
  return take.spans.map((span) => ({
    ...span,
    startTick: span.startTick - take.startTick,
    endTick: span.endTick - take.startTick,
  }));
}

/** Finalizes a take at the exact stop or End tick (no whole-bar rounding). */
export function finalizeTakeCapture(
  buf: LiveTakeCaptureBuffer,
  endTick: number,
  name?: string
): FlowTake | null {
  if (buf.spans.length === 0 || endTick <= 0) return null;
  const spans = buf.spans
    .map((s, idx) => ({
      ...s,
      endTick: idx === buf.spans.length - 1 ? endTick : Math.min(s.endTick, endTick),
    }))
    .filter((s) => s.endTick > s.startTick);

  if (spans.length === 0) return null;

  const firstStart = spans[0].startTick;
  const lastEnd = spans[spans.length - 1].endTick;

  return {
    id: createUniqueId('take'),
    name: name?.trim() || `Take (${formatBarsCount(lastEnd - firstStart)})`,
    createdAt: new Date().toISOString(),
    bpm: buf.bpm,
    swing: buf.swing,
    startTick: firstStart,
    endTick: lastEnd,
    sourceRevision: buf.sourceRevision,
    spans,
    sceneSnapshots: Array.from(buf.sceneSnapshots.values()),
  };
}

export function formatBarsCount(ticks: number): string {
  const bars = ticks / TICKS_PER_BAR;
  if (Number.isInteger(bars)) return `${bars} ${bars === 1 ? 'bar' : 'bars'}`;
  return `${Number(bars.toFixed(2))} bars`;
}

export function renameTake(takes: FlowTake[], takeId: string, name: string): FlowTake[] {
  const clean = name.trim().slice(0, 60);
  if (!clean) return takes;
  return takes.map((t) => (t.id === takeId ? { ...t, name: clean } : t));
}

export function duplicateTake(takes: FlowTake[], takeId: string): FlowTake[] {
  const src = takes.find((t) => t.id === takeId);
  if (!src) return takes;
  const copy: FlowTake = {
    ...(JSON.parse(JSON.stringify(src)) as FlowTake),
    id: createUniqueId('take'),
    name: `${src.name} (Copy)`.slice(0, 60),
    createdAt: new Date().toISOString(),
  };
  return [...takes, copy];
}

export function deleteTake(takes: FlowTake[], takeId: string): FlowTake[] {
  return takes.filter((t) => t.id !== takeId);
}

export type ConvertTakeToSongResult =
  | { ok: true; blocks: SongBlock[] }
  | { ok: false; reason: string; partialSpanIds: string[] };

/**
 * Converts a captured Take into a flat linear SongBlock[] arrangement if and only if
 * every span aligns cleanly to whole blocks (never rounds or discards performance data silently).
 */
export function convertTakeToSongBlocks(
  take: FlowTake,
  scenes: FlowScene[],
  sequences: SequencePattern[]
): ConvertTakeToSongResult {
  const sceneMap = new Map<string, FlowScene>();
  for (const s of scenes) sceneMap.set(s.id, s);
  for (const s of take.sceneSnapshots ?? []) {
    sceneMap.set(s.id, s);
  }

  const out: SongBlock[] = [];
  const partialSpanIds: string[] = [];

  for (const span of take.spans) {
    const scene = sceneMap.get(span.sceneId);
    if (!scene) {
      partialSpanIds.push(span.id);
      continue;
    }
    if ((span.sourceOffsetTicks || 0) !== 0) {
      partialSpanIds.push(span.id);
      continue;
    }
    const spanTicks = span.endTick - span.startTick;
    if (spanTicks % TICKS_PER_SIXTEENTH !== 0) {
      partialSpanIds.push(span.id);
      continue;
    }
    const spanSteps = spanTicks / TICKS_PER_SIXTEENTH;
    let remaining = spanSteps;
    let exactMatch = false;

    for (const blk of scene.blocks) {
      const stack = resolveLayerStack(blk.seqId, blk.layers, sequences);
      if (stack.length === 0) continue;
      const passSteps = getStackLengthSteps(stack);
      const blkTotal = getBlockTotalSteps(blk, sequences);
      if (remaining >= blkTotal) {
        out.push({
          ...(JSON.parse(JSON.stringify(blk)) as SongBlock),
          id: createUniqueId('song-b'),
        });
        remaining -= blkTotal;
        if (remaining === 0) {
          exactMatch = true;
          break;
        }
      } else if (remaining > 0 && remaining % passSteps === 0) {
        const wholeRepeats = remaining / passSteps;
        out.push({
          ...(JSON.parse(JSON.stringify(blk)) as SongBlock),
          id: createUniqueId('song-b'),
          repeats: wholeRepeats,
        });
        remaining = 0;
        exactMatch = true;
        break;
      } else {
        break;
      }
    }

    if (!exactMatch || remaining !== 0) {
      partialSpanIds.push(span.id);
    }
  }

  if (partialSpanIds.length > 0) {
    return {
      ok: false,
      partialSpanIds,
      reason:
        'This take exits inside a multi-bar block and cannot be faithfully converted to V1 Song blocks without rounding. Keep it in V2 to preserve exact performance timing and export WAV directly.',
    };
  }

  return { ok: true, blocks: out };
}
