/**
 * Playlist (song arrangement) data engine: a timeline view over `SongBlock[]`
 * plus pure editing operations. Inputs are never mutated.
 */
import { reorderSongBlocks } from './flowLayout';
import {
  computeSongTotalBars,
  createUniqueId,
  getStackLengthSteps,
  resolveLayerStack,
  type SequencePattern,
  type SongBlock,
} from './sequencerLogic';

export interface PlaylistLaneClip {
  id: string; // SongBlock id
  blockIndex: number; // index in the SongBlock array
  seqId: string;
  startBar: number; // 0-based
  lengthBars: number; // total length on the timeline, repeats included
  repeats: number;
  layerCount: number; // audible layers besides the main sequence
}

const MAX_REPEATS = 8; // matches projectStore

const clampRepeats = (repeats: number): number =>
  Number.isFinite(repeats) ? Math.max(1, Math.min(MAX_REPEATS, Math.floor(repeats))) : 1;

/** Blocks that resolve to no sequence are skipped, as in the song scheduler. */
export function songBlocksToTimeline(blocks: SongBlock[], sequences: SequencePattern[]): PlaylistLaneClip[] {
  const clips: PlaylistLaneClip[] = [];
  let startBar = 0;
  blocks.forEach((block, blockIndex) => {
    const stack = resolveLayerStack(block.seqId, block.layers, sequences);
    if (stack.length === 0) return;
    const repeats = clampRepeats(block.repeats);
    const lengthBars = Math.max(1, Math.round(getStackLengthSteps(stack) / 16)) * repeats;
    clips.push({
      id: block.id,
      blockIndex,
      seqId: block.seqId,
      startBar,
      lengthBars,
      repeats,
      layerCount: stack.filter((l) => !l.isMain).length,
    });
    startBar += lengthBars;
  });
  return clips;
}

export function getPlaylistTotalBars(blocks: SongBlock[], sequences: SequencePattern[]): number {
  return computeSongTotalBars(blocks, sequences);
}

function createBlockId(blocks: SongBlock[]): string {
  let id = createUniqueId('song-b');
  while (blocks.some((b) => b.id === id)) id = createUniqueId('song-b');
  return id;
}

export function appendSequenceClip(blocks: SongBlock[], seqId: string): SongBlock[] {
  return [...blocks, { id: createBlockId(blocks), seqId, repeats: 1 }];
}

/** Ctrl+B: inserts a copy of the block (layers included) right after it. */
export function duplicateBlockClip(blocks: SongBlock[], blockId: string): SongBlock[] {
  const index = blocks.findIndex((b) => b.id === blockId);
  if (index < 0) return blocks;
  const source = blocks[index];
  const clone: SongBlock = {
    ...source,
    id: createBlockId(blocks),
    ...(source.layers ? { layers: source.layers.map((l) => ({ ...l })) } : {}),
  };
  return [...blocks.slice(0, index + 1), clone, ...blocks.slice(index + 1)];
}

export function setBlockRepeats(blocks: SongBlock[], blockId: string, repeats: number): SongBlock[] {
  return blocks.map((b) => (b.id === blockId ? { ...b, repeats: clampRepeats(repeats) } : b));
}

export function moveBlockOrder(blocks: SongBlock[], fromIndex: number, toIndex: number): SongBlock[] {
  return reorderSongBlocks(blocks, fromIndex, toIndex);
}

export function removeBlockClip(blocks: SongBlock[], blockId: string): SongBlock[] {
  return blocks.filter((b) => b.id !== blockId);
}
