import {
  PRESET_PATCHES,
  sanitizePatch,
  type FilterMode,
  type OscWaveType,
  type SynthPatch,
} from './patchDesigner';
import { RAW_SOUND_DESIGNS, type SoundDesignCategory } from './soundDesignData';

export type { SoundDesignCategory };

export type SoundDesignId = `sd:${string}`;

export interface SoundDesignEntry {
  id: SoundDesignId;
  name: string;
  description: string;
  category: SoundDesignCategory;
  /** Present when this entry matches one of the handcrafted PRESET_PATCHES. */
  presetKey?: string;
}

export const SOUND_DESIGN_CATEGORIES: ReadonlyArray<{
  id: SoundDesignCategory;
  label: string;
}> = [
  { id: 'keys', label: 'Keys & Piano' },
  { id: 'bass', label: 'Bass' },
  { id: 'lead', label: 'Lead & Acid' },
  { id: 'pad', label: 'Pad & Atmos' },
  { id: 'pluck', label: 'Pluck & Arp' },
  { id: 'brass', label: 'Brass & Orch' },
  { id: 'guitar', label: 'Guitar & Rock' },
  { id: 'bell', label: 'Bell & Organ' },
  { id: 'perc', label: 'Drums & FX' },
  { id: 'synth', label: 'Synth & EDM' },
];

const EDM_PRESET_KEYS = new Set([
  'electronight',
  'acidParty',
  'aliveMau5',
  'angryMan',
  'asperasHelix',
  'blackAshes',
  'brassCarnival',
  'brazilianFlow',
  'brokenBits',
  'catchMe',
  'chasingCar',
  'coinSweeper',
]);

const HANDCRAFTED_CATEGORIES: Record<string, SoundDesignCategory> = {
  pad: 'pad',
  bass: 'bass',
  keys: 'keys',
  pluck: 'pluck',
  lead: 'lead',
  brass: 'brass',
  grandPianoLite: 'keys',
  pianomix: 'keys',
  pianopad: 'keys',
  rhodesBasic: 'keys',
  rhodesMk1: 'keys',
  torusAum: 'pad',
  electronight: 'lead',
  acidParty: 'lead',
  aliveMau5: 'pluck',
  angryMan: 'bass',
  asperasHelix: 'synth',
  blackAshes: 'bass',
  brassCarnival: 'brass',
  brazilianFlow: 'bass',
  brokenBits: 'perc',
  catchMe: 'pad',
  chasingCar: 'lead',
  coinSweeper: 'lead',
};

function normalizeName(name: string): string {
  return name.toLowerCase().replace(/\s+/g, ' ').trim();
}

function slugify(name: string, used: Set<string>): SoundDesignId {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'sound';
  let candidate: SoundDesignId = `sd:${base}`;
  let idx = 2;
  while (used.has(candidate)) {
    candidate = `sd:${base}-${idx++}`;
  }
  used.add(candidate);
  return candidate;
}

const PRESET_KEY_BY_NAME = new Map<string, string>();
for (const [key, patch] of Object.entries(PRESET_PATCHES)) {
  PRESET_KEY_BY_NAME.set(normalizeName(patch.name), key);
}

function buildCatalog(): SoundDesignEntry[] {
  const usedIds = new Set<string>();
  const seenNames = new Set<string>();
  const entries: SoundDesignEntry[] = [];

  for (const [name, description, category] of RAW_SOUND_DESIGNS) {
    const norm = normalizeName(name);
    if (seenNames.has(norm)) continue;
    seenNames.add(norm);
    const presetKey = PRESET_KEY_BY_NAME.get(norm);
    entries.push({
      id: slugify(name, usedIds),
      name,
      description: presetKey ? PRESET_PATCHES[presetKey].description : description,
      category,
      presetKey,
    });
  }

  // Ensure every handcrafted preset (e.g. Torus AUM Drone, Warm 80s Analog Pad) is also present.
  for (const [presetKey, patch] of Object.entries(PRESET_PATCHES)) {
    const norm = normalizeName(patch.name);
    if (seenNames.has(norm)) continue;
    seenNames.add(norm);
    entries.push({
      id: slugify(patch.name, usedIds),
      name: patch.name,
      description: patch.description,
      category: HANDCRAFTED_CATEGORIES[presetKey] ?? 'synth',
      presetKey,
    });
  }

  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
  return entries;
}

/** Complete unified library of all sound designs (attachment catalog + handcrafted presets). */
export const SOUND_DESIGN_CATALOG: readonly SoundDesignEntry[] = buildCatalog();

/**
 * Sound design entries excluding the 12 EDM presets already exposed under Harmony Lab's
 * dedicated "EDM & Electronic" group, so Harmony Lab never shows duplicate entries.
 */
export const HARMONY_SOUND_DESIGNS: readonly SoundDesignEntry[] = SOUND_DESIGN_CATALOG.filter(
  (entry) => !entry.presetKey || !EDM_PRESET_KEYS.has(entry.presetKey),
);

const ENTRY_BY_ID = new Map<string, SoundDesignEntry>();
const ENTRY_BY_NAME = new Map<string, SoundDesignEntry>();
const ENTRY_BY_PRESET_KEY = new Map<string, SoundDesignEntry>();

for (const entry of SOUND_DESIGN_CATALOG) {
  ENTRY_BY_ID.set(entry.id, entry);
  ENTRY_BY_NAME.set(normalizeName(entry.name), entry);
  if (entry.presetKey) {
    ENTRY_BY_PRESET_KEY.set(entry.presetKey, entry);
  }
}

export function isSoundDesignId(id: string): id is SoundDesignId {
  return id.startsWith('sd:') && ENTRY_BY_ID.has(id);
}

export function getSoundDesignById(id: string): SoundDesignEntry | undefined {
  return ENTRY_BY_ID.get(id) ?? ENTRY_BY_PRESET_KEY.get(id);
}

export function findSoundDesignByName(name: string): SoundDesignEntry | undefined {
  return ENTRY_BY_NAME.get(normalizeName(name));
}

export function filterSoundDesigns(
  entries: readonly SoundDesignEntry[],
  category: SoundDesignCategory | 'all',
  query: string,
): SoundDesignEntry[] {
  const q = query.trim().toLowerCase();
  return entries.filter((entry) => {
    if (category !== 'all' && entry.category !== category) return false;
    if (!q) return true;
    return (
      entry.name.toLowerCase().includes(q) ||
      entry.description.toLowerCase().includes(q)
    );
  });
}

/** Deterministic FNV-1a 32-bit hash for reproducible per-preset micro-character. */
function hashString(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function hashUnit(seed: number, salt: number): number {
  const mixed = Math.imul(seed ^ (salt * 0x9e3779b1), 0x85ebca6b) >>> 0;
  return (mixed % 10000) / 10000; // 0..0.9999
}

interface BaseProfile {
  oscType: OscWaveType;
  spread: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  filterType: FilterMode;
  frequency: number;
  Q: number;
  envOctaves: number;
  envAttack: number;
  envDecay: number;
  chorus: number;
  delay: number;
  delayTime: number;
  reverb: number;
  distortion: number;
}

const CATEGORY_PROFILES: Record<SoundDesignCategory, BaseProfile> = {
  bass: {
    oscType: 'fatsawtooth',
    spread: 12,
    attack: 0.008,
    decay: 0.28,
    sustain: 0.56,
    release: 0.2,
    filterType: 'lowpass',
    frequency: 360,
    Q: 4.2,
    envOctaves: 3.1,
    envAttack: 0.008,
    envDecay: 0.22,
    chorus: 0.14,
    delay: 0.06,
    delayTime: 0.22,
    reverb: 0.12,
    distortion: 0.22,
  },
  lead: {
    oscType: 'fatsawtooth',
    spread: 24,
    attack: 0.012,
    decay: 0.35,
    sustain: 0.74,
    release: 0.42,
    filterType: 'lowpass',
    frequency: 2600,
    Q: 2.6,
    envOctaves: 2.2,
    envAttack: 0.015,
    envDecay: 0.32,
    chorus: 0.42,
    delay: 0.3,
    delayTime: 0.28,
    reverb: 0.38,
    distortion: 0.12,
  },
  pad: {
    oscType: 'fatsawtooth',
    spread: 32,
    attack: 0.48,
    decay: 0.85,
    sustain: 0.82,
    release: 2.1,
    filterType: 'lowpass',
    frequency: 1350,
    Q: 1.7,
    envOctaves: 1.8,
    envAttack: 0.55,
    envDecay: 1.05,
    chorus: 0.64,
    delay: 0.3,
    delayTime: 0.38,
    reverb: 0.76,
    distortion: 0.03,
  },
  pluck: {
    oscType: 'fatsawtooth',
    spread: 14,
    attack: 0.005,
    decay: 0.28,
    sustain: 0.12,
    release: 0.48,
    filterType: 'lowpass',
    frequency: 950,
    Q: 2.4,
    envOctaves: 3.1,
    envAttack: 0.005,
    envDecay: 0.2,
    chorus: 0.34,
    delay: 0.36,
    delayTime: 0.28,
    reverb: 0.46,
    distortion: 0.03,
  },
  keys: {
    oscType: 'fattriangle',
    spread: 11,
    attack: 0.009,
    decay: 0.92,
    sustain: 0.32,
    release: 1.05,
    filterType: 'lowpass',
    frequency: 2350,
    Q: 1.2,
    envOctaves: 1.8,
    envAttack: 0.008,
    envDecay: 0.45,
    chorus: 0.34,
    delay: 0.16,
    delayTime: 0.32,
    reverb: 0.44,
    distortion: 0.04,
  },
  brass: {
    oscType: 'fatsawtooth',
    spread: 20,
    attack: 0.075,
    decay: 0.4,
    sustain: 0.74,
    release: 0.48,
    filterType: 'lowpass',
    frequency: 1050,
    Q: 2.5,
    envOctaves: 2.9,
    envAttack: 0.09,
    envDecay: 0.42,
    chorus: 0.36,
    delay: 0.14,
    delayTime: 0.3,
    reverb: 0.46,
    distortion: 0.07,
  },
  guitar: {
    oscType: 'sawtooth',
    spread: 14,
    attack: 0.007,
    decay: 0.65,
    sustain: 0.48,
    release: 0.35,
    filterType: 'lowpass',
    frequency: 2200,
    Q: 2.2,
    envOctaves: 2.1,
    envAttack: 0.006,
    envDecay: 0.28,
    chorus: 0.22,
    delay: 0.18,
    delayTime: 0.26,
    reverb: 0.28,
    distortion: 0.34,
  },
  bell: {
    oscType: 'sine',
    spread: 9,
    attack: 0.005,
    decay: 1.25,
    sustain: 0.14,
    release: 1.35,
    filterType: 'lowpass',
    frequency: 5200,
    Q: 3.1,
    envOctaves: 2.0,
    envAttack: 0.005,
    envDecay: 0.35,
    chorus: 0.38,
    delay: 0.34,
    delayTime: 0.3,
    reverb: 0.62,
    distortion: 0.02,
  },
  perc: {
    oscType: 'fatsquare',
    spread: 18,
    attack: 0.005,
    decay: 0.18,
    sustain: 0.12,
    release: 0.16,
    filterType: 'lowpass',
    frequency: 720,
    Q: 4.8,
    envOctaves: 3.6,
    envAttack: 0.005,
    envDecay: 0.14,
    chorus: 0.16,
    delay: 0.18,
    delayTime: 0.16,
    reverb: 0.2,
    distortion: 0.32,
  },
  synth: {
    oscType: 'fatsawtooth',
    spread: 24,
    attack: 0.028,
    decay: 0.48,
    sustain: 0.62,
    release: 0.78,
    filterType: 'lowpass',
    frequency: 1750,
    Q: 2.3,
    envOctaves: 2.4,
    envAttack: 0.03,
    envDecay: 0.42,
    chorus: 0.46,
    delay: 0.26,
    delayTime: 0.32,
    reverb: 0.48,
    distortion: 0.09,
  },
};

const PATCH_CACHE = new Map<string, SynthPatch>();

/**
 * Deterministically synthesizes a musically tailored SynthPatch for any catalog entry.
 * Handcrafted PRESET_PATCHES matches return their exact authored parameters.
 */
export function buildSoundDesignPatch(entry: SoundDesignEntry): SynthPatch {
  if (entry.presetKey && PRESET_PATCHES[entry.presetKey]) {
    return sanitizePatch({
      ...PRESET_PATCHES[entry.presetKey],
      name: entry.name,
      description: entry.description,
    });
  }

  const p = { ...CATEGORY_PROFILES[entry.category] };
  const text = `${entry.name} ${entry.description}`.toLowerCase();
  const seed = hashString(entry.id);

  // Waveform & synthesis family refinements
  if (/\b(8-?bit|chiptune|arcade|atari|gameboy|nes|pixel|retro-gaming|chip)\b/.test(text)) {
    p.oscType = 'square';
    p.spread = 5;
    p.frequency = Math.max(p.frequency, 4600);
    p.release = Math.min(p.release, 0.2);
    p.chorus = 0.1;
  } else if (/\b(sub|808|sine|pure|subharmonic)\b/.test(text)) {
    p.oscType = 'sine';
    p.spread = 4;
    p.frequency = Math.min(p.frequency, 480);
    p.reverb = Math.min(p.reverb, 0.16);
  } else if (/\b(fm|dxep|dx7|2-op|4-op|bell|glass|crystal|marimba|kalimba|celesta|glock|vibraphone|rhodes)\b/.test(text)) {
    p.oscType = /\b(fat|wide|chorus|lush|pad)\b/.test(text) ? 'fattriangle' : 'triangle';
    p.frequency = Math.max(p.frequency, 2800);
  } else if (/\b(square|hollow|clarinet|woodwind|flute|oboe|bassoon|organ|hammond)\b/.test(text)) {
    p.oscType = /\b(flute|clarinet|organ)\b/.test(text) ? 'fattriangle' : 'fatsquare';
  } else if (/\b(supersaw|trance|anthem|festival|massive|unison|big room|saw)\b/.test(text)) {
    p.oscType = 'fatsawtooth';
    p.spread = Math.max(p.spread, 36);
  }

  // Acoustic / clean vs driven / metal / industrial
  if (/\b(clean|nylon|acoustic|classical|delicate|gentle|soft|mellow|velvet|felt|intimate|pure)\b/.test(text)) {
    p.distortion = Math.min(p.distortion, 0.03);
    p.Q = Math.min(p.Q, 1.8);
    if (entry.category === 'guitar') {
      p.oscType = 'triangle';
      p.distortion = 0.02;
      p.decay = 0.72;
      p.sustain = 0.22;
    }
  }
  if (/\b(metal|djent|shred|fuzz|distort|overdrive|crunch|aggressive|neuro|dubstep|hardstyle|industrial|punk|raw|heavy|grit|dirty|growl|scream|angry|deathstep|sludge)\b/.test(text)) {
    p.distortion = Math.max(p.distortion, 0.48);
    if (/\b(neuro|dubstep|growl|formant|glitch|alien|cyber|bit)\b/.test(text)) {
      p.filterType = 'bandpass';
      p.Q = Math.max(p.Q, 5.2);
    }
  }

  // Acid / resonant filter behavior
  if (/\b(acid|303|squelch|resonan|tb-?303)\b/.test(text)) {
    p.oscType = 'sawtooth';
    p.frequency = Math.min(p.frequency, 320);
    p.Q = Math.max(p.Q, 8.8);
    p.envOctaves = Math.max(p.envOctaves, 3.8);
    p.envDecay = 0.22;
    p.distortion = Math.max(p.distortion, 0.34);
  }

  // Tone brightness & darkness
  if (/\b(dark|noir|horror|shadow|gothic|dystopian|deep|sub|muffled|warm|lo-?fi|tape|vinyl|dusty|vintage|mellow)\b/.test(text)) {
    p.frequency = Math.round(p.frequency * 0.68);
  }
  if (/\b(bright|sparkl|shimmer|crisp|airy|laser|neon|uplifting|euphoric|icy|frost|arctic|crystal|metallic|glass)\b/.test(text)) {
    p.frequency = Math.round(p.frequency * 1.42);
  }
  if (/\b(radio|broadcast|telephone|narrow-band)\b/.test(text)) {
    p.filterType = 'bandpass';
    p.frequency = 1550;
    p.Q = 3.6;
  }

  // Envelope articulation
  if (/\b(organ|hammond|b3|rotary|gospel|church)\b/.test(text)) {
    p.attack = 0.008;
    p.sustain = 0.88;
    p.release = 0.28;
    p.chorus = Math.max(p.chorus, 0.58);
  }
  if (/\b(string|strings|cello|violin|viola|orchestral|bowed|choir|vocal|swell)\b/.test(text)) {
    p.attack = Math.max(p.attack, 0.22);
    p.release = Math.max(p.release, 1.15);
    p.reverb = Math.max(p.reverb, 0.58);
  }
  if (/\b(pluck|harp|zither|guzheng|pizzicato|staccato|slap|clav|clavinet|harpsichord|punchy|snappy|short|tight|percussive)\b/.test(text)) {
    p.attack = 0.005;
    p.decay = Math.min(p.decay, 0.34);
    p.sustain = Math.min(p.sustain, 0.2);
    p.release = Math.min(p.release, 0.42);
  }
  if (/\b(ambient|space|cosmic|drone|ethereal|dream|atmospheric|cinematic|ocean|cloud|vapor|floating|endless|wash|long)\b/.test(text)) {
    p.attack = Math.max(p.attack, 0.32);
    p.release = Math.max(p.release, 1.65);
    p.reverb = Math.max(p.reverb, 0.72);
    p.chorus = Math.max(p.chorus, 0.52);
  }
  if (/\b(arp|arpeggio|sequence|trance|delay|echo|rhythmic)\b/.test(text)) {
    p.delay = Math.max(p.delay, 0.36);
    p.attack = Math.min(p.attack, 0.012);
  }
  if (/\b(chorus|wide|stereo|detune|dreamwave|synthwave|retrowave|80s)\b/.test(text)) {
    p.chorus = Math.max(p.chorus, 0.54);
  }
  if (/\b(mono|minimal|dry|tight)\b/.test(text)) {
    p.spread = Math.min(p.spread, 6);
    p.reverb = Math.min(p.reverb, 0.22);
  }

  // Deterministic per-preset micro-character so adjacent entries feel distinct
  const freqScale = 0.88 + hashUnit(seed, 1) * 0.24; // 0.88..1.12
  const spreadDelta = Math.round((hashUnit(seed, 2) - 0.5) * 8);
  const qDelta = (hashUnit(seed, 3) - 0.5) * 0.6;
  const decayScale = 0.86 + hashUnit(seed, 4) * 0.28;
  const chorusDelta = (hashUnit(seed, 5) - 0.5) * 0.1;
  const delayDelta = (hashUnit(seed, 6) - 0.5) * 0.08;
  const reverbDelta = (hashUnit(seed, 7) - 0.5) * 0.1;
  const delayTime = 0.18 + hashUnit(seed, 8) * 0.26;

  return sanitizePatch({
    name: entry.name,
    description: entry.description,
    oscillator: {
      type: p.oscType,
      spread: Math.max(0, p.spread + spreadDelta),
    },
    envelope: {
      attack: p.attack,
      decay: p.decay * decayScale,
      sustain: p.sustain,
      release: p.release,
    },
    filter: {
      type: p.filterType,
      frequency: Math.round(p.frequency * freqScale),
      Q: p.Q + qDelta,
      envOctaves: p.envOctaves,
      envAttack: p.envAttack,
      envDecay: p.envDecay * decayScale,
    },
    effects: {
      chorus: p.chorus + chorusDelta,
      delay: p.delay + delayDelta,
      delayTime,
      reverb: p.reverb + reverbDelta,
      distortion: p.distortion,
    },
  });
}

export function getSoundDesignPatchById(id: string): SynthPatch | undefined {
  const cached = PATCH_CACHE.get(id);
  if (cached) return cached;
  const entry = getSoundDesignById(id);
  if (!entry) return undefined;
  const built = buildSoundDesignPatch(entry);
  PATCH_CACHE.set(id, built);
  return built;
}
