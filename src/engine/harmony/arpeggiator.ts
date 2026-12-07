/** Harmony Lab: pattern-driven arpeggiator. Pure and seeded. */
import { NoteEvent } from './types';
import { createRng } from './random';

export type ArpOrder =
  | 'up' | 'down' | 'updown' | 'downup' | 'converge' | 'diverge'
  | 'thumb' | 'pinky' | 'brokenThirds' | 'alberti'
  | 'randomWalk' | 'random' | 'chord' | 'octavePump';

export type ArpCategory = 'Classic' | 'Rhythmic' | 'Dance' | 'Urban' | 'Cinematic';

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
  strum?: boolean;
}

function p(
  id: string, name: string, category: ArpCategory, order: ArpOrder,
  division: number, octaves: number, rhythm: string, gate: number, strum?: boolean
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
    case 'alberti': return single([0, n - 1, Math.floor(n / 2), n - 1]);
    case 'octavePump': return single(base < n ? [0, base] : [0]);
    case 'chord': return [range(0, n - 1)];
    default: return single(up);
  }
}

export interface ArpOptions {
  rateOverride?: number;
  gate?: number;
  swing?: number;
  humanize?: number;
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
  const stepLen = 1 / division;
  const events: NoteEvent[] = [];
  const isChord = pattern.order === 'chord';
  let chordStart = 0;

  for (let c = 0; c < voicedChords.length; c++) {
    const beats = beatsPerChord[c] ?? 4;
    const chordEnd = chordStart + beats;
    const baseNotes = [...new Set(voicedChords[c])].sort((a, b) => a - b);
    const octaves = isChord ? 1 : Math.min(3, Math.max(1, pattern.octaves));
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
    const groups: { notes: NoteEvent[]; startStep: number; len: number; onset: number }[] = [];

    for (let s = 0; s < steps; s++) {
      const rc = pattern.rhythm[s % pattern.rhythm.length];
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
        idxs = cycle[s % cycle.length];
      }
      const accent = rc === 'X';
      const swingShift = s % 2 === 1 ? swing * stepLen : 0;
      let t = chordStart + s * stepLen + swingShift;
      if (hum > 0) t += (rng() - 0.5) * 0.12 * stepLen * hum;
      t = Math.max(chordStart, t);
      const vel = Math.min(1, Math.max(0.05, (accent ? 0.9 : 0.68) + (hum > 0 ? (rng() - 0.5) * 0.24 * hum : 0)));
      const strum = isChord && pattern.strum;
      const notes: NoteEvent[] = idxs.map((ix, k) => ({
        midi: uniquePool[ix],
        time: t + (strum ? k * 0.02 : 0),
        duration: 0,
        velocity: vel,
      }));
      groups.push({ notes, startStep: s, len: 1, onset: t });
    }

    for (const g of groups) {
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
