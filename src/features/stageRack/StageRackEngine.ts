import { RotarySpeakerNode } from './rotarySpeaker';
import { StageEffectsRouter } from './stageEffects';
import { DRAWBAR_HARMONICS, PianoLayerConfig, StageProgram } from './types';

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function buildOrganHarmonics(drawbars: readonly number[]): {
  real: Float32Array<ArrayBuffer>;
  imag: Float32Array<ArrayBuffer>;
} {
  const real = new Float32Array(new ArrayBuffer(17 * Float32Array.BYTES_PER_ELEMENT));
  const imag = new Float32Array(new ArrayBuffer(17 * Float32Array.BYTES_PER_ELEMENT));
  drawbars.forEach((level, idx) => {
    const h = DRAWBAR_HARMONICS[idx];
    const clamped = Math.max(0, Math.min(8, level));
    if (h && h < imag.length) {
      imag[h] += (clamped / 8) * 0.45;
    }
  });
  return { real, imag };
}

export class StageRackEngine {
  private ctx: AudioContext;
  private program: StageProgram;
  private fxRouter: StageEffectsRouter;
  private rotary: RotarySpeakerNode;
  private organWave: PeriodicWave;
  private activeNotes = new Map<number, (() => void)[]>();

  constructor(ctx: AudioContext, initial: StageProgram, destination?: AudioNode) {
    this.ctx = ctx;
    this.program = initial;
    this.fxRouter = new StageEffectsRouter(ctx, destination);
    this.rotary = new RotarySpeakerNode(ctx);
    this.rotary.output.connect(this.fxRouter.organIn);

    this.organWave = this.buildOrganWave(initial.organ.drawbars);
    this.updateProgram(initial);
  }

  public get outputNode(): GainNode {
    return this.fxRouter.output;
  }

  private buildOrganWave(drawbars: readonly number[]): PeriodicWave {
    const { real, imag } = buildOrganHarmonics(drawbars);
    return this.ctx.createPeriodicWave(real, imag, { disableNormalization: false });
  }

  public updateProgram(next: StageProgram) {
    this.program = next;
    this.organWave = this.buildOrganWave(next.organ.drawbars);
    this.rotary.setSpeed(next.organ.rotarySpeed);
    this.rotary.setDrive(next.organ.rotaryDrive);
    this.fxRouter.update(next.fx);
  }

  public noteOn(midi: number, velocity = 0.85) {
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.noteOff(midi);

    const vel = Math.max(0.05, Math.min(1, velocity));
    const stoppers: (() => void)[] = [];
    const { pianoA, pianoB, synth, organ } = this.program;

    if (pianoA.enabled) stoppers.push(this.spawnPianoLayer(midi, vel, pianoA));
    if (pianoB.enabled) stoppers.push(this.spawnPianoLayer(midi, vel, pianoB));
    if (synth.enabled) stoppers.push(this.spawnSynthVoice(midi, vel));
    if (organ.enabled) stoppers.push(this.spawnOrganVoice(midi, vel));

    this.activeNotes.set(midi, stoppers);
  }

  public noteOff(midi: number) {
    const stoppers = this.activeNotes.get(midi);
    if (stoppers) {
      stoppers.forEach((fn) => fn());
      this.activeNotes.delete(midi);
    }
  }

  public stopAll() {
    this.activeNotes.forEach((list) => list.forEach((fn) => fn()));
    this.activeNotes.clear();
  }

  /** Synthesizes Grand, Upright, Rhodes (FM tine), Wurli, or Clavinet */
  private spawnPianoLayer(midi: number, vel: number, cfg: PianoLayerConfig): () => void {
    const now = this.ctx.currentTime;
    const freq = midiToFreq(midi + cfg.octave * 12);

    const carrier = this.ctx.createOscillator();
    const mod = this.ctx.createOscillator();
    const modGain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    const amp = this.ctx.createGain();

    filter.type = 'lowpass';
    const baseCut = 900 + cfg.brightness * 6500 * vel;
    filter.frequency.setValueAtTime(baseCut, now);

    if (cfg.model === 'rhodes' || cfg.model === 'wurli') {
      // Classic FM electric piano bell/tine
      carrier.type = 'sine';
      mod.type = 'sine';
      mod.frequency.setValueAtTime(freq * (cfg.model === 'rhodes' ? 7 : 4), now);
      modGain.gain.setValueAtTime(freq * (cfg.model === 'rhodes' ? 1.4 : 2.1) * vel, now);
      modGain.gain.exponentialRampToValueAtTime(0.01, now + 0.28);
      mod.connect(modGain).connect(carrier.frequency);
    } else if (cfg.model === 'clav') {
      carrier.type = 'sawtooth';
      filter.Q.value = 3.2;
      filter.frequency.exponentialRampToValueAtTime(450, now + 0.25);
    } else {
      // Acoustic Grand / Upright approximation (warm harmonic body + hammer decay)
      carrier.type = cfg.model === 'grand' ? 'triangle' : 'sawtooth';
      mod.type = 'sine';
      mod.frequency.setValueAtTime(freq * 2, now);
      modGain.gain.setValueAtTime(freq * 0.65 * vel, now);
      modGain.gain.exponentialRampToValueAtTime(0.01, now + 0.14);
      mod.connect(modGain).connect(carrier.frequency);
      filter.frequency.exponentialRampToValueAtTime(Math.max(400, baseCut * 0.35), now + 1.4);
    }

    carrier.frequency.setValueAtTime(freq, now);

    const decayTime = cfg.model === 'clav' ? 0.45 : cfg.model === 'grand' ? 2.6 : 1.9;
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(Math.max(0.0002, 0.28 * cfg.volume * vel), now + 0.006);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + decayTime);

    carrier.connect(filter).connect(amp).connect(this.fxRouter.pianoIn);
    carrier.start(now);
    mod.start(now);

    let stopped = false;
    carrier.onended = () => {
      try {
        carrier.disconnect();
        mod.disconnect();
        modGain.disconnect();
        filter.disconnect();
        amp.disconnect();
      } catch {
        // Already disconnected
      }
    };

    return () => {
      if (stopped) return;
      stopped = true;
      const t = this.ctx.currentTime;
      amp.gain.cancelScheduledValues(t);
      amp.gain.setValueAtTime(Math.max(0.0001, amp.gain.value), t);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      try {
        carrier.stop(t + 0.2);
        mod.stop(t + 0.2);
      } catch {
        // Already stopped
      }
    };
  }

  /** Synth Section: Warm Pad, Strings, Pluck, Brass */
  private spawnSynthVoice(midi: number, vel: number): () => void {
    const s = this.program.synth;
    const now = this.ctx.currentTime;
    const freq = midiToFreq(midi + s.octave * 12);

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = s.model === 'warmPad' ? 'sawtooth' : s.model === 'pluck' ? 'square' : 'sawtooth';
    osc2.type = s.model === 'strings' ? 'sawtooth' : 'triangle';

    osc1.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq, now);
    osc1.detune.value = -9;
    osc2.detune.value = 9;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = s.model === 'pluck' ? 3.0 : s.model === 'brass' ? 2.0 : 1.2;
    filter.frequency.setValueAtTime(s.cutoff, now);
    if (s.model === 'pluck') {
      filter.frequency.exponentialRampToValueAtTime(350, now + 0.3);
    }

    const amp = this.ctx.createGain();
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(Math.max(0.0002, 0.22 * s.volume * vel), now + Math.max(0.005, s.attack));

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(amp).connect(this.fxRouter.synthIn);

    osc1.start(now);
    osc2.start(now);

    let stopped = false;
    osc1.onended = () => {
      try {
        osc1.disconnect();
        osc2.disconnect();
        filter.disconnect();
        amp.disconnect();
      } catch {
        // Already disconnected
      }
    };

    return () => {
      if (stopped) return;
      stopped = true;
      const t = this.ctx.currentTime;
      const rel = Math.max(0.05, s.release);
      amp.gain.cancelScheduledValues(t);
      amp.gain.setValueAtTime(Math.max(0.0001, amp.gain.value), t);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + rel);
      try {
        osc1.stop(t + rel + 0.03);
        osc2.stop(t + rel + 0.03);
      } catch {
        // Already stopped
      }
    };
  }

  /** 9-Drawbar Tonewheel Organ routed into the Rotary Speaker */
  private spawnOrganVoice(midi: number, vel: number): () => void {
    const o = this.program.organ;
    const now = this.ctx.currentTime;
    // Sub-octave base because drawbar 16' is harmonic 1 and 8' is harmonic 2
    const freq = midiToFreq(midi + o.octave * 12) * 0.5;

    const osc = this.ctx.createOscillator();
    osc.setPeriodicWave(this.organWave);
    osc.frequency.setValueAtTime(freq, now);

    const amp = this.ctx.createGain();
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(Math.max(0.0002, 0.26 * o.volume * vel), now + 0.008);

    osc.connect(amp).connect(this.rotary.input);
    osc.start(now);

    let stopped = false;
    osc.onended = () => {
      try {
        osc.disconnect();
        amp.disconnect();
      } catch {
        // Already disconnected
      }
    };

    return () => {
      if (stopped) return;
      stopped = true;
      const t = this.ctx.currentTime;
      amp.gain.cancelScheduledValues(t);
      amp.gain.setValueAtTime(Math.max(0.0001, amp.gain.value), t);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
      try {
        osc.stop(t + 0.06);
      } catch {
        // Already stopped
      }
    };
  }

  public dispose() {
    this.stopAll();
    this.rotary.dispose();
    this.fxRouter.dispose();
  }
}
