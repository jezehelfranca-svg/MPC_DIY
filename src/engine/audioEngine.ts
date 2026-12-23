import {
  MAX_DISCRETE_CHANNELS,
  isRouteAvailableForChannelCount,
  isValidAudioOutputMode,
  parseTrackOutputRoute,
  type AudioOutputMode,
  type TrackOutputRoute,
} from './audioRouting';
import { playNote, type Voice } from './harmony/instruments';
import type { InstrumentId } from './harmony/types';
import { midiNumberToNoteName, noteNameToFreq, semitonesToPlaybackRate } from './musicTheory';
import { DEFAULT_PATCH, sanitizePatch, type SynthPatch } from './patchDesigner';
import { computeKeygroupGateEnvelope } from './pianoRoll';
import { getKeygroupSemitoneOffset } from './pitchDetect';
import { getPreviewPadBuffer, synthesizePadBuffer } from './sampleFactory';
import { resolveLayersToTrigger, resolveSimultaneousPads } from './padLayers';
import type { PadConfig, PadSubmixId } from './sequencerLogic';
import { ensureWorkletModule, getPluginDefaultParams } from './fx/pluginRegistry';
import type { MpcFxPlugin, MpcFxPluginState, PadFxScope } from './fx/types';
import { PluginChainRuntime } from './plugins/pluginChain';
import { WamInstrumentTrack } from './plugins/wamInstrumentTrack';
import type { PluginSlot } from './plugins/pluginSlots';
import {
  overdubLoopPcm,
  quantizeLoopPcm,
  type LiveLoopCaptureSource,
  type LiveLoopLengthBars,
} from './liveLoop';
import { DEFAULT_INPUT_TRIGGER_THRESHOLD, findAudioInputOnsetIndex } from './circleLooper';
import { computePumpBeatEvents, type SidechainPumpTarget } from './sidechainPump';

import {
  EMPTY_PERFORM_FX,
  PerformFxChain,
  tapeStopRate,
  type PerformFxId,
  type PerformFxValues,
} from './performFx';

/** Linear-interpolation resample of mono PCM from `fromRate` to `toRate`. */
function resampleLinear(
  input: Float32Array<ArrayBuffer>,
  fromRate: number,
  toRate: number
): Float32Array<ArrayBuffer> {
  if (fromRate === toRate || input.length === 0 || fromRate <= 0 || toRate <= 0) return input;
  const outLen = Math.max(1, Math.round((input.length * toRate) / fromRate));
  const out = new Float32Array(new ArrayBuffer(outLen * 4));
  const step = fromRate / toRate;
  const last = input.length - 1;
  for (let i = 0; i < outLen; i++) {
    const pos = i * step;
    const i0 = Math.min(last, Math.floor(pos));
    const i1 = Math.min(last, i0 + 1);
    const frac = pos - i0;
    out[i] = input[i0] + (input[i1] - input[i0]) * frac;
  }
  return out;
}

/** Overlapping sequencer synth notes allowed before the oldest is faded out. */
export const MAX_SCHEDULED_SYNTH_VOICES = 32;

const SILENT_WAV_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

export function encodePcmToWavDataUri(samples: Float32Array, sampleRate: number): string {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + chunk)));
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

export interface PadPcmData {
  sampleRate: number;
  channels: Float32Array[];
}

/** Undo/redo snapshot of pad audio: live buffers plus PCM not yet hydrated into buffers. */
export interface PadBufferSnapshot {
  buffers: Map<string, AudioBuffer>;
  pendingPcm: Map<string, PadPcmData>;
}

interface ActiveSynthVoice {
  oscillators: OscillatorNode[];
  /** Per-oscillator detune in cents before tape stop. */
  detunes?: number[];
  filter: BiquadFilterNode;
  ampGain: GainNode;
  baseFreq: number;
}

interface ScheduledSynthVoice extends ActiveSynthVoice {
  voiceId?: string;
  startAt: number;
  endAt: number;
}

/** Per-hit options shared by `triggerPad` and `triggerPadImmediate`. */
export interface PadTriggerOverrides {
  tuneSemitones?: number;
  filterCutoff?: number;
  startNorm?: number;
  endNorm?: number;
  keygroupNote?: string;
  reverse?: boolean;
  chokeGroupOverride?: number;
  /** Audio-clock time to start at (sequencer lookahead). Omit to play now. */
  when?: number;
  /** Fixed note length: replaces the one-shot decay and stops the voice when it elapses. */
  gateSec?: number;
  /** Optional destination AudioNode override (used by per-track timeline buses). */
  destinationOverride?: AudioNode;
  /** Pad zone hit index (see `resolvePadZoneIndex`); selects a layer when the pad has a zone layout. */
  zoneIndex?: number;
  /** Global pad lookup (all banks): resolves layer `sourcePadId` samples and `linkedPadIds`. */
  padLookup?: (padId: string) => PadConfig | undefined;
  /** Internal: skip linked-pad triggering (prevents recursion between linked pads). */
  skipLinks?: boolean;
  /** Internal: receives every voice started by this hit (all stacked layers). */
  voiceSink?: ActivePadVoice[];
  /** Loop voices only: extra seconds into the loop region to begin at (phase-aligned live-loop start). */
  loopPhaseOffsetSec?: number;
}

interface ActivePadVoice {
  /** Audio time the voice starts (set for sequencer hits scheduled ahead). */
  startAt?: number;
  /** Playback rate before tape stop is applied. */
  baseRate?: number;
  source: AudioBufferSourceNode;
  gain: GainNode;
  filter: BiquadFilterNode;
  chokeGroup: number;
  padId: string;
  /** Loop voices only: pad `loopBpm` the voice's tempo-follow ratio was derived from. */
  loopBpm?: number;
  /** Loop voices only: user pitch rate (tune / fine tune) before the tempo-follow ratio. */
  pitchRate?: number;
}

/** Live-loop capture session (one at a time): AudioWorklet PCM tap, or a ScriptProcessor fallback. */
interface LiveLoopCaptureSession {
  source: LiveLoopCaptureSource;
  nominalStartTime: number;
  /** First frame (audio-context clock) that belongs to the loop, latency compensation included. */
  startFrame: number;
  sampleRate: number;
  node: AudioWorkletNode | ScriptProcessorNode;
  sink: GainNode;
  inputSource: AudioNode | null;
  tapNode: AudioNode | null;
  stream: MediaStream | null;
  chunksL: Float32Array[];
  chunksR: Float32Array[];
  /** Context frame of the first stored sample (>= startFrame); -1 until the first chunk arrives. */
  firstFrame: number;
  capturedFrames: number;
  flushWaiters: Array<() => void>;
  /** When true, drops leading silence until incoming pad/key/audio exceeds `inputThreshold`. */
  waitForInput: boolean;
  inputThreshold: number;
  inputTriggered: boolean;
  onInputTriggered?: (actualStartTimeSec: number) => void;
}

/** Longest single capture kept in memory (seconds). */
const LIVE_LOOP_MAX_CAPTURE_SEC = 150;

const CAPTURE_WORKLET_NAME = 'capture-worklet';
const CAPTURE_WORKLET_SOURCE = `
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.startFrame = -1;
    this.blocksL = [];
    this.blocksR = [];
    this.pending = 0;
    this.chunkFrame = -1;
    this.port.onmessage = (e) => {
      const m = e.data || {};
      if (m.type === 'start') { this.startFrame = m.startFrame; this.reset(); }
      else if (m.type === 'flush') { this.post(); this.port.postMessage({ type: 'flushed' }); }
      else if (m.type === 'stop') { this.startFrame = -1; this.reset(); }
    };
  }
  reset() { this.blocksL = []; this.blocksR = []; this.pending = 0; this.chunkFrame = -1; }
  post() {
    if (this.pending === 0) return;
    const l = new Float32Array(this.pending);
    const r = new Float32Array(this.pending);
    let pos = 0;
    for (let i = 0; i < this.blocksL.length; i++) {
      l.set(this.blocksL[i], pos);
      r.set(this.blocksR[i], pos);
      pos += this.blocksL[i].length;
    }
    this.port.postMessage({ type: 'chunk', frame: this.chunkFrame, left: l, right: r }, [l.buffer, r.buffer]);
    this.blocksL = []; this.blocksR = []; this.pending = 0; this.chunkFrame = -1;
  }
  process(inputs) {
    if (this.startFrame < 0) return true;
    const input = inputs[0] || [];
    const blockStart = currentFrame;
    const n = 128;
    const blockEnd = blockStart + n;
    if (blockEnd <= this.startFrame) return true;
    const from = Math.max(0, this.startFrame - blockStart);
    const len = n - from;
    const l = new Float32Array(len);
    const r = new Float32Array(len);
    const inL = input[0];
    const inR = input[1] || input[0];
    if (inL) l.set(inL.subarray(from, n));
    if (inR) r.set(inR.subarray(from, n));
    if (this.chunkFrame < 0) this.chunkFrame = blockStart + from;
    this.blocksL.push(l);
    this.blocksR.push(r);
    this.pending += len;
    if (this.pending >= 2048) this.post();
    return true;
  }
}
registerProcessor('${CAPTURE_WORKLET_NAME}', CaptureProcessor);
`;

interface AumDroneNodes {
  oscs: OscillatorNode[];
  lfo: OscillatorNode;
  filter: BiquadFilterNode;
  gain: GainNode;
}

function makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const k = Math.max(0, amount) * 80;
  const samples = 1024;
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] =
      k === 0 ? x : ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

function createReverbImpulse(ctx: AudioContext, duration = 2.2, decay = 2.4): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * duration);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, decay);
      data[i] = (Math.random() * 2 - 1) * env;
    }
  }
  return impulse;
}

/**
 * Fades an AudioParam to silence starting at audio time `at`, keeping whatever value
 * the param has at that moment (works for times in the future, unlike reading .value).
 */
function fadeOutAt(param: AudioParam, at: number, fadeSec: number): void {
  try {
    const holder = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
    if (typeof holder.cancelAndHoldAtTime === 'function') {
      holder.cancelAndHoldAtTime(at);
    } else {
      param.cancelScheduledValues(at);
      param.setValueAtTime(Math.max(0.0001, param.value), at);
    }
    param.exponentialRampToValueAtTime(0.0001, at + fadeSec);
  } catch (_) {}
}

function synthVoiceKey(noteName: string, voiceId?: string): string {
  return voiceId ? `${voiceId}|${noteName}` : noteName;
}

/** One Pad FX insert sitting in front of a destination bus: input -> dry|worklet -> wet -> destBus. */
interface PadFxInsert {
  input: GainNode;
  dryGain: GainNode;
  wetGain: GainNode;
  worklet: AudioWorkletNode | null;
  destBus: AudioNode;
}

/** Crossfade length for bypass / plugin swap / crash recovery (seconds). */
const PAD_FX_FADE_SEC = 0.015;

/** Per-track 3-band EQ gains in dB (-12..+12); undefined = flat. */
export interface TimelineTrackEqDb {
  eqLowDb?: number;
  eqMidDb?: number;
  eqHighDb?: number;
}

export class MpcAudioEngine {
  public ctx: AudioContext | null = null;
  public analyser: AnalyserNode | null = null;
  public waveformData: Float32Array<ArrayBuffer> | null = null;

  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private drumBus: GainNode | null = null;
  /** Playing loop pads route here (not the drum bus) so capturing 'drums' never re-records them. */
  private loopBus: GainNode | null = null;
  /** Sums drumBus + sub1 + sub2 + synthMasterBus (excluding loopBus) so 'all' captures every live sound without loop feedback. */
  private performanceCaptureBus: GainNode | null = null;
  /** Sums synth dry + chorus / delay / reverb wet returns so capturing 'synth' hears the full FX sound. */
  private synthMasterBus: GainNode | null = null;
  /** Sidechain-pump duck stage between `loopBus` and master. */
  private loopPumpGain: GainNode | null = null;
  /** Sidechain-pump duck stage between `synthMasterBus` and master. */
  private synthPumpGain: GainNode | null = null;
  private pumpDepth = 0;
  private pumpTarget: SidechainPumpTarget = 'loops';
  /** Audio time up to which pump beats have already been scheduled. */
  private pumpScheduledTo = 0;
  private pumpGridKey = '';
  /** Sub-mix buses feed master directly, bypassing the drum bus. */
  private sub1Bus: GainNode | null = null;
  private sub2Bus: GainNode | null = null;
  private sub1Volume = 1.0;
  private sub2Volume = 1.0;
  private sub1Muted = false;
  private sub2Muted = false;
  /** Pad FX inserts keyed by destination bus (drum / sub1 / sub2 / loop): at most four. */
  private padFxInserts = new Map<AudioNode, PadFxInsert>();
  private padFxScope: PadFxScope = 'selected';
  private padFxPlugin: MpcFxPlugin | null = null;
  private padFxBypass = false;
  private padFxParams: Record<string, number> = {};
  /** Monotonic token: the last `loadPadFxPlugin` call wins; older in-flight loads are discarded. */
  private padFxLoadToken = 0;
  /** True once `padFxPlugin`'s worklet module is registered on the live context (new inserts may then build a node). */
  private padFxModuleReady = false;
  private padFxErrorHandler: ((reason: string) => void) | null = null;
  /** Round-robin position per pad id for 'cycle' layer mode. */
  private layerCycleMap = new Map<string, number>();
  private synthBus: GainNode | null = null;
  private fxInputBus: GainNode | null = null;

  private distDryGain: GainNode | null = null;
  private distWetGain: GainNode | null = null;
  private distShaper: WaveShaperNode | null = null;
  private chorusWetGain: GainNode | null = null;
  private delayNode: DelayNode | null = null;
  private delayWetGain: GainNode | null = null;
  private reverbWetGain: GainNode | null = null;

  private patch: SynthPatch = JSON.parse(JSON.stringify(DEFAULT_PATCH));
  private synthVoices = new Map<string, ActiveSynthVoice>();
  private performFx: PerformFxChain | null = null;
  private masterInserts: PluginChainRuntime | null = null;
  private masterInsertSlots: readonly PluginSlot[] = [];
  private padInserts: PluginChainRuntime | null = null;
  private padInsertSlots: readonly PluginSlot[] = [];
  /** True when the pad chain has WAMs, multiple slots, or <100% mix on slot 1 (uses unified padInserts bus). */
  private useUnifiedPadInsertChain = false;
  private trackInserts = new Map<string, PluginChainRuntime>();
  private trackInsertSlots = new Map<string, readonly PluginSlot[]>();
  private wamInstruments = new Map<string, WamInstrumentTrack>();
  private wamInstrumentSpecs = new Map<
    string,
    { pluginId: string; dest: 'synth' | 'drum' | { trackId: string }; state?: unknown }
  >();
  private builtinFxResolver: ((pluginId: string) => MpcFxPlugin | null) | null = null;
  private performGateTimer: number | null = null;
  private tempoBpm = 90;
  private tapeRate = 1;
  private scheduledSynthVoices = new Set<ScheduledSynthVoice>();
  private scheduledSynthByKey = new Map<string, ScheduledSynthVoice>();
  private keygroupVoices = new Map<string, ActivePadVoice[]>();
  /** Live loop-mode pad voices (one loop per pad; may briefly hold a fading predecessor). */
  private loopingPadVoices = new Map<string, ActivePadVoice[]>();
  /** Dedicated 16-circle live looper buffers and playing voices (independent of MPC pads). */
  private circleLoopBuffers = new Map<string, AudioBuffer>();
  private circleLoopVoices = new Map<
    string,
    { source: AudioBufferSourceNode; gain: GainNode; startAt: number; loopBpm: number }
  >();
  private liveLoopCapture: LiveLoopCaptureSession | null = null;
  private liveLoopCapturePending = false;
  /** Bumped by `cancelLiveLoopCapture` so an in-flight start (awaiting permission / worklet) aborts. */
  private liveLoopCaptureEpoch = 0;
  private captureWorkletLoads = new WeakMap<AudioContext, Promise<void>>();
  /** Sequencer keygroup notes, kept apart from the live (held key) `keygroupVoices`. */
  private scheduledKeygroupVoices = new Map<ActivePadVoice, { key: string; startAt: number; endAt: number }>();
  private harmonyVoices = new Set<Voice>();
  private timelineTrackBuses = new Map<
    string,
    {
      gain: GainNode;
      /** 3-band channel EQ between the fader and the panner: lowshelf 120 Hz -> peaking 1 kHz (Q 1) -> highshelf 8 kHz. */
      eq: { low: BiquadFilterNode; mid: BiquadFilterNode; high: BiquadFilterNode };
      panner: StereoPannerNode | null;
      target: 'drum' | 'synth';
    }
  >();
  /** Per-track hardware output routing state (taps are owned per track so teardown is surgical). */
  private trackOutputs = new Map<
    string,
    {
      route: TrackOutputRoute;
      removeFromMain: boolean;
      splitter?: ChannelSplitterNode;
      monoSum?: GainNode;
      connectedChannels: number[];
      /** Signature of the last applied graph, used to make `applyTrackOutputRoute` idempotent and cheap. */
      appliedKey?: string;
    }
  >();
  private masterSplitter: ChannelSplitterNode | null = null;
  private outputMerger: ChannelMergerNode | null = null;
  /** Sits AFTER the merger so `'off'` mutes Main 1-2 and every direct out. */
  private outputGate: GainNode | null = null;
  private outputChannelCount = 2;
  private audioOutputMode: AudioOutputMode = 'main';
  private outputDeviceChain: Promise<unknown> = Promise.resolve();
  private outputDeviceToken = 0;
  private activeTimelineAudioSources = new Set<{ source: AudioBufferSourceNode; gain: GainNode }>();
  private timelineAudioBuffers = new Map<string, AudioBuffer>();
  private pendingTimelinePcm = new Map<string, { sampleRate: number; channels: Float32Array[] }>();
  private timelineRecorder: MediaRecorder | null = null;
  private timelineRecordChunks: Blob[] = [];
  private timelineRecordStream: MediaStream | null = null;
  private timelineInputSourceNode: MediaStreamAudioSourceNode | null = null;
  private timelineInputAnalyser: AnalyserNode | null = null;
  private timelineInputMeterBuf: Float32Array<ArrayBuffer> | null = null;
  private timelineMonitorGain: GainNode | null = null;
  private timelineRecordStartAudioTime = 0;
  private activePadVoices = new Set<ActivePadVoice>();
  private padBuffers = new Map<string, AudioBuffer>();
  /** Decoded PCM waiting for an AudioContext (browsers without the AudioBuffer constructor). */
  private pendingPadPcm = new Map<string, { sampleRate: number; channels: Float32Array[] }>();
  private reversedBufferCache = new WeakMap<AudioBuffer, AudioBuffer>();
  private aumDrone: AumDroneNodes | null = null;
  private pitchBendSemitones = 0;

  // Mixer levels
  private drumVolume = 0.92;
  private synthVolume = 0.85;
  private masterVolume = 0.92;
  private drumMuted = false;
  private synthMuted = false;

  // Resampling / Mic Recording
  private resampleDest: MediaStreamAudioDestinationNode | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private captureSourceStream: MediaStream | null = null;
  private captureEndedHandler: (() => void) | null = null;
  private captureEndedTrack: MediaStreamTrack | null = null;
  private captureStarting = false;
  /** True from stopRecordingToPad() until decoding finishes, so a new capture can't start mid-finalize. */
  private captureFinalizing = false;
  private recordedChunks: Blob[] = [];

  // Mobile / Safari / iFrame audio unlock & HTML5 <audio> fallback
  private unlockAudioEl: HTMLAudioElement | null = null;
  private htmlAudioFallback = false;
  private stateListeners = new Set<(state: AudioContextState | 'uninitialized') => void>();
  private htmlPadUriCache = new Map<string, string>();
  private activeHtmlMeterUntil = 0;

  public onStateChange(listener: (state: AudioContextState | 'uninitialized') => void): () => void {
    this.stateListeners.add(listener);
    listener(this.getState());
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private emitState(): void {
    const st = this.getState();
    this.stateListeners.forEach((fn) => {
      try {
        fn(st);
      } catch (_) {}
    });
  }

  public setHtmlAudioFallback(enabled: boolean): void {
    this.htmlAudioFallback = enabled;
    if (enabled) {
      this.unlockMobileAudioSession();
    }
    this.emitState();
  }

  public isHtmlAudioFallback(): boolean {
    return this.htmlAudioFallback;
  }

  public unlockMobileAudioSession(): void {
    if (typeof window === 'undefined') return;
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession && nav.audioSession.type !== 'playback') {
        nav.audioSession.type = 'playback';
      }
    } catch (_) {}

    try {
      if (!this.unlockAudioEl) {
        this.unlockAudioEl = new Audio(SILENT_WAV_URI);
        this.unlockAudioEl.setAttribute('playsinline', '');
        this.unlockAudioEl.preload = 'auto';
      }
      const p = this.unlockAudioEl.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    } catch (_) {}
  }

  public unlockFromGesture(): void {
    this.unlockMobileAudioSession();
    this.init();
  }

  public init(): boolean {
    if (typeof window === 'undefined') return false;
    this.unlockMobileAudioSession();

    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    if (!this.ctx) {
      const ctx = new AudioCtx();
      this.ctx = ctx;
      this.configureDestination(ctx);

      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = this.masterVolume;

      this.compressor = ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -6;
      this.compressor.knee.value = 10;
      this.compressor.ratio.value = 8;
      this.compressor.attack.value = 0.003;
      this.compressor.release.value = 0.12;

      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.waveformData = new Float32Array(new ArrayBuffer(this.analyser.fftSize * 4));

      // Performance FX strip sits between the mix and the master compressor
      this.performFx = new PerformFxChain(ctx);
      this.performFx.setTempo(this.tempoBpm, 0);
      // Master plugin inserts (WAM / built-in) sit between the mix and the Perform FX strip
      this.masterInserts = new PluginChainRuntime(ctx, {
        initialBpm: this.tempoBpm,
        ...(this.builtinFxResolver ? { resolveBuiltin: this.builtinFxResolver } : {}),
      });
      this.masterGain.connect(this.masterInserts.input);
      this.masterInserts.output.connect(this.performFx.input);
      if (this.masterInsertSlots.length) void this.masterInserts.sync(this.masterInsertSlots);
      this.performFx.output.connect(this.compressor);
      this.compressor.connect(this.analyser);
      this.buildOutputStage(ctx, this.analyser);

      // Drum bus (direct to master)
      this.drumBus = ctx.createGain();
      this.drumBus.gain.value = this.drumVolume;
      this.drumBus.connect(this.masterGain);

      // Loop bus (direct to master, outside the drum bus so drum capture skips playing loops)
      this.loopBus = ctx.createGain();
      this.loopBus.gain.value = 1;
      this.loopPumpGain = ctx.createGain();
      this.loopPumpGain.gain.value = 1;
      this.loopBus.connect(this.loopPumpGain);
      this.loopPumpGain.connect(this.masterGain);

      // Synth master bus: every synth dry / FX-return path sums here before master
      this.synthMasterBus = ctx.createGain();
      this.synthMasterBus.gain.value = 1;
      this.synthPumpGain = ctx.createGain();
      this.synthPumpGain.gain.value = 1;
      this.synthMasterBus.connect(this.synthPumpGain);
      this.synthPumpGain.connect(this.masterGain);

      // Sub-mix buses (direct to master, so bounced melodic / bass pads skip drum-bus processing)
      this.sub1Bus = ctx.createGain();
      this.sub1Bus.gain.value = this.sub1Muted ? 0 : this.sub1Volume;
      this.sub1Bus.connect(this.masterGain);
      this.sub2Bus = ctx.createGain();
      this.sub2Bus.gain.value = this.sub2Muted ? 0 : this.sub2Volume;
      this.sub2Bus.connect(this.masterGain);

      // Unified Pad FX insert chain (used when pad chain has WAMs, 2-4 slots, or partial dry/wet mix)
      this.padInserts = new PluginChainRuntime(ctx, {
        initialBpm: this.tempoBpm,
        ...(this.builtinFxResolver ? { resolveBuiltin: this.builtinFxResolver } : {}),
      });
      this.padInserts.output.connect(this.drumBus);
      if (this.useUnifiedPadInsertChain && this.padInsertSlots.length) {
        void this.padInserts.sync(this.padInsertSlots);
      }

      // Unified live-performance capture bus: sums all playable sound sources (Pads + Submixes + Synth)
      // while completely excluding `loopBus` so layering circular loops never feeds back.
      this.performanceCaptureBus = ctx.createGain();
      this.performanceCaptureBus.gain.value = 1;
      this.drumBus.connect(this.performanceCaptureBus);
      this.sub1Bus.connect(this.performanceCaptureBus);
      this.sub2Bus.connect(this.performanceCaptureBus);
      this.synthMasterBus.connect(this.performanceCaptureBus);

      // Synth bus -> FX chain
      this.synthBus = ctx.createGain();
      this.synthBus.gain.value = this.synthVolume;

      this.fxInputBus = ctx.createGain();
      this.fxInputBus.gain.value = 1.0;

      this.distDryGain = ctx.createGain();
      this.distWetGain = ctx.createGain();
      this.distShaper = ctx.createWaveShaper();
      this.distShaper.oversample = '2x';

      this.synthBus.connect(this.distDryGain);
      this.distDryGain.connect(this.fxInputBus);
      this.synthBus.connect(this.distShaper);
      this.distShaper.connect(this.distWetGain);
      this.distWetGain.connect(this.fxInputBus);

      // Dry pass
      const dryPass = ctx.createGain();
      dryPass.gain.value = 1.0;
      this.fxInputBus.connect(dryPass);
      dryPass.connect(this.synthMasterBus);

      // Chorus send
      const chorusDelay = ctx.createDelay(0.1);
      chorusDelay.delayTime.value = 0.018;
      const chorusLfo = ctx.createOscillator();
      chorusLfo.type = 'sine';
      chorusLfo.frequency.value = 1.6;
      const chorusDepth = ctx.createGain();
      chorusDepth.gain.value = 0.004;
      chorusLfo.connect(chorusDepth);
      chorusDepth.connect(chorusDelay.delayTime);
      chorusLfo.start();

      this.chorusWetGain = ctx.createGain();
      this.fxInputBus.connect(chorusDelay);
      chorusDelay.connect(this.chorusWetGain);
      this.chorusWetGain.connect(this.synthMasterBus);

      // Feedback Delay send
      this.delayNode = ctx.createDelay(1.5);
      const delayFeedback = ctx.createGain();
      delayFeedback.gain.value = 0.35;
      this.delayWetGain = ctx.createGain();

      this.fxInputBus.connect(this.delayNode);
      this.delayNode.connect(delayFeedback);
      delayFeedback.connect(this.delayNode);
      this.delayNode.connect(this.delayWetGain);
      this.delayWetGain.connect(this.synthMasterBus);

      // Procedural Reverb send
      const reverbNode = ctx.createConvolver();
      reverbNode.buffer = createReverbImpulse(ctx, 2.2, 2.5);
      this.reverbWetGain = ctx.createGain();

      this.fxInputBus.connect(reverbNode);
      reverbNode.connect(this.reverbWetGain);
      this.reverbWetGain.connect(this.synthMasterBus);

      ctx.onstatechange = () => {
        this.emitState();
      };
      try {
        // Fires when the OS / browser switches the sink; the new device may expose a different channel count.
        ctx.addEventListener?.('sinkchange', () => this.refreshOutputChannelCount());
      } catch (_) {}

      this.applyPatch(this.patch);
      this.hydratePendingPadPcm();
      // A plugin chosen before the context existed (e.g. restored from a project) loads now.
      if (this.padFxPlugin) {
        // Pass the preserved bypass so re-hydration never resets it to the plugin default.
        void this.loadPadFxPlugin(this.padFxPlugin, this.padFxParams, this.padFxBypass).then((result) => {
          if (!result.ok) this.padFxErrorHandler?.(result.reason ?? 'Pad FX plugin failed to load.');
        });
      }
    }

    // Wake up WebKit / iOS / Chromium audio hardware with a 1-sample silent trigger
    try {
      const silentBuf = this.ctx.createBuffer(1, 1, 22050);
      const silentSrc = this.ctx.createBufferSource();
      silentSrc.buffer = silentBuf;
      // Route through the master chain: a mono node wired straight into the discrete destination would sound left-only.
      silentSrc.connect(this.masterGain ?? this.ctx.destination);
      silentSrc.start(0);
    } catch (_) {}

    if (this.ctx.state !== 'running') {
      this.ctx
        .resume()
        .then(() => this.emitState())
        .catch(() => this.emitState());
    }

    // Flush any WAM instruments requested before AudioContext initialization.
    for (const [key, spec] of this.wamInstrumentSpecs.entries()) {
      void this.ensureWamInstrument(key, spec.pluginId, spec.dest, spec.state);
    }

    this.emitState();
    return true;
  }

  // -------------------------------------------------------------------------
  // Pad FX (selective per-pad insert in front of the drum / sub / loop buses)
  // -------------------------------------------------------------------------

  public setBuiltinFxResolver(fn: (pluginId: string) => MpcFxPlugin | null): void {
    this.builtinFxResolver = fn;
    this.masterInserts?.setBuiltinResolver(fn);
    this.padInserts?.setBuiltinResolver(fn);
    for (const chain of this.trackInserts.values()) chain.setBuiltinResolver(fn);
  }

  /** Master insert chain: the desired slots are remembered and applied as soon as the context exists. */
  public setMasterInserts(slots: readonly PluginSlot[], opts: { applyState?: boolean } = {}): Promise<void> {
    this.masterInsertSlots = slots;
    return this.masterInserts ? this.masterInserts.sync(slots, opts) : Promise.resolve();
  }

  public getMasterInsertChain(): PluginChainRuntime | null {
    return this.masterInserts;
  }

  /** Unified Pad FX insert chain (used when pad chain has WAMs, >1 slot, or partial mix). */
  public setPadInsertChain(
    slots: readonly PluginSlot[],
    useUnified: boolean,
    opts: { applyState?: boolean } = {},
  ): Promise<void> {
    this.padInsertSlots = slots;
    this.useUnifiedPadInsertChain = useUnified && slots.length > 0;
    if (!this.padInserts) return Promise.resolve();
    if (!this.useUnifiedPadInsertChain) return this.padInserts.sync([], opts);
    return this.padInserts.sync(slots, opts);
  }

  public getPadInsertChain(): PluginChainRuntime | null {
    return this.padInserts;
  }

  /** Per-track insert chain (post-EQ, pre-panner). Lazily splices into the track strip when non-empty. */
  public setTrackInserts(
    trackId: string,
    slots: readonly PluginSlot[],
    opts: { applyState?: boolean } = {},
  ): Promise<void> {
    if (slots.length === 0) {
      this.trackInsertSlots.delete(trackId);
      const existing = this.trackInserts.get(trackId);
      if (!existing) return Promise.resolve();
      const entry = this.timelineTrackBuses.get(trackId);
      if (entry) this.unspliceTrackInsert(entry, existing);
      existing.dispose();
      this.trackInserts.delete(trackId);
      return Promise.resolve();
    }
    this.trackInsertSlots.set(trackId, slots);
    if (!this.ctx) return Promise.resolve();
    let chain = this.trackInserts.get(trackId);
    if (!chain) {
      chain = new PluginChainRuntime(this.ctx, {
        initialBpm: this.tempoBpm,
        ...(this.builtinFxResolver ? { resolveBuiltin: this.builtinFxResolver } : {}),
      });
      this.trackInserts.set(trackId, chain);
      const entry = this.timelineTrackBuses.get(trackId);
      if (entry) this.spliceTrackInsert(entry, chain);
    }
    return chain.sync(slots, opts);
  }

  public getTrackInsertChain(trackId: string): PluginChainRuntime | null {
    return this.trackInserts.get(trackId) ?? null;
  }

  public getTrackInsertTargetIds(): string[] {
    return [...this.trackInserts.keys()];
  }

  // -------------------------------------------------------------------------
  // WAM 2.0 Instrument Plugins (PR 3 / Epic 3)
  // -------------------------------------------------------------------------

  private resolveWamInstrumentDestination(dest: 'synth' | 'drum' | { trackId: string }): AudioNode | null {
    if (dest === 'drum') return this.drumBus;
    if (dest === 'synth') return this.synthBus;
    return this.getOrCreateTimelineTrackBus(dest.trackId, false, 1, 0);
  }

  public ensureWamInstrument(
    key: string,
    pluginId: string,
    dest: 'synth' | 'drum' | { trackId: string } = 'synth',
    initialState?: unknown,
  ): Promise<void> {
    this.wamInstrumentSpecs.set(key, { pluginId, dest, ...(initialState !== undefined ? { state: initialState } : {}) });
    if (!this.ctx) return Promise.resolve();
    const destNode = this.resolveWamInstrumentDestination(dest);
    let inst = this.wamInstruments.get(key);
    if (!inst) {
      inst = new WamInstrumentTrack(this.ctx, destNode ?? undefined);
      this.wamInstruments.set(key, inst);
    } else if (destNode) {
      inst.setDestination(destNode);
    }
    return inst.load(pluginId, initialState);
  }

  public removeWamInstrument(key: string): void {
    this.wamInstrumentSpecs.delete(key);
    const existing = this.wamInstruments.get(key);
    if (!existing) return;
    existing.dispose();
    this.wamInstruments.delete(key);
  }

  public getWamInstrument(key: string): WamInstrumentTrack | null {
    return this.wamInstruments.get(key) ?? null;
  }

  public getWamInstrumentKeys(): string[] {
    return [...this.wamInstruments.keys()];
  }

  public triggerWamInstrumentNoteOn(
    key: string,
    pluginId: string,
    midi: number,
    velocity = 0.82,
    dest: 'synth' | 'drum' | { trackId: string } = 'synth',
    channel = 0,
  ): void {
    this.runWhenRunning(() => {
      const existing = this.wamInstruments.get(key);
      if (existing && existing.getPluginId() === pluginId && existing.getStatus().status === 'ready') {
        existing.noteOn(midi, velocity, undefined, channel);
        return;
      }
      void this.ensureWamInstrument(key, pluginId, dest).then(() => {
        this.wamInstruments.get(key)?.noteOn(midi, velocity, undefined, channel);
      });
    });
  }

  public triggerWamInstrumentNoteOff(key: string, midi: number, channel = 0): void {
    this.wamInstruments.get(key)?.noteOff(midi, undefined, channel);
  }

  public scheduleWamInstrumentNote(
    key: string,
    pluginId: string,
    midi: number,
    velocity: number,
    when: number,
    durationSec: number,
    dest: 'synth' | 'drum' | { trackId: string } = 'synth',
    channel = 0,
  ): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const existing = this.wamInstruments.get(key);
    if (existing && existing.getPluginId() === pluginId && existing.getStatus().status === 'ready') {
      existing.scheduleNote(midi, velocity, when, durationSec, channel);
      return;
    }
    void this.ensureWamInstrument(key, pluginId, dest).then(() => {
      const inst = this.wamInstruments.get(key);
      if (!inst || !this.ctx || this.ctx.state !== 'running') return;
      inst.scheduleNote(midi, velocity, Math.max(this.ctx.currentTime, when), durationSec, channel);
    });
  }

  public allNotesOffWamInstruments(): void {
    for (const inst of this.wamInstruments.values()) {
      inst.allNotesOff();
    }
  }

  public async captureWamInstrumentStates(): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const [key, inst] of this.wamInstruments.entries()) {
      if (inst.getStatus().status !== 'ready') continue;
      const st = await inst.getState();
      if (st != null) out[key] = st;
    }
    return out;
  }

  private spliceTrackInsert(
    entry: {
      eq: { high: BiquadFilterNode };
      panner: StereoPannerNode | null;
      target: 'drum' | 'synth';
    },
    chain: PluginChainRuntime,
  ): void {
    const dest: AudioNode | null = entry.panner ?? (entry.target === 'drum' ? this.drumBus : this.synthBus);
    if (!dest) return;
    try { entry.eq.high.disconnect(dest); } catch { /* ignore */ }
    try { chain.output.disconnect(); } catch { /* ignore */ }
    entry.eq.high.connect(chain.input);
    chain.output.connect(dest);
  }

  private unspliceTrackInsert(
    entry: {
      eq: { high: BiquadFilterNode };
      panner: StereoPannerNode | null;
      target: 'drum' | 'synth';
    },
    chain: PluginChainRuntime,
  ): void {
    const dest: AudioNode | null = entry.panner ?? (entry.target === 'drum' ? this.drumBus : this.synthBus);
    try { entry.eq.high.disconnect(chain.input); } catch { /* ignore */ }
    try { chain.output.disconnect(); } catch { /* ignore */ }
    if (dest) entry.eq.high.connect(dest);
  }

  public setPadFxScope(scope: PadFxScope): void {
    this.padFxScope = scope === 'all' ? 'all' : 'selected';
  }

  public getPadFxScope(): PadFxScope {
    return this.padFxScope;
  }

  /** Called when the active plugin crashes (`onprocessorerror`) or fails to load on engine start. */
  public setPadFxErrorHandler(cb: ((reason: string) => void) | null): void {
    this.padFxErrorHandler = cb;
  }

  /** Snapshot of the active plugin for project persistence; null when none is loaded. */
  public getPadFxState(): MpcFxPluginState | null {
    if (!this.padFxPlugin) return null;
    return { pluginId: this.padFxPlugin.id, bypass: this.padFxBypass, params: { ...this.padFxParams } };
  }

  private shouldRoutePadThroughFx(pad: PadConfig): boolean {
    return this.padFxScope === 'all' || (this.padFxScope === 'selected' && pad.fxEnabled === true);
  }

  private getOrCreatePadFxInsert(destBus: AudioNode): PadFxInsert {
    const existing = this.padFxInserts.get(destBus);
    if (existing) return existing;
    const ctx = this.ctx!;
    const insert: PadFxInsert = {
      input: ctx.createGain(),
      dryGain: ctx.createGain(),
      wetGain: ctx.createGain(),
      worklet: null,
      destBus,
    };
    insert.dryGain.gain.value = 1;
    insert.wetGain.gain.value = 0;
    // dryGain carries ALL passthrough; wetGain only ever receives `worklet -> wetGain` (never input -> wetGain),
    // so the dry signal can never leak into the wet path and get doubled.
    insert.input.connect(insert.dryGain);
    insert.dryGain.connect(destBus);
    insert.wetGain.connect(destBus);
    this.padFxInserts.set(destBus, insert);
    if (this.padFxPlugin && this.padFxModuleReady) {
      const node = this.createPadFxWorklet(this.padFxPlugin);
      if (node) this.attachPadFxWorklet(insert, node);
      this.applyPadFxMix(insert);
    }
    return insert;
  }

  private createPadFxWorklet(plugin: MpcFxPlugin): AudioWorkletNode | null {
    if (!this.ctx || typeof AudioWorkletNode === 'undefined') return null;
    try {
      return new AudioWorkletNode(this.ctx, plugin.processorName, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
    } catch (_) {
      return null;
    }
  }

  private attachPadFxWorklet(insert: PadFxInsert, node: AudioWorkletNode): void {
    insert.worklet = node;
    insert.input.connect(node);
    node.connect(insert.wetGain);
    node.onprocessorerror = () => this.handlePadFxProcessorError(node);
    for (const [id, value] of Object.entries(this.padFxParams)) this.applyPadFxParamToNode(node, id, value);
    this.applyPadFxTempo(insert);
  }

  /**
   * Fully retires a worklet: unhooks it from its insert input, tells the processor to stop (`process()` returns
   * false), closes the port and disconnects its output, so a retired processor never keeps consuming CPU.
   */
  private disposePadFxWorkletNode(node: AudioWorkletNode, input?: AudioNode): void {
    try {
      node.onprocessorerror = null;
    } catch (_) {}
    if (input) {
      try {
        input.disconnect(node);
      } catch (_) {}
    }
    try {
      node.port.postMessage({ type: 'dispose' });
    } catch (_) {}
    try {
      node.port.close();
    } catch (_) {}
    try {
      node.disconnect();
    } catch (_) {}
  }

  /** Tears down the insert in front of `destBus` (e.g. a removed timeline track bus), if one exists. */
  private disposePadFxInsertFor(destBus: AudioNode): void {
    const insert = this.padFxInserts.get(destBus);
    if (!insert) return;
    this.padFxInserts.delete(destBus);
    if (insert.worklet) {
      this.disposePadFxWorkletNode(insert.worklet, insert.input);
      insert.worklet = null;
    }
    for (const node of [insert.input, insert.dryGain, insert.wetGain]) {
      try {
        node.disconnect();
      } catch (_) {}
    }
  }

  private rampPadFxGain(param: AudioParam, target: number): void {
    const now = this.ctx!.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(target, now + PAD_FX_FADE_SEC);
  }

  /** Main-thread bypass: wet when a worklet is live and not bypassed, otherwise dry (works even if the plugin hangs). */
  private applyPadFxMix(insert: PadFxInsert, forceDry = false): void {
    if (!this.ctx) return;
    const wetActive = !forceDry && insert.worklet !== null && !this.padFxBypass;
    this.rampPadFxGain(insert.dryGain.gain, wetActive ? 0 : 1);
    this.rampPadFxGain(insert.wetGain.gain, wetActive ? 1 : 0);
  }

  private applyPadFxParamToNode(node: AudioWorkletNode, id: string, value: number): void {
    try {
      const param = node.parameters.get(id);
      if (param && this.ctx) param.setTargetAtTime(value, this.ctx.currentTime, 0.01);
      else node.port.postMessage({ type: 'param', id, value });
    } catch (_) {}
  }

  private applyPadFxTempo(insert: PadFxInsert): void {
    if (!insert.worklet || !this.ctx) return;
    try {
      insert.worklet.parameters.get('bpm')?.setValueAtTime(this.tempoBpm, this.ctx.currentTime);
    } catch (_) {}
  }

  /** Crossfades every insert to dry, then disposes all worklets after the fade. */
  private retirePadFxWorklets(): void {
    const nodes: Array<{ node: AudioWorkletNode; input: AudioNode }> = [];
    for (const insert of this.padFxInserts.values()) {
      if (insert.worklet) {
        nodes.push({ node: insert.worklet, input: insert.input });
        insert.worklet = null;
      }
      this.applyPadFxMix(insert);
    }
    if (nodes.length > 0) {
      setTimeout(() => nodes.forEach((n) => this.disposePadFxWorkletNode(n.node, n.input)), PAD_FX_FADE_SEC * 2000);
    }
  }

  private handlePadFxProcessorError(node: AudioWorkletNode): void {
    const owned = [...this.padFxInserts.values()].some((insert) => insert.worklet === node);
    if (!owned) return;
    const name = this.padFxPlugin?.name ?? 'plugin';
    this.padFxLoadToken++; // cancel any in-flight load
    this.padFxPlugin = null;
    this.padFxModuleReady = false;
    this.retirePadFxWorklets(); // dry crossfade first, dispose after
    this.padFxErrorHandler?.(`Pad FX "${name}" crashed and was bypassed.`);
  }

  /**
   * Loads (or, with null, unloads) the Pad FX plugin. Last call wins: a load superseded while awaiting
   * the worklet module resolves `{ ok: false }` without touching the graph. On failure the previous
   * plugin keeps running.
   */
  public async loadPadFxPlugin(
    plugin: MpcFxPlugin | null,
    initialParams?: Record<string, number>,
    initialBypass?: boolean
  ): Promise<{ ok: boolean; reason?: string }> {
    const token = ++this.padFxLoadToken;
    if (!plugin) {
      this.padFxPlugin = null;
      this.padFxParams = {};
      this.padFxModuleReady = false;
      this.retirePadFxWorklets();
      return { ok: true };
    }
    const params = { ...getPluginDefaultParams(plugin), ...(initialParams ?? {}) };
    const ctx = this.ctx;
    if (!ctx) {
      // Engine not started yet: remember the choice; `init()` loads it.
      this.padFxPlugin = plugin;
      this.padFxParams = params;
      this.padFxBypass = initialBypass ?? plugin.bypass;
      return { ok: true };
    }
    if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') {
      return { ok: false, reason: 'AudioWorklet is not supported in this browser.' };
    }
    try {
      await ensureWorkletModule(ctx, plugin.processorName, plugin.sourceCode);
    } catch (err) {
      if (token !== this.padFxLoadToken) return { ok: false, reason: 'Superseded by a newer plugin load.' };
      return { ok: false, reason: `Plugin failed to load: ${err instanceof Error ? err.message : String(err)}` };
    }
    if (token !== this.padFxLoadToken) return { ok: false, reason: 'Superseded by a newer plugin load.' };

    // Crossfade existing wet paths to dry before swapping nodes, so a swap never clicks.
    const hadWet = [...this.padFxInserts.values()].some((insert) => insert.worklet);
    if (hadWet) {
      for (const insert of this.padFxInserts.values()) this.applyPadFxMix(insert, true);
      await new Promise<void>((resolve) => setTimeout(resolve, PAD_FX_FADE_SEC * 1000 + 5));
      if (token !== this.padFxLoadToken) return { ok: false, reason: 'Superseded by a newer plugin load.' };
    }

    const created = new Map<PadFxInsert, AudioWorkletNode>();
    for (const insert of this.padFxInserts.values()) {
      const node = this.createPadFxWorklet(plugin);
      if (!node) {
        created.forEach((n) => this.disposePadFxWorkletNode(n));
        for (const i of this.padFxInserts.values()) this.applyPadFxMix(i); // restore the previous plugin
        return { ok: false, reason: `Could not create the "${plugin.name}" processor node.` };
      }
      created.set(insert, node);
    }

    const retired: Array<{ node: AudioWorkletNode; input: AudioNode }> = [];
    this.padFxPlugin = plugin;
    this.padFxParams = params;
    // An explicit bypass wins; otherwise a fresh plugin starts from its own default. The bypass is committed
    // before any worklet is attached, so `applyPadFxMix` never enables wet while the user has it bypassed.
    this.padFxBypass = initialBypass ?? plugin.bypass;
    this.padFxModuleReady = true;
    for (const [insert, node] of created) {
      if (insert.worklet) retired.push({ node: insert.worklet, input: insert.input });
      insert.worklet = null;
      this.attachPadFxWorklet(insert, node);
      this.applyPadFxMix(insert);
    }
    retired.forEach((old) => this.disposePadFxWorkletNode(old.node, old.input));
    return { ok: true };
  }

  public setPadFxBypass(bypass: boolean): void {
    this.padFxBypass = bypass;
    for (const insert of this.padFxInserts.values()) this.applyPadFxMix(insert);
  }

  public setPadFxParam(paramId: string, value: number): void {
    if (!this.padFxPlugin || !Number.isFinite(value)) return;
    const desc = [...this.padFxPlugin.primaryParams, ...this.padFxPlugin.shiftParams].find((p) => p.id === paramId);
    const next = desc ? Math.min(desc.max, Math.max(desc.min, value)) : value;
    this.padFxParams[paramId] = next;
    for (const insert of this.padFxInserts.values()) {
      if (insert.worklet) this.applyPadFxParamToNode(insert.worklet, paramId, next);
    }
  }

  /** Drum bus input (pads level + master FX), used by Chop Studio previews. */
  public getDrumInput(): AudioNode | null {
    return this.drumBus;
  }

  /** Bus a pad routes into: 'sub1' / 'sub2' sub-mixes, otherwise the drum bus. */
  public getSubmixBus(submix?: PadSubmixId): GainNode | null {
    if (submix === 'sub1') return this.sub1Bus;
    if (submix === 'sub2') return this.sub2Bus;
    return this.drumBus;
  }

  public setSubmixVolume(id: 'sub1' | 'sub2', volume: number): void {
    const v = Number.isFinite(volume) ? Math.max(0, Math.min(1.5, volume)) : 1;
    if (id === 'sub1') this.sub1Volume = v;
    else this.sub2Volume = v;
    this.applySubmixGain(id);
  }

  public setSubmixMuted(id: 'sub1' | 'sub2', muted: boolean): void {
    if (id === 'sub1') this.sub1Muted = muted;
    else this.sub2Muted = muted;
    this.applySubmixGain(id);
  }

  private applySubmixGain(id: 'sub1' | 'sub2'): void {
    const bus = id === 'sub1' ? this.sub1Bus : this.sub2Bus;
    if (!this.ctx || !bus) return;
    const muted = id === 'sub1' ? this.sub1Muted : this.sub2Muted;
    const volume = id === 'sub1' ? this.sub1Volume : this.sub2Volume;
    bus.gain.setTargetAtTime(muted ? 0 : volume, this.ctx.currentTime, 0.02);
  }

  /** Restarts every pad's 'cycle' layer rotation from the first layer. */
  public resetLayerCycles(): void {
    this.layerCycleMap.clear();
  }

  public getSynthInput(): AudioNode | null {
    return this.synthBus;
  }

  public getState(): AudioContextState | 'uninitialized' {
    return this.ctx ? this.ctx.state : 'uninitialized';
  }

  private runWhenRunning(playWebAudio: () => void, fallbackHtmlAudio?: () => void): void {
    if (this.htmlAudioFallback) {
      this.unlockMobileAudioSession();
      fallbackHtmlAudio?.();
      return;
    }

    if (!this.init() || !this.ctx) {
      fallbackHtmlAudio?.();
      return;
    }

    if (this.ctx.state === 'running') {
      playWebAudio();
      return;
    }

    let settled = false;
    const resumePromise = this.ctx.resume();
    // If resume takes too long (e.g., locked autoplay policy), play HTML5 fallback immediately
    const safetyTimer = window.setTimeout(() => {
      if (!settled && this.ctx?.state !== 'running') {
        settled = true;
        fallbackHtmlAudio?.();
      }
    }, 180);

    resumePromise
      .then(() => {
        window.clearTimeout(safetyTimer);
        this.emitState();
        if (!settled) {
          settled = true;
          if (this.ctx?.state === 'running') {
            playWebAudio();
          } else {
            fallbackHtmlAudio?.();
          }
        }
      })
      .catch(() => {
        window.clearTimeout(safetyTimer);
        if (!settled) {
          settled = true;
          fallbackHtmlAudio?.();
        }
      });
  }

  private playWavUri(uri: string, volume = 0.85): void {
    try {
      const el = new Audio(uri);
      el.setAttribute('playsinline', '');
      el.volume = Math.max(0.05, Math.min(1, volume * this.masterVolume));
      this.activeHtmlMeterUntil = performance.now() + 260;
      const p = el.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    } catch (_) {}
  }

  private playHtmlAudioPad(pad: PadConfig, velocity = 0.9): void {
    if (pad.muted || this.drumMuted) return;
    const buf = this.padBuffers.get(pad.id) || getPreviewPadBuffer(pad.recipeId);
    if (!buf) return;

    const cacheKey = `${pad.id}:${pad.recipeId}:${pad.startNorm.toFixed(2)}:${pad.endNorm.toFixed(2)}:${pad.reverse ? 1 : 0}`;
    let uri = this.htmlPadUriCache.get(cacheKey);
    if (!uri) {
      const srcData = buf.getChannelData(0);
      const startIdx = Math.max(0, Math.floor(pad.startNorm * srcData.length));
      const endIdx = Math.min(srcData.length, Math.max(startIdx + 128, Math.floor(pad.endNorm * srcData.length)));
      const sliceLen = endIdx - startIdx;
      // Downsample by 2 for lightweight instant Data URI encoding
      const step = buf.sampleRate >= 44100 ? 2 : 1;
      const outLen = Math.max(128, Math.floor(sliceLen / step));
      const out = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const srcPos = pad.reverse ? endIdx - 1 - i * step : startIdx + i * step;
        out[i] = srcData[Math.max(0, Math.min(srcData.length - 1, srcPos))];
      }
      uri = encodePcmToWavDataUri(out, Math.round(buf.sampleRate / step));
      if (this.htmlPadUriCache.size > 64) this.htmlPadUriCache.clear();
      this.htmlPadUriCache.set(cacheKey, uri);
    }

    this.playWavUri(uri, Math.min(1, pad.gain * velocity * this.drumVolume));
  }

  private playHtmlAudioSynthNote(noteName: string, velocity = 0.82, durationSec = 0.7): void {
    if (this.synthMuted) return;
    const sampleRate = 22050;
    const totalSamples = Math.floor(sampleRate * durationSec);
    const samples = new Float32Array(totalSamples);
    const freq = noteNameToFreq(noteName);
    const baseWave = this.patch.oscillator.type.replace('fat', '');
    const attackSamples = Math.max(80, Math.floor(sampleRate * Math.min(0.2, this.patch.envelope.attack)));

    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const phase = (t * freq) % 1;
      let raw = 0;
      if (baseWave === 'sawtooth') raw = 2 * phase - 1;
      else if (baseWave === 'square') raw = phase < 0.5 ? 1 : -1;
      else if (baseWave === 'triangle') raw = 1 - 4 * Math.abs(phase - 0.5);
      else raw = Math.sin(2 * Math.PI * freq * t);

      const envAttack = i < attackSamples ? i / attackSamples : 1;
      const envDecay = Math.pow(1 - i / totalSamples, 1.5);
      samples[i] = raw * envAttack * envDecay * velocity * 0.48;
    }

    this.playWavUri(encodePcmToWavDataUri(samples, sampleRate), this.synthVolume);
  }

  public getMeterLevel(): number {
    if (this.htmlAudioFallback) {
      return performance.now() < this.activeHtmlMeterUntil ? 0.58 : 0;
    }
    if (!this.analyser || !this.waveformData || !this.ctx || this.ctx.state !== 'running') {
      return performance.now() < this.activeHtmlMeterUntil ? 0.45 : 0;
    }
    this.analyser.getFloatTimeDomainData(this.waveformData);
    let sumSq = 0;
    for (let i = 0; i < this.waveformData.length; i++) {
      sumSq += this.waveformData[i] * this.waveformData[i];
    }
    const rms = Math.sqrt(sumSq / this.waveformData.length);
    return Math.min(1, rms * 3.2);
  }

  public ensurePadBuffer(pad: PadConfig): AudioBuffer | null {
    if (!this.init() || !this.ctx) return null;
    if (this.pendingPadPcm.size > 0) this.hydratePendingPadPcm();
    if (this.padBuffers.has(pad.id)) {
      return this.padBuffers.get(pad.id) || null;
    }
    if (pad.sourcePadId && this.padBuffers.has(pad.sourcePadId)) {
      const src = this.padBuffers.get(pad.sourcePadId)!;
      this.padBuffers.set(pad.id, src);
      return src;
    }
    const buf = synthesizePadBuffer(this.ctx, pad.recipeId);
    if (buf) {
      this.padBuffers.set(pad.id, buf);
    }
    return buf;
  }

  public setPadBuffer(padId: string, buffer: AudioBuffer): void {
    this.padBuffers.set(padId, buffer);
  }

  public getPadBuffer(padId: string): AudioBuffer | null {
    return this.padBuffers.get(padId) || null;
  }

  // -------------------------
  // PAD BUFFER LIFECYCLE (undo/redo, project restore, pad utilities)
  // -------------------------

  /** Drops cached HTML5-fallback data URIs rendered for `padId`. */
  private clearHtmlPadUris(padId: string): void {
    const prefix = `${padId}:`;
    for (const key of Array.from(this.htmlPadUriCache.keys())) {
      if (key.startsWith(prefix)) this.htmlPadUriCache.delete(key);
    }
  }

  private buildAudioBuffer(decoded: { sampleRate: number; channels: Float32Array[] }): AudioBuffer | null {
    const numberOfChannels = decoded.channels.length;
    const length = numberOfChannels > 0 ? Math.min(...decoded.channels.map((c) => c.length)) : 0;
    if (numberOfChannels === 0 || length === 0 || !(decoded.sampleRate > 0)) return null;
    let buffer: AudioBuffer | null = null;
    try {
      if (typeof AudioBuffer === 'function') {
        buffer = new AudioBuffer({ length, numberOfChannels, sampleRate: decoded.sampleRate });
      }
    } catch (_) {
      buffer = null;
    }
    if (!buffer && this.ctx) {
      try {
        buffer = this.ctx.createBuffer(numberOfChannels, length, decoded.sampleRate);
      } catch (_) {
        buffer = null;
      }
    }
    if (!buffer) return null;
    for (let ch = 0; ch < numberOfChannels; ch++) {
      // getChannelData().set copies from any Float32Array (copyToChannel rejects shared buffers)
      buffer.getChannelData(ch).set(decoded.channels[ch].subarray(0, length));
    }
    return buffer;
  }

  private hydratePendingPadPcm(): void {
    if (this.pendingPadPcm.size > 0) {
      for (const [padId, decoded] of Array.from(this.pendingPadPcm)) {
        const buffer = this.buildAudioBuffer(decoded);
        if (!buffer) continue;
        this.pendingPadPcm.delete(padId);
        this.padBuffers.set(padId, buffer);
        this.clearHtmlPadUris(padId);
      }
    }
    this.hydratePendingTimelinePcm();
  }

  private hydratePendingTimelinePcm(): void {
    if (this.pendingTimelinePcm.size === 0) return;
    for (const [audioId, decoded] of Array.from(this.pendingTimelinePcm)) {
      const buffer = this.buildAudioBuffer(decoded);
      if (!buffer) continue;
      this.pendingTimelinePcm.delete(audioId);
      this.timelineAudioBuffers.set(audioId, buffer);
    }
  }

  public setTimelineAudioBuffer(audioId: string, buffer: AudioBuffer): void {
    this.pendingTimelinePcm.delete(audioId);
    this.timelineAudioBuffers.set(audioId, buffer);
  }

  public setTimelineAudioFromPcm(
    audioId: string,
    decoded: { sampleRate: number; channels: Float32Array[] }
  ): AudioBuffer | null {
    const buffer = this.buildAudioBuffer(decoded);
    if (buffer) {
      this.pendingTimelinePcm.delete(audioId);
      this.timelineAudioBuffers.set(audioId, buffer);
      return buffer;
    }
    this.timelineAudioBuffers.delete(audioId);
    if (decoded.channels.length > 0 && decoded.sampleRate > 0) {
      this.pendingTimelinePcm.set(audioId, decoded);
    }
    return null;
  }

  public getTimelineAudioBuffer(audioId: string): AudioBuffer | null {
    if (this.ctx && this.pendingTimelinePcm.has(audioId)) {
      this.hydratePendingTimelinePcm();
    }
    return this.timelineAudioBuffers.get(audioId) ?? null;
  }

  public exportTimelineAudioData(audioId: string): PadPcmData | null {
    const buffer = this.timelineAudioBuffers.get(audioId);
    if (buffer && buffer.length > 0) {
      const channels: Float32Array[] = [];
      for (let ch = 0; ch < buffer.numberOfChannels; ch++) channels.push(buffer.getChannelData(ch));
      return { sampleRate: buffer.sampleRate, channels };
    }
    const pending = this.pendingTimelinePcm.get(audioId);
    if (pending && pending.channels.length > 0 && pending.sampleRate > 0) return pending;
    return null;
  }

  public clearTimelineAudioBuffers(): void {
    this.timelineAudioBuffers.clear();
    this.pendingTimelinePcm.clear();
  }

  /**
   * Installs decoded PCM (project restore / .mpc.json import) as a pad buffer.
   * Returns null when no AudioBuffer can be built yet; the PCM is then kept and
   * hydrated by `init()` / `ensurePadBuffer()` once an AudioContext exists.
   */
  public setPadBufferFromPcm(
    padId: string,
    decoded: { sampleRate: number; channels: Float32Array[] }
  ): AudioBuffer | null {
    this.clearHtmlPadUris(padId);
    const buffer = this.buildAudioBuffer(decoded);
    if (buffer) {
      this.pendingPadPcm.delete(padId);
      this.padBuffers.set(padId, buffer);
      return buffer;
    }
    this.padBuffers.delete(padId);
    if (decoded.channels.length > 0 && decoded.sampleRate > 0) this.pendingPadPcm.set(padId, decoded);
    return null;
  }

  /** Forgets a pad's buffer so it falls back to its built-in recipe sound. */
  public clearPadBuffer(padId: string): void {
    this.padBuffers.delete(padId);
    this.pendingPadPcm.delete(padId);
    this.clearHtmlPadUris(padId);
  }

  /** Forgets every pad buffer (New Project / project load). */
  public resetPadBuffers(): void {
    this.padBuffers.clear();
    this.pendingPadPcm.clear();
    this.htmlPadUriCache.clear();
  }

  /**
   * Raw PCM for a pad: the live AudioBuffer when one exists, otherwise PCM still
   * waiting for an AudioContext (restored/imported before audio was unlocked).
   */
  public exportPadAudioData(padId: string): PadPcmData | null {
    const buffer = this.padBuffers.get(padId);
    if (buffer && buffer.length > 0) {
      const channels: Float32Array[] = [];
      for (let ch = 0; ch < buffer.numberOfChannels; ch++) channels.push(buffer.getChannelData(ch));
      return { sampleRate: buffer.sampleRate, channels };
    }
    const pending = this.pendingPadPcm.get(padId);
    if (pending && pending.channels.length > 0 && pending.sampleRate > 0) return pending;
    return null;
  }

  /**
   * Shallow copy of the pad buffer state (AudioBuffers and pending PCM are shared,
   * never cloned) so undo/redo keeps pads whose PCM is not hydrated yet.
   */
  public snapshotPadBuffers(): PadBufferSnapshot {
    this.hydratePendingPadPcm();
    return { buffers: new Map(this.padBuffers), pendingPcm: new Map(this.pendingPadPcm) };
  }

  public restorePadBuffers(snapshot: PadBufferSnapshot): void {
    this.padBuffers = new Map(snapshot.buffers);
    this.pendingPadPcm = new Map(snapshot.pendingPcm);
    this.htmlPadUriCache.clear();
    if (this.ctx && this.pendingPadPcm.size > 0) this.hydratePendingPadPcm();
  }

  /** Points `dstPadId` at the source pad's buffer (or clears it when the source has none). */
  public copyPadBuffer(srcPadId: string, dstPadId: string): void {
    if (srcPadId === dstPadId) return;
    const src = this.padBuffers.get(srcPadId);
    const pending = this.pendingPadPcm.get(srcPadId);
    this.clearPadBuffer(dstPadId);
    if (src) this.padBuffers.set(dstPadId, src);
    else if (pending) this.pendingPadPcm.set(dstPadId, pending);
  }

  public swapPadBuffers(padAId: string, padBId: string): void {
    if (padAId === padBId) return;
    const swapIn = <T>(map: Map<string, T>) => {
      const a = map.get(padAId);
      const b = map.get(padBId);
      if (b !== undefined) map.set(padAId, b);
      else map.delete(padAId);
      if (a !== undefined) map.set(padBId, a);
      else map.delete(padBId);
    };
    swapIn(this.padBuffers);
    swapIn(this.pendingPadPcm);
    this.clearHtmlPadUris(padAId);
    this.clearHtmlPadUris(padBId);
  }

  /**
   * Fades out and stops every sounding or lookahead-scheduled voice of one pad
   * (pad mute). Voices of other pads are untouched.
   */
  public stopPadVoices(padId: string): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const active of Array.from(this.activePadVoices)) {
      if (active.padId !== padId) continue;
      try {
        if (active.startAt !== undefined && active.startAt > now) {
          active.gain.gain.cancelScheduledValues(0);
          active.gain.gain.setValueAtTime(0, now);
          active.source.stop(now);
        } else {
          fadeOutAt(active.gain.gain, now, 0.02);
          active.source.stop(now + 0.03);
        }
      } catch (_) {}
      this.activePadVoices.delete(active);
      this.scheduledKeygroupVoices.delete(active);
      for (const [note, stack] of Array.from(this.keygroupVoices)) {
        if (stack.includes(active)) this.removeKeygroupVoice(note, active);
      }
    }
  }

  public async decodeAudioFileToPad(padId: string, file: File): Promise<AudioBuffer> {
    this.init();
    if (!this.ctx) throw new Error('Web Audio context unavailable');
    const arrayBuffer = await file.arrayBuffer();
    const decoded = await this.ctx.decodeAudioData(arrayBuffer);
    this.padBuffers.set(padId, decoded);
    return decoded;
  }

  public normalizePadBuffer(padId: string): AudioBuffer | null {
    const buf = this.padBuffers.get(padId);
    if (!buf || !this.ctx) return null;
    let peak = 0;
    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < data.length; i++) {
        const a = Math.abs(data[i]);
        if (a > peak) peak = a;
      }
    }
    if (peak < 0.0001) return buf;
    const scale = 0.95 / peak;
    const next = this.ctx.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate);
    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const src = buf.getChannelData(ch);
      const dst = next.getChannelData(ch);
      for (let i = 0; i < src.length; i++) {
        dst[i] = src[i] * scale;
      }
    }
    this.padBuffers.set(padId, next);
    return next;
  }

  private getReversedBuffer(original: AudioBuffer): AudioBuffer {
    const cached = this.reversedBufferCache.get(original);
    if (cached) return cached;
    if (!this.ctx) return original;
    const rev = this.ctx.createBuffer(original.numberOfChannels, original.length, original.sampleRate);
    for (let ch = 0; ch < original.numberOfChannels; ch++) {
      const src = original.getChannelData(ch);
      const dst = rev.getChannelData(ch);
      const len = src.length;
      for (let i = 0; i < len; i++) {
        dst[i] = src[len - 1 - i];
      }
    }
    this.reversedBufferCache.set(original, rev);
    return rev;
  }

  public triggerPad(pad: PadConfig, velocity = 0.9, overrides?: PadTriggerOverrides): void {
    if (pad.muted) return;
    this.runWhenRunning(
      () => this.triggerPadImmediate(pad, velocity, overrides),
      () => this.playHtmlAudioPad(pad, velocity)
    );
  }

  private triggerPadImmediate(
    pad: PadConfig,
    velocity = 0.9,
    overrides?: PadTriggerOverrides
  ): ActivePadVoice | null {
    const destBus = overrides?.destinationOverride ?? this.getSubmixBus(pad.submix) ?? this.drumBus;
    if (pad.muted || !this.ctx || !destBus) return null;
    const startAt = Math.max(this.ctx.currentTime, overrides?.when ?? 0);

    const voice = this.triggerPadVoices(pad, velocity, overrides, destBus, startAt);

    // Linked pads fire together with this one; each keeps its own choke group, submix and layers
    if (!overrides?.skipLinks && pad.linkedPadIds && pad.linkedPadIds.length > 0 && overrides?.padLookup) {
      const lookup = overrides.padLookup;
      const reachable = new Map<string, PadConfig>([[pad.id, pad]]);
      const queue: PadConfig[] = [pad];
      for (let head = 0; head < queue.length; head++) {
        for (const id of queue[head].linkedPadIds ?? []) {
          if (reachable.has(id)) continue;
          const next = lookup(id);
          if (!next) continue;
          reachable.set(id, next);
          queue.push(next);
        }
      }
      for (const linked of resolveSimultaneousPads(pad.id, reachable)) {
        if (linked.id === pad.id) continue;
        this.triggerPadImmediate(linked, velocity, {
          when: startAt,
          padLookup: lookup,
          skipLinks: true,
          // Linked hits stay inside the caller's bus (e.g. a timeline track bus)
          destinationOverride: overrides?.destinationOverride,
        });
      }
    }
    return voice;
  }

  /** Chokes, then starts every voice (one per resolved layer, or a single voice) of `pad`. */
  private triggerPadVoices(
    pad: PadConfig,
    velocity: number,
    overrides: PadTriggerOverrides | undefined,
    destBus: AudioNode,
    startAt: number
  ): ActivePadVoice | null {
    const layered = !!pad.layers && pad.layers.length > 0;
    const rawBuffer = this.ensurePadBuffer(pad);
    if (!rawBuffer && !layered) return null;

    // Loop voices never join drum choke groups; a re-trigger replaces the pad's own running loop
    const isLoopHit = pad.triggerMode === 'loop' && !overrides?.keygroupNote && overrides?.gateSec === undefined;
    const effectiveChokeGroup = isLoopHit ? 0 : (overrides?.chokeGroupOverride ?? pad.chokeGroup);
    if (isLoopHit) this.stopLoopingVoices(pad.id, startAt, true);

    // A re-struck held note replaces the previous hit once, before any (stacked) layer is registered
    if (overrides?.keygroupNote && this.keygroupVoices.has(overrides.keygroupNote)) {
      this.releaseKeygroupNote(overrides.keygroupNote);
    }

    // Enforce choke group ONCE before any layer is scheduled, so sibling layers never choke each other
    // (e.g., Closed Hat chokes Open Hat, Slices choke each other)
    if (effectiveChokeGroup > 0) {
      for (const active of Array.from(this.activePadVoices)) {
        // Only voices that start before this hit; a sequencer hit scheduled later chokes us instead
        if (active.chokeGroup === effectiveChokeGroup && (active.startAt ?? 0) < startAt) {
          fadeOutAt(active.gain.gain, startAt, 0.018);
          try {
            active.source.stop(startAt + 0.025);
          } catch (_) {}
          this.activePadVoices.delete(active);
        }
      }
    }

    if (!layered) {
      return this.startPadVoice(pad, rawBuffer!, velocity, overrides, startAt, destBus, effectiveChokeGroup);
    }

    const resolved = resolveLayersToTrigger(pad, velocity, this.layerCycleMap.get(pad.id) ?? 0, {
      zoneIndex: overrides?.zoneIndex,
    });
    this.layerCycleMap.set(pad.id, resolved.nextCycleIndex);

    let first: ActivePadVoice | null = null;
    resolved.layers.forEach((layer) => {
      const layerBuf =
        layer.sourcePadId && overrides?.padLookup
          ? (this.ensurePadBuffer(overrides.padLookup(layer.sourcePadId) ?? pad) ?? rawBuffer)
          : rawBuffer;
      if (!layerBuf) return;
      const voice = this.startPadVoice(
        pad,
        layerBuf,
        velocity,
        // Explicit per-hit overrides win over the layer's own region / tune
        {
          ...overrides,
          startNorm: overrides?.startNorm ?? layer.startNorm,
          endNorm: overrides?.endNorm ?? layer.endNorm,
          tuneSemitones: (overrides?.tuneSemitones ?? pad.tune) + (layer.tune ?? 0),
          // Every stacked layer is tracked under the held note so a key release fades them all
          keygroupNote: overrides?.keygroupNote,
        },
        startAt,
        destBus,
        effectiveChokeGroup,
        layer.gain
      );
      if (!first) first = voice;
    });
    return first;
  }

  /** Starts one buffer voice for `pad` (the original single-voice path, plus a per-layer gain). */
  private startPadVoice(
    pad: PadConfig,
    rawBuffer: AudioBuffer,
    velocity: number,
    overrides: PadTriggerOverrides | undefined,
    startAt: number,
    destBus: AudioNode,
    effectiveChokeGroup: number,
    layerGain = 1
  ): ActivePadVoice | null {
    const rawTargetGain = pad.gain * velocity * layerGain;
    // A 0% pad / layer gain is silent: never schedule a voice (the old 0.01 floor leaked audible sound)
    if (!(rawTargetGain > 0)) return null;
    const ctx = this.ctx!;
    const useReverse = overrides?.reverse !== undefined ? overrides.reverse : pad.reverse;
    const buffer = useReverse ? this.getReversedBuffer(rawBuffer) : rawBuffer;
    const now = startAt;
    const isLoopVoice = pad.triggerMode === 'loop' && !overrides?.keygroupNote && overrides?.gateSec === undefined;
    // Loop voices play through the loop bus (unless the caller routes them, e.g. a timeline track bus)
    if (isLoopVoice && !overrides?.destinationOverride && this.loopBus) destBus = this.loopBus;
    // Pad FX insert sits in front of the (drum / sub / loop / timeline track) bus, never straight into master;
    // timeline track buses (destinationOverride) are routed too so live playback matches the offline export.
    if (this.shouldRoutePadThroughFx(pad)) {
      if (this.useUnifiedPadInsertChain && this.padInserts) {
        destBus = this.padInserts.input;
      } else {
        destBus = this.getOrCreatePadFxInsert(destBus).input;
      }
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const tuneSt = overrides?.tuneSemitones ?? pad.tune;
    const pitchRate = semitonesToPlaybackRate(tuneSt, pad.fineTune);
    // Loops recorded at `loopBpm` follow the project tempo
    const baseRate =
      pitchRate * (isLoopVoice && pad.loopBpm && pad.loopBpm > 0 ? this.loopTempoRatio(pad.loopBpm) : 1);
    source.playbackRate.setValueAtTime(baseRate * this.tapeRate, now);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.max(80, Math.min(18000, overrides?.filterCutoff ?? pad.filterCutoff)), now);
    filter.Q.setValueAtTime(pad.filterQ, now);

    const gain = ctx.createGain();
    const targetGain = Math.max(0.01, Math.min(1.8, rawTargetGain));
    const attack = Math.max(0.001, pad.attack);
    const gateSec = overrides?.gateSec;
    gain.gain.setValueAtTime(0.0001, now);
    if (gateSec === undefined) gain.gain.linearRampToValueAtTime(targetGain, now + attack);

    const rawStartNorm = overrides?.startNorm ?? pad.startNorm;
    const rawEndNorm = overrides?.endNorm ?? pad.endNorm;
    const startNorm = useReverse && overrides?.startNorm !== undefined ? 1 - rawEndNorm : rawStartNorm;
    const endNorm = useReverse && overrides?.endNorm !== undefined ? 1 - rawStartNorm : rawEndNorm;
    const offsetSec = Math.max(0, Math.min(buffer.duration - 0.01, startNorm * buffer.duration));
    const playDurSec = Math.max(0.02, (endNorm - startNorm) * buffer.duration);

    // Optional stereo panner
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(pad.pan, now);
      source.connect(filter);
      filter.connect(gain);
      gain.connect(panner);
      panner.connect(destBus);
    } else {
      source.connect(filter);
      filter.connect(gain);
      gain.connect(destBus);
    }

    const voiceRecord: ActivePadVoice = {
      startAt: now,
      baseRate,
      source,
      gain,
      filter,
      chokeGroup: effectiveChokeGroup,
      padId: pad.id,
    };
    if (isLoopVoice) {
      voiceRecord.pitchRate = pitchRate;
      if (pad.loopBpm && pad.loopBpm > 0) voiceRecord.loopBpm = pad.loopBpm;
      const loops = this.loopingPadVoices.get(pad.id);
      if (loops) loops.push(voiceRecord);
      else this.loopingPadVoices.set(pad.id, [voiceRecord]);
    }
    this.activePadVoices.add(voiceRecord);
    overrides?.voiceSink?.push(voiceRecord);

    if (overrides?.keygroupNote) {
      // The previous hit of this note was released in `triggerPadVoices`; stacked layers share the entry
      const stack = this.keygroupVoices.get(overrides.keygroupNote);
      if (stack) stack.push(voiceRecord);
      else this.keygroupVoices.set(overrides.keygroupNote, [voiceRecord]);
    }

    source.onended = () => {
      this.activePadVoices.delete(voiceRecord);
      this.scheduledKeygroupVoices.delete(voiceRecord);
      if (isLoopVoice) this.removeLoopingVoice(pad.id, voiceRecord);
      if (overrides?.keygroupNote) this.removeKeygroupVoice(overrides.keygroupNote, voiceRecord);
      try {
        filter.disconnect();
        gain.disconnect();
      } catch (_) {}
    };

    if (isLoopVoice) {
      // Seamless sample-region loop: no duration argument, no one-shot decay / release fade
      source.loop = true;
      source.loopStart = offsetSec;
      source.loopEnd = Math.max(offsetSec + 0.02, Math.min(buffer.duration, offsetSec + playDurSec));
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(targetGain, now + attack);
      const phaseSec = Math.max(0, overrides?.loopPhaseOffsetSec ?? 0);
      source.start(now, Math.max(offsetSec, Math.min(source.loopEnd - 0.01, offsetSec + phaseSec)));
      return voiceRecord;
    }

    const effectiveRate = baseRate * this.tapeRate;
    const realDuration = playDurSec / Math.max(0.15, effectiveRate);
    if (gateSec !== undefined) {
      const env = computeKeygroupGateEnvelope({
        gateSec,
        regionSec: realDuration,
        attackSec: attack,
        targetGain,
        releaseSec: pad.release,
      });
      gain.gain.linearRampToValueAtTime(env.peakGain, now + env.attackEndSec);
      gain.gain.setValueAtTime(env.peakGain, now + env.fadeStartSec);
      gain.gain.linearRampToValueAtTime(0.0001, now + env.endSec);
      source.start(now, offsetSec, playDurSec);
      source.stop(now + env.stopSec);
      return voiceRecord;
    }
    let decayScheduled = false;
    if (pad.triggerMode === 'oneshot' && !overrides?.keygroupNote) {
      const decayTime = Math.min(realDuration, Math.max(0.05, pad.decay));
      if (decayTime < realDuration) {
        gain.gain.setValueAtTime(targetGain, now + attack);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + attack + decayTime);
        decayScheduled = true;
      }
      source.start(now, offsetSec, playDurSec);
    } else {
      source.start(now, offsetSec, playDurSec);
    }

    // Non-destructive release fade at the end of the region (Chop Studio slices): no pop at endFrame.
    const release = pad.release ?? 0;
    if (release > 0 && !decayScheduled && realDuration > attack + 0.002) {
      const relStart = Math.max(now + attack, now + realDuration - release);
      gain.gain.cancelScheduledValues(relStart);
      gain.gain.setValueAtTime(targetGain, relStart);
      gain.gain.linearRampToValueAtTime(0.0001, now + realDuration);
    }
    return voiceRecord;
  }

  /**
   * Sequencer keygroup note: plays the pad pitched to `noteName` at audio time
   * `when` for `durationSec`. Notes are polyphonic (the pad's choke group is
   * ignored); a new note with the same name and voiceId cuts the previous one.
   * Dropped unless the context is already running: a deferred start could sound
   * after Stop, out of reach of `cancelScheduledNotes`.
   */
  public scheduleKeygroupNote(
    pad: PadConfig,
    noteName: string,
    velocity: number,
    when: number,
    durationSec: number,
    voiceId?: string,
    padLookup?: (padId: string) => PadConfig | undefined
  ): void {
    if (pad.muted || !this.ctx || !this.drumBus || this.ctx.state !== 'running') return;
    const tuneSemitones = pad.tune + getKeygroupSemitoneOffset(noteName, pad.rootNote);
    const gateSec = Math.max(0.03, durationSec);
    const key = synthVoiceKey(noteName, voiceId);
    const startAt = Math.max(this.ctx.currentTime, when);

    for (const [voice, meta] of this.scheduledKeygroupVoices) {
      if (meta.key !== key || meta.startAt > startAt || meta.endAt <= startAt) continue;
      meta.endAt = startAt;
      fadeOutAt(voice.gain.gain, startAt, 0.02);
      try {
        voice.source.stop(startAt + 0.025);
      } catch (_) {}
    }
    // Pitched notes must not fire unpitched linked drum pads; collect every stacked layer voice
    const voices: ActivePadVoice[] = [];
    this.triggerPadImmediate(pad, velocity, {
      tuneSemitones,
      chokeGroupOverride: 0,
      when: startAt,
      gateSec,
      padLookup,
      skipLinks: true,
      voiceSink: voices,
    });
    for (const voice of voices) {
      this.scheduledKeygroupVoices.set(voice, { key, startAt, endAt: startAt + gateSec });
    }
  }

  /**
   * Held keygroup note. A `voiceId` gives the caller its own voices: they neither
   * replace nor choke the keybed / MIDI notes, and are released with the same id.
   */
  public triggerKeygroupNote(
    pad: PadConfig,
    noteName: string,
    velocity = 0.85,
    voiceId?: string,
    padLookup?: (padId: string) => PadConfig | undefined
  ): void {
    const semitoneOffset = getKeygroupSemitoneOffset(noteName, pad.rootNote); // unset keynote = C4
    this.triggerPad(pad, velocity, {
      tuneSemitones: pad.tune + semitoneOffset,
      keygroupNote: synthVoiceKey(noteName, voiceId),
      chokeGroupOverride: voiceId ? 0 : undefined,
      padLookup,
      skipLinks: true,
    });
  }

  /** Playback-rate multiplier that makes a loop recorded at `loopBpm` follow the project tempo. */
  private loopTempoRatio(loopBpm: number): number {
    return Math.max(0.5, Math.min(2, this.tempoBpm / loopBpm));
  }

  private removeLoopingVoice(padId: string, voice: ActivePadVoice): void {
    const voices = this.loopingPadVoices.get(padId);
    if (!voices) return;
    const idx = voices.indexOf(voice);
    if (idx >= 0) voices.splice(idx, 1);
    if (voices.length === 0) this.loopingPadVoices.delete(padId);
  }

  /** True while `padId` has a loop voice running or scheduled. */
  public isPadLooping(padId: string): boolean {
    return (this.loopingPadVoices.get(padId)?.length ?? 0) > 0;
  }

  /**
   * Starts `pad` as a seamless loop at audio time `atTime` (bar-quantized by the caller), replacing
   * any loop already running on the pad. Forces loop mode, so the pad's own play mode is irrelevant.
   */
  public startLoopingPad(pad: PadConfig, velocity: number, atTime: number, overrides?: PadTriggerOverrides): void {
    if (pad.muted) return;
    const loopPad: PadConfig = pad.triggerMode === 'loop' ? pad : { ...pad, triggerMode: 'loop' };
    this.runWhenRunning(() => {
      this.triggerPadImmediate(loopPad, velocity, {
        ...overrides,
        when: atTime,
        skipLinks: true,
        keygroupNote: undefined,
        gateSec: undefined,
      });
    });
  }

  /** Stops a pad's loop: cancels voices that have not started yet, fades running ones over 12 ms at `atTime`. */
  public stopLoopingPad(padId: string, atTime?: number): void {
    this.stopLoopingVoices(padId, atTime, false);
  }

  /**
   * Stops a pad's loop voices. A stop scheduled in the future keeps the voices registered (so the pad
   * still reads as looping and `stopAllLoopingPads` / a restart can still reach them) until their
   * `onended` removes them; `replace` drops them from the registry immediately (a new loop takes over).
   */
  private stopLoopingVoices(padId: string, atTime: number | undefined, replace: boolean): void {
    const voices = this.loopingPadVoices.get(padId);
    if (!voices || !this.ctx) return;
    const now = this.ctx.currentTime;
    const at = Math.max(now, atTime ?? now);
    const deferred = !replace && at > now + 0.005;
    if (!deferred) this.loopingPadVoices.delete(padId);
    const fadeSec = 0.012;
    for (const voice of Array.from(voices)) {
      try {
        if ((voice.startAt ?? 0) >= at) {
          voice.source.stop(now); // not started yet: never sounds
        } else {
          fadeOutAt(voice.gain.gain, at, fadeSec);
          voice.source.stop(at + fadeSec + 0.015);
        }
      } catch (_) {}
    }
  }

  public stopAllLoopingPads(atTime?: number): void {
    for (const padId of Array.from(this.loopingPadVoices.keys())) this.stopLoopingPad(padId, atTime);
  }

  /** Drops one voice from a held note's layer stack; the note entry goes with its last voice. */
  private removeKeygroupVoice(key: string, voice: ActivePadVoice): void {
    const stack = this.keygroupVoices.get(key);
    if (!stack) return;
    const idx = stack.indexOf(voice);
    if (idx >= 0) stack.splice(idx, 1);
    if (stack.length === 0) this.keygroupVoices.delete(key);
  }

  /** Releases every stacked layer voice of a held keygroup note. */
  public releaseKeygroupNote(noteName: string, voiceId?: string): void {
    const key = synthVoiceKey(noteName, voiceId);
    const voices = this.keygroupVoices.get(key);
    if (!voices || !this.ctx) return;
    this.keygroupVoices.delete(key);
    const now = this.ctx.currentTime;
    for (const voice of voices) {
      try {
        voice.gain.gain.cancelScheduledValues(now);
        voice.gain.gain.setValueAtTime(Math.max(0.0001, voice.gain.gain.value), now);
        voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
        voice.source.stop(now + 0.11);
      } catch (_) {}
    }
  }

  public triggerMetronomeClick(accent = false, when?: number): void {
    this.runWhenRunning(() => {
      if (!this.ctx || !this.masterGain) return;
      const now = Math.max(this.ctx.currentTime, when ?? 0);
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(accent ? 1480 : 980, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(accent ? 0.24 : 0.14, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.055);
    });
  }

  public playTestChime(): void {
    const playFallbackChime = () => {
      this.playHtmlAudioSynthNote('C5', 0.9, 0.28);
      window.setTimeout(() => this.playHtmlAudioSynthNote('E5', 0.9, 0.36), 110);
    };

    this.runWhenRunning(() => {
      if (!this.ctx || !this.masterGain) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.1);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.42, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.38);
    }, playFallbackChime);
  }

  // -------------------------
  // SYNTH ENGINE
  // -------------------------
  public applyPatch(nextPatch: SynthPatch): void {
    const clean = sanitizePatch(nextPatch);
    this.patch = clean;
    if (!this.ctx || !this.chorusWetGain || !this.delayWetGain || !this.delayNode || !this.reverbWetGain || !this.distShaper || !this.distDryGain || !this.distWetGain) {
      return;
    }

    const now = this.ctx.currentTime;
    this.chorusWetGain.gain.setTargetAtTime(clean.effects.chorus * 0.65, now, 0.04);
    this.delayWetGain.gain.setTargetAtTime(clean.effects.delay * 0.6, now, 0.04);
    this.delayNode.delayTime.setTargetAtTime(clean.effects.delayTime, now, 0.06);
    this.reverbWetGain.gain.setTargetAtTime(clean.effects.reverb * 0.75, now, 0.04);

    const distAmt = clean.effects.distortion;
    this.distShaper.curve = makeDistortionCurve(distAmt);
    this.distDryGain.gain.setTargetAtTime(1.0, now, 0.04);
    this.distWetGain.gain.setTargetAtTime(distAmt > 0.01 ? 0.55 : 0.0, now, 0.04);

    for (const voice of [...this.synthVoices.values(), ...this.scheduledSynthVoices]) {
      voice.filter.type = clean.filter.type;
      voice.filter.frequency.setTargetAtTime(clean.filter.frequency, now, 0.03);
      voice.filter.Q.setTargetAtTime(clean.filter.Q, now, 0.03);
    }
  }

  public setPitchBend(semitones: number): void {
    this.pitchBendSemitones = Math.max(-2, Math.min(2, semitones));
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const ratio = semitonesToPlaybackRate(this.pitchBendSemitones);
    for (const voice of [...this.synthVoices.values(), ...this.scheduledSynthVoices]) {
      for (const osc of voice.oscillators) {
        osc.frequency.setTargetAtTime(voice.baseFreq * ratio, now, 0.015);
      }
    }
  }

  /**
   * voiceId lets callers (e.g. sequencer layers) hold the same pitch in separate
   * voices; without it a note name has a single voice, as before.
   */
  public triggerSynthNoteOn(noteName: string, velocity = 0.82, voiceId?: string): void {
    this.runWhenRunning(
      () => this.triggerSynthNoteOnImmediate(noteName, velocity, voiceId),
      () => this.playHtmlAudioSynthNote(noteName, velocity, 0.75)
    );
  }

  private triggerSynthNoteOnImmediate(noteName: string, velocity = 0.82, voiceId?: string): void {
    if (!this.ctx || !this.synthBus) return;
    const voiceKey = synthVoiceKey(noteName, voiceId);
    if (this.synthVoices.has(voiceKey)) {
      this.releaseSynthNote(voiceKey, true);
    }
    if (this.synthVoices.size >= 10) {
      const oldest = this.synthVoices.keys().next().value;
      if (oldest) this.releaseSynthNote(oldest, true);
    }
    const voice = this.buildSynthVoice(noteName, velocity, this.ctx.currentTime);
    if (voice) this.synthVoices.set(voiceKey, voice);
  }

  /** Creates and starts one synth voice at audio time `now` with the current patch. */
  private buildSynthVoice(
    noteName: string,
    velocity: number,
    now: number,
    destinationOverride?: AudioNode,
    patchOverride?: SynthPatch
  ): ActiveSynthVoice | null {
    const patch = patchOverride ?? this.patch;
    const destBus = destinationOverride ?? this.synthBus;
    if (!this.ctx || !destBus) return null;
    const baseFreq = noteNameToFreq(noteName);
    const bentFreq = baseFreq * semitonesToPlaybackRate(this.pitchBendSemitones);
    const oscType = patch.oscillator.type;
    const isFat = oscType.startsWith('fat');
    const baseWave = (isFat ? oscType.replace('fat', '') : oscType) as OscillatorType;
    const spread = patch.oscillator.spread || 18;
    const detunes = isFat ? [-spread, 0, spread] : [0];

    const filter = this.ctx.createBiquadFilter();
    filter.type = patch.filter.type;
    filter.Q.setValueAtTime(patch.filter.Q, now);

    const baseCutoff = Math.max(80, Math.min(16000, patch.filter.frequency));
    const peakCutoff = Math.min(18000, baseCutoff * Math.pow(2, patch.filter.envOctaves || 1.5));
    filter.frequency.setValueAtTime(baseCutoff, now);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(baseCutoff + 1, peakCutoff),
      now + Math.max(0.005, patch.filter.envAttack)
    );
    filter.frequency.exponentialRampToValueAtTime(
      baseCutoff,
      now + Math.max(0.01, patch.filter.envAttack) + Math.max(0.02, patch.filter.envDecay)
    );

    const ampGain = this.ctx.createGain();
    const peakGain = (0.42 * velocity) / Math.sqrt(detunes.length);
    const sustainGain = Math.max(0.0005, peakGain * Math.max(0.05, patch.envelope.sustain));
    const attack = Math.max(0.005, patch.envelope.attack);
    const decay = Math.max(0.02, patch.envelope.decay);

    ampGain.gain.setValueAtTime(0.0001, now);
    ampGain.gain.linearRampToValueAtTime(peakGain, now + attack);
    ampGain.gain.exponentialRampToValueAtTime(sustainGain, now + attack + decay);

    filter.connect(ampGain);
    ampGain.connect(destBus);

    const oscillators = detunes.map((cents) => {
      const osc = this.ctx!.createOscillator();
      osc.type = baseWave;
      osc.frequency.setValueAtTime(bentFreq, now);
      const tapeCents = this.tapeRate < 1 ? 1200 * Math.log2(this.tapeRate) : 0;
      if (cents !== 0 || tapeCents !== 0) osc.detune.setValueAtTime(cents + tapeCents, now);
      osc.connect(filter);
      osc.start(now);
      return osc;
    });

    return { oscillators, filter, ampGain, baseFreq, detunes };
  }

  /** Last node of a track strip (post-fader, post-EQ, post-pan): the point direct-out taps and the bus connect to. */
  private timelineTrackTail(entry: { eq: { high: BiquadFilterNode }; panner: StereoPannerNode | null }): AudioNode {
    return entry.panner ?? entry.eq.high;
  }

  /** Smoothly applies clamped (-12..+12 dB) EQ gains to a track strip; undefined/NaN = flat. */
  private applyTimelineTrackEq(
    entry: { eq: { low: BiquadFilterNode; mid: BiquadFilterNode; high: BiquadFilterNode } },
    eq: TimelineTrackEqDb | undefined,
    immediate: boolean
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const db = (v: number | undefined) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-12, Math.min(12, v)) : 0);
    const set = (node: BiquadFilterNode, v: number | undefined) => {
      if (immediate) node.gain.setValueAtTime(db(v), now);
      else node.gain.setTargetAtTime(db(v), now, 0.015);
    };
    set(entry.eq.low, eq?.eqLowDb);
    set(entry.eq.mid, eq?.eqMidDb);
    set(entry.eq.high, eq?.eqHighDb);
  }

  /** Get or create a dedicated GainNode + 3-band EQ + StereoPannerNode channel strip for a multitrack timeline track. */
  private getOrCreateTimelineTrackBus(
    trackId: string,
    isDrum: boolean,
    gainValue: number,
    panValue: number,
    eqDb?: TimelineTrackEqDb
  ): AudioNode | null {
    const ctx = this.ctx;
    const targetBus = isDrum ? this.drumBus : this.synthBus;
    if (!ctx || !targetBus) return null;

    const desiredTarget: 'drum' | 'synth' = isDrum ? 'drum' : 'synth';
    let entry = this.timelineTrackBuses.get(trackId);
    const now = ctx.currentTime;

    if (!entry) {
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(Math.max(0, Math.min(1.4, gainValue)), now);
      const low = ctx.createBiquadFilter();
      low.type = 'lowshelf';
      low.frequency.setValueAtTime(120, now);
      const mid = ctx.createBiquadFilter();
      mid.type = 'peaking';
      mid.frequency.setValueAtTime(1000, now);
      mid.Q.setValueAtTime(1.0, now);
      const high = ctx.createBiquadFilter();
      high.type = 'highshelf';
      high.frequency.setValueAtTime(8000, now);
      gain.connect(low);
      low.connect(mid);
      mid.connect(high);
      let panner: StereoPannerNode | null = null;
      if (typeof ctx.createStereoPanner === 'function') {
        panner = ctx.createStereoPanner();
        panner.pan.setValueAtTime(Math.max(-1, Math.min(1, panValue)), now);
        high.connect(panner);
        panner.connect(targetBus);
      } else {
        high.connect(targetBus);
      }
      entry = { gain, eq: { low, mid, high }, panner, target: desiredTarget };
      this.applyTimelineTrackEq(entry, eqDb, true);
      this.timelineTrackBuses.set(trackId, entry);
      const pendingSlots = this.trackInsertSlots.get(trackId);
      if (pendingSlots && pendingSlots.length > 0) {
        let chain = this.trackInserts.get(trackId);
        if (!chain) {
          chain = new PluginChainRuntime(ctx, {
            initialBpm: this.tempoBpm,
            ...(this.builtinFxResolver ? { resolveBuiltin: this.builtinFxResolver } : {}),
          });
          this.trackInserts.set(trackId, chain);
        }
        this.spliceTrackInsert(entry, chain);
        void chain.sync(pendingSlots);
      }
      this.applyTrackOutputRoute(trackId);
      return entry.gain;
    }

    if (entry.target !== desiredTarget) {
      const tail = this.timelineTrackTail(entry);
      const oldBus = entry.target === 'drum' ? this.drumBus : this.synthBus;
      // Targeted disconnect only: a bare `tail.disconnect()` would also drop the direct-out taps.
      if (oldBus) {
        try {
          tail.disconnect(oldBus);
        } catch (_) {}
      }
      tail.connect(targetBus);
      entry.target = desiredTarget;
      const trackChain = this.trackInserts.get(trackId);
      if (trackChain && !entry.panner) this.spliceTrackInsert(entry, trackChain);
      this.applyTrackOutputRoute(trackId);
    }

    entry.gain.gain.setTargetAtTime(Math.max(0, Math.min(1.4, gainValue)), now, 0.015);
    if (entry.panner) {
      entry.panner.pan.setTargetAtTime(Math.max(-1, Math.min(1, panValue)), now, 0.015);
    }
    if (eqDb) this.applyTimelineTrackEq(entry, eqDb, false);
    return entry.gain;
  }

  private clampOutputChannels(n: number): number {
    // A genuinely mono hardware destination keeps 1 channel; everything else is at least stereo.
    let monoHardware = false;
    try {
      monoHardware = this.ctx?.destination.maxChannelCount === 1;
    } catch (_) {}
    const floor = monoHardware ? 1 : 2;
    return Math.min(MAX_DISCRETE_CHANNELS, Math.max(floor, Math.floor(n) || 2));
  }

  /** Configure the destination once for discrete multi-channel output and record the usable channel count. */
  private configureDestination(ctx: AudioContext): void {
    try {
      const dest = ctx.destination;
      const target = this.clampOutputChannels(dest.maxChannelCount || 2);
      dest.channelCountMode = 'explicit';
      // Mono hardware must downmix stereo ('speakers'); 'discrete' would silently drop the right channel.
      dest.channelInterpretation = target === 1 ? 'speakers' : 'discrete';
      dest.channelCount = target;
    } catch (_) {}
    let count = 2;
    try {
      count = this.clampOutputChannels(ctx.destination.channelCount || 2);
    } catch (_) {}
    this.outputChannelCount = count;
  }

  /** analyser -> masterSplitter -> (ch 0,1) outputMerger -> outputGate -> destination, with a stereo fallback. */
  private buildOutputStage(ctx: AudioContext, source: AudioNode): void {
    const gate = ctx.createGain();
    gate.gain.value = this.audioOutputMode === 'off' ? 0 : 1;
    this.outputGate = gate;
    if (this.outputChannelCount === 1) {
      // Mono hardware: let the destination's 'speakers' downmix fold stereo to mono (keeps the right channel).
      this.masterSplitter = null;
      this.outputMerger = null;
      source.connect(gate);
      gate.connect(ctx.destination);
      return;
    }
    try {
      const splitter = ctx.createChannelSplitter(2);
      const merger = ctx.createChannelMerger(this.outputChannelCount);
      source.connect(splitter);
      splitter.connect(merger, 0, 0);
      splitter.connect(merger, 1, 1);
      merger.connect(gate);
      this.masterSplitter = splitter;
      this.outputMerger = merger;
    } catch (_) {
      try {
        source.disconnect();
      } catch (_) {}
      this.masterSplitter = null;
      this.outputMerger = null;
      source.connect(gate);
    }
    gate.connect(ctx.destination);
  }

  private applyOutputGate(): void {
    if (!this.ctx || !this.outputGate) return;
    const target = this.audioOutputMode === 'off' ? 0 : 1;
    this.outputGate.gain.setTargetAtTime(target, this.ctx.currentTime, 0.01);
  }

  private teardownTrackTaps(trackId: string): void {
    const entry = this.timelineTrackBuses.get(trackId);
    const state = this.trackOutputs.get(trackId);
    if (!state) return;
    if (state.monoSum) {
      try {
        (entry ? this.timelineTrackTail(entry) : undefined)?.disconnect(state.monoSum);
      } catch (_) {}
      try {
        state.monoSum.disconnect();
      } catch (_) {}
      state.monoSum = undefined;
    }
    if (state.splitter) {
      try {
        (entry ? this.timelineTrackTail(entry) : undefined)?.disconnect(state.splitter);
      } catch (_) {}
      try {
        state.splitter.disconnect();
      } catch (_) {}
      state.splitter = undefined;
    }
    state.connectedChannels = [];
    state.appliedKey = undefined;
  }

  /**
   * Idempotently (re)build one track's hardware routing. Only this track's own tap nodes and its
   * `tail -> bus` edge are touched, so other tracks and the Main mix are never disturbed.
   */
  private applyTrackOutputRoute(trackId: string): void {
    const ctx = this.ctx;
    const entry = this.timelineTrackBuses.get(trackId);
    if (!ctx || !entry) return;
    let state = this.trackOutputs.get(trackId);
    if (!state) {
      state = { route: 'main', removeFromMain: false, connectedChannels: [] };
      this.trackOutputs.set(trackId, state);
    }
    const mode = this.audioOutputMode;
    const bus = entry.target === 'drum' ? this.drumBus : this.synthBus;
    const merger = this.outputMerger;
    const fits =
      mode === 'main-and-tracks' &&
      !!merger &&
      state.route !== 'main' &&
      isRouteAvailableForChannelCount(state.route, this.outputChannelCount);
    // Never drop a track from Main unless its direct out is actually reachable on this hardware.
    const detachMain = fits && state.removeFromMain;
    const key = `${mode}|${fits ? state.route : 'main'}|${detachMain}|${this.outputChannelCount}|${entry.target}|${!!merger}`;
    if (state.appliedKey === key) return;

    this.applyOutputGate();
    this.teardownTrackTaps(trackId);

    const tail = this.timelineTrackTail(entry);
    if (fits && merger) {
      const parsed = /^(mono|stereo)-(\d+)(?:-(\d+))?$/.exec(state.route);
      if (parsed?.[1] === 'mono') {
        const ch = Number(parsed[2]);
        const monoSum = ctx.createGain();
        monoSum.channelCount = 1;
        monoSum.channelCountMode = 'explicit';
        monoSum.channelInterpretation = 'speakers';
        // Tap post-fader / post-pan (same as stereo outs) and fold to mono.
        tail.connect(monoSum);
        monoSum.connect(merger, 0, ch - 1);
        state.monoSum = monoSum;
        state.connectedChannels = [ch];
      } else if (parsed?.[1] === 'stereo') {
        const left = Number(parsed[2]);
        const right = Number(parsed[3]);
        const splitter = ctx.createChannelSplitter(2);
        // Tap post-fader / post-pan.
        tail.connect(splitter);
        splitter.connect(merger, 0, left - 1);
        splitter.connect(merger, 1, right - 1);
        state.splitter = splitter;
        state.connectedChannels = [left, right];
      }
    }

    if (bus) {
      if (detachMain) {
        try {
          tail.disconnect(bus);
        } catch (_) {}
      } else {
        tail.connect(bus); // duplicate connections are a no-op, so this is safe when already connected
      }
    }
    state.appliedKey = key;
  }

  private reapplyAllTrackRoutes(): void {
    for (const trackId of this.timelineTrackBuses.keys()) this.applyTrackOutputRoute(trackId);
  }

  /** Disconnect and forget channel strips for tracks that no longer exist. */
  public cleanupRemovedTimelineTrackBuses(activeTrackIds: Set<string>): void {
    for (const [trackId, entry] of [...this.timelineTrackBuses]) {
      if (activeTrackIds.has(trackId)) continue;
      this.teardownTrackTaps(trackId);
      this.disposePadFxInsertFor(entry.gain);
      try {
        entry.gain.disconnect();
      } catch (_) {}
      for (const node of [entry.eq.low, entry.eq.mid, entry.eq.high]) {
        try {
          node.disconnect();
        } catch (_) {}
      }
      try {
        entry.panner?.disconnect();
      } catch (_) {}
      this.timelineTrackBuses.delete(trackId);
      this.trackOutputs.delete(trackId);
      const removedChain = this.trackInserts.get(trackId);
      if (removedChain) {
        removedChain.dispose();
        this.trackInserts.delete(trackId);
      }
      this.trackInsertSlots.delete(trackId);
      this.removeWamInstrument(`timeline:${trackId}`);
    }
    for (const trackId of [...this.trackOutputs.keys()]) {
      if (!activeTrackIds.has(trackId) && !this.timelineTrackBuses.has(trackId)) this.trackOutputs.delete(trackId);
    }
  }

  public getMaxOutputChannels(): number {
    return this.outputChannelCount;
  }

  public getAudioOutputMode(): AudioOutputMode {
    return this.audioOutputMode;
  }

  public setAudioOutputMode(mode: AudioOutputMode): void {
    if (!isValidAudioOutputMode(mode)) return;
    this.audioOutputMode = mode;
    this.applyOutputGate();
    this.reapplyAllTrackRoutes();
  }

  public async enumerateAudioOutputs(): Promise<{ deviceId: string; label: string }[]> {
    try {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return [];
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices
        .filter((d) => d.kind === 'audiooutput')
        .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Output ${i + 1}` }));
    } catch (_) {
      return [];
    }
  }

  /** Re-read the destination's channel capacity; rebuild the merger if it changed and re-apply every route. */
  private refreshOutputChannelCount(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const previous = this.outputChannelCount;
    this.configureDestination(ctx);
    if (this.outputChannelCount !== previous) this.rebuildOutputMerger(ctx);
    this.reapplyAllTrackRoutes();
  }

  private rebuildOutputMerger(ctx: AudioContext): void {
    const gate = this.outputGate;
    const source = this.analyser;
    if (!gate || !source) return;
    for (const trackId of this.trackOutputs.keys()) this.teardownTrackTaps(trackId);
    // Unhook whatever currently feeds the gate (splitter/merger path, or the direct mono/fallback path).
    if (this.masterSplitter) {
      try {
        source.disconnect(this.masterSplitter);
      } catch (_) {}
      try {
        this.masterSplitter.disconnect();
      } catch (_) {}
    } else {
      try {
        source.disconnect(gate);
      } catch (_) {}
    }
    try {
      this.outputMerger?.disconnect();
    } catch (_) {}
    this.masterSplitter = null;
    this.outputMerger = null;

    if (this.outputChannelCount === 1) {
      source.connect(gate);
      return;
    }
    try {
      const splitter = ctx.createChannelSplitter(2);
      const merger = ctx.createChannelMerger(this.outputChannelCount);
      source.connect(splitter);
      splitter.connect(merger, 0, 0);
      splitter.connect(merger, 1, 1);
      merger.connect(gate);
      this.masterSplitter = splitter;
      this.outputMerger = merger;
    } catch (_) {
      try {
        source.connect(gate);
      } catch (_) {}
    }
  }

  /** Switch the audio sink. Concurrent calls are serialized and the last one wins. */
  public setOutputDevice(deviceId: string): Promise<{ ok: boolean; reason?: string; maxChannels: number }> {
    const token = ++this.outputDeviceToken;
    const run = async (): Promise<{ ok: boolean; reason?: string; maxChannels: number }> => {
      if (token !== this.outputDeviceToken) {
        return { ok: false, reason: 'superseded by a newer output device request', maxChannels: this.outputChannelCount };
      }
      const ctx = this.ctx as (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | null;
      if (!ctx) return { ok: false, reason: 'audio engine not initialized', maxChannels: this.outputChannelCount };
      if (typeof ctx.setSinkId !== 'function') {
        return { ok: false, reason: 'output device selection is not supported in this browser', maxChannels: this.outputChannelCount };
      }
      try {
        await ctx.setSinkId(deviceId);
      } catch (err) {
        return {
          ok: false,
          reason: err instanceof Error ? err.message : 'failed to switch output device',
          maxChannels: this.outputChannelCount,
        };
      }
      this.refreshOutputChannelCount();
      return { ok: true, maxChannels: this.outputChannelCount };
    };
    const result = this.outputDeviceChain.then(run, run);
    this.outputDeviceChain = result.catch(() => undefined);
    return result;
  }

  /**
   * Real-time update for per-track volume, pan, mute, and solo across all multitrack timeline channels.
   * Immediately updates sustaining notes without restarting playback.
   */
  public syncTimelineTrackMix(
    tracks: Iterable<{
      trackId: string;
      gain: number;
      pan: number;
      audible: boolean;
      isDrum: boolean;
      outputRoute?: TrackOutputRoute;
      routeRemoveFromMain?: boolean;
      /** 3-band EQ gains in dB (-12..+12); undefined = flat. */
      eqLowDb?: number;
      eqMidDb?: number;
      eqHighDb?: number;
    }>
  ): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const t of tracks) {
      const prev = this.trackOutputs.get(t.trackId);
      this.trackOutputs.set(t.trackId, {
        route: parseTrackOutputRoute(t.outputRoute),
        removeFromMain: t.routeRemoveFromMain === true,
        connectedChannels: prev?.connectedChannels ?? [],
        splitter: prev?.splitter,
        monoSum: prev?.monoSum,
        appliedKey: prev?.appliedKey,
      });
      const entry = this.timelineTrackBuses.get(t.trackId);
      const effectiveGain = t.audible ? Math.max(0, Math.min(1.4, t.gain)) : 0;
      const clampedPan = Math.max(-1, Math.min(1, t.pan));
      if (entry) {
        entry.gain.gain.setTargetAtTime(effectiveGain, now, 0.015);
        if (entry.panner) {
          entry.panner.pan.setTargetAtTime(clampedPan, now, 0.015);
        }
        this.applyTimelineTrackEq(entry, t, false);
      } else {
        this.getOrCreateTimelineTrackBus(t.trackId, t.isDrum, effectiveGain, clampedPan, t);
      }
      this.applyTrackOutputRoute(t.trackId);
    }
  }

  /**
   * Schedule one note from the Multitrack Timeline through its track's dedicated Gain + Pan bus,
   * preserving Harmony Lab instruments, MPC Synth, and MPC Drum Kits.
   */
  public scheduleTimelineNote(params: {
    trackId: string;
    instrument: InstrumentId | 'synth' | 'kit';
    instrumentPluginId?: string;
    isDrum: boolean;
    midi: number;
    when: number;
    durationSec: number;
    velocity: number;
    trackGain: number;
    trackPan: number;
    pad?: PadConfig | null;
    voiceId?: string;
    /** Global pad lookup so kit hits resolve cross-bank links and external `sourcePadId` layers like live hits. */
    padLookup?: (padId: string) => PadConfig | undefined;
  }): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;

    const trackDest = this.getOrCreateTimelineTrackBus(
      params.trackId,
      params.isDrum,
      params.trackGain,
      params.trackPan
    );
    if (!trackDest) return;

    const startAt = Math.max(ctx.currentTime, params.when);
    const gateSec = Math.max(0.03, params.durationSec);
    const vel = Math.max(0.02, Math.min(1.2, params.velocity));

    if (params.instrumentPluginId) {
      this.scheduleWamInstrumentNote(
        `timeline:${params.trackId}`,
        params.instrumentPluginId,
        params.midi,
        Math.min(1, vel),
        startAt,
        gateSec,
        { trackId: params.trackId },
        params.isDrum ? 9 : 0,
      );
      return;
    }

    if (params.instrument === 'kit') {
      if (params.pad && !params.pad.muted) {
        this.triggerPadImmediate(params.pad, vel, {
          when: startAt,
          destinationOverride: trackDest,
          padLookup: params.padLookup,
        });
        return;
      }
      // Fallback to built-in MPC 808 Harmony drum synthesis when no pad is mapped
      for (const voice of this.harmonyVoices) {
        if (voice.endTime <= ctx.currentTime) this.harmonyVoices.delete(voice);
      }
      this.harmonyVoices.add(playNote(ctx, trackDest, 'kitMpc808', params.midi, startAt, gateSec, vel));
      return;
    }

    if (params.instrument === 'synth') {
      const noteName = midiNumberToNoteName(params.midi);
      this.scheduleSynthNote(
        noteName,
        vel * 0.72,
        startAt,
        gateSec,
        params.voiceId ?? `tl:${params.trackId}`,
        trackDest
      );
      return;
    }

    // Harmony Lab melodic instrument or drum kit routed directly into the track's Gain + Pan bus
    for (const voice of this.harmonyVoices) {
      if (voice.endTime <= ctx.currentTime) this.harmonyVoices.delete(voice);
    }
    this.harmonyVoices.add(playNote(ctx, trackDest, params.instrument, params.midi, startAt, gateSec, vel));
  }

  /**
   * Read planar Float32Array PCM channels for a stored timeline audio asset (for
   * transient detection, WSOLA stretch, and Render & Freeze).
   */
  public getTimelineAudioPcm(assetId: string): { sampleRate: number; channels: Float32Array[] } | null {
    const buffer = this.timelineAudioBuffers.get(assetId);
    if (buffer) {
      const channels: Float32Array[] = [];
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        channels.push(buffer.getChannelData(c).slice());
      }
      return { sampleRate: buffer.sampleRate, channels };
    }
    const pending = this.pendingTimelinePcm.get(assetId);
    if (pending) {
      return {
        sampleRate: pending.sampleRate,
        channels: pending.channels.map((ch) => ch.slice()),
      };
    }
    return null;
  }

  /**
   * Schedule an Audio Track comp or loop-warped slice on the Web Audio clock, routed through
   * the track's Gain + StereoPanner bus with non-destructive fade-in/out & playbackRate support.
   */
  public scheduleTimelineAudioSlice(params: {
    trackId: string;
    audioAssetId: string;
    when: number;
    audioOffsetSec: number;
    playDurationSec: number;
    clipGain: number;
    trackGain: number;
    trackPan: number;
    playbackRate?: number;
    fadeInSec?: number;
    fadeOutSec?: number;
  }): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const buffer = this.getTimelineAudioBuffer(params.audioAssetId);
    if (!buffer || buffer.duration <= 0.01) return;

    const rate = Math.max(0.25, Math.min(4.0, params.playbackRate ?? 1.0));
    const offset = Math.max(0, params.audioOffsetSec);
    if (offset >= buffer.duration - 0.01) return;
    const maxRealDurFromBuffer = (buffer.duration - offset) / rate;
    const dur = Math.min(Math.max(0.02, params.playDurationSec), maxRealDurFromBuffer);
    if (dur < 0.015) return;

    const trackDest = this.getOrCreateTimelineTrackBus(
      params.trackId,
      false,
      params.trackGain,
      params.trackPan
    );
    if (!trackDest) return;

    const startAt = Math.max(ctx.currentTime, params.when);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.setValueAtTime(rate, startAt);

    const env = ctx.createGain();
    const targetGain = Math.max(0, Math.min(1.5, params.clipGain));
    const fadeIn = Math.min(Math.max(0.004, params.fadeInSec ?? 0.006), dur * 0.45);
    const fadeOut = Math.min(Math.max(0.004, params.fadeOutSec ?? 0.006), dur * 0.45);
    env.gain.setValueAtTime(0.0001, startAt);
    env.gain.linearRampToValueAtTime(targetGain, startAt + fadeIn);
    env.gain.setValueAtTime(targetGain, startAt + Math.max(fadeIn, dur - fadeOut));
    env.gain.linearRampToValueAtTime(0.0001, startAt + dur);

    src.connect(env);
    env.connect(trackDest);

    const handle = { source: src, gain: env };
    this.activeTimelineAudioSources.add(handle);
    src.onended = () => {
      this.activeTimelineAudioSources.delete(handle);
      try {
        src.disconnect();
        env.disconnect();
      } catch (_) {}
    };

    try {
      src.start(startAt, offset);
      src.stop(startAt + dur + 0.015);
    } catch (_) {
      this.activeTimelineAudioSources.delete(handle);
    }
  }

  /** Play the original Harmony Lab instrument on the same bus used by its preview. */
  public scheduleHarmonyNote(
    instrument: InstrumentId, midi: number, when: number, gate: number, velocity: number, drums = false
  ): void {
    const ctx = this.ctx;
    const bus = drums ? this.drumBus : this.synthBus;
    if (!ctx || !bus) return;
    for (const voice of this.harmonyVoices) {
      if (voice.endTime <= ctx.currentTime) this.harmonyVoices.delete(voice);
    }
    this.harmonyVoices.add(playNote(ctx, bus, instrument, midi, Math.max(when, ctx.currentTime), gate, velocity));
  }

  /**
   * Sequencer note with a known start and length, both on the audio clock, so chords,
   * arps and synth steps stay in time however busy the page is. A new note with the same
   * note name and voiceId cuts the previous one at its own start time.
   */
  public scheduleSynthNote(
    noteName: string,
    velocity: number,
    when: number,
    durationSec: number,
    voiceId?: string,
    destinationOverride?: AudioNode,
    patchOverride?: SynthPatch,
    /** Slide into this note from the given note (glide / portamento). */
    glideFromNote?: string
  ): void {
    if (this.htmlAudioFallback || !this.ctx || this.ctx.state !== 'running') {
      this.triggerSynthNoteOn(noteName, velocity, voiceId);
      window.setTimeout(() => this.releaseSynthNote(noteName, false, voiceId), durationSec * 1000);
      return;
    }
    const startAt = Math.max(this.ctx.currentTime, when);
    const key = synthVoiceKey(noteName, voiceId);

    const previous = this.scheduledSynthByKey.get(key);
    if (previous && previous.endAt > startAt) {
      this.endScheduledVoice(previous, startAt, 0.02);
    }

    // Polyphony guard: fade the oldest overlapping scheduled voices
    const live = Array.from(this.scheduledSynthVoices).filter((v) => v.endAt > startAt);
    if (live.length >= MAX_SCHEDULED_SYNTH_VOICES) {
      live
        .sort((a, b) => a.startAt - b.startAt)
        .slice(0, live.length - (MAX_SCHEDULED_SYNTH_VOICES - 1))
        .forEach((v) => this.endScheduledVoice(v, startAt, 0.02));
    }

    const voice = this.buildSynthVoice(noteName, velocity, startAt, destinationOverride, patchOverride);
    if (!voice) return;
    if (glideFromNote) {
      const ratio = noteNameToFreq(glideFromNote) / noteNameToFreq(noteName);
      const target = voice.baseFreq * semitonesToPlaybackRate(this.pitchBendSemitones);
      const glideEnd = startAt + Math.min(0.12, Math.max(0.02, durationSec * 0.5));
      for (const osc of voice.oscillators) {
        osc.frequency.cancelScheduledValues(startAt);
        osc.frequency.setValueAtTime(target * ratio, startAt);
        osc.frequency.exponentialRampToValueAtTime(target, glideEnd);
      }
    }
    const scheduled: ScheduledSynthVoice = { ...voice, voiceId, startAt, endAt: Infinity };
    this.scheduledSynthVoices.add(scheduled);
    this.scheduledSynthByKey.set(key, scheduled);
    voice.oscillators[0].onended = () => {
      this.scheduledSynthVoices.delete(scheduled);
      if (this.scheduledSynthByKey.get(key) === scheduled) this.scheduledSynthByKey.delete(key);
      try {
        voice.filter.disconnect();
        voice.ampGain.disconnect();
      } catch (_) {}
    };
    const releaseSec = Math.max(0.04, (patchOverride ?? this.patch).envelope.release);
    this.endScheduledVoice(scheduled, startAt + Math.max(0.02, durationSec), releaseSec);
  }

  /** Ends every scheduled note of one voice group (e.g. one chord track) at audio time `at`. */
  public cutScheduledVoiceGroup(voiceId: string, at: number): void {
    for (const v of this.scheduledSynthVoices) {
      if (v.voiceId === voiceId && v.startAt < at && v.endAt > at) {
        this.endScheduledVoice(v, at, 0.03);
      }
    }
  }

  private endScheduledVoice(voice: ScheduledSynthVoice, at: number, releaseSec: number): void {
    if (at >= voice.endAt) return;
    voice.endAt = at;
    fadeOutAt(voice.ampGain.gain, at, releaseSec);
    const stopAt = at + releaseSec + 0.05;
    voice.oscillators.forEach((osc) => {
      try {
        osc.stop(stopAt);
      } catch (_) {}
    });
  }

  /** Silences every scheduled sequencer note, including ones that have not started yet. */
  public cancelScheduledNotes(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const voice of this.harmonyVoices) voice.stop(now);
    this.harmonyVoices.clear();
    this.allNotesOffWamInstruments();
    for (const active of Array.from(this.activeTimelineAudioSources)) {
      try {
        active.gain.gain.cancelScheduledValues(0);
        active.gain.gain.setTargetAtTime(0, now, 0.01);
        active.source.stop(now + 0.025);
      } catch (_) {}
    }
    this.activeTimelineAudioSources.clear();
    for (const v of Array.from(this.scheduledSynthVoices)) {
      if (v.startAt > now) {
        v.endAt = now;
        try {
          v.ampGain.gain.cancelScheduledValues(0);
          v.ampGain.gain.setValueAtTime(0, now);
        } catch (_) {}
        v.oscillators.forEach((osc) => {
          try {
            osc.stop(now);
          } catch (_) {}
        });
      } else {
        this.endScheduledVoice(v, now, 0.03);
      }
    }
    for (const [voice, meta] of Array.from(this.scheduledKeygroupVoices)) {
      try {
        if (meta.startAt > now) {
          voice.gain.gain.cancelScheduledValues(0);
          voice.gain.gain.setValueAtTime(0, now);
          voice.source.stop(now);
        } else {
          fadeOutAt(voice.gain.gain, now, 0.03);
          voice.source.stop(now + 0.04);
        }
      } catch (_) {}
      this.activePadVoices.delete(voice);
    }
    this.scheduledKeygroupVoices.clear();
    for (const active of Array.from(this.activePadVoices)) {
      if (active.startAt !== undefined && active.startAt > now) {
        try {
          active.gain.gain.cancelScheduledValues(0);
          active.gain.gain.setValueAtTime(0, now);
          active.source.stop(now);
        } catch (_) {}
        this.activePadVoices.delete(active);
      }
    }
  }

  public releaseSynthNote(noteName: string, immediate = false, voiceId?: string): void {
    const voiceKey = synthVoiceKey(noteName, voiceId);
    const voice = this.synthVoices.get(voiceKey);
    if (!voice || !this.ctx) return;
    this.synthVoices.delete(voiceKey);

    const now = this.ctx.currentTime;
    const releaseSec = immediate ? 0.025 : Math.max(0.04, this.patch.envelope.release);
    try {
      voice.ampGain.gain.cancelScheduledValues(now);
      voice.ampGain.gain.setValueAtTime(Math.max(0.0001, voice.ampGain.gain.value), now);
      voice.ampGain.gain.exponentialRampToValueAtTime(0.0001, now + releaseSec);
      const stopAt = now + releaseSec + 0.04;
      voice.oscillators.forEach((osc) => {
        try {
          osc.stop(stopAt);
        } catch (_) {}
      });
      setTimeout(() => {
        try {
          voice.filter.disconnect();
          voice.ampGain.disconnect();
        } catch (_) {}
      }, Math.ceil((releaseSec + 0.1) * 1000));
    } catch (_) {}
  }

  public startAumDrone(): void {
    if (!this.init() || !this.ctx || !this.fxInputBus) return;
    this.stopAumDrone(true);

    const now = this.ctx.currentTime;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, now);
    filter.Q.setValueAtTime(2.6, now);

    const lfo = this.ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(0.16, now);
    const lfoDepth = this.ctx.createGain();
    lfoDepth.gain.setValueAtTime(210, now);
    lfo.connect(lfoDepth);
    lfoDepth.connect(filter.frequency);
    lfo.start(now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.3, now + 1.8);

    filter.connect(gain);
    gain.connect(this.fxInputBus);

    const partials: { freq: number; type: OscillatorType; detune: number }[] = [
      { freq: 73.42, type: 'sawtooth', detune: -5 },
      { freq: 110.0, type: 'triangle', detune: 4 },
      { freq: 146.83, type: 'sawtooth', detune: 6 },
      { freq: 220.0, type: 'sine', detune: -3 },
      { freq: 293.66, type: 'sine', detune: 2 },
    ];

    const oscs = partials.map((p) => {
      const osc = this.ctx!.createOscillator();
      osc.type = p.type;
      osc.frequency.setValueAtTime(p.freq, now);
      osc.detune.setValueAtTime(p.detune, now);
      osc.connect(filter);
      osc.start(now);
      return osc;
    });

    this.aumDrone = { oscs, lfo, filter, gain };
  }

  public stopAumDrone(immediate = false): void {
    if (!this.aumDrone || !this.ctx) {
      this.aumDrone = null;
      return;
    }
    const nodes = this.aumDrone;
    this.aumDrone = null;
    const now = this.ctx.currentTime;
    const fade = immediate ? 0.05 : 0.6;
    try {
      nodes.gain.gain.cancelScheduledValues(now);
      nodes.gain.gain.setValueAtTime(Math.max(0.0001, nodes.gain.gain.value), now);
      nodes.gain.gain.exponentialRampToValueAtTime(0.0001, now + fade);
      const stopAt = now + fade + 0.05;
      nodes.oscs.forEach((o) => {
        try {
          o.stop(stopAt);
        } catch (_) {}
      });
      try {
        nodes.lfo.stop(stopAt);
      } catch (_) {}
    } catch (_) {}
  }

  public stopAll(): void {
    this.cancelScheduledNotes();
    this.layerCycleMap.clear();
    for (const note of Array.from(this.synthVoices.keys())) {
      this.releaseSynthNote(note, true);
    }
    for (const note of Array.from(this.keygroupVoices.keys())) {
      this.releaseKeygroupNote(note);
    }
    this.allNotesOffWamInstruments();
    if (this.ctx) {
      const now = this.ctx.currentTime;
      for (const active of Array.from(this.activePadVoices)) {
        try {
          active.source.stop(now + 0.01);
        } catch (_) {}
      }
      this.activePadVoices.clear();
    }
    this.stopAllLoopingPads();
    this.loopingPadVoices.clear();
    this.stopAllCircleLoops();
    this.stopAumDrone(true);
    this.resetSidechainPumpGains();
  }

  // -------------------------
  // SIDECHAIN PUMP (4/4 quarter-note duck on loop / synth buses)
  // -------------------------
  private cancelAndRestoreGain(node: GainNode | null): void {
    if (!node || !this.ctx) return;
    const now = this.ctx.currentTime;
    try {
      node.gain.cancelScheduledValues(now);
      node.gain.setValueAtTime(1, now);
    } catch (_) {}
  }

  /** Cancels any scheduled duck automation and returns both pump stages to unity. */
  private resetSidechainPumpGains(): void {
    this.cancelAndRestoreGain(this.loopPumpGain);
    this.cancelAndRestoreGain(this.synthPumpGain);
    this.pumpScheduledTo = 0;
    this.pumpGridKey = '';
  }

  /** Drops future duck automation and glides the param back to unity without a click. */
  private rampParamToUnity(param: AudioParam, now: number): void {
    try {
      if (typeof param.cancelAndHoldAtTime === 'function') {
        param.cancelAndHoldAtTime(now);
      } else {
        const held = param.value;
        param.cancelScheduledValues(now);
        param.setValueAtTime(Math.max(0.0001, held), now);
      }
      param.setTargetAtTime(1.0, now, 0.015);
    } catch (_) {}
  }

  private rampPumpGainsToUnity(now: number): void {
    if (this.loopPumpGain) this.rampParamToUnity(this.loopPumpGain.gain, now);
    if (this.synthPumpGain) this.rampParamToUnity(this.synthPumpGain.gain, now);
  }

  /** Smoothly releases both pump stages to unity and forgets the scheduled grid. */
  public clearSidechainPumpSchedule(): void {
    if (this.ctx) this.rampPumpGainsToUnity(this.ctx.currentTime);
    this.pumpScheduledTo = 0;
    this.pumpGridKey = '';
  }

  public setSidechainPump(depth: number, target: SidechainPumpTarget): void {
    this.pumpDepth = Number.isFinite(depth) ? Math.min(1, Math.max(0, depth)) : 0;
    this.pumpTarget = target;
    if (this.pumpDepth <= 0.001) {
      this.resetSidechainPumpGains();
      return;
    }
    // Wipe already-queued ducks so a depth / target change takes effect immediately; a 'loops'
    // target must also release the synth stage. The next schedule call re-queues from scratch.
    this.resetSidechainPumpGains();
  }

  /** Schedules quarter-note ducks for `[max(fromSec, already-scheduled), toSec)` on the active target bus(es). */
  public scheduleSidechainPump(fromSec: number, toSec: number, anchorSec: number, bpm: number): void {
    if (!this.ctx || this.pumpDepth <= 0.001) return;
    const nextKey = `${anchorSec.toFixed(4)}:${bpm.toFixed(2)}`;
    if (this.pumpGridKey !== nextKey) {
      // Anchor / BPM changed: drop ducks queued on the old grid and restart from `fromSec`.
      this.rampPumpGainsToUnity(fromSec);
      this.pumpGridKey = nextKey;
      this.pumpScheduledTo = fromSec;
    }
    const from = Math.max(fromSec, this.pumpScheduledTo);
    if (toSec <= from) return;
    const events = computePumpBeatEvents(from, toSec, anchorSec, bpm, this.pumpDepth);
    const targets: GainNode[] = [];
    if (this.loopPumpGain) targets.push(this.loopPumpGain);
    if (this.pumpTarget === 'loops-and-synth' && this.synthPumpGain) targets.push(this.synthPumpGain);
    for (const ev of events) {
      for (const node of targets) {
        try {
          node.gain.setValueAtTime(1, ev.beatTime);
          node.gain.linearRampToValueAtTime(ev.duckGain, ev.attackEnd);
          node.gain.exponentialRampToValueAtTime(1, ev.recoveryEnd);
        } catch (_) {}
      }
    }
    this.pumpScheduledTo = toSec;
  }

  // -------------------------
  // PERFORMANCE FX STRIP
  // -------------------------
  public getPerformFx(): PerformFxValues {
    return this.performFx ? this.performFx.getValues() : { ...EMPTY_PERFORM_FX, tapestop: 1 - this.tapeRate };
  }

  public setPerformFx(id: PerformFxId, value: number): void {
    this.init();
    if (!this.ctx || !this.performFx) return;
    const now = this.ctx.currentTime;
    this.performFx.set(id, value, now);
    if (id === 'tapestop') this.applyTapeStop(value, now);
    this.updatePerformGateTimer();
  }

  public resetPerformFx(): void {
    if (!this.ctx || !this.performFx) return;
    const now = this.ctx.currentTime;
    this.performFx.reset(now);
    this.applyTapeStop(0, now);
    this.updatePerformGateTimer();
  }

  /** Keeps the dub delay and the stutter/cutter gates in tempo. */
  public setTempo(bpm: number): void {
    this.tempoBpm = Math.max(40, Math.min(240, bpm));
    if (this.ctx && this.performFx) this.performFx.setTempo(this.tempoBpm, this.ctx.currentTime);
    if (this.ctx) {
      for (const insert of this.padFxInserts.values()) this.applyPadFxTempo(insert);
      this.masterInserts?.setTempo(this.tempoBpm);
      this.padInserts?.setTempo(this.tempoBpm);
      for (const chain of this.trackInserts.values()) chain.setTempo(this.tempoBpm);
    }
    if (this.ctx) {
      // Loops recorded at a known tempo keep following the project tempo
      const now = this.ctx.currentTime;
      for (const voices of this.loopingPadVoices.values()) {
        for (const voice of voices) {
          if (!voice.loopBpm || voice.pitchRate === undefined) continue;
          voice.baseRate = voice.pitchRate * this.loopTempoRatio(voice.loopBpm);
          try {
            voice.source.playbackRate.setTargetAtTime(voice.baseRate * this.tapeRate, Math.max(now, voice.startAt ?? 0), 0.02);
          } catch (_) {}
        }
      }
    }
  }

  /** Audio time of the transport's first step, so FX gates line up with the beat. */
  public setTransportAnchor(time: number): void {
    this.performFx?.setAnchor(time);
  }

  private applyTapeStop(amount: number, now: number): void {
    this.tapeRate = tapeStopRate(amount);
    // Slower glide down than up, like a real deck spinning down
    const tc = amount > 0 ? 0.12 : 0.04;
    for (const v of this.activePadVoices) {
      if (v.baseRate === undefined) continue;
      try {
        v.source.playbackRate.setTargetAtTime(v.baseRate * this.tapeRate, now, tc);
      } catch (_) {}
    }
    const tapeCents = this.tapeRate < 1 ? 1200 * Math.log2(this.tapeRate) : 0;
    for (const voice of [...this.synthVoices.values(), ...this.scheduledSynthVoices]) {
      voice.oscillators.forEach((osc, i) => {
        try {
          osc.detune.setTargetAtTime((voice.detunes?.[i] ?? 0) + tapeCents, now, tc);
        } catch (_) {}
      });
    }
  }

  private updatePerformGateTimer(): void {
    const needs = !!this.performFx?.needsGateScheduling();
    if (needs && this.performGateTimer === null) {
      const tick = () => {
        if (this.ctx && this.performFx) this.performFx.scheduleGates(this.ctx.currentTime + 0.12);
      };
      tick();
      this.performGateTimer = window.setInterval(tick, 25);
    } else if (!needs && this.performGateTimer !== null) {
      window.clearInterval(this.performGateTimer);
      this.performGateTimer = null;
    }
  }

  // -------------------------
  // MIXER LEVELS
  // -------------------------
  public setBusMix(params: {
    drumVolume?: number;
    synthVolume?: number;
    masterVolume?: number;
    drumMuted?: boolean;
    synthMuted?: boolean;
  }): void {
    if (params.drumVolume !== undefined) this.drumVolume = params.drumVolume;
    if (params.synthVolume !== undefined) this.synthVolume = params.synthVolume;
    if (params.masterVolume !== undefined) this.masterVolume = params.masterVolume;
    if (params.drumMuted !== undefined) this.drumMuted = params.drumMuted;
    if (params.synthMuted !== undefined) this.synthMuted = params.synthMuted;

    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.drumBus) {
      this.drumBus.gain.setTargetAtTime(this.drumMuted ? 0 : this.drumVolume, now, 0.02);
    }
    if (this.synthBus) {
      this.synthBus.gain.setTargetAtTime(this.synthMuted ? 0 : this.synthVolume, now, 0.02);
    }
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, now, 0.02);
    }
  }

  // -------------------------
  // MIC RECORDING & RESAMPLING INTO A PAD
  // -------------------------
  public async startRecordingToPad(
    source: 'mic' | 'resample' | 'system' | 'usb',
    options?: { deviceId?: string; onUnexpectedEnd?: () => void }
  ): Promise<void> {
    if (this.isPadRecordingActive()) {
      throw new Error('A pad recording is already in progress. Stop it first.');
    }
    this.init();
    if (!this.ctx) throw new Error('Audio engine not initialized');

    this.captureStarting = true;
    try {
      let recordStream: MediaStream;
      if (source === 'mic') {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Microphone recording is not supported in this browser.');
        }
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        this.captureSourceStream = stream;
        recordStream = stream;
      } else if (source === 'usb') {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
          throw new Error('USB audio input capture is not supported in this browser.');
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            ...(options?.deviceId ? { deviceId: { exact: options.deviceId } } : {}),
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: { ideal: 2 },
          },
        });
        this.captureSourceStream = stream;
        recordStream = stream;
      } else if (source === 'system') {
        if (typeof navigator === 'undefined' || typeof navigator.mediaDevices?.getDisplayMedia !== 'function') {
          throw new Error('System/tab audio capture requires a Chromium browser supporting screen audio sharing.');
        }
        // First async call in the chain so the click's user activation is preserved.
        const displayStream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
        this.captureSourceStream = displayStream;
        displayStream.getVideoTracks().forEach((t) => t.stop());
        const audioTracks = displayStream.getAudioTracks();
        if (audioTracks.length === 0) {
          throw new Error("No system/tab audio was shared. Enable 'Share audio' in the capture prompt.");
        }
        recordStream = new MediaStream(audioTracks);
        const endedTrack = audioTracks[0];
        const handler = () => {
          const cb = options?.onUnexpectedEnd;
          if (cb) cb();
          else this.cancelRecordingToPad();
        };
        endedTrack.addEventListener('ended', handler);
        this.captureEndedTrack = endedTrack;
        this.captureEndedHandler = handler;
      } else {
        if (typeof this.ctx.createMediaStreamDestination !== 'function' || !this.compressor) {
          throw new Error('Internal resampling is not supported in this browser.');
        }
        if (!this.resampleDest) {
          this.resampleDest = this.ctx.createMediaStreamDestination();
          this.compressor.connect(this.resampleDest);
        }
        recordStream = this.resampleDest.stream;
      }

      this.recordedChunks = [];
      try {
        const recorder = new MediaRecorder(recordStream);
        this.mediaRecorder = recorder;
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) this.recordedChunks.push(ev.data);
        };
        recorder.start();
      } catch (err) {
        this.mediaRecorder = null;
        throw err;
      }
    } catch (err) {
      this.releaseCaptureSource();
      throw err;
    } finally {
      this.captureStarting = false;
    }
  }

  /** Stops every track of the capture source (never the internal resample destination stream). */
  private releaseCaptureSource(): void {
    if (this.captureEndedTrack && this.captureEndedHandler) {
      this.captureEndedTrack.removeEventListener('ended', this.captureEndedHandler);
    }
    this.captureEndedTrack = null;
    this.captureEndedHandler = null;
    const src = this.captureSourceStream;
    this.captureSourceStream = null;
    if (src && src !== this.resampleDest?.stream) {
      src.getTracks().forEach((t) => t.stop());
    }
  }

  /** Aborts an in-progress pad recording without saving anything. Safe to call at any time. */
  public cancelRecordingToPad(): void {
    const recorder = this.mediaRecorder;
    this.mediaRecorder = null;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        /* recorder already stopped */
      }
    }
    this.recordedChunks = [];
    this.releaseCaptureSource();
  }

  /** True while a pad capture is starting (permission pending), recording, or finalizing/decoding. */
  public isPadRecordingActive(): boolean {
    return this.captureStarting || this.mediaRecorder !== null || this.captureFinalizing;
  }

  public async stopRecordingToPad(padId: string): Promise<AudioBuffer> {
    if (!this.mediaRecorder || !this.ctx) {
      throw new Error('No active recording session');
    }
    const ctx = this.ctx;
    const recorder = this.mediaRecorder;
    this.mediaRecorder = null;
    // Hold the capture lock until decoding completes so a new capture can't clobber this session's chunks.
    this.captureFinalizing = true;
    try {
      const snapshot = (): Blob =>
        new Blob(this.recordedChunks.slice(), { type: recorder.mimeType || 'audio/webm' });
      const blob = await new Promise<Blob>((resolve, reject) => {
        recorder.onstop = () => resolve(snapshot());
        try {
          if (recorder.state === 'inactive') {
            // Recorder already finalized itself (e.g. the shared track ended).
            recorder.onstop = null;
            resolve(snapshot());
            return;
          }
          recorder.stop();
        } catch (err) {
          reject(err);
        }
      });
      // Release mic/USB/system capture tracks early (the resample stream is never stopped).
      this.releaseCaptureSource();

      const arrayBuffer = await blob.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrayBuffer);
      this.padBuffers.set(padId, decoded);
      return decoded;
    } finally {
      this.releaseCaptureSource();
      this.captureFinalizing = false;
    }
  }

  // -------------------------
  // PR #12 — AUDIO TRACK MICROPHONE INPUT, MONITORING (OFF BY DEFAULT) & RECORDING
  // -------------------------

  public async enumerateAudioInputs(): Promise<{
    devices: { deviceId: string; label: string }[];
    permission: 'prompt' | 'granted' | 'denied' | 'unsupported';
  }> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return { devices: [], permission: 'unsupported' };
    }
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const inputs = list
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label?.trim() || `Audio Input ${idx + 1}`,
        }));
      const hasLabels = list.some((d) => d.kind === 'audioinput' && d.label.trim().length > 0);
      return {
        devices: inputs,
        permission: hasLabels ? 'granted' : 'prompt',
      };
    } catch {
      return { devices: [], permission: 'denied' };
    }
  }

  public async requestMicrophoneAccess(deviceId?: string): Promise<
    | { ok: true; devices: { deviceId: string; label: string }[]; permission: 'granted' }
    | { ok: false; permission: 'denied' | 'unsupported'; reason: string }
  > {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return {
        ok: false,
        permission: 'unsupported',
        reason: 'Microphone access is unavailable in this browser; sequencing and audio import remain fully active.',
      };
    }
    try {
      const constraints: MediaStreamConstraints = {
        audio: deviceId ? { deviceId: { ideal: deviceId } } : true,
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      stream.getTracks().forEach((t) => t.stop());
      const enumerated = await this.enumerateAudioInputs();
      return { ok: true, devices: enumerated.devices, permission: 'granted' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isDenied =
        /denied|notallowed|permission|notfound|requested device not found/i.test(msg);
      return {
        ok: false,
        permission: isDenied ? 'denied' : 'unsupported',
        reason: isDenied
          ? 'Microphone permission denied or no mic detected — sequencing, MIDI, and existing audio playback remain fully functional.'
          : `Microphone unavailable (${msg}) — sequencing remains fully functional.`,
      };
    }
  }

  public isTimelineAudioRecording(): boolean {
    return this.timelineRecorder !== null;
  }

  /**
   * Starts recording microphone input for an Audio Track.
   * Monitoring defaults strictly to OFF (`monitor = false`) to prevent feedback loops.
   */
  public async startTimelineAudioRecording(options: {
    deviceId?: string;
    monitor?: boolean;
  } = {}): Promise<{ ok: true; startAudioTime: number } | { ok: false; permission: 'denied' | 'unsupported'; reason: string }> {
    this.init();
    if (!this.ctx) {
      return { ok: false, permission: 'unsupported', reason: 'Audio engine could not be initialized.' };
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      return {
        ok: false,
        permission: 'unsupported',
        reason: 'Live microphone recording is unsupported in this browser; sequencing remains functional.',
      };
    }
    if (this.timelineRecorder) {
      this.cancelTimelineAudioRecording();
    }

    let stream: MediaStream;
    try {
      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        ...(options.deviceId ? { deviceId: { ideal: options.deviceId } } : {}),
      };
      stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        permission: 'denied',
        reason: `Microphone access denied or unavailable (${msg}). Sequencing and MIDI remain functional.`,
      };
    }

    this.timelineRecordStream = stream;
    try {
      const src = this.ctx.createMediaStreamSource(stream);
      const analyser = this.ctx.createAnalyser();
      analyser.fftSize = 256;
      const monGain = this.ctx.createGain();
      // Monitoring OFF by default unless explicitly opted in
      monGain.gain.setValueAtTime(options.monitor === true ? 0.85 : 0, this.ctx.currentTime);
      src.connect(analyser);
      src.connect(monGain);
      if (this.masterGain) {
        monGain.connect(this.masterGain);
      }
      this.timelineInputSourceNode = src;
      this.timelineInputAnalyser = analyser;
      this.timelineInputMeterBuf = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
      this.timelineMonitorGain = monGain;
    } catch {
      // Non-fatal if browser restricts MediaStreamSource routing
    }

    this.timelineRecordChunks = [];
    const recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) this.timelineRecordChunks.push(ev.data);
    };
    this.timelineRecorder = recorder;
    this.timelineRecordStartAudioTime = this.ctx.currentTime;
    recorder.start(100);
    return { ok: true, startAudioTime: this.timelineRecordStartAudioTime };
  }

  public setTimelineAudioMonitor(enabled: boolean): void {
    if (!this.ctx || !this.timelineMonitorGain) return;
    this.timelineMonitorGain.gain.setTargetAtTime(enabled ? 0.85 : 0, this.ctx.currentTime, 0.015);
  }

  public getAudioInputMeterLevel(): number {
    if (!this.timelineInputAnalyser || !this.timelineInputMeterBuf) return 0;
    this.timelineInputAnalyser.getFloatTimeDomainData(this.timelineInputMeterBuf);
    let sum = 0;
    for (let i = 0; i < this.timelineInputMeterBuf.length; i++) {
      const v = this.timelineInputMeterBuf[i];
      sum += v * v;
    }
    return Math.min(1, Math.sqrt(sum / this.timelineInputMeterBuf.length) * 3.5);
  }

  private cleanupTimelineRecorderNodes(): void {
    try {
      this.timelineInputSourceNode?.disconnect();
      this.timelineInputAnalyser?.disconnect();
      this.timelineMonitorGain?.disconnect();
    } catch (_) {}
    this.timelineInputSourceNode = null;
    this.timelineInputAnalyser = null;
    this.timelineInputMeterBuf = null;
    this.timelineMonitorGain = null;
    if (this.timelineRecordStream) {
      this.timelineRecordStream.getTracks().forEach((t) => t.stop());
      this.timelineRecordStream = null;
    }
  }

  public cancelTimelineAudioRecording(): void {
    const rec = this.timelineRecorder;
    this.timelineRecorder = null;
    this.timelineRecordChunks = [];
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch (_) {}
    }
    this.cleanupTimelineRecorderNodes();
  }

  public async stopTimelineAudioRecording(): Promise<{
    audioBuffer: AudioBuffer;
    recordedSec: number;
    startAudioTime: number;
  } | null> {
    const rec = this.timelineRecorder;
    if (!rec || !this.ctx) {
      this.cleanupTimelineRecorderNodes();
      return null;
    }
    this.timelineRecorder = null;
    const startAudioTime = this.timelineRecordStartAudioTime;

    const blob = await new Promise<Blob>((resolve) => {
      rec.onstop = () => {
        const mime = rec.mimeType || 'audio/webm';
        resolve(new Blob(this.timelineRecordChunks, { type: mime }));
      };
      if (rec.state === 'inactive') {
        resolve(new Blob(this.timelineRecordChunks, { type: rec.mimeType || 'audio/webm' }));
      } else {
        rec.stop();
      }
    });

    this.timelineRecordChunks = [];
    this.cleanupTimelineRecorderNodes();
    if (blob.size === 0) return null;

    const arrayBuffer = await blob.arrayBuffer();
    const audioBuffer = await this.ctx.decodeAudioData(arrayBuffer);
    return {
      audioBuffer,
      recordedSec: audioBuffer.duration,
      startAudioTime,
    };
  }

  /**
   * Estimate round-trip recording latency from Web Audio hardware latency hints (clamped 15..200ms).
   */
  public measureAudioLatencyHintMs(): number {
    this.init();
    if (!this.ctx) return 45;
    const base = typeof this.ctx.baseLatency === 'number' && Number.isFinite(this.ctx.baseLatency) ? this.ctx.baseLatency : 0.012;
    const out = typeof this.ctx.outputLatency === 'number' && Number.isFinite(this.ctx.outputLatency) ? this.ctx.outputLatency : 0.02;
    // Include typical OS capture buffer overhead (~20ms) alongside Web Audio output latency
    const estMs = Math.round((base + out + 0.02) * 1000);
    return Math.max(15, Math.min(200, estMs));
  }

  // -------------------------
  // LIVE LOOP CAPTURE (sample-accurate PCM)
  // -------------------------
  /** Loads the capture AudioWorklet once per AudioContext (the Blob URL is revoked right after). */
  private ensureCaptureWorklet(ctx: AudioContext): Promise<void> {
    let loading = this.captureWorkletLoads.get(ctx);
    if (!loading) {
      const url = URL.createObjectURL(new Blob([CAPTURE_WORKLET_SOURCE], { type: 'application/javascript' }));
      loading = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
      this.captureWorkletLoads.set(ctx, loading);
      loading.catch(() => this.captureWorkletLoads.delete(ctx));
    }
    return loading;
  }

  private storeCaptureChunk(session: LiveLoopCaptureSession, frame: number, left: Float32Array, right: Float32Array): void {
    if (session.waitForInput && !session.inputTriggered) {
      const onset = findAudioInputOnsetIndex(left, right, session.inputThreshold);
      if (onset < 0) return;
      // Preserve ~1.5 ms pre-roll lookback so the initial attack transient is never clipped
      const sliceFrom = Math.max(0, onset - 64);
      session.inputTriggered = true;
      session.startFrame = frame + sliceFrom;
      session.nominalStartTime = session.startFrame / session.sampleRate;
      const slicedL = sliceFrom > 0 ? left.slice(sliceFrom) : left;
      const slicedR = sliceFrom > 0 ? right.slice(sliceFrom) : right;
      session.firstFrame = session.startFrame;
      session.chunksL.push(slicedL);
      session.chunksR.push(slicedR);
      session.capturedFrames += slicedL.length;
      session.onInputTriggered?.(session.nominalStartTime);
      return;
    }
    if (session.capturedFrames >= session.sampleRate * LIVE_LOOP_MAX_CAPTURE_SEC) return;
    if (session.firstFrame < 0) session.firstFrame = frame;
    session.chunksL.push(left);
    session.chunksR.push(right);
    session.capturedFrames += left.length;
  }

  private teardownLiveLoopCapture(session: LiveLoopCaptureSession): void {
    if (this.liveLoopCapture === session) this.liveLoopCapture = null;
    const node = session.node;
    try {
      if ('port' in node) {
        node.port.postMessage({ type: 'stop' });
        node.port.onmessage = null;
      } else {
        node.onaudioprocess = null;
      }
    } catch (_) {}
    try {
      session.tapNode?.disconnect(node);
    } catch (_) {}
    try {
      node.disconnect();
      session.sink.disconnect();
    } catch (_) {}
    try {
      session.inputSource?.disconnect();
    } catch (_) {}
    session.stream?.getTracks().forEach((track) => track.stop());
    for (const resolve of session.flushWaiters.splice(0)) resolve();
  }

  public isLiveLoopCaptureActive(): boolean {
    return this.liveLoopCapture !== null || this.liveLoopCapturePending;
  }

  /**
   * Begins capturing `source` as raw PCM. Frames are tagged with the context clock, so the loop
   * starts exactly at `startAtTime` (plus the input latency hint for 'mic' / 'usb'). If the start
   * time has already passed, the missing head is zero-padded when the capture is finished.
   * `actualStartAtTime` is the audio time of the first loop frame. Falls back to a
   * ScriptProcessorNode when AudioWorklet is unavailable (or its module fails to load).
   */
  public async startLiveLoopCapture(
    source: LiveLoopCaptureSource,
    options: {
      startAtTime: number;
      deviceId?: string;
      waitForInput?: boolean;
      inputThreshold?: number;
      onInputTriggered?: (actualStartTimeSec: number) => void;
    }
  ): Promise<{ actualStartAtTime: number }> {
    if (this.liveLoopCapture || this.liveLoopCapturePending) {
      throw new Error('A live loop capture is already in progress.');
    }
    this.init();
    const ctx = this.ctx;
    if (!ctx) throw new Error('Audio engine not initialized');
    const epoch = ++this.liveLoopCaptureEpoch;
    this.liveLoopCapturePending = true;
    let stream: MediaStream | null = null;
    let inputSource: MediaStreamAudioSourceNode | null = null;
    try {
      const external = source === 'mic' || source === 'usb';
      let tapNode: AudioNode | null;
      if (external) {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
          throw new Error('Microphone / USB capture is not supported in this browser.');
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: { ideal: 2 },
            ...(options.deviceId ? { deviceId: { exact: options.deviceId } } : {}),
          },
        });
        if (epoch !== this.liveLoopCaptureEpoch) throw new Error('Live loop capture was cancelled.');
        inputSource = ctx.createMediaStreamSource(stream);
        tapNode = inputSource;
      } else {
        tapNode =
          source === 'all'
            ? this.performanceCaptureBus
            : source === 'synth'
              ? this.synthMasterBus
              : this.drumBus;
      }
      if (!tapNode) throw new Error('Capture source is not available.');
      if (ctx.state !== 'running') await ctx.resume().catch(() => undefined);
      if (epoch !== this.liveLoopCaptureEpoch) throw new Error('Live loop capture was cancelled.');

      const sampleRate = ctx.sampleRate;
      const waitForInput = options.waitForInput === true;
      const latencyFrames = external && !waitForInput ? Math.round((this.measureAudioLatencyHintMs() / 1000) * sampleRate) : 0;
      const startFrame = waitForInput
        ? Math.max(0, Math.round(ctx.currentTime * sampleRate))
        : Math.max(0, Math.round(options.startAtTime * sampleRate) + latencyFrames);

      let workletNode: AudioWorkletNode | null = null;
      if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
        try {
          await this.ensureCaptureWorklet(ctx);
          workletNode = new AudioWorkletNode(ctx, CAPTURE_WORKLET_NAME, {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
            channelCount: 2,
            channelCountMode: 'explicit',
            channelInterpretation: 'speakers',
          });
        } catch (_) {
          workletNode = null; // module failed to load: fall back to the ScriptProcessor tap
        }
        if (epoch !== this.liveLoopCaptureEpoch) throw new Error('Live loop capture was cancelled.');
      }
      const spnNode = workletNode ? null : ctx.createScriptProcessor(2048, 2, 2);
      const node: AudioWorkletNode | ScriptProcessorNode = (workletNode ?? spnNode)!;
      const sink = ctx.createGain();
      sink.gain.value = 0; // keeps the capture node pulled by the graph without doubling the signal
      const session: LiveLoopCaptureSession = {
        source,
        nominalStartTime: options.startAtTime,
        startFrame,
        sampleRate,
        node,
        sink,
        inputSource,
        tapNode,
        stream,
        chunksL: [],
        chunksR: [],
        firstFrame: -1,
        capturedFrames: 0,
        flushWaiters: [],
        waitForInput,
        inputThreshold: options.inputThreshold ?? DEFAULT_INPUT_TRIGGER_THRESHOLD,
        inputTriggered: !waitForInput,
        onInputTriggered: options.onInputTriggered,
      };
      if (workletNode) {
        workletNode.port.onmessage = (ev: MessageEvent) => {
          const msg = ev.data as { type: string; frame?: number; left?: Float32Array; right?: Float32Array };
          if (msg.type === 'chunk' && msg.left && msg.right && typeof msg.frame === 'number') {
            this.storeCaptureChunk(session, msg.frame, msg.left, msg.right);
          } else if (msg.type === 'flushed') {
            for (const resolve of session.flushWaiters.splice(0)) resolve();
          }
        };
        workletNode.port.postMessage({ type: 'start', startFrame });
      } else if (spnNode) {
        let nextBlockFrame = -1;
        spnNode.onaudioprocess = (ev: AudioProcessingEvent) => {
          const n = ev.inputBuffer.length;
          // The first block's clock is estimated from its playback time; later blocks are contiguous
          if (nextBlockFrame < 0) nextBlockFrame = Math.round(ev.playbackTime * sampleRate) - n;
          const blockStart = nextBlockFrame;
          nextBlockFrame += n;
          if (blockStart + n <= startFrame) return;
          const from = Math.max(0, startFrame - blockStart);
          const inL = ev.inputBuffer.getChannelData(0);
          const inR = ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : inL;
          this.storeCaptureChunk(session, blockStart + from, inL.slice(from, n), inR.slice(from, n));
        };
      }
      tapNode.connect(node);
      node.connect(sink);
      sink.connect(ctx.destination);
      this.liveLoopCapture = session;
      return { actualStartAtTime: startFrame / sampleRate };
    } catch (err) {
      try {
        inputSource?.disconnect();
      } catch (_) {}
      stream?.getTracks().forEach((track) => track.stop());
      throw err;
    } finally {
      this.liveLoopCapturePending = false;
    }
  }

  /**
   * Frames of the active capture recorded so far, counted from its first loop frame (including a
   * zero-padded late start). Lets the UI wait for `loopFrames + 60 ms` before finishing.
   * Returns 0 if no capture with this start time is active.
   */
  public getLiveLoopCapturedFrames(startAtTime: number): number {
    const session = this.liveLoopCapture;
    if (!session || Math.abs(session.nominalStartTime - startAtTime) > 0.001) return 0;
    if (session.firstFrame < 0) return 0;
    return Math.max(0, session.firstFrame - session.startFrame) + session.capturedFrames;
  }

  /** Stops the capture, quantizes it to whole bars at `bpm`, and installs the result as `padId`'s sample. */
  public async finishLiveLoopCapture(
    padId: string,
    options: { bpm: number; requestedBars: LiveLoopLengthBars; beatsPerBar?: number }
  ): Promise<{ buffer: AudioBuffer; bars: number }> {
    const session = this.liveLoopCapture;
    const ctx = this.ctx;
    if (!session || !ctx) throw new Error('No live loop capture in progress.');
    const epoch = this.liveLoopCaptureEpoch;
    // Pull the worklet's partial chunk so the loop tail is complete
    if ('port' in session.node) {
      const port = session.node.port;
      await new Promise<void>((resolve) => {
        session.flushWaiters.push(resolve);
        port.postMessage({ type: 'flush' });
        window.setTimeout(resolve, 250);
      });
    }
    this.teardownLiveLoopCapture(session);
    // A cancel / reset during the flush must never install the stale capture into the pad
    if (epoch !== this.liveLoopCaptureEpoch) throw new Error('Live loop capture was cancelled.');
    if (session.chunksL.length === 0) throw new Error('No audio was captured.');

    const gap = Math.min(
      Math.max(0, session.firstFrame - session.startFrame),
      Math.round(session.sampleRate * LIVE_LOOP_MAX_CAPTURE_SEC)
    );
    const left = gap > 0 ? [new Float32Array(gap), ...session.chunksL] : session.chunksL;
    const right = gap > 0 ? [new Float32Array(gap), ...session.chunksR] : session.chunksR;
    const quantized = quantizeLoopPcm(
      left,
      right,
      session.sampleRate,
      options.bpm,
      options.requestedBars,
      options.beatsPerBar ?? 4,
      0
    );
    const buffer = ctx.createBuffer(2, Math.max(1, quantized.totalFrames), session.sampleRate);
    buffer.copyToChannel(quantized.left, 0);
    buffer.copyToChannel(quantized.right, 1);
    this.setPadBuffer(padId, buffer);
    return { buffer, bars: quantized.bars };
  }

  /**
   * Stops an overdub capture and layers it onto the pad's existing loop. The loop length never
   * changes; the new pass is quantized to the existing loop's bar count. `previousBuffer` is
   * returned so the caller can implement undo.
   */
  public async finishLiveLoopOverdub(
    padId: string,
    options: { bpm: number; beatsPerBar?: number }
  ): Promise<{ buffer: AudioBuffer; previousBuffer: AudioBuffer; bars: number }> {
    const previousBuffer = this.padBuffers.get(padId);
    if (!previousBuffer) {
      throw new Error('Cannot overdub: this pad has no loop yet.');
    }
    const session = this.liveLoopCapture;
    const ctx = this.ctx;
    if (!session || !ctx) throw new Error('No live loop capture in progress.');
    const epoch = this.liveLoopCaptureEpoch;
    if ('port' in session.node) {
      const port = session.node.port;
      await new Promise<void>((resolve) => {
        session.flushWaiters.push(resolve);
        port.postMessage({ type: 'flush' });
        window.setTimeout(resolve, 250);
      });
    }
    this.teardownLiveLoopCapture(session);
    if (epoch !== this.liveLoopCaptureEpoch) throw new Error('Live loop capture was cancelled.');
    if (this.padBuffers.get(padId) !== previousBuffer) {
      throw new Error('Pad sample changed while overdub was finishing.');
    }
    if (session.chunksL.length === 0) throw new Error('No audio was captured.');

    const beatsPerBar = options.beatsPerBar ?? 4;
    const gap = Math.min(
      Math.max(0, session.firstFrame - session.startFrame),
      Math.round(session.sampleRate * LIVE_LOOP_MAX_CAPTURE_SEC)
    );
    const left = gap > 0 ? [new Float32Array(gap), ...session.chunksL] : session.chunksL;
    const right = gap > 0 ? [new Float32Array(gap), ...session.chunksR] : session.chunksR;
    // Quantize to the bar count of the existing loop so the layered pass lines up with it.
    const loopSec = previousBuffer.length / previousBuffer.sampleRate;
    const bars = Math.max(1, Math.round((loopSec * options.bpm) / (60 * beatsPerBar)));
    const quantized = quantizeLoopPcm(
      left,
      right,
      session.sampleRate,
      options.bpm,
      bars as LiveLoopLengthBars,
      beatsPerBar,
      0
    );

    let overL = quantized.left;
    let overR = quantized.right;
    if (session.sampleRate !== previousBuffer.sampleRate) {
      overL = resampleLinear(overL, session.sampleRate, previousBuffer.sampleRate);
      overR = resampleLinear(overR, session.sampleRate, previousBuffer.sampleRate);
    }
    const prevL = previousBuffer.getChannelData(0);
    const prevR = previousBuffer.numberOfChannels > 1 ? previousBuffer.getChannelData(1) : prevL;
    const mixed = overdubLoopPcm(prevL, prevR, overL, overR);
    const buffer = ctx.createBuffer(2, previousBuffer.length, previousBuffer.sampleRate);
    buffer.copyToChannel(mixed.left, 0);
    buffer.copyToChannel(mixed.right, 1);
    this.setPadBuffer(padId, buffer);
    return { buffer, previousBuffer, bars };
  }

  /** Aborts any capture (including one still waiting on mic permission) and releases mic / USB tracks. */
  public cancelLiveLoopCapture(): void {
    this.liveLoopCaptureEpoch++;
    const session = this.liveLoopCapture;
    if (session) this.teardownLiveLoopCapture(session);
  }

  // -------------------------
  // 16-CIRCLE LIVE LOOPER ENGINE (independent of MPC Pads)
  // -------------------------
  public getCircleLoopBuffer(circleId: string): AudioBuffer | undefined {
    return this.circleLoopBuffers.get(circleId);
  }

  public setCircleLoopBuffer(circleId: string, buffer: AudioBuffer | null): void {
    if (buffer) {
      this.circleLoopBuffers.set(circleId, buffer);
    } else {
      this.stopCircleLoop(circleId);
      this.circleLoopBuffers.delete(circleId);
    }
  }

  public isCircleLoopPlaying(circleId: string): boolean {
    return this.circleLoopVoices.has(circleId);
  }

  public startCircleLoop(
    circleId: string,
    gainValue: number,
    atTime: number,
    options: { loopBpm?: number; phaseOffsetSec?: number } = {}
  ): void {
    const buffer = this.circleLoopBuffers.get(circleId);
    if (!buffer) return;
    this.init();
    const ctx = this.ctx;
    const dest = this.loopBus ?? this.masterGain;
    if (!ctx || !dest) return;

    this.stopCircleLoop(circleId, atTime);
    const now = ctx.currentTime;
    const startAt = Math.max(now, atTime);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = 0;
    source.loopEnd = buffer.duration;

    const recBpm = options.loopBpm && options.loopBpm > 0 ? options.loopBpm : this.tempoBpm;
    const rate = recBpm > 0 && this.tempoBpm > 0 ? Math.max(0.5, Math.min(2, this.tempoBpm / recBpm)) : 1;
    source.playbackRate.setValueAtTime(rate, startAt);

    const gain = ctx.createGain();
    const targetGain = Math.max(0, Math.min(1, gainValue));
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.linearRampToValueAtTime(Math.max(0.0001, targetGain), startAt + 0.006);

    source.connect(gain);
    gain.connect(dest);

    const offset =
      options.phaseOffsetSec && buffer.duration > 0.05
        ? Math.max(0, options.phaseOffsetSec % buffer.duration)
        : 0;
    const entry = { source, gain, startAt, loopBpm: recBpm };
    this.circleLoopVoices.set(circleId, entry);
    source.onended = () => {
      if (this.circleLoopVoices.get(circleId) === entry) {
        this.circleLoopVoices.delete(circleId);
      }
      try {
        source.disconnect();
        gain.disconnect();
      } catch (_) {}
    };
    try {
      source.start(startAt, offset);
    } catch (_) {
      this.circleLoopVoices.delete(circleId);
    }
  }

  public setCircleLoopGain(circleId: string, gainValue: number): void {
    const entry = this.circleLoopVoices.get(circleId);
    if (!entry || !this.ctx) return;
    const now = this.ctx.currentTime;
    const target = Math.max(0, Math.min(1, gainValue));
    try {
      entry.gain.gain.setTargetAtTime(target, now, 0.015);
    } catch (_) {}
  }

  public stopCircleLoop(circleId: string, atTime?: number): void {
    const entry = this.circleLoopVoices.get(circleId);
    if (!entry || !this.ctx) return;
    const now = this.ctx.currentTime;
    const at = Math.max(now, atTime ?? now);
    const deferred = at > now + 0.005;
    if (!deferred) this.circleLoopVoices.delete(circleId);
    const fadeSec = 0.012;
    try {
      if (entry.startAt >= at) {
        entry.source.stop(now);
      } else {
        fadeOutAt(entry.gain.gain, at, fadeSec);
        entry.source.stop(at + fadeSec + 0.015);
      }
    } catch (_) {}
  }

  public stopAllCircleLoops(atTime?: number): void {
    for (const circleId of Array.from(this.circleLoopVoices.keys())) {
      this.stopCircleLoop(circleId, atTime);
    }
  }

  public clearAllCircleLoops(): void {
    this.stopAllCircleLoops();
    this.circleLoopBuffers.clear();
  }

  /** Stops the active capture, quantizes to whole bars, and stores it in `circleLoopBuffers` (leaves MPC pads untouched). */
  public async finishCircleLoopCapture(
    circleId: string,
    options: { bpm: number; requestedBars: LiveLoopLengthBars; beatsPerBar?: number }
  ): Promise<{ buffer: AudioBuffer; bars: number }> {
    const session = this.liveLoopCapture;
    const ctx = this.ctx;
    if (!session || !ctx) throw new Error('No live loop capture in progress.');
    const epoch = this.liveLoopCaptureEpoch;
    if ('port' in session.node) {
      const port = session.node.port;
      await new Promise<void>((resolve) => {
        session.flushWaiters.push(resolve);
        port.postMessage({ type: 'flush' });
        window.setTimeout(resolve, 250);
      });
    }
    this.teardownLiveLoopCapture(session);
    if (epoch !== this.liveLoopCaptureEpoch) throw new Error('Live loop capture was cancelled.');
    if (session.chunksL.length === 0) throw new Error('No audio was captured.');

    const gap = Math.min(
      Math.max(0, session.firstFrame - session.startFrame),
      Math.round(session.sampleRate * LIVE_LOOP_MAX_CAPTURE_SEC)
    );
    const left = gap > 0 ? [new Float32Array(gap), ...session.chunksL] : session.chunksL;
    const right = gap > 0 ? [new Float32Array(gap), ...session.chunksR] : session.chunksR;
    const quantized = quantizeLoopPcm(
      left,
      right,
      session.sampleRate,
      options.bpm,
      options.requestedBars,
      options.beatsPerBar ?? 4,
      0
    );
    const buffer = ctx.createBuffer(2, Math.max(1, quantized.totalFrames), session.sampleRate);
    buffer.copyToChannel(quantized.left, 0);
    buffer.copyToChannel(quantized.right, 1);
    this.circleLoopBuffers.set(circleId, buffer);
    return { buffer, bars: quantized.bars };
  }

  /** Layers a captured overdub pass onto an existing circle loop buffer and returns `previousBuffer` for undo. */
  public async finishCircleLoopOverdub(
    circleId: string,
    options: { bpm: number; beatsPerBar?: number }
  ): Promise<{ buffer: AudioBuffer; previousBuffer: AudioBuffer; bars: number }> {
    const previousBuffer = this.circleLoopBuffers.get(circleId);
    if (!previousBuffer) {
      throw new Error('Cannot overdub: this loop circle has no recording yet.');
    }
    const session = this.liveLoopCapture;
    const ctx = this.ctx;
    if (!session || !ctx) throw new Error('No live loop capture in progress.');
    const epoch = this.liveLoopCaptureEpoch;
    if ('port' in session.node) {
      const port = session.node.port;
      await new Promise<void>((resolve) => {
        session.flushWaiters.push(resolve);
        port.postMessage({ type: 'flush' });
        window.setTimeout(resolve, 250);
      });
    }
    this.teardownLiveLoopCapture(session);
    if (epoch !== this.liveLoopCaptureEpoch) throw new Error('Live loop capture was cancelled.');
    if (this.circleLoopBuffers.get(circleId) !== previousBuffer) {
      throw new Error('Loop circle changed while overdub was finishing.');
    }
    if (session.chunksL.length === 0) throw new Error('No audio was captured.');

    const beatsPerBar = options.beatsPerBar ?? 4;
    const gap = Math.min(
      Math.max(0, session.firstFrame - session.startFrame),
      Math.round(session.sampleRate * LIVE_LOOP_MAX_CAPTURE_SEC)
    );
    const left = gap > 0 ? [new Float32Array(gap), ...session.chunksL] : session.chunksL;
    const right = gap > 0 ? [new Float32Array(gap), ...session.chunksR] : session.chunksR;
    const loopSec = previousBuffer.length / previousBuffer.sampleRate;
    const bars = Math.max(1, Math.round((loopSec * options.bpm) / (60 * beatsPerBar)));
    const quantized = quantizeLoopPcm(
      left,
      right,
      session.sampleRate,
      options.bpm,
      bars as LiveLoopLengthBars,
      beatsPerBar,
      0
    );

    let overL = quantized.left;
    let overR = quantized.right;
    if (session.sampleRate !== previousBuffer.sampleRate) {
      overL = resampleLinear(overL, session.sampleRate, previousBuffer.sampleRate);
      overR = resampleLinear(overR, session.sampleRate, previousBuffer.sampleRate);
    }
    const prevL = previousBuffer.getChannelData(0);
    const prevR = previousBuffer.numberOfChannels > 1 ? previousBuffer.getChannelData(1) : prevL;
    const mixed = overdubLoopPcm(prevL, prevR, overL, overR);
    const buffer = ctx.createBuffer(2, previousBuffer.length, previousBuffer.sampleRate);
    buffer.copyToChannel(mixed.left, 0);
    buffer.copyToChannel(mixed.right, 1);
    this.circleLoopBuffers.set(circleId, buffer);
    return { buffer, previousBuffer, bars };
  }

  // -------------------------
  // LIVE MASTER RECORDING (not loaded into a pad)
  // -------------------------
  private masterRecorder: MediaRecorder | null = null;
  private masterChunks: Blob[] = [];

  public isMasterRecording(): boolean {
    return this.masterRecorder !== null;
  }

  /** Starts recording the master output; resolves with the audio-clock time capture began. */
  public async startMasterRecording(): Promise<number> {
    if (this.masterRecorder) throw new Error('Master recording already in progress.');
    if (this.mediaRecorder) throw new Error('A pad recording is in progress. Stop it first.');
    this.init();
    if (!this.ctx) throw new Error('Audio engine not initialized');
    if (
      typeof this.ctx.createMediaStreamDestination !== 'function' ||
      typeof MediaRecorder === 'undefined' ||
      !this.compressor
    ) {
      throw new Error('Master recording is not supported in this browser.');
    }
    if (!this.resampleDest) {
      this.resampleDest = this.ctx.createMediaStreamDestination();
      this.compressor.connect(this.resampleDest);
    }
    this.masterChunks = [];
    const recorder = new MediaRecorder(this.resampleDest.stream);
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) this.masterChunks.push(ev.data);
    };
    this.masterRecorder = recorder;
    const ctx = this.ctx;
    return new Promise<number>((resolve) => {
      let done = false;
      const finish = () => {
        if (!done) {
          done = true;
          resolve(ctx.currentTime);
        }
      };
      recorder.onstart = finish;
      recorder.start();
      window.setTimeout(finish, 500);
    });
  }

  /** Stops the master recording; resolves with the decoded audio. */
  public async stopMasterRecording(): Promise<AudioBuffer> {
    const recorder = this.masterRecorder;
    if (!recorder || !this.ctx) throw new Error('No active master recording');
    this.masterRecorder = null;
    const blob = await new Promise<Blob>((resolve) => {
      recorder.onstop = () => {
        resolve(new Blob(this.masterChunks, { type: recorder.mimeType || 'audio/webm' }));
      };
      recorder.stop();
    });
    this.masterChunks = [];
    const arrayBuffer = await blob.arrayBuffer();
    return this.ctx.decodeAudioData(arrayBuffer);
  }

  /** Stops and throws away any in-flight master recording (e.g. on unmount). */
  public discardMasterRecording(): void {
    const recorder = this.masterRecorder;
    this.masterRecorder = null;
    this.masterChunks = [];
    if (recorder && recorder.state !== 'inactive') {
      recorder.ondataavailable = null;
      try {
        recorder.stop();
      } catch {
        /* ignore */
      }
    }
  }
}

export const mpcAudio = new MpcAudioEngine();
