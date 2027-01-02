import delaySource from './delay.js.txt?raw';
import distortionSource from './distortion.js.txt?raw';
import simpleEqSource from './simpleEq.js.txt?raw';
import polySynthSource from './polySynth.js.txt?raw';
import fmBassSource from './fmBass.js.txt?raw';
import fm4opSource from './fm4op.js.txt?raw';
import shimmerReverbSource from './shimmerReverb.js.txt?raw';
import tapeDelaySource from './tapeDelay.js.txt?raw';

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
  { id: 'com.mpcDiy.fm4op', name: 'WAM FM 4-Op', author: 'MPC Key Studio', license: 'MIT', kind: 'instrument', needsNetwork: false, source: fm4opSource, descriptor: {"identifier": "com.mpcDiy.fm4op", "name": "WAM FM 4-Op", "vendor": "MPC Key Studio", "description": "Built-in offline lo-fi 2/4-operator FM synthesizer with preset banks (WAM 2.0)", "version": "1.0.0", "sdkVersion": "1.0.0", "keywords": ["instrument", "synth", "fm"], "isInstrument": true, "hasAudioInput": false, "hasAudioOutput": true, "hasMidiInput": true, "hasMidiOutput": false} },
  { id: 'com.mpcDiy.shimmerReverb', name: 'Shimmer Reverb', author: 'MPC Key Studio', license: 'MIT', kind: 'fx', needsNetwork: false, source: shimmerReverbSource, descriptor: {"identifier": "com.mpcDiy.shimmerReverb", "name": "Shimmer Reverb", "vendor": "MPC Key Studio", "description": "Built-in offline stereo reverb with octave-up shimmer (WAM 2.0)", "version": "1.0.0", "sdkVersion": "1.0.0", "keywords": ["effect", "reverb", "shimmer"], "isInstrument": false, "hasAudioInput": true, "hasAudioOutput": true, "hasMidiInput": false, "hasMidiOutput": false} },
  { id: 'com.mpcDiy.tapeDelay', name: 'Tape Delay', author: 'MPC Key Studio', license: 'MIT', kind: 'fx', needsNetwork: false, source: tapeDelaySource, descriptor: {"identifier": "com.mpcDiy.tapeDelay", "name": "Tape Delay", "vendor": "MPC Key Studio", "description": "Built-in offline tape echo with wow, flutter and saturation (WAM 2.0)", "version": "1.0.0", "sdkVersion": "1.0.0", "keywords": ["effect", "delay", "tape"], "isInstrument": false, "hasAudioInput": true, "hasAudioOutput": true, "hasMidiInput": false, "hasMidiOutput": false} },
];

export const BUNDLED_FX_WAMS: BundledWam[] = BUNDLED_WAMS.filter((w) => w.kind === 'fx');
export const BUNDLED_INSTRUMENT_WAMS: BundledWam[] = BUNDLED_WAMS.filter((w) => w.kind === 'instrument');
