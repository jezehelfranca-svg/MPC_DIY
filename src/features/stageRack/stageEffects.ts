import { FxConfig, FxTarget } from './types';

export type LayerBus = 'piano' | 'synth' | 'organ';

export function computeCompSettings(enabled: boolean, amount: number): { threshold: number; ratio: number } {
  const clamped = Math.max(0, Math.min(1, amount));
  return {
    threshold: enabled ? -8 - clamped * 24 : 0,
    ratio: enabled ? 2 + clamped * 6 : 1,
  };
}

export function isLayerCompressed(enabled: boolean, target: FxTarget, bus: LayerBus): boolean {
  return enabled && (target === 'master' || target === bus);
}

export function computeReverbDecay(sampleIndex: number, totalSamples: number): number {
  if (totalSamples <= 1) return 0;
  const progress = Math.max(0, Math.min(1, sampleIndex / totalSamples));
  return Math.pow(1 - progress, 2.6);
}

function createReverbIR(ctx: AudioContext, durationSec: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * Math.max(0.4, durationSec));
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const decay = computeReverbDecay(i, len);
      data[i] = (Math.random() * 2 - 1) * decay;
    }
  }
  return buf;
}

export class StageEffectsRouter {
  private ctx: AudioContext;
  public pianoIn: GainNode;
  public synthIn: GainNode;
  public organIn: GainNode;
  public output: GainNode;

  private masterDry: GainNode;
  private comp: DynamicsCompressorNode;
  private compSends: Record<LayerBus, GainNode>;
  private bypassSends: Record<LayerBus, GainNode>;

  private delayL: DelayNode;
  private delayR: DelayNode;
  private delayFb: GainNode;
  private delayWet: GainNode;
  private panL: StereoPannerNode;
  private panR: StereoPannerNode;

  private reverb: ConvolverNode;
  private reverbWet: GainNode;

  // Send gains per source for Delay & Reverb
  private delaySends: Record<FxTarget, GainNode>;
  private reverbSends: Record<FxTarget, GainNode>;
  private lastReverbSize = 0;

  constructor(ctx: AudioContext, destination?: AudioNode) {
    this.ctx = ctx;
    this.pianoIn = ctx.createGain();
    this.synthIn = ctx.createGain();
    this.organIn = ctx.createGain();
    this.masterDry = ctx.createGain();
    this.output = ctx.createGain();

    // Master / Per-Layer Compressor
    this.comp = ctx.createDynamicsCompressor();
    this.comp.attack.value = 0.01;
    this.comp.release.value = 0.16;

    // Stereo Ping-Pong Style Delay
    this.delayL = ctx.createDelay(1.0);
    this.delayR = ctx.createDelay(1.0);
    this.delayFb = ctx.createGain();
    this.delayWet = ctx.createGain();

    this.panL = ctx.createStereoPanner();
    this.panR = ctx.createStereoPanner();
    this.panL.pan.value = -0.65;
    this.panR.pan.value = 0.65;

    this.delayL.connect(this.panL).connect(this.delayWet);
    this.delayL.connect(this.delayR).connect(this.panR).connect(this.delayWet);
    this.delayR.connect(this.delayFb).connect(this.delayL);

    // Algorithmic Convolver Reverb
    this.reverb = ctx.createConvolver();
    this.reverbWet = ctx.createGain();
    this.reverb.connect(this.reverbWet);

    // Master dry sum (used exclusively for 'master' Delay/Reverb sends)
    this.pianoIn.connect(this.masterDry);
    this.synthIn.connect(this.masterDry);
    this.organIn.connect(this.masterDry);

    const mkSend = (src: AudioNode, dest: AudioNode, initialGain = 0) => {
      const g = ctx.createGain();
      g.gain.value = initialGain;
      src.connect(g).connect(dest);
      return g;
    };

    // Per-bus compressor vs dry bypass matrix so compTarget works accurately per layer or master
    this.compSends = {
      piano: mkSend(this.pianoIn, this.comp, 1),
      synth: mkSend(this.synthIn, this.comp, 1),
      organ: mkSend(this.organIn, this.comp, 1),
    };
    this.bypassSends = {
      piano: mkSend(this.pianoIn, this.output, 0),
      synth: mkSend(this.synthIn, this.output, 0),
      organ: mkSend(this.organIn, this.output, 0),
    };

    this.comp.connect(this.output);
    this.delayWet.connect(this.output);
    this.reverbWet.connect(this.output);
    this.output.connect(destination ?? ctx.destination);

    // Per-target send matrix for Delay & Reverb
    this.delaySends = {
      piano: mkSend(this.pianoIn, this.delayL),
      synth: mkSend(this.synthIn, this.delayL),
      organ: mkSend(this.organIn, this.delayL),
      master: mkSend(this.masterDry, this.delayL),
    };

    this.reverbSends = {
      piano: mkSend(this.pianoIn, this.reverb),
      synth: mkSend(this.synthIn, this.reverb),
      organ: mkSend(this.organIn, this.reverb),
      master: mkSend(this.masterDry, this.reverb),
    };
  }

  public update(fx: FxConfig) {
    const now = this.ctx.currentTime;

    // Compressor
    const { threshold, ratio } = computeCompSettings(fx.compEnabled, fx.compAmount);
    this.comp.threshold.setTargetAtTime(threshold, now, 0.02);
    this.comp.ratio.setTargetAtTime(ratio, now, 0.02);

    (['piano', 'synth', 'organ'] as LayerBus[]).forEach((bus) => {
      const compressed = isLayerCompressed(fx.compEnabled, fx.compTarget, bus);
      this.compSends[bus].gain.setTargetAtTime(compressed ? 1 : 0, now, 0.02);
      this.bypassSends[bus].gain.setTargetAtTime(compressed ? 0 : 1, now, 0.02);
    });

    // Delay
    const safeDelay = Math.max(0.05, Math.min(0.95, fx.delayTime));
    const safeFeedback = Math.max(0, Math.min(0.75, fx.delayFeedback));
    this.delayL.delayTime.setTargetAtTime(safeDelay, now, 0.03);
    this.delayR.delayTime.setTargetAtTime(safeDelay * 0.75, now, 0.03);
    this.delayFb.gain.setTargetAtTime(safeFeedback, now, 0.02);
    this.delayWet.gain.setTargetAtTime(fx.delayEnabled ? fx.delayMix : 0, now, 0.02);

    (Object.keys(this.delaySends) as FxTarget[]).forEach((t) => {
      this.delaySends[t].gain.setTargetAtTime(
        fx.delayEnabled && fx.delayTarget === t ? 1 : 0,
        now,
        0.02
      );
    });

    // Reverb
    if (this.lastReverbSize === 0 || Math.abs(fx.reverbSize - this.lastReverbSize) > 0.25) {
      this.reverb.buffer = createReverbIR(this.ctx, fx.reverbSize);
      this.lastReverbSize = fx.reverbSize;
    }
    this.reverbWet.gain.setTargetAtTime(fx.reverbEnabled ? fx.reverbMix : 0, now, 0.02);

    (Object.keys(this.reverbSends) as FxTarget[]).forEach((t) => {
      this.reverbSends[t].gain.setTargetAtTime(
        fx.reverbEnabled && fx.reverbTarget === t ? 1 : 0,
        now,
        0.02
      );
    });
  }

  public dispose() {
    this.pianoIn.disconnect();
    this.synthIn.disconnect();
    this.organIn.disconnect();
    this.masterDry.disconnect();
    this.comp.disconnect();
    this.delayL.disconnect();
    this.delayR.disconnect();
    this.delayFb.disconnect();
    this.delayWet.disconnect();
    this.panL.disconnect();
    this.panR.disconnect();
    this.reverb.disconnect();
    this.reverbWet.disconnect();
    (['piano', 'synth', 'organ'] as LayerBus[]).forEach((b) => {
      this.compSends[b].disconnect();
      this.bypassSends[b].disconnect();
    });
    (Object.keys(this.delaySends) as FxTarget[]).forEach((t) => {
      this.delaySends[t].disconnect();
      this.reverbSends[t].disconnect();
    });
    this.output.disconnect();
  }
}
