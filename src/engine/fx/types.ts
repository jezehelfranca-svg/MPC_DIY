/**
 * Shared types for the selective Pad FX bus and the modular FX plugin registry.
 *
 * A plugin is an AudioWorklet processor described by up to six "front panel" parameters:
 * three primary and three shift parameters, reachable from K1..K8 on a hardware controller.
 */

/** Which pads feed the Pad FX insert: every pad, or only pads with `fxEnabled === true`. */
export type PadFxScope = 'all' | 'selected';

export interface MpcFxParamDescriptor {
  id: string;
  label: string;
  min: number;
  max: number;
  defaultValue: number;
  unit?: string;
  step?: number;
  /** Optional discrete labels (index = Math.round(value - min)). */
  valueLabels?: readonly string[];
}

export interface MpcFxPlugin {
  id: string;
  name: string;
  author: string;
  /** Informational module URL/key for the worklet (the registry loads `sourceCode` through a Blob URL). */
  workletUrl: string;
  /** The name passed to `registerProcessor` / `new AudioWorkletNode`. */
  processorName: string;
  /** Full AudioWorklet module source. */
  sourceCode: string;
  builtIn?: boolean;
  bypass: boolean;
  primaryParams: [MpcFxParamDescriptor, MpcFxParamDescriptor, MpcFxParamDescriptor];
  shiftParams: [MpcFxParamDescriptor, MpcFxParamDescriptor, MpcFxParamDescriptor];
}

/** Persisted state of the active Pad FX plugin. */
export interface MpcFxPluginState {
  pluginId: string;
  bypass: boolean;
  params: Record<string, number>;
}

/** A user-imported (community) plugin as stored in a project: only the source is trusted, descriptors are re-derived. */
export interface StoredCommunityFxPlugin {
  id: string;
  name: string;
  author: string;
  sourceCode: string;
}

/** Maximum accepted size of a community plugin's source (512 KB). */
export const MAX_FX_PLUGIN_SOURCE_BYTES = 512 * 1024;

/** Maximum number of community (user-imported) Pad FX plugins kept in a project. */
export const MAX_COMMUNITY_FX_PLUGINS = 16;
