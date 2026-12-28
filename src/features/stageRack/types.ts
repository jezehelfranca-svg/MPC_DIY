export type PianoModel = 'grand' | 'upright' | 'rhodes' | 'wurli' | 'clav';
export type SynthModel = 'warmPad' | 'strings' | 'pluck' | 'brass';
export type RotarySpeed = 'slow' | 'fast' | 'stop';
export type FxTarget = 'master' | 'piano' | 'synth' | 'organ';

export interface PianoLayerConfig {
  enabled: boolean;
  model: PianoModel;
  volume: number;     // 0..1
  octave: number;     // -2..+2
  brightness: number; // 0..1
}

export interface SynthSectionConfig {
  enabled: boolean;
  model: SynthModel;
  volume: number;
  octave: number;
  cutoff: number;     // 200..12000 Hz
  attack: number;     // 0.005..2.0 s
  release: number;    // 0.05..3.0 s
}

export interface OrganSectionConfig {
  enabled: boolean;
  volume: number;
  octave: number;
  drawbars: number[]; // 9 drawbars, each 0..8
  rotarySpeed: RotarySpeed;
  rotaryDrive: number; // 0..1
}

export interface FxConfig {
  compEnabled: boolean;
  compTarget: FxTarget;
  compAmount: number; // 0..1

  delayEnabled: boolean;
  delayTarget: FxTarget;
  delayTime: number;     // 0.08..0.75 s
  delayFeedback: number; // 0..0.7
  delayMix: number;      // 0..1

  reverbEnabled: boolean;
  reverbTarget: FxTarget;
  reverbSize: number; // 0.5..4.5 s
  reverbMix: number;  // 0..1
}

export interface StageProgram {
  name: string;
  pianoA: PianoLayerConfig;
  pianoB: PianoLayerConfig;
  synth: SynthSectionConfig;
  organ: OrganSectionConfig;
  fx: FxConfig;
}

/** Standard Hammond tonewheel harmonic multipliers and footage labels */
export const DRAWBAR_HARMONICS: readonly number[] = [1, 3, 2, 4, 6, 8, 10, 12, 16];
export const DRAWBAR_LABELS: readonly string[] = [
  "16'",
  "5⅓'",
  "8'",
  "4'",
  "2⅔'",
  "2'",
  "1⅗'",
  "1⅓'",
  "1'",
];

export const STAGE_PROGRAMS: StageProgram[] = [
  {
    name: 'Worship Grand + Pad',
    pianoA: { enabled: true, model: 'grand', volume: 0.85, octave: 0, brightness: 0.72 },
    pianoB: { enabled: true, model: 'rhodes', volume: 0.35, octave: 0, brightness: 0.5 },
    synth: { enabled: true, model: 'warmPad', volume: 0.52, octave: 0, cutoff: 1400, attack: 0.75, release: 1.8 },
    organ: { enabled: false, volume: 0.5, octave: 0, drawbars: [8, 8, 8, 0, 0, 0, 0, 0, 0], rotarySpeed: 'slow', rotaryDrive: 0.25 },
    fx: {
      compEnabled: true, compTarget: 'piano', compAmount: 0.4,
      delayEnabled: true, delayTarget: 'piano', delayTime: 0.36, delayFeedback: 0.32, delayMix: 0.22,
      reverbEnabled: true, reverbTarget: 'master', reverbSize: 3.2, reverbMix: 0.38,
    },
  },
  {
    name: 'Ballad EP + Delay',
    pianoA: { enabled: true, model: 'rhodes', volume: 0.9, octave: 0, brightness: 0.65 },
    pianoB: { enabled: false, model: 'grand', volume: 0.4, octave: 0, brightness: 0.6 },
    synth: { enabled: true, model: 'strings', volume: 0.38, octave: 1, cutoff: 2600, attack: 0.55, release: 1.4 },
    organ: { enabled: false, volume: 0.4, octave: 0, drawbars: [8, 6, 8, 4, 0, 0, 0, 0, 0], rotarySpeed: 'slow', rotaryDrive: 0.2 },
    fx: {
      compEnabled: true, compTarget: 'master', compAmount: 0.35,
      delayEnabled: true, delayTarget: 'piano', delayTime: 0.42, delayFeedback: 0.4, delayMix: 0.32,
      reverbEnabled: true, reverbTarget: 'master', reverbSize: 2.6, reverbMix: 0.3,
    },
  },
  {
    name: 'Gospel Organ + EP',
    pianoA: { enabled: true, model: 'wurli', volume: 0.7, octave: 0, brightness: 0.68 },
    pianoB: { enabled: false, model: 'clav', volume: 0.4, octave: 0, brightness: 0.7 },
    synth: { enabled: false, model: 'brass', volume: 0.4, octave: 0, cutoff: 3200, attack: 0.04, release: 0.4 },
    organ: { enabled: true, volume: 0.78, octave: 0, drawbars: [8, 8, 8, 6, 4, 0, 0, 0, 6], rotarySpeed: 'fast', rotaryDrive: 0.45 },
    fx: {
      compEnabled: true, compTarget: 'master', compAmount: 0.45,
      delayEnabled: false, delayTarget: 'piano', delayTime: 0.28, delayFeedback: 0.25, delayMix: 0.15,
      reverbEnabled: true, reverbTarget: 'organ', reverbSize: 2.0, reverbMix: 0.28,
    },
  },
  {
    name: 'Pluck + Upright Stack',
    pianoA: { enabled: true, model: 'upright', volume: 0.8, octave: 0, brightness: 0.58 },
    pianoB: { enabled: false, model: 'rhodes', volume: 0.3, octave: 0, brightness: 0.5 },
    synth: { enabled: true, model: 'pluck', volume: 0.65, octave: 1, cutoff: 4200, attack: 0.006, release: 0.45 },
    organ: { enabled: false, volume: 0.5, octave: 0, drawbars: [8, 0, 8, 0, 0, 0, 0, 0, 0], rotarySpeed: 'slow', rotaryDrive: 0.2 },
    fx: {
      compEnabled: true, compTarget: 'master', compAmount: 0.3,
      delayEnabled: true, delayTarget: 'synth', delayTime: 0.3, delayFeedback: 0.45, delayMix: 0.35,
      reverbEnabled: true, reverbTarget: 'master', reverbSize: 2.4, reverbMix: 0.25,
    },
  },
];

export function cloneStageProgram(program: StageProgram): StageProgram {
  return {
    name: program.name,
    pianoA: { ...program.pianoA },
    pianoB: { ...program.pianoB },
    synth: { ...program.synth },
    organ: { ...program.organ, drawbars: [...program.organ.drawbars] },
    fx: { ...program.fx },
  };
}
