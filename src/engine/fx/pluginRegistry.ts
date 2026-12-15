/**
 * Pad FX plugin registry: built-in descriptors, community plugin import, per-context AudioWorklet
 * module loading, and hardware knob (K1..K8 = CC20..27) -> plugin parameter mapping.
 *
 * The built-ins (BitBratz, GenLoss) ship their full DSP worklet sources from `./worklets/*`.
 */
import {
  MAX_FX_PLUGIN_SOURCE_BYTES,
  type MpcFxParamDescriptor,
  type MpcFxPlugin,
} from './types';
import { BITBRATZ_WORKLET_SOURCE } from './worklets/bitbratz';
import { GENLOSS_WORKLET_SOURCE } from './worklets/genloss';

// ---------------------------------------------------------------------------
// Hashing & processor-name rewriting
// ---------------------------------------------------------------------------

/** Deterministic short hex hash (32-bit FNV-1a, 8 hex chars). */
export function computeSourceHash(src: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < src.length; i++) {
    h ^= src.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function sourceByteLength(src: string): number {
  return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(src).length : src.length;
}

const REGISTER_PROCESSOR_RE = /registerProcessor\s*\(\s*(['"])([^'"\\\r\n]+)\1/g;

export type RewriteResult =
  | { ok: true; processorName: string; code: string }
  | { ok: false; reason: string };

/**
 * Rewrites every `registerProcessor('name', ...)` to `registerProcessor('name__<uniqueName>', ...)`
 * so re-importing an edited plugin never throws NotSupportedError ("name already registered").
 * `uniqueName` is the suffix (normally `computeSourceHash(sourceCode)`); it defaults to that hash when
 * empty. Returns the first registered processor's rewritten name.
 */
export function rewriteProcessorRegistration(sourceCode: string, uniqueName: string): RewriteResult {
  if (typeof sourceCode !== 'string' || sourceCode.trim() === '') {
    return { ok: false, reason: 'Plugin source is empty.' };
  }
  if (sourceByteLength(sourceCode) > MAX_FX_PLUGIN_SOURCE_BYTES) {
    return { ok: false, reason: 'Plugin source exceeds the 512 KB limit.' };
  }
  const suffix = (uniqueName || computeSourceHash(sourceCode)).replace(/[^A-Za-z0-9_-]/g, '');
  const safeSuffix = suffix || computeSourceHash(sourceCode);
  let firstName: string | null = null;
  const code = sourceCode.replace(REGISTER_PROCESSOR_RE, (_m, quote: string, name: string) => {
    const renamed = `${name}__${safeSuffix}`;
    if (firstName === null) firstName = renamed;
    return `registerProcessor(${quote}${renamed}${quote}`;
  });
  if (firstName === null) {
    return { ok: false, reason: 'No registerProcessor("name", ...) call found in the plugin source.' };
  }
  return { ok: true, processorName: firstName, code };
}

// ---------------------------------------------------------------------------
// Built-in plugins
// ---------------------------------------------------------------------------

type ParamTriple = [MpcFxParamDescriptor, MpcFxParamDescriptor, MpcFxParamDescriptor];

const BITBRATZ_PRIMARY: ParamTriple = [
  { id: 'smpRate', label: 'Smp Rate', min: 0, max: 1, defaultValue: 0, step: 0.01 },
  { id: 'bits', label: 'Bits', min: 0, max: 1, defaultValue: 0, step: 0.01 },
  { id: 'mix', label: 'Mix', min: 0, max: 1, defaultValue: 1, step: 0.01 },
];
const BITBRATZ_SHIFT: ParamTriple = [
  { id: 'filter', label: 'Filter', min: 0, max: 1, defaultValue: 0, step: 0.01 },
  { id: 'stutter', label: 'Stutter', min: 0, max: 1, defaultValue: 0, step: 0.01 },
  { id: 'seq', label: 'Seq', min: 0, max: 1, defaultValue: 0, step: 0.01 },
];

/** GenLoss `model` (0..11) display names; index = model value. */
export const GENLOSS_MODEL_LABELS: readonly string[] = [
  'Flat',
  '4-Track',
  'Cassette',
  'VHS',
  'Dictaphone',
  'Reel-to-Reel',
  'Microcassette',
  'AM Radio',
  'Telephone',
  'Vinyl 78',
  'Walkman',
  'Broadcast',
];
const GENLOSS_PRIMARY: ParamTriple = [
  { id: 'wow', label: 'Wow', min: 0, max: 1, defaultValue: 0.25, step: 0.01 },
  { id: 'saturate', label: 'Saturate', min: 0, max: 1, defaultValue: 0.2, step: 0.01 },
  { id: 'volume', label: 'Volume', min: 0, max: 1.5, defaultValue: 1, step: 0.01 },
];
const GENLOSS_SHIFT: ParamTriple = [
  { id: 'flutter', label: 'Flutter', min: 0, max: 1, defaultValue: 0.15, step: 0.01 },
  { id: 'failure', label: 'Failure', min: 0, max: 1, defaultValue: 0, step: 0.01 },
  { id: 'model', label: 'Model', min: 0, max: 11, defaultValue: 1, step: 1, valueLabels: GENLOSS_MODEL_LABELS },
];

export const BITBRATZ_PLUGIN: MpcFxPlugin = {
  id: 'builtin-bitbratz',
  name: 'BitBratz',
  author: 'MPC DIY',
  workletUrl: 'builtin://bitbratz',
  processorName: 'bitbratz-processor',
  sourceCode: BITBRATZ_WORKLET_SOURCE,
  builtIn: true,
  bypass: false,
  primaryParams: BITBRATZ_PRIMARY,
  shiftParams: BITBRATZ_SHIFT,
};

export const GENLOSS_PLUGIN: MpcFxPlugin = {
  id: 'builtin-genloss',
  name: 'GenLoss',
  author: 'MPC DIY',
  workletUrl: 'builtin://genloss',
  processorName: 'genloss-processor',
  sourceCode: GENLOSS_WORKLET_SOURCE,
  builtIn: true,
  bypass: false,
  primaryParams: GENLOSS_PRIMARY,
  shiftParams: GENLOSS_SHIFT,
};

export const BUILTIN_FX_PLUGINS: readonly MpcFxPlugin[] = [BITBRATZ_PLUGIN, GENLOSS_PLUGIN];

/** All six parameter descriptors: primary 1..3 then shift 1..3. */
export function getPluginParams(plugin: MpcFxPlugin): MpcFxParamDescriptor[] {
  return [...plugin.primaryParams, ...plugin.shiftParams];
}

/** Default value for every parameter of `plugin`, keyed by parameter id. */
export function getPluginDefaultParams(plugin: MpcFxPlugin): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of getPluginParams(plugin)) out[p.id] = p.defaultValue;
  return out;
}

// ---------------------------------------------------------------------------
// Community plugin import
// ---------------------------------------------------------------------------

/** Index of the matching closing bracket for the opener at `start`, ignoring string literals; -1 if unbalanced. */
function findMatchingBracket(src: string, start: number): number {
  const open = src[start];
  const close = open === '[' ? ']' : open === '{' ? '}' : ')';
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function readNumberProp(body: string, prop: string): number | undefined {
  const m = new RegExp(`\\b${prop}\\s*:\\s*(-?\\d*\\.?\\d+(?:[eE][-+]?\\d+)?)`).exec(body);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : undefined;
}

function prettyLabel(id: string): string {
  const spaced = id.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : id;
}

/** Statically (no eval) extracts `static get parameterDescriptors()` entries; at most 6. */
function extractParameterDescriptors(src: string): MpcFxParamDescriptor[] {
  const anchor = src.search(/parameterDescriptors\s*(?:\(\s*\)|=)/);
  if (anchor < 0) return [];
  const arrStart = src.indexOf('[', anchor);
  if (arrStart < 0) return [];
  const arrEnd = findMatchingBracket(src, arrStart);
  if (arrEnd < 0) return [];
  const arr = src.slice(arrStart + 1, arrEnd);

  const out: MpcFxParamDescriptor[] = [];
  let i = 0;
  while (i < arr.length && out.length < 6) {
    const objStart = arr.indexOf('{', i);
    if (objStart < 0) break;
    const objEnd = findMatchingBracket(arr, objStart);
    if (objEnd < 0) break;
    i = objEnd + 1;
    const body = arr.slice(objStart + 1, objEnd);
    const nameMatch = /\bname\s*:\s*(['"])([A-Za-z0-9_-]{1,40})\1/.exec(body);
    if (!nameMatch) continue;
    const id = nameMatch[2];
    if (out.some((p) => p.id === id)) continue;
    let min = readNumberProp(body, 'minValue') ?? 0;
    let max = readNumberProp(body, 'maxValue') ?? 1;
    // AudioParam defaults for open ranges are +/-3.4e38; clamp to a usable knob range.
    min = Math.max(min, -1e6);
    max = Math.min(max, 1e6);
    if (max <= min) max = min + 1;
    const def = Math.min(max, Math.max(min, readNumberProp(body, 'defaultValue') ?? min));
    out.push({ id, label: prettyLabel(id), min, max, defaultValue: def });
  }
  return out;
}

function placeholderParam(slot: number): MpcFxParamDescriptor {
  return { id: `__unused${slot}`, label: '—', min: 0, max: 1, defaultValue: 0, step: 0.01 };
}

function genericParam(slot: number): MpcFxParamDescriptor {
  return { id: `param${slot}`, label: `Param ${slot}`, min: 0, max: 1, defaultValue: 0.5, step: 0.01 };
}

function slugFromFileName(fileName: string): string {
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return slug || 'plugin';
}

export type RegisterCommunityResult =
  | { ok: true; plugin: MpcFxPlugin }
  | { ok: false; reason: string };

/**
 * Builds a complete `MpcFxPlugin` from a user-supplied AudioWorklet module. The id is deterministic
 * for (fileName, source) so project reloads re-derive the same plugin the state refers to.
 */
export function registerCommunityPluginFromSource(fileName: string, sourceCode: string): RegisterCommunityResult {
  if (typeof sourceCode !== 'string') return { ok: false, reason: 'Plugin source is not text.' };
  const hash = computeSourceHash(sourceCode);
  const rewritten = rewriteProcessorRegistration(sourceCode, hash);
  if (!rewritten.ok) return rewritten;

  const slug = slugFromFileName(fileName);
  const declared = extractParameterDescriptors(sourceCode);
  const params: MpcFxParamDescriptor[] = [];
  for (let slot = 1; slot <= 6; slot++) {
    params.push(declared[slot - 1] ?? (declared.length === 0 ? genericParam(slot) : placeholderParam(slot)));
  }
  const authorMatch = /@author\s+([^\r\n*]{1,80})/.exec(sourceCode);

  return {
    ok: true,
    plugin: {
      id: `community-${slug}-${hash}`,
      name: prettyLabel(slug),
      author: authorMatch ? authorMatch[1].trim() : 'Community',
      workletUrl: `community://${slug}/${hash}`,
      processorName: rewritten.processorName,
      sourceCode: rewritten.code,
      bypass: false,
      primaryParams: [params[0], params[1], params[2]],
      shiftParams: [params[3], params[4], params[5]],
    },
  };
}

// ---------------------------------------------------------------------------
// AudioWorklet module loading (cached per BaseAudioContext)
// ---------------------------------------------------------------------------

const workletModuleCache = new WeakMap<BaseAudioContext, Map<string, Promise<void>>>();

/**
 * Loads `sourceCode` into `ctx.audioWorklet` once per (context, moduleKey). Works for live and
 * offline contexts. A failed load is evicted from the cache so it can be retried.
 */
export function ensureWorkletModule(ctx: BaseAudioContext, moduleKey: string, sourceCode: string): Promise<void> {
  let perCtx = workletModuleCache.get(ctx);
  if (!perCtx) {
    perCtx = new Map();
    workletModuleCache.set(ctx, perCtx);
  }
  const cached = perCtx.get(moduleKey);
  if (cached) return cached;

  const loading = (async () => {
    if (!ctx.audioWorklet || typeof ctx.audioWorklet.addModule !== 'function') {
      throw new Error('AudioWorklet is not available in this audio context.');
    }
    const blobUrl = URL.createObjectURL(new Blob([sourceCode], { type: 'application/javascript' }));
    try {
      await ctx.audioWorklet.addModule(blobUrl);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  })();
  perCtx.set(moduleKey, loading);
  loading.catch(() => {
    if (perCtx!.get(moduleKey) === loading) perCtx!.delete(moduleKey);
  });
  return loading;
}

// ---------------------------------------------------------------------------
// Hardware knob mapping (K1..K8 = CC20..27)
// ---------------------------------------------------------------------------

export type PluginKnobTarget =
  | { kind: 'param'; paramId: string; value: number; descriptor: MpcFxParamDescriptor }
  | { kind: 'bypass'; bypass: boolean };

/** Maps a normalized 0..1 knob position onto a descriptor's range (snapped to `step` / labels). */
export function normalizedToParamValue(desc: MpcFxParamDescriptor, normalized0to1: number): number {
  const norm = Number.isFinite(normalized0to1) ? Math.min(1, Math.max(0, normalized0to1)) : 0;
  let value = desc.min + norm * (desc.max - desc.min);
  const step = desc.valueLabels ? 1 : desc.step;
  if (step && step > 0) value = desc.min + Math.round((value - desc.min) / step) * step;
  return Math.min(desc.max, Math.max(desc.min, Number(value.toFixed(6))));
}

/**
 * K1-K3 -> primary params (shift params while Shift is held); K4-K6 -> shift params directly so all six
 * are reachable at once on 8-knob controllers; K7 -> mix/volume (else primary 3); K8 -> bypass (>= 0.5).
 */
export function mapKnobCcToPluginParam(
  plugin: MpcFxPlugin,
  knobIndex0to7: number,
  shiftHeld: boolean,
  normalized0to1: number
): PluginKnobTarget | null {
  const k = Math.trunc(knobIndex0to7);
  if (!Number.isFinite(k) || k < 0 || k > 7) return null;
  const toParam = (descriptor: MpcFxParamDescriptor): PluginKnobTarget => ({
    kind: 'param',
    paramId: descriptor.id,
    value: normalizedToParamValue(descriptor, normalized0to1),
    descriptor,
  });
  if (k <= 2) return toParam(shiftHeld ? plugin.shiftParams[k] : plugin.primaryParams[k]);
  if (k <= 5) return toParam(plugin.shiftParams[k - 3]);
  if (k === 6) {
    const all = getPluginParams(plugin);
    const level = all.find((p) => p.id === 'mix') ?? all.find((p) => p.id === 'volume') ?? plugin.primaryParams[2];
    return toParam(level);
  }
  return { kind: 'bypass', bypass: normalized0to1 >= 0.5 };
}
