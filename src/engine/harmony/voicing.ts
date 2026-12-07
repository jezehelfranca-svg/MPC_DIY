/** Harmony Lab: chord voicings and smooth voice leading. */
import { Chord } from './theory';

export type VoicingStyle = 'close' | 'open' | 'drop2' | 'spread' | 'rootless';

export const VOICING_STYLES: { id: VoicingStyle; name: string }[] = [
  { id: 'close', name: 'Close' },
  { id: 'open', name: 'Open' },
  { id: 'drop2', name: 'Drop 2' },
  { id: 'spread', name: 'Spread' },
  { id: 'rootless', name: 'Rootless' },
];

const LO = 36;
const HI = 96;

const avg = (n: number[]) => n.reduce((a, b) => a + b, 0) / n.length;

function fitRange(notes: number[]): number[] {
  let n = [...notes];
  while (Math.max(...n) > HI) n = n.map((x) => x - 12);
  while (Math.min(...n) < LO) n = n.map((x) => x + 12);
  return n;
}

function finish(notes: number[]): number[] {
  return [...new Set(fitRange(notes))].sort((a, b) => a - b);
}

/** Place offsets (semitones above root) so the average sits nearest `center`. */
function place(rootPc: number, offs: number[], center: number): number[] {
  let best = rootPc;
  let bestD = Infinity;
  for (let k = 0; k < 10; k++) {
    const r = rootPc + 12 * k;
    const d = Math.abs(avg(offs.map((o) => r + o)) - center);
    if (d < bestD) {
      bestD = d;
      best = r;
    }
  }
  return finish(offs.map((o) => best + o));
}

export function voiceChord(chord: Chord, style: VoicingStyle, centerMidi = 60): number[] {
  const iv = [...new Set(chord.intervals)].sort((a, b) => a - b);
  switch (style) {
    case 'close':
      return place(chord.rootPc, iv, centerMidi);
    case 'open':
      return place(chord.rootPc, iv.map((v, i) => (i % 2 === 1 ? v + 12 : v)), centerMidi);
    case 'drop2': {
      const offs = [...iv];
      if (offs.length >= 3) offs[offs.length - 2] -= 12;
      return place(chord.rootPc, offs, centerMidi);
    }
    case 'spread': {
      const target = centerMidi - 12;
      let lowRoot = chord.rootPc;
      while (lowRoot < target - 6) lowRoot += 12;
      while (lowRoot > target + 6) lowRoot -= 12;
      const others = iv
        .filter((v) => v !== 0)
        .map((v) => v % 12)
        .sort((a, b) => a - b)
        .map((v, i) => (i % 2 === 1 ? v + 12 : v));
      if (others.length === 0) return finish([lowRoot, lowRoot + 12]);
      let best: number[] | null = null;
      let bestD = Infinity;
      for (const s of [-12, 0, 12, 24]) {
        const cand = others.map((o) => lowRoot + o + s);
        if (Math.min(...cand) < lowRoot + 7) continue;
        const d = Math.abs(avg(cand) - centerMidi);
        if (d < bestD) {
          bestD = d;
          best = cand;
        }
      }
      if (!best) best = others.map((o) => lowRoot + o + 12);
      return finish([lowRoot, ...best]);
    }
    case 'rootless': {
      let offs = iv.filter((v) => v !== 0);
      const hasSeventh = iv.some((v) => v % 12 === 10 || v % 12 === 11);
      if (hasSeventh && !iv.some((v) => v % 12 === 1 || v % 12 === 2)) offs.push(14);
      if (offs.length < 2) offs = [...iv];
      offs.sort((a, b) => a - b);
      return place(chord.rootPc, offs, centerMidi);
    }
  }
}

/** Sum of nearest-neighbour distances in both directions. */
export function voiceMovement(prev: number[], next: number[]): number {
  let s = 0;
  for (const n of next) s += Math.min(...prev.map((p) => Math.abs(p - n)));
  for (const p of prev) s += Math.min(...next.map((n) => Math.abs(p - n)));
  return s;
}

export function voiceLead(prev: number[] | null, chord: Chord, style: VoicingStyle, centerMidi = 60): number[] {
  const base = voiceChord(chord, style, centerMidi);
  if (!prev || prev.length === 0) return base;
  const cands: number[][] = [];
  const inv = (v: number[], dir: 1 | -1) => (dir === 1 ? [...v.slice(1), v[0] + 12] : [v[v.length - 1] - 12, ...v.slice(0, -1)]);
  for (const dir of [1, -1] as const) {
    let cur = base;
    for (let k = 0; k < base.length; k++) {
      for (const sh of [-12, 0, 12]) cands.push(cur.map((n) => n + sh));
      cur = inv(cur, dir);
    }
  }
  const ok = cands.filter((c) => Math.min(...c) >= LO && Math.max(...c) <= HI && Math.abs(avg(c) - centerMidi) <= 7);
  const pool = [base, ...ok];
  let best = base;
  let bestCost = Infinity;
  let bestDrift = Infinity;
  for (const c of pool) {
    const cost = voiceMovement(prev, c);
    const drift = Math.abs(avg(c) - centerMidi);
    if (cost < bestCost || (cost === bestCost && drift < bestDrift)) {
      best = c;
      bestCost = cost;
      bestDrift = drift;
    }
  }
  return [...best].sort((a, b) => a - b);
}

export function voiceProgression(chords: Chord[], style: VoicingStyle, centerMidi = 60, voiceLeading = true): number[][] {
  const out: number[][] = [];
  let prev: number[] | null = null;
  for (const c of chords) {
    const v: number[] = voiceLeading ? voiceLead(prev, c, style, centerMidi) : voiceChord(c, style, centerMidi);
    out.push(v);
    prev = v;
  }
  return out;
}

/** Root (or slash bass) in the octave starting at octaveMidi (36..47 by default). */
export function bassNote(chord: Chord, octaveMidi = 36): number {
  const pc = chord.bassPc ?? chord.rootPc;
  return octaveMidi + ((((pc - octaveMidi) % 12) + 12) % 12);
}
