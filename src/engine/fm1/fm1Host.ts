/**
 * Browser AudioWorklet host singleton for the MIT-licensed M-VAVE FM-1 emulator
 * (`public/fm1/fm1_web.wasm` + `public/fm1/worklet.js`, from `joakimeriksson/fm1-emu`).
 * Routes stereo output directly into `mpcAudio.getSubmixBus('sub1')` so it passes
 * through Perform FX, Master Inserts, and can be resampled straight onto any MPC pad.
 */
import { mpcAudio } from '../audioEngine';
import { encodeMidiPitchBend } from './emulatorInput';
import {
  FM1_POT_REST,
  computeCpuPercent,
  encodeMidiAllNotesOff,
  encodeMidiCC,
  encodeMidiNoteOff,
  encodeMidiNoteOn,
  mergeCaptureChunks,
  type Fm1Cartridge,
} from './fm1Catalog';

export type Fm1Status = 'idle' | 'loading' | 'booting' | 'running' | 'paused' | 'error';

export interface Fm1Telemetry {
  status: Fm1Status;
  error: string | null;
  cartridgeName: string | null;
  cartridgeId: string | null;
  mhz: 80 | 120 | 160;
  cpuPct: number;
  jitRegions: number;
  playing: boolean;
  halted: boolean;
  isRecording: boolean;
  recordSeconds: number;
  midiChannel: number;
  /** MIDI notes currently held (from any source: MIDI, computer keys, on-screen). */
  heldNotes: ReadonlySet<number>;
}

export interface Fm1FrameEvent {
  lcd: Uint16Array | null;
  leds: Float32Array;
}

const DEFAULT_WASM_URL = '/fm1/fm1_web.wasm';
const DEFAULT_WORKLET_URL = '/fm1/worklet.js';

export class Fm1Host {
  private ctx: AudioContext | null = null;
  private workletLoadedFor = new WeakSet<BaseAudioContext>();
  private node: AudioWorkletNode | null = null;
  private outGain: GainNode | null = null;
  private wasmBytes: ArrayBuffer | null = null;
  private firmwareCache = new Map<string, ArrayBuffer>();
  private seq = 0;

  private status: Fm1Status = 'idle';
  private error: string | null = null;
  private cartridgeName: string | null = null;
  private cartridgeId: string | null = null;
  private lastPackage: ArrayBuffer | null = null;
  private mhz: 80 | 120 | 160 = 120;
  private midiChannel = 1;
  private cpuPct = 0;
  private jitRegions = 0;
  private playing = false;
  private halted = false;
  private potValue = FM1_POT_REST;
  private volume = 0.9;
  private heldNotes: ReadonlySet<number> = new Set();

  // Live resampling capture onto an MPC pad
  private captureNode: ScriptProcessorNode | null = null;
  private captureLeft: Float32Array[] = [];
  private captureRight: Float32Array[] = [];
  private captureStartMs = 0;
  private isRecording = false;

  private stateListeners = new Set<(t: Fm1Telemetry) => void>();
  private frameListeners = new Set<(f: Fm1FrameEvent) => void>();

  getTelemetry(): Fm1Telemetry {
    return {
      status: this.status,
      error: this.error,
      cartridgeName: this.cartridgeName,
      cartridgeId: this.cartridgeId,
      mhz: this.mhz,
      cpuPct: this.cpuPct,
      jitRegions: this.jitRegions,
      playing: this.playing,
      halted: this.halted,
      isRecording: this.isRecording,
      recordSeconds: this.isRecording ? Math.max(0, (performance.now() - this.captureStartMs) / 1000) : 0,
      midiChannel: this.midiChannel,
      heldNotes: this.heldNotes,
    };
  }

  subscribeState(fn: (t: Fm1Telemetry) => void): () => void {
    this.stateListeners.add(fn);
    fn(this.getTelemetry());
    return () => this.stateListeners.delete(fn);
  }

  subscribeFrame(fn: (f: Fm1FrameEvent) => void): () => void {
    this.frameListeners.add(fn);
    return () => this.frameListeners.delete(fn);
  }

  private emitState(): void {
    const snap = this.getTelemetry();
    for (const fn of this.stateListeners) fn(snap);
  }

  private ensureAudioNode(): Promise<AudioWorkletNode> {
    const ctx = mpcAudio.ctx;
    if (!ctx) throw new Error('Audio engine is not initialized yet.');
    this.ctx = ctx;

    return (async () => {
      if (!ctx.audioWorklet) {
        throw new Error('AudioWorklet is not supported in this browser.');
      }
      if (!this.workletLoadedFor.has(ctx)) {
        const workletUrl = import.meta.env.MODE === 'single' ? (await import('./fm1Inline')).inlineWorkletUrl : DEFAULT_WORKLET_URL;
        await ctx.audioWorklet.addModule(workletUrl);
        this.workletLoadedFor.add(ctx);
      }
      if (this.node) return this.node;

      const gain = ctx.createGain();
      gain.gain.value = this.volume;
      const dest = mpcAudio.getSubmixBus('sub1') ?? ctx.destination;
      gain.connect(dest);

      const node = new AudioWorkletNode(ctx, 'fm1', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      node.connect(gain);
      node.port.onmessage = (ev: MessageEvent) => this.handleWorkletMessage(ev.data);

      this.outGain = gain;
      this.node = node;
      return node;
    })();
  }

  private handleWorkletMessage(m: Record<string, unknown>): void {
    if (!m || typeof m !== 'object') return;
    if (m.seq !== undefined && m.seq !== this.seq) return;

    const type = m.type;
    if (type === 'booted') {
      this.status = 'running';
      this.error = null;
      this.halted = false;
      this.playing = false;
      this.node?.port.postMessage({ type: 'pot', value: this.potValue });
      this.emitState();
      return;
    }

    if (type === 'error') {
      this.status = 'error';
      this.error = typeof m.message === 'string' ? m.message : 'FM-1 emulator error.';
      this.playing = false;
      this.emitState();
      return;
    }

    if (type === 'frame') {
      const lcd = m.lcd instanceof Uint16Array ? m.lcd : null;
      const leds = m.leds instanceof Float32Array ? m.leds : new Float32Array(41);
      const jit = m.jit as { regions?: number } | undefined;
      const sr = this.ctx?.sampleRate ?? 48000;
      this.cpuPct = computeCpuPercent(
        typeof m.busy === 'number' ? m.busy : 0,
        typeof m.frames === 'number' ? m.frames : 128,
        typeof m.quanta === 'number' ? m.quanta : 1,
        sr,
      );
      this.jitRegions = typeof jit?.regions === 'number' ? jit.regions : 0;
      this.playing = Boolean(m.playing);
      this.halted = Boolean(m.halted);
      for (const fn of this.frameListeners) fn({ lcd, leds });
      this.emitState();
    }
  }

  private async ensureWasm(): Promise<ArrayBuffer> {
    if (this.wasmBytes) return this.wasmBytes;
    const wasmUrl = import.meta.env.MODE === 'single' ? (await import('./fm1Inline')).inlineWasmUrl : DEFAULT_WASM_URL;
    const res = await fetch(wasmUrl);
    if (!res.ok) throw new Error(`Failed to fetch fm1_web.wasm (${res.status}).`);
    this.wasmBytes = await res.arrayBuffer();
    return this.wasmBytes;
  }

  async loadCartridge(cart: Fm1Cartridge, mhz?: 80 | 120 | 160): Promise<void> {
    this.status = 'loading';
    this.error = null;
    this.cartridgeId = cart.id;
    this.cartridgeName = `${cart.name} ${cart.version}`.trim();
    this.midiChannel = cart.defaultMidiChannel;
    if (mhz) this.mhz = mhz;
    else if (cart.recommendedMhz) this.mhz = cart.recommendedMhz;
    this.emitState();

    try {
      let pkg = this.firmwareCache.get(cart.url);
      if (!pkg && import.meta.env.MODE === 'single') {
        const bundled = await (await import('./fm1Inline')).inlineFirmware(cart.url.split('/').pop() ?? '');
        if (bundled) {
          pkg = bundled;
          this.firmwareCache.set(cart.url, pkg);
        }
      }
      if (!pkg) {
        const res = await fetch(cart.url);
        if (!res.ok) {
          throw new Error(`Could not download ${cart.name} (HTTP ${res.status}). Try loading a local .fwsc file.`);
        }
        pkg = await res.arrayBuffer();
        this.firmwareCache.set(cart.url, pkg);
      }
      await this.bootPackage(pkg, {
        id: cart.id,
        name: this.cartridgeName,
        mhz: this.mhz,
      });
    } catch (err) {
      this.status = 'error';
      this.error = err instanceof Error ? err.message : String(err);
      this.emitState();
    }
  }

  async loadLocalFile(name: string, bytes: ArrayBuffer, mhz?: 80 | 120 | 160): Promise<void> {
    const cleanName = name.replace(/\.(fwsc|bin)$/i, '');
    await this.bootPackage(bytes, {
      id: `local:${cleanName}`,
      name: cleanName,
      mhz: mhz ?? this.mhz,
    });
  }

  async bootPackage(
    pkg: ArrayBuffer,
    meta: { id: string; name: string; mhz?: 80 | 120 | 160 },
  ): Promise<void> {
    this.status = 'booting';
    this.error = null;
    this.cartridgeId = meta.id;
    this.cartridgeName = meta.name;
    this.lastPackage = pkg.slice(0);
    if (meta.mhz) this.mhz = meta.mhz;
    this.emitState();

    try {
      const [node, wasm] = await Promise.all([this.ensureAudioNode(), this.ensureWasm()]);
      if (this.ctx?.state === 'suspended') {
        await this.ctx.resume();
      }
      const nextSeq = ++this.seq;
      const wasmCopy = wasm.slice(0);
      const pkgCopy = pkg.slice(0);
      node.port.postMessage(
        {
          type: 'boot',
          seq: nextSeq,
          wasm: wasmCopy,
          package: pkgCopy,
          mhz: this.mhz,
          jit: true,
        },
        [wasmCopy, pkgCopy],
      );
    } catch (err) {
      this.status = 'error';
      this.error = err instanceof Error ? err.message : String(err);
      this.emitState();
    }
  }

  async setClockMhz(mhz: 80 | 120 | 160): Promise<void> {
    this.mhz = mhz;
    if (this.lastPackage && this.cartridgeId && this.cartridgeName && this.status === 'running') {
      await this.bootPackage(this.lastPackage, {
        id: this.cartridgeId,
        name: this.cartridgeName,
        mhz,
      });
      return;
    }
    this.emitState();
  }

  setMidiChannel(ch: number): void {
    this.midiChannel = Math.min(16, Math.max(1, Math.trunc(ch)));
    this.emitState();
  }

  setVolume(norm: number): void {
    this.volume = Math.min(1.5, Math.max(0, norm));
    if (this.outGain && this.ctx) {
      this.outGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.015);
    }
  }

  unload(): void {
    if (this.isRecording) this.cancelRecording();
    if (this.node) {
      try { this.node.port.postMessage({ type: 'cancel-boot' }); } catch { /* ignore */ }
      try { this.node.disconnect(); } catch { /* ignore */ }
      this.node = null;
    }
    if (this.outGain) {
      try { this.outGain.disconnect(); } catch { /* ignore */ }
      this.outGain = null;
    }
    this.seq++;
    this.status = 'idle';
    this.error = null;
    this.cpuPct = 0;
    this.jitRegions = 0;
    this.playing = false;
    this.halted = false;
    this.emitState();
  }

  setKey(id: number, down: boolean): void {
    this.node?.port.postMessage({ type: 'key', id, down });
  }

  turnEncoder(enc: number, clicks: number): void {
    this.node?.port.postMessage({ type: 'enc', enc, clicks });
  }

  setPot(value: number): void {
    this.potValue = Math.max(0, Math.min(1023, Math.round(value)));
    this.node?.port.postMessage({ type: 'pot', value: this.potValue });
  }

  sendMidiBytes(bytes: number[]): void {
    if (!this.node || this.status !== 'running' || bytes.length === 0) return;
    this.node.port.postMessage({ type: 'midi', bytes });
  }

  noteOn(midi: number, velocity0to127 = 100, channel = this.midiChannel): void {
    this.sendMidiBytes(encodeMidiNoteOn(channel, midi, velocity0to127));
    this.setHeld(midi, velocity0to127 > 0);
  }

  noteOff(midi: number, channel = this.midiChannel): void {
    this.sendMidiBytes(encodeMidiNoteOff(channel, midi));
    this.setHeld(midi, false);
  }

  private setHeld(midi: number, on: boolean): void {
    if (this.heldNotes.has(midi) === on) return;
    const next = new Set(this.heldNotes);
    if (on) next.add(midi);
    else next.delete(midi);
    this.heldNotes = next;
    this.emitState();
  }

  sendCC(cc: number, value0to127: number, channel = this.midiChannel): void {
    this.sendMidiBytes(encodeMidiCC(channel, cc, value0to127));
  }

  sendPitchBend(semitones: number, channel = this.midiChannel): void {
    this.sendMidiBytes(encodeMidiPitchBend(channel, semitones));
  }

  /** Mod wheel (CC1), normalized 0..1. */
  sendModWheel(norm: number, channel = this.midiChannel): void {
    this.sendCC(1, Math.round(Math.max(0, Math.min(1, norm)) * 127), channel);
  }

  allNotesOff(): void {
    this.sendMidiBytes(encodeMidiAllNotesOff(this.midiChannel));
    if (this.heldNotes.size > 0) {
      this.heldNotes = new Set();
      this.emitState();
    }
    // Also release virtual matrix keys in case any key stayed latched.
    for (let id = 14; id <= 40; id++) {
      this.setKey(id, false);
    }
  }

  startRecording(): boolean {
    if (!this.ctx || !this.outGain || this.status !== 'running' || this.isRecording) return false;
    const ctx = this.ctx;
    this.captureLeft = [];
    this.captureRight = [];
    this.captureStartMs = performance.now();
    // ScriptProcessor tap guarantees lossless stereo Float32 capture into an AudioBuffer everywhere.
    const proc = ctx.createScriptProcessor(2048, 2, 2);
    const silent = ctx.createGain();
    silent.gain.value = 0;
    proc.onaudioprocess = (ev) => {
      if (!this.isRecording) return;
      this.captureLeft.push(ev.inputBuffer.getChannelData(0).slice());
      this.captureRight.push(ev.inputBuffer.getChannelData(1).slice());
    };
    this.outGain.connect(proc);
    proc.connect(silent);
    silent.connect(ctx.destination);
    this.captureNode = proc;
    this.isRecording = true;
    this.emitState();
    return true;
  }

  stopRecording(): AudioBuffer | null {
    if (!this.isRecording) return null;
    this.isRecording = false;
    const ctx = this.ctx;
    if (this.captureNode) {
      try { this.captureNode.onaudioprocess = null; } catch { /* ignore */ }
      try { this.outGain?.disconnect(this.captureNode); } catch { /* ignore */ }
      try { this.captureNode.disconnect(); } catch { /* ignore */ }
      this.captureNode = null;
    }
    const left = mergeCaptureChunks(this.captureLeft);
    const right = mergeCaptureChunks(this.captureRight);
    this.captureLeft = [];
    this.captureRight = [];
    this.emitState();

    if (!ctx || left.length === 0) return null;
    const buf = ctx.createBuffer(2, left.length, ctx.sampleRate);
    buf.getChannelData(0).set(left);
    buf.getChannelData(1).set(right.length === left.length ? right : left);
    return buf;
  }

  cancelRecording(): void {
    if (!this.isRecording) return;
    this.isRecording = false;
    if (this.captureNode) {
      try { this.captureNode.onaudioprocess = null; } catch { /* ignore */ }
      try { this.outGain?.disconnect(this.captureNode); } catch { /* ignore */ }
      try { this.captureNode.disconnect(); } catch { /* ignore */ }
      this.captureNode = null;
    }
    this.captureLeft = [];
    this.captureRight = [];
    this.emitState();
  }
}

export const fm1Host = new Fm1Host();
