/** Harmony Lab: pattern-driven arpeggiator. Pure and seeded. */
import type { NoteEvent } from './types';
import { createRng } from './random';

export type ArpOrder =
  | 'up' | 'down' | 'updown' | 'downup' | 'upDownRepeat' | 'converge' | 'diverge'
  | 'thumb' | 'pinky' | 'brokenThirds' | 'thirdSkipDown' | 'alberti'
  | 'randomWalk' | 'random' | 'chord' | 'octavePump'
  | 'stepBack' | 'stepBackDown' | 'octaveJump' | 'spiral' | 'pairDyads'
  | 'doubleTap' | 'travisPick' | 'bassChord' | 'waltzBass' | 'pyramid';

export type ArpCategory = 'Classic' | 'Strumming' | 'Passages' | 'Rhythmic' | 'Dance' | 'Urban' | 'Cinematic';

export interface ArpPatternDef {
  id: string;
  name: string;
  category: ArpCategory;
  order: ArpOrder;
  /** Steps per beat: 2, 3, 4, 6 or 8. */
  division: number;
  octaves: number;
  /** 'X' accent, 'x' note, '.' rest, '-' tie (extend previous note). */
  rhythm: string;
  gate: number;
  /** Chord patterns only. `true` = 'up' (low to high), 'down' = high to low, 'alt' = down, up, down... */
  strum?: boolean | 'up' | 'down' | 'alt';
}

function p(
  id: string, name: string, category: ArpCategory, order: ArpOrder,
  division: number, octaves: number, rhythm: string, gate: number, strum?: ArpPatternDef['strum']
): ArpPatternDef {
  return { id, name, category, order, division, octaves, rhythm, gate, strum };
}

export const ARP_PATTERNS: ArpPatternDef[] = [
  p('risingTide', 'Rising Tide', 'Classic', 'up', 4, 1, 'Xxxx', 0.85),
  p('fallingRain', 'Falling Rain', 'Classic', 'down', 4, 1, 'Xxxx', 0.85),
  p('pendulum', 'Pendulum', 'Classic', 'updown', 4, 1, 'Xxxx', 0.8),
  p('undertow', 'Undertow', 'Classic', 'downup', 4, 1, 'Xxxx', 0.8),
  p('skylineClimb', 'Skyline Climb', 'Cinematic', 'up', 4, 2, 'Xxxx', 0.9),
  p('closingDoors', 'Closing Doors', 'Classic', 'converge', 4, 1, 'Xxxx', 0.8),
  p('blossom', 'Blossom', 'Classic', 'diverge', 4, 1, 'Xxxx', 0.8),
  p('thumbPedal', 'Thumb Pedal', 'Classic', 'thumb', 4, 1, 'XxXx', 0.8),
  p('pinkyPedal', 'Pinky Pedal', 'Classic', 'pinky', 4, 1, 'xXxX', 0.8),
  p('brokenThirds', 'Staircase Thirds', 'Classic', 'brokenThirds', 4, 2, 'Xxxx', 0.8),
  p('tripletCascade', 'Triplet Cascade', 'Cinematic', 'down', 3, 2, 'Xxx', 0.85),
  p('trancePulse', 'Gate Runner', 'Dance', 'chord', 4, 1, 'X.xxX.xxX.xxX.x.', 0.5),
  p('islandPulse', 'Island Pulse', 'Urban', 'chord', 4, 1, 'X..X..X.', 0.6),
  p('afroSkip', 'Savanna Skip', 'Urban', 'updown', 4, 1, 'X.x.xx.x', 0.55),
  p('upbeatStabs', 'Upbeat Stabs', 'Dance', 'chord', 2, 1, '.X', 0.4),
  p('trapRolls', 'Hi-Hat Rolls', 'Urban', 'updown', 8, 1, 'X.......x.xxxxxx', 0.5),
  p('albertiBass', 'Music Box', 'Classic', 'alberti', 2, 1, 'Xxxx', 0.8),
  p('driftingWalk', 'Drifting Walk', 'Rhythmic', 'randomWalk', 4, 2, 'Xxxx', 0.8),
  p('sparkle', 'Sparkle', 'Cinematic', 'random', 4, 3, 'xxXx', 0.25),
  p('strumUp', 'Strum Up', 'Classic', 'chord', 2, 1, 'X.......', 1, true),
  p('dottedEcho', 'Dotted Echo', 'Cinematic', 'up', 4, 2, 'X..x..x.', 0.9),
  p('lazyLoFi', 'Lazy Afternoon', 'Urban', 'updown', 2, 1, 'Xxx.xXxx', 0.7),
  p('neonPump', 'Neon Pump', 'Dance', 'octavePump', 2, 2, 'Xxxx', 0.7),
  p('sextupletCascade', 'Sextuplet Shimmer', 'Cinematic', 'updown', 6, 2, 'Xxxxxx', 0.8),
  // Strumming
  p('strumDown', 'Strum Down', 'Strumming', 'chord', 2, 1, 'X.......', 1, 'down'),
  p('folkStrum', 'Folk Guitar Strum', 'Strumming', 'chord', 2, 1, 'X.Xx.xXx', 0.85, 'alt'),
  p('rnbSyncStrum', 'Syncopated R&B Strum', 'Strumming', 'chord', 4, 1, 'X-.x..X-..x.X...', 0.8, 'alt'),
  p('harpGliss', 'Harp Glissando', 'Strumming', 'up', 8, 2, 'Xxxxxxxx', 0.95),
  p('balladBrush', '12/8 Ballad Brush', 'Strumming', 'chord', 3, 1, 'X..x.x', 0.9, 'alt'),
  // Passages
  p('weavingPassage', 'Weaving Passage', 'Passages', 'stepBack', 4, 2, 'Xxxx', 0.85),
  p('reverseCascade', 'Reverse Cascade', 'Passages', 'stepBackDown', 4, 2, 'Xxxx', 0.85),
  p('octaveLeapfrog', 'Octave Leapfrog', 'Passages', 'octaveJump', 4, 2, 'XxXx', 0.75),
  p('infiniteSpiral', 'Infinite Spiral', 'Passages', 'spiral', 4, 2, 'Xxxx', 0.85),
  p('baroqueEtude', 'Baroque Etude', 'Passages', 'stepBack', 4, 2, 'X-xxXxxx', 0.9),
  // Rhythmic & Cinematic
  p('berlinSchool', 'Berlin School 16th', 'Rhythmic', 'up', 4, 2, 'XxxxXxXx', 0.65),
  p('melodicTresillo', 'Melodic Tresillo', 'Rhythmic', 'updown', 4, 2, 'X..x..x.', 0.7),
  p('cinematicOstinato', 'Cinematic Ostinato', 'Cinematic', 'downup', 4, 2, 'XxxXxxXx', 0.8),
  p('polyThreeOverFour', 'Polyrhythm 3-over-4', 'Rhythmic', 'up', 4, 2, 'Xxx', 0.7),
  p('divisiDyads', 'Divisi Dyads', 'Cinematic', 'pairDyads', 4, 2, 'Xxxx', 0.85),
  // Dance & Urban
  p('acid303Seq', 'Acid 303 Sequence', 'Dance', 'octaveJump', 4, 2, 'X-x.X.x-X.x.Xx..', 0.6),
  p('futureBassFlutter', 'Future Bass Flutter', 'Dance', 'chord', 4, 1, 'Xxx.Xxx.X.x.X...', 0.45, 'up'),
  p('neoSoulRoll', 'Neo-Soul Roll', 'Urban', 'up', 6, 2, 'Xxxx--', 0.95),
  // Expanded Classic
  p('junoTurnaround', 'Juno Turnaround', 'Classic', 'upDownRepeat', 4, 2, 'Xxxx', 0.75),
  p('bachPrelude', 'Bach Prelude', 'Classic', 'stepBack', 4, 2, 'XxxxXxxx', 0.92),
  p('waltzOomPah', 'Waltz Oom-Pah', 'Classic', 'waltzBass', 3, 1, 'Xxx', 0.72),
  p('neoclassicalFall', 'Neoclassical Fall', 'Classic', 'thirdSkipDown', 4, 2, 'Xxxx', 0.85),
  // Expanded Strumming
  p('travisPicking', 'Travis Picking', 'Strumming', 'travisPick', 4, 1, 'XxxxXxxx', 0.85),
  p('bossaComp', 'Bossa Nova Comp', 'Strumming', 'bassChord', 4, 1, 'X..x..X...x..x..', 0.65),
  p('reggaeSkank', 'Reggae Skank', 'Strumming', 'bassChord', 2, 1, 'Xx', 0.42),
  p('flamencoRasgueado', 'Flamenco Rasgueado', 'Strumming', 'chord', 6, 1, 'Xxxxx.', 0.55, 'alt'),
  // Expanded Passages
  p('glassPyramid', 'Minimalist Pyramid', 'Passages', 'pyramid', 4, 2, 'Xxxx', 0.85),
  p('doubleTapClimb', 'Double-Tap Climb', 'Passages', 'doubleTap', 4, 2, 'XxXx', 0.7),
  p('animePianoRun', 'JRPG Piano Run', 'Passages', 'updown', 6, 3, 'Xxxxxx', 0.92),
  // Expanded Rhythmic
  p('claveSon', 'Son Clave Arp', 'Rhythmic', 'updown', 4, 2, 'X..x..x...x.x...', 0.6),
  p('afrobeatLog', 'Afrobeat Bounce', 'Rhythmic', 'thumb', 4, 1, 'X..x.x..X..x..x.', 0.55),
  p('fiveOverFour', 'Polyrhythm 5-over-4', 'Rhythmic', 'up', 4, 2, 'Xxxxx', 0.72),
  // Expanded Dance
  p('housePianoPump', '90s House Piano', 'Dance', 'bassChord', 4, 1, 'X..x..X...x.X.x.', 0.52),
  p('synthwaveDrive', 'Synthwave 80s Drive', 'Dance', 'doubleTap', 4, 2, 'XxxxXxxx', 0.58),
  p('italoOctave', 'Italo Disco Gallop', 'Dance', 'octavePump', 4, 2, 'X.xxX.xx', 0.55),
  p('ukGarageSkip', 'UK Garage 2-Step', 'Dance', 'chord', 4, 1, 'X..x...x..X...x.', 0.38, 'up'),
  // Expanded Urban
  p('darkTrapBell', 'Dark Trap Bell', 'Urban', 'downup', 4, 2, 'X.x.x.X.x.x.x.x.', 0.65),
  p('drillSlideArp', 'Drill Counter-Melody', 'Urban', 'stepBackDown', 4, 2, 'X..x..x.X..x.x..', 0.55),
  p('lofiTapeFlutter', 'Lo-Fi Rhodes Pluck', 'Urban', 'travisPick', 2, 1, 'X.xx.xX.', 0.78),
  // Expanded Cinematic
  p('hansPulse', 'Trailer Pulse 3+3+2', 'Cinematic', 'octavePump', 4, 2, 'XxxXxxXx', 0.78),
  p('ambientShimmer', 'Ambient Shimmer', 'Cinematic', 'spiral', 3, 3, 'X-x.x-', 0.96),
  p('celestaLullaby', 'Celesta Music Box', 'Cinematic', 'alberti', 3, 2, 'Xxx', 0.88),
  // Chord-order rhythmic comping patterns (Phase 1)
  p('cityPopChanks', 'City Pop Chanks', 'Rhythmic', 'chord', 4, 1, '..Xx..x...Xx..x.', 0.55),
  p('charlestonComp', 'Charleston Comp', 'Rhythmic', 'chord', 4, 1, 'X.....x.........', 0.75),
  p('dubSkank', 'Dub Skank', 'Urban', 'chord', 4, 1, '..X...x...X...x.', 0.4),
  p('gatedHouseKeys', 'Gated House Keys', 'Dance', 'chord', 4, 1, 'X-x...x.X..x..x.', 0.65),
];

export function getArpPattern(id: string): ArpPatternDef {
  return ARP_PATTERNS.find((a) => a.id === id) ?? ARP_PATTERNS[0];
}

/** One cycle of pool indices (one entry per step) for ordered patterns. */
function cycleFor(order: ArpOrder, n: number, base: number): number[][] {
  const range = (a: number, b: number) => {
    const r: number[] = [];
    for (let i = a; i <= b; i++) r.push(i);
    return r;
  };
  const single = (xs: number[]) => xs.map((x) => [x]);
  if (n <= 1) return [[0]];
  const up = range(0, n - 1);
  const down = [...up].reverse();
  switch (order) {
    case 'up': return single(up);
    case 'down': return single(down);
    case 'updown': return single([...up, ...down.slice(1, -1)]);
    case 'downup': return single([...down, ...up.slice(1, -1)]);
    case 'upDownRepeat': return single([...up, ...down]);
    case 'converge': {
      const r: number[] = [];
      let lo = 0, hi = n - 1;
      while (lo <= hi) {
        r.push(lo++);
        if (lo <= hi) r.push(hi--);
      }
      return single(r);
    }
    case 'diverge': return single(cycleFor('converge', n, base).map((x) => x[0]).reverse());
    case 'thumb': {
      const r: number[] = [];
      for (let i = 1; i < n; i++) r.push(0, i);
      return single(r);
    }
    case 'pinky': {
      const r: number[] = [];
      for (let i = 0; i < n - 1; i++) r.push(i, n - 1);
      return single(r);
    }
    case 'brokenThirds': {
      if (n < 3) return single(up);
      const r: number[] = [];
      for (let i = 0; i + 2 < n; i++) r.push(i, i + 2);
      return single(r);
    }
    case 'thirdSkipDown': {
      if (n < 3) return single(down);
      const r: number[] = [];
      for (let i = n - 1; i >= 2; i--) r.push(i, i - 2);
      return single(r);
    }
    case 'alberti': return single([0, n - 1, Math.floor(n / 2), n - 1]);
    case 'octavePump': return single(base < n ? [0, base] : [0]);
    case 'chord': return [range(0, n - 1)];
    case 'bassChord': return [[0], range(1, n - 1)];
    case 'waltzBass': {
      const upper = range(1, n - 1);
      return [[0], upper, upper];
    }
    case 'stepBack':
    case 'stepBackDown': {
      // Overlapping three-note runs (0 1 2, 1 2 3, ...); the descending form is its mirror image.
      const runs: number[] = [];
      for (let i = 0; i + 2 < n; i++) runs.push(i, i + 1, i + 2);
      const seq = n < 3 ? up : runs;
      return single(order === 'stepBack' ? seq : seq.map((x) => n - 1 - x));
    }
    case 'octaveJump': {
      const r: number[] = [];
      for (let i = 0; i < Math.min(base, n); i++) r.push(i, Math.min(base + i, n - 1));
      return single(r);
    }
    case 'spiral': {
      const inward = cycleFor('converge', n, base).map((x) => x[0]);
      // Trim both ends of the way back so neither the turnaround nor the loop point repeats a note.
      return single([...inward, ...[...inward].reverse().slice(1, -1)]);
    }
    case 'pairDyads': {
      const gap = n >= 4 ? 2 : 1;
      return range(0, n - 1 - gap).map((i) => [i, i + gap]);
    }
    case 'doubleTap': {
      const r: number[] = [];
      for (const i of up) r.push(i, i);
      return single(r);
    }
    case 'travisPick': {
      if (n === 2) return single([0, 1, 0, 1]);
      if (n === 3) return single([0, 2, 1, 2, 0, 1, 2, 1]);
      const a = 0;
      const b = 1;
      const c = Math.min(2, n - 1);
      const d = n - 1;
      return single([a, c, b, d, a, d, b, c]);
    }
    case 'pyramid': {
      const r: number[] = [];
      const cap = Math.min(n, 6);
      for (let top = 0; top < cap; top++) {
        for (let i = 0; i <= top; i++) r.push(i);
      }
      return single(r);
    }
    default: return single(up);
  }
}

export interface ArpOptions {
  rateOverride?: number;
  gate?: number;
  swing?: number;
  humanize?: number;
  /** 1..3, replaces the pattern's octave span. Ignored by chord patterns. */
  octavesOverride?: number;
  /** 0.25..1 (default 1): chance that each off-beat hit survives. On-beat hits are always kept. */
  density?: number;
  /** 0..15 (default 0): starts reading the rhythm and note cycle this many steps in. */
  rotate?: number;
  seed: number;
}

export function generateArp(
  voicedChords: number[][],
  beatsPerChord: number[],
  pattern: ArpPatternDef,
  opts: ArpOptions
): NoteEvent[] {
  const rng = createRng(opts.seed);
  const division = opts.rateOverride ?? pattern.division;
  const gate = Math.min(1, Math.max(0.05, opts.gate ?? pattern.gate));
  const swing = Math.min(0.5, Math.max(0, opts.swing ?? 0));
  const hum = Math.min(1, Math.max(0, opts.humanize ?? 0));
  const density = Math.min(1, Math.max(0.25, opts.density ?? 1));
  // Separate stream so thinning only removes hits and never changes the pitch or feel of the survivors.
  const densityRng = createRng(opts.seed ^ 0x5eed);
  const rotate = Math.min(15, Math.max(0, Math.round(opts.rotate ?? 0)));
  const stepLen = 1 / division;
  const events: NoteEvent[] = [];
  const isChord = pattern.order === 'chord';
  const strumMode = isChord && pattern.strum ? (pattern.strum === true ? 'up' : pattern.strum) : null;
  let chordStart = 0;

  for (let c = 0; c < voicedChords.length; c++) {
    const beats = beatsPerChord[c] ?? 4;
    const chordEnd = chordStart + beats;
    const baseNotes = [...new Set(voicedChords[c])].sort((a, b) => a - b);
    const octaves = isChord ? 1 : Math.min(3, Math.max(1, Math.round(opts.octavesOverride ?? pattern.octaves)));
    const pool: number[] = [];
    for (let o = 0; o < octaves; o++) for (const m of baseNotes) if (m + 12 * o <= 120) pool.push(m + 12 * o);
    const uniquePool = [...new Set(pool)].sort((a, b) => a - b);
    if (uniquePool.length === 0) {
      chordStart = chordEnd;
      continue;
    }
    const n = uniquePool.length;
    const cycle = cycleFor(pattern.order, n, baseNotes.length);
    const steps = Math.floor(beats * division + 1e-9);
    let walk = 0;
    const groups: { notes: NoteEvent[]; startStep: number; len: number; onset: number; keep: boolean }[] = [];

    for (let s = 0; s < steps; s++) {
      const rc = pattern.rhythm[(s + rotate) % pattern.rhythm.length];
      if (rc === '-') {
        const g = groups[groups.length - 1];
        if (g && g.startStep + g.len === s) g.len++;
        continue;
      }
      if (rc !== 'X' && rc !== 'x') continue;
      let idxs: number[];
      if (pattern.order === 'randomWalk') {
        idxs = [walk];
        const dir = rng() < 0.5 ? -1 : 1;
        walk += dir;
        if (walk < 0) walk = 1 < n ? 1 : 0;
        if (walk > n - 1) walk = Math.max(0, n - 2);
      } else if (pattern.order === 'random') {
        idxs = [Math.floor(rng() * n)];
      } else {
        idxs = cycle[(s + rotate) % cycle.length];
      }
      const accent = rc === 'X';
      const swingShift = s % 2 === 1 ? swing * stepLen : 0;
      let t = chordStart + s * stepLen + swingShift;
      if (hum > 0) t += (rng() - 0.5) * 0.12 * stepLen * hum;
      t = Math.max(chordStart, t);
      const vel = Math.min(1, Math.max(0.05, (accent ? 0.9 : 0.68) + (hum > 0 ? (rng() - 0.5) * 0.24 * hum : 0)));
      // groups.length is this hit's index within the chord, so 'alt' starts every chord on a down-strum.
      const strum = strumMode === 'alt' ? (groups.length % 2 === 0 ? 'down' : 'up') : strumMode;
      const notes: NoteEvent[] = idxs.map((ix, k) => ({
        midi: uniquePool[ix],
        time: t + (strum === 'up' ? k : strum === 'down' ? idxs.length - 1 - k : 0) * 0.02,
        duration: 0,
        velocity: vel,
      }));
      const keep = density >= 1 || s % division === 0 || densityRng() < density;
      groups.push({ notes, startStep: s, len: 1, onset: t, keep });
    }

    const kept = groups.filter((g) => g.keep);
    // Thinning must never silence a chord that has hits.
    for (const g of kept.length > 0 ? kept : groups.slice(0, 1)) {
      // End follows the (swung/humanized) onset so swing keeps the gate length instead of shortening notes.
      const endTime = g.onset + (g.len - 1) * stepLen + gate * stepLen;
      for (const note of g.notes) {
        let dur = endTime - note.time;
        dur = Math.min(dur, chordEnd - note.time);
        if (dur < 0.01) dur = Math.min(0.01, chordEnd - note.time);
        if (dur <= 0 || note.time >= chordEnd) continue;
        events.push({ ...note, duration: dur });
      }
    }
    chordStart = chordEnd;
  }
  return events.sort((a, b) => a.time - b.time || a.midi - b.midi);
}
