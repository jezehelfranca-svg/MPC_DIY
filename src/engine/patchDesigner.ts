export type OscWaveType =
  | 'sine'
  | 'triangle'
  | 'sawtooth'
  | 'square'
  | 'fatsawtooth'
  | 'fattriangle'
  | 'fatsquare';

export type FilterMode = 'lowpass' | 'highpass' | 'bandpass';

export interface SynthPatch {
  name: string;
  description: string;
  oscillator: {
    type: OscWaveType;
    spread: number;
  };
  envelope: {
    attack: number;
    decay: number;
    sustain: number;
    release: number;
  };
  filter: {
    type: FilterMode;
    frequency: number;
    Q: number;
    envOctaves: number;
    envAttack: number;
    envDecay: number;
  };
  effects: {
    chorus: number;
    delay: number;
    delayTime: number;
    reverb: number;
    distortion: number;
  };
}

export const DEFAULT_PATCH: SynthPatch = {
  name: 'Warm 80s Analog Pad',
  description: 'Lush detuned saw pad with smooth attack and dreamy reverb.',
  oscillator: { type: 'fatsawtooth', spread: 24 },
  envelope: { attack: 0.08, decay: 0.5, sustain: 0.75, release: 1.4 },
  filter: {
    type: 'lowpass',
    frequency: 1800,
    Q: 2.2,
    envOctaves: 2.2,
    envAttack: 0.12,
    envDecay: 0.7,
  },
  effects: { chorus: 0.55, delay: 0.25, delayTime: 0.32, reverb: 0.55, distortion: 0.04 },
};

export const PRESET_PATCHES: Record<string, SynthPatch> = {
  pad: {
    name: 'Warm 80s Analog Pad',
    description: 'Lush detuned saw pad with slow bloom and dreamy reverb.',
    oscillator: { type: 'fatsawtooth', spread: 28 },
    envelope: { attack: 0.55, decay: 0.6, sustain: 0.8, release: 2.1 },
    filter: { type: 'lowpass', frequency: 1300, Q: 2.0, envOctaves: 2.0, envAttack: 0.7, envDecay: 0.9 },
    effects: { chorus: 0.6, delay: 0.28, delayTime: 0.38, reverb: 0.72, distortion: 0.03 },
  },
  bass: {
    name: 'Dark Acid Synth Bass',
    description: 'Punchy resonant low-end bass with snappy filter bite.',
    oscillator: { type: 'sawtooth', spread: 8 },
    envelope: { attack: 0.01, decay: 0.25, sustain: 0.45, release: 0.2 },
    filter: { type: 'lowpass', frequency: 320, Q: 7.5, envOctaves: 3.4, envAttack: 0.01, envDecay: 0.24 },
    effects: { chorus: 0.08, delay: 0.05, delayTime: 0.2, reverb: 0.08, distortion: 0.28 },
  },
  keys: {
    name: 'Lo-Fi Electric Keys',
    description: 'Soft warm electric piano tone with gentle stereo chorus.',
    oscillator: { type: 'fattriangle', spread: 14 },
    envelope: { attack: 0.015, decay: 0.55, sustain: 0.28, release: 0.75 },
    filter: { type: 'lowpass', frequency: 1850, Q: 1.2, envOctaves: 1.6, envAttack: 0.01, envDecay: 0.38 },
    effects: { chorus: 0.45, delay: 0.22, delayTime: 0.34, reverb: 0.42, distortion: 0.06 },
  },
  pluck: {
    name: 'Crystal Glass Pluck',
    description: 'Sparkling short-decay bell pluck floating in rhythmic delay.',
    oscillator: { type: 'sine', spread: 6 },
    envelope: { attack: 0.005, decay: 0.32, sustain: 0.05, release: 0.9 },
    filter: { type: 'lowpass', frequency: 3800, Q: 3.0, envOctaves: 2.5, envAttack: 0.005, envDecay: 0.18 },
    effects: { chorus: 0.35, delay: 0.48, delayTime: 0.28, reverb: 0.65, distortion: 0 },
  },
  lead: {
    name: 'Retro 8-Bit Square Lead',
    description: 'Crisp square-wave arcade lead with tight response.',
    oscillator: { type: 'square', spread: 10 },
    envelope: { attack: 0.008, decay: 0.2, sustain: 0.75, release: 0.18 },
    filter: { type: 'lowpass', frequency: 4800, Q: 1.5, envOctaves: 1.5, envAttack: 0.01, envDecay: 0.2 },
    effects: { chorus: 0.15, delay: 0.24, delayTime: 0.22, reverb: 0.18, distortion: 0.1 },
  },
  brass: {
    name: 'Vintage Poly Brass',
    description: 'Bold swelling analog brass stabs with rich harmonics.',
    oscillator: { type: 'fatsawtooth', spread: 18 },
    envelope: { attack: 0.09, decay: 0.35, sustain: 0.7, release: 0.45 },
    filter: { type: 'lowpass', frequency: 900, Q: 2.8, envOctaves: 3.1, envAttack: 0.12, envDecay: 0.45 },
    effects: { chorus: 0.35, delay: 0.15, delayTime: 0.3, reverb: 0.4, distortion: 0.08 },
  },
  grandPianoLite: {
    name: 'Grand Piano Lite',
    description: 'Softened grand tone for ambient pop, indie chill, and delicate scoring.',
    oscillator: { type: 'fattriangle', spread: 8 },
    envelope: { attack: 0.008, decay: 1.2, sustain: 0.22, release: 1.3 },
    filter: { type: 'lowpass', frequency: 2400, Q: 0.8, envOctaves: 1.8, envAttack: 0.008, envDecay: 0.65 },
    effects: { chorus: 0.14, delay: 0.14, delayTime: 0.34, reverb: 0.52, distortion: 0 },
  },
  pianomix: {
    name: 'Pianomix',
    description: 'Hybrid layered piano textures for atmospheric pop and emotional keys.',
    oscillator: { type: 'fatsawtooth', spread: 18 },
    envelope: { attack: 0.015, decay: 0.85, sustain: 0.45, release: 1.65 },
    filter: { type: 'lowpass', frequency: 2800, Q: 1.5, envOctaves: 2.3, envAttack: 0.015, envDecay: 0.55 },
    effects: { chorus: 0.45, delay: 0.34, delayTime: 0.36, reverb: 0.66, distortion: 0.04 },
  },
  pianopad: {
    name: 'Pianopad',
    description: 'Piano-pad fusion for dream pop, chillwave beds, and soft cinematic layers.',
    oscillator: { type: 'fatsawtooth', spread: 26 },
    envelope: { attack: 0.28, decay: 0.9, sustain: 0.72, release: 2.4 },
    filter: { type: 'lowpass', frequency: 1600, Q: 1.6, envOctaves: 1.9, envAttack: 0.35, envDecay: 1.1 },
    effects: { chorus: 0.62, delay: 0.36, delayTime: 0.42, reverb: 0.82, distortion: 0.02 },
  },
  rhodesBasic: {
    name: 'Rhodes Basic',
    description: 'Classic Rhodes tone for neo-soul, jazz-hop, and smooth lounge keys.',
    oscillator: { type: 'sine', spread: 6 },
    envelope: { attack: 0.008, decay: 0.75, sustain: 0.32, release: 0.9 },
    filter: { type: 'lowpass', frequency: 2100, Q: 1.1, envOctaves: 1.4, envAttack: 0.006, envDecay: 0.35 },
    effects: { chorus: 0.38, delay: 0.16, delayTime: 0.32, reverb: 0.38, distortion: 0.03 },
  },
  rhodesMk1: {
    name: 'Rhodes MK1',
    description: 'Authentic MK1 character for soul R&B, vintage jazz fusion, and warm EP.',
    oscillator: { type: 'fattriangle', spread: 12 },
    envelope: { attack: 0.01, decay: 0.85, sustain: 0.38, release: 1.05 },
    filter: { type: 'lowpass', frequency: 1650, Q: 2.1, envOctaves: 2.1, envAttack: 0.008, envDecay: 0.38 },
    effects: { chorus: 0.52, delay: 0.18, delayTime: 0.3, reverb: 0.44, distortion: 0.14 },
  },
  torusAum: {
    name: 'Torus AUM Drone',
    description: 'Resonant harmonic field tuned for hexagonal symmetry and vocal overtone fusion.',
    oscillator: { type: 'fatsawtooth', spread: 22 },
    envelope: { attack: 0.45, decay: 0.8, sustain: 0.88, release: 2.6 },
    filter: { type: 'lowpass', frequency: 950, Q: 3.4, envOctaves: 1.6, envAttack: 0.5, envDecay: 1.2 },
    effects: { chorus: 0.68, delay: 0.35, delayTime: 0.36, reverb: 0.88, distortion: 0.05 },
  },
  electronight: {
    name: 'Electronight',
    description: 'Retrowave, dark synthwave, and cyber trance neon supersaw lead.',
    oscillator: { type: 'fatsawtooth', spread: 32 },
    envelope: { attack: 0.015, decay: 0.42, sustain: 0.65, release: 0.85 },
    filter: { type: 'lowpass', frequency: 920, Q: 3.6, envOctaves: 3.1, envAttack: 0.015, envDecay: 0.48 },
    effects: { chorus: 0.68, delay: 0.42, delayTime: 0.36, reverb: 0.58, distortion: 0.14 },
  },
  acidParty: {
    name: 'Acid Party',
    description: 'Future rave, electro house, techno, and acid big-room squelch.',
    oscillator: { type: 'sawtooth', spread: 10 },
    envelope: { attack: 0.006, decay: 0.28, sustain: 0.38, release: 0.18 },
    filter: { type: 'lowpass', frequency: 260, Q: 10.5, envOctaves: 4.2, envAttack: 0.008, envDecay: 0.24 },
    effects: { chorus: 0.18, delay: 0.24, delayTime: 0.24, reverb: 0.28, distortion: 0.46 },
  },
  aliveMau5: {
    name: 'Alive Mau5',
    description: 'Progressive house, electro pop, and Deadmau5-style detuned chord pluck.',
    oscillator: { type: 'fatsawtooth', spread: 24 },
    envelope: { attack: 0.008, decay: 0.34, sustain: 0.18, release: 0.45 },
    filter: { type: 'lowpass', frequency: 420, Q: 1.8, envOctaves: 3.4, envAttack: 0.006, envDecay: 0.28 },
    effects: { chorus: 0.48, delay: 0.36, delayTime: 0.34, reverb: 0.52, distortion: 0.05 },
  },
  angryMan: {
    name: 'Angry Man',
    description: 'Dubstep, neuro bass, and dark electro aggressive bandpass growl.',
    oscillator: { type: 'fatsquare', spread: 42 },
    envelope: { attack: 0.012, decay: 0.38, sustain: 0.78, release: 0.22 },
    filter: { type: 'bandpass', frequency: 620, Q: 6.4, envOctaves: 3.2, envAttack: 0.035, envDecay: 0.36 },
    effects: { chorus: 0.34, delay: 0.1, delayTime: 0.18, reverb: 0.16, distortion: 0.72 },
  },
  asperasHelix: {
    name: 'Asperas Helix',
    description: 'Melodic techno, progressive EDM, and cinematic electronica evolving synth.',
    oscillator: { type: 'fatsawtooth', spread: 30 },
    envelope: { attack: 0.03, decay: 0.65, sustain: 0.52, release: 1.45 },
    filter: { type: 'lowpass', frequency: 680, Q: 4.2, envOctaves: 2.9, envAttack: 0.04, envDecay: 0.62 },
    effects: { chorus: 0.56, delay: 0.52, delayTime: 0.38, reverb: 0.76, distortion: 0.12 },
  },
  blackAshes: {
    name: 'Black Ashes',
    description: 'Darkwave bass, techno, and industrial EDM gritty low-end synth.',
    oscillator: { type: 'fatsawtooth', spread: 16 },
    envelope: { attack: 0.008, decay: 0.32, sustain: 0.62, release: 0.26 },
    filter: { type: 'lowpass', frequency: 340, Q: 5.2, envOctaves: 2.6, envAttack: 0.01, envDecay: 0.26 },
    effects: { chorus: 0.22, delay: 0.14, delayTime: 0.26, reverb: 0.32, distortion: 0.54 },
  },
  brassCarnival: {
    name: 'Brass Carnival',
    description: 'Funk house, electro swing, and brass-driven EDM punchy horn stabs.',
    oscillator: { type: 'fatsawtooth', spread: 20 },
    envelope: { attack: 0.035, decay: 0.28, sustain: 0.68, release: 0.28 },
    filter: { type: 'lowpass', frequency: 1150, Q: 3.1, envOctaves: 3.0, envAttack: 0.045, envDecay: 0.32 },
    effects: { chorus: 0.38, delay: 0.12, delayTime: 0.24, reverb: 0.26, distortion: 0.18 },
  },
  brazilianFlow: {
    name: 'Brazilian Flow',
    description: 'Bass house, funk carioca, and tribal groove bouncy percussive sub-donk.',
    oscillator: { type: 'fatsquare', spread: 12 },
    envelope: { attack: 0.005, decay: 0.22, sustain: 0.24, release: 0.14 },
    filter: { type: 'lowpass', frequency: 240, Q: 5.8, envOctaves: 3.9, envAttack: 0.005, envDecay: 0.16 },
    effects: { chorus: 0.12, delay: 0.08, delayTime: 0.16, reverb: 0.1, distortion: 0.36 },
  },
  brokenBits: {
    name: 'Broken Bits',
    description: 'Glitch hop, IDM, and experimental bass resonant bit-crushed formant.',
    oscillator: { type: 'square', spread: 28 },
    envelope: { attack: 0.005, decay: 0.19, sustain: 0.35, release: 0.16 },
    filter: { type: 'bandpass', frequency: 1450, Q: 8.2, envOctaves: 3.6, envAttack: 0.005, envDecay: 0.14 },
    effects: { chorus: 0.26, delay: 0.32, delayTime: 0.11, reverb: 0.2, distortion: 0.62 },
  },
  catchMe: {
    name: 'Catch Me',
    description: 'Future bass, chill EDM, and popwave lush swelling supersaw chords.',
    oscillator: { type: 'fatsawtooth', spread: 44 },
    envelope: { attack: 0.055, decay: 0.55, sustain: 0.72, release: 0.95 },
    filter: { type: 'lowpass', frequency: 1350, Q: 1.6, envOctaves: 2.8, envAttack: 0.09, envDecay: 0.58 },
    effects: { chorus: 0.78, delay: 0.32, delayTime: 0.32, reverb: 0.68, distortion: 0.04 },
  },
  chasingCar: {
    name: 'Chasing Car',
    description: 'Progressive EDM, melodic house, and festival anthem soaring supersaw.',
    oscillator: { type: 'fatsawtooth', spread: 50 },
    envelope: { attack: 0.012, decay: 0.45, sustain: 0.82, release: 1.15 },
    filter: { type: 'lowpass', frequency: 3400, Q: 1.9, envOctaves: 2.2, envAttack: 0.02, envDecay: 0.45 },
    effects: { chorus: 0.82, delay: 0.44, delayTime: 0.36, reverb: 0.78, distortion: 0.1 },
  },
  coinSweeper: {
    name: 'Coin Sweeper',
    description: '8-bit EDM, chiptune, and electro pop groove crisp arcade square lead.',
    oscillator: { type: 'square', spread: 4 },
    envelope: { attack: 0.005, decay: 0.18, sustain: 0.48, release: 0.12 },
    filter: { type: 'lowpass', frequency: 6400, Q: 2.2, envOctaves: 1.9, envAttack: 0.005, envDecay: 0.12 },
    effects: { chorus: 0.08, delay: 0.28, delayTime: 0.14, reverb: 0.14, distortion: 0.16 },
  },
};

const EDM_GENRE_MATCHERS: ReadonlyArray<readonly [key: string, genres: RegExp]> = [
  ['electronight', /\b(retrowave|dark synthwave|cyber trance)\b/],
  ['acidParty', /\b(future rave|electro house|acid big[ -]room)\b/],
  ['aliveMau5', /\b(deadmau5|progressive house)\b/],
  ['angryMan', /\b(dubstep|neuro bass|dark electro)\b/],
  ['asperasHelix', /\b(melodic techno|cinematic electronica)\b/],
  ['blackAshes', /\b(darkwave|industrial edm)\b/],
  ['brassCarnival', /\b(funk house|electro swing)\b/],
  ['brazilianFlow', /\b(bass house|funk carioca|tribal groove)\b/],
  ['brokenBits', /\b(glitch hop|idm|experimental bass)\b/],
  ['catchMe', /\b(future bass|chill edm|popwave)\b/],
  ['chasingCar', /\b(melodic house|festival anthem)\b/],
  ['coinSweeper', /\b(8-bit edm)\b/],
];

// An explicit patch name wins over any genre phrase elsewhere in the prompt.
function findEdmPresetKey(prompt: string): string | undefined {
  const match =
    EDM_GENRE_MATCHERS.find(([key]) =>
      new RegExp(`\\b${PRESET_PATCHES[key].name.toLowerCase()}\\b`).test(prompt),
    ) ?? EDM_GENRE_MATCHERS.find(([, genres]) => genres.test(prompt));
  return match?.[0];
}

const VALID_OSCS: OscWaveType[] = [
  'sine',
  'triangle',
  'sawtooth',
  'square',
  'fatsawtooth',
  'fattriangle',
  'fatsquare',
];

const VALID_FILTERS: FilterMode[] = ['lowpass', 'highpass', 'bandpass'];

function clamp(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (Number.isNaN(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export function sanitizePatch(raw: unknown): SynthPatch {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const oscType = VALID_OSCS.includes(r.oscillator?.type) ? r.oscillator.type : 'fatsawtooth';
  const filterType = VALID_FILTERS.includes(r.filter?.type) ? r.filter.type : 'lowpass';

  return {
    name: String(r.name || 'Custom AI Instrument').slice(0, 60),
    description: String(r.description || 'AI-designed synthesizer patch.').slice(0, 140),
    oscillator: {
      type: oscType,
      spread: Math.round(clamp(r.oscillator?.spread, 0, 60, 20)),
    },
    envelope: {
      attack: Number(clamp(r.envelope?.attack, 0.005, 2.5, 0.05).toFixed(3)),
      decay: Number(clamp(r.envelope?.decay, 0.02, 2.5, 0.3).toFixed(2)),
      sustain: Number(clamp(r.envelope?.sustain, 0, 1, 0.6).toFixed(2)),
      release: Number(clamp(r.envelope?.release, 0.05, 4.5, 0.8).toFixed(2)),
    },
    filter: {
      type: filterType,
      frequency: Math.round(clamp(r.filter?.frequency, 80, 14000, 1800)),
      Q: Number(clamp(r.filter?.Q, 0.5, 14, 2).toFixed(1)),
      envOctaves: Number(clamp(r.filter?.envOctaves, 0, 5, 2).toFixed(2)),
      envAttack: Number(clamp(r.filter?.envAttack, 0.005, 2.0, 0.05).toFixed(3)),
      envDecay: Number(clamp(r.filter?.envDecay, 0.02, 2.5, 0.4).toFixed(2)),
    },
    effects: {
      chorus: Number(clamp(r.effects?.chorus, 0, 1, 0.25).toFixed(2)),
      delay: Number(clamp(r.effects?.delay, 0, 0.8, 0.15).toFixed(2)),
      delayTime: Number(clamp(r.effects?.delayTime, 0.08, 0.75, 0.3).toFixed(2)),
      reverb: Number(clamp(r.effects?.reverb, 0, 0.95, 0.35).toFixed(2)),
      distortion: Number(clamp(r.effects?.distortion, 0, 0.85, 0).toFixed(2)),
    },
  };
}

export function runOfflineSoundDesigner(promptText: string, currentPatch: SynthPatch): SynthPatch {
  const p = promptText.toLowerCase();
  let patch: SynthPatch = JSON.parse(JSON.stringify(currentPatch));
  let matchedBase = false;
  const edmKey = findEdmPresetKey(p);

  if(/\b(torus|aum|om|sacred|hexagon|mirror)\b/.test(p)) {
    patch = JSON.parse(JSON.stringify(PRESET_PATCHES.torusAum));
    matchedBase = true;
  } else if (/\b(grand piano lite|grand piano|indie chill|delicate scoring)\b/.test(p)) {
    patch = JSON.parse(JSON.stringify(PRESET_PATCHES.grandPianoLite));
    matchedBase = true;
  } else if (/\b(pianopad|piano pad|dream pop)\b/.test(p)) {
    patch = JSON.parse(JSON.stringify(PRESET_PATCHES.pianopad));
    matchedBase = true;
  } else if (/\b(pianomix|hybrid piano)\b/.test(p)) {
    patch = JSON.parse(JSON.stringify(PRESET_PATCHES.pianomix));
    matchedBase = true;
  } else if (/\b(rhodes mk1|mk1|vintage ep)\b/.test(p)) {
    patch = JSON.parse(JSON.stringify(PRESET_PATCHES.rhodesMk1));
    matchedBase = true;
  } else if (/\b(rhodes basic|rhodes|neo-soul|jazz-hop|lounge keys)\b/.test(p)) {
    patch = JSON.parse(JSON.stringify(PRESET_PATCHES.rhodesBasic));
    matchedBase = true;
  } else if (edmKey) {
    // Must precede the generic branches: "neuro bass", "melodic techno", etc. also hit those.
    patch = JSON.parse(JSON.stringify(PRESET_PATCHES[edmKey]));
    matchedBase = true;
  } else if(/\b(pad|ambient|strings|drone|dream|atmospheric|cinema)\b/.test(p)) {
    patch = JSON.parse(JSON.stringify(PRESET_PATCHES.pad));
    matchedBase = true;
  } else if (/\b(bass|sub|acid|techno|808|reese)\b/.test(p)) {
    patch = JSON.parse(JSON.stringify(PRESET_PATCHES.bass));
    matchedBase = true;
  } else if (/\b(piano|keys|ep|wurlitzer|lofi|lo-fi|organ)\b/.test(p)) {
    patch = JSON.parse(JSON.stringify(PRESET_PATCHES.keys));
    matchedBase = true;
  } else if (/\b(pluck|bell|glass|crystal|harp|marimba|kalimba|mallet)\b/.test(p)) {
    patch = JSON.parse(JSON.stringify(PRESET_PATCHES.pluck));
    matchedBase = true;
  } else if (/\b(lead|8-bit|chiptune|arcade|retro|solo|synthwave)\b/.test(p)) {
    patch = JSON.parse(JSON.stringify(PRESET_PATCHES.lead));
    matchedBase = true;
  } else if (/\b(brass|horn|stab|poly)\b/.test(p)) {
    patch = JSON.parse(JSON.stringify(PRESET_PATCHES.brass));
    matchedBase = true;
  }

  if (/\b(bright|brighter|crisp|sparkl|open|airy|sharp)\b/.test(p)) {
    patch.filter.frequency = Math.min(11500, Math.round(patch.filter.frequency * 1.9 + 1200));
  }
  if (/\b(dark|darker|warm|mellow|muffled|soft|sub)\b/.test(p)) {
    patch.filter.frequency = Math.max(220, Math.round(patch.filter.frequency * 0.52));
  }
  if (/\b(resonan|acid|squelch|bite)\b/.test(p)) {
    patch.filter.Q = Math.min(12, Number((patch.filter.Q + 3.5).toFixed(1)));
  }
  if (/\b(punch|punchy|snappy|short|tight|staccato)\b/.test(p)) {
    patch.envelope.attack = 0.008;
    patch.envelope.release = Math.max(0.12, Number((patch.envelope.release * 0.4).toFixed(2)));
    patch.filter.envDecay = 0.22;
  }
  if (/\b(slow|swell|lush|long|ambient|huge)\b/.test(p)) {
    patch.envelope.attack = Math.min(1.6, Number((patch.envelope.attack + 0.35).toFixed(2)));
    patch.envelope.release = Math.min(3.5, Number((patch.envelope.release + 0.9).toFixed(2)));
  }
  if (/\b(reverb|space|hall|cathedral|dreamy|wet)\b/.test(p)) {
    patch.effects.reverb = Math.min(0.9, Number((patch.effects.reverb + 0.28).toFixed(2)));
  }
  if (/\b(dry|no reverb)\b/.test(p)) {
    patch.effects.reverb = 0.05;
    patch.effects.delay = 0.0;
  }
  if (/\b(delay|echo|ping)\b/.test(p)) {
    patch.effects.delay = Math.min(0.7, Number((patch.effects.delay + 0.28).toFixed(2)));
  }
  if (/\b(chorus|wide|stereo|detune|80s)\b/.test(p)) {
    patch.effects.chorus = Math.min(0.9, Number((patch.effects.chorus + 0.3).toFixed(2)));
  }
  if (/\b(grit|gritty|dirty|distort|overdrive|crunch|fuzz)\b/.test(p)) {
    patch.effects.distortion = Math.min(0.65, Number((patch.effects.distortion + 0.25).toFixed(2)));
  }
  if (/\b(sine)\b/.test(p)) patch.oscillator.type = 'sine';
  if (/\b(square)\b/.test(p)) patch.oscillator.type = 'square';
  if (/\b(saw|sawtooth)\b/.test(p)) patch.oscillator.type = 'fatsawtooth';
  if (/\b(triangle)\b/.test(p)) patch.oscillator.type = 'fattriangle';

  if (!matchedBase) {
    patch.description = `Refined "${patch.name}" based on: "${promptText.trim()}"`;
  } else {
    const cleanTitle = promptText.trim().slice(0, 38);
    patch.name = cleanTitle.charAt(0).toUpperCase() + cleanTitle.slice(1);
    patch.description = `Crafted patch matching "${promptText.trim()}".`;
  }

  return sanitizePatch(patch);
}
