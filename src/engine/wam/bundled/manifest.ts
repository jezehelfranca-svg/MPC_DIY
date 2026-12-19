import delaySource from './delay.js.txt?raw';
import distortionSource from './distortion.js.txt?raw';
import simpleEqSource from './simpleEq.js.txt?raw';
import polySynthSource from './polySynth.js.txt?raw';
import fmBassSource from './fmBass.js.txt?raw';

export interface BundledWam {
  id: string;
  name: string;
  author: string;
  license: string;
  kind: 'fx' | 'instrument';
  needsNetwork: false;
  source: string;
  descriptor: Record<string, unknown>;
}

export const BUNDLED_WAMS: BundledWam[] = [
  { id: 'com.sequencerParty.simpleDelay', name: 'Simple Delay', author: 'Sequencer Party (Tom Burns)', license: 'MIT', kind: 'fx', needsNetwork: false, source: delaySource, descriptor: {"identifier": "com.sequencerParty.simpleDelay", "name": "Simple Delay", "vendor": "Sequencer Party", "description": "Simple stereo filtered delay", "version": "1.0.0", "sdkVersion": "1.0.0", "keywords": ["effect", "delay"], "isInstrument": false, "hasAudioInput": true, "hasAudioOutput": true, "hasMidiInput": false, "hasMidiOutput": false} },
  { id: 'com.sequencerParty.simpleDistortion', name: 'Simple Distortion', author: 'Sequencer Party (Tom Burns)', license: 'MIT', kind: 'fx', needsNetwork: false, source: distortionSource, descriptor: {"identifier": "com.sequencerParty.simpleDistortion", "name": "Simple Distortion", "vendor": "Sequencer Party", "description": "Simple waveshaper-based distortion with variable curve and gain", "version": "1.0.0", "sdkVersion": "1.0.0", "keywords": ["effect", "distortion"], "isInstrument": false, "hasAudioInput": true, "hasAudioOutput": true, "hasMidiInput": false, "hasMidiOutput": false} },
  { id: 'com.sequencerParty.simpleEQ', name: 'Simple EQ', author: 'Sequencer Party (Tom Burns)', license: 'MIT', kind: 'fx', needsNetwork: false, source: simpleEqSource, descriptor: {"identifier": "com.sequencerParty.simpleEQ", "name": "Simple EQ", "vendor": "Sequencer Party", "description": "Simple three-band equalizer", "version": "1.0.0", "sdkVersion": "1.0.0", "keywords": ["effect", "eq"], "isInstrument": false, "hasAudioInput": true, "hasAudioOutput": true, "hasMidiInput": false, "hasMidiOutput": false} },
  { id: 'com.mpcDiy.polySynth', name: 'WAM Poly Synth', author: 'MPC Key Studio', license: 'MIT', kind: 'instrument', needsNetwork: false, source: polySynthSource, descriptor: {"identifier": "com.mpcDiy.polySynth", "name": "WAM Poly Synth", "vendor": "MPC Key Studio", "description": "Built-in offline polyphonic subtractive synthesizer (WAM 2.0)", "version": "1.0.0", "sdkVersion": "1.0.0", "keywords": ["instrument", "synth", "poly"], "isInstrument": true, "hasAudioInput": false, "hasAudioOutput": true, "hasMidiInput": true, "hasMidiOutput": false} },
  { id: 'com.mpcDiy.fmBass', name: 'WAM FM Bass', author: 'MPC Key Studio', license: 'MIT', kind: 'instrument', needsNetwork: false, source: fmBassSource, descriptor: {"identifier": "com.mpcDiy.fmBass", "name": "WAM FM Bass", "vendor": "MPC Key Studio", "description": "Built-in offline 2-operator FM bass synthesizer with sub oscillator (WAM 2.0)", "version": "1.0.0", "sdkVersion": "1.0.0", "keywords": ["instrument", "bass", "fm"], "isInstrument": true, "hasAudioInput": false, "hasAudioOutput": true, "hasMidiInput": true, "hasMidiOutput": false} },
];

export const BUNDLED_FX_WAMS: BundledWam[] = BUNDLED_WAMS.filter((w) => w.kind === 'fx');
export const BUNDLED_INSTRUMENT_WAMS: BundledWam[] = BUNDLED_WAMS.filter((w) => w.kind === 'instrument');
