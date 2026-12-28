import { PRESET_PATCHES, sanitizePatch, type SynthPatch } from '../patchDesigner';
import {
  getSoundDesignPatchById,
  HARMONY_SOUND_DESIGNS,
  SOUND_DESIGN_CATEGORIES,
  type SoundDesignCategory,
} from '../soundDesignCatalog';
import { DRUM_MIDI } from './drums';
import type { DrumInstrumentId, EdmInstrumentId, InstrumentId } from './types';

export type InstrumentGroup = 'classic' | 'edm' | 'drums' | SoundDesignCategory;

export interface InstrumentInfo {
  id: InstrumentId;
  name: string;
  description: string;
  group: InstrumentGroup;
}

export const MELODIC_INSTRUMENT_GROUPS: ReadonlyArray<{
  group: Exclude<InstrumentGroup, 'drums'>;
  label: string;
}> = [
  { group: 'classic', label: 'Classic' },
  { group: 'edm', label: 'EDM & Electronic' },
  ...SOUND_DESIGN_CATEGORIES.map((c) => ({ group: c.id, label: c.label })),
];

/** Per-kit synthesis settings. Frequencies in Hz, times in seconds. */
interface DrumKit {
  name: string;
  description: string;
  level: number;
  /** Optional lowpass over the whole kit. */
  tone?: number;
  kick: { from: number; to: number; sweep: number; decay: number; drive: number };
  snare: { tone: number; toneDecay: number; highpass: number; noiseDecay: number };
  clap: { freq: number; spacing: number; decay: number };
  hat: { highpass: number; closed: number; open: number };
  rim: { freq: number; q: number; decay: number };
}

const DRUM_KITS: Record<DrumInstrumentId, DrumKit> = {
  kitMpc808: {
    name: 'MPC 808 Kit',
    description: 'Long booming kick, snappy snare and crisp analog hats.',
    level: 0.5,
    kick: { from: 140, to: 45, sweep: 0.12, decay: 0.7, drive: 0 },
    snare: { tone: 180, toneDecay: 0.12, highpass: 1200, noiseDecay: 0.18 },
    clap: { freq: 1100, spacing: 0.011, decay: 0.22 },
    hat: { highpass: 8000, closed: 0.045, open: 0.35 },
    rim: { freq: 1700, q: 9, decay: 0.05 },
  },
  kitElectro: {
    name: 'EDM / Electro Kit',
    description: 'Hard driven kick with bright, sharp snare and hats.',
    level: 0.45,
    kick: { from: 230, to: 52, sweep: 0.07, decay: 0.38, drive: 0.4 },
    snare: { tone: 230, toneDecay: 0.08, highpass: 2200, noiseDecay: 0.22 },
    clap: { freq: 1600, spacing: 0.009, decay: 0.26 },
    hat: { highpass: 9500, closed: 0.035, open: 0.28 },
    rim: { freq: 2500, q: 12, decay: 0.04 },
  },
  kitLofi: {
    name: 'Lo-Fi / Dusty Kit',
    description: 'Muffled, soft-edged hits with a worn tape tone.',
    level: 0.5,
    tone: 4800,
    kick: { from: 110, to: 48, sweep: 0.09, decay: 0.3, drive: 0.15 },
    snare: { tone: 165, toneDecay: 0.1, highpass: 800, noiseDecay: 0.13 },
    clap: { freq: 900, spacing: 0.014, decay: 0.15 },
    hat: { highpass: 3500, closed: 0.05, open: 0.22 },
    rim: { freq: 1150, q: 6, decay: 0.07 },
  },
  kitHouse: {
    name: '909 House Kit',
    description: 'Punchy club kick, wide clap and sizzling open hat.',
    level: 0.48,
    kick: { from: 180, to: 50, sweep: 0.055, decay: 0.45, drive: 0.22 },
    snare: { tone: 200, toneDecay: 0.1, highpass: 1700, noiseDecay: 0.17 },
    clap: { freq: 1250, spacing: 0.012, decay: 0.3 },
    hat: { highpass: 7200, closed: 0.055, open: 0.48 },
    rim: { freq: 2050, q: 10, decay: 0.045 },
  },
  kitBoomBap: {
    name: 'SP-1200 Boom Bap Kit',
    description: 'Crunchy 12-bit punch kick, gritty snare and tight dusty hats.',
    level: 0.5,
    tone: 6400,
    kick: { from: 155, to: 54, sweep: 0.065, decay: 0.34, drive: 0.28 },
    snare: { tone: 195, toneDecay: 0.11, highpass: 1100, noiseDecay: 0.19 },
    clap: { freq: 1050, spacing: 0.013, decay: 0.2 },
    hat: { highpass: 5400, closed: 0.042, open: 0.26 },
    rim: { freq: 1550, q: 8, decay: 0.055 },
  },
  kitTrapSub: {
    name: 'Trap Sub 808 Kit',
    description: 'Massive sustained sub-808 kick, razor trap snare and glassy hats.',
    level: 0.5,
    kick: { from: 125, to: 38, sweep: 0.14, decay: 0.85, drive: 0.32 },
    snare: { tone: 245, toneDecay: 0.07, highpass: 2400, noiseDecay: 0.16 },
    clap: { freq: 1750, spacing: 0.008, decay: 0.24 },
    hat: { highpass: 10500, closed: 0.028, open: 0.32 },
    rim: { freq: 2700, q: 12, decay: 0.038 },
  },
  kitDnbBreak: {
    name: 'Jungle / DnB Break Kit',
    description: 'Tight high-punch kick, sharp breakbeat snare and brisk hats.',
    level: 0.48,
    kick: { from: 210, to: 62, sweep: 0.045, decay: 0.24, drive: 0.34 },
    snare: { tone: 265, toneDecay: 0.085, highpass: 1900, noiseDecay: 0.15 },
    clap: { freq: 1550, spacing: 0.008, decay: 0.18 },
    hat: { highpass: 8600, closed: 0.032, open: 0.22 },
    rim: { freq: 2300, q: 11, decay: 0.035 },
  },
  kitAcoustic: {
    name: 'Studio Acoustic Kit',
    description: 'Natural warm kick, woody studio snare and balanced brass hats.',
    level: 0.48,
    tone: 9500,
    kick: { from: 135, to: 56, sweep: 0.06, decay: 0.28, drive: 0.08 },
    snare: { tone: 185, toneDecay: 0.13, highpass: 1400, noiseDecay: 0.22 },
    clap: { freq: 1200, spacing: 0.015, decay: 0.19 },
    hat: { highpass: 6800, closed: 0.048, open: 0.38 },
    rim: { freq: 1400, q: 7, decay: 0.06 },
  },
  kitAfroPerc: {
    name: 'Afro / Latin Perc Kit',
    description: 'Warm resonant kick, woody clave rim and crisp shaker hats.',
    level: 0.5,
    tone: 8200,
    kick: { from: 150, to: 52, sweep: 0.075, decay: 0.36, drive: 0.12 },
    snare: { tone: 215, toneDecay: 0.09, highpass: 1650, noiseDecay: 0.14 },
    clap: { freq: 1350, spacing: 0.011, decay: 0.17 },
    hat: { highpass: 6200, closed: 0.058, open: 0.24 },
    rim: { freq: 1850, q: 14, decay: 0.065 },
  },
  kitSynthwave: {
    name: 'LinnDrum 80s Kit',
    description: 'Big retro stadium kick, gated-feel snare and airy 80s clap.',
    level: 0.48,
    kick: { from: 190, to: 48, sweep: 0.07, decay: 0.44, drive: 0.24 },
    snare: { tone: 175, toneDecay: 0.14, highpass: 1300, noiseDecay: 0.32 },
    clap: { freq: 1400, spacing: 0.013, decay: 0.34 },
    hat: { highpass: 7800, closed: 0.044, open: 0.42 },
    rim: { freq: 1950, q: 9, decay: 0.05 },
  },
  kitTechno: {
    name: 'Berlin Techno Kit',
    description: 'Heavy driven industrial kick, metallic clap and piercing hats.',
    level: 0.46,
    kick: { from: 240, to: 44, sweep: 0.065, decay: 0.52, drive: 0.55 },
    snare: { tone: 220, toneDecay: 0.08, highpass: 2500, noiseDecay: 0.2 },
    clap: { freq: 1900, spacing: 0.007, decay: 0.28 },
    hat: { highpass: 9800, closed: 0.036, open: 0.44 },
    rim: { freq: 2900, q: 13, decay: 0.042 },
  },
  kitJazzBrush: {
    name: 'Neo-Soul / Jazz Kit',
    description: 'Soft feathered kick, delicate rim and mellow brushed hats.',
    level: 0.46,
    tone: 5600,
    kick: { from: 118, to: 52, sweep: 0.08, decay: 0.26, drive: 0.04 },
    snare: { tone: 170, toneDecay: 0.12, highpass: 950, noiseDecay: 0.16 },
    clap: { freq: 980, spacing: 0.016, decay: 0.15 },
    hat: { highpass: 4600, closed: 0.065, open: 0.34 },
    rim: { freq: 1280, q: 7, decay: 0.055 },
  },
};

export function isDrumInstrument(id: unknown): id is DrumInstrumentId {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(DRUM_KITS, id);
}

// Explicit list: PRESET_PATCHES also has `pad`, `keys` and `pluck`, which must stay classic here.
const EDM_PATCHES: Record<EdmInstrumentId, SynthPatch> = {
  electronight: sanitizePatch(PRESET_PATCHES.electronight),
  acidParty: sanitizePatch(PRESET_PATCHES.acidParty),
  aliveMau5: sanitizePatch(PRESET_PATCHES.aliveMau5),
  angryMan: sanitizePatch(PRESET_PATCHES.angryMan),
  asperasHelix: sanitizePatch(PRESET_PATCHES.asperasHelix),
  blackAshes: sanitizePatch(PRESET_PATCHES.blackAshes),
  brassCarnival: sanitizePatch(PRESET_PATCHES.brassCarnival),
  brazilianFlow: sanitizePatch(PRESET_PATCHES.brazilianFlow),
  brokenBits: sanitizePatch(PRESET_PATCHES.brokenBits),
  catchMe: sanitizePatch(PRESET_PATCHES.catchMe),
  chasingCar: sanitizePatch(PRESET_PATCHES.chasingCar),
  coinSweeper: sanitizePatch(PRESET_PATCHES.coinSweeper),
};

export const INSTRUMENTS: InstrumentInfo[] = [
  { id: 'keys', name: 'Keys', description: 'Soft FM electric piano with a short tine attack.', group: 'classic' },
  { id: 'pluck', name: 'Pluck', description: 'Bright filtered saw pluck with fast decay.', group: 'classic' },
  { id: 'pad', name: 'Pad', description: 'Slow, detuned saw pad with a long release.', group: 'classic' },
  { id: 'subBass', name: 'Sub Bass', description: 'Round, punchy sine bass with a touch of grit.', group: 'classic' },
  { id: 'bell', name: 'Bell', description: 'Inharmonic FM bell with a long decay.', group: 'classic' },
  { id: 'stab', name: 'Stab', description: 'Short detuned square/saw chord stab.', group: 'classic' },
  ...(Object.keys(EDM_PATCHES) as EdmInstrumentId[]).map(
    (id): InstrumentInfo => ({
      id,
      name: PRESET_PATCHES[id].name,
      description: PRESET_PATCHES[id].description,
      group: 'edm',
    }),
  ),
  ...(Object.keys(DRUM_KITS) as DrumInstrumentId[]).map(
    (id): InstrumentInfo => ({
      id,
      name: DRUM_KITS[id].name,
      description: DRUM_KITS[id].description,
      group: 'drums',
    }),
  ),
  ...HARMONY_SOUND_DESIGNS.map(
    (entry): InstrumentInfo => ({
      id: entry.id,
      name: entry.name,
      description: entry.description,
      group: entry.category,
    }),
  ),
];

const instrumentNames = new Map(INSTRUMENTS.map(({ id, name }) => [id, name]));

export function isMelodicInstrument(id: unknown): id is InstrumentId {
  return instrumentNames.has(id as InstrumentId) && !isDrumInstrument(id);
}

export function instrumentName(id: InstrumentId): string {
  return instrumentNames.get(id) ?? id;
}

export interface Voice {
  stop(at?: number): void;
  endTime: number;
}

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

function osc(ctx: BaseAudioContext, type: OscillatorType, freq: number, detune = 0): OscillatorNode {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  o.detune.value = detune;
  return o;
}

function gain(ctx: BaseAudioContext, v: number): GainNode {
  const g = ctx.createGain();
  g.gain.value = v;
  return g;
}

const softClipCurves = new Map<number, Float32Array<ArrayBuffer>>();

/** Normalised tanh transfer curve (output stays within -1..1); `amount` 0..1 sets the drive. */
function softClipCurve(amount: number): Float32Array<ArrayBuffer> {
  let curve = softClipCurves.get(amount);
  if (!curve) {
    const drive = 1 + amount * 8;
    curve = new Float32Array(257);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / 256) * 2 - 1;
      curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
    }
    softClipCurves.set(amount, curve);
  }
  return curve;
}

/** Starts the sources, frees the graph when they end, and returns a handle that can fade them out early. */
function startVoice(
  ctx: BaseAudioContext,
  amp: GainNode,
  sources: AudioScheduledSourceNode[],
  nodes: AudioNode[],
  when: number,
  endTime: number,
): Voice {
  for (const s of sources) {
    s.start(when);
    s.stop(endTime);
  }
  const first = sources[0];
  if (first) {
    first.onended = () => {
      for (const n of nodes) {
        try {
          n.disconnect();
        } catch {
          /* already disconnected */
        }
      }
    };
  }
  let stopped = false;
  const voice: Voice = {
    endTime,
    stop(at?: number) {
      if (stopped) return;
      stopped = true;
      const t = at ?? ctx.currentTime;
      if (t < when) {
        // A lookahead voice can be cancelled before its scheduled attack.
        for (const s of sources) s.stop(t);
        voice.endTime = t;
        return;
      }
      const fade = 0.03;
      try {
        amp.gain.cancelScheduledValues(t);
        amp.gain.setTargetAtTime(0, t, fade / 3);
        for (const s of sources) s.stop(t + fade);
      } catch {
        /* source may already be stopped */
      }
      voice.endTime = Math.min(voice.endTime, t + fade);
    },
  };
  return voice;
}

const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();

/** One second of white noise, shared by every drum hit on a context. */
export function noiseBuffer(ctx: BaseAudioContext, random = Math.random): AudioBuffer {
  let buffer = noiseBuffers.get(ctx);
  if (!buffer) {
    buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = random() * 2 - 1;
    noiseBuffers.set(ctx, buffer);
  }
  return buffer;
}

/** One-shot drum hit. Length comes from the kit, not the note duration. Unmapped notes play the rim/perc voice. */
function playDrum(
  ctx: BaseAudioContext,
  destination: AudioNode,
  kit: DrumKit,
  midi: number,
  when: number,
  velocity: number,
): Voice {
  // Level is scheduled at `when` (not set immediately) so stopping a not-yet-started hit keeps it silent.
  const amp = gain(ctx, 0);
  amp.gain.setValueAtTime(kit.level * velocity, when);
  const nodes: AudioNode[] = [amp];
  const sources: AudioScheduledSourceNode[] = [];
  let length = 0;

  const track = <T extends AudioNode>(n: T): T => {
    nodes.push(n);
    return n;
  };
  const tone = (type: OscillatorType, freq: number) => {
    const o = track(osc(ctx, type, freq));
    sources.push(o);
    return o;
  };
  const noise = () => {
    const s = track(ctx.createBufferSource());
    s.buffer = noiseBuffer(ctx);
    s.loop = true;
    sources.push(s);
    return s;
  };
  const filter = (type: BiquadFilterType, freq: number, q = 0.7) => {
    const f = track(ctx.createBiquadFilter());
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  };
  /** Percussive envelope: jumps to `peak` at `when`, then decays to silence. */
  const env = (peak: number, decay: number) => {
    const g = track(gain(ctx, 0));
    g.gain.setValueAtTime(peak, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
    length = Math.max(length, decay);
    return g;
  };
  const hat = (decay: number, peak: number) => {
    noise().connect(filter('highpass', kit.hat.highpass)).connect(env(peak, decay)).connect(amp);
  };

  switch (midi) {
    case DRUM_MIDI.kick: {
      const { from, to, sweep, decay, drive } = kit.kick;
      const body = tone('sine', from);
      body.frequency.setValueAtTime(from, when);
      body.frequency.exponentialRampToValueAtTime(to, when + sweep);
      const shaped = body.connect(env(1, decay));
      if (drive > 0) {
        const shaper = track(ctx.createWaveShaper());
        shaper.curve = softClipCurve(drive);
        shaper.oversample = '2x';
        shaped.connect(shaper).connect(amp);
      } else {
        shaped.connect(amp);
      }
      break;
    }
    case 40: // GM electric snare
    case DRUM_MIDI.snare: {
      const { tone: freq, toneDecay, highpass, noiseDecay } = kit.snare;
      const body = tone('triangle', freq);
      body.frequency.setValueAtTime(freq * 1.5, when);
      body.frequency.exponentialRampToValueAtTime(freq, when + 0.03);
      body.connect(env(0.6, toneDecay)).connect(amp);
      noise().connect(filter('highpass', highpass)).connect(env(0.7, noiseDecay)).connect(amp);
      break;
    }
    case DRUM_MIDI.clap: {
      const { freq, spacing, decay } = kit.clap;
      const burst = track(gain(ctx, 0));
      // Three quick slaps followed by the tail.
      for (let i = 0; i < 3; i++) {
        burst.gain.setValueAtTime(1, when + i * spacing);
        burst.gain.exponentialRampToValueAtTime(0.1, when + (i + 0.85) * spacing);
      }
      burst.gain.setValueAtTime(0.9, when + 3 * spacing);
      burst.gain.exponentialRampToValueAtTime(0.0001, when + 3 * spacing + decay);
      length = 3 * spacing + decay;
      noise().connect(filter('bandpass', freq, 1.4)).connect(burst).connect(amp);
      break;
    }
    case 41: case 43: case 45: case 47: case 48: case 50: {
      const hz = 92 * 2 ** ((midi - 41) / 12);
      const tom = tone('sine', hz);
      tom.frequency.setValueAtTime(hz * 1.45, when);
      tom.frequency.exponentialRampToValueAtTime(hz, when + 0.045);
      tom.connect(env(0.8, 0.33)).connect(amp);
      noise().connect(filter('bandpass', 1800)).connect(env(0.18, 0.04)).connect(amp);
      break;
    }
    case 49: // Crash
    case 51: // Ride
      noise().connect(filter('highpass', 4200)).connect(env(0.32, midi === 49 ? 1.3 : 0.72)).connect(amp);
      if (midi === 51) tone('sine', 2600).connect(env(0.1, 0.23)).connect(amp);
      break;
    case DRUM_MIDI.closedHat:
      hat(kit.hat.closed, 0.45);
      break;
    case DRUM_MIDI.openHat:
      hat(kit.hat.open, 0.35);
      break;
    case DRUM_MIDI.rim:
    default: {
      const { freq, q, decay } = kit.rim;
      const band = filter('bandpass', freq, q);
      tone('square', freq).connect(band);
      noise().connect(band);
      band.connect(env(0.9, decay)).connect(amp);
      break;
    }
  }

  if (kit.tone) {
    amp.connect(filter('lowpass', kit.tone)).connect(destination);
  } else {
    amp.connect(destination);
  }
  return startVoice(ctx, amp, sources, nodes, when, when + length + 0.02);
}

export function playNote(
  ctx: BaseAudioContext,
  destination: AudioNode,
  instrument: InstrumentId,
  midi: number,
  when: number,
  durationSec: number,
  velocity: number,
): Voice {
  const vel = Math.max(0, Math.min(1, velocity));
  if (isDrumInstrument(instrument)) {
    return playDrum(ctx, destination, DRUM_KITS[instrument], midi, when, vel);
  }
  const dur = Math.max(0.02, durationSec);
  const f = mtof(midi);
  const amp = gain(ctx, 0);
  const nodes: AudioNode[] = [amp];
  const oscs: OscillatorNode[] = [];
  const track = <T extends AudioNode>(n: T): T => {
    nodes.push(n);
    return n;
  };
  const trackOsc = (o: OscillatorNode) => {
    oscs.push(o);
    nodes.push(o);
    return o;
  };

  let peak = 0.25 * vel;
  let attack = 0.004;
  let release = 0.25;
  /** Natural decay: amp falls to `sustain` fraction over `decayTime` after attack. */
  let sustain = 0.5;
  let decayTime = 0.6;

  switch (instrument) {
    case 'keys': {
      peak = 0.18 * vel;
      const car = trackOsc(osc(ctx, 'sine', f));
      const mod = trackOsc(osc(ctx, 'sine', f));
      const modGain = track(gain(ctx, 0));
      const idx = f * (1.2 + 2.2 * vel);
      modGain.gain.setValueAtTime(idx, when);
      modGain.gain.exponentialRampToValueAtTime(Math.max(1, idx * 0.12), when + 0.6);
      mod.connect(modGain).connect(car.frequency);
      const tine = trackOsc(osc(ctx, 'sine', f * 14));
      const tineGain = track(gain(ctx, 0));
      tineGain.gain.setValueAtTime(0.12 * vel, when);
      tineGain.gain.exponentialRampToValueAtTime(0.0005, when + 0.05);
      tine.connect(tineGain).connect(amp);
      car.connect(amp);
      attack = 0.004;
      sustain = 0.35;
      decayTime = 1.2;
      release = 0.3;
      break;
    }
    case 'pluck': {
      peak = 0.22 * vel;
      const lp = track(ctx.createBiquadFilter());
      lp.type = 'lowpass';
      lp.Q.value = 3;
      const top = Math.min(9000, f * 8 + 800);
      lp.frequency.setValueAtTime(top, when);
      lp.frequency.exponentialRampToValueAtTime(Math.max(200, f * 1.5), when + 0.18);
      const a = trackOsc(osc(ctx, 'sawtooth', f, -5));
      const b = trackOsc(osc(ctx, 'square', f, 5));
      const bg = track(gain(ctx, 0.5));
      a.connect(lp);
      b.connect(bg).connect(lp);
      lp.connect(amp);
      attack = 0.002;
      sustain = 0.0;
      decayTime = 0.35;
      release = 0.08;
      break;
    }
    case 'pad': {
      peak = 0.1 * vel;
      const lp = track(ctx.createBiquadFilter());
      lp.type = 'lowpass';
      lp.frequency.value = Math.min(3200, f * 4 + 500);
      lp.Q.value = 0.5;
      for (const d of [-9, 0, 9]) {
        trackOsc(osc(ctx, 'sawtooth', f, d)).connect(lp);
      }
      lp.connect(amp);
      attack = 0.4;
      sustain = 1;
      decayTime = 0.1;
      release = 1.2;
      break;
    }
    case 'subBass': {
      peak = 0.3 * vel;
      const sine = trackOsc(osc(ctx, 'sine', f));
      const tri = trackOsc(osc(ctx, 'triangle', f * 2));
      const ws = track(ctx.createWaveShaper());
      const curve = new Float32Array(257);
      for (let i = 0; i < curve.length; i++) {
        const x = (i / 256) * 2 - 1;
        curve[i] = Math.tanh(x * 2.5);
      }
      ws.curve = curve;
      const tg = track(gain(ctx, 0.22));
      const lp = track(ctx.createBiquadFilter());
      lp.type = 'lowpass';
      lp.frequency.value = 600;
      lp.Q.value = 0.7;
      sine.connect(lp);
      tri.connect(ws).connect(tg).connect(lp);
      lp.connect(amp);
      attack = 0.006;
      sustain = 0.7;
      decayTime = 0.25;
      release = 0.12;
      break;
    }
    case 'bell': {
      peak = 0.2 * vel;
      const car = trackOsc(osc(ctx, 'sine', f));
      const mod = trackOsc(osc(ctx, 'sine', f * 3.5));
      const mg = track(gain(ctx, 0));
      const idx = f * 2.2;
      mg.gain.setValueAtTime(idx, when);
      mg.gain.exponentialRampToValueAtTime(Math.max(1, idx * 0.05), when + 2.5);
      mod.connect(mg).connect(car.frequency);
      car.connect(amp);
      attack = 0.002;
      sustain = 0.0;
      decayTime = 2.8;
      release = 0.6;
      break;
    }
    case 'stab': {
      peak = 0.14 * vel;
      const bp = track(ctx.createBiquadFilter());
      bp.type = 'lowpass';
      bp.Q.value = 2;
      bp.frequency.setValueAtTime(Math.min(7000, f * 6 + 600), when);
      bp.frequency.exponentialRampToValueAtTime(Math.max(300, f * 2), when + 0.2);
      trackOsc(osc(ctx, 'square', f, -8)).connect(bp);
      trackOsc(osc(ctx, 'sawtooth', f, 8)).connect(bp);
      bp.connect(amp);
      attack = 0.003;
      sustain = 0.25;
      decayTime = 0.25;
      release = 0.1;
      break;
    }
    default: {
      // SynthPatch playback for EDM presets and Sound Design Library entries.
      const patch =
        (instrument in EDM_PATCHES
          ? EDM_PATCHES[instrument as EdmInstrumentId]
          : getSoundDesignPatchById(instrument)) ?? EDM_PATCHES.electronight;
      const { type, spread } = patch.oscillator;
      const fat = type.startsWith('fat');
      const wave = (fat ? type.slice(3) : type) as OscillatorType;
      const detunes = fat ? [-spread, 0, spread] : [0];
      peak = (0.2 * vel) / Math.sqrt(detunes.length);

      const { frequency, Q, envOctaves, envAttack, envDecay } = patch.filter;
      const filter = track(ctx.createBiquadFilter());
      filter.type = patch.filter.type;
      filter.Q.value = Q;
      const topCutoff = Math.min(20000, frequency * Math.pow(2, envOctaves));
      filter.frequency.setValueAtTime(frequency, when);
      filter.frequency.exponentialRampToValueAtTime(topCutoff, when + envAttack);
      filter.frequency.exponentialRampToValueAtTime(frequency, when + envAttack + envDecay);
      for (const d of detunes) {
        trackOsc(osc(ctx, wave, f, d)).connect(filter);
      }

      const { distortion } = patch.effects;
      if (distortion > 0.01) {
        // Scale the oscillator stack into the curve's range, then restore its level.
        const stack = Math.sqrt(detunes.length);
        const pre = track(gain(ctx, 1 / stack));
        const shaper = track(ctx.createWaveShaper());
        shaper.curve = softClipCurve(distortion);
        shaper.oversample = '2x';
        const post = track(gain(ctx, stack));
        filter.connect(pre).connect(shaper).connect(post).connect(amp);
      } else {
        filter.connect(amp);
      }

      ({ attack, sustain, release, decay: decayTime } = patch.envelope);
      break;
    }
  }

  // Amp envelope (all times relative to `when`)
  const g = amp.gain;
  const noteEnd = when + dur;
  const atkEnd = when + attack;
  g.setValueAtTime(0, when);
  g.linearRampToValueAtTime(peak, atkEnd);
  const susLevel = Math.max(0.0001, peak * sustain);
  const decayEnd = atkEnd + decayTime;
  const rampEnd = Math.min(decayEnd, Math.max(noteEnd, atkEnd));
  let levelAtEnd = peak;
  if (sustain < 1 && rampEnd > atkEnd) {
    levelAtEnd = Math.max(0.0001, peak * Math.pow(susLevel / peak, (rampEnd - atkEnd) / decayTime));
    g.exponentialRampToValueAtTime(levelAtEnd, rampEnd);
  }
  const relStart = Math.max(noteEnd, atkEnd);
  g.setValueAtTime(levelAtEnd, relStart);
  g.exponentialRampToValueAtTime(0.0001, relStart + release);

  amp.connect(destination);
  return startVoice(ctx, amp, oscs, nodes, when, relStart + release + 0.02);
}
