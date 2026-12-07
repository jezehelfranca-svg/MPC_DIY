/** Harmony Lab: bass line generator. Roots sit in a low register (28..52 overall). */
import { Chord } from './theory';
import { NoteEvent } from './types';
import { createRng } from './random';

export type BassStyle = 'sustain' | 'pulse8' | 'rootFifth' | 'octaveBounce' | 'syncopated808' | 'walking';

export const BASS_STYLES: { id: BassStyle; name: string }[] = [
  { id: 'sustain', name: 'Sustain' },
  { id: 'pulse8', name: 'Eighth Pulse' },
  { id: 'rootFifth', name: 'Root & Fifth' },
  { id: 'octaveBounce', name: 'Octave Bounce' },
  { id: 'syncopated808', name: 'Syncopated 808' },
  { id: 'walking', name: 'Walking' },
];

export interface BassOptions {
  octaveMidi?: number;
  seed: number;
}

/** Root placed in [octaveMidi-7, octaveMidi+4] (29..40 by default) so +12 stays under 53. */
function rootOf(chord: Chord, octaveMidi: number): number {
  const lo = octaveMidi - 7;
  const pc = chord.bassPc ?? chord.rootPc;
  return lo + ((((pc - lo) % 12) + 12) % 12);
}

function fifthOf(chord: Chord, root: number): number {
  const iv = chord.intervals.map((i) => i % 12);
  const f = iv.includes(7) ? 7 : iv.includes(6) ? 6 : iv.includes(8) ? 8 : 7;
  return root + f;
}

function toneIntervals(chord: Chord): number[] {
  return [...new Set(chord.intervals.map((i) => i % 12).filter((i) => i !== 0))].sort((a, b) => a - b);
}

export function generateBass(chords: Chord[], beatsPerChord: number[], style: BassStyle, opts: BassOptions): NoteEvent[] {
  const oct = opts.octaveMidi ?? 36;
  const rng = createRng(opts.seed);
  const out: NoteEvent[] = [];
  let start = 0;
  const add = (midi: number, time: number, dur: number, vel: number, end: number) => {
    const d = Math.min(dur, end - time);
    if (d > 0.001 && time < end) out.push({ midi, time, duration: d, velocity: Math.min(1, Math.max(0.05, vel)) });
  };

  for (let c = 0; c < chords.length; c++) {
    const chord = chords[c];
    const beats = beatsPerChord[c] ?? 4;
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
  return out;
}
