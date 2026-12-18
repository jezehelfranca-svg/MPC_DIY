/**
 * Runtime for one plugin insert chain: input -> [slot 1 .. slot N] -> output.
 * Each slot has a dry/wet mix and a bypass; a slot that fails to load passes audio through.
 */
import type { PluginSlot } from './pluginSlots';
import type { LoadedWam } from '../wam/wamTypes';

export type SlotStatus = 'loading' | 'ready' | 'error';

interface SlotRuntime {
  id: string;
  pluginId: string;
  input: GainNode;
  dry: GainNode;
  wet: GainNode;
  output: GainNode;
  wam: LoadedWam | null;
  status: SlotStatus;
  error?: string;
  /** state last applied from the project, so a re-sync does not reset a tweaked plugin */
  appliedState: unknown;
  /** the single in-flight load for this slot, shared by every sync() that arrives meanwhile */
  loading?: Promise<void>;
}

export class PluginChainRuntime {
  readonly input: GainNode;
  readonly output: GainNode;
  private slots: SlotRuntime[] = [];
  private syncToken = 0;
  onStatus: ((slotId: string, status: SlotStatus, error?: string) => void) | null = null;

  constructor(private readonly ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.input.connect(this.output);
  }

  getStatus(slotId: string): { status: SlotStatus; error?: string } | null {
    const s = this.slots.find((x) => x.id === slotId);
    return s ? { status: s.status, error: s.error } : null;
  }

  getWam(slotId: string): LoadedWam | null {
    return this.slots.find((x) => x.id === slotId)?.wam ?? null;
  }

  /** Reads the live state of every loaded plugin (for project save). */
  async captureStates(): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const s of this.slots) {
      if (!s.wam) continue;
      try { out[s.id] = await s.wam.getState(); } catch { /* keep saved state */ }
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
      if (prev && prev.pluginId === d.pluginId) {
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
        if (rt.status === 'loading' && !rt.wam) {
          // Reuse the load already in flight instead of creating a second instance.
          rt.loading ??= this.loadSlot(rt, d, token).finally(() => { rt.loading = undefined; });
          await rt.loading;
        } else if (opts.applyState && rt.wam && d.state != null) {
          // Project restore: reused instances take the saved state too.
          rt.appliedState = d.state;
          try { await rt.wam.setState(d.state); } catch { /* ignore */ }
        }
        // Loaded plugins keep their live state: project state is applied only when a plugin is first loaded.
      }),
    );
    if (token === this.syncToken) this.rewire(desired);
  }

  private makeSlot(d: PluginSlot): SlotRuntime {
    const c = this.ctx;
    return {
      id: d.id, pluginId: d.pluginId,
      input: c.createGain(), dry: c.createGain(), wet: c.createGain(), output: c.createGain(),
      wam: null, status: 'loading', appliedState: undefined,
    };
  }

  private async loadSlot(rt: SlotRuntime, d: PluginSlot, token: number): Promise<void> {
    // Lazy imports: the manifest uses Vite `?raw` and the WAM SDK needs AudioWorkletNode at import time; plain node tests have neither.
    const [{ BUNDLED_WAMS }, { createWamInstance }] = await Promise.all([
      import('../wam/bundled/manifest'),
      import('../wam/wamHost'),
    ]);
    const def = BUNDLED_WAMS.find((b) => b.id === d.pluginId);
    if (!def) {
      rt.status = 'error'; rt.error = `Unknown plugin "${d.pluginId}"`;
      this.onStatus?.(rt.id, rt.status, rt.error);
      return;
    }
    try {
      const wam = await createWamInstance(this.ctx as AudioContext, { source: def.source, id: def.id, descriptor: def.descriptor }, d.state ?? undefined);
      if (token !== this.syncToken && !this.slots.includes(rt)) { wam.dispose(); return; }
      rt.wam = wam; rt.status = 'ready'; rt.appliedState = d.state;
    } catch (e) {
      rt.status = 'error'; rt.error = e instanceof Error ? e.message : String(e);
    }
    this.onStatus?.(rt.id, rt.status, rt.error);
    this.rewire(this.currentDesired ?? [d]);
  }

  private currentDesired: readonly PluginSlot[] | null = null;

  private rewire(desired: readonly PluginSlot[]): void {
    this.currentDesired = desired;
    try { this.input.disconnect(); } catch { /* */ }
    let prev: AudioNode = this.input;
    for (const rt of this.slots) {
      const d = desired.find((x) => x.id === rt.id);
      for (const n of [rt.input, rt.dry, rt.wet, rt.output]) { try { n.disconnect(); } catch { /* */ } }
      if (rt.wam) { try { rt.wam.audioNode.disconnect(); } catch { /* */ } }
      prev.connect(rt.input);
      rt.input.connect(rt.dry); rt.dry.connect(rt.output);
      const active = !!rt.wam && !(d?.bypass);
      if (rt.wam && active) { rt.input.connect(rt.wam.audioNode); rt.wam.audioNode.connect(rt.wet); rt.wet.connect(rt.output); }
      const mix = d ? d.mix : 1;
      rt.wet.gain.value = active ? mix : 0;
      rt.dry.gain.value = active ? 1 - mix : 1;
      prev = rt.output;
    }
    prev.connect(this.output);
  }

  private disposeSlot(rt: SlotRuntime): void {
    rt.wam?.dispose();
    for (const n of [rt.input, rt.dry, rt.wet, rt.output]) { try { n.disconnect(); } catch { /* */ } }
  }

  dispose(): void {
    this.syncToken++;
    for (const s of this.slots) this.disposeSlot(s);
    this.slots = [];
  }
}
