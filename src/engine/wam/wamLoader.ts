/**
 * Loads a WAM ES module from a JS source string (Blob URL) or a URL.
 * Works offline / file:// when given a source string. Shared promise per (ctx, plugin).
 */
import type { WebAudioModule, WamNode } from '@webaudiomodules/api';

export interface WebAudioModuleConstructor {
  isWebAudioModuleConstructor: boolean;
  createInstance(groupId: string, audioContext: AudioContext, initialState?: unknown): Promise<WebAudioModule<WamNode>>;
}

/**
 * `descriptor`: the plugin's descriptor.json contents. Offline (source string) plugins can't
 * fetch it, so it is injected as a data: URL the plugin's own `_loadDescriptor` fetches.
 */
export type WamModuleSource = { source: string; id?: string; descriptor?: Record<string, unknown> } | { url: string };

export const WAM_LOAD_TIMEOUT_MS = 10_000;

const cache = new WeakMap<BaseAudioContext, Map<string, Promise<WebAudioModuleConstructor>>>();

function hashString(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `${s.length}:${h.toString(36)}`;
}

function sourceKey(src: WamModuleSource): string {
  if ('url' in src) return `url:${src.url}`;
  return `src:${src.id ?? hashString(src.source)}`;
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`WAM load timed out after ${ms / 1000}s (${what})`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

function isOpaqueOrigin(): boolean {
  return typeof location !== 'undefined' && (location.protocol === 'file:' || location.origin === 'null');
}

async function importModule(src: WamModuleSource): Promise<WebAudioModuleConstructor> {
  let url: string;
  let revoke: (() => void) | null = null;
  if ('url' in src) {
    url = src.url;
  } else {
    if (typeof src.source !== 'string' || !src.source.trim()) throw new Error('WAM source string is empty');
    // A blob: URL can't be a base for relative URLs, so webpack-built WAMs that do
    // `new URL('.', import.meta.url)` would throw. Substitute a harmless placeholder base
    // (WAMs bundled here never fetch from it).
    const base = JSON.stringify(`https://wam.invalid/${encodeURIComponent(src.id ?? 'plugin')}/index.js`);
    let patched = src.source.replace(/import\.meta\.url/g, base);
    if (isOpaqueOrigin()) {
      // Chromium refuses blob: AudioWorklet modules from file:// / opaque origins. The SDK's
      // addFunctionModule inside the plugin uses one; switch it to a data: URL.
      // (Quote-style agnostic: the plugin source embeds this code both raw and inside eval("...") strings.)
      patched = patched.replace(
        /URL\.createObjectURL\(new Blob\(\[text\], \{ type: (\\?)"text\/javascript\1" \}\)\)/g,
        (_m, q: string) => `(${q}"data:text/javascript;charset=utf-8,${q}" + encodeURIComponent(text))`,
      );
    }
    url = URL.createObjectURL(new Blob([patched], { type: 'text/javascript' }));
    revoke = () => URL.revokeObjectURL(url);
  }
  try {
    // Hide the specifier from bundlers: this must stay a runtime dynamic import.
    const mod = await import(/* @vite-ignore */ url);
    const Ctor = mod?.default;
    if (typeof Ctor !== 'function' || !Ctor.isWebAudioModuleConstructor) {
      throw new Error('module has no WebAudioModule default export (not a WAM 2.0 plugin?)');
    }
    if ('source' in src && src.descriptor) {
      const descriptorUrl = `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(src.descriptor))}`;
      const Base = Ctor as unknown as new (...a: unknown[]) => Record<string, unknown>;
      class OfflineWam extends Base {
        constructor(...a: unknown[]) {
          super(...a);
          this._descriptorUrl = descriptorUrl;
        }
      }
      return OfflineWam as unknown as WebAudioModuleConstructor;
    }
    return Ctor as WebAudioModuleConstructor;
  } finally {
    // Safe to revoke once the module has been evaluated.
    revoke?.();
  }
}

export function loadWamConstructor(ctx: BaseAudioContext, src: WamModuleSource): Promise<WebAudioModuleConstructor> {
  let perCtx = cache.get(ctx);
  if (!perCtx) { perCtx = new Map(); cache.set(ctx, perCtx); }
  const key = sourceKey(src);
  let p = perCtx.get(key);
  if (!p) {
    const label = 'url' in src ? src.url : src.id ?? 'inline source';
    p = withTimeout(importModule(src), WAM_LOAD_TIMEOUT_MS, label).catch((e) => {
      perCtx!.delete(key); // allow retry after failure
      throw new Error(`Failed to load WAM "${label}": ${e instanceof Error ? e.message : String(e)}`);
    });
    perCtx.set(key, p);
  }
  return p;
}

/** Convenience: load a WAM module from a JS source string. */
export const loadWamFromSource = (ctx: BaseAudioContext, source: string, id?: string) =>
  loadWamConstructor(ctx, { source, id });
/** Convenience: load a WAM module from a URL. */
export const loadWamFromUrl = (ctx: BaseAudioContext, url: string) => loadWamConstructor(ctx, { url });
