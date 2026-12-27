/**
 * Dual-engine Web Audio synthesizer for CRTE Granular:
 *  1. Grains engine — overlapping Hann-windowed pitch-locked grains weighted by Circles A/B
 *     and steered by the 2D playhead cursor (Swarm / Walk / Chop / Drift).
 *  2. Synth engine  — polyphonic Wave-Field Resynthesis using a 32-harmonic PeriodicWave
 *     extracted from the active sample cell, dual detuned oscillators, sub oscillator,
 *     soft-saturation drive waveshaper, lowpass filter, and attack/release envelope.
 *
 * Blended via an equal-power crossfade (`patch.blend`: 0 = 100% Grains, 1 = 100% Synth).
 * Also renders both engines offline (`OfflineAudioContext`) for Bounce → Pad / WAV export.
 */
import { extractHarmonics, extractPeriodicWave } from './analyze';
import {
  computeCircleWeights,
  computeGrainPlaybackRate,
  type CrteCircle,
  type CrteSampleNode,
} from './crteEngine';
import { createDefaultPatch } from './dice';
import {
  computeEqualPowerBlend,
  createInitialPlayhead,
  makeDriveCurve,
  selectNearestCell,
  stepPlayhead,
  type PlayheadState,
} from './playhead';
import type { CrtePatch } from './types';
import type { NoteEvent } from '../harmony/types';

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function buildHannCurve(length = 64): Float32Array {
  const curve = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    curve[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (length - 1));
  }
  return curve;
}

const HANN_CURVE = buildHannCurve(64);

function makeReversedBuffer(ctx: BaseAudioContext, source: AudioBuffer): AudioBuffer {
  const rev = ctx.createBuffer(source.numberOfChannels, source.length, source.sampleRate);
  for (let ch = 0; ch < source.numberOfChannels; ch++) {
    const src = source.getChannelData(ch);
    const dst = rev.getChannelData(ch);
    for (let i = 0, j = src.length - 1; i < src.length; i++, j--) {
      dst[i] = src[j];
    }
  }
  return rev;
}

function weightedPick(
  weights: { id: string; total: number }[],
  randVal: number,
): string | null {
  if (weights.length === 0) return null;
  const total = weights.reduce((s, e) => s + e.total, 0);
  if (total <= 0) return weights[0].id;
  let target = randVal * total;
  for (const entry of weights) {
    target -= entry.total;
    if (target <= 0) return entry.id;
  }
  return weights[weights.length - 1].id;
}

const MODE_REVERSE_PROB: Readonly<Record<CrtePatch['mode'], number>> = {
  swarm: 0.14,
  walk: 0.04,
  chop: 0.08,
  drift: 0.42,
};

interface ActiveSynthVoice {
  midi: number;
  osc1: OscillatorNode;
  osc2: OscillatorNode;
  subOsc: OscillatorNode;
  subGain: GainNode;
  env: GainNode;
  filter: BiquadFilterNode;
  drive: WaveShaperNode;
  waveId: string | null;
  releasing: boolean;
  releaseTimer: number | null;
}

export interface CrteRuntimeState {
  nodes: CrteSampleNode[];
  circleA: CrteCircle;
  circleB: CrteCircle;
  patch: CrtePatch;
}

export class CrteGranularSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private grainsBus: GainNode | null = null;
  private grainsFilter: BiquadFilterNode | null = null;
  private synthBus: GainNode | null = null;

  private buffers = new Map<string, AudioBuffer>();
  private reversedBuffers = new Map<string, AudioBuffer>();
  private waves = new Map<string, PeriodicWave>();

  private heldNotes = new Set<number>();
  private liveNotes = new Map<number, NoteEvent>();
  private liveCycle = -1;
  private liveVolume = 1;
  private releaseTails = new Set<ActiveSynthVoice>();
  private activeSynthVoices = new Map<number, ActiveSynthVoice>();
  private activeGrainNodes = new Set<AudioBufferSourceNode>();
  private grainTimerId: number | null = null;
  private playheadTimerId: number | null = null;
  private playhead: PlayheadState = createInitialPlayhead(0.34, 0.48);
  private activeCellId: string | null = null;

  private state: CrteRuntimeState = {
    nodes: [],
    circleA: { x: 0.34, y: 0.48, radius: 0.24, enabled: true, gain: 0.85 },
    circleB: { x: 0.72, y: 0.44, radius: 0.2, enabled: false, gain: 0.65 },
    patch: createDefaultPatch(),
  };

  private onGrainSpawn?: (sampleId: string, circle: 'A' | 'B') => void;
  private onPlayheadMove?: (x: number, y: number, activeCellId: string | null) => void;

  public attach(ctx: AudioContext, destination: AudioNode): void {
    if (this.ctx === ctx && this.masterGain) {
      try {
        this.masterGain.disconnect();
        this.masterGain.connect(destination);
      } catch {
        /* ignore reconnect race */
      }
      return;
    }
    this.dispose();
    this.ctx = ctx;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.8;

    this.grainsBus = ctx.createGain();
    this.grainsFilter = ctx.createBiquadFilter();
    this.grainsFilter.type = 'lowpass';
    this.grainsFilter.frequency.value = clamp(this.state.patch.grains.cutoff, 200, 16000);
    this.grainsFilter.Q.value = 0.7;
    this.grainsFilter.connect(this.grainsBus).connect(this.masterGain);

    this.synthBus = ctx.createGain();
    this.synthBus.connect(this.masterGain);
    this.masterGain.connect(destination);

    this.applyBlend(this.state.patch.blend);

    // Re-extract PeriodicWaves for any buffers already loaded on this context
    for (const [id, buf] of this.buffers) {
      if (!this.waves.has(id)) {
        try {
          this.waves.set(id, extractPeriodicWave(ctx, buf, 0.35));
        } catch {
          /* ignore invalid buffer */
        }
      }
    }
  }

  public setOnGrainSpawn(cb?: (sampleId: string, circle: 'A' | 'B') => void): void {
    this.onGrainSpawn = cb;
  }

  public setOnPlayheadMove(
    cb?: (x: number, y: number, activeCellId: string | null) => void,
  ): void {
    this.onPlayheadMove = cb;
  }

  public getCursor(): { x: number; y: number } {
    return { x: this.playhead.x, y: this.playhead.y };
  }

  public getActiveCellId(): string | null {
    return this.activeCellId;
  }

  public setCursor(x: number, y: number): void {
    this.playhead.x = clamp(x, 0.05, 0.95);
    this.playhead.y = clamp(y, 0.05, 0.95);
    this.refreshActiveCell();
    this.onPlayheadMove?.(this.playhead.x, this.playhead.y, this.activeCellId);
  }

  public setBuffer(id: string, buffer: AudioBuffer): void {
    this.buffers.set(id, buffer);
    this.reversedBuffers.delete(id);
    if (this.ctx) {
      try {
        this.waves.set(id, extractPeriodicWave(this.ctx, buffer, 0.35));
      } catch {
        this.waves.delete(id);
      }
    }
  }

  public removeBuffer(id: string): void {
    this.buffers.delete(id);
    this.reversedBuffers.delete(id);
    this.waves.delete(id);
    if (this.activeCellId === id) {
      this.activeCellId = null;
      this.refreshActiveCell();
    }
  }

  public clearBuffers(): void {
    this.buffers.clear();
    this.reversedBuffers.clear();
    this.waves.clear();
    this.activeCellId = null;
  }

  public getBuffer(id: string): AudioBuffer | undefined {
    return this.buffers.get(id);
  }

  public hasWave(id: string): boolean {
    return this.waves.has(id);
  }

  public updateState(next: CrteRuntimeState): void {
    this.state = next;
    this.refreshActiveCell();
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    this.applyBlend(next.patch.blend);

    if (this.grainsFilter) {
      this.grainsFilter.frequency.setTargetAtTime(
        clamp(next.patch.grains.cutoff, 200, 16000),
        now,
        0.025,
      );
    }

    // Live-update every active Synth voice as sliders move
    const { synth } = next.patch;
    const driveCurve = makeDriveCurve(synth.drive);
    const activeWave = this.activeCellId ? this.waves.get(this.activeCellId) : undefined;
    for (const voice of this.activeSynthVoices.values()) {
      if (voice.releasing) continue;
      voice.filter.frequency.setTargetAtTime(clamp(synth.cutoff, 200, 14000), now, 0.025);
      voice.osc1.detune.setTargetAtTime(-synth.detune, now, 0.02);
      voice.osc2.detune.setTargetAtTime(synth.detune, now, 0.02);
      voice.subGain.gain.setTargetAtTime(synth.subLevel * 0.5, now, 0.02);
      voice.drive.curve = driveCurve;
      if (activeWave && this.activeCellId && voice.waveId !== this.activeCellId) {
        try {
          voice.osc1.setPeriodicWave(activeWave);
          voice.osc2.setPeriodicWave(activeWave);
          voice.waveId = this.activeCellId;
        } catch {
          /* ignore wave swap race */
        }
      }
    }
  }

  private applyBlend(blend: number): void {
    if (!this.ctx || !this.grainsBus || !this.synthBus) return;
    const now = this.ctx.currentTime;
    const { grains, synth } = computeEqualPowerBlend(blend);
    this.grainsBus.gain.setTargetAtTime(grains, now, 0.02);
    this.synthBus.gain.setTargetAtTime(synth, now, 0.02);
  }

  private refreshActiveCell(): void {
    const tonal = this.state.nodes.filter((n) => n.bucket === 'tonal');
    const nearest = selectNearestCell(tonal, this.playhead);
    this.activeCellId = nearest?.id ?? null;
  }

  /** Dry one-shot audition when a user clicks a dot or list entry. */
  public auditionSample(id: string): void {
    if (!this.ctx || !this.masterGain) return;
    const buf = this.buffers.get(id);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    const now = this.ctx.currentTime;
    const dur = Math.min(buf.duration, 1.5);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.55, now + 0.015);
    g.gain.setValueAtTime(0.55, Math.max(now + 0.02, now + dur - 0.06));
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    src.connect(g).connect(this.masterGain);
    this.activeGrainNodes.add(src);
    src.onended = () => this.activeGrainNodes.delete(src);
    src.start(now);
    src.stop(now + dur + 0.02);
  }

  public noteOn(midi: number, velocity = 0.85): void {
    const note = Math.round(midi);
    this.heldNotes.add(note);
    this.refreshActiveCell();
    this.startSynthVoice(note, velocity);
    this.ensureSchedulersRunning();
  }

  public noteOff(midi: number): void {
    const note = Math.round(midi);
    this.heldNotes.delete(note);
    this.releaseSynthVoice(note);
    if (this.heldNotes.size === 0) {
      this.stopSchedulers();
    }
  }

  public setHeldNotes(midis: readonly number[], velocity = 0.85): void {
    const nextSet = new Set(midis.map((m) => Math.round(m)));
    for (const prev of [...this.heldNotes]) {
      if (!nextSet.has(prev)) {
        this.heldNotes.delete(prev);
        this.releaseSynthVoice(prev);
      }
    }
    for (const m of nextSet) {
      if (!this.heldNotes.has(m)) {
        this.heldNotes.add(m);
        this.startSynthVoice(m, velocity);
      }
    }
    this.refreshActiveCell();
    if (this.heldNotes.size > 0) this.ensureSchedulersRunning();
    else this.stopSchedulers();
  }

  public followHarmony = (notes: NoteEvent[], volume: number, cycle: number): void => {
    if (!this.ctx || !this.masterGain) return;
    if (volume <= 0) {
      if (this.liveCycle >= 0) this.stopAll();
      return;
    }
    if (this.liveVolume !== volume) {
      this.liveVolume = volume;
      this.masterGain.gain.setTargetAtTime(0.8 * volume, this.ctx.currentTime, 0.01);
    }
    const sounding = new Map(notes.map((note) => [note.midi, note]));
    for (const midi of this.liveNotes.keys()) {
      if (!sounding.has(midi)) this.noteOff(midi);
    }
    for (const [midi, note] of sounding) {
      if (cycle !== this.liveCycle || this.liveNotes.get(midi)?.time !== note.time) {
        this.noteOn(midi, note.velocity);
      }
    }
    this.liveNotes = sounding;
    this.liveCycle = cycle;
  };

  public stopAll(): void {
    this.liveNotes.clear();
    this.liveCycle = -1;
    this.liveVolume = 1;
    if (this.ctx && this.masterGain) this.masterGain.gain.setTargetAtTime(0.8, this.ctx.currentTime, 0.01);
    for (const voice of this.releaseTails) voice.env.disconnect();
    this.releaseTails.clear();
    this.heldNotes.clear();
    this.stopSchedulers();
    for (const midi of [...this.activeSynthVoices.keys()]) {
      this.releaseSynthVoice(midi, true);
    }
    for (const src of this.activeGrainNodes) {
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
    }
    this.activeGrainNodes.clear();
  }

  public dispose(): void {
    this.stopAll();
    try {
      this.grainsFilter?.disconnect();
      this.grainsBus?.disconnect();
      this.synthBus?.disconnect();
      this.masterGain?.disconnect();
    } catch {
      /* ignore disconnect errors */
    }
    this.grainsFilter = null;
    this.grainsBus = null;
    this.synthBus = null;
    this.masterGain = null;
    this.ctx = null;
  }

  private startSynthVoice(midi: number, velocity: number): void {
    if (!this.ctx || !this.synthBus) return;
    if (this.activeSynthVoices.has(midi)) {
      this.releaseSynthVoice(midi, true);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    const now = this.ctx.currentTime;
    const freq = midiToFreq(midi);
    const { synth } = this.state.patch;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(clamp(synth.cutoff, 200, 14000), now);
    filter.Q.value = 0.8;

    const drive = this.ctx.createWaveShaper();
    drive.curve = makeDriveCurve(synth.drive);
    drive.oversample = '2x';

    const env = this.ctx.createGain();
    const polyScale = 1 / Math.sqrt(Math.max(1, this.heldNotes.size));
    const peak = clamp(0.32 * velocity * polyScale, 0.04, 0.36);
    const atk = clamp(synth.attack, 0.005, 2.0);
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peak, now + atk);

    filter.connect(drive).connect(env).connect(this.synthBus);

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subGain.gain.value = clamp(synth.subLevel, 0, 1) * 0.5;

    const waveId = this.activeCellId;
    const wave = waveId ? this.waves.get(waveId) : undefined;
    if (wave) {
      osc1.setPeriodicWave(wave);
      osc2.setPeriodicWave(wave);
    } else {
      osc1.type = 'sawtooth';
      osc2.type = 'triangle';
    }

    osc1.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq, now);
    osc1.detune.setValueAtTime(-synth.detune, now);
    osc2.detune.setValueAtTime(synth.detune, now);

    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(freq * 0.5, now);

    osc1.connect(filter);
    osc2.connect(filter);
    subOsc.connect(subGain).connect(filter);

    osc1.start(now);
    osc2.start(now);
    subOsc.start(now);

    this.activeSynthVoices.set(midi, {
      midi,
      osc1,
      osc2,
      subOsc,
      subGain,
      env,
      filter,
      drive,
      waveId: wave ? waveId : null,
      releasing: false,
      releaseTimer: null,
    });
  }

  private releaseSynthVoice(midi: number, immediate = false): void {
    const voice = this.activeSynthVoices.get(midi);
    if (!voice || !this.ctx) return;
    this.activeSynthVoices.delete(midi);
    voice.releasing = true;
    this.releaseTails.add(voice);
    if (voice.releaseTimer !== null) {
      window.clearTimeout(voice.releaseTimer);
      voice.releaseTimer = null;
    }

    const now = this.ctx.currentTime;
    const rel = immediate ? 0.04 : clamp(this.state.patch.synth.release, 0.05, 3.0);
    try {
      voice.env.gain.cancelScheduledValues(now);
      voice.env.gain.setValueAtTime(Math.max(0.0001, voice.env.gain.value), now);
      voice.env.gain.exponentialRampToValueAtTime(0.0001, now + rel);
      const stopAt = now + rel + 0.04;
      voice.osc1.stop(stopAt);
      voice.osc2.stop(stopAt);
      voice.subOsc.stop(stopAt);
    } catch {
      /* ignore already stopped oscillators */
    }
    voice.releaseTimer = window.setTimeout(() => {
      this.releaseTails.delete(voice);
      try {
        voice.osc1.disconnect();
        voice.osc2.disconnect();
        voice.subOsc.disconnect();
        voice.subGain.disconnect();
        voice.filter.disconnect();
        voice.drive.disconnect();
        voice.env.disconnect();
      } catch {
        /* already cleaned up */
      }
    }, Math.ceil((rel + 0.1) * 1000));
  }

  private ensureSchedulersRunning(): void {
    if (this.grainTimerId === null) {
      const tickGrain = () => {
        if (!this.ctx || !this.grainsFilter || this.heldNotes.size === 0) {
          this.stopSchedulers();
          return;
        }
        this.spawnGrainTick();
        const density = clamp(this.state.patch.grains.density, 2, 40);
        const modeScale = this.state.patch.mode === 'drift' ? 1.35 : this.state.patch.mode === 'chop' ? 0.9 : 1;
        const nextMs = clamp((1000 / density) * modeScale * (0.8 + Math.random() * 0.4), 20, 480);
        this.grainTimerId = window.setTimeout(tickGrain, nextMs);
      };
      tickGrain();
    }

    if (this.playheadTimerId === null) {
      this.playheadTimerId = window.setInterval(() => {
        const tonal = this.state.nodes.filter((n) => n.bucket === 'tonal');
        if (tonal.length === 0 || this.heldNotes.size === 0) return;
        this.playhead = stepPlayhead(
          this.playhead,
          this.state.patch.mode,
          tonal,
          performance.now(),
        );
        const nearest = selectNearestCell(tonal, this.playhead);
        const prevCellId = this.activeCellId;
        this.activeCellId = nearest?.id ?? null;

        // Swap live Synth PeriodicWave when playhead moves across sample cells
        if (this.activeCellId && this.activeCellId !== prevCellId) {
          const nextWave = this.waves.get(this.activeCellId);
          if (nextWave) {
            for (const voice of this.activeSynthVoices.values()) {
              if (!voice.releasing) {
                try {
                  voice.osc1.setPeriodicWave(nextWave);
                  voice.osc2.setPeriodicWave(nextWave);
                  voice.waveId = this.activeCellId;
                } catch {
                  /* ignore wave swap race */
                }
              }
            }
          }
        }
        this.onPlayheadMove?.(this.playhead.x, this.playhead.y, this.activeCellId);
      }, 60);
    }
  }

  private stopSchedulers(): void {
    if (this.grainTimerId !== null) {
      window.clearTimeout(this.grainTimerId);
      this.grainTimerId = null;
    }
    if (this.playheadTimerId !== null) {
      window.clearInterval(this.playheadTimerId);
      this.playheadTimerId = null;
    }
  }

  private spawnGrainTick(): void {
    if (!this.ctx || !this.grainsFilter || this.activeGrainNodes.size > 48) return;
    const { nodes, circleA, circleB, patch } = this.state;
    const { grains, mode } = patch;
    const weights = computeCircleWeights(nodes, circleA, circleB);

    // Pick sample from Circle A/B weights, falling back to nearest playhead cell
    let chosen: string | null = null;
    let circleTag: 'A' | 'B' = 'A';
    let layerAmp = 0.85;

    if (mode === 'chop' && this.activeCellId && Math.random() < 0.6) {
      chosen = this.activeCellId;
    } else if (weights.combined.length > 0) {
      chosen = weightedPick(weights.combined, Math.random());
      const entry = weights.combined.find((e) => e.id === chosen);
      if (entry) {
        circleTag = entry.weightB > entry.weightA ? 'B' : 'A';
        layerAmp = clamp(entry.weightA + entry.weightB, 0.2, 1.3);
      }
    } else {
      chosen = this.activeCellId;
    }

    if (!chosen) return;
    const node = nodes.find((n) => n.id === chosen);
    const rawBuf = this.buffers.get(chosen);
    if (!node || !rawBuf) return;

    const noteArray = [...this.heldNotes];
    const targetMidi = noteArray[Math.floor(Math.random() * noteArray.length)];

    const isRev = Math.random() < MODE_REVERSE_PROB[mode];
    let buf = rawBuf;
    if (isRev) {
      let cached = this.reversedBuffers.get(chosen);
      if (!cached) {
        cached = makeReversedBuffer(this.ctx, rawBuf);
        this.reversedBuffers.set(chosen, cached);
      }
      buf = cached;
    }

    const rate = computeGrainPlaybackRate(
      targetMidi + grains.pitch,
      node.detectedMidi,
      node.centsOffset,
    );
    const modeSizeMult = mode === 'drift' ? 1.6 : mode === 'chop' ? 0.72 : 1;
    const grainSec = clamp(grains.size * modeSizeMult, 0.015, 0.65);
    const maxOffset = Math.max(0.01, buf.duration - grainSec * Math.max(0.5, Math.min(rate, 2)));
    const sprayJitter = (Math.random() * 2 - 1) * clamp(grains.spread, 0, 1) * 0.45;
    const walkOffset = mode === 'walk' ? (this.playhead.x - 0.5) * 0.35 : 0;
    const chopOffset =
      mode === 'chop' ? Math.floor((grains.position + sprayJitter + 1) * 16 % 16) / 16 : grains.position + sprayJitter + walkOffset;
    const offsetNorm = clamp(chopOffset, 0, 0.96);
    const startOffset = offsetNorm * maxOffset;

    const polyScale = 1 / Math.sqrt(Math.max(1, noteArray.length));
    const now = this.ctx.currentTime + 0.005;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;

    const env = this.ctx.createGain();
    const peakGain = clamp(0.32 * polyScale * layerAmp, 0.03, 0.45);
    const scaledCurve = new Float32Array(HANN_CURVE.length);
    for (let i = 0; i < HANN_CURVE.length; i++) scaledCurve[i] = HANN_CURVE[i] * peakGain;
    env.gain.setValueCurveAtTime(scaledCurve, now, grainSec);

    const pan = this.ctx.createStereoPanner();
    pan.pan.value = (Math.random() * 2 - 1) * (mode === 'drift' ? 0.65 : 0.45);

    src.connect(env).connect(pan).connect(this.grainsFilter);
    this.activeGrainNodes.add(src);
    src.onended = () => {
      this.activeGrainNodes.delete(src);
      try {
        src.disconnect();
        env.disconnect();
        pan.disconnect();
      } catch {
        /* already cleaned up */
      }
    };

    try {
      src.start(now, startOffset, grainSec * Math.min(rate, 4) + 0.02);
      this.onGrainSpawn?.(chosen, circleTag);
    } catch {
      this.activeGrainNodes.delete(src);
    }
  }

  /**
   * Render a held chord or the exact beat length and note gates of a Harmony Lab part
   * so users can bounce CRTE output straight into an MPC pad or WAV file.
   */
  public async renderOfflineTexture(opts: {
    bpm: number;
    bars: number;
    progression?: readonly NoteEvent[];
    heldMidis: readonly number[];
    sampleRate?: number;
  }): Promise<AudioBuffer | null> {
    const { nodes, circleA, circleB, patch } = this.state;
    const weights = computeCircleWeights(nodes, circleA, circleB);
    const tonal = nodes.filter((n) => n.bucket === 'tonal');
    if (weights.combined.length === 0 && tonal.length === 0) return null;

    const midis = opts.heldMidis.length > 0 ? opts.heldMidis : [57, 60, 64, 67];
    const sr = opts.sampleRate ?? 44100;
    const secondsPerBeat = 60 / Math.max(20, opts.bpm);
    const durationSec = opts.bars * 4 * secondsPerBeat;
    if (durationSec <= 0 || opts.progression?.length === 0) return null;
    const events = opts.progression ?? midis.map((midi) => ({
      midi, time: 0, duration: opts.bars * 4, velocity: 1,
    }));
    const totalFrames = Math.ceil(durationSec * sr);

    const offline = new OfflineAudioContext(2, totalFrames, sr);
    const master = offline.createGain();
    master.gain.value = 0.85;
    master.connect(offline.destination);

    const { grains: blendG, synth: blendS } = computeEqualPowerBlend(patch.blend);

    // --- 1. Offline Grains Bus ---
    const grainsBus = offline.createGain();
    grainsBus.gain.value = blendG;
    const gFilter = offline.createBiquadFilter();
    gFilter.type = 'lowpass';
    gFilter.frequency.value = clamp(patch.grains.cutoff, 200, 16000);
    gFilter.Q.value = 0.7;
    gFilter.connect(grainsBus).connect(master);

    if (blendG > 0.01) {
      const density = clamp(patch.grains.density, 2, 40);
      const stepSec = 1 / density;
      const modeSizeMult = patch.mode === 'drift' ? 1.6 : patch.mode === 'chop' ? 0.72 : 1;
      const grainSec = clamp(patch.grains.size * modeSizeMult, 0.015, 0.65);
      const revCache = new Map<string, AudioBuffer>();
      let t = 0;
      let idx = 0;
      while (t < durationSec - 0.02) {
        const beat = t / secondsPerBeat;
        const sounding = events.filter((note) => note.time <= beat && beat < note.time + note.duration);
        if (!sounding.length) {
          t += Math.min(stepSec, 0.01);
          continue;
        }
        const targetMidi = sounding[idx % sounding.length].midi;
        const polyScale = 1 / Math.sqrt(sounding.length);
        idx++;
        const chosen =
          weights.combined.length > 0
            ? weightedPick(weights.combined, Math.random())
            : tonal[idx % tonal.length]?.id ?? null;
        if (!chosen) {
          t += stepSec;
          continue;
        }
        const node = nodes.find((n) => n.id === chosen);
        const rawBuf = this.buffers.get(chosen);
        if (!node || !rawBuf) {
          t += stepSec;
          continue;
        }
        let buf = rawBuf;
        if (Math.random() < MODE_REVERSE_PROB[patch.mode]) {
          let rev = revCache.get(chosen);
          if (!rev) {
            rev = makeReversedBuffer(offline, rawBuf);
            revCache.set(chosen, rev);
          }
          buf = rev;
        }
        const rate = computeGrainPlaybackRate(
          targetMidi + patch.grains.pitch,
          node.detectedMidi,
          node.centsOffset,
        );
        const maxOffset = Math.max(0.01, buf.duration - grainSec * Math.max(0.5, Math.min(rate, 2)));
        const offsetNorm = clamp(
          patch.grains.position + (Math.random() * 2 - 1) * clamp(patch.grains.spread, 0, 1) * 0.45,
          0,
          0.96,
        );
        const src = offline.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = rate;

        const env = offline.createGain();
        const peak = clamp(0.32 * polyScale, 0.04, 0.42);
        const scaled = new Float32Array(HANN_CURVE.length);
        for (let i = 0; i < HANN_CURVE.length; i++) scaled[i] = HANN_CURVE[i] * peak;
        const gDur = Math.min(grainSec, Math.max(0.02, durationSec - t));
        env.gain.setValueCurveAtTime(scaled, t, gDur);

        const pan = offline.createStereoPanner();
        pan.pan.value = (Math.random() * 2 - 1) * 0.45;
        src.connect(env).connect(pan).connect(gFilter);
        src.start(t, offsetNorm * maxOffset, gDur * Math.min(rate, 4) + 0.02);

        t += stepSec * (0.85 + Math.random() * 0.3);
      }
    }

    // --- 2. Offline Wave-Field Synth Bus ---
    if (blendS > 0.01) {
      const synthBus = offline.createGain();
      synthBus.gain.value = blendS;
      synthBus.connect(master);

      const primaryId =
        this.activeCellId ?? weights.combined[0]?.id ?? tonal[0]?.id ?? null;
      const primaryBuf = primaryId ? this.buffers.get(primaryId) : undefined;
      let offlineWave: PeriodicWave | null = null;
      if (primaryBuf) {
        const { real, imag } = extractHarmonics(primaryBuf.getChannelData(0), 0.35, 256, 32);
        offlineWave = offline.createPeriodicWave(
          real as Float32Array<ArrayBuffer>,
          imag as Float32Array<ArrayBuffer>,
          { disableNormalization: false },
        );
      }

      const driveCurve = makeDriveCurve(patch.synth.drive);
      for (const { midi, time, duration, velocity } of events) {
        const start = time * secondsPerBeat;
        const end = Math.min(durationSec, start + duration * secondsPerBeat);
        if (end <= start) continue;
        const polyphony = events.filter((n) => n.time <= time && time < n.time + n.duration).length;
        const peak = clamp(0.28 * velocity / Math.sqrt(polyphony), 0.001, 0.32);
        const atk = Math.min((end - start) * 0.4, clamp(patch.synth.attack, 0.005, 2));
        const rel = Math.min((end - start) * 0.4, clamp(patch.synth.release, 0.05, 3));
        const freq = midiToFreq(midi);
        const filter = offline.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = clamp(patch.synth.cutoff, 200, 14000);
        filter.Q.value = 0.8;

        const drive = offline.createWaveShaper();
        drive.curve = driveCurve;
        drive.oversample = '2x';

        const env = offline.createGain();
        env.gain.setValueAtTime(0.0001, start);
        env.gain.linearRampToValueAtTime(peak, start + atk);
        env.gain.setValueAtTime(peak, end - rel);
        env.gain.exponentialRampToValueAtTime(0.0001, end);

        filter.connect(drive).connect(env).connect(synthBus);

        const osc1 = offline.createOscillator();
        const osc2 = offline.createOscillator();
        const subOsc = offline.createOscillator();
        const subGain = offline.createGain();
        subGain.gain.value = clamp(patch.synth.subLevel, 0, 1) * 0.5;

        if (offlineWave) {
          osc1.setPeriodicWave(offlineWave);
          osc2.setPeriodicWave(offlineWave);
        } else {
          osc1.type = 'sawtooth';
          osc2.type = 'triangle';
        }

        osc1.frequency.value = freq;
        osc2.frequency.value = freq;
        osc1.detune.value = -patch.synth.detune;
        osc2.detune.value = patch.synth.detune;
        subOsc.type = 'sine';
        subOsc.frequency.value = freq * 0.5;

        osc1.connect(filter);
        osc2.connect(filter);
        subOsc.connect(subGain).connect(filter);

        osc1.start(start);
        osc2.start(start);
        subOsc.start(start);
        osc1.stop(end);
        osc2.stop(end);
        subOsc.stop(end);
      }
    }

    const rendered = await offline.startRendering();
    // Apply gentle 25 ms fade in/out for seamless loop boundaries
    const fadeLen = Math.min(Math.floor(sr * 0.025), Math.floor(rendered.length / 8));
    for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
      const data = rendered.getChannelData(ch);
      for (let i = 0; i < fadeLen; i++) {
        const ramp = i / Math.max(1, fadeLen);
        data[i] *= ramp;
        data[data.length - 1 - i] *= ramp;
      }
    }
    return rendered;
  }
}

/** Singleton instance for the CRTE Granular screen. */
export const crteSynth = new CrteGranularSynth();
