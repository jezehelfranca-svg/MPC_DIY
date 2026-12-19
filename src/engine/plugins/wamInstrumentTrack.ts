/**
 * Runtime owning a single WAM 2.0 instrument plugin instance routed to a track or synth bus.
 * Accepts an injected loader so unit tests can drive note on/off, scheduling, and all-notes-off
 * with a fake WAM node (no Web Audio or browser required).
 */
import type { LoadedWam } from '../wam/wamTypes';
import {
  buildWamParamDescriptors,
  type UnifiedParamDescriptor,
} from './knobMapping';
import {
  clampAudioTime,
  clampMidiChannel,
  clampMidiNumber,
  encodeAllNotesOff,
  encodeControlChange,
  encodeNoteOff,
  encodeNoteOn,
  encodePitchBend,
  makeNotePairEvents,
  makeWamMidiEvent,
  type WamMidiEvent,
} from './wamMidi';

export type WamInstrumentStatus = 'idle' | 'loading' | 'ready' | 'error';

export type WamInstrumentLoader = (
  ctx: BaseAudioContext,
  pluginId: string,
  initialState?: unknown,
) => Promise<LoadedWam>;

export interface WamInstrumentTrackOptions {
  loader?: WamInstrumentLoader;
  onStatus?: (status: WamInstrumentStatus, error?: string) => void;
  defaultChannel?: number;
}

function defaultWamLoader(
  ctx: BaseAudioContext,
  pluginId: string,
  initialState?: unknown,
): Promise<LoadedWam> {
  return (async () => {
    const [{ BUNDLED_WAMS }, { createWamInstance }] = await Promise.all([
      import('../wam/bundled/manifest'),
      import('../wam/wamHost'),
    ]);
    const def = BUNDLED_WAMS.find((b) => b.id === pluginId && b.kind === 'instrument');
    if (!def) {
      throw new Error(`Unknown WAM instrument "${pluginId}"`);
    }
    return createWamInstance(
      ctx as AudioContext,
      { source: def.source, id: def.id, descriptor: def.descriptor },
      initialState,
    );
  })();
}

interface HeldNote {
  midi: number;
  channel: number;
}

export class WamInstrumentTrack {
  readonly output: GainNode;
  private wam: LoadedWam | null = null;
  private loadedPluginId: string | null = null;
  private status: WamInstrumentStatus = 'idle';
  private error?: string;
  private loadPromise: Promise<void> | null = null;
  private loadToken = 0;
  private paramDescriptors: UnifiedParamDescriptor[] = [];
  private heldNotes = new Map<string, HeldNote>();
  private readonly loader: WamInstrumentLoader;
  private readonly onStatus?: (status: WamInstrumentStatus, error?: string) => void;
  private readonly defaultChannel: number;
  private disposed = false;

  constructor(
    private readonly ctx: BaseAudioContext,
    destination?: AudioNode,
    opts: WamInstrumentTrackOptions = {},
  ) {
    this.output = ctx.createGain();
    if (destination) this.output.connect(destination);
    this.loader = opts.loader ?? defaultWamLoader;
    this.onStatus = opts.onStatus;
    this.defaultChannel = clampMidiChannel(opts.defaultChannel ?? 0);
  }

  getStatus(): { status: WamInstrumentStatus; error?: string; pluginId: string | null } {
    return { status: this.status, error: this.error, pluginId: this.loadedPluginId };
  }

  getWam(): LoadedWam | null {
    return this.wam;
  }

  getPluginId(): string | null {
    return this.loadedPluginId;
  }

  getParamDescriptors(): UnifiedParamDescriptor[] {
    return this.paramDescriptors;
  }

  setDestination(destination: AudioNode | null): void {
    try { this.output.disconnect(); } catch { /* ignore */ }
    if (destination && !this.disposed) {
      try { this.output.connect(destination); } catch { /* ignore */ }
    }
  }

  setGain(value: number): void {
    const safe = Number.isFinite(value) ? Math.max(0, Math.min(2, value)) : 1;
    try {
      this.output.gain.setTargetAtTime(safe, this.ctx.currentTime ?? 0, 0.01);
    } catch {
      this.output.gain.value = safe;
    }
  }

  async load(pluginId: string, initialState?: unknown): Promise<void> {
    if (this.disposed) return;
    if (this.loadedPluginId === pluginId && this.status === 'ready' && this.wam) {
      if (initialState !== undefined && initialState !== null) {
        try { await this.wam.setState(initialState); } catch { /* ignore */ }
      }
      return;
    }
    if (this.loadedPluginId === pluginId && this.loadPromise) {
      return this.loadPromise;
    }

    const token = ++this.loadToken;
    this.disposeCurrentWam();
    this.loadedPluginId = pluginId;
    this.setStatus('loading');

    let promise!: Promise<void>;
    promise = (async () => {
      try {
        const wam = await this.loader(this.ctx, pluginId, initialState ?? undefined);
        if (this.disposed || token !== this.loadToken) {
          wam.dispose();
          return;
        }
        try {
          wam.audioNode.connect(this.output);
        } catch (err) {
          wam.dispose();
          throw err;
        }
        this.wam = wam;
        try {
          const info = await wam.getParameterInfo();
          this.paramDescriptors = buildWamParamDescriptors(info);
        } catch {
          this.paramDescriptors = [];
        }
        if (initialState !== undefined && initialState !== null) {
          try { await wam.setState(initialState); } catch { /* ignore */ }
        }
        this.setStatus('ready');
      } catch (e) {
        if (this.disposed || token !== this.loadToken) return;
        this.setStatus('error', e instanceof Error ? e.message : String(e));
      } finally {
        if (this.loadPromise === promise) this.loadPromise = null;
      }
    })();

    this.loadPromise = promise;
    return promise;
  }

  private setStatus(status: WamInstrumentStatus, error?: string): void {
    this.status = status;
    this.error = error;
    this.onStatus?.(status, error);
  }

  private sendEvents(events: WamMidiEvent[]): void {
    const wam = this.wam;
    if (!wam || this.disposed || events.length === 0) return;
    if (typeof wam.scheduleEvents === 'function') {
      wam.scheduleEvents(...events);
      return;
    }
    const raw = wam.audioNode as unknown as { scheduleEvents?: (...ev: WamMidiEvent[]) => void };
    if (typeof raw?.scheduleEvents === 'function') {
      raw.scheduleEvents(...events);
    }
  }

  private now(): number {
    return typeof this.ctx.currentTime === 'number' && Number.isFinite(this.ctx.currentTime)
      ? Math.max(0, this.ctx.currentTime)
      : 0;
  }

  noteOn(midi: number, velocity01 = 0.8, whenSec?: number, channel = this.defaultChannel): void {
    const m = clampMidiNumber(midi);
    const ch = clampMidiChannel(channel);
    const t = clampAudioTime(whenSec ?? this.now(), this.now());
    this.heldNotes.set(`${ch}:${m}`, { midi: m, channel: ch });
    this.sendEvents([makeWamMidiEvent(encodeNoteOn(m, velocity01, ch), t, this.now())]);
  }

  noteOff(midi: number, whenSec?: number, channel = this.defaultChannel): void {
    const m = clampMidiNumber(midi);
    const ch = clampMidiChannel(channel);
    const t = clampAudioTime(whenSec ?? this.now(), this.now());
    this.heldNotes.delete(`${ch}:${m}`);
    this.sendEvents([makeWamMidiEvent(encodeNoteOff(m, ch), t, this.now())]);
  }

  scheduleNote(
    midi: number,
    velocity01: number,
    whenSec: number,
    durationSec: number,
    channel = this.defaultChannel,
  ): void {
    const now = this.now();
    const [on, off] = makeNotePairEvents(midi, velocity01, whenSec, durationSec, channel, now);
    this.sendEvents([on, off]);
  }

  sendControlChange(controller: number, value0to127: number, whenSec?: number, channel = this.defaultChannel): void {
    const now = this.now();
    this.sendEvents([makeWamMidiEvent(encodeControlChange(controller, value0to127, channel), whenSec ?? now, now)]);
  }

  sendPitchBend(bendMinus8192To8191: number, whenSec?: number, channel = this.defaultChannel): void {
    const now = this.now();
    this.sendEvents([makeWamMidiEvent(encodePitchBend(bendMinus8192To8191, channel), whenSec ?? now, now)]);
  }

  /** Silences all held notes, sends CC120 + CC123, and clears queued WAM events. */
  allNotesOff(channel?: number): void {
    const now = this.now();
    const events: WamMidiEvent[] = [];
    const channels = new Set<number>();
    if (channel !== undefined) {
      channels.add(clampMidiChannel(channel));
    } else {
      channels.add(this.defaultChannel);
    }

    for (const [key, held] of Array.from(this.heldNotes.entries())) {
      if (channel === undefined || held.channel === clampMidiChannel(channel)) {
        channels.add(held.channel);
        events.push(makeWamMidiEvent(encodeNoteOff(held.midi, held.channel), now, now));
        this.heldNotes.delete(key);
      }
    }

    for (const ch of channels) {
      for (const bytes of encodeAllNotesOff(ch)) {
        events.push(makeWamMidiEvent(bytes, now, now));
      }
    }

    const wam = this.wam;
    if (wam) {
      if (typeof wam.clearEvents === 'function') {
        try { wam.clearEvents(); } catch { /* ignore */ }
      } else {
        const raw = wam.audioNode as unknown as { clearEvents?: () => void };
        if (typeof raw?.clearEvents === 'function') {
          try { raw.clearEvents(); } catch { /* ignore */ }
        }
      }
    }
    this.sendEvents(events);
  }

  async getState(): Promise<unknown> {
    if (!this.wam) return null;
    try { return await this.wam.getState(); } catch { return null; }
  }

  async setState(state: unknown): Promise<void> {
    if (!this.wam || state == null) return;
    try { await this.wam.setState(state); } catch { /* ignore */ }
  }

  async getParamValues(): Promise<Record<string, number>> {
    if (!this.wam?.getParameterValues || this.paramDescriptors.length === 0) return {};
    try {
      const ids = this.paramDescriptors.map((d) => d.id);
      const vals = await this.wam.getParameterValues(false, ...ids);
      const out: Record<string, number> = {};
      for (const d of this.paramDescriptors) {
        const v = vals[d.id]?.value;
        if (typeof v === 'number' && Number.isFinite(v)) out[d.id] = v;
      }
      return out;
    } catch {
      return {};
    }
  }

  setParamValue(paramId: string, value: number): void {
    if (!this.wam?.setParameterValues || !Number.isFinite(value)) return;
    const desc = this.paramDescriptors.find((d) => d.id === paramId);
    const next = desc ? Math.min(desc.max, Math.max(desc.min, value)) : value;
    void this.wam.setParameterValues({ [paramId]: { id: paramId, value: next, normalized: false } }).catch(() => {});
  }

  private disposeCurrentWam(): void {
    if (this.wam) {
      try { this.allNotesOff(); } catch { /* ignore */ }
      try { this.wam.dispose(); } catch { /* ignore */ }
      this.wam = null;
    }
    this.paramDescriptors = [];
    this.heldNotes.clear();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loadToken++;
    this.disposeCurrentWam();
    try { this.output.disconnect(); } catch { /* ignore */ }
  }
}
