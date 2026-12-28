import { RotarySpeed } from './types';

export function makeTubeDrive(amount: number): Float32Array<ArrayBuffer> {
  const clamped = Math.max(0, Math.min(1, amount));
  const n = 512;
  const curve = new Float32Array(new ArrayBuffer(n * Float32Array.BYTES_PER_ELEMENT));
  const k = 1 + clamped * 12;
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.tanh(x * k) / norm;
  }
  return curve;
}

export function getRotaryTargetHz(speed: RotarySpeed): number {
  return speed === 'fast' ? 6.2 : speed === 'slow' ? 0.85 : 0.001;
}

export class RotarySpeakerNode {
  public input: GainNode;
  public output: GainNode;

  private ctx: AudioContext;
  private drive: WaveShaperNode;
  private delayL: DelayNode;
  private delayR: DelayNode;
  private gainL: GainNode;
  private gainR: GainNode;
  private panL: StereoPannerNode;
  private panR: StereoPannerNode;
  private lfo: OscillatorNode;
  private amDepthL: GainNode;
  private amDepthR: GainNode;
  private dopplerDepthL: GainNode;
  private dopplerDepthR: GainNode;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();

    this.drive = ctx.createWaveShaper();
    this.drive.oversample = '2x';
    this.drive.curve = makeTubeDrive(0.25);

    // Stereo Doppler Delays
    this.delayL = ctx.createDelay(0.05);
    this.delayR = ctx.createDelay(0.05);
    this.delayL.delayTime.value = 0.008;
    this.delayR.delayTime.value = 0.008;

    // Stereo AM Tremolo Gains
    this.gainL = ctx.createGain();
    this.gainR = ctx.createGain();
    this.gainL.gain.value = 0.78;
    this.gainR.gain.value = 0.78;

    this.panL = ctx.createStereoPanner();
    this.panR = ctx.createStereoPanner();
    this.panL.pan.value = -0.85;
    this.panR.pan.value = 0.85;

    // Horn LFO (opposite phase L/R for spinning stereo image)
    this.lfo = ctx.createOscillator();
    this.lfo.type = 'sine';
    this.lfo.frequency.value = getRotaryTargetHz('slow');

    this.amDepthL = ctx.createGain();
    this.amDepthR = ctx.createGain();
    this.amDepthL.gain.value = 0.22;
    this.amDepthR.gain.value = -0.22;

    this.dopplerDepthL = ctx.createGain();
    this.dopplerDepthR = ctx.createGain();
    this.dopplerDepthL.gain.value = 0.0018;
    this.dopplerDepthR.gain.value = -0.0018;

    this.lfo.connect(this.amDepthL).connect(this.gainL.gain);
    this.lfo.connect(this.amDepthR).connect(this.gainR.gain);
    this.lfo.connect(this.dopplerDepthL).connect(this.delayL.delayTime);
    this.lfo.connect(this.dopplerDepthR).connect(this.delayR.delayTime);
    this.lfo.start();

    // Signal flow
    this.input.connect(this.drive);
    this.drive.connect(this.delayL).connect(this.gainL).connect(this.panL).connect(this.output);
    this.drive.connect(this.delayR).connect(this.gainR).connect(this.panR).connect(this.output);
  }

  public setSpeed(speed: RotarySpeed) {
    const now = this.ctx.currentTime;
    const targetHz = getRotaryTargetHz(speed);
    // Realistic mechanical inertia (~0.55s time constant spin-up / spin-down)
    this.lfo.frequency.setTargetAtTime(targetHz, now, 0.55);
  }

  public setDrive(amount: number) {
    this.drive.curve = makeTubeDrive(amount);
  }

  public dispose() {
    try {
      this.lfo.stop();
    } catch {
      // Oscillator may already be stopped
    }
    this.lfo.disconnect();
    this.amDepthL.disconnect();
    this.amDepthR.disconnect();
    this.dopplerDepthL.disconnect();
    this.dopplerDepthR.disconnect();
    this.drive.disconnect();
    this.delayL.disconnect();
    this.delayR.disconnect();
    this.gainL.disconnect();
    this.gainR.disconnect();
    this.panL.disconnect();
    this.panR.disconnect();
    this.input.disconnect();
    this.output.disconnect();
  }
}
