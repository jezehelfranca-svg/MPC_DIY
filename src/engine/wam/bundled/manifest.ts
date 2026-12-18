import delaySource from './delay.js.txt?raw';
import distortionSource from './distortion.js.txt?raw';
import simpleEqSource from './simpleEq.js.txt?raw';

export interface BundledWam {
  id: string;
  name: string;
  author: string;
  license: string;
  kind: 'fx';
  needsNetwork: false;
  source: string;
  descriptor: Record<string, unknown>;
}

export const BUNDLED_WAMS: BundledWam[] = [
  { id: 'com.sequencerParty.simpleDelay', name: 'Simple Delay', author: 'Sequencer Party (Tom Burns)', license: 'MIT', kind: 'fx', needsNetwork: false, source: delaySource, descriptor: {"identifier": "com.sequencerParty.simpleDelay", "name": "Simple Delay", "vendor": "Sequencer Party", "description": "Simple stereo filtered delay", "version": "1.0.0", "sdkVersion": "1.0.0", "keywords": ["effect", "delay"], "isInstrument": false, "hasAudioInput": true, "hasAudioOutput": true, "hasMidiInput": false, "hasMidiOutput": false} },
  { id: 'com.sequencerParty.simpleDistortion', name: 'Simple Distortion', author: 'Sequencer Party (Tom Burns)', license: 'MIT', kind: 'fx', needsNetwork: false, source: distortionSource, descriptor: {"identifier": "com.sequencerParty.simpleDistortion", "name": "Simple Distortion", "vendor": "Sequencer Party", "description": "Simple waveshaper-based distortion with variable curve and gain", "version": "1.0.0", "sdkVersion": "1.0.0", "keywords": ["effect", "distortion"], "isInstrument": false, "hasAudioInput": true, "hasAudioOutput": true, "hasMidiInput": false, "hasMidiOutput": false} },
  { id: 'com.sequencerParty.simpleEQ', name: 'Simple EQ', author: 'Sequencer Party (Tom Burns)', license: 'MIT', kind: 'fx', needsNetwork: false, source: simpleEqSource, descriptor: {"identifier": "com.sequencerParty.simpleEQ", "name": "Simple EQ", "vendor": "Sequencer Party", "description": "Simple three-band equalizer", "version": "1.0.0", "sdkVersion": "1.0.0", "keywords": ["effect", "eq"], "isInstrument": false, "hasAudioInput": true, "hasAudioOutput": true, "hasMidiInput": false, "hasMidiOutput": false} },
];
