/** Harmony Lab: drum groove generator. Pure and seeded. */
import type { NoteEvent } from './types';
import { createRng } from './random';
import { applySwingToBeat } from './chordRhythms';
import type { ImportedPattern } from './patternManifest';
import {
  MAGENTA_GROOVES,
  MAGENTA_GROOVE_BY_ID,
  MAGENTA_LANE_ORDER,
  type MagentaDrumStyleId,
  type PatternProvenance,
} from './magentaGrooves';

/** General MIDI drum notes used by the grooves and the drum kits. */
export const DRUM_MIDI = { kick: 36, rim: 37, snare: 38, clap: 39, closedHat: 42, openHat: 46 } as const;

type Lane = keyof typeof DRUM_MIDI;

export type DrumCategory =
  | 'Hip-Hop & Soul'
  | 'House & Techno'
  | 'Bass & UK'
  | 'Afro & Latin'
  | 'Funk, Rock & Jazz'
  | 'Retro & Experimental'
  | 'Magenta Live Grooves (CC BY)';

export const DRUM_CATEGORIES: readonly DrumCategory[] = [
  'Hip-Hop & Soul',
  'House & Techno',
  'Bass & UK',
  'Afro & Latin',
  'Funk, Rock & Jazz',
  'Retro & Experimental',
  'Magenta Live Grooves (CC BY)',
];

export type StudioDrumStyleId =
  | 'boomBap'
  | 'trap'
  | 'neoSoul'
  | 'jDilla'
  | 'drill'
  | 'westCoast'
  | 'lofiChill'
  | 'phonk'
  | 'fourOnFloor'
  | 'minimal'
  | 'deepHouse'
  | 'techHouse'
  | 'drivingTechno'
  | 'acidHouse'
  | 'frenchTouch'
  | 'garage2Step'
  | 'ukGarage2Bar'
  | 'breakbeat'
  | 'dnbTwoStep'
  | 'amenJungle'
  | 'dubstep'
  | 'futureBass'
  | 'ukGrime'
  | 'afroLatin'
  | 'latinClave2Bar'
  | 'afrobeats'
  | 'amapiano'
  | 'reggaeton'
  | 'reggaeOneDrop'
  | 'bossaNova'
  | 'baileFunk'
  | 'funkPocket'
  | 'funkGhost2Bar'
  | 'discoFunk'
  | 'cityPopDisco'
  | 'indieRock'
  | 'halfTimeShuffle'
  | 'jazzRide'
  | 'jazzShuffleTriplet'
  | 'synthwave'
  | 'electro808'
  | 'idmGlitch';

export type DrumStyleId = StudioDrumStyleId | MagentaDrumStyleId;

export interface DrumStyleInfo {
  id: DrumStyleId;
  name: string;
  category: DrumCategory;
  description: string;
  /** Number of 4/4 bars in the base pattern cycle (1 or 2). */
  bars?: 1 | 2;
  /** Subdivision steps per quarter-note beat (4 = 16th notes, 3 = triplets). */
  stepsPerBeat?: 3 | 4;
  /** True for live human-played grooves that already embed real microtiming offsets. */
  expressive?: boolean;
  source?: PatternProvenance;
}

export const DRUM_STYLES: DrumStyleInfo[] = [
  // Hip-Hop & Soul
  { id: 'boomBap', name: 'Boom Bap', category: 'Hip-Hop & Soul', description: 'Dusty hip-hop backbeat with syncopated kicks.' },
  { id: 'trap', name: 'Trap', category: 'Hip-Hop & Soul', description: 'Half-time snare under busy 16th-note hats.' },
  { id: 'neoSoul', name: 'Neo Soul', category: 'Hip-Hop & Soul', description: 'Laid-back pocket with soft ghost snares.' },
  { id: 'jDilla', name: 'Dilla Pocket', category: 'Hip-Hop & Soul', description: 'Off-kilter swung kicks with staggered hats and ghost snares.' },
  { id: 'drill', name: 'UK / NY Drill', category: 'Hip-Hop & Soul', description: 'Syncopated sliding kicks, delayed snare and rolling hats.' },
  { id: 'westCoast', name: 'West Coast Bounce', category: 'Hip-Hop & Soul', description: 'G-funk double-kick bounce with crisp clap-snare snaps.' },
  { id: 'lofiChill', name: 'Lo-Fi Chillhop', category: 'Hip-Hop & Soul', description: 'Sparse mellow beat with soft dusty hats and warm pocket.' },
  { id: 'phonk', name: 'Memphis Phonk', category: 'Hip-Hop & Soul', description: 'Bouncing dark kick pattern with rapid hats and rim accents.' },

  // House & Techno
  { id: 'fourOnFloor', name: 'Four on the Floor', category: 'House & Techno', description: 'Kick on every beat with off-beat open hats.' },
  { id: 'minimal', name: 'Minimal', category: 'House & Techno', description: 'Sparse kick, clap and ticking hats.' },
  { id: 'deepHouse', name: 'Deep House', category: 'House & Techno', description: 'Warm 4/4 pulse with shuffling hats and subtle ghost claps.' },
  { id: 'techHouse', name: 'Tech House', category: 'House & Techno', description: 'Jacking club groove with rolling hats and rim syncopation.' },
  { id: 'drivingTechno', name: 'Driving Techno', category: 'House & Techno', description: 'Relentless 4/4 stomp with piercing off-beat open hats.' },
  { id: 'acidHouse', name: 'Acid 303 House', category: 'House & Techno', description: 'Classic 909 jacking groove with accented claps and rims.' },
  { id: 'frenchTouch', name: 'French Touch', category: 'House & Techno', description: 'Pumping filtered-disco kick with big 2 & 4 claps.' },
  { id: 'garage2Step', name: 'UK 2-Step Garage', category: 'House & Techno', description: 'Skipping swung 2-step kick and shuffled garage hi-hats.' },
  { id: 'ukGarage2Bar', name: 'UK Garage 2-Bar', category: 'House & Techno', description: '2-bar skipping 2-step pocket with bar-2 kick pickup and ghost snare answers.', bars: 2, stepsPerBeat: 4 },

  // Bass & UK
  { id: 'breakbeat', name: 'Breakbeat', category: 'Bass & UK', description: 'Broken funk kick and snare with ghost notes.' },
  { id: 'dnbTwoStep', name: 'Drum & Bass', category: 'Bass & UK', description: 'Classic fast two-step kick-snare roller with tight hats.' },
  { id: 'amenJungle', name: 'Amen Jungle', category: 'Bass & UK', description: 'Chopped Amen break syncopation with ghosted snares.' },
  { id: 'dubstep', name: 'Half-Time Dubstep', category: 'Bass & UK', description: 'Heavy beat-1 kick and cavernous beat-3 snare.' },
  { id: 'futureBass', name: 'Future Bass', category: 'Bass & UK', description: 'Anthemic half-time bounce with crisp layered hats.' },
  { id: 'ukGrime', name: 'UK Grime', category: 'Bass & UK', description: 'Skippy 140-style kicks, icy clap-snare and choppy hats.' },

  // Afro & Latin
  { id: 'afroLatin', name: 'Afro-Latin', category: 'Afro & Latin', description: 'Son clave rim over a rolling kick and hats.' },
  { id: 'latinClave2Bar', name: '2-Bar Son Clave (3-2)', category: 'Afro & Latin', description: 'Authentic 2-bar 3-2 Son Clave rim pattern with interlocking cascara hats.', bars: 2, stepsPerBeat: 4 },
  { id: 'afrobeats', name: 'Afrobeats', category: 'Afro & Latin', description: 'Infectious 3-3-2 syncopated rimshot bounce over shaker hats.' },
  { id: 'amapiano', name: 'Amapiano', category: 'Afro & Latin', description: 'Hypnotic deep groove with syncopated rim and steady shakers.' },
  { id: 'reggaeton', name: 'Reggaeton Dembow', category: 'Afro & Latin', description: 'Signature boom-ch-boom-chick dembow pulse.' },
  { id: 'reggaeOneDrop', name: 'Reggae One-Drop', category: 'Afro & Latin', description: 'Classic roots one-drop kick and rimshot on beat 3 with airy hats.' },
  { id: 'bossaNova', name: 'Bossa Nova', category: 'Afro & Latin', description: 'Gentle surdo kick with classic 3-2 bossa rim clave.' },
  { id: 'baileFunk', name: 'Baile Funk', category: 'Afro & Latin', description: 'High-energy tamborzao kick syncopation and crisp claps.' },

  // Funk, Rock & Jazz
  { id: 'funkPocket', name: 'Classic Funk', category: 'Funk, Rock & Jazz', description: 'Tight syncopated funk kick with ghosted 16th snares.' },
  { id: 'funkGhost2Bar', name: 'Funk Ghost 2-Bar', category: 'Funk, Rock & Jazz', description: '2-bar funk breakbeat evolving ghost-note snare chatter across both bars.', bars: 2, stepsPerBeat: 4 },
  { id: 'discoFunk', name: 'Disco Funk', category: 'Funk, Rock & Jazz', description: 'Driving 4/4 kick with lively closed-to-open hi-hat bark.' },
  { id: 'cityPopDisco', name: 'City Pop Disco', category: 'Funk, Rock & Jazz', description: 'Four-on-the-floor Tokyo disco groove with crisp offbeat open hats and beat-4 clap.' },
  { id: 'indieRock', name: 'Indie Rock', category: 'Funk, Rock & Jazz', description: 'Energetic eighth-note rock beat with open hat lifts.' },
  { id: 'halfTimeShuffle', name: 'Half-Time Shuffle', category: 'Funk, Rock & Jazz', description: 'Rolling ghost-note shuffle pocket with crisp backbeat.' },
  { id: 'jazzRide', name: 'Jazz Swing', category: 'Funk, Rock & Jazz', description: 'Feathered kick, swinging hats and conversational rim comping.' },
  { id: 'jazzShuffleTriplet', name: 'Jazz Triplet Shuffle (12/8)', category: 'Funk, Rock & Jazz', description: 'True 12/8 triplet swing feel with spang-a-lang hats and feathered kick.', bars: 1, stepsPerBeat: 3 },

  // Retro & Experimental
  { id: 'synthwave', name: 'Synthwave', category: 'Retro & Experimental', description: 'Steady retro drive with a big backbeat.' },
  { id: 'electro808', name: '80s Electro', category: 'Retro & Experimental', description: 'Syncopated 808 kick, snappy clap and robotic rim pulse.' },
  { id: 'idmGlitch', name: 'IDM / Glitch', category: 'Retro & Experimental', description: 'Fractured asymmetrical kicks with skittering micro-hats.' },

  // Magenta Live Grooves (CC BY 4.0)
  ...MAGENTA_GROOVES.map((g) => ({
    id: g.id,
    name: g.name,
    category: 'Magenta Live Grooves (CC BY)' as const,
    description: g.description,
    bars: 2 as const,
    expressive: true,
    source: g.source,
  })),
];

const DRUM_STYLE_BY_ID = new Map<DrumStyleId, DrumStyleInfo>(DRUM_STYLES.map((d) => [d.id, d]));

export function getDrumStyle(id: DrumStyleId): DrumStyleInfo {
  return DRUM_STYLE_BY_ID.get(id) ?? DRUM_STYLES[0];
}

export function isMagentaDrumStyle(id: DrumStyleId): id is MagentaDrumStyleId {
  return id in MAGENTA_GROOVE_BY_ID;
}

/** One 4/4 bar of 16th steps per lane: 'X' accent, 'x' hit, 'o' ghost, '.' rest. */
const PATTERNS: Record<StudioDrumStyleId, Record<Lane, string>> = {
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
  minimal: {
    kick: 'X.......x.......',
    snare: '............o...',
    clap: '....x...........',
    closedHat: '..x...x...x....o',
    openHat: '..............x.',
    rim: '.......o........',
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
  jDilla: {
    kick: 'X..o...x..X...o.',
    snare: '....X....o..X..o',
    clap: '....o...........',
    closedHat: 'x.x.o.x.x.x.o.x.',
    openHat: '.............x..',
    rim: '..o....o.......o',
  },
  drill: {
    kick: 'X.....x...x...o.',
    snare: '........o..X....',
    clap: '...........x....',
    closedHat: 'x..x..x.x..x.xxx',
    openHat: '......x.........',
    rim: '....o........o..',
  },
  westCoast: {
    kick: 'X..x....X.x.....',
    snare: '....X.......X...',
    clap: '....x.......x...',
    closedHat: 'x.x.x.x.x.x.x.xo',
    openHat: '..............x.',
    rim: '..o.......o.....',
  },
  lofiChill: {
    kick: 'X.........x..o..',
    snare: '....x.......x..o',
    clap: '............o...',
    closedHat: 'o.x.o.x.o.x.o...',
    openHat: '..............o.',
    rim: '.......o........',
  },
  phonk: {
    kick: 'X..x..x...x.....',
    snare: '........X......o',
    clap: '........x.......',
    closedHat: 'xxxxxxxxxxxxxxxx',
    openHat: '....x.......x...',
    rim: 'x..x..x.x..x..o.',
  },
  deepHouse: {
    kick: 'X...X...X...X...',
    snare: '.......o.......o',
    clap: '....x.......x..o',
    closedHat: 'o.xoo.xoo.xoo.xo',
    openHat: '..x.......x.....',
    rim: '...o.......o....',
  },
  techHouse: {
    kick: 'X...X...X...X...',
    snare: '......o.......o.',
    clap: '....X.......X...',
    closedHat: '.ox..ox..ox..oxx',
    openHat: '..X...x...X...x.',
    rim: '...x......x....o',
  },
  drivingTechno: {
    kick: 'X...X...X...X...',
    snare: '....o.......o...',
    clap: '....x.......x...',
    closedHat: 'oxx.oxx.oxx.oxx.',
    openHat: '..X...X...X...X.',
    rim: '.o...o...o...o..',
  },
  acidHouse: {
    kick: 'X...X...X...X..o',
    snare: '....o.......o...',
    clap: '....X..o....X...',
    closedHat: 'x.xox.xox.xox.xo',
    openHat: '..x...x...x...x.',
    rim: '..o..x....o..x..',
  },
  frenchTouch: {
    kick: 'X...X...X...X...',
    snare: '....x.......x..o',
    clap: '....X.......X...',
    closedHat: 'x.x.x.x.x.x.x.x.',
    openHat: '..X...x...X...x.',
    rim: '.......o........',
  },
  garage2Step: {
    kick: 'X.........x.....',
    snare: '....X..o....X..o',
    clap: '....x.......x...',
    closedHat: '..x..x.o..x..x.o',
    openHat: '......x.......x.',
    rim: '.o....o..o......',
  },
  breakbeat: {
    kick: 'X.x.......xx....',
    snare: '....X..o.o..X..o',
    clap: '....o...........',
    closedHat: 'x.x.x.xxx...x.x.',
    openHat: '..........x.....',
    rim: '.............o..',
  },
  dnbTwoStep: {
    kick: 'X.........X.....',
    snare: '....X..o....X..o',
    clap: '....o.......o...',
    closedHat: 'x.x.x.x.x.x.x.xx',
    openHat: '..............x.',
    rim: '..o......o......',
  },
  amenJungle: {
    kick: 'X.x.......xx....',
    snare: '....X..o.o.X...o',
    clap: '....o...........',
    closedHat: 'x.x.x.x.x.x.x.x.',
    openHat: '..........x.....',
    rim: '.......o.......o',
  },
  dubstep: {
    kick: 'X.....o....x....',
    snare: '........X......o',
    clap: '........x.......',
    closedHat: 'x..o..x.x..o..x.',
    openHat: '....x...........',
    rim: '..o.........o...',
  },
  futureBass: {
    kick: 'X..x......x.....',
    snare: '........X.......',
    clap: '........X..o....',
    closedHat: 'x.x.x.xox.x.x.xo',
    openHat: '......x.......x.',
    rim: '....o.......o...',
  },
  ukGrime: {
    kick: 'X.....x...x.....',
    snare: '........X..o....',
    clap: '....o...X.......',
    closedHat: '..x...x...x..xxo',
    openHat: '..............x.',
    rim: '...x......x.....',
  },
  afroLatin: {
    kick: 'X.....x.X.....x.',
    snare: '.......o.......o',
    clap: '............x...',
    closedHat: 'x.xxx.xxx.x.x.xx',
    openHat: '...........x....',
    rim: 'X..X..X...X.X...',
  },
  afrobeats: {
    kick: 'X.....x.X...x...',
    snare: '......o.......o.',
    clap: '............x...',
    closedHat: 'xoxoxoxoxoxoxoxo',
    openHat: '..........x.....',
    rim: '...X..X...X...X.',
  },
  amapiano: {
    kick: 'X...x...X...x...',
    snare: '.......o........',
    clap: '....o.......o...',
    closedHat: 'xoxoxoxoxoxoxoxo',
    openHat: '..............x.',
    rim: '..x...x...x..x..',
  },
  reggaeton: {
    kick: 'X...X...X...X...',
    snare: '...X..x....X..x.',
    clap: '...o.......o....',
    closedHat: 'x.x.x.x.x.x.x.xo',
    openHat: '..............x.',
    rim: '......o.......o.',
  },
  bossaNova: {
    kick: 'X..xX..xX..xX..x',
    snare: '.......o.......o',
    clap: '............o...',
    closedHat: 'x.x.x.x.x.x.x.x.',
    openHat: '..............o.',
    rim: 'X..X..X...X..X..',
  },
  baileFunk: {
    kick: 'X..X..x...X.x...',
    snare: '....o.......o...',
    clap: '....X.......X...',
    closedHat: 'x.xox.x.x.xox.x.',
    openHat: '..............x.',
    rim: '..x...x...x...x.',
  },
  funkPocket: {
    kick: 'X.x....x..X.....',
    snare: '....X..o.o..X..o',
    clap: '....o.......o...',
    closedHat: 'xoxoxoxoxoxox.xo',
    openHat: '.............x..',
    rim: '..o.......o.....',
  },
  discoFunk: {
    kick: 'X...X...X...X...',
    snare: '....X.......X..o',
    clap: '....x.......x...',
    closedHat: 'xx.xxx.xxx.xxx.x',
    openHat: '..x...x...x...x.',
    rim: '.......o........',
  },
  indieRock: {
    kick: 'X..x....X.x.....',
    snare: '....X.......X..o',
    clap: '............o...',
    closedHat: 'x.x.x.x.x.x.x...',
    openHat: '..............x.',
    rim: '..o.............',
  },
  halfTimeShuffle: {
    kick: 'X.....o...x.....',
    snare: '.o.o.o..X..o.o.o',
    clap: '........o.......',
    closedHat: 'x..x..x.x..x..x.',
    openHat: '..............x.',
    rim: '....o.......o...',
  },
  jazzRide: {
    kick: 'o.......o.....o.',
    snare: '......o....o....',
    clap: '............o...',
    closedHat: 'x..xx.x.x..xx.x.',
    openHat: '....x.......x...',
    rim: '..o....o...o....',
  },
  synthwave: {
    kick: 'X.......X.x.....',
    snare: '....X.......X...',
    clap: '....x.......x...',
    closedHat: 'x.x.x...x.x.x.xo',
    openHat: '......x.........',
    rim: '...........o....',
  },
  electro808: {
    kick: 'X.....x...x.....',
    snare: '....x.......x...',
    clap: '....X.......X...',
    closedHat: 'x.xox.xox.xox.xo',
    openHat: '..............x.',
    rim: 'x..x..x.x..x..x.',
  },
  idmGlitch: {
    kick: 'X..o..x..o...x..',
    snare: '....x..o...x...o',
    clap: '.........x......',
    closedHat: 'xxx.o.xx.o.xxx.o',
    openHat: '.....x..........',
    rim: '.x....o..x....o.',
  },
  cityPopDisco: {
    kick: 'X...X...X...X...',
    snare: '....X......oX...',
    clap: '............x...',
    closedHat: 'x..ox..ox..ox..o',
    openHat: '..x...x...x...x.',
    rim: '.......o.......o',
  },
  reggaeOneDrop: {
    kick: '........X.......',
    snare: '........o.......',
    clap: '........o.......',
    closedHat: 'x.x.x.x.x.x.x.x.',
    openHat: '.......x........',
    rim: '........X......o',
  },
  ukGarage2Bar: {
    kick: 'X......x..X.....X......x..X...o.',
    snare: '....X.......X..o....X..o....X..o',
    clap: '....x.......x.......x.......x...',
    closedHat: '..x..x.o..x..x....x..x.o..x..x..',
    openHat: '..............x...............x.',
    rim: '.o....o..o.......o....o....o....',
  },
  latinClave2Bar: {
    kick: 'X.....x...x.....X.....x...x...o.',
    snare: '.......o.......o.......o.....o..',
    clap: '............o...............x...',
    closedHat: 'x.xxx.xxx.x.x.xxx.xxx.xxx.x.x.xx',
    openHat: '...........x...............x....',
    rim: 'X..X..X.........X...X...........',
  },
  funkGhost2Bar: {
    kick: 'X.x....x..X.....X.x....x..X..x..',
    snare: '....X..o.o..X..o....X..o.o..X.oo',
    clap: '....o.......o.......o.......x...',
    closedHat: 'xoxoxoxoxoxox.xoxoxoxoxoxoxox.xo',
    openHat: '.............x...............x..',
    rim: '..o.......o.......o.......o.....',
  },
  jazzShuffleTriplet: {
    // 12 steps = 1 bar of 4/4 at 3 triplet steps per beat (12/8 feel)
    kick: 'o.....o...o.',
    snare: '.....o....o.',
    clap: '.........o..',
    closedHat: 'x..x.xx..x.x',
    openHat: '...x.....x..',
    rim: '..o....o....',
  },
};

const VELOCITY: Record<string, number> = { X: 0.95, x: 0.72, o: 0.35 };

const DEFAULT_STEPS_PER_BEAT = 4;
/** A 32nd note: short enough that a fully swung hit never overlaps the next 16th. */
const HIT_LENGTH = 0.125;
/** Natural open hi-hat ring duration before being choked by a closed hi-hat. */
const OPEN_HAT_RING = 0.3;

/** Resolve closed/open hat collisions (open hat wins) and apply closed-hat choke semantics. */
function applyHatChokeAndCollisions(notes: NoteEvent[], loopBeats: number): NoteEvent[] {
  const sorted = [...notes].sort((a, b) => a.time - b.time || a.midi - b.midi);
  const openTimes = sorted.filter((n) => n.midi === DRUM_MIDI.openHat).map((n) => n.time);

  // Drop closedHat hits colliding with an openHat at the same onset (open hat wins).
  const filtered = sorted.filter((n) => {
    if (n.midi !== DRUM_MIDI.closedHat) return true;
    return !openTimes.some((ot) => Math.abs(ot - n.time) < 0.03);
  });

  // Apply hi-hat choke: any closedHat (or subsequent openHat) chokes a ringing openHat.
  for (let i = 0; i < filtered.length; i++) {
    const cur = filtered[i];
    if (cur.midi !== DRUM_MIDI.openHat) continue;
    let ring = Math.min(OPEN_HAT_RING, loopBeats - cur.time);
    for (let j = i + 1; j < filtered.length; j++) {
      const next = filtered[j];
      if (next.midi === DRUM_MIDI.closedHat || next.midi === DRUM_MIDI.openHat) {
        const gap = next.time - cur.time;
        if (gap > 0.005) ring = Math.min(ring, Math.max(0.02, gap - 0.005));
        break;
      }
    }
    cur.duration = Math.max(0.01, Math.min(ring, loopBeats - cur.time));
  }

  return filtered;
}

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
  // rapid snare roll
  [[0, 'snare', 0.42], [1, 'snare', 0.52], [2, 'snare', 0.68], [3, 'snare', 0.88]],
  // syncopated rim & kick turnaround
  [[0, 'rim', 0.55], [1, 'kick', 0.62], [2, 'rim', 0.68], [3, 'openHat', 0.74]],
  // trap hat stutter & kick drop
  [[0, 'closedHat', 0.6], [1, 'closedHat', 0.72], [2, 'kick', 0.78], [3, 'clap', 0.82]],
  // funk ghost-snare flam
  [[1, 'kick', 0.55], [2, 'snare', 0.42], [3, 'snare', 0.84], [3, 'clap', 0.58]],
];

export interface GenerateDrumsOptions {
  /** Swing (0..0.5) applied to studio 16th-grid beats. Ignored for expressive live grooves and triplet grids. */
  swing?: number;
  /** Include percussion/rim lane (default true). */
  perc?: boolean;
  /** Seed for turnaround fills. */
  seed?: number;
  /** Add a seeded turnaround fill on the final beat of loops >= 8 beats. Defaults to true for studio beats, false for faithful Magenta live grooves. */
  fills?: boolean;
}

/**
 * Generates drum NoteEvents across [0, loopBeats).
 * - Studio beats tile 1-bar or 2-bar grids at 16th or triplet subdivisions with optional `swing`, hat choke, and turnaround fills.
 * - Magenta live grooves tile a 2-bar human performance preserving native microtiming and velocity dynamics without double-swinging.
 */
export function generateDrums(
  loopBeats: number,
  style: DrumStyleId,
  options: GenerateDrumsOptions = {},
): NoteEvent[] {
  if (!(loopBeats > 0) || !Number.isFinite(loopBeats)) return [];
  const perc = options.perc !== false;

  if (isMagentaDrumStyle(style)) {
    const groove = MAGENTA_GROOVE_BY_ID[style];
    const applyFills = options.fills === true && loopBeats >= 8;
    const fillStartBeat = loopBeats - 1;
    const notes: NoteEvent[] = [];

    for (let cycleStart = 0; cycleStart < loopBeats - 1e-6; cycleStart += groove.loopBeats) {
      for (const [beat, laneIndex, velocity] of groove.events) {
        const lane = MAGENTA_LANE_ORDER[laneIndex];
        if (!lane) continue;
        if (lane === 'rim' && !perc) continue;
        const time = cycleStart + beat;
        if (time < 0 || time >= loopBeats - 1e-6) continue;
        if (applyFills && time >= fillStartBeat - 1e-6) continue;
        notes.push({
          midi: DRUM_MIDI[lane],
          time,
          duration: Math.min(HIT_LENGTH, loopBeats - time),
          velocity: Math.min(1, Math.max(0.05, velocity)),
        });
      }
    }

    if (applyFills) {
      const rng = createRng(options.seed ?? 1);
      const fill = FILLS[Math.floor(rng() * FILLS.length)];
      const fillHits = new Map<string, { time: number; lane: Lane; velocity: number }>();
      for (const [offset, lane, velocity] of fill) {
        if (lane === 'rim' && !perc) continue;
        const time = fillStartBeat + offset * 0.25;
        if (time >= loopBeats - 1e-6) continue;
        fillHits.set(`${offset}:${lane}`, { time, lane, velocity: velocity * (0.9 + rng() * 0.2) });
      }
      if (perc) {
        const rimOffset = Math.floor(rng() * 4);
        const rimTime = fillStartBeat + rimOffset * 0.25;
        if (rimTime < loopBeats - 1e-6) {
          fillHits.set(`${rimOffset}:rim`, { time: rimTime, lane: 'rim', velocity: 0.25 + rng() * 0.25 });
        }
      }
      for (const { time, lane, velocity } of fillHits.values()) {
        notes.push({
          midi: DRUM_MIDI[lane],
          time,
          duration: Math.min(HIT_LENGTH, loopBeats - time),
          velocity: Math.min(1, Math.max(0.05, velocity)),
        });
      }
    }

    return applyHatChokeAndCollisions(notes, loopBeats);
  }

  const info = getDrumStyle(style);
  const pattern = PATTERNS[style];
  const stepsPerBeat = info.stepsPerBeat ?? DEFAULT_STEPS_PER_BEAT;
  const stepLen = 1 / stepsPerBeat;
  const cycleSteps = pattern.kick.length;
  // Triplet grids already embed authentic swing; only apply mechanical 16th swing on 4-subdivision grids.
  const swing = stepsPerBeat === 4 ? Math.min(0.5, Math.max(0, options.swing ?? 0)) : 0;
  const applyFills = options.fills !== false && loopBeats >= 8;
  const totalSteps = Math.ceil(loopBeats / stepLen - 1e-9);

  // Keyed by step and lane so a fill replaces a groove hit instead of doubling it.
  const hits = new Map<string, { step: number; lane: Lane; velocity: number }>();
  const put = (step: number, lane: Lane, velocity: number) => {
    if (lane === 'rim' && !perc) return;
    hits.set(`${step}:${lane}`, { step, lane, velocity });
  };

  for (let step = 0; step < totalSteps; step++) {
    for (const lane of Object.keys(DRUM_MIDI) as Lane[]) {
      const velocity = VELOCITY[pattern[lane][step % cycleSteps]];
      if (velocity !== undefined) put(step, lane, velocity);
    }
  }

  if (applyFills) {
    const rng = createRng(options.seed ?? 1);
    const fill = FILLS[Math.floor(rng() * FILLS.length)];
    const fillStart = totalSteps - stepsPerBeat;
    for (const [offset, lane, velocity] of fill) {
      const mappedOffset = stepsPerBeat === 4 ? offset : Math.min(stepsPerBeat - 1, Math.floor((offset * stepsPerBeat) / 4));
      put(fillStart + mappedOffset, lane, velocity * (0.9 + rng() * 0.2));
    }
    put(fillStart + Math.floor(rng() * stepsPerBeat), 'rim', 0.25 + rng() * 0.25);
  }

  const notes: NoteEvent[] = [];
  for (const { step, lane, velocity } of hits.values()) {
    const time = step * stepLen + (step % 2 === 1 ? swing * stepLen : 0);
    if (time >= loopBeats - 1e-9) continue;
    notes.push({
      midi: DRUM_MIDI[lane],
      time,
      duration: Math.min(HIT_LENGTH, loopBeats - time),
      velocity: Math.min(1, velocity),
    });
  }
  return applyHatChokeAndCollisions(notes, loopBeats);
}

/** Hard cap on notes emitted by renderImportedDrumPattern, guaranteeing O(cap) time/memory on degenerate loops. */
const MAX_RENDERED_DRUM_NOTES = 4096;

export interface RenderImportedDrumOptions {
  /** Swing (0..0.5) applied only to hits seated on an odd 16th grid position; off-grid microtiming is preserved. */
  swing?: number;
  /** Include the rim/percussion lane (default true). */
  perc?: boolean;
}

/**
 * Renders an imported drum ImportedPattern (part === 'drums') across [0, loopBeats), tiling the pattern's own loop.
 * Maps lanes through DRUM_MIDI, drops rim hits when `perc === false`, and resolves hat collisions/choke exactly
 * like built-in grooves. Returns [] for non-drum patterns or invalid loop lengths.
 */
export function renderImportedDrumPattern(
  pattern: ImportedPattern,
  loopBeats: number,
  options: RenderImportedDrumOptions = {},
): NoteEvent[] {
  if (pattern.part !== 'drums') return [];
  if (!(loopBeats > 0) || !Number.isFinite(loopBeats)) return [];
  if (!(pattern.loopBeats > 0) || !Number.isFinite(pattern.loopBeats)) return [];
  const perc = options.perc !== false;
  const swing = Math.min(0.5, Math.max(0, options.swing ?? 0));
  const notes: NoteEvent[] = [];
  // Pre-filter once so ineligible/empty patterns never scan tiled cycles.
  const eligible: { ev: (typeof pattern.events)[number]; lane: keyof typeof DRUM_MIDI; local: number }[] = [];
  for (const ev of pattern.events) {
    if (!ev.lane || !(ev.lane in DRUM_MIDI)) continue;
    if (ev.lane === 'rim' && !perc) continue;
    const local = ev.beat + (ev.offsetBeats ?? 0);
    if (!Number.isFinite(local) || local < 0 || local >= pattern.loopBeats) continue;
    eligible.push({ ev, lane: ev.lane as keyof typeof DRUM_MIDI, local });
  }
  if (eligible.length === 0) return [];
  // Bound the number of tiled cycles so a tiny pattern.loopBeats cannot spin millions of empty iterations.
  const maxCycles = Math.min(MAX_RENDERED_DRUM_NOTES, Math.ceil(loopBeats / pattern.loopBeats));

  outer: for (let c = 0; c < maxCycles; c++) {
    const cycleStart = c * pattern.loopBeats;
    if (cycleStart >= loopBeats) break;
    for (const { ev, lane, local } of eligible) {
      if (notes.length >= MAX_RENDERED_DRUM_NOTES) break outer;
      const time = applySwingToBeat(cycleStart + local, swing);
      if (time < 0 || time >= loopBeats) continue;
      const rawDur = Number.isFinite(ev.duration) && ev.duration > 0 ? ev.duration : HIT_LENGTH;
      notes.push({
        midi: DRUM_MIDI[lane],
        time,
        duration: Math.max(0.01, Math.min(rawDur, HIT_LENGTH, loopBeats - time)),
        velocity: Math.min(1, Math.max(0.05, Number.isFinite(ev.velocity) ? ev.velocity : 0.7)),
      });
    }
  }

  return applyHatChokeAndCollisions(notes, loopBeats);
}
