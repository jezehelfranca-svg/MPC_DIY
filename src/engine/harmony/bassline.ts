/**
 * Harmony Lab: bass line generator with legacy styles and declarative chord-aware templates.
 * Roots and chord tones stay within a playable low register (MIDI 28..52 overall).
 */
import type { Chord } from './theory';
import type { NoteEvent } from './types';
import { createRng } from './random';

export type LegacyBassStyle = 'sustain' | 'pulse8' | 'rootFifth' | 'octaveBounce' | 'syncopated808' | 'walking';

export type TemplateBassStyle =
  | 'discoOctaves'
  | 'funkPocket'
  | 'slapSyncopation'
  | 'cityPopPickup'
  | 'houseOffbeat'
  | 'deepHouseRoller'
  | 'rollingAcid16'
  | 'brokenElectro'
  | 'boomBapSync'
  | 'neoSoulPocket'
  | 'trapGlideSub'
  | 'bossaTwoFeel'
  | 'latinTumbao'
  | 'sambaPulse'
  | 'reggaeOneDrop'
  | 'afrobeatInterlock'
  | 'ukgTwoStep'
  | 'dnbBrokenSub'
  | 'rockDriving8';

export type BassStyle = LegacyBassStyle | TemplateBassStyle;

export type BassCategory =
  | 'Classic & Utility'
  | 'Funk & Disco'
  | 'House & Techno'
  | 'Hip-Hop & R&B'
  | 'Jazz, Latin & World'
  | 'UK, DnB & Rock';

export const BASS_CATEGORIES: readonly BassCategory[] = [
  'Classic & Utility',
  'Funk & Disco',
  'House & Techno',
  'Hip-Hop & R&B',
  'Jazz, Latin & World',
  'UK, DnB & Rock',
];

export type BassRole =
  | 'bassRoot'
  | 'root'
  | 'third'
  | 'fifth'
  | 'seventh'
  | 'octave'
  | 'nextRootBelow'
  | 'nextRootAbove';

/** [stepIndex (16th-note position), chord-relative role, lengthInSteps, velocity] */
export type BassTemplateStep = readonly [number, BassRole, number, number];

export interface BassTemplateDef {
  id: TemplateBassStyle;
  name: string;
  category: Exclude<BassCategory, 'Classic & Utility'>;
  description: string;
  /** Grid loop length in quarter-note beats (4 = 1 bar / 16 steps, 8 = 2 bars / 32 steps). */
  loopBeats: 4 | 8;
  /** Steps per beat (4 = 16th notes). */
  stepsPerBeat: 4;
  steps: readonly BassTemplateStep[];
}

export interface BassStyleInfo {
  id: BassStyle;
  name: string;
  category: BassCategory;
  description: string;
  loopBeats?: 4 | 8;
  declarative?: boolean;
}

export const BASS_TEMPLATES: readonly BassTemplateDef[] = [
  // Funk & Disco
  {
    id: 'discoOctaves',
    name: 'Disco Octaves',
    category: 'Funk & Disco',
    description: 'Pumping 16th-note disco bass alternating anchor root and high octave.',
    loopBeats: 4,
    stepsPerBeat: 4,
    steps: [
      [0, 'bassRoot', 2, 0.92],
      [2, 'octave', 1, 0.73],
      [4, 'bassRoot', 2, 0.85],
      [6, 'octave', 1, 0.72],
      [8, 'bassRoot', 2, 0.88],
      [10, 'octave', 1, 0.72],
      [12, 'bassRoot', 2, 0.84],
      [14, 'octave', 1, 0.76],
    ],
  },
  {
    id: 'funkPocket',
    name: 'Funk Pocket',
    category: 'Funk & Disco',
    description: 'Syncopated 16th funk groove weaving octaves, chord fifths and thirds.',
    loopBeats: 4,
    stepsPerBeat: 4,
    steps: [
      [0, 'bassRoot', 2, 0.95],
      [3, 'octave', 1, 0.72],
      [6, 'fifth', 1, 0.75],
      [8, 'bassRoot', 2, 0.9],
      [11, 'third', 1, 0.67],
      [14, 'octave', 1, 0.83],
    ],
  },
  {
    id: 'slapSyncopation',
    name: 'Slap Syncopation',
    category: 'Funk & Disco',
    description: 'Punchy thumb-and-pop slap line with dead-note feel and 7th pops.',
    loopBeats: 4,
    stepsPerBeat: 4,
    steps: [
      [0, 'bassRoot', 1, 0.95],
      [2, 'bassRoot', 1, 0.6],
      [3, 'octave', 1, 0.86],
      [6, 'seventh', 1, 0.78],
      [7, 'octave', 1, 0.84],
      [10, 'bassRoot', 2, 0.9],
      [13, 'fifth', 1, 0.72],
      [15, 'nextRootBelow', 1, 0.76],
    ],
  },
  {
    id: 'cityPopPickup',
    name: 'City Pop Pickup',
    category: 'Funk & Disco',
    description: '2-bar Tokyo city-pop synth/electric bass with chromatic bar-2 pickup.',
    loopBeats: 8,
    stepsPerBeat: 4,
    steps: [
      [0, 'bassRoot', 2, 0.92],
      [3, 'fifth', 1, 0.72],
      [6, 'octave', 1, 0.8],
      [8, 'bassRoot', 2, 0.88],
      [11, 'third', 1, 0.7],
      [14, 'fifth', 2, 0.78],
      [16, 'bassRoot', 2, 0.92],
      [19, 'octave', 1, 0.78],
      [22, 'seventh', 2, 0.76],
      [24, 'bassRoot', 2, 0.88],
      [27, 'fifth', 1, 0.72],
      [29, 'seventh', 1, 0.74],
      [30, 'nextRootBelow', 2, 0.84],
    ],
  },

  // House & Techno
  {
    id: 'houseOffbeat',
    name: 'House Offbeat',
    category: 'House & Techno',
    description: 'Classic sidechain-style off-beat house bass pumping between the kicks.',
    loopBeats: 4,
    stepsPerBeat: 4,
    steps: [
      [2, 'bassRoot', 2, 0.85],
      [6, 'bassRoot', 2, 0.78],
      [10, 'bassRoot', 2, 0.85],
      [14, 'bassRoot', 2, 0.78],
    ],
  },
  {
    id: 'deepHouseRoller',
    name: 'Deep House Roller',
    category: 'House & Techno',
    description: 'Warm rolling deep-house groove with subtle fifth and seventh lifts.',
    loopBeats: 4,
    stepsPerBeat: 4,
    steps: [
      [0, 'bassRoot', 3, 0.88],
      [3, 'bassRoot', 2, 0.74],
      [6, 'fifth', 2, 0.78],
      [10, 'bassRoot', 2, 0.84],
      [12, 'seventh', 2, 0.72],
      [14, 'fifth', 2, 0.76],
    ],
  },
  {
    id: 'rollingAcid16',
    name: 'Rolling Acid 16th',
    category: 'House & Techno',
    description: 'Hypnotic 303-inspired 16th ostinato jumping across root, fifth and octave.',
    loopBeats: 4,
    stepsPerBeat: 4,
    steps: [
      [0, 'bassRoot', 1, 0.94],
      [1, 'bassRoot', 1, 0.62],
      [2, 'octave', 1, 0.84],
      [3, 'bassRoot', 1, 0.65],
      [4, 'fifth', 1, 0.76],
      [6, 'bassRoot', 1, 0.88],
      [7, 'octave', 1, 0.74],
      [8, 'bassRoot', 1, 0.92],
      [9, 'third', 1, 0.66],
      [10, 'octave', 1, 0.84],
      [12, 'bassRoot', 1, 0.88],
      [14, 'seventh', 1, 0.78],
      [15, 'fifth', 1, 0.68],
    ],
  },
  {
    id: 'brokenElectro',
    name: 'Broken Electro',
    category: 'House & Techno',
    description: 'Detroit electro syncopated sub pattern with robotic octave stabs.',
    loopBeats: 4,
    stepsPerBeat: 4,
    steps: [
      [0, 'bassRoot', 3, 0.94],
      [3, 'octave', 1, 0.78],
      [6, 'bassRoot', 2, 0.86],
      [10, 'fifth', 2, 0.8],
      [12, 'bassRoot', 2, 0.88],
      [14, 'octave', 1, 0.75],
    ],
  },

  // Hip-Hop & R&B
  {
    id: 'boomBapSync',
    name: 'Boom Bap Syncopated',
    category: 'Hip-Hop & R&B',
    description: 'Dusty 90s hip-hop bass locking to syncopated kick hits with fifth walkups.',
    loopBeats: 4,
    stepsPerBeat: 4,
    steps: [
      [0, 'bassRoot', 4, 0.92],
      [7, 'bassRoot', 2, 0.76],
      [9, 'fifth', 1, 0.74],
      [10, 'bassRoot', 4, 0.88],
      [14, 'nextRootBelow', 2, 0.78],
    ],
  },
  {
    id: 'neoSoulPocket',
    name: 'Neo-Soul Pocket',
    category: 'Hip-Hop & R&B',
    description: '2-bar melodic R&B pocket with warm chord-tone approaches and anticipations.',
    loopBeats: 8,
    stepsPerBeat: 4,
    steps: [
      [0, 'bassRoot', 5, 0.88],
      [6, 'third', 2, 0.7],
      [8, 'fifth', 2, 0.76],
      [10, 'bassRoot', 4, 0.84],
      [14, 'seventh', 2, 0.72],
      [16, 'bassRoot', 5, 0.88],
      [22, 'fifth', 2, 0.74],
      [24, 'third', 2, 0.72],
      [26, 'bassRoot', 3, 0.84],
      [30, 'nextRootBelow', 2, 0.8],
    ],
  },
  {
    id: 'trapGlideSub',
    name: 'Trap Glide Sub',
    category: 'Hip-Hop & R&B',
    description: 'Heavy sustained 808 sub hits with high-octave turnaround glide accent.',
    loopBeats: 8,
    stepsPerBeat: 4,
    steps: [
      [0, 'bassRoot', 6, 0.96],
      [6, 'bassRoot', 4, 0.86],
      [10, 'fifth', 4, 0.82],
      [16, 'bassRoot', 6, 0.95],
      [22, 'bassRoot', 3, 0.84],
      [26, 'octave', 2, 0.88],
      [28, 'bassRoot', 4, 0.9],
    ],
  },

  // Jazz, Latin & World
  {
    id: 'bossaTwoFeel',
    name: 'Bossa Two-Feel',
    category: 'Jazz, Latin & World',
    description: 'Classic Brazilian bossa nova root-and-fifth dotted-quarter pulse.',
    loopBeats: 4,
    stepsPerBeat: 4,
    steps: [
      [0, 'bassRoot', 5, 0.88],
      [6, 'fifth', 2, 0.7],
      [8, 'bassRoot', 5, 0.82],
      [14, 'fifth', 2, 0.68],
    ],
  },
  {
    id: 'latinTumbao',
    name: 'Latin Tumbao',
    category: 'Jazz, Latin & World',
    description: 'Anticipated Afro-Cuban tumbao hitting the "and" of 2 and beat 4.',
    loopBeats: 4,
    stepsPerBeat: 4,
    steps: [
      [0, 'bassRoot', 3, 0.84],
      [6, 'fifth', 4, 0.88],
      [12, 'bassRoot', 4, 0.9],
    ],
  },
  {
    id: 'sambaPulse',
    name: 'Samba Surdo',
    category: 'Jazz, Latin & World',
    description: '2-bar upbeat samba bass locking to the surdo heart and bar-2 turnaround.',
    loopBeats: 8,
    stepsPerBeat: 4,
    steps: [
      [0, 'bassRoot', 3, 0.88],
      [3, 'fifth', 1, 0.68],
      [4, 'fifth', 3, 0.78],
      [8, 'bassRoot', 3, 0.9],
      [12, 'fifth', 3, 0.8],
      [16, 'bassRoot', 3, 0.88],
      [20, 'third', 3, 0.76],
      [24, 'fifth', 3, 0.84],
      [28, 'seventh', 2, 0.76],
      [30, 'nextRootBelow', 2, 0.82],
    ],
  },
  {
    id: 'reggaeOneDrop',
    name: 'Reggae One-Drop',
    category: 'Jazz, Latin & World',
    description: 'Spacious dub/reggae line leaving beat 1 open for deep sub drop weight.',
    loopBeats: 4,
    stepsPerBeat: 4,
    steps: [
      [2, 'bassRoot', 2, 0.86],
      [4, 'fifth', 2, 0.74],
      [8, 'bassRoot', 4, 0.94],
      [14, 'third', 2, 0.72],
    ],
  },
  {
    id: 'afrobeatInterlock',
    name: 'Afrobeat Interlock',
    category: 'Jazz, Latin & World',
    description: 'Interlocking West African 3-3-2 syncopated bass phrase with octave bounce.',
    loopBeats: 4,
    stepsPerBeat: 4,
    steps: [
      [0, 'bassRoot', 2, 0.92],
      [3, 'bassRoot', 2, 0.82],
      [6, 'fifth', 2, 0.84],
      [10, 'octave', 1, 0.76],
      [12, 'bassRoot', 2, 0.88],
      [14, 'fifth', 2, 0.78],
    ],
  },

  // UK, DnB & Rock
  {
    id: 'ukgTwoStep',
    name: 'UKG 2-Step Sub',
    category: 'UK, DnB & Rock',
    description: 'Skipping UK Garage sub-bass locking around 2-step kick syncopations.',
    loopBeats: 4,
    stepsPerBeat: 4,
    steps: [
      [0, 'bassRoot', 3, 0.92],
      [3, 'octave', 1, 0.72],
      [7, 'bassRoot', 2, 0.82],
      [10, 'bassRoot', 3, 0.9],
      [14, 'fifth', 2, 0.78],
    ],
  },
  {
    id: 'dnbBrokenSub',
    name: 'DnB Broken Sub',
    category: 'UK, DnB & Rock',
    description: '2-bar drum & bass sub roller with deep sustained downbeats and syncopated kicks.',
    loopBeats: 8,
    stepsPerBeat: 4,
    steps: [
      [0, 'bassRoot', 6, 0.95],
      [10, 'bassRoot', 4, 0.9],
      [14, 'fifth', 2, 0.8],
      [16, 'bassRoot', 6, 0.95],
      [24, 'third', 2, 0.78],
      [26, 'bassRoot', 4, 0.9],
      [30, 'nextRootAbove', 2, 0.82],
    ],
  },
  {
    id: 'rockDriving8',
    name: 'Driving Rock 8ths',
    category: 'UK, DnB & Rock',
    description: 'Straight driving rock eighth-note groove with melodic fifth & approach turnaround.',
    loopBeats: 4,
    stepsPerBeat: 4,
    steps: [
      [0, 'bassRoot', 2, 0.92],
      [2, 'bassRoot', 2, 0.76],
      [4, 'bassRoot', 2, 0.84],
      [6, 'bassRoot', 2, 0.74],
      [8, 'bassRoot', 2, 0.88],
      [10, 'fifth', 2, 0.78],
      [12, 'bassRoot', 2, 0.84],
      [14, 'nextRootBelow', 2, 0.8],
    ],
  },
];

const LEGACY_BASS_STYLES: readonly BassStyleInfo[] = [
  { id: 'sustain', name: 'Sustain', category: 'Classic & Utility', description: 'Clean sustained root bass held across each chord.' },
  { id: 'pulse8', name: 'Eighth Pulse', category: 'Classic & Utility', description: 'Steady driving eighth-note root pulse.' },
  { id: 'rootFifth', name: 'Root & Fifth', category: 'Classic & Utility', description: 'Quarter-note groove alternating root and chord fifth.' },
  { id: 'octaveBounce', name: 'Octave Bounce', category: 'Classic & Utility', description: 'Bouncing eighth-note root and upper octave line.' },
  { id: 'syncopated808', name: 'Syncopated 808', category: 'Classic & Utility', description: 'Seeded hip-hop 808 pattern with subtle fifth and octave accents.' },
  { id: 'walking', name: 'Walking', category: 'Classic & Utility', description: 'Jazz quarter-note walking line with chromatic approach tones.' },
];

export const BASS_STYLES: BassStyleInfo[] = [
  ...LEGACY_BASS_STYLES,
  ...BASS_TEMPLATES.map((t) => ({
    id: t.id,
    name: t.name,
    category: t.category,
    description: t.description,
    loopBeats: t.loopBeats,
    declarative: true,
  })),
];

const BASS_STYLE_BY_ID = new Map<BassStyle, BassStyleInfo>(BASS_STYLES.map((b) => [b.id, b]));
const BASS_TEMPLATE_BY_ID = new Map<BassStyle, BassTemplateDef>(BASS_TEMPLATES.map((t) => [t.id, t]));

export function getBassStyle(id: BassStyle): BassStyleInfo {
  return BASS_STYLE_BY_ID.get(id) ?? BASS_STYLES[0];
}

export interface BassOptions {
  octaveMidi?: number;
  seed: number;
  /** Optional swing (0..0.5) applied to odd 16th steps on declarative templates. */
  swing?: number;
}

const MIN_BASS_MIDI = 28;
const MAX_BASS_MIDI = 52;

function clampBassRegister(midi: number): number {
  let m = Math.round(midi);
  while (m > MAX_BASS_MIDI) m -= 12;
  while (m < MIN_BASS_MIDI) m += 12;
  return Math.max(MIN_BASS_MIDI, Math.min(MAX_BASS_MIDI, m));
}

function pitchInLowWindow(pc: number, octaveMidi: number): number {
  const lo = octaveMidi - 7;
  return clampBassRegister(lo + ((((pc - lo) % 12) + 12) % 12));
}

/** Anchor bass root placed in [octaveMidi-7, octaveMidi+4] (29..40 by default) so +12 stays under 53. */
function rootOf(chord: Chord, octaveMidi: number): number {
  const pc = chord.bassPc ?? chord.rootPc;
  return pitchInLowWindow(pc, octaveMidi);
}

/** Harmonic root independent of slash bassPc. */
function harmonicRootOf(chord: Chord, octaveMidi: number): number {
  return pitchInLowWindow(chord.rootPc, octaveMidi);
}

function fifthIntervalOf(chord: Chord): number {
  const iv = chord.intervals.map((i) => ((i % 12) + 12) % 12);
  return iv.includes(7) ? 7 : iv.includes(6) ? 6 : iv.includes(8) ? 8 : 7;
}

function thirdIntervalOf(chord: Chord): number {
  const iv = chord.intervals.map((i) => ((i % 12) + 12) % 12);
  if (iv.includes(3)) return 3;
  if (iv.includes(4)) return 4;
  if (iv.includes(5)) return 5;
  if (iv.includes(2)) return 2;
  return 0;
}

function seventhIntervalOf(chord: Chord): number {
  const iv = chord.intervals.map((i) => ((i % 12) + 12) % 12);
  if (iv.includes(10)) return 10;
  if (iv.includes(11)) return 11;
  if (iv.includes(9)) return 9;
  return fifthIntervalOf(chord);
}

function fifthOf(chord: Chord, root: number): number {
  return clampBassRegister(root + fifthIntervalOf(chord));
}

function toneIntervals(chord: Chord): number[] {
  return [...new Set(chord.intervals.map((i) => ((i % 12) + 12) % 12).filter((i) => i !== 0))].sort((a, b) => a - b);
}

/**
 * Chord-aware pitch role resolver for declarative bass templates.
 * Distinguishes slash-chord bassRoot from harmonic root, resolves true chord 3rd/5th/7th
 * intervals, and resolves chromatic approach notes wrapping cleanly to the next chord.
 */
export function resolveBassRole(
  role: BassRole,
  chord: Chord,
  nextChord: Chord,
  octaveMidi: number,
): number {
  const anchor = rootOf(chord, octaveMidi);
  const harmRoot = harmonicRootOf(chord, octaveMidi);
  switch (role) {
    case 'bassRoot':
      return anchor;
    case 'root':
      return harmRoot;
    case 'third':
      return clampBassRegister(harmRoot + thirdIntervalOf(chord));
    case 'fifth':
      return clampBassRegister(harmRoot + fifthIntervalOf(chord));
    case 'seventh':
      return clampBassRegister(harmRoot + seventhIntervalOf(chord));
    case 'octave':
      return clampBassRegister(anchor + 12);
    case 'nextRootBelow': {
      const nextAnchor = rootOf(nextChord, octaveMidi);
      return nextAnchor - 1 >= MIN_BASS_MIDI ? nextAnchor - 1 : nextAnchor + 11;
    }
    case 'nextRootAbove': {
      const nextAnchor = rootOf(nextChord, octaveMidi);
      return nextAnchor + 1 <= MAX_BASS_MIDI ? nextAnchor + 1 : nextAnchor - 11;
    }
  }
}

function generateDeclarativeBass(
  chords: Chord[],
  beatsPerChord: number[],
  template: BassTemplateDef,
  octaveMidi: number,
  swing: number,
): NoteEvent[] {
  const stepLen = 1 / template.stepsPerBeat;
  const clampedSwing = Math.min(0.5, Math.max(0, swing));
  const out: NoteEvent[] = [];
  let cursor = 0;

  for (let c = 0; c < chords.length; c++) {
    const chord = chords[c];
    const nextChord = chords[(c + 1) % chords.length];
    const chordDur = beatsPerChord[c] ?? 4;
    if (!(chordDur > 0) || !Number.isFinite(chordDur)) continue;

    const chordStart = cursor;
    const chordEnd = cursor + chordDur;
    cursor = chordEnd;

    const firstCycle = Math.floor(chordStart / template.loopBeats);
    const lastCycle = Math.floor((chordEnd - 1e-6) / template.loopBeats);
    const scheduled: { midi: number; time: number; rawDur: number; velocity: number }[] = [];

    for (let cycle = firstCycle; cycle <= lastCycle; cycle++) {
      const cycleStart = cycle * template.loopBeats;
      for (const [stepIndex, role, lengthInSteps, velocity] of template.steps) {
        const rawTime = cycleStart + stepIndex * stepLen;
        if (rawTime < chordStart - 1e-6 || rawTime >= chordEnd - 1e-6) continue;
        const swingShift = stepIndex % 2 === 1 ? clampedSwing * stepLen : 0;
        const time = Math.min(chordEnd - 0.02, Math.max(chordStart, rawTime + swingShift));
        const midi = resolveBassRole(role, chord, nextChord, octaveMidi);
        scheduled.push({
          midi,
          time,
          rawDur: Math.max(0.05, lengthInSteps * stepLen * 0.94),
          velocity: Math.min(1, Math.max(0.05, velocity)),
        });
      }
    }

    // Guarantee short chord slots never fall completely silent in sparse patterns (e.g. offbeat/one-drop).
    if (scheduled.length === 0) {
      scheduled.push({
        midi: resolveBassRole('bassRoot', chord, nextChord, octaveMidi),
        time: chordStart,
        rawDur: Math.min(chordDur * 0.9, 0.9),
        velocity: 0.82,
      });
    }

    scheduled.sort((a, b) => a.time - b.time || a.midi - b.midi);

    // Monophonic bassline clamping: prevent overlapping consecutive hits within the chord slot.
    for (let i = 0; i < scheduled.length; i++) {
      const cur = scheduled[i];
      const nextTime = i + 1 < scheduled.length ? scheduled[i + 1].time : chordEnd;
      const maxDur = i + 1 < scheduled.length ? Math.max(0.02, nextTime - cur.time - 0.01) : chordEnd - cur.time;
      const duration = Math.min(cur.rawDur, chordEnd - cur.time, maxDur);
      if (duration <= 0.005) continue;
      out.push({
        midi: cur.midi,
        time: cur.time,
        duration,
        velocity: cur.velocity,
      });
    }
  }

  return out.sort((a, b) => a.time - b.time || a.midi - b.midi);
}

export function generateBass(chords: Chord[], beatsPerChord: number[], style: BassStyle, opts: BassOptions): NoteEvent[] {
  if (chords.length === 0) return [];
  const oct = opts.octaveMidi ?? 36;
  const template = BASS_TEMPLATE_BY_ID.get(style);
  if (template) {
    return generateDeclarativeBass(chords, beatsPerChord, template, oct, opts.swing ?? 0);
  }

  const rng = createRng(opts.seed);
  const out: NoteEvent[] = [];
  let start = 0;
  const add = (midi: number, time: number, dur: number, vel: number, end: number) => {
    const d = Math.min(dur, end - time);
    if (d > 0.001 && time < end) {
      out.push({ midi: clampBassRegister(midi), time, duration: d, velocity: Math.min(1, Math.max(0.05, vel)) });
    }
  };

  for (let c = 0; c < chords.length; c++) {
    const chord = chords[c];
    const beats = beatsPerChord[c] ?? 4;
    if (!(beats > 0) || !Number.isFinite(beats)) continue;
    const end = start + beats;
    const root = rootOf(chord, oct);
    const fifth = fifthOf(chord, root);
    switch (style) {
      case 'sustain':
        add(root, start, beats * 0.98, 0.85, end);
        break;
      case 'pulse8':
        for (let i = 0; i < Math.round(beats * 2); i++) add(root, start + i * 0.5, 0.45, i % 8 === 0 ? 0.9 : i % 2 === 0 ? 0.75 : 0.6, end);
        break;
      case 'rootFifth':
        for (let b = 0; b < Math.round(beats); b++) add(b % 4 === 2 ? fifth : root, start + b, 0.9, b % 4 === 0 ? 0.9 : 0.72, end);
        break;
      case 'octaveBounce':
        for (let i = 0; i < Math.round(beats * 2); i++) add(i % 2 === 0 ? root : root + 12, start + i * 0.5, 0.45, i % 2 === 0 ? 0.85 : 0.65, end);
        break;
      case 'syncopated808': {
        for (let bar = 0; bar * 4 < beats; bar++) {
          const t0 = start + bar * 4;
          add(root, t0, 1.4, 0.95, end);
          add(rng() < 0.25 ? fifth : root, t0 + 1.5, 1.4, 0.8, end);
          add(rng() < 0.35 ? root + 12 : root, t0 + 3, 0.95, 0.85, end);
        }
        break;
      }
      case 'walking': {
        const next = chords[(c + 1) % chords.length];
        const nextRoot = rootOf(next, oct);
        const tones = toneIntervals(chord).map((i) => root + i);
        const count = Math.max(1, Math.round(beats));
        let prevNote = root;
        for (let b = 0; b < count; b++) {
          let note: number;
          if (b === 0) note = root;
          else if (b === count - 1) {
            const below = nextRoot - 1 >= 28 ? nextRoot - 1 : nextRoot + 1;
            const above = nextRoot + 1;
            const dBelow = Math.abs(below - prevNote);
            const dAbove = Math.abs(above - prevNote);
            note = dBelow === dAbove ? (rng() < 0.5 ? below : above) : dBelow < dAbove ? below : above;
          } else {
            const t = tones.length ? tones : [fifth];
            note = t[(b - 1) % t.length];
            if (b % 4 === 2 && t.length > 1) note = t[Math.min(1, t.length - 1)];
            if (note > 52) note -= 12;
          }
          add(note, start + b, 0.92, b % 4 === 0 ? 0.9 : 0.72, end);
          prevNote = note;
        }
        break;
      }
    }
    start = end;
  }
  return out.sort((a, b) => a.time - b.time || a.midi - b.midi);
}
