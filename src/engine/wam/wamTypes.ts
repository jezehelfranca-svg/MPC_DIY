import type { WebAudioModule, WamNode } from '@webaudiomodules/api';

export interface LoadedWam {
  /** The WAM's audio node: connect it into your graph. */
  audioNode: AudioNode;
  /** The underlying WAM instance (descriptor, moduleId, instanceId...). */
  module: WebAudioModule<WamNode>;
  getState(): Promise<unknown>;
  setState(state: unknown): Promise<void>;
  getParameterInfo(...ids: string[]): Promise<Record<string, unknown>>;
  getParameterValues?(normalized?: boolean, ...ids: string[]): Promise<Record<string, { value?: number }>>;
  setParameterValues?(values: Record<string, { id?: string; value: number; normalized?: boolean }>): Promise<void>;
  scheduleEvents?(...events: Array<{ type: string; time?: number; data?: unknown }>): void;
  clearEvents?(): void;
  /** Plugin GUI element (may be unsupported/throw for some plugins). Caller appends it to the DOM. */
  createGui(): Promise<Element>;
  /** Disconnect and destroy the node (and GUI if requested through the plugin). Idempotent. */
  dispose(): void;
}

export function wrapWamInstance(instance: WebAudioModule<WamNode>): LoadedWam {
  let disposed = false;
  const node = instance.audioNode as unknown as AudioNode & WamNode;
  return {
    audioNode: node,
    module: instance,
    getState: () => node.getState(),
    setState: (s) => node.setState(s as never),
    getParameterInfo: (...ids) => node.getParameterInfo(...ids) as Promise<Record<string, unknown>>,
    getParameterValues: async (normalized = false, ...ids) => {
      if (typeof node.getParameterValues !== 'function') return {};
      return (await node.getParameterValues(normalized, ...ids)) as Record<string, { value?: number }>;
    },
    setParameterValues: async (values) => {
      if (typeof node.setParameterValues !== 'function') return;
      await node.setParameterValues(values as never);
    },
    scheduleEvents: (...events) => {
      if (typeof node.scheduleEvents === 'function') {
        node.scheduleEvents(...(events as never[]));
      }
    },
    clearEvents: () => {
      if (typeof node.clearEvents === 'function') {
        node.clearEvents();
      }
    },
    createGui: () => instance.createGui(),
    dispose() {
      if (disposed) return;
      disposed = true;
      try { node.disconnect(); } catch { /* ignore */ }
      try { node.destroy(); } catch { /* ignore */ }
    },
  };
}
