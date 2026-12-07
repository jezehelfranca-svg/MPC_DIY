/** Harmony Lab: style-aware chord progression generation (seeded, original style maps). */
import { Chord, ChordExtension, diatonicChord } from './theory';
import { colorChordByToken, isColorToken } from './colorChords';
import { createRng } from './random';

export type Dist = Record<string, number>;
export type Transitions = Record<string, Dist>;

export interface StyleDef {
  id: string;
  name: string;
  description: string;
  preferredScale: string;
  extension: ChordExtension;
  beatsPerChord: number;
  startTokens: Dist;
  transitions: Transitions;
  bpmRange: [number, number];
}

export const DIATONIC_TOKENS = ['1', '2', '3', '4', '5', '6', '7'] as const;

export function resolveToken(token: string, keyRootPc: number, scaleId: string, extension: ChordExtension = 'triad'): Chord {
  if (isColorToken(token)) return colorChordByToken(token, keyRootPc, scaleId, extension);
  const d = parseInt(token, 10);
  const degree = d >= 1 && d <= 7 ? d - 1 : 0;
  return diatonicChord(keyRootPc, scaleId, degree, extension);
}

export const STYLES: StyleDef[] = [
  {
    id: 'pop',
    name: 'Radio Pop',
    description: 'Bright four-chord loops that resolve with confidence.',
    preferredScale: 'major',
    extension: 'triad',
    beatsPerChord: 4,
    bpmRange: [95, 130],
    startTokens: { '1': 5, '6': 2, '4': 1 },
    transitions: {
      '1': { '4': 4, '5': 4, '6': 3, '2': 1, '3': 1 },
      '2': { '5': 5, '4': 2, '1': 1 },
      '3': { '6': 4, '4': 3, '2': 1 },
      '4': { '1': 3, '5': 4, '6': 2, '2': 1 },
      '5': { '1': 4, '6': 4, '4': 2, '3': 1 },
      '6': { '4': 5, '5': 3, '2': 2, '3': 1 },
      '7': { '1': 3, '3': 1, '6': 1 },
    },
  },
  {
    id: 'neoSoul',
    name: 'Velvet Soul',
    description: 'Lush ninth chords drifting through 2, 3, 4 and 6 over a dorian floor.',
    preferredScale: 'dorian',
    extension: 'ninth',
    beatsPerChord: 4,
    bpmRange: [68, 96],
    startTokens: { '1': 3, '4': 2, '2': 2, '6': 1 },
    transitions: {
      '1': { '4': 4, '2': 3, '6': 3, '3': 2, '7': 1 },
      '2': { '5': 3, '3': 3, '6': 2, '4': 2 },
      '3': { '6': 4, '4': 3, '2': 2 },
      '4': { '3': 4, '2': 3, '1': 3, '6': 2 },
      '5': { '1': 3, '6': 3, '4': 2 },
      '6': { '2': 4, '4': 3, '3': 2, '5': 1 },
      '7': { '1': 3, '3': 2, '6': 1 },
    },
  },
  {
    id: 'lofi',
    name: 'Dusty Tape',
    description: 'Mellow seventh chords moving through classic 2-5-1 and 3-6-2-5 turnarounds.',
    preferredScale: 'major',
    extension: 'seventh',
    beatsPerChord: 4,
    bpmRange: [68, 90],
    startTokens: { '1': 3, '2': 2, '6': 2, '4': 2 },
    transitions: {
      '1': { '6': 4, '4': 3, '2': 3, '3': 2 },
      '2': { '5': 6, '7': 1, '4': 1 },
      '3': { '6': 5, '4': 2, '2': 2 },
      '4': { '3': 4, '5': 3, '2': 2, '1': 2 },
      '5': { '1': 5, '6': 3, '3': 1 },
      '6': { '2': 5, '4': 3, '5': 1, '3': 1 },
      '7': { '3': 3, '1': 2 },
    },
  },
  {
    id: 'darkTrap',
    name: 'Night Shift',
    description: 'Minor i, b6, b7 and the raised-leading-tone V for a harmonic-minor bite.',
    preferredScale: 'harmonicMinor',
    extension: 'triad',
    beatsPerChord: 4,
    bpmRange: [120, 160],
    startTokens: { '1': 8, '6': 1 },
    transitions: {
      '1': { '6': 4, 'b7': 3, '5': 3, '4': 2, 'bII': 1 },
      '4': { '5': 3, '1': 2, '6': 2 },
      '5': { '1': 6, '6': 2, '4': 1 },
      '6': { '5': 4, 'b7': 3, '1': 2, '4': 1 },
      'b7': { '1': 3, '6': 3, '5': 2 },
      '7': { '1': 4, '5': 1 },
      'bII': { '1': 4, '5': 1 },
    },
  },
  {
    id: 'house',
    name: 'Warehouse Keys',
    description: 'Minor-key piano-house loops built on i, VII, VI and iv.',
    preferredScale: 'minor',
    extension: 'seventh',
    beatsPerChord: 2,
    bpmRange: [120, 128],
    startTokens: { '1': 6, '6': 1, '4': 1 },
    transitions: {
      '1': { '7': 4, '4': 3, '6': 3, '3': 1 },
      '3': { '7': 3, '4': 2, '6': 2 },
      '4': { '1': 3, '7': 3, '6': 2, '5': 1 },
      '5': { '1': 4, '6': 2 },
      '6': { '7': 5, '1': 2, '4': 2, '3': 1 },
      '7': { '1': 4, '6': 3, '3': 2 },
    },
  },
  {
    id: 'jazz',
    name: 'Blue Lantern',
    description: 'Seventh chords with strong ii-V-I motion, secondary dominants and tritone subs.',
    preferredScale: 'major',
    extension: 'seventh',
    beatsPerChord: 4,
    bpmRange: [90, 160],
    startTokens: { '1': 4, '2': 3, '6': 1, '3': 1 },
    transitions: {
      '1': { '2': 3, '6': 3, '4': 3, '3': 2, 'V/V': 1 },
      '2': { '5': 8, 'SubV': 2, 'V/V': 1 },
      '3': { '6': 4, 'V/vi': 3, '2': 2 },
      '4': { '5': 3, '2': 3, '7': 2, '4m': 2, '1': 1 },
      '4m': { '1': 3, '3': 2, '5': 2 },
      '5': { '1': 8, '6': 2, '3': 1 },
      '6': { '2': 6, '5': 1, '4': 1 },
      '7': { 'V/vi': 3, '3': 2, '1': 2 },
      'V/V': { '5': 6, '2': 1 },
      'V/vi': { '6': 6, '2': 1 },
      'SubV': { '1': 8, '3': 1 },
    },
  },
  {
    id: 'cinematic',
    name: 'Wide Screen',
    description: 'Slow minor-key swells with add9 colour and a major-IV lift.',
    preferredScale: 'minor',
    extension: 'add9',
    beatsPerChord: 8,
    bpmRange: [60, 90],
    startTokens: { '1': 5, '6': 2, '3': 1 },
    transitions: {
      '1': { '6': 4, '3': 3, '7': 3, '4': 2, 'bII': 1 },
      '3': { '7': 4, '6': 3, '4': 2 },
      '4': { '1': 3, '6': 2, '5': 2, '3': 2 },
      '5': { '1': 4, '6': 2 },
      '6': { '3': 3, '7': 3, '4': 2, '1': 2, '4m': 1 },
      '7': { '1': 4, '6': 3, '3': 2 },
      '4m': { '1': 4, '5': 1 },
      'bII': { '1': 4, '7': 1 },
    },
  },
  {
    id: 'afrobeats',
    name: 'Sunny Groove',
    description: 'Warm major loops circling 1, 5, 6 and 4.',
    preferredScale: 'major',
    extension: 'triad',
    beatsPerChord: 4,
    bpmRange: [98, 112],
    startTokens: { '1': 4, '6': 3, '4': 2 },
    transitions: {
      '1': { '5': 3, '4': 3, '6': 3, '2': 1 },
      '2': { '5': 3, '4': 2, '1': 1 },
      '3': { '6': 3, '4': 3 },
      '4': { '1': 3, '5': 3, '6': 2 },
      '5': { '6': 3, '4': 3, '1': 3, '3': 1 },
      '6': { '4': 4, '5': 2, '1': 2 },
      '7': { '1': 2, '3': 1 },
    },
  },
  {
    id: 'reggaeton',
    name: 'Island Heat',
    description: 'Minor-key i, VII, VI, III cycles that sit under a dembow rhythm.',
    preferredScale: 'minor',
    extension: 'triad',
    beatsPerChord: 4,
    bpmRange: [88, 100],
    startTokens: { '1': 8, '6': 1 },
    transitions: {
      '1': { '7': 4, '6': 4, '4': 2, '3': 1 },
      '3': { '7': 4, '6': 2, '4': 1 },
      '4': { '1': 3, '7': 3, '6': 2 },
      '5': { '1': 4, '6': 2 },
      '6': { '7': 5, '3': 3, '1': 2, '4': 1 },
      '7': { '1': 5, '6': 3, '3': 2 },
    },
  },
  {
    id: 'synthwave',
    name: 'Neon Highway',
    description: 'Retro-futurist minor loops with seventh chords and big VI-VII-i lifts.',
    preferredScale: 'minor',
    extension: 'seventh',
    beatsPerChord: 4,
    bpmRange: [80, 118],
    startTokens: { '1': 5, '6': 2, '4': 1 },
    transitions: {
      '1': { '6': 4, '3': 3, '7': 3, '4': 2 },
      '3': { '7': 4, '6': 3, '4': 2 },
      '4': { '1': 3, '6': 3, '7': 2, '5': 1 },
      '5': { '1': 4, '6': 2 },
      '6': { '7': 4, '3': 3, '1': 2, '4': 2 },
      '7': { '1': 5, '3': 2, '6': 2 },
    },
  },
  {
    id: 'gospel',
    name: 'Sunday Rise',
    description: 'Rich sevenths with 4-5-3-6 climbs, secondary dominants and minor-iv passing chords.',
    preferredScale: 'major',
    extension: 'seventh',
    beatsPerChord: 4,
    bpmRange: [70, 110],
    startTokens: { '1': 4, '4': 3, '2': 1 },
    transitions: {
      '1': { '4': 5, '6': 2, '2': 2, '5': 1 },
      '2': { '5': 5, '3': 1, 'V/V': 1 },
      '3': { '6': 3, 'V/vi': 4, '4': 2 },
      '4': { '5': 5, '1': 2, '4m': 2, '2': 1 },
      '4m': { '1': 5, '3': 1 },
      '5': { '3': 4, '1': 3, '6': 3 },
      '6': { '2': 4, '4': 3, '5': 2 },
      '7': { '3': 3, '1': 1 },
      'V/V': { '5': 6 },
      'V/vi': { '6': 6, '2': 1 },
    },
  },
];

export const STYLE_LIST = STYLES;

export function getStyle(id: string): StyleDef {
  return STYLES.find((s) => s.id === id) ?? STYLES[0];
}

// ---------------------------------------------------------------------------

function normalize(d: Dist): Dist {
  let total = 0;
  for (const k of Object.keys(d)) total += Math.max(0, d[k]);
  const out: Dist = {};
  if (total <= 0) return out;
  for (const k of Object.keys(d)) if (d[k] > 0) out[k] = d[k] / total;
  return out;
}

function blendDist(a: Dist | undefined, b: Dist | undefined, mix: number): Dist {
  if (!a && !b) return {};
  if (!a) return normalize(b!);
  if (!b) return normalize(a);
  const na = normalize(a);
  const nb = normalize(b);
  const out: Dist = {};
  for (const k of new Set([...Object.keys(na), ...Object.keys(nb)])) {
    out[k] = (1 - mix) * (na[k] ?? 0) + mix * (nb[k] ?? 0);
  }
  return out;
}

function asStyle(s: string | StyleDef): StyleDef {
  return typeof s === 'string' ? getStyle(s) : s;
}

/** Linear blend of two styles' normalized transition rows. mix 0 = all a, 1 = all b. */
export function blendStyles(a: string | StyleDef, b: string | StyleDef, mix: number): Transitions {
  const sa = asStyle(a);
  const sb = asStyle(b);
  const m = Math.min(1, Math.max(0, mix));
  const out: Transitions = {};
  const tokens = new Set([...Object.keys(sa.transitions), ...Object.keys(sb.transitions)]);
  for (const t of tokens) out[t] = blendDist(sa.transitions[t], sb.transitions[t], m);
  return out;
}

export interface FusionOpts {
  fusionStyleId?: string;
  fusionMix?: number;
}

function effectiveModel(styleId: string, opts?: FusionOpts): { transitions: Transitions; start: Dist } {
  const style = getStyle(styleId);
  if (opts?.fusionStyleId && opts.fusionStyleId !== style.id) {
    const mix = opts.fusionMix ?? 0.5;
    const other = getStyle(opts.fusionStyleId);
    return {
      transitions: blendStyles(style, other, mix),
      start: blendDist(style.startTokens, other.startTokens, Math.min(1, Math.max(0, mix))),
    };
  }
  return { transitions: style.transitions, start: style.startTokens };
}

function rowFor(transitions: Transitions, token: string | undefined): Dist {
  if (token !== undefined && transitions[token] && Object.keys(transitions[token]).length) return transitions[token];
  return transitions['1'] ?? {};
}

export interface Suggestion {
  token: string;
  weight: number;
}

export function suggestNext(history: string[], styleId: string, opts?: FusionOpts): Suggestion[] {
  const model = effectiveModel(styleId, opts);
  const row = history.length === 0 ? model.start : rowFor(model.transitions, history[history.length - 1]);
  const n = normalize(row);
  return Object.entries(n)
    .map(([token, weight]) => ({ token, weight }))
    .sort((x, y) => y.weight - x.weight || (x.token < y.token ? -1 : 1))
    .slice(0, 5);
}

function pickWeighted(entries: [string, number][], rng: () => number): string {
  let total = 0;
  for (const [, w] of entries) total += w;
  let r = rng() * total;
  for (const [k, w] of entries) {
    r -= w;
    if (r < 0) return k;
  }
  return entries[entries.length - 1][0];
}

export interface GenerateProgressionOpts extends FusionOpts {
  styleId: string;
  length: number;
  seed: number;
  keyRootPc: number;
  scaleId: string;
  extension?: ChordExtension;
}

export interface GeneratedProgression {
  tokens: string[];
  chords: Chord[];
  beats: number[];
}


export function generateProgression(o: GenerateProgressionOpts): GeneratedProgression {
  const style = getStyle(o.styleId);
  const model = effectiveModel(o.styleId, o);
  const rng = createRng(o.seed);
  const length = Math.max(1, Math.round(o.length));
  const tokens: string[] = [];
  for (let i = 0; i < length; i++) {
    let row: Dist;
    if (i === 0) row = model.start;
    else row = rowFor(model.transitions, tokens[i - 1]);
    const entries: [string, number][] = [];
    for (const [t, w] of Object.entries(row)) {
      if (w <= 0) continue;
      if (i > 0 && t === tokens[i - 1]) continue;
      let weight = w;
      if (i === length - 1 && length > 1) {
        if (t === '5' || t === '4' || t === '1') weight *= 3;
        if (t === tokens[0]) weight *= 0.3;
      }
      entries.push([t, weight]);
    }
    if (entries.length === 0) {
      for (const t of ['1', '4', '5']) if (i === 0 || t !== tokens[i - 1]) entries.push([t, 1]);
    }
    tokens.push(pickWeighted(entries, rng));
  }
  const ext = o.extension ?? style.extension;
  return {
    tokens,
    chords: tokens.map((t) => resolveToken(t, o.keyRootPc, o.scaleId, ext)),
    beats: tokens.map(() => style.beatsPerChord),
  };
}
