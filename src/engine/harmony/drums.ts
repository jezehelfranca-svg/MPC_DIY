/** Harmony Lab: drum groove generator. Pure and seeded. */
import type { NoteEvent } from './types';
import { createRng } from './random';

/** General MIDI drum notes used by the grooves and the drum kits. */
export const DRUM_MIDI = { kick: 36, rim: 37, snare: 38, clap: 39, closedHat: 42, openHat: 46 } as const;

type Lane = keyof typeof DRUM_MIDI;

export type DrumStyleId =
  | 'boomBap'
  | 'fourOnFloor'
  | 'trap'
  | 'neoSoul'
  | 'breakbeat'
  | 'afroLatin'
  | 'synthwave'
  | 'minimal';

export const DRUM_STYLES: { id: DrumStyleId; name: string; description: string }[] = [
  { id: 'boomBap', name: 'Boom Bap', description: 'Dusty hip-hop backbeat with syncopated kicks.' },
  { id: 'fourOnFloor', name: 'Four on the Floor', description: 'Kick on every beat with off-beat open hats.' },
  { id: 'trap', name: 'Trap', description: 'Half-time snare under busy 16th-note hats.' },
  { id: 'neoSoul', name: 'Neo Soul', description: 'Laid-back pocket with soft ghost snares.' },
  { id: 'breakbeat', name: 'Breakbeat', description: 'Broken funk kick and snare with ghost notes.' },
  { id: 'afroLatin', name: 'Afro-Latin', description: 'Son clave rim over a rolling kick and hats.' },
  { id: 'synthwave', name: 'Synthwave', description: 'Steady retro drive with a big backbeat.' },
  { id: 'minimal', name: 'Minimal', description: 'Sparse kick, clap and ticking hats.' },
];

/** One 4/4 bar of 16th steps per lane: 'X' accent, 'x' hit, 'o' ghost, '.' rest. */
const PATTERNS: Record<DrumStyleId, Record<Lane, string>> = {
  boomBap: {
    kick: 'X......x.xX.....',
    snare: '....X.......X..o',
    clap: '............x...',
    closedHat: 'x.x.x.x.x.x.x..x',
    openHat: '..............x.',
    rim: '...........o....',
  },
  fourOnFloor: {
    kick: 'X...X...X...X...',
    snare: '....o.......o...',
    clap: '....X.......X...',
    closedHat: '.o.o.o.o.o.o.o.o',
    openHat: '..x...x...x...x.',
    rim: '.......o.......o',
  },
  trap: {
    kick: 'X......x..x.....',
    snare: '........X......o',
    clap: '........x.......',
    closedHat: 'xoxoxo.oxoxoxxxx',
    openHat: '......x.........',
    rim: '...o.......o....',
  },
  neoSoul: {
    kick: 'X......o..x..o..',
    snare: '....X..o.o..X...',
    clap: '............o...',
    closedHat: 'x.xox.xox.xox...',
    openHat: '..............x.',
    rim: '..o.......o.....',
  },
  breakbeat: {
    kick: 'X.x.......xx....',
    snare: '....X..o.o..X..o',
    clap: '....o...........',
    closedHat: 'x.x.x.xxx...x.x.',
    openHat: '..........x.....',
    rim: '.............o..',
  },
  afroLatin: {
    kick: 'X.....x.X.....x.',
    snare: '.......o.......o',
    clap: '............x...',
    closedHat: 'x.xxx.xxx.x.x.xx',
    openHat: '...........x....',
    rim: 'X..X..X...X.X...',
  },
  synthwave: {
    kick: 'X.......X.x.....',
    snare: '....X.......X...',
    clap: '....x.......x...',
    closedHat: 'x.x.x...x.x.x.xo',
    openHat: '......x.........',
    rim: '...........o....',
  },
  minimal: {
    kick: 'X.......x.......',
    snare: '............o...',
    clap: '....x...........',
    closedHat: '..x...x...x....o',
    openHat: '..............x.',
    rim: '.......o........',
  },
};

const VELOCITY: Record<string, number> = { X: 0.95, x: 0.72, o: 0.35 };

const STEP = 0.25;
const STEPS_PER_BAR = 16;
/** A 32nd note: short enough that a fully swung hit never overlaps the next 16th. */
const HIT_LENGTH = 0.125;

/** Turnaround fills as [offset within the final beat, lane, velocity]. */
const FILLS: [number, Lane, number][][] = [
  // snare build
  [[1, 'snare', 0.4], [2, 'snare', 0.55], [3, 'snare', 0.8]],
  // kick pickup
  [[2, 'kick', 0.6], [2, 'openHat', 0.6], [3, 'kick', 0.82]],
  // ghost-kick-snare answer
  [[1, 'snare', 0.3], [2, 'kick', 0.65], [3, 'snare', 0.62]],
  // clap and hat lift
  [[1, 'closedHat', 0.5], [2, 'clap', 0.58], [3, 'openHat', 0.78]],
];

/**
 * Tiles a one-bar groove across [0, loopBeats). `swing` (0..0.5) delays odd 16ths by that fraction of a step,
 * matching the arpeggiator. Loops of 8 beats or more get a seeded fill in their last beat.
 */
export function generateDrums(
  loopBeats: number,
  style: DrumStyleId,
  options: { swing?: number; perc?: boolean; seed?: number } = {},
): NoteEvent[] {
  if (!(loopBeats > 0) || !Number.isFinite(loopBeats)) return [];
  const pattern = PATTERNS[style];
  const swing = Math.min(0.5, Math.max(0, options.swing ?? 0));
  const perc = options.perc !== false;
  const totalSteps = Math.ceil(loopBeats / STEP);

  // Keyed by step and lane so a fill replaces a groove hit instead of doubling it.
  const hits = new Map<string, { step: number; lane: Lane; velocity: number }>();
  const put = (step: number, lane: Lane, velocity: number) => {
    if (lane === 'rim' && !perc) return;
    hits.set(`${step}:${lane}`, { step, lane, velocity });
  };

  for (let step = 0; step < totalSteps; step++) {
    for (const lane of Object.keys(DRUM_MIDI) as Lane[]) {
      const velocity = VELOCITY[pattern[lane][step % STEPS_PER_BAR]];
      if (velocity !== undefined) put(step, lane, velocity);
    }
  }

  if (loopBeats >= 8) {
    const rng = createRng(options.seed ?? 1);
    const fill = FILLS[Math.floor(rng() * FILLS.length)];
    const fillStart = totalSteps - 4;
    for (const [offset, lane, velocity] of fill) {
      put(fillStart + offset, lane, velocity * (0.9 + rng() * 0.2));
    }
    put(fillStart + Math.floor(rng() * 4), 'rim', 0.25 + rng() * 0.25);
  }

  const notes: NoteEvent[] = [];
  for (const { step, lane, velocity } of hits.values()) {
    const time = step * STEP + (step % 2 === 1 ? swing * STEP : 0);
    if (time >= loopBeats) continue;
    notes.push({
      midi: DRUM_MIDI[lane],
      time,
      duration: Math.min(HIT_LENGTH, loopBeats - time),
      velocity: Math.min(1, velocity),
    });
  }
  return notes.sort((a, b) => a.time - b.time || a.midi - b.midi);
}
