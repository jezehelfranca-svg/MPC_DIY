import { playNote } from './harmony/instruments';
import { harmonyDrumMidi } from './harmony/sceneBridge';
import { PerformFxChain, type PerformFxId, type PerformFxValues } from './performFx';
import {
  midiNumberToNoteName,
  noteNameToFreq,
  resolveMirroredNotes,
  semitonesToPlaybackRate,
  type MirrorMode,
} from './musicTheory';
import { sanitizePatch, type SynthPatch } from './patchDesigner';
import { buildPianoRollStepMap, computeKeygroupGateEnvelope, pianoRollOnsetSec, type KeygroupGateEnvelope } from './pianoRoll';
import { getKeygroupSemitoneOffset } from './pitchDetect';
import { synthesizePadBuffer } from './sampleFactory';
import type { ChopSlot } from './chopArranger';
import {
  getChordGateSteps,
  getStepDurationMs,
  getLayerStepIndex,
  getStackLengthSteps,
  getSwingOffsetMs,
  resolveLayerStack,
  type PadConfig,
  type ResolvedLayer,
  type SampleSlice,
  type SequencePattern,
  type SongBlock,
} from './sequencerLogic';
import { resolveSpansToScheduledSteps } from './flow/resolveEvents';
import type { FlowScene, TimedSectionSpan } from './flow/model';

export interface ScheduledStepTime {
  bar: number;
  stepIdx: number;
  timeSec: number;
  stepDurationSec: number;
  // Window to the following swung step, independent of the note's gate.
  stepWindowSec?: number;
  spanEndSec?: number;
  sequence?: SequencePattern;
  velocityScale?: number; // layer volume, defaults to 1
}

export function computeSequenceSchedule(
  seq: SequencePattern,
  bpm: number,
  swing: number,
  bars = 2,
  extraLayers: ResolvedLayer[] = []
): { events: ScheduledStepTime[]; loopDurationSec: number; totalDurationSec: number } {
  const safeBars = Math.max(1, Math.min(16, Math.floor(bars)));
  const stack: ResolvedLayer[] = [
    { seq, volume: 1, isMain: true },
    ...extraLayers.filter((l) => l.seq.id !== seq.id),
  ];
  const seqSteps = getStackLengthSteps(stack);
  const totalSteps = safeBars * 16;
  const baseStepSec = getStepDurationMs(bpm, 4) / 1000;
  const loopDurationSec = baseStepSec * seqSteps;

  const events: ScheduledStepTime[] = [];
  for (let globalStep = 0; globalStep < totalSteps; globalStep++) {
    const bar = Math.floor(globalStep / 16);
    const swingSec = getSwingOffsetMs(globalStep, bpm, swing) / 1000;
    const timeSec = globalStep * baseStepSec + swingSec;
    for (const layer of stack) {
      events.push({
        bar,
        stepIdx: getLayerStepIndex(globalStep, layer.seq),
        timeSec,
        stepDurationSec: baseStepSec,
        stepWindowSec: baseStepSec + getSwingOffsetMs(globalStep + 1, bpm, swing) / 1000 - swingSec,
        sequence: layer.seq,
        velocityScale: layer.volume,
      });
    }
  }

  return {
    events,
    loopDurationSec,
    totalDurationSec: totalSteps * baseStepSec,
  };
}

export function computeSongSchedule(
  blocks: SongBlock[],
  sequences: SequencePattern[],
  bpm: number,
  swing: number
): { events: ScheduledStepTime[]; totalBars: number; totalDurationSec: number } {
  const events: ScheduledStepTime[] = [];
  let cursorSec = 0;
  let totalBars = 0;

  for (const blk of blocks) {
    const stack = resolveLayerStack(blk.seqId, blk.layers, sequences);
    if (stack.length === 0) continue;
    const seq = stack[0].seq;
    const repeats = Math.max(1, Math.min(8, Math.floor(blk.repeats)));
    const seqSteps = getStackLengthSteps(stack);
    const seqBars = Math.max(1, Math.round(seqSteps / 16));
    const useBpm = bpm || seq.bpm;
    const useSwing = swing ?? seq.swing;
    const baseStepSec = getStepDurationMs(useBpm, 4) / 1000;

    for (let r = 0; r < repeats; r++) {
      for (let stepIdx = 0; stepIdx < seqSteps; stepIdx++) {
        const swingSec = getSwingOffsetMs(stepIdx, useBpm, useSwing) / 1000;
        for (const layer of stack) {
          events.push({
            bar: totalBars + Math.floor(stepIdx / 16),
            stepIdx: getLayerStepIndex(stepIdx, layer.seq),
            timeSec: cursorSec + stepIdx * baseStepSec + swingSec,
            stepDurationSec: baseStepSec,
            stepWindowSec: baseStepSec + getSwingOffsetMs(stepIdx + 1, useBpm, useSwing) / 1000 - swingSec,
            sequence: layer.seq,
            velocityScale: layer.volume,
          });
        }
      }
      cursorSec += seqSteps * baseStepSec;
      totalBars += seqBars;
    }
  }

  return {
    events,
    totalBars,
    totalDurationSec: cursorSec,
  };
}

const KEYGROUP_RETRIGGER_FADE_SEC = 0.018;

/** Gain of a gated keygroup voice `t` seconds after it starts. */
function keygroupGainAt(env: KeygroupGateEnvelope, t: number): number {
  const floor = 0.0001;
  if (t < env.attackEndSec) return floor + (env.peakGain - floor) * (t / env.attackEndSec);
  if (t <= env.fadeStartSec) return env.peakGain;
  if (t >= env.endSec) return floor;
  return env.peakGain + (floor - env.peakGain) * ((t - env.fadeStartSec) / (env.endSec - env.fadeStartSec));
}

/** Time the last scheduled piano-roll note ends (0 when there are none). */
export function getPianoRollEndSec(events: ScheduledStepTime[]): number {
  let end = 0;
  for (const ev of events) {
    const notes = ev.sequence?.pianoRollNotes;
    if (!notes || (ev.velocityScale ?? 1) <= 0) continue;
    for (const note of buildPianoRollStepMap(notes).get(ev.stepIdx) ?? []) {
      const start = pianoRollOnsetSec(note.step, ev.timeSec, ev.stepWindowSec ?? ev.stepDurationSec);
      if (start < (ev.spanEndSec ?? Infinity)) end = Math.max(end, start + note.durationSteps * ev.stepDurationSec);
    }
  }
  return end;
}

/**
 * Encodes stereo Float32 PCM channels into a standard 16-bit Stereo RIFF/WAVE binary.
 */
export function encodeStereoPcmToWav(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): Uint8Array {
  const numFrames = Math.min(left.length, right.length);
  const numChannels = 2;
  const bitsPerSample = 16;
  const blockAlign = numChannels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    offset += 2;
    view.setInt16(offset, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

export function buildWavFilename(sequenceName: string, bpm: number, bars: number): string {
  const slug = sequenceName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'sequence';
  return `mpc-${slug}-${Math.round(bpm)}bpm-${bars}bar.wav`;
}

/** mpc-live-<bpm>bpm-<YYYYMMDD-HHMMSS>.wav (local time). */
export function buildLiveRecordingFilename(bpm: number, date: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
  return `mpc-live-${Math.round(bpm)}bpm-${stamp}.wav`;
}

function makeOfflineDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const k = Math.max(0, amount) * 80;
  const samples = 1024;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] =
      k === 0 ? x : ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

function createOfflineReverbImpulse(ctx: BaseAudioContext, duration = 1.8, decay = 2.5): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * duration);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647;
    return ((seed - 1) / 2147483646) * 2 - 1;
  };
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, decay);
      data[i] = nextRand() * env;
    }
  }
  return impulse;
}

function cloneBufferForContext(ctx: BaseAudioContext, src: AudioBuffer, reverse: boolean): AudioBuffer {
  const dst = ctx.createBuffer(src.numberOfChannels, src.length, src.sampleRate);
  for (let ch = 0; ch < src.numberOfChannels; ch++) {
    const inData = src.getChannelData(ch);
    const outData = dst.getChannelData(ch);
    if (reverse) {
      for (let i = 0; i < inData.length; i++) {
        outData[i] = inData[inData.length - 1 - i];
      }
    } else {
      outData.set(inData);
    }
  }
  return dst;
}

/** Synth FX chain (distortion, delay, reverb) from `input` into `output`. */
function connectOfflineSynthFx(
  ctx: BaseAudioContext,
  input: AudioNode,
  output: AudioNode,
  patch: SynthPatch
): void {
  const fxInput = ctx.createGain();
  fxInput.gain.value = 1.0;

  const distDry = ctx.createGain();
  distDry.gain.value = 1.0;
  const distWet = ctx.createGain();
  distWet.gain.value = patch.effects.distortion > 0.01 ? 0.55 : 0;
  const distShaper = ctx.createWaveShaper();
  distShaper.curve = makeOfflineDistortionCurve(patch.effects.distortion);
  distShaper.oversample = '2x';

  input.connect(distDry);
  distDry.connect(fxInput);
  input.connect(distShaper);
  distShaper.connect(distWet);
  distWet.connect(fxInput);

  fxInput.connect(output);

  if (patch.effects.delay > 0.01) {
    const delayNode = ctx.createDelay(1.5);
    delayNode.delayTime.value = patch.effects.delayTime;
    const fb = ctx.createGain();
    fb.gain.value = 0.35;
    const delayWet = ctx.createGain();
    delayWet.gain.value = patch.effects.delay * 0.6;
    fxInput.connect(delayNode);
    delayNode.connect(fb);
    fb.connect(delayNode);
    delayNode.connect(delayWet);
    delayWet.connect(output);
  }

  if (patch.effects.reverb > 0.01) {
    const rev = ctx.createConvolver();
    rev.buffer = createOfflineReverbImpulse(ctx, 1.8, 2.5);
    const revWet = ctx.createGain();
    revWet.gain.value = patch.effects.reverb * 0.72;
    fxInput.connect(rev);
    rev.connect(revWet);
    revWet.connect(output);
  }
}

/** One synth note: detuned oscillators -> filter octave envelope -> ADSR amp -> `output`. */
function scheduleOfflineSynthVoice(
  ctx: BaseAudioContext,
  output: AudioNode,
  patch: SynthPatch,
  noteName: string,
  startTime: number,
  gateSec: number,
  velocity: number
): void {
  const freq = noteNameToFreq(noteName);
  const oscType = patch.oscillator.type;
  const isFat = oscType.startsWith('fat');
  const baseWave = (isFat ? oscType.replace('fat', '') : oscType) as OscillatorType;
  const spread = patch.oscillator.spread || 18;
  const detunes = isFat ? [-spread, 0, spread] : [0];

  const filter = ctx.createBiquadFilter();
  filter.type = patch.filter.type;
  filter.Q.setValueAtTime(patch.filter.Q, startTime);

  const baseCutoff = Math.max(80, Math.min(16000, patch.filter.frequency));
  const peakCutoff = Math.min(18000, baseCutoff * Math.pow(2, patch.filter.envOctaves || 1.5));
  const envAtk = Math.max(0.005, patch.filter.envAttack);
  const envDec = Math.max(0.02, patch.filter.envDecay);

  filter.frequency.setValueAtTime(baseCutoff, startTime);
  filter.frequency.exponentialRampToValueAtTime(Math.max(baseCutoff + 1, peakCutoff), startTime + envAtk);
  filter.frequency.exponentialRampToValueAtTime(baseCutoff, startTime + envAtk + envDec);

  const ampGain = ctx.createGain();
  const peakGain = (0.42 * velocity) / Math.sqrt(detunes.length);
  const sustainGain = Math.max(0.0005, peakGain * Math.max(0.05, patch.envelope.sustain));
  const attack = Math.max(0.005, patch.envelope.attack);
  const decay = Math.max(0.02, patch.envelope.decay);
  const release = Math.max(0.04, Math.min(0.6, patch.envelope.release));
  const releaseStart = startTime + Math.max(attack + 0.02, gateSec);

  ampGain.gain.setValueAtTime(0.0001, startTime);
  ampGain.gain.linearRampToValueAtTime(peakGain, startTime + attack);
  ampGain.gain.exponentialRampToValueAtTime(sustainGain, Math.min(releaseStart, startTime + attack + decay));
  ampGain.gain.setValueAtTime(sustainGain, releaseStart);
  ampGain.gain.exponentialRampToValueAtTime(0.0001, releaseStart + release);

  filter.connect(ampGain);
  ampGain.connect(output);

  detunes.forEach((cents) => {
    const osc = ctx.createOscillator();
    osc.type = baseWave;
    osc.frequency.setValueAtTime(freq, startTime);
    if (cents !== 0) osc.detune.setValueAtTime(cents, startTime);
    osc.connect(filter);
    osc.start(startTime);
    osc.stop(releaseStart + release + 0.03);
  });
}

export interface RenderSynthNoteOptions {
  patch: SynthPatch;
  noteName: string;
  holdSec?: number;
  velocity?: number;
  sampleRate?: number;
}

/**
 * Offline-renders a single synth note (with its FX tail) into a stereo AudioBuffer,
 * ready to drop onto a pad. No master bus processing: pad playback applies that.
 */
export async function renderSynthNoteToBuffer(options: RenderSynthNoteOptions): Promise<AudioBuffer> {
  if (typeof window === 'undefined' || typeof OfflineAudioContext === 'undefined') {
    throw new Error('Offline audio rendering is not supported in this browser.');
  }

  const { noteName, holdSec = 0.75, velocity = 0.9, sampleRate = 44100 } = options;
  const cleanPatch = sanitizePatch(options.patch);
  const tailSec = Math.min(
    2.2,
    Math.max(0.25, cleanPatch.envelope.release + (cleanPatch.effects.reverb > 0.05 ? 0.5 : 0.15))
  );
  const totalFrames = Math.ceil((holdSec + tailSec) * sampleRate);
  const offlineCtx = new OfflineAudioContext(2, totalFrames, sampleRate);

  const output = offlineCtx.createGain();
  output.connect(offlineCtx.destination);

  const synthBus = offlineCtx.createGain();
  connectOfflineSynthFx(offlineCtx, synthBus, output, cleanPatch);
  scheduleOfflineSynthVoice(offlineCtx, synthBus, cleanPatch, noteName, 0, holdSec, velocity);

  // 5 ms fade that reaches zero on the last frame, so the sample never ends on a click
  const lastFrameSec = (totalFrames - 1) / sampleRate;
  output.gain.setValueAtTime(1, Math.max(0, lastFrameSec - 0.005));
  output.gain.linearRampToValueAtTime(0, lastFrameSec);

  return offlineCtx.startRendering();
}

export interface RenderSequenceWavOptions {
  sequence: SequencePattern;
  layers?: ResolvedLayer[]; // live layers that play together with the sequence
  bpm: number;
  swing: number;
  bars: number;
  patch: SynthPatch;
  mirrorMode: MirrorMode;
  drumVolume: number;
  synthVolume: number;
  masterVolume: number;
  drumMuted: boolean;
  synthMuted: boolean;
  findPadById: (padId: string) => PadConfig;
  getLivePadBuffer: (padId: string) => AudioBuffer | null;
  /** Perform FX knob settings to bake into the render (tape stop is live-only). */
  performFx?: PerformFxValues;
}

export interface RenderedWavResult {
  blob: Blob;
  filename: string;
  durationSec: number;
  byteLength: number;
  buffer: AudioBuffer;
}

async function renderEventsToWavBlob(params: {
  events: ScheduledStepTime[];
  totalDurationSec: number;
  filename: string;
  patch: SynthPatch;
  mirrorMode: MirrorMode;
  drumVolume: number;
  synthVolume: number;
  masterVolume: number;
  drumMuted: boolean;
  synthMuted: boolean;
  findPadById: (padId: string) => PadConfig;
  getLivePadBuffer: (padId: string) => AudioBuffer | null;
  bpm?: number;
  performFx?: PerformFxValues;
}): Promise<RenderedWavResult> {
  if (typeof window === 'undefined' || typeof OfflineAudioContext === 'undefined') {
    throw new Error('Offline audio rendering is not supported in this browser.');
  }

  const {
    events,
    totalDurationSec,
    filename,
    mirrorMode,
    drumVolume,
    synthVolume,
    masterVolume,
    drumMuted,
    synthMuted,
    findPadById,
    getLivePadBuffer,
  } = params;

  const cleanPatch = sanitizePatch(params.patch);
  const sampleRate = 44100;
  const tailSec = 0.65;
  const renderDurationSec = Math.max(0.5, totalDurationSec, getPianoRollEndSec(events)) + tailSec;
  const totalFrames = Math.ceil(renderDurationSec * sampleRate);

  const offlineCtx = new OfflineAudioContext(2, totalFrames, sampleRate);

  // Master Bus + Compressor
  const masterGain = offlineCtx.createGain();
  masterGain.gain.value = masterVolume;

  const compressor = offlineCtx.createDynamicsCompressor();
  compressor.threshold.value = -6;
  compressor.knee.value = 10;
  compressor.ratio.value = 8;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.12;

  // Bake the perform FX strip in, so a bounce matches what was heard
  const fx = params.performFx;
  const fxActive = !!fx && (Object.keys(fx) as PerformFxId[]).some((id) => id !== 'tapestop' && fx[id] > 0);
  if (fx && fxActive) {
    const chain = new PerformFxChain(offlineCtx);
    chain.setTempo(params.bpm ?? 90, 0);
    chain.setAnchor(0);
    (Object.keys(fx) as PerformFxId[]).forEach((id) => {
      if (id !== 'tapestop') chain.set(id, fx[id], 0);
    });
    chain.scheduleGates(renderDurationSec);
    masterGain.connect(chain.input);
    chain.output.connect(compressor);
  } else {
    masterGain.connect(compressor);
  }
  compressor.connect(offlineCtx.destination);

  // Drum Bus
  const drumBus = offlineCtx.createGain();
  drumBus.gain.value = drumMuted ? 0 : drumVolume;
  drumBus.connect(masterGain);

  // Synth Bus + FX Chain
  const synthBus = offlineCtx.createGain();
  synthBus.gain.value = synthMuted ? 0 : synthVolume;

  connectOfflineSynthFx(offlineCtx, synthBus, masterGain, cleanPatch);

  // Pad buffer cache for this offline render
  const padBufferCache = new Map<string, AudioBuffer | null>();
  const getPadRenderBuffer = (pad: PadConfig): AudioBuffer | null => {
    const key = `${pad.id}:${pad.reverse ? 'rev' : 'fwd'}`;
    if (padBufferCache.has(key)) return padBufferCache.get(key) || null;
    const liveBuf = getLivePadBuffer(pad.id) || (pad.sourcePadId ? getLivePadBuffer(pad.sourcePadId) : null);
    const baseBuf = liveBuf || synthesizePadBuffer(offlineCtx, pad.recipeId);
    const ready = baseBuf ? cloneBufferForContext(offlineCtx, baseBuf, pad.reverse) : null;
    padBufferCache.set(key, ready);
    return ready;
  };

  // Track active choke-group pad gains so closed hats / slices choke properly in offline bounce
  const chokeActive = new Map<number, { gain: GainNode; source: AudioBufferSourceNode }[]>();

  const scheduleSynthNote = (noteName: string, startTime: number, gateSec: number, velocity: number) =>
    scheduleOfflineSynthVoice(offlineCtx, synthBus, cleanPatch, noteName, startTime, gateSec, velocity);

  /** Latest keygroup voice per `${voiceId}:${noteName}`, so a retrigger can cut it. */
  const keygroupVoices = new Map<
    string,
    { source: AudioBufferSourceNode; gain: AudioParam; env: KeygroupGateEnvelope; startTime: number }
  >();

  // Piano-roll note on a pad: pitched from the pad's keynote and gated, like the live engine
  const scheduleKeygroupNote = (
    pad: PadConfig,
    noteName: string,
    startTime: number,
    gateSec: number,
    velocity: number,
    voiceId: string
  ) => {
    if (pad.muted) return;
    const buffer = getPadRenderBuffer(pad);
    if (!buffer) return;
    const rate = semitonesToPlaybackRate(
      pad.tune + getKeygroupSemitoneOffset(noteName, pad.rootNote),
      pad.fineTune
    );
    const source = offlineCtx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.setValueAtTime(rate, startTime);

    const filter = offlineCtx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.max(80, Math.min(18000, pad.filterCutoff)), startTime);
    filter.Q.setValueAtTime(pad.filterQ, startTime);

    const offsetSec = Math.max(0, Math.min(buffer.duration - 0.01, pad.startNorm * buffer.duration));
    const playDurSec = Math.max(0.02, (pad.endNorm - pad.startNorm) * buffer.duration);
    const env = computeKeygroupGateEnvelope({
      gateSec,
      regionSec: playDurSec / Math.max(0.15, rate),
      attackSec: pad.attack,
      targetGain: Math.max(0.01, Math.min(1.8, pad.gain * velocity)),
      releaseSec: pad.release,
    });
    const gain = offlineCtx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(env.peakGain, startTime + env.attackEndSec);
    gain.gain.setValueAtTime(env.peakGain, startTime + env.fadeStartSec);
    gain.gain.linearRampToValueAtTime(0.0001, startTime + env.endSec);

    source.connect(filter);
    filter.connect(gain);
    if (typeof offlineCtx.createStereoPanner === 'function') {
      const panner = offlineCtx.createStereoPanner();
      panner.pan.setValueAtTime(pad.pan, startTime);
      gain.connect(panner);
      panner.connect(drumBus);
    } else {
      gain.connect(drumBus);
    }
    const key = `${voiceId}:${noteName}`;
    const previous = keygroupVoices.get(key);
    if (previous && previous.startTime <= startTime && previous.startTime + previous.env.stopSec > startTime) {
      // Ramping to the computed level works without cancelAndHoldAtTime
      const held = keygroupGainAt(previous.env, startTime - previous.startTime);
      previous.gain.cancelScheduledValues(startTime);
      previous.gain.linearRampToValueAtTime(held, startTime);
      previous.gain.linearRampToValueAtTime(0.0001, startTime + KEYGROUP_RETRIGGER_FADE_SEC);
      previous.source.stop(startTime + KEYGROUP_RETRIGGER_FADE_SEC);
    }
    keygroupVoices.set(key, { source, gain: gain.gain, env, startTime });

    source.start(startTime, offsetSec, playDurSec);
    source.stop(startTime + env.stopSec);
  };

  for (const ev of events) {
    const seq = ev.sequence;
    if (!seq) continue;
    const { stepIdx, timeSec, stepDurationSec } = ev;
    const velScale = ev.velocityScale ?? 1;
    if (velScale <= 0) continue;

    if (seq.pianoRollNotes) {
      const keygroupPad =
        seq.pianoRollTarget === 'keygroup' && seq.pianoRollPadId ? findPadById(seq.pianoRollPadId) : null;
      for (const note of buildPianoRollStepMap(seq.pianoRollNotes).get(stepIdx) ?? []) {
        const noteName = midiNumberToNoteName(note.midi);
        const onset = pianoRollOnsetSec(note.step, timeSec, ev.stepWindowSec ?? stepDurationSec);
        if (onset >= (ev.spanEndSec ?? Infinity)) continue;
        const gateSec = note.durationSteps * stepDurationSec;
        const vel = note.velocity * velScale;
        if (keygroupPad) {
          scheduleKeygroupNote(keygroupPad, noteName, onset, gateSec, vel, `${seq.id}:pianoroll`);
        } else if (note.harmonyInstrument) {
          playNote(offlineCtx, synthBus, note.harmonyInstrument, note.midi, onset, gateSec, vel);
        } else scheduleSynthNote(noteName, onset, gateSec, vel * 0.72); // same level as synth tracks
      }
    }

    for (const track of seq.tracks) {
      if (track.muted) continue;
      const vel = (track.steps[stepIdx] || 0) * velScale;
      if (vel <= 0) continue;

      if (track.type === 'pad' && track.padId) {
        const pad = findPadById(track.padId);
        if (pad.muted) continue;
        const drumMidi = harmonyDrumMidi(track);
        if (track.harmonyKit && drumMidi !== undefined) {
          playNote(offlineCtx, drumBus, track.harmonyKit, drumMidi, timeSec, stepDurationSec, vel);
          continue;
        }
        const buffer = getPadRenderBuffer(pad);
        if (!buffer) continue;

        if (pad.chokeGroup > 0) {
          const prevVoices = chokeActive.get(pad.chokeGroup) || [];
          prevVoices.forEach((v) => {
            try {
              v.gain.gain.setValueAtTime(0.0001, timeSec + 0.015);
              v.source.stop(timeSec + 0.02);
            } catch (_) {}
          });
          chokeActive.set(pad.chokeGroup, []);
        }

        const source = offlineCtx.createBufferSource();
        source.buffer = buffer;
        const stepTune = track.stepTunes?.[stepIdx];
        const tuneSemitones = typeof stepTune === 'number' ? stepTune : pad.tune;
        const rate = semitonesToPlaybackRate(tuneSemitones, pad.fineTune);
        source.playbackRate.setValueAtTime(rate, timeSec);

        const filter = offlineCtx.createBiquadFilter();
        filter.type = 'lowpass';
        const stepCutoff = track.stepCutoffs?.[stepIdx];
        const cutoffHz = typeof stepCutoff === 'number' ? stepCutoff : pad.filterCutoff;
        filter.frequency.setValueAtTime(Math.max(80, Math.min(18000, cutoffHz)), timeSec);
        filter.Q.setValueAtTime(pad.filterQ, timeSec);

        const gain = offlineCtx.createGain();
        const targetGain = Math.max(0.01, Math.min(1.8, pad.gain * vel));
        const attack = Math.max(0.001, pad.attack);
        gain.gain.setValueAtTime(0.0001, timeSec);
        gain.gain.linearRampToValueAtTime(targetGain, timeSec + attack);

        const offsetSec = Math.max(0, Math.min(buffer.duration - 0.01, pad.startNorm * buffer.duration));
        const playDurSec = Math.max(0.02, (pad.endNorm - pad.startNorm) * buffer.duration);
        const realDuration = playDurSec / Math.max(0.15, rate);
        const decayTime = Math.min(realDuration, Math.max(0.05, pad.decay));
        if (decayTime < realDuration) {
          gain.gain.setValueAtTime(targetGain, timeSec + attack);
          gain.gain.exponentialRampToValueAtTime(0.0001, timeSec + attack + decayTime);
        } else if ((pad.release ?? 0) > 0 && realDuration > attack + 0.002) {
          // Chop Studio slice release fade (matches the live engine)
          const relStart = Math.max(timeSec + attack, timeSec + realDuration - (pad.release ?? 0));
          gain.gain.setValueAtTime(targetGain, relStart);
          gain.gain.linearRampToValueAtTime(0.0001, timeSec + realDuration);
        }

        if (typeof offlineCtx.createStereoPanner === 'function') {
          const panner = offlineCtx.createStereoPanner();
          panner.pan.setValueAtTime(pad.pan, timeSec);
          source.connect(filter);
          filter.connect(gain);
          gain.connect(panner);
          panner.connect(drumBus);
        } else {
          source.connect(filter);
          filter.connect(gain);
          gain.connect(drumBus);
        }

        source.start(timeSec, offsetSec, playDurSec);

        if (pad.chokeGroup > 0) {
          const list = chokeActive.get(pad.chokeGroup) || [];
          list.push({ gain, source });
          chokeActive.set(pad.chokeGroup, list);
        }
      } else if (track.type === 'chordProg') {
        const stepChord = track.stepChords?.[stepIdx];
        if (stepChord && stepChord.notes.length > 0) {
          const gateSteps = track.stepGates?.[stepIdx] ?? getChordGateSteps(track, stepIdx);
          const gateSec = Math.max(0.12, stepDurationSec * gateSteps * 0.92);
          const resolvedNotes = Array.from(
            new Set(stepChord.notes.flatMap((n) => resolveMirroredNotes(n, mirrorMode)))
          );
          const gainScale = resolvedNotes.length > stepChord.notes.length ? 0.56 : 0.72;
          resolvedNotes.forEach((n) => scheduleSynthNote(n, timeSec, gateSec, vel * gainScale));
        }
      } else if (track.type === 'synth' && track.synthNotes?.length) {
        const gateSec = Math.max(0.09, stepDurationSec * 1.6);
        track.synthNotes.forEach((n) => scheduleSynthNote(n, timeSec, gateSec, vel * 0.72));
      }
    }
  }

  // Smooth short fade-out at the very end of the bounce tail to prevent click
  masterGain.gain.setValueAtTime(masterVolume, Math.max(0, renderDurationSec - 0.03));
  masterGain.gain.linearRampToValueAtTime(0.0001, renderDurationSec);

  const rendered = await offlineCtx.startRendering();
  const left = rendered.getChannelData(0);
  const right = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : left;
  const wavBytes = encodeStereoPcmToWav(left, right, rendered.sampleRate);
  const blob = new Blob([wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' });

  return {
    blob,
    filename,
    durationSec: Number(renderDurationSec.toFixed(2)),
    byteLength: wavBytes.byteLength,
    buffer: rendered,
  };
}

export async function renderSequenceToWavBlob(
  options: RenderSequenceWavOptions
): Promise<RenderedWavResult> {
  const { events, totalDurationSec } = computeSequenceSchedule(
    options.sequence,
    options.bpm,
    options.swing,
    options.bars,
    options.layers ?? []
  );
  return renderEventsToWavBlob({
    events,
    totalDurationSec,
    filename: buildWavFilename(options.sequence.name, options.bpm, options.bars),
    patch: options.patch,
    mirrorMode: options.mirrorMode,
    drumVolume: options.drumVolume,
    synthVolume: options.synthVolume,
    masterVolume: options.masterVolume,
    drumMuted: options.drumMuted,
    synthMuted: options.synthMuted,
    findPadById: options.findPadById,
    getLivePadBuffer: options.getLivePadBuffer,
    bpm: options.bpm,
    performFx: options.performFx,
  });
}

export interface RenderSongWavOptions {
  blocks: SongBlock[];
  sequences: SequencePattern[];
  bpm: number;
  swing: number;
  patch: SynthPatch;
  mirrorMode: MirrorMode;
  drumVolume: number;
  synthVolume: number;
  masterVolume: number;
  drumMuted: boolean;
  synthMuted: boolean;
  findPadById: (padId: string) => PadConfig;
  getLivePadBuffer: (padId: string) => AudioBuffer | null;
  performFx?: PerformFxValues;
}

export async function renderSongToWavBlob(
  options: RenderSongWavOptions
): Promise<RenderedWavResult> {
  const { events, totalBars, totalDurationSec } = computeSongSchedule(
    options.blocks,
    options.sequences,
    options.bpm,
    options.swing
  );
  if (events.length === 0) {
    throw new Error('Add at least one sequence block to the Song arrangement first.');
  }
  return renderEventsToWavBlob({
    events,
    totalDurationSec,
    filename: buildWavFilename('song-arrangement', options.bpm, Math.max(1, totalBars)),
    patch: options.patch,
    mirrorMode: options.mirrorMode,
    drumVolume: options.drumVolume,
    synthVolume: options.synthVolume,
    masterVolume: options.masterVolume,
    drumMuted: options.drumMuted,
    synthMuted: options.synthMuted,
    findPadById: options.findPadById,
    getLivePadBuffer: options.getLivePadBuffer,
    bpm: options.bpm,
    performFx: options.performFx,
  });
}

export interface RenderFlowSpansWavOptions {
  label: string;
  kind: 'plan' | 'take';
  spans: TimedSectionSpan[];
  scenes: FlowScene[];
  sequences: SequencePattern[];
  bpm: number;
  swing: number;
  patch: SynthPatch;
  mirrorMode: MirrorMode;
  drumVolume: number;
  synthVolume: number;
  masterVolume: number;
  drumMuted: boolean;
  synthMuted: boolean;
  findPadById: (padId: string) => PadConfig;
  getLivePadBuffer: (padId: string) => AudioBuffer | null;
  performFx?: PerformFxValues;
}

/**
 * Renders a compiled Flow Plan or a captured Performance Take through the shared
 * Flow event resolver so offline WAV output matches live playback bar-for-bar.
 */
export async function renderFlowSpansToWavBlob(
  options: RenderFlowSpansWavOptions
): Promise<RenderedWavResult> {
  const resolved = resolveSpansToScheduledSteps(
    options.spans,
    options.scenes,
    options.sequences,
    options.bpm,
    options.swing
  );
  if (resolved.events.length === 0) {
    throw new Error('Nothing to render: add sections to the Flow plan or capture a take first.');
  }
  const barsLabel = Math.max(1, Math.round(resolved.totalBars));
  const stem = `${options.label || 'flow'}-${options.kind}`;
  return renderEventsToWavBlob({
    events: resolved.events,
    totalDurationSec: resolved.totalDurationSec,
    filename: buildWavFilename(stem, options.bpm, barsLabel),
    patch: options.patch,
    mirrorMode: options.mirrorMode,
    drumVolume: options.drumVolume,
    synthVolume: options.synthVolume,
    masterVolume: options.masterVolume,
    drumMuted: options.drumMuted,
    synthMuted: options.synthMuted,
    findPadById: options.findPadById,
    getLivePadBuffer: options.getLivePadBuffer,
    bpm: options.bpm,
    performFx: options.performFx,
  });
}

export interface RenderChopFlipOptions {
  pad: PadConfig;
  sourceBuffer: AudioBuffer | null;
  slices: SampleSlice[];
  slots: ChopSlot[];
  bpm: number;
  swing: number;
  bars?: number;
  masterVolume?: number;
}

export interface RenderedChopFlipResult extends RenderedWavResult {
  audioBuffer: AudioBuffer;
}

/**
 * Offline-renders a rearranged Chop Flip sequence into a brand-new stereo AudioBuffer + 16-bit WAV Blob.
 * Each slot honors its slice region, per-slot reverse, per-slot pitch shift, mute/rest, and MPC swing.
 */
export async function renderChopFlipToWav(
  options: RenderChopFlipOptions
): Promise<RenderedChopFlipResult> {
  if (typeof window === 'undefined' || typeof OfflineAudioContext === 'undefined') {
    throw new Error('Offline audio rendering is not supported in this browser.');
  }

  const { pad, slices, slots, bpm, swing } = options;
  const bars = Math.max(1, Math.min(4, Math.floor(options.bars ?? 2)));
  const masterVolume = options.masterVolume ?? 0.92;
  const sampleRate = 44100;

  if (slices.length === 0 || slots.length === 0) {
    throw new Error('No sample slices available to render.');
  }

  const stepsPerSlot = Math.max(1, Math.floor(16 / slots.length));
  const baseStepSec = getStepDurationMs(bpm, 4) / 1000;
  const slotDurSec = baseStepSec * stepsPerSlot;
  const barDurSec = baseStepSec * 16;
  const totalDurationSec = barDurSec * bars;
  const tailSec = 0.25;
  const renderDurSec = totalDurationSec + tailSec;
  const totalFrames = Math.ceil(renderDurSec * sampleRate);

  const offlineCtx = new OfflineAudioContext(2, totalFrames, sampleRate);
  const rawBuffer = options.sourceBuffer || synthesizePadBuffer(offlineCtx, pad.recipeId);
  if (!rawBuffer) {
    throw new Error('Select or load a sample before bouncing a Chop Flip.');
  }

  const fwdBuffer = cloneBufferForContext(offlineCtx, rawBuffer, false);
  const revBuffer = cloneBufferForContext(offlineCtx, rawBuffer, true);

  const masterGain = offlineCtx.createGain();
  masterGain.gain.value = masterVolume;
  const comp = offlineCtx.createDynamicsCompressor();
  comp.threshold.value = -6;
  comp.knee.value = 10;
  comp.ratio.value = 6;
  masterGain.connect(comp);
  comp.connect(offlineCtx.destination);

  let prevVoice: { gain: GainNode; source: AudioBufferSourceNode } | null = null;

  for (let bar = 0; bar < bars; bar++) {
    const barStartSec = bar * barDurSec;
    for (let slotIdx = 0; slotIdx < slots.length; slotIdx++) {
      const slot = slots[slotIdx];
      const stepIndex = slotIdx * stepsPerSlot;
      const swingSec = getSwingOffsetMs(stepIndex, bpm, swing) / 1000;
      const startTime = barStartSec + stepIndex * baseStepSec + swingSec;

      if (slot.muted) {
        if (prevVoice) {
          try {
            prevVoice.gain.gain.setValueAtTime(0.0001, startTime + 0.015);
            prevVoice.source.stop(startTime + 0.02);
          } catch (_) {}
          prevVoice = null;
        }
        continue;
      }

      const slice = slices[slot.sliceIndex % slices.length];
      if (!slice) continue;

      if (prevVoice) {
        try {
          prevVoice.gain.gain.setValueAtTime(0.0001, startTime + 0.012);
          prevVoice.source.stop(startTime + 0.018);
        } catch (_) {}
        prevVoice = null;
      }

      const useReverse = slot.reverse !== pad.reverse;
      const buf = useReverse ? revBuffer : fwdBuffer;
      const source = offlineCtx.createBufferSource();
      source.buffer = buf;

      const rate = semitonesToPlaybackRate(pad.tune + slot.pitch, pad.fineTune);
      source.playbackRate.setValueAtTime(rate, startTime);

      const filter = offlineCtx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(Math.max(120, Math.min(18000, pad.filterCutoff)), startTime);
      filter.Q.setValueAtTime(pad.filterQ, startTime);

      const gain = offlineCtx.createGain();
      const targetGain = Math.max(0.05, Math.min(1.5, pad.gain * (slotIdx % 4 === 0 ? 0.96 : 0.88)));
      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.linearRampToValueAtTime(targetGain, startTime + 0.005);

      // Slice boundaries map cleanly even when reversed
      const startFrac = useReverse ? 1 - slice.endNorm : slice.startNorm;
      const endFrac = useReverse ? 1 - slice.startNorm : slice.endNorm;
      const offsetSec = Math.max(0, Math.min(buf.duration - 0.01, startFrac * buf.duration));
      const sliceSpanSec = Math.max(0.03, (endFrac - startFrac) * buf.duration);
      const maxPlaySec = Math.min(sliceSpanSec, Math.max(0.06, slotDurSec * rate * 1.12));
      const realDur = maxPlaySec / Math.max(0.2, rate);

      gain.gain.setValueAtTime(targetGain, startTime + Math.max(0.01, realDur - 0.015));
      gain.gain.linearRampToValueAtTime(0.0001, startTime + realDur);

      source.connect(filter);
      filter.connect(gain);
      gain.connect(masterGain);
      source.start(startTime, offsetSec, maxPlaySec);

      prevVoice = { gain, source };
    }
  }

  masterGain.gain.setValueAtTime(masterVolume, Math.max(0, renderDurSec - 0.025));
  masterGain.gain.linearRampToValueAtTime(0.0001, renderDurSec);

  const rendered = await offlineCtx.startRendering();
  const left = rendered.getChannelData(0);
  const right = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : left;
  const wavBytes = encodeStereoPcmToWav(left, right, rendered.sampleRate);
  const blob = new Blob([wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' });

  return {
    audioBuffer: rendered,
    buffer: rendered,
    blob,
    filename: buildWavFilename(`${pad.shortLabel}-chop-flip`, bpm, bars),
    durationSec: Number(renderDurSec.toFixed(2)),
    byteLength: wavBytes.byteLength,
  };
}
