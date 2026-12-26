/**
 * Real Yamaha DX7 / Dexed MSFA WebAssembly AudioWorklet host singleton.
 * Runs Pascal Gauthier's (Dexed) & Raph Levien's (MSFA) exact 6-operator FM DSP engine
 * via `public/dx7/wasm/dx7.wasm.js`, `dx7.js`, and `dx7-worklet.js` (MIT / Apache-2.0).
 * Routes authentic DX7 stereo output straight into `mpcAudio.getSubmixBus('sub1')`
 * with lossless stereo resampling capture onto any MPC pad.
 */
import { mpcAudio } from '../audioEngine';
import { mergeCaptureChunks } from '../fm1/fm1Catalog';
import {
  DX7_PARAM_ALGORITHM,
  DX7_PARAM_FEEDBACK,
  DX7_STARTER_BANK,
  dx7ParamOffset,
  dx7PatchToVced145,
  type Dx7Patch,
} from './dx7Engine';

export type Dx7EngineStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface Dx7Telemetry {
  engineStatus: Dx7EngineStatus;
  engineError: string | null;
  bankName: string;
  patchIndex: number;
  patchName: string;
  algorithm: number;
  feedback: number;
  brightness: number;
  volume: number;
  activeVoices: number;
  isRecording: boolean;
  recordSeconds: number;
  muted: boolean;
}

const WASM_DATA_URL = '/dx7/wasm/dx7.wasm.js';
const WASM_GLUE_URL = '/dx7/wasm/dx7.js';
const WORKLET_URL = '/dx7/dx7-worklet.js';

function clonePatch(p: Dx7Patch): Dx7Patch {
  return {
    ...p,
    ops: p.ops.map((o) => ({
      ...o,
      rates: [...o.rates] as [number, number, number, number],
      levels: [...o.levels] as [number, number, number, number],
    })) as Dx7Patch['ops'],
    rawPacked: p.rawPacked ? p.rawPacked.slice() : undefined,
    rawVced: p.rawVced ? p.rawVced.slice() : undefined,
  };
}

export class Dx7Host {
  private ctx: AudioContext | null = null;
  private workletLoadedFor = new WeakSet<BaseAudioContext>();
  private loadingPromise: Promise<AudioWorkletNode | null> | null = null;
  private node: AudioWorkletNode | null = null;
  private outGain: GainNode | null = null;
  private toneFilter: BiquadFilterNode | null = null;

  private engineStatus: Dx7EngineStatus = 'idle';
  private engineError: string | null = null;

  private bankName = 'DX7 Factory Starter';
  private patches: Dx7Patch[] = DX7_STARTER_BANK.map(clonePatch);
  private patchIndex = 0;
  private brightness = 1.0; // Default fully open so MSFA/Dexed tone is completely uncolored
  private volume = 0.85;
  private muted = false;
  private heldNotes = new Set<number>();

  private captureNode: ScriptProcessorNode | null = null;
  private captureLeft: Float32Array[] = [];
  private captureRight: Float32Array[] = [];
  private captureStartMs = 0;
  private isRecording = false;
  private listeners = new Set<(t: Dx7Telemetry) => void>();

  getBankName(): string {
    return this.bankName;
  }

  getPatches(): readonly Dx7Patch[] {
    return this.patches;
  }

  getActivePatch(): Dx7Patch {
    return this.patches[this.patchIndex] ?? this.patches[0];
  }

  getTelemetry(): Dx7Telemetry {
    const patch = this.getActivePatch();
    return {
      engineStatus: this.engineStatus,
      engineError: this.engineError,
      bankName: this.bankName,
      patchIndex: this.patchIndex,
      patchName: patch.name,
      algorithm: patch.algorithm,
      feedback: patch.feedback,
      brightness: this.brightness,
      volume: this.volume,
      activeVoices: this.heldNotes.size,
      isRecording: this.isRecording,
      recordSeconds: this.isRecording ? Math.max(0, (performance.now() - this.captureStartMs) / 1000) : 0,
      muted: this.muted,
    };
  }

  subscribe(fn: (t: Dx7Telemetry) => void): () => void {
    this.listeners.add(fn);
    fn(this.getTelemetry());
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const t = this.getTelemetry();
    for (const fn of this.listeners) fn(t);
  }

  private sendActivePatchToWorklet(): void {
    if (!this.node) return;
    const patch = this.getActivePatch();
    if (patch.rawPacked && patch.rawPacked.length === 128) {
      this.node.port.postMessage({ type: 'patch', bytes: patch.rawPacked });
      return;
    }
    if (patch.rawVced && patch.rawVced.length === 145) {
      this.node.port.postMessage({ type: 'patch', bytes: patch.rawVced });
      return;
    }
    this.node.port.postMessage({ type: 'patch', bytes: dx7PatchToVced145(patch) });
  }

  async ensureEngine(): Promise<AudioWorkletNode | null> {
    const ctx = mpcAudio.ctx;
    if (!ctx) return null;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    if (this.ctx === ctx && this.node && this.engineStatus === 'ready') {
      return this.node;
    }
    if (this.loadingPromise && this.ctx === ctx) {
      return this.loadingPromise;
    }

    this.ctx = ctx;
    this.engineStatus = 'loading';
    this.engineError = null;
    this.emit();

    const p = (async () => {
      try {
        if (!ctx.audioWorklet) {
          throw new Error('AudioWorklet is not supported in this browser.');
        }
        if (!this.workletLoadedFor.has(ctx)) {
          const inline = import.meta.env.MODE === 'single' ? (await import('./dx7Inline')).inlineDx7Url : null;
          for (const url of [WASM_DATA_URL, WASM_GLUE_URL, WORKLET_URL]) {
            await ctx.audioWorklet.addModule(inline ? inline(url) : url);
          }
          this.workletLoadedFor.add(ctx);
        }

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 1800 + this.brightness * 18200;
        filter.Q.value = 0.5;

        const gain = ctx.createGain();
        gain.gain.value = this.muted ? 0 : this.volume;

        const dest = mpcAudio.getSubmixBus('sub1') ?? ctx.destination;
        filter.connect(gain);
        gain.connect(dest);

        const node = new AudioWorkletNode(ctx, 'webdx7', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        node.connect(filter);

        node.port.onmessage = (ev: MessageEvent) => {
          const msg = ev.data;
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'ready') {
            this.engineStatus = 'ready';
            this.engineError = null;
            this.sendActivePatchToWorklet();
            this.emit();
          } else if (msg.type === 'error') {
            this.engineStatus = 'error';
            this.engineError = typeof msg.message === 'string' ? msg.message : 'DX7 WASM init error.';
            this.emit();
          }
        };

        this.toneFilter = filter;
        this.outGain = gain;
        this.node = node;
        this.sendActivePatchToWorklet();
        return node;
      } catch (err) {
        this.engineStatus = 'error';
        this.engineError = err instanceof Error ? err.message : String(err);
        this.emit();
        return null;
      } finally {
        this.loadingPromise = null;
      }
    })();

    this.loadingPromise = p;
    return p;
  }

  loadBank(name: string, patches: readonly Dx7Patch[]): void {
    if (patches.length === 0) return;
    this.allNotesOff();
    this.bankName = name;
    this.patches = patches.map(clonePatch);
    this.patchIndex = 0;
    this.sendActivePatchToWorklet();
    this.emit();
  }

  selectPatch(index: number): void {
    if (index < 0 || index >= this.patches.length) return;
    this.patchIndex = index;
    this.sendActivePatchToWorklet();
    this.emit();
  }

  updateActivePatch(updater: (p: Dx7Patch) => void): void {
    const p = this.patches[this.patchIndex];
    if (!p) return;
    const prevAlg = p.algorithm;
    const prevFb = p.feedback;
    const prevOps = p.ops.map((o) => ({ enabled: o.enabled, level: o.outputLevel, coarse: o.coarse }));
    updater(p);

    if (this.node) {
      if (p.algorithm !== prevAlg) {
        this.node.port.postMessage({
          type: 'param',
          key: DX7_PARAM_ALGORITHM,
          value: Math.max(0, Math.min(31, p.algorithm - 1)),
        });
      }
      if (p.feedback !== prevFb) {
        this.node.port.postMessage({
          type: 'param',
          key: DX7_PARAM_FEEDBACK,
          value: Math.max(0, Math.min(7, p.feedback)),
        });
      }
      for (let i = 0; i < 6; i++) {
        const op = p.ops[i];
        const prev = prevOps[i];
        if (op.enabled !== prev.enabled || op.outputLevel !== prev.level) {
          this.node.port.postMessage({
            type: 'param',
            key: dx7ParamOffset(op.op, 'outputLevel'),
            value: op.enabled ? Math.max(0, Math.min(99, op.outputLevel)) : 0,
          });
        }
        if (op.coarse !== prev.coarse) {
          this.node.port.postMessage({
            type: 'param',
            key: dx7ParamOffset(op.op, 'coarse'),
            value: Math.max(0, Math.min(31, op.coarse)),
          });
        }
      }
    }
    this.emit();
  }

  setBrightness(norm: number): void {
    this.brightness = Math.max(0.05, Math.min(1, norm));
    if (this.toneFilter && this.ctx) {
      this.toneFilter.frequency.setTargetAtTime(1200 + this.brightness * 18800, this.ctx.currentTime, 0.02);
    }
    this.emit();
  }

  setVolume(norm: number): void {
    this.volume = Math.max(0, Math.min(1.5, norm));
    if (this.outGain && this.ctx) {
      this.outGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.015);
    }
    this.emit();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.outGain && this.ctx) {
      this.outGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.015);
    }
    this.emit();
  }

  noteOn(midi: number, velocity0to127 = 100): void {
    const note = Math.max(0, Math.min(127, Math.round(midi)));
    const vel = Math.max(1, Math.min(127, Math.round(velocity0to127)));
    this.heldNotes.add(note);
    this.emit();

    if (this.node && this.engineStatus === 'ready') {
      if (this.ctx?.state === 'suspended') void this.ctx.resume();
      this.node.port.postMessage({ type: 'midi', status: 0x90, data1: note, data2: vel });
      return;
    }
    void this.ensureEngine().then((node) => {
      node?.port.postMessage({ type: 'midi', status: 0x90, data1: note, data2: vel });
    });
  }

  noteOff(midi: number): void {
    const note = Math.max(0, Math.min(127, Math.round(midi)));
    this.heldNotes.delete(note);
    if (this.node) {
      this.node.port.postMessage({ type: 'midi', status: 0x80, data1: note, data2: 0 });
    }
    this.emit();
  }

  allNotesOff(): void {
    this.heldNotes.clear();
    if (this.node) {
      this.node.port.postMessage({ type: 'panic' });
    }
    this.emit();
  }

  startRecording(): boolean {
    if (!this.ctx || !this.outGain || this.isRecording) return false;
    void this.ensureEngine();
    const ctx = this.ctx;
    this.captureLeft = [];
    this.captureRight = [];
    this.captureStartMs = performance.now();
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
    this.emit();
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
    this.emit();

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
    this.emit();
  }
}

export const dx7Host = new Dx7Host();
