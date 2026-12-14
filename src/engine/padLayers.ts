/**
 * Pure finger-drumming helpers: pad sample layers, pad zones, simultaneous
 * (linked) pads, bulk pad edits and multi-program (drum kit) slots.
 * No audio / DOM access: everything here is deterministic and unit-testable.
 */
import type {
  DrumProgramSlot,
  PadBankId,
  PadConfig,
  PadLayerConfig,
  PadLayerPlayMode,
  PadSubmixId,
  PadZoneLayout,
} from './sequencerLogic';

export const MAX_PAD_LAYERS = 4;
export const VALID_PAD_SUBMIXES: readonly PadSubmixId[] = ['drum', 'sub1', 'sub2'];
export const VALID_LAYER_PLAY_MODES: readonly PadLayerPlayMode[] = ['stack', 'cycle', 'velocity', 'random'];
export const VALID_ZONE_LAYOUTS: readonly PadZoneLayout[] = ['off', 'split', 'quad'];

const BANK_IDS: readonly PadBankId[] = ['A', 'B', 'C', 'D'];

// ---------------------------------------------------------------------------
// Layer resolution
// ---------------------------------------------------------------------------

export interface ResolveLayersOptions {
  /** Zone hit index (see `resolvePadZoneIndex`). Only used when the pad has an active `zoneLayout`. */
  zoneIndex?: number;
  /** Random source in [0, 1) for 'random' mode (defaults to Math.random). */
  rng?: () => number;
}

export interface ResolvedLayers {
  layers: PadLayerConfig[];
  nextCycleIndex: number;
}

function safeIndex(value: number, length: number): number {
  if (!Number.isFinite(value) || length <= 0) return 0;
  const i = Math.trunc(value) % length;
  return i < 0 ? i + length : i;
}

/**
 * Decides which of a pad's layers sound for one hit. Muted layers never play.
 * `cycleIndex` is the caller-held round-robin counter; the returned
 * `nextCycleIndex` must be stored back (it only advances in 'cycle' mode).
 */
export function resolveLayersToTrigger(
  pad: PadConfig,
  velocity: number,
  cycleIndex: number,
  opts?: ResolveLayersOptions
): ResolvedLayers {
  const all = pad.layers ?? [];
  const unmuted = all.filter((l) => !l.muted);
  if (unmuted.length === 0) return { layers: [], nextCycleIndex: cycleIndex };

  if (pad.zoneLayout && pad.zoneLayout !== 'off') {
    if (opts?.zoneIndex === undefined) {
      // No touch zone (e.g. sequencer playback): play the first audible layer instead of stacking every zone.
      return { layers: [unmuted[0]], nextCycleIndex: cycleIndex };
    }
    // Zones address the pad's layer slots positionally, so empty / muted zones stay silent.
    const layer = all[opts.zoneIndex];
    return { layers: layer && !layer.muted ? [layer] : [], nextCycleIndex: cycleIndex };
  }

  const mode = pad.layerPlayMode ?? 'stack';
  switch (mode) {
    case 'cycle': {
      const i = safeIndex(cycleIndex, unmuted.length);
      return { layers: [unmuted[i]], nextCycleIndex: (i + 1) % unmuted.length };
    }
    case 'velocity': {
      const matching = unmuted.filter((l) => (l.velMin ?? 0) <= velocity && velocity <= (l.velMax ?? 1));
      return { layers: matching.length > 0 ? matching : [unmuted[0]], nextCycleIndex: cycleIndex };
    }
    case 'random': {
      const rng = opts?.rng ?? Math.random;
      const i = Math.min(unmuted.length - 1, Math.max(0, Math.floor(rng() * unmuted.length)));
      return { layers: [unmuted[i]], nextCycleIndex: cycleIndex };
    }
    case 'stack':
    default:
      return { layers: unmuted, nextCycleIndex: cycleIndex };
  }
}

/**
 * Maps a hit position inside a pad (0..1, y = 0 at the top edge) to a zone slot.
 * 'split' = top/bottom halves (0/1); 'quad' = top-left, top-right, bottom-left, bottom-right.
 */
export function resolvePadZoneIndex(
  layout: PadZoneLayout | undefined,
  relX: number,
  relY: number
): number | undefined {
  if (layout === 'split') return relY < 0.5 ? 0 : 1;
  if (layout === 'quad') return (relY < 0.5 ? 0 : 2) + (relX < 0.5 ? 0 : 1);
  return undefined;
}

// ---------------------------------------------------------------------------
// Simultaneous (linked) pads
// ---------------------------------------------------------------------------

/**
 * Breadth-first walk of `linkedPadIds` from `rootPadId`. Cycle-safe (each pad
 * appears once), skips missing and muted pads, and works across banks because
 * the lookup map is global. The root pad is always first when it exists and is unmuted.
 */
export function resolveSimultaneousPads(
  rootPadId: string,
  allPadsById: ReadonlyMap<string, PadConfig>
): PadConfig[] {
  const root = allPadsById.get(rootPadId);
  if (!root || root.muted) return [];
  const out: PadConfig[] = [];
  const seen = new Set<string>([rootPadId]);
  const queue: PadConfig[] = [root];
  for (let head = 0; head < queue.length; head++) {
    const pad = queue[head];
    out.push(pad);
    for (const id of pad.linkedPadIds ?? []) {
      if (seen.has(id)) continue;
      seen.add(id);
      const next = allPadsById.get(id);
      if (next && !next.muted) queue.push(next);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Bulk edit
// ---------------------------------------------------------------------------

export type BulkPadPatch = Partial<Pick<PadConfig, 'color' | 'chokeGroup' | 'submix'>>;

/** Applies `patch` to every listed pad id. Returns new banks; untouched pads keep their identity. */
export function bulkUpdatePads(
  banks: Record<PadBankId, PadConfig[]>,
  padIds: Iterable<string>,
  patch: BulkPadPatch
): Record<PadBankId, PadConfig[]> {
  const ids = new Set(padIds);
  const clean: BulkPadPatch = {};
  if (patch.color !== undefined) clean.color = patch.color;
  if (patch.chokeGroup !== undefined) {
    const cg = Number.isFinite(patch.chokeGroup) ? Math.trunc(patch.chokeGroup) : 0;
    clean.chokeGroup = Math.min(4, Math.max(0, cg)) as PadConfig['chokeGroup'];
  }
  if (patch.submix !== undefined) clean.submix = patch.submix;

  const out = {} as Record<PadBankId, PadConfig[]>;
  for (const bank of BANK_IDS) {
    out[bank] = (banks[bank] ?? []).map((pad) => (ids.has(pad.id) ? { ...pad, ...clean } : pad));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Multi-program helpers
// ---------------------------------------------------------------------------

let programCounter = 0;

function nextProgramId(): string {
  programCounter += 1;
  return `prog-${Date.now().toString(36)}-${programCounter.toString(36)}`;
}

function clonePadBanks(banks: Record<PadBankId, PadConfig[]>): Record<PadBankId, PadConfig[]> {
  const out = {} as Record<PadBankId, PadConfig[]>;
  for (const bank of BANK_IDS) out[bank] = (banks[bank] ?? []).map((p) => structuredClone(p));
  return out;
}

export function createDefaultProgramSlot(
  padBanks: Record<PadBankId, PadConfig[]>,
  name = 'Program 1',
  id?: string
): DrumProgramSlot {
  return { id: id ?? nextProgramId(), name, padBanks: clonePadBanks(padBanks) };
}

export function duplicateProgramSlot(slot: DrumProgramSlot, newName?: string): DrumProgramSlot {
  return {
    id: nextProgramId(),
    name: newName ?? `${slot.name} Copy`,
    padBanks: clonePadBanks(slot.padBanks),
  };
}

/** Renames a program. Blank names and unknown ids leave the list unchanged. */
export function renameProgramSlot(programs: DrumProgramSlot[], id: string, name: string): DrumProgramSlot[] {
  const trimmed = name.trim();
  if (!trimmed || !programs.some((p) => p.id === id)) return programs;
  return programs.map((p) => (p.id === id ? { ...p, name: trimmed } : p));
}

/** Removes a program; the last remaining program can never be deleted. */
export function deleteProgramSlot(programs: DrumProgramSlot[], id: string): DrumProgramSlot[] {
  if (programs.length <= 1 || !programs.some((p) => p.id === id)) return programs;
  return programs.filter((p) => p.id !== id);
}
