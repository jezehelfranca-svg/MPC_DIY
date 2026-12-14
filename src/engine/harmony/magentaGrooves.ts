/**
 * Curated 2-bar live human drum grooves extracted from the Google Magenta Groove MIDI Dataset v1.0.0.
 * License: CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)
 * Attribution: Google LLC — Magenta Groove MIDI Dataset (https://magenta.withgoogle.com/datasets/groove)
 * Transformations: Extracted 2-bar 4/4 loop slices from GM/Roland TD-11 channel 10 MIDI, mapped to 6 MPC drum lanes
 * (kick, rim, snare, clap, closedHat, openHat), resolved same-step closed/open hi-hat collisions (open wins),
 * and preserved authentic human microtiming (beat offsets) and velocity dynamics.
 */

export const MAGENTA_LANE_ORDER = ['kick', 'rim', 'snare', 'clap', 'closedHat', 'openHat'] as const;
export type MagentaDrumLane = (typeof MAGENTA_LANE_ORDER)[number];

export interface PatternProvenance {
  dataset: string;
  url: string;
  version: string;
  item: string;
  license: 'CC BY 4.0' | 'User Import';
  attribution: string;
  changes: string;
}

/** Compact hit tuple: [beatInLoop (0..8), laneIndex (0..5), velocity (0..1)]. */
export type ExpressiveDrumHit = readonly [beat: number, laneIndex: number, velocity: number];

export interface MagentaGrooveDef {
  id: MagentaDrumStyleId;
  name: string;
  description: string;
  loopBeats: number;
  originalBpm: number;
  drummer: string;
  events: readonly ExpressiveDrumHit[];
  source: PatternProvenance;
}

export type MagentaDrumStyleId =
  | 'mgFunkPocket'
  | 'mgFunkFast'
  | 'mgPurdieShuffle'
  | 'mgSoulPocket'
  | 'mgMotown'
  | 'mgHipHop'
  | 'mgJazzSwing'
  | 'mgJazzFunk'
  | 'mgAfrobeat'
  | 'mgAfroCuban'
  | 'mgSamba'
  | 'mgBaiao'
  | 'mgSongo'
  | 'mgSecondLine'
  | 'mgReggae'
  | 'mgDisco';

export const MAGENTA_GROOVES: readonly MagentaGrooveDef[] = [
  {
    id: 'mgFunkPocket',
    name: 'Magenta: Funk Pocket',
    description: 'Live human funk groove with microtimed ghost snares and pocket kick.',
    loopBeats: 8,
    originalBpm: 105,
    drummer: 'drummer1',
    events: [[0.013,0,0.61],[0.027,4,0.41],[0.265,2,0.19],[0.502,4,0.53],[0.792,0,0.5],[0.981,2,1],[1.002,4,0.56],[1.483,4,0.55],[1.75,0,0.49],[1.817,2,0.15],[2.002,4,0.17],[2.26,0,0.34],[2.415,0,0.43],[2.438,5,0.51],[2.892,4,0.47],[2.948,2,1],[2.971,4,0.57],[3.098,2,0.26],[3.475,4,0.57],[3.763,2,0.25],[3.854,2,0.27],[3.904,2,0.22],[3.977,0,0.49],[3.992,4,0.28],[4.296,2,0.18],[4.479,4,0.5],[4.758,0,0.44],[4.973,2,0.9],[4.983,4,0.6],[5.11,2,0.19],[5.215,2,0.15],[5.483,4,0.46],[5.769,0,0.47],[5.96,4,0.35],[6.294,0,0.34],[6.444,0,0.4],[6.458,5,0.67],[6.908,4,0.41],[6.967,2,0.9],[6.983,4,0.58],[7.473,4,0.7],[7.746,2,0.24],[7.819,2,0.28],[7.865,2,0.27],[7.929,0,0.47]],
    source: {
      dataset: 'Google Magenta Groove MIDI Dataset',
      url: 'https://magenta.withgoogle.com/datasets/groove',
      version: 'v1.0.0',
      item: 'drummer1/eval_session/2_funk-groove2_105_beat_4-4.mid (bars 2-3)',
      license: 'CC BY 4.0',
      attribution: 'Google LLC — Groove MIDI Dataset v1.0.0 (drummer1, 105 BPM)',
      changes: 'Extracted 2-bar 4/4 segment, mapped Roland TD-11 pitches to 6 lanes, resolved closed/open hat collisions (open wins), preserved human microtiming and velocities.',
    },
  },
  {
    id: 'mgFunkFast',
    name: 'Magenta: Tight Funk',
    description: 'Up-tempo live funk pocket with crisp 16th hi-hat dynamics.',
    loopBeats: 8,
    originalBpm: 125,
    drummer: 'drummer1',
    events: [[0,2,0.17],[0.019,0,0.7],[0.027,5,0.83],[0.321,2,0.15],[0.398,2,0.15],[0.529,0,0.43],[0.531,5,0.31],[1.017,5,0.63],[1.021,0,0.41],[1.519,2,0.8],[1.767,0,0.42],[1.798,5,0.43],[1.927,4,0.37],[2.019,4,0.37],[2.217,2,0.33],[2.488,0,0.49],[2.496,4,0.34],[2.719,4,0.36],[2.969,1,0.7],[3.219,4,0.39],[3.469,4,0.41],[3.658,2,0.24],[3.775,2,0.28],[3.84,2,0.25],[3.956,0,0.36],[3.958,4,0.54],[4.196,2,0.17],[4.431,4,0.41],[4.433,0,0.4],[4.673,4,0.36],[4.931,2,0.46],[5.156,0,0.31],[5.179,5,0.61],[5.367,4,0.35],[5.408,2,0.18],[5.673,5,0.58],[5.681,0,0.48],[5.923,5,0.5],[6.194,2,0.4],[6.419,4,0.55],[6.444,0,0.31],[6.66,4,0.47],[6.698,0,0.39],[6.879,4,0.24],[6.946,2,0.82],[7.196,4,0.48],[7.417,4,0.54],[7.625,2,0.26],[7.76,2,0.31],[7.858,2,0.19],[7.931,0,0.41],[7.931,4,0.58]],
    source: {
      dataset: 'Google Magenta Groove MIDI Dataset',
      url: 'https://magenta.withgoogle.com/datasets/groove',
      version: 'v1.0.0',
      item: 'drummer1/session1/126_funk-fast_125_beat_4-4.mid (bars 2-3)',
      license: 'CC BY 4.0',
      attribution: 'Google LLC — Groove MIDI Dataset v1.0.0 (drummer1, 125 BPM)',
      changes: 'Extracted 2-bar 4/4 segment, mapped Roland TD-11 pitches to 6 lanes, resolved closed/open hat collisions (open wins), preserved human microtiming and velocities.',
    },
  },
  {
    id: 'mgPurdieShuffle',
    name: 'Magenta: Purdie Shuffle',
    description: 'Authentic live half-time Purdie shuffle with feathered ghost notes.',
    loopBeats: 8,
    originalBpm: 130,
    drummer: 'drummer1',
    events: [[0.044,0,0.48],[0.069,5,0.83],[0.569,2,0.15],[0.673,2,0.15],[0.725,2,0.15],[0.948,4,0.61],[1.031,4,0.4],[1.26,2,0.2],[1.579,0,0.26],[1.602,4,0.23],[1.935,2,0.95],[1.975,4,0.85],[2.608,4,0.2],[2.958,4,0.74],[3.263,2,0.15],[3.575,0,0.26],[3.598,2,0.15],[3.619,4,0.26],[3.915,0,0.41],[3.954,4,0.63],[4.275,2,0.15],[4.6,4,0.29],[4.602,0,0.48],[4.96,4,0.72],[5.26,2,0.15],[5.594,4,0.23],[5.94,2,0.95],[5.952,4,0.91],[6.088,2,0.25],[6.66,4,0.25],[6.998,4,0.61],[7.271,2,0.15],[7.621,0,0.28],[7.627,4,0.34],[7.683,2,0.15],[7.95,0,0.39]],
    source: {
      dataset: 'Google Magenta Groove MIDI Dataset',
      url: 'https://magenta.withgoogle.com/datasets/groove',
      version: 'v1.0.0',
      item: 'drummer1/session1/239_funk-purdieshuffle_130_beat_4-4.mid (bars 2-3)',
      license: 'CC BY 4.0',
      attribution: 'Google LLC — Groove MIDI Dataset v1.0.0 (drummer1, 130 BPM)',
      changes: 'Extracted 2-bar 4/4 segment, mapped Roland TD-11 pitches to 6 lanes, resolved closed/open hat collisions (open wins), preserved human microtiming and velocities.',
    },
  },
  {
    id: 'mgSoulPocket',
    name: 'Magenta: Soul Pocket',
    description: 'Warm laid-back human soul groove with deep behind-the-beat feel.',
    loopBeats: 8,
    originalBpm: 86,
    drummer: 'drummer1',
    events: [[0,0,0.39],[0,4,0.3],[0.219,4,0.3],[0.233,2,0.2],[0.469,2,0.24],[0.469,4,0.43],[0.713,4,0.29],[0.725,0,0.45],[0.96,1,0.7],[0.965,4,0.39],[1.225,4,0.31],[1.465,4,0.42],[1.717,4,0.42],[1.742,2,0.18],[1.954,4,0.31],[2.183,2,0.21],[2.185,4,0.39],[2.19,0,0.35],[2.425,4,0.31],[2.454,0,0.46],[2.665,4,0.36],[2.935,4,0.45],[2.942,2,0.73],[3.21,0,0.46],[3.213,4,0.28],[3.442,4,0.36],[3.677,2,0.34],[3.7,4,0.31],[3.908,0,0.44],[3.94,4,0.3],[4.177,4,0.31],[4.194,2,0.15],[4.425,2,0.31],[4.444,4,0.32],[4.688,0,0.46],[4.688,4,0.29],[4.94,2,0.91],[4.967,4,0.24],[5.231,4,0.16],[5.46,4,0.3],[5.7,2,0.24],[5.708,4,0.27],[5.954,4,0.19],[6.194,0,0.37],[6.194,4,0.27],[6.227,2,0.24],[6.446,4,0.28],[6.488,0,0.44],[6.702,4,0.28],[6.958,1,0.69],[6.963,4,0.34],[7.223,4,0.18],[7.225,0,0.46],[7.452,4,0.27],[7.702,4,0.29],[7.725,2,0.27],[7.944,0,0.43]],
    source: {
      dataset: 'Google Magenta Groove MIDI Dataset',
      url: 'https://magenta.withgoogle.com/datasets/groove',
      version: 'v1.0.0',
      item: 'drummer1/eval_session/3_soul-groove3_86_beat_4-4.mid (bars 2-3)',
      license: 'CC BY 4.0',
      attribution: 'Google LLC — Groove MIDI Dataset v1.0.0 (drummer1, 86 BPM)',
      changes: 'Extracted 2-bar 4/4 segment, mapped Roland TD-11 pitches to 6 lanes, resolved closed/open hat collisions (open wins), preserved human microtiming and velocities.',
    },
  },
  {
    id: 'mgMotown',
    name: 'Magenta: Motown Soul',
    description: 'Classic Motown live pocket with steady pulse and tasteful accents.',
    loopBeats: 8,
    originalBpm: 104,
    drummer: 'drummer7',
    events: [[0.442,4,0.2],[0.927,2,0.48],[0.948,4,0.37],[1.44,4,0.3],[2.425,4,0.25],[2.456,1,0.28],[2.969,1,0.66],[2.981,4,0.45],[3.483,0,0.15],[3.954,0,0.28],[3.958,4,0.29],[4.365,4,0.15],[4.908,4,0.37],[4.948,2,0.76],[4.975,4,0.39],[5.406,4,0.15],[5.456,0,0.17],[5.954,0,0.17],[5.954,4,0.28],[6.442,1,0.3],[6.446,4,0.23],[6.935,1,0.65],[6.971,4,0.47],[7.431,0,0.16],[7.923,0,0.26],[7.927,4,0.33]],
    source: {
      dataset: 'Google Magenta Groove MIDI Dataset',
      url: 'https://magenta.withgoogle.com/datasets/groove',
      version: 'v1.0.0',
      item: 'drummer7/session2/106_soul-motown_104_beat_4-4.mid (bars 2-3)',
      license: 'CC BY 4.0',
      attribution: 'Google LLC — Groove MIDI Dataset v1.0.0 (drummer7, 104 BPM)',
      changes: 'Extracted 2-bar 4/4 segment, mapped Roland TD-11 pitches to 6 lanes, resolved closed/open hat collisions (open wins), preserved human microtiming and velocities.',
    },
  },
  {
    id: 'mgHipHop',
    name: 'Magenta: Live Hip-Hop',
    description: 'Human drummer hip-hop head-nod groove with natural swing feel.',
    loopBeats: 8,
    originalBpm: 87,
    drummer: 'drummer1',
    events: [[0.008,0,0.73],[0.008,4,0.53],[0.229,4,0.3],[0.504,4,0.68],[0.758,4,0.17],[0.775,0,0.45],[1.021,4,0.6],[1.033,2,0.75],[1.227,2,0.15],[1.256,4,0.22],[1.504,4,0.49],[1.763,0,0.43],[1.763,4,0.28],[2,4,0.5],[2.233,0,0.35],[2.24,4,0.29],[2.479,4,0.59],[2.494,0,0.43],[2.983,0,0.84],[3.469,0,0.61],[3.967,0,0.9],[4.994,2,0.98],[5.004,4,1],[5.265,4,0.26],[5.508,4,0.38],[5.731,0,0.46],[5.754,4,0.31],[6,4,0.71],[6.227,4,0.3],[6.256,0,0.38],[6.481,4,0.58],[6.515,0,0.43],[6.715,4,0.27],[7.004,4,0.67],[7.015,2,0.75],[7.265,4,0.28],[7.515,4,0.55],[7.738,0,0.35],[7.75,4,0.31]],
    source: {
      dataset: 'Google Magenta Groove MIDI Dataset',
      url: 'https://magenta.withgoogle.com/datasets/groove',
      version: 'v1.0.0',
      item: 'drummer1/eval_session/6_hiphop-groove6_87_beat_4-4.mid (bars 2-3)',
      license: 'CC BY 4.0',
      attribution: 'Google LLC — Groove MIDI Dataset v1.0.0 (drummer1, 87 BPM)',
      changes: 'Extracted 2-bar 4/4 segment, mapped Roland TD-11 pitches to 6 lanes, resolved closed/open hat collisions (open wins), preserved human microtiming and velocities.',
    },
  },
  {
    id: 'mgJazzSwing',
    name: 'Magenta: Live Jazz Swing',
    description: 'Live swinging jazz ride and conversational snare/kick comping.',
    loopBeats: 8,
    originalBpm: 185,
    drummer: 'drummer1',
    events: [[0.01,1,0.42],[0.921,4,0.69],[1,1,0.8],[1.531,1,0.29],[1.944,0,0.47],[1.965,1,0.23],[2.533,1,0.72],[2.938,1,0.31],[2.973,4,0.67],[3.94,1,0.7],[3.956,0,0.59],[4.515,1,0.26],[4.913,4,0.65],[4.927,1,0.31],[5.523,1,0.85],[5.91,0,0.58],[6.577,1,0.93],[6.902,4,0.63],[7.519,1,0.28],[7.929,1,0.72],[7.931,0,0.64]],
    source: {
      dataset: 'Google Magenta Groove MIDI Dataset',
      url: 'https://magenta.withgoogle.com/datasets/groove',
      version: 'v1.0.0',
      item: 'drummer1/session3/2_jazz-swing_185_beat_4-4.mid (bars 2-3)',
      license: 'CC BY 4.0',
      attribution: 'Google LLC — Groove MIDI Dataset v1.0.0 (drummer1, 185 BPM)',
      changes: 'Extracted 2-bar 4/4 segment, mapped Roland TD-11 pitches to 6 lanes, resolved closed/open hat collisions (open wins), preserved human microtiming and velocities.',
    },
  },
  {
    id: 'mgJazzFunk',
    name: 'Magenta: Jazz Funk',
    description: 'Syncopated fusion jazz-funk groove with dynamic ghosting.',
    loopBeats: 8,
    originalBpm: 116,
    drummer: 'drummer1',
    events: [[0.41,4,0.67],[0.46,4,0.29],[0.692,0,0.3],[0.927,2,0.57],[0.948,4,0.65],[1.177,2,0.23],[1.41,4,0.72],[1.679,2,0.3],[1.696,4,0.46],[1.975,4,0.54],[2.206,2,0.21],[2.446,4,0.67],[2.475,2,0.17],[2.479,0,0.2],[2.681,0,0.2],[2.715,4,0.46],[2.965,1,0.6],[2.983,4,0.54],[3.229,2,0.17],[3.435,4,0.8],[3.479,4,0.54],[3.675,2,0.25],[3.717,4,0.48],[3.933,0,0.34],[3.965,4,0.5],[4.21,2,0.19],[4.431,4,0.69],[4.454,2,0.15],[4.692,0,0.16],[4.723,4,0.4],[4.973,1,0.59],[4.983,4,0.62],[5.265,2,0.15],[5.419,4,0.71],[5.483,4,0.52],[5.508,2,0.18],[5.719,0,0.39],[5.74,4,0.52],[5.979,4,0.51],[6.221,2,0.15],[6.44,0,0.25],[6.456,4,0.69],[6.46,2,0.16],[6.708,4,0.46],[6.71,0,0.39],[6.975,4,0.75],[6.981,1,0.55],[7.265,2,0.15],[7.465,4,0.8],[7.66,2,0.26],[7.721,4,0.46],[7.948,0,0.35]],
    source: {
      dataset: 'Google Magenta Groove MIDI Dataset',
      url: 'https://magenta.withgoogle.com/datasets/groove',
      version: 'v1.0.0',
      item: 'drummer1/session1/4_jazz-funk_116_beat_4-4.mid (bars 2-3)',
      license: 'CC BY 4.0',
      attribution: 'Google LLC — Groove MIDI Dataset v1.0.0 (drummer1, 116 BPM)',
      changes: 'Extracted 2-bar 4/4 segment, mapped Roland TD-11 pitches to 6 lanes, resolved closed/open hat collisions (open wins), preserved human microtiming and velocities.',
    },
  },
  {
    id: 'mgAfrobeat',
    name: 'Magenta: Live Afrobeat',
    description: 'Polyrhythmic live Afrobeat pocket with rolling hi-hats and snare interplay.',
    loopBeats: 8,
    originalBpm: 94,
    drummer: 'drummer1',
    events: [[0.023,4,0.27],[0.244,4,0.15],[0.483,4,0.24],[0.496,1,0.5],[0.75,1,0.49],[0.971,4,0.15],[0.992,0,0.36],[1.202,4,0.19],[1.444,1,0.5],[1.444,4,0.47],[1.694,1,0.43],[1.935,4,0.15],[2.175,4,0.15],[2.429,4,0.28],[2.444,1,0.43],[2.692,1,0.38],[2.938,0,0.48],[2.938,4,0.2],[3.198,4,0.15],[3.429,1,0.54],[3.429,4,0.47],[3.731,1,0.22],[3.921,5,0.15],[4.156,4,0.15],[4.404,1,0.44],[4.419,4,0.4],[4.667,1,0.5],[4.9,4,0.24],[4.931,0,0.47],[5.175,4,0.15],[5.421,1,0.43],[5.442,4,0.52],[5.694,1,0.48],[5.948,4,0.3],[6.185,4,0.17],[6.435,1,0.47],[6.44,4,0.47],[6.692,1,0.5],[6.967,0,0.5],[6.967,4,0.26],[7.217,4,0.22],[7.46,1,0.51],[7.465,4,0.5],[7.717,1,0.43],[7.956,4,0.28]],
    source: {
      dataset: 'Google Magenta Groove MIDI Dataset',
      url: 'https://magenta.withgoogle.com/datasets/groove',
      version: 'v1.0.0',
      item: 'drummer1/session3/11_afrobeat_94_beat_4-4.mid (bars 2-3)',
      license: 'CC BY 4.0',
      attribution: 'Google LLC — Groove MIDI Dataset v1.0.0 (drummer1, 94 BPM)',
      changes: 'Extracted 2-bar 4/4 segment, mapped Roland TD-11 pitches to 6 lanes, resolved closed/open hat collisions (open wins), preserved human microtiming and velocities.',
    },
  },
  {
    id: 'mgAfroCuban',
    name: 'Magenta: Afro-Cuban',
    description: 'Expressive Afro-Cuban drum groove with percussive rim accents.',
    loopBeats: 8,
    originalBpm: 128,
    drummer: 'drummer5',
    events: [[0,1,0.73],[0.331,2,0.25],[0.623,1,0.77],[0.677,0,0.35],[0.898,0,0.15],[0.935,2,0.24],[1.296,1,0.4],[1.631,1,0.53],[1.987,2,0.87],[2.319,1,0.85],[2.565,4,0.22],[2.621,2,0.25],[3.306,2,0.33],[3.592,1,0.49],[3.958,4,0.99],[3.979,0,0.29],[4.133,0,0.15],[4.344,2,0.15],[4.627,4,1],[4.646,0,0.31],[4.777,0,0.15],[4.965,2,0.21],[5.09,2,0.15],[5.304,4,0.36],[5.629,4,0.8],[5.992,2,0.74],[6.335,4,1],[6.646,2,0.35],[7,4,0.98],[7.323,2,0.32],[7.554,2,0.15],[7.65,4,0.36],[7.935,0,0.24],[7.954,4,0.33]],
    source: {
      dataset: 'Google Magenta Groove MIDI Dataset',
      url: 'https://magenta.withgoogle.com/datasets/groove',
      version: 'v1.0.0',
      item: 'drummer5/session1/18_afrocuban_128_beat_4-4.mid (bars 2-3)',
      license: 'CC BY 4.0',
      attribution: 'Google LLC — Groove MIDI Dataset v1.0.0 (drummer5, 128 BPM)',
      changes: 'Extracted 2-bar 4/4 segment, mapped Roland TD-11 pitches to 6 lanes, resolved closed/open hat collisions (open wins), preserved human microtiming and velocities.',
    },
  },
  {
    id: 'mgSamba',
    name: 'Magenta: Brazilian Samba',
    description: 'Live Brazilian samba groove with buoyant kick pattern and crisp hats.',
    loopBeats: 8,
    originalBpm: 116,
    drummer: 'drummer1',
    events: [[0,4,0.5],[0.01,0,0.28],[0.01,1,0.25],[0.267,4,0.36],[0.487,4,0.55],[0.694,0,0.15],[0.735,1,0.25],[1.031,0,0.24],[1.05,1,0.22],[1.054,4,0.49],[1.321,4,0.36],[1.546,4,0.65],[1.767,1,0.21],[1.789,0,0.2],[2.071,0,0.24],[2.075,4,0.5],[2.094,1,0.15],[2.312,4,0.46],[2.567,4,0.71],[2.806,0,0.19],[2.817,1,0.15],[3.062,4,0.46],[3.098,0,0.21],[3.325,4,0.43],[3.587,4,0.75],[3.792,0,0.23],[3.839,1,0.15],[4,4,0.5],[4.01,0,0.28],[4.01,1,0.25],[4.267,4,0.36],[4.487,4,0.55],[4.694,0,0.15],[4.735,1,0.25],[5.031,0,0.24],[5.05,1,0.22],[5.054,4,0.49],[5.321,4,0.36],[5.546,4,0.65],[5.767,1,0.21],[5.789,0,0.2],[6.071,0,0.24],[6.075,4,0.5],[6.094,1,0.15],[6.312,4,0.46],[6.567,4,0.71],[6.806,0,0.19],[6.948,1,0.72],[7.062,4,0.46],[7.098,0,0.21],[7.325,4,0.43],[7.587,4,0.75],[7.792,0,0.23],[7.839,1,0.15]],
    source: {
      dataset: 'Google Magenta Groove MIDI Dataset',
      url: 'https://magenta.withgoogle.com/datasets/groove',
      version: 'v1.0.0',
      item: 'drummer1/session1/28_latin-samba_116_beat_4-4.mid (bar 2 active groove, normalized to beat 0)',
      license: 'CC BY 4.0',
      attribution: 'Google LLC — Groove MIDI Dataset v1.0.0 (drummer1, 116 BPM)',
      changes: 'Extracted active 4/4 samba groove segment after count-in, normalized start to beat 0, mapped Roland TD-11 pitches to 6 lanes, resolved closed/open hat collisions (open wins), preserved human microtiming and velocities.',
    },
  },
  {
    id: 'mgBaiao',
    name: 'Magenta: Brazilian Baiao',
    description: 'Syncopated live baiao groove with driving Northeastern Brazilian pulse.',
    loopBeats: 8,
    originalBpm: 95,
    drummer: 'drummer1',
    events: [[0,4,0.28],[0.006,0,0.36],[0.231,4,0.17],[0.471,4,0.5],[0.721,2,0.15],[0.725,0,0.42],[0.956,4,0.26],[1.204,4,0.17],[1.448,1,0.5],[1.465,4,0.57],[1.715,2,0.18],[1.977,4,0.18],[1.994,0,0.39],[2.227,4,0.2],[2.244,1,0.48],[2.465,4,0.56],[2.729,0,0.43],[2.99,4,0.15],[3.238,4,0.15],[3.46,1,0.69],[3.475,5,0.56],[3.596,2,0.17],[3.958,4,0.43],[3.994,0,0.35],[4.004,4,0.27],[4.235,4,0.25],[4.488,4,0.57],[4.746,0,0.38],[4.971,4,0.19],[5.21,4,0.25],[5.494,4,0.58],[5.5,1,0.53],[5.531,2,0.44],[5.981,4,0.2],[6.025,0,0.38],[6.235,4,0.19],[6.467,4,0.6],[6.748,0,0.43],[6.956,4,0.19],[7.202,4,0.16],[7.408,1,0.54],[7.433,5,0.59],[7.925,0,0.29],[7.925,4,0.33]],
    source: {
      dataset: 'Google Magenta Groove MIDI Dataset',
      url: 'https://magenta.withgoogle.com/datasets/groove',
      version: 'v1.0.0',
      item: 'drummer1/session1/145_latin-brazilian-baiao_95_beat_4-4.mid (bars 2-3)',
      license: 'CC BY 4.0',
      attribution: 'Google LLC — Groove MIDI Dataset v1.0.0 (drummer1, 95 BPM)',
      changes: 'Extracted 2-bar 4/4 segment, mapped Roland TD-11 pitches to 6 lanes, resolved closed/open hat collisions (open wins), preserved human microtiming and velocities.',
    },
  },
  {
    id: 'mgSongo',
    name: 'Magenta: Latin Songo',
    description: 'Live Cuban songo groove balancing tumbling kick and rim syncopation.',
    loopBeats: 8,
    originalBpm: 112,
    drummer: 'drummer5',
    events: [[0,5,0.66],[0.24,2,0.15],[0.448,4,0.37],[0.713,2,0.15],[0.723,0,0.27],[0.965,4,0.54],[1.192,2,0.15],[1.427,0,0.27],[1.442,4,0.25],[1.679,2,0.15],[1.948,4,0.34],[2.173,1,0.64],[2.448,4,0.25],[2.65,0,0.27],[2.725,2,0.22],[2.983,4,0.46],[3.25,2,0.15],[3.45,0,0.3],[3.483,4,0.26],[3.702,1,0.57],[3.975,5,0.62],[4.196,2,0.15],[4.385,4,0.41],[4.454,4,0.28],[4.721,2,0.15],[4.762,0,0.3],[4.992,4,0.59],[5.45,4,0.15],[5.548,0,0.3],[5.731,2,0.15],[6.023,4,0.54],[6.3,1,0.69],[6.546,4,0.16],[6.758,0,0.25],[6.773,2,0.23],[6.981,4,0.31],[7.035,4,0.42],[7.275,2,0.15],[7.51,4,0.18],[7.523,0,0.26],[7.719,2,0.44]],
    source: {
      dataset: 'Google Magenta Groove MIDI Dataset',
      url: 'https://magenta.withgoogle.com/datasets/groove',
      version: 'v1.0.0',
      item: 'drummer5/session1/14_latin-brazilian-songo_112_beat_4-4.mid (bars 2-3)',
      license: 'CC BY 4.0',
      attribution: 'Google LLC — Groove MIDI Dataset v1.0.0 (drummer5, 112 BPM)',
      changes: 'Extracted 2-bar 4/4 segment, mapped Roland TD-11 pitches to 6 lanes, resolved closed/open hat collisions (open wins), preserved human microtiming and velocities.',
    },
  },
  {
    id: 'mgSecondLine',
    name: 'Magenta: New Orleans 2nd Line',
    description: 'Lively New Orleans funk street-beat groove with swaggering kicks.',
    loopBeats: 8,
    originalBpm: 84,
    drummer: 'drummer1',
    events: [[0.035,0,0.39],[0.035,3,0.34],[0.315,4,0.42],[0.498,4,0.69],[0.767,0,0.43],[0.977,2,0.76],[1.273,0,0.45],[1.748,4,1],[1.992,0,0.34],[2.267,4,0.4],[2.467,4,0.5],[2.765,0,0.41],[2.96,2,0.85],[3.435,4,0.65],[3.463,2,0.87],[3.763,4,0.25],[3.985,0,0.31],[4.188,4,0.46],[4.44,4,0.83],[4.717,0,0.43],[4.925,2,0.85],[5.217,0,0.37],[5.74,4,1],[5.96,0,0.32],[6.238,4,0.29],[6.477,4,0.43],[6.733,0,0.4],[6.944,2,0.83],[6.952,3,0.69],[7,2,0.46],[7.221,0,0.31],[7.419,4,0.69],[7.746,4,0.43],[7.844,4,0.43],[7.946,4,0.46],[7.954,0,0.42]],
    source: {
      dataset: 'Google Magenta Groove MIDI Dataset',
      url: 'https://magenta.withgoogle.com/datasets/groove',
      version: 'v1.0.0',
      item: 'drummer1/session1/82_neworleans-funk_84_beat_4-4.mid (bars 2-3)',
      license: 'CC BY 4.0',
      attribution: 'Google LLC — Groove MIDI Dataset v1.0.0 (drummer1, 84 BPM)',
      changes: 'Extracted 2-bar 4/4 segment, mapped Roland TD-11 pitches to 6 lanes, resolved closed/open hat collisions (open wins), preserved human microtiming and velocities.',
    },
  },
  {
    id: 'mgReggae',
    name: 'Magenta: Live Reggae',
    description: 'Relaxed live reggae pocket with deep space and rim accents.',
    loopBeats: 8,
    originalBpm: 78,
    drummer: 'drummer1',
    events: [[0,4,0.45],[0.506,4,0.74],[1.029,0,0.53],[1.029,1,0.4],[1.037,4,0.2],[1.519,4,0.54],[1.987,1,0.4],[2.006,4,0.28],[2.475,4,0.55],[2.783,1,0.29],[2.975,0,0.47],[2.975,4,0.34],[3.452,5,0.8],[3.456,1,0.49],[3.948,4,0.41],[4.452,4,0.55],[4.96,4,0.19],[4.965,0,0.48],[4.967,1,0.31],[5.465,4,0.65],[5.981,4,0.25],[5.985,1,0.34],[6.49,4,0.59],[6.994,0,0.46],[7.012,4,0.19],[7.485,5,0.81]],
    source: {
      dataset: 'Google Magenta Groove MIDI Dataset',
      url: 'https://magenta.withgoogle.com/datasets/groove',
      version: 'v1.0.0',
      item: 'drummer1/session1/184_reggae_78_beat_4-4.mid (bars 2-3)',
      license: 'CC BY 4.0',
      attribution: 'Google LLC — Groove MIDI Dataset v1.0.0 (drummer1, 78 BPM)',
      changes: 'Extracted 2-bar 4/4 segment, mapped Roland TD-11 pitches to 6 lanes, resolved closed/open hat collisions (open wins), preserved human microtiming and velocities.',
    },
  },
  {
    id: 'mgDisco',
    name: 'Magenta: Live Disco',
    description: 'Human-played disco beat with authentic live hi-hat lift and snap.',
    loopBeats: 8,
    originalBpm: 120,
    drummer: 'drummer1',
    events: [[0.006,0,0.46],[0.023,4,0.21],[0.49,4,0.43],[1,2,0.71],[1.004,0,0.49],[1.023,4,0.43],[1.506,4,0.6],[1.971,0,0.46],[1.973,4,0.35],[2.469,4,0.47],[2.958,0,0.49],[2.958,1,0.65],[2.979,4,0.53],[3.485,4,0.38],[3.748,4,0.37],[3.769,2,0.3],[3.965,0,0.46],[3.969,4,0.35],[4.288,2,0.15],[4.456,5,0.74],[4.919,4,0.17],[4.967,0,0.48],[4.973,2,0.61],[4.977,4,0.35],[5.46,4,0.61],[5.727,2,0.15],[5.952,0,0.46],[5.956,4,0.3],[6.256,2,0.15],[6.45,4,0.69],[6.948,0,0.54],[6.96,2,0.69],[6.973,4,0.56],[7.481,4,0.72],[7.762,2,0.15],[7.831,2,0.15]],
    source: {
      dataset: 'Google Magenta Groove MIDI Dataset',
      url: 'https://magenta.withgoogle.com/datasets/groove',
      version: 'v1.0.0',
      item: 'drummer1/session1/101_dance-disco_120_beat_4-4.mid (bars 2-3)',
      license: 'CC BY 4.0',
      attribution: 'Google LLC — Groove MIDI Dataset v1.0.0 (drummer1, 120 BPM)',
      changes: 'Extracted 2-bar 4/4 segment, mapped Roland TD-11 pitches to 6 lanes, resolved closed/open hat collisions (open wins), preserved human microtiming and velocities.',
    },
  }
];

export const MAGENTA_GROOVE_BY_ID: Readonly<Record<MagentaDrumStyleId, MagentaGrooveDef>> = Object.fromEntries(
  MAGENTA_GROOVES.map((g) => [g.id, g]),
) as Record<MagentaDrumStyleId, MagentaGrooveDef>;
