/**
 * Pure model for plugin insert chains (no Web Audio, no DOM).
 * All mutators are immutable: they return new objects and never touch inputs.
 */

export type PluginKind = 'fx' | 'instrument';
export type PluginSource = 'builtin' | 'wam';

export type PluginSlot = {
  id: string;
  kind: PluginKind;
  source: PluginSource;
  pluginId: string;
  bypass: boolean;
  /** dry/wet, 0..1 */
  mix: number;
  /** opaque JSON from WAM getState() */
  state: unknown;
};

export type ChainTarget = { type: 'master' } | { type: 'pad' } | { type: 'track'; trackId: string };
export type PluginChains = Record<string, PluginSlot[]>;

export const MAX_SLOTS_PER_CHAIN = 4;
export const MAX_SLOT_STATE_BYTES = 256 * 1024;
export const PAD_FX_MIGRATED_SLOT_ID = 'pad-fx-slot-1';

export type SlotInput = {
  id?: string;
  kind: PluginKind;
  source: PluginSource;
  pluginId: string;
  bypass?: boolean;
  mix?: number;
  state?: unknown;
};

export type AddSlotResult = { chains: PluginChains; ok: boolean; reason?: string; slot?: PluginSlot };

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_ID_LEN = 200;

export function targetKey(t: ChainTarget): string {
  if (t.type === 'master') return 'master';
  if (t.type === 'pad') return 'pad';
  return `track:${t.trackId}`;
}

export function clampMix(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return 1;
  return Math.min(1, Math.max(0, n));
}

function newChains(): PluginChains {
  return Object.create(null) as PluginChains;
}

function copyChains(chains: PluginChains): PluginChains {
  const out = newChains();
  for (const k of Object.keys(chains)) out[k] = chains[k];
  return out;
}

export function getChain(chains: PluginChains, target: ChainTarget): PluginSlot[] {
  const key = targetKey(target);
  if (FORBIDDEN_KEYS.has(key) || !Object.prototype.hasOwnProperty.call(chains, key)) return [];
  return chains[key];
}

function withChain(chains: PluginChains, target: ChainTarget, chain: PluginSlot[]): PluginChains {
  const out = copyChains(chains);
  const key = targetKey(target);
  if (chain.length === 0) delete out[key];
  else out[key] = chain;
  return out;
}

function generateId(existing: PluginSlot[], pluginId: string): string {
  const used = new Set(existing.map((s) => s.id));
  let n = existing.length + 1;
  let id: string;
  do {
    id = `slot-${pluginId}-${Date.now().toString(36)}-${n++}`;
  } while (used.has(id));
  return id;
}

export function addSlot(chains: PluginChains, target: ChainTarget, input: SlotInput): AddSlotResult {
  const chain = getChain(chains, target);
  if (chain.length >= MAX_SLOTS_PER_CHAIN) {
    return { chains, ok: false, reason: `Chain is full (max ${MAX_SLOTS_PER_CHAIN} plugins)` };
  }
  let id = typeof input.id === 'string' && input.id ? input.id : '';
  if (!id || chain.some((s) => s.id === id)) id = generateId(chain, input.pluginId);
  const slot: PluginSlot = {
    id,
    kind: input.kind,
    source: input.source,
    pluginId: input.pluginId,
    bypass: input.bypass ?? false,
    mix: clampMix(input.mix ?? 1),
    state: input.state ?? null,
  };
  return { chains: withChain(chains, target, [...chain, slot]), ok: true, slot };
}

export function removeSlot(chains: PluginChains, target: ChainTarget, slotId: string): PluginChains {
  const chain = getChain(chains, target);
  if (!chain.some((s) => s.id === slotId)) return chains;
  return withChain(chains, target, chain.filter((s) => s.id !== slotId));
}

export function moveSlot(chains: PluginChains, target: ChainTarget, from: number, to: number): PluginChains {
  const chain = getChain(chains, target);
  const valid = (i: number) => Number.isInteger(i) && i >= 0 && i < chain.length;
  if (!valid(from) || !valid(to) || from === to) return chains;
  const next = chain.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return withChain(chains, target, next);
}

function updateSlot(
  chains: PluginChains,
  target: ChainTarget,
  slotId: string,
  patch: (s: PluginSlot) => PluginSlot,
): PluginChains {
  const chain = getChain(chains, target);
  const idx = chain.findIndex((s) => s.id === slotId);
  if (idx < 0) return chains;
  const next = chain.slice();
  next[idx] = patch(chain[idx]);
  return withChain(chains, target, next);
}

export function setSlotBypass(chains: PluginChains, target: ChainTarget, slotId: string, bypass: boolean): PluginChains {
  return updateSlot(chains, target, slotId, (s) => ({ ...s, bypass: !!bypass }));
}

export function setSlotMix(chains: PluginChains, target: ChainTarget, slotId: string, mix: number): PluginChains {
  return updateSlot(chains, target, slotId, (s) => ({ ...s, mix: clampMix(mix) }));
}

export function setSlotState(chains: PluginChains, target: ChainTarget, slotId: string, state: unknown): PluginChains {
  return updateSlot(chains, target, slotId, (s) => ({ ...s, state }));
}

/** Returns the JSON size in bytes, or null if not serialisable. */
function jsonBytes(v: unknown): number | null {
  try {
    const s = JSON.stringify(v);
    if (s === undefined) return null;
    return new TextEncoder().encode(s).length;
  } catch {
    return null;
  }
}

function sanitizeState(v: unknown): unknown {
  if (v === undefined || v === null) return null;
  const size = jsonBytes(v);
  if (size === null || size > MAX_SLOT_STATE_BYTES) return null;
  try {
    // Deep-clone via JSON, dropping prototype-pollution keys.
    return JSON.parse(JSON.stringify(v), (k, val) => (FORBIDDEN_KEYS.has(k) ? undefined : val));
  } catch {
    return null;
  }
}

function sanitizeSlot(raw: unknown, seen: Set<string>): PluginSlot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const get = (k: string) => (Object.prototype.hasOwnProperty.call(r, k) ? r[k] : undefined);
  const kind = get('kind');
  const source = get('source');
  const pluginId = get('pluginId');
  if (kind !== 'fx' && kind !== 'instrument') return null;
  if (source !== 'builtin' && source !== 'wam') return null;
  if (typeof pluginId !== 'string' || !pluginId || pluginId.length > MAX_ID_LEN) return null;
  let id = get('id');
  if (typeof id !== 'string' || !id || id.length > MAX_ID_LEN || seen.has(id)) {
    let n = seen.size + 1;
    do {
      id = `slot-${pluginId}-${n++}`;
    } while (seen.has(id as string));
  }
  seen.add(id as string);
  return {
    id: id as string,
    kind,
    source,
    pluginId,
    bypass: get('bypass') === true,
    mix: clampMix(get('mix') === undefined ? 1 : get('mix')),
    state: sanitizeState(get('state')),
  };
}

function validKey(key: string): boolean {
  if (FORBIDDEN_KEYS.has(key)) return false;
  if (key === 'master' || key === 'pad') return true;
  if (!key.startsWith('track:')) return false;
  const id = key.slice(6);
  return id.length > 0 && id.length <= MAX_ID_LEN && !FORBIDDEN_KEYS.has(id);
}

/** Sanitise untrusted project JSON. Never throws. */
export function sanitizeChains(raw: unknown): PluginChains {
  const out = newChains();
  try {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const key of Object.keys(raw as object)) {
      if (!validKey(key)) continue;
      const list = (raw as Record<string, unknown>)[key];
      if (!Array.isArray(list)) continue;
      const seen = new Set<string>();
      const slots: PluginSlot[] = [];
      for (const item of list) {
        if (slots.length >= MAX_SLOTS_PER_CHAIN) break;
        const s = sanitizeSlot(item, seen);
        if (s) slots.push(s);
      }
      if (slots.length > 0) out[key] = slots;
    }
  } catch {
    return newChains();
  }
  return out;
}

export interface LegacyPadFxStateLike {
  pluginId: string;
  bypass: boolean;
  params: Record<string, number>;
}

/** Extracts numeric param map from a built-in slot's saved state (`{ params: { ... } }`). */
export function readBuiltinParamsFromState(state: unknown): Record<string, number> {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return {};
  const rawParams = (state as Record<string, unknown>).params;
  if (!rawParams || typeof rawParams !== 'object' || Array.isArray(rawParams)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(rawParams as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

/** True when a pad chain matches the legacy single-plugin Pad FX path (no WAMs, 1 builtin slot at 100% mix). */
export function isLegacySinglePadFxChain(chain: readonly PluginSlot[]): boolean {
  if (chain.length !== 1) return false;
  const s = chain[0];
  return s.kind === 'fx' && s.source === 'builtin' && Math.abs(s.mix - 1) < 1e-4;
}

/** Builds a Pad FX chain slot 1 from legacy `activePadFx` state when no `pluginChains.pad` is saved yet. */
export function migratePadFxToChain(
  legacy: LegacyPadFxStateLike | null | undefined,
  existingPadChain: readonly PluginSlot[] = [],
  idMap?: ReadonlyMap<string, string>,
): PluginSlot[] {
  if (existingPadChain.length > 0) {
    return existingPadChain.map((s) =>
      s.source === 'builtin' && idMap?.has(s.pluginId) ? { ...s, pluginId: idMap.get(s.pluginId)! } : s,
    );
  }
  if (!legacy || !legacy.pluginId) return [];
  const mappedId = idMap?.get(legacy.pluginId) ?? legacy.pluginId;
  return [
    {
      id: PAD_FX_MIGRATED_SLOT_ID,
      kind: 'fx',
      source: 'builtin',
      pluginId: mappedId,
      bypass: !!legacy.bypass,
      mix: 1,
      state: { params: { ...(legacy.params ?? {}) } },
    },
  ];
}

/** Mirrors slot 1 of a pad chain back to legacy `activePadFx` JSON when slot 1 is a built-in/community plugin. */
export function extractLegacyPadFxState(padChain: readonly PluginSlot[]): LegacyPadFxStateLike | null {
  const first = padChain[0];
  if (!first || first.kind !== 'fx' || first.source !== 'builtin') return null;
  return {
    pluginId: first.pluginId,
    bypass: first.bypass,
    params: readBuiltinParamsFromState(first.state),
  };
}

