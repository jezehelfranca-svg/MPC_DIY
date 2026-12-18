import type { WebAudioModule, WamNode } from '@webaudiomodules/api';

export interface LoadedWam {
  /** The WAM's audio node: connect it into your graph. */
  audioNode: AudioNode;
  /** The underlying WAM instance (descriptor, moduleId, instanceId...). */
  module: WebAudioModule<WamNode>;
  getState(): Promise<unknown>;
  setState(state: unknown): Promise<void>;
  getParameterInfo(...ids: string[]): Promise<Record<string, unknown>>;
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
    createGui: () => instance.createGui(),
    dispose() {
      if (disposed) return;
      disposed = true;
      try { node.disconnect(); } catch { /* ignore */ }
      try { node.destroy(); } catch { /* ignore */ }
    },
  };
}
