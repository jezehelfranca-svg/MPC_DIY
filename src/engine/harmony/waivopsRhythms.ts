/**
 * Curated 2-bar rhythmic chord comping masks extracted from the WaivOps NRG-CP MIDI Dataset.
 * License: CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)
 * Attribution: WaivOps / Patchbanks — NRG-CP Dataset (DOI: 10.5281/zenodo.15304989)
 * Transformations: Extracted chord-relative onset/duration/velocity rhythm masks from 2-bar windows (PPQ=96)
 * by grouping near-simultaneous chord notes (< 0.04 beats) and stripping fixed pitches so each rhythm applies
 * to any user chord progression in Harmony Lab.
 */
import type { PatternProvenance } from './magentaGrooves';

/** Compact chord hit tuple: [beatInLoop (0..loopBeats), durationBeats, velocity (0..1)]. */
export type ChordRhythmHit = readonly [beat: number, duration: number, velocity: number];

export type WaivopsRhythmId =
  | 'waivTresilloStabs'
  | 'waivProgBounce'
  | 'waivAnthemLift'
  | 'waivTranceDrive'
  | 'waivDottedGate'
  | 'waivClubStaccato'
  | 'waivDeepSpace'
  | 'waivElectroShuffle'
  | 'waivSyncPump'
  | 'waivFestivalComp'
  | 'waivFutureHouse'
  | 'waivTranceGate';

export interface WaivopsRhythmDef {
  id: WaivopsRhythmId;
  name: string;
  description: string;
  loopBeats: number;
  hits: readonly ChordRhythmHit[];
  source: PatternProvenance;
}

export const WAIVOPS_CHORD_RHYTHMS: readonly WaivopsRhythmDef[] = [
  {
    id: 'waivTresilloStabs',
    name: 'NRG: Tresillo Stabs',
    description: 'Syncopated dotted-quarter dance chord stabs with bar-2 turnaround push.',
    loopBeats: 8,
    hits: [[0,0.5,0.73],[1.5,0.5,0.63],[3,0.5,0.64],[4.5,0.5,0.64],[6,0.5,0.64],[7,0.5,0.64]],
    source: {
      dataset: 'WaivOps NRG-CP Dataset',
      url: 'https://doi.org/10.5281/zenodo.15304989',
      version: '2025 (examples)',
      item: '1003290_nrgcp_dataset.mid (bars 1-2)',
      license: 'CC BY 4.0',
      attribution: 'WaivOps / Patchbanks — NRG-CP Dataset (DOI 10.5281/zenodo.15304989)',
      changes: 'Extracted 2-bar chord-relative onset/duration/velocity mask (grouped notes within 0.04 beats), stripped source pitches for chord-agnostic comping.',
    },
  },
  {
    id: 'waivProgBounce',
    name: 'NRG: Progressive Bounce',
    description: 'Lively syncopated progressive-house rhythm with held beat-4 accents.',
    loopBeats: 8,
    hits: [[0,0.5,0.73],[0.75,0.5,0.64],[1.5,0.5,0.63],[2.5,0.48,0.64],[3,0.98,0.64],[4,0.5,0.72],[4.75,0.5,0.64],[5.5,0.75,0.65],[6.5,0.48,0.64],[7,0.5,0.64]],
    source: {
      dataset: 'WaivOps NRG-CP Dataset',
      url: 'https://doi.org/10.5281/zenodo.15304989',
      version: '2025 (examples)',
      item: '1714473_nrgcp_dataset.mid (bars 1-2)',
      license: 'CC BY 4.0',
      attribution: 'WaivOps / Patchbanks — NRG-CP Dataset (DOI 10.5281/zenodo.15304989)',
      changes: 'Extracted 2-bar chord-relative onset/duration/velocity mask (grouped notes within 0.04 beats), stripped source pitches for chord-agnostic comping.',
    },
  },
  {
    id: 'waivAnthemLift',
    name: 'NRG: Anthemic Offbeat',
    description: 'Wide festival chord swells alternating with driving offbeat lifts.',
    loopBeats: 8,
    hits: [[0,0.98,0.73],[1,0.5,0.64],[2.5,0.5,0.65],[4.5,0.48,0.64],[5,0.48,0.66],[5.5,0.98,0.65],[6.5,0.5,0.63],[7.5,0.48,0.65]],
    source: {
      dataset: 'WaivOps NRG-CP Dataset',
      url: 'https://doi.org/10.5281/zenodo.15304989',
      version: '2025 (examples)',
      item: '2867246_nrgcp_dataset.mid (bars 1-2)',
      license: 'CC BY 4.0',
      attribution: 'WaivOps / Patchbanks — NRG-CP Dataset (DOI 10.5281/zenodo.15304989)',
      changes: 'Extracted 2-bar chord-relative onset/duration/velocity mask (grouped notes within 0.04 beats), stripped source pitches for chord-agnostic comping.',
    },
  },
  {
    id: 'waivTranceDrive',
    name: 'NRG: Driving Trance',
    description: 'Relentless eighth-note trance pulse with accented downbeat sustains.',
    loopBeats: 8,
    hits: [[0,0.48,0.72],[0.5,0.25,0.62],[1,0.25,0.64],[1.5,0.375,0.65],[2,0.25,0.66],[2.5,0.25,0.62],[3,0.48,0.64],[3.5,0.25,0.66],[4,0.25,0.75],[4.5,0.48,0.64],[5,0.25,0.63],[5.5,0.25,0.63],[6,0.48,0.64],[6.5,0.25,0.63],[7,0.25,0.62],[7.5,0.25,0.64]],
    source: {
      dataset: 'WaivOps NRG-CP Dataset',
      url: 'https://doi.org/10.5281/zenodo.15304989',
      version: '2025 (examples)',
      item: '3607776_nrgcp_dataset.mid (bars 1-2)',
      license: 'CC BY 4.0',
      attribution: 'WaivOps / Patchbanks — NRG-CP Dataset (DOI 10.5281/zenodo.15304989)',
      changes: 'Extracted 2-bar chord-relative onset/duration/velocity mask (grouped notes within 0.04 beats), stripped source pitches for chord-agnostic comping.',
    },
  },
  {
    id: 'waivDottedGate',
    name: 'NRG: Dotted-8th Gate',
    description: 'Hypnotic 3/16 polymetric gated dance chords resolving into beat 4.',
    loopBeats: 8,
    hits: [[0,0.25,0.74],[0.75,0.25,0.64],[1.5,0.25,0.64],[2.25,0.25,0.64],[3,0.25,0.64],[3.75,0.25,0.63],[4.5,0.25,0.64],[5.25,0.25,0.64],[6,0.25,0.64],[6.5,0.25,0.65],[7,0.25,0.64],[7.5,0.25,0.65]],
    source: {
      dataset: 'WaivOps NRG-CP Dataset',
      url: 'https://doi.org/10.5281/zenodo.15304989',
      version: '2025 (examples)',
      item: '4712548_nrgcp_dataset.mid (bars 1-2)',
      license: 'CC BY 4.0',
      attribution: 'WaivOps / Patchbanks — NRG-CP Dataset (DOI 10.5281/zenodo.15304989)',
      changes: 'Extracted 2-bar chord-relative onset/duration/velocity mask (grouped notes within 0.04 beats), stripped source pitches for chord-agnostic comping.',
    },
  },
  {
    id: 'waivClubStaccato',
    name: 'NRG: Staccato Club',
    description: 'Punchy short 16th club piano stabs with breathing pockets.',
    loopBeats: 8,
    hits: [[0,0.25,0.72],[0.5,0.25,0.64],[1,0.25,0.64],[1.5,0.5,0.64],[2.5,0.25,0.64],[3,0.25,0.64],[3.5,0.25,0.64],[4.5,0.25,0.64],[5,0.25,0.63],[5.5,0.5,0.64],[6.5,0.25,0.65],[7,0.25,0.64],[7.5,0.25,0.64]],
    source: {
      dataset: 'WaivOps NRG-CP Dataset',
      url: 'https://doi.org/10.5281/zenodo.15304989',
      version: '2025 (examples)',
      item: '6390198_nrgcp_dataset.mid (bars 1-2)',
      license: 'CC BY 4.0',
      attribution: 'WaivOps / Patchbanks — NRG-CP Dataset (DOI 10.5281/zenodo.15304989)',
      changes: 'Extracted 2-bar chord-relative onset/duration/velocity mask (grouped notes within 0.04 beats), stripped source pitches for chord-agnostic comping.',
    },
  },
  {
    id: 'waivDeepSpace',
    name: 'NRG: Deep Melodic Space',
    description: 'Spacious syncopated deep-house hits leaving room for bass and vocals.',
    loopBeats: 8,
    hits: [[0,0.75,0.73],[1,0.25,0.64],[2.5,0.75,0.64],[3.5,0.75,0.64],[5,0.25,0.64],[7.5,0.48,0.64]],
    source: {
      dataset: 'WaivOps NRG-CP Dataset',
      url: 'https://doi.org/10.5281/zenodo.15304989',
      version: '2025 (examples)',
      item: '6434210_nrgcp_dataset.mid (bars 1-2)',
      license: 'CC BY 4.0',
      attribution: 'WaivOps / Patchbanks — NRG-CP Dataset (DOI 10.5281/zenodo.15304989)',
      changes: 'Extracted 2-bar chord-relative onset/duration/velocity mask (grouped notes within 0.04 beats), stripped source pitches for chord-agnostic comping.',
    },
  },
  {
    id: 'waivElectroShuffle',
    name: 'NRG: Electro Shuffle',
    description: 'Bouncy dance comping with a bar-2 rapid 16th-note stutter pickup.',
    loopBeats: 8,
    hits: [[0,0.5,0.72],[1,0.48,0.63],[1.5,0.5,0.64],[2.5,0.48,0.66],[3,0.48,0.64],[3.5,0.5,0.62],[4.5,0.48,0.64],[5,0.5,0.62],[6,0.23,0.64],[6.25,0.23,0.63],[6.5,0.5,0.64],[7.5,0.48,0.63]],
    source: {
      dataset: 'WaivOps NRG-CP Dataset',
      url: 'https://doi.org/10.5281/zenodo.15304989',
      version: '2025 (examples)',
      item: '6459964_nrgcp_dataset.mid (bars 1-2)',
      license: 'CC BY 4.0',
      attribution: 'WaivOps / Patchbanks — NRG-CP Dataset (DOI 10.5281/zenodo.15304989)',
      changes: 'Extracted 2-bar chord-relative onset/duration/velocity mask (grouped notes within 0.04 beats), stripped source pitches for chord-agnostic comping.',
    },
  },
  {
    id: 'waivSyncPump',
    name: 'NRG: Syncopated Pump',
    description: 'Driving 2-beat push-pull chord pump with crisp 16th pickups.',
    loopBeats: 8,
    hits: [[0,0.73,0.73],[0.75,0.25,0.64],[1.5,0.25,0.63],[2,0.73,0.64],[2.75,0.25,0.65],[3.5,0.25,0.64],[4,0.73,0.72],[4.75,0.25,0.65],[5.5,0.25,0.64],[6,0.73,0.64],[6.75,0.25,0.62],[7.5,0.25,0.64]],
    source: {
      dataset: 'WaivOps NRG-CP Dataset',
      url: 'https://doi.org/10.5281/zenodo.15304989',
      version: '2025 (examples)',
      item: '7083542_nrgcp_dataset.mid (bars 1-2)',
      license: 'CC BY 4.0',
      attribution: 'WaivOps / Patchbanks — NRG-CP Dataset (DOI 10.5281/zenodo.15304989)',
      changes: 'Extracted 2-bar chord-relative onset/duration/velocity mask (grouped notes within 0.04 beats), stripped source pitches for chord-agnostic comping.',
    },
  },
  {
    id: 'waivFestivalComp',
    name: 'NRG: Festival Comp',
    description: 'Syncopated EDM comping with eager bar-end anticipation hits.',
    loopBeats: 8,
    hits: [[0,0.5,0.72],[0.75,0.5,0.64],[1.5,0.5,0.63],[2.25,0.48,0.65],[2.75,0.23,0.64],[3,0.48,0.65],[3.5,0.5,0.64],[4.75,0.5,0.64],[5.5,0.5,0.65],[6.25,0.48,0.65],[6.75,0.23,0.65],[7,0.48,0.64],[7.5,0.48,0.64]],
    source: {
      dataset: 'WaivOps NRG-CP Dataset',
      url: 'https://doi.org/10.5281/zenodo.15304989',
      version: '2025 (examples)',
      item: '7127153_nrgcp_dataset.mid (bars 1-2)',
      license: 'CC BY 4.0',
      attribution: 'WaivOps / Patchbanks — NRG-CP Dataset (DOI 10.5281/zenodo.15304989)',
      changes: 'Extracted 2-bar chord-relative onset/duration/velocity mask (grouped notes within 0.04 beats), stripped source pitches for chord-agnostic comping.',
    },
  },
  {
    id: 'waivFutureHouse',
    name: 'NRG: Future House',
    description: 'Tight future-house chord groove with crisp 16th bounce accents.',
    loopBeats: 8,
    hits: [[0,0.5,0.73],[0.75,0.5,0.64],[1.5,0.5,0.65],[2.25,0.23,0.64],[2.5,0.48,0.64],[3,0.48,0.65],[3.5,0.25,0.64],[4,0.5,0.73],[4.75,0.5,0.63],[5.5,0.5,0.64],[6.25,0.23,0.65],[6.5,0.48,0.66],[7,0.48,0.64],[7.5,0.25,0.64]],
    source: {
      dataset: 'WaivOps NRG-CP Dataset',
      url: 'https://doi.org/10.5281/zenodo.15304989',
      version: '2025 (examples)',
      item: '7799193_nrgcp_dataset.mid (bars 1-2)',
      license: 'CC BY 4.0',
      attribution: 'WaivOps / Patchbanks — NRG-CP Dataset (DOI 10.5281/zenodo.15304989)',
      changes: 'Extracted 2-bar chord-relative onset/duration/velocity mask (grouped notes within 0.04 beats), stripped source pitches for chord-agnostic comping.',
    },
  },
  {
    id: 'waivTranceGate',
    name: 'NRG: High-Energy Gate',
    description: 'Dense, energetic 2-bar syncopated trance/dance gated chord pattern.',
    loopBeats: 8,
    hits: [[0,0.5,0.73],[0.75,0.48,0.64],[1.25,0.23,0.64],[1.5,0.23,0.64],[1.75,0.48,0.64],[2.25,0.23,0.66],[2.5,0.48,0.64],[3,0.48,0.64],[3.5,0.48,0.64],[4,0.5,0.73],[4.75,0.48,0.63],[5.25,0.23,0.64],[5.5,0.23,0.64],[5.75,0.48,0.64],[6.25,0.23,0.64],[6.5,0.48,0.65],[7,0.48,0.65],[7.5,0.48,0.64]],
    source: {
      dataset: 'WaivOps NRG-CP Dataset',
      url: 'https://doi.org/10.5281/zenodo.15304989',
      version: '2025 (examples)',
      item: '9971387_nrgcp_dataset.mid (bars 1-2)',
      license: 'CC BY 4.0',
      attribution: 'WaivOps / Patchbanks — NRG-CP Dataset (DOI 10.5281/zenodo.15304989)',
      changes: 'Extracted 2-bar chord-relative onset/duration/velocity mask (grouped notes within 0.04 beats), stripped source pitches for chord-agnostic comping.',
    },
  }
];
