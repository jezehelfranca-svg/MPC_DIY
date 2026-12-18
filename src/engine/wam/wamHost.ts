/**
 * WAM 2.0 host bootstrap. Lazy: nothing touches Web Audio at import time.
 * One host group per AudioContext (cached via WeakMap).
 */
import { initializeWamHost as sdkInitializeWamHost, initializeWamEnv, initializeWamGroup, apiVersion } from '@webaudiomodules/sdk';
import { loadWamConstructor, type WamModuleSource } from './wamLoader';
import type { LoadedWam } from './wamTypes';
import { wrapWamInstance } from './wamTypes';

export interface WamHostInfo {
  hostGroupId: string;
  hostGroupKey: string;
}

const hostCache = new WeakMap<BaseAudioContext, Promise<WamHostInfo>>();

/**
 * SDK path uses blob: worklet modules, which Chromium rejects from file:// (opaque origin).
 * Fall back to the same injection via a data: URL, which works everywhere.
 */
async function initHostGroup(ctx: BaseAudioContext): Promise<[string, string]> {
  try {
    return await sdkInitializeWamHost(ctx);
  } catch (blobErr) {
    const groupId = `wam-host-${performance.now().toString()}`;
    const groupKey = performance.now().toString();
    const inject = (fn: (...a: never[]) => unknown, ...args: unknown[]) =>
      ctx.audioWorklet.addModule(
        `data:text/javascript;charset=utf-8,${encodeURIComponent(`(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(', ')});`)}`,
      );
    try {
      await inject(initializeWamEnv as never, apiVersion);
      await inject(initializeWamGroup as never, groupId, groupKey);
    } catch {
      throw blobErr;
    }
    return [groupId, groupKey];
  }
}

/** Initialize (once per AudioContext) the WamEnv + WamGroup inside the AudioWorklet. */
export function initializeWamHost(ctx: BaseAudioContext): Promise<WamHostInfo> {
  let p = hostCache.get(ctx);
  if (!p) {
    if (!ctx.audioWorklet) {
      return Promise.reject(new Error('WAM host: AudioWorklet is not available in this context (requires a secure context or file://).'));
    }
    p = initHostGroup(ctx)
      .then(([hostGroupId, hostGroupKey]) => ({ hostGroupId, hostGroupKey }))
      .catch((e) => {
        hostCache.delete(ctx); // allow retry
        throw new Error(`WAM host initialization failed: ${e instanceof Error ? e.message : String(e)}`);
      });
    hostCache.set(ctx, p);
  }
  return p;
}

/**
 * Load a WAM from `moduleSource` (JS source string or URL) and instantiate it.
 * `initialState` is passed to the plugin's createInstance.
 */
export async function createWamInstance(
  ctx: BaseAudioContext,
  moduleSource: WamModuleSource,
  initialState?: unknown,
): Promise<LoadedWam> {
  const { hostGroupId } = await initializeWamHost(ctx);
  const Ctor = await loadWamConstructor(ctx, moduleSource);
  let instance;
  try {
    instance = await Ctor.createInstance(hostGroupId, ctx as AudioContext, initialState);
  } catch (e) {
    throw new Error(`WAM createInstance failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  return wrapWamInstance(instance);
}
