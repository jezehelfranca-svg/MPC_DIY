/**
 * Runtime for one plugin insert chain: input -> [slot 1 .. slot N] -> output.
 * Supports both WAM 2.0 plugins (`source: 'wam'`) and built-in / community AudioWorklet plugins
 * (`source: 'builtin'`, e.g. BitBratz, GenLoss) in the same chain.
 * Each slot has a dry/wet mix and a bypass; a slot that fails to load or crashes passes audio through.
 */
import type { PluginSlot, PluginSource } from './pluginSlots';
import { readBuiltinParamsFromState } from './pluginSlots';
import {
  buildWamParamDescriptors,
  type UnifiedParamDescriptor,
} from './knobMapping';
import type { LoadedWam } from '../wam/wamTypes';
import type { MpcFxPlugin } from '../fx/types';
import {
  BUILTIN_FX_PLUGINS,
  ensureWorkletModule,
  getPluginDefaultParams,
  getPluginParams,
} from '../fx/pluginRegistry';

export type SlotStatus = 'loading' | 'ready' | 'error';

interface BuiltinSlotRuntime {
  plugin: MpcFxPlugin;
  node: AudioWorkletNode;
  params: Record<string, number>;
  descriptors: UnifiedParamDescriptor[];
}

interface SlotRuntime {
  id: string;
  source: PluginSource;
  pluginId: string;
  input: GainNode;
  dry: GainNode;
  wet: GainNode;
  output: GainNode;
  wam: LoadedWam | null;
  builtin: BuiltinSlotRuntime | null;
  paramDescriptors: UnifiedParamDescriptor[];
  status: SlotStatus;
  error?: string;
  /** state last applied from the project, so a re-sync does not reset a tweaked plugin */
  appliedState: unknown;
  /** the single in-flight load for this slot, shared by every sync() that arrives meanwhile */
  loading?: Promise<void>;
}

export interface PluginChainRuntimeOptions {
  /** Optional resolver for user-imported community AudioWorklet plugins (`source: 'builtin'`). */
  resolveBuiltin?: (pluginId: string) => MpcFxPlugin | null;
  /** Initial tempo in BPM forwarded to tempo-synced built-in plugins (e.g. BitBratz). */
  initialBpm?: number;
}

export class PluginChainRuntime {
  readonly input: GainNode;
  readonly output: GainNode;
  private slots: SlotRuntime[] = [];
  private syncToken = 0;
  private currentDesired: readonly PluginSlot[] | null = null;
  private tempoBpm = 120;
  private resolveBuiltin: (pluginId: string) => MpcFxPlugin | null;
  onStatus: ((slotId: string, status: SlotStatus, error?: string) => void) | null = null;

  constructor(private readonly ctx: BaseAudioContext, opts: PluginChainRuntimeOptions = {}) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.input.connect(this.output);
    this.tempoBpm = opts.initialBpm ?? 120;
    this.resolveBuiltin =
      opts.resolveBuiltin ??
      ((id) => BUILTIN_FX_PLUGINS.find((p) => p.id === id) ?? null);
  }

  public setBuiltinResolver(fn: (pluginId: string) => MpcFxPlugin | null): void {
    this.resolveBuiltin = fn;
  }

  public setTempo(bpm: number): void {
    this.tempoBpm = Math.max(40, Math.min(240, bpm));
    const now = this.ctx.currentTime;
    for (const s of this.slots) {
      if (!s.builtin) continue;
      try {
        s.builtin.node.parameters.get('bpm')?.setValueAtTime(this.tempoBpm, now);
      } catch { /* ignore */ }
    }
  }

  getStatus(slotId: string): { status: SlotStatus; error?: string } | null {
    const s = this.slots.find((x) => x.id === slotId);
    return s ? { status: s.status, error: s.error } : null;
  }

  getWam(slotId: string): LoadedWam | null {
    return this.slots.find((x) => x.id === slotId)?.wam ?? null;
  }

  isBuiltin(slotId: string): boolean {
    return !!this.slots.find((x) => x.id === slotId)?.builtin;
  }

  /** Normalized parameter descriptors (up to 8) for K1–K8 hardware mapping and generic fallback knobs. */
  getParamDescriptors(slotId: string): UnifiedParamDescriptor[] {
    return this.slots.find((x) => x.id === slotId)?.paramDescriptors ?? [];
  }

  /** Live numeric parameter values for a slot (sync for built-in, async for WAM). */
  async getParamValues(slotId: string): Promise<Record<string, number>> {
    const s = this.slots.find((x) => x.id === slotId);
    if (!s) return {};
    if (s.builtin) return { ...s.builtin.params };
    if (s.wam?.getParameterValues && s.paramDescriptors.length > 0) {
      try {
        const ids = s.paramDescriptors.map((d) => d.id);
        const vals = await s.wam.getParameterValues(false, ...ids);
        const out: Record<string, number> = {};
        for (const d of s.paramDescriptors) {
          const v = vals[d.id]?.value;
          if (typeof v === 'number' && Number.isFinite(v)) out[d.id] = v;
        }
        return out;
      } catch {
        return {};
      }
    }
    return {};
  }

  /** Updates a single parameter on either a built-in AudioWorklet slot or a WAM slot. */
  setParamValue(slotId: string, paramId: string, value: number): void {
    const s = this.slots.find((x) => x.id === slotId);
    if (!s || !Number.isFinite(value)) return;
    const desc = s.paramDescriptors.find((d) => d.id === paramId);
    const next = desc ? Math.min(desc.max, Math.max(desc.min, value)) : value;
    if (s.builtin) {
      s.builtin.params[paramId] = next;
      this.applyBuiltinParam(s.builtin.node, paramId, next);
      return;
    }
    if (s.wam?.setParameterValues) {
      void s.wam.setParameterValues({ [paramId]: { id: paramId, value: next, normalized: false } }).catch(() => {});
    }
  }

  /** Reads the live state of every loaded plugin (for project save). */
  async captureStates(): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const s of this.slots) {
      if (s.builtin) {
        out[s.id] = { params: { ...s.builtin.params } };
        continue;
      }
      if (!s.wam) continue;
      try {
        out[s.id] = await s.wam.getState();
      } catch { /* keep saved state */ }
    }
    return out;
  }

  /** Make the runtime match `desired`. Reuses loaded plugins for slots that stay. */
  async sync(desired: readonly PluginSlot[], opts: { applyState?: boolean } = {}): Promise<void> {
    const token = ++this.syncToken;
    const old = new Map(this.slots.map((s) => [s.id, s]));
    const next: SlotRuntime[] = [];
    for (const d of desired) {
      const prev = old.get(d.id);
      if (prev && prev.pluginId === d.pluginId && prev.source === d.source) {
        old.delete(d.id);
        next.push(prev);
      } else {
        next.push(this.makeSlot(d));
      }
    }
    for (const gone of old.values()) this.disposeSlot(gone);
    this.slots = next;
    this.rewire(desired);
    await Promise.all(
      desired.map(async (d, i) => {
        const rt = next[i];
        if (rt.status === 'loading' && !rt.wam && !rt.builtin) {
          // Reuse the load already in flight instead of creating a second instance.
          rt.loading ??= this.loadSlot(rt, d, token).finally(() => { rt.loading = undefined; });
          await rt.loading;
        } else if (opts.applyState && d.state != null) {
          // Project restore: reused instances take the saved state too.
          rt.appliedState = d.state;
          if (rt.builtin) {
            const restored = { ...getPluginDefaultParams(rt.builtin.plugin), ...readBuiltinParamsFromState(d.state) };
            rt.builtin.params = restored;
            for (const [id, val] of Object.entries(restored)) this.applyBuiltinParam(rt.builtin.node, id, val);
          } else if (rt.wam) {
            try { await rt.wam.setState(d.state); } catch { /* ignore */ }
          }
        }
        // Loaded plugins keep their live state: project state is applied only when a plugin is first loaded.
      }),
    );
    if (token === this.syncToken) this.rewire(desired);
  }

  private makeSlot(d: PluginSlot): SlotRuntime {
    const c = this.ctx;
    return {
      id: d.id,
      source: d.source,
      pluginId: d.pluginId,
      input: c.createGain(),
      dry: c.createGain(),
      wet: c.createGain(),
      output: c.createGain(),
      wam: null,
      builtin: null,
      paramDescriptors: [],
      status: 'loading',
      appliedState: undefined,
    };
  }

  private applyBuiltinParam(node: AudioWorkletNode, id: string, value: number): void {
    try {
      const param = node.parameters.get(id);
      if (param) param.setTargetAtTime(value, this.ctx.currentTime, 0.01);
      else node.port.postMessage({ type: 'param', id, value });
    } catch { /* ignore */ }
  }

  private async loadBuiltinSlot(rt: SlotRuntime, d: PluginSlot, token: number): Promise<void> {
    const plugin = this.resolveBuiltin(d.pluginId);
    if (!plugin) {
      rt.status = 'error';
      rt.error = `Unknown built-in FX "${d.pluginId}"`;
      this.onStatus?.(rt.id, rt.status, rt.error);
      return;
    }
    if (!this.ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') {
      rt.status = 'error';
      rt.error = 'AudioWorklet is not supported in this browser.';
      this.onStatus?.(rt.id, rt.status, rt.error);
      return;
    }
    try {
      await ensureWorkletModule(this.ctx, plugin.processorName, plugin.sourceCode);
      if (token !== this.syncToken && !this.slots.includes(rt)) return;
      const node = new AudioWorkletNode(this.ctx, plugin.processorName, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      if (token !== this.syncToken && !this.slots.includes(rt)) {
        this.disposeWorkletNode(node);
        return;
      }
      const savedParams = readBuiltinParamsFromState(d.state);
      const params = { ...getPluginDefaultParams(plugin), ...savedParams };
      const descriptors: UnifiedParamDescriptor[] = getPluginParams(plugin).map((p) => ({
        id: p.id,
        label: p.label,
        min: p.min,
        max: p.max,
        defaultValue: p.defaultValue,
        ...(p.step ? { step: p.step } : {}),
        ...(p.unit ? { unit: p.unit } : {}),
        ...(p.valueLabels ? { valueLabels: p.valueLabels } : {}),
      }));
      for (const [id, val] of Object.entries(params)) this.applyBuiltinParam(node, id, val);
      try {
        node.parameters.get('bpm')?.setValueAtTime(this.tempoBpm, this.ctx.currentTime);
      } catch { /* ignore */ }
      node.onprocessorerror = () => {
        if (!this.slots.includes(rt) || rt.builtin?.node !== node) return;
        this.disposeWorkletNode(node, rt.input);
        rt.builtin = null;
        rt.status = 'error';
        rt.error = `"${plugin.name}" crashed and was bypassed.`;
        this.onStatus?.(rt.id, rt.status, rt.error);
        this.rewire(this.currentDesired ?? [d]);
      };
      rt.builtin = { plugin, node, params, descriptors };
      rt.paramDescriptors = descriptors;
      rt.status = 'ready';
      rt.appliedState = d.state;
    } catch (e) {
      rt.status = 'error';
      rt.error = e instanceof Error ? e.message : String(e);
    }
    this.onStatus?.(rt.id, rt.status, rt.error);
    this.rewire(this.currentDesired ?? [d]);
  }

  private async loadSlot(rt: SlotRuntime, d: PluginSlot, token: number): Promise<void> {
    if (d.source === 'builtin') {
      await this.loadBuiltinSlot(rt, d, token);
      return;
    }
    // Lazy imports: the manifest uses Vite `?raw` and the WAM SDK needs AudioWorkletNode at import time; plain node tests have neither.
    const [{ BUNDLED_WAMS }, { createWamInstance }] = await Promise.all([
      import('../wam/bundled/manifest'),
      import('../wam/wamHost'),
    ]);
    const def = BUNDLED_WAMS.find((b) => b.id === d.pluginId && b.kind === 'fx');
    if (!def) {
      rt.status = 'error';
      rt.error = `Unknown plugin "${d.pluginId}"`;
      this.onStatus?.(rt.id, rt.status, rt.error);
      return;
    }
    try {
      const wam = await createWamInstance(
        this.ctx as AudioContext,
        { source: def.source, id: def.id, descriptor: def.descriptor },
        d.state ?? undefined,
      );
      if (token !== this.syncToken && !this.slots.includes(rt)) {
        wam.dispose();
        return;
      }
      rt.wam = wam;
      rt.status = 'ready';
      rt.appliedState = d.state;
      try {
        const info = await wam.getParameterInfo();
        rt.paramDescriptors = buildWamParamDescriptors(info);
      } catch {
        rt.paramDescriptors = [];
      }
    } catch (e) {
      rt.status = 'error';
      rt.error = e instanceof Error ? e.message : String(e);
    }
    this.onStatus?.(rt.id, rt.status, rt.error);
    this.rewire(this.currentDesired ?? [d]);
  }

  private rewire(desired: readonly PluginSlot[]): void {
    this.currentDesired = desired;
    try { this.input.disconnect(); } catch { /* */ }
    let prev: AudioNode = this.input;
    for (const rt of this.slots) {
      const d = desired.find((x) => x.id === rt.id);
      for (const n of [rt.input, rt.dry, rt.wet, rt.output]) {
        try { n.disconnect(); } catch { /* */ }
      }
      const procNode: AudioNode | null = rt.wam?.audioNode ?? rt.builtin?.node ?? null;
      if (procNode) {
        try { procNode.disconnect(); } catch { /* */ }
      }
      prev.connect(rt.input);
      rt.input.connect(rt.dry);
      rt.dry.connect(rt.output);
      const active = !!procNode && !d?.bypass;
      if (procNode && active) {
        rt.input.connect(procNode);
        procNode.connect(rt.wet);
        rt.wet.connect(rt.output);
      }
      const mix = d ? d.mix : 1;
      rt.wet.gain.value = active ? mix : 0;
      rt.dry.gain.value = active ? 1 - mix : 1;
      prev = rt.output;
    }
    prev.connect(this.output);
  }

  private disposeWorkletNode(node: AudioWorkletNode, input?: AudioNode): void {
    try { node.onprocessorerror = null; } catch { /* */ }
    if (input) {
      try { input.disconnect(node); } catch { /* */ }
    }
    try { node.port.postMessage({ type: 'dispose' }); } catch { /* */ }
    try { node.port.close(); } catch { /* */ }
    try { node.disconnect(); } catch { /* */ }
  }

  private disposeSlot(rt: SlotRuntime): void {
    rt.wam?.dispose();
    if (rt.builtin) {
      this.disposeWorkletNode(rt.builtin.node, rt.input);
      rt.builtin = null;
    }
    for (const n of [rt.input, rt.dry, rt.wet, rt.output]) {
      try { n.disconnect(); } catch { /* */ }
    }
  }

  dispose(): void {
    this.syncToken++;
    for (const s of this.slots) this.disposeSlot(s);
    this.slots = [];
  }
}
