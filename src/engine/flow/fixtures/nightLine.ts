/**
 * Night Line reference composition & explicit scene grouping map (PR 01 / Section 3).
 *
 * - 11 unique 4-bar (64-step) sequences at 96 BPM
 * - 16 Song blocks spanning 64 bars (1,024 sixteenth-note steps = 160.0s before tails)
 * - 7 explicit reusable Scenes: Intro (4B), Verse (8B), Lift (4B), Chorus (8B),
 *   Bridge (8B), Final Chorus (8B), Outro (4B)
 * - Branching Flow graph with counted Chorus -> Verse return (limit 1 by default),
 *   default exit -> Bridge, alternate exit -> Final Chorus (skip bridge), Outro -> End.
 */
import { DEFAULT_PATCH } from '../../patchDesigner';
import {
  createDefaultPadConfigs,
  type ChordStepEvent,
  type PadAccentColor,
  type PianoRollNote,
  type SequencePattern,
  type SequenceTrack,
  type SongBlock,
} from '../../sequencerLogic';
import type { ProjectSnapshot } from '../../projectStore';
import {
  FLOW_END_TARGET,
  type FlowArrangement,
  type FlowGraphNode,
  type FlowScene,
  type FlowTransition,
} from '../model';

export const NIGHT_LINE_BPM = 96;
export const NIGHT_LINE_SWING = 54;

/** Explicit scene grouping map over the 16 blocks of Night Line (0-based block indices). */
export const NIGHT_LINE_SCENE_GROUPING: readonly {
  sceneId: string;
  name: string;
  color: PadAccentColor;
  blockIndices: readonly number[];
  bars: number;
}[] = [
  { sceneId: 'scene-intro', name: 'Intro', color: 'violet', blockIndices: [0], bars: 4 },
  { sceneId: 'scene-verse', name: 'Verse', color: 'sky', blockIndices: [1, 2], bars: 8 },
  { sceneId: 'scene-lift', name: 'Lift', color: 'amber', blockIndices: [3], bars: 4 },
  { sceneId: 'scene-chorus', name: 'Chorus', color: 'rose', blockIndices: [4, 5], bars: 8 },
  { sceneId: 'scene-bridge', name: 'Bridge', color: 'emerald', blockIndices: [11, 12], bars: 8 },
  { sceneId: 'scene-final-chorus', name: 'Final Chorus', color: 'rose', blockIndices: [13, 14], bars: 8 },
  { sceneId: 'scene-outro', name: 'Outro', color: 'violet', blockIndices: [15], bars: 4 },
];

function tileBar(bar16: number[], bars = 4): number[] {
  const out: number[] = [];
  for (let b = 0; b < bars; b++) out.push(...bar16);
  return out;
}

function makePadTrack(
  id: string,
  label: string,
  padId: string,
  color: PadAccentColor,
  bar16: number[],
  bar4Override?: number[]
): SequenceTrack {
  const steps = tileBar(bar16, 4);
  if (bar4Override && bar4Override.length === 16) {
    for (let i = 0; i < 16; i++) steps[48 + i] = bar4Override[i];
  }
  return { id, label, type: 'pad', padId, color, muted: false, steps };
}

function makeChordProgTrack(
  id: string,
  chordsByBar: readonly [ChordStepEvent, ChordStepEvent, ChordStepEvent, ChordStepEvent],
  vel = 0.78
): SequenceTrack {
  const steps = Array<number>(64).fill(0);
  const stepChords = Array<ChordStepEvent | null>(64).fill(null);
  const stepGates = Array<number | null>(64).fill(null);
  for (let b = 0; b < 4; b++) {
    const idx = b * 16;
    steps[idx] = vel;
    stepChords[idx] = { ...chordsByBar[b], notes: chordsByBar[b].notes.slice() };
    stepGates[idx] = 16;
  }
  return {
    id,
    label: 'Keys Chords',
    type: 'chordProg',
    color: 'violet',
    muted: false,
    steps,
    stepChords,
    stepGates,
  };
}

function makeArpNotes(pitchesByBar: readonly number[][], stepInterval = 4, vel = 0.72): PianoRollNote[] {
  const notes: PianoRollNote[] = [];
  let n = 0;
  for (let b = 0; b < 4; b++) {
    const pool = pitchesByBar[b];
    for (let s = 0; s < 16; s += stepInterval) {
      const midi = pool[Math.floor(s / stepInterval) % pool.length];
      notes.push({
        id: `nl-pn-${b}-${s}-${n++}`,
        midi,
        step: b * 16 + s,
        durationSteps: Math.max(1, stepInterval - 1),
        velocity: vel,
      });
    }
  }
  return notes;
}

const CH_AM9: ChordStepEvent = { symbol: 'Am9', notes: ['A2', 'C3', 'E3', 'G3', 'B3'], padIndex: 0 };
const CH_FMAJ7: ChordStepEvent = { symbol: 'Fmaj7', notes: ['F2', 'A2', 'C3', 'E3', 'G3'], padIndex: 1 };
const CH_CMAJ9: ChordStepEvent = { symbol: 'Cmaj9', notes: ['C3', 'E3', 'G3', 'B3', 'D4'], padIndex: 2 };
const CH_G6: ChordStepEvent = { symbol: 'G6', notes: ['G2', 'B2', 'D3', 'E3', 'G3'], padIndex: 3 };
const CH_DM9: ChordStepEvent = { symbol: 'Dm9', notes: ['D3', 'F3', 'A3', 'C4', 'E4'], padIndex: 4 };
const CH_EM7: ChordStepEvent = { symbol: 'Em7', notes: ['E2', 'G2', 'B2', 'D3', 'G3'], padIndex: 5 };

const KICK_FOUR = [1, 0, 0, 0, 0, 0, 0, 0.78, 0, 0, 0.92, 0, 0, 0, 0.65, 0];
const KICK_CHORUS = [1, 0, 0, 0, 0, 0, 0.75, 0, 0.96, 0, 0, 0.65, 0, 0, 0.84, 0];
const KICK_HALF = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.72, 0, 0, 0, 0, 0];
const SNARE_BACK = [0, 0, 0, 0, 0.92, 0, 0, 0, 0, 0, 0, 0, 0.95, 0, 0, 0];
const SNARE_FILL = [0, 0, 0, 0, 0.92, 0, 0, 0, 0, 0, 0, 0.5, 0.95, 0, 0.78, 0.85];
const SNARE_HALF = [0, 0, 0, 0, 0, 0, 0, 0, 0.9, 0, 0, 0, 0, 0, 0, 0];
const HAT_GROOVE = [0.78, 0, 0.62, 0, 0.8, 0, 0.65, 0.42, 0.78, 0, 0.64, 0, 0.82, 0, 0.66, 0.45];
const HAT_16TH = [0.8, 0.42, 0.7, 0.4, 0.85, 0.42, 0.72, 0.45, 0.8, 0.4, 0.72, 0.42, 0.85, 0.45, 0.75, 0.5];
const CLAP_LIFT = [0, 0, 0, 0, 0.85, 0, 0, 0, 0, 0, 0, 0, 0.88, 0, 0.65, 0.72];
const CRASH_DOWN = [0.82, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const EMPTY_BAR = Array<number>(16).fill(0);

export function createNightLineSequences(): SequencePattern[] {
  const base = { bpm: NIGHT_LINE_BPM, swing: NIGHT_LINE_SWING, stepsCount: 64 };
  return [
    {
      ...base,
      id: 'nl-intro',
      name: 'Intro · Keys & Arp',
      tracks: [
        makeChordProgTrack('nl-intro-ch', [CH_AM9, CH_FMAJ7, CH_CMAJ9, CH_G6], 0.72),
        makePadTrack('nl-intro-hat', 'A05 Closed Hat', 'A05', 'sky', EMPTY_BAR, HAT_GROOVE),
      ],
      pianoRollNotes: makeArpNotes(
        [
          [57, 60, 64, 67],
          [53, 57, 60, 64],
          [60, 64, 67, 71],
          [55, 59, 62, 67],
        ],
        4,
        0.68
      ),
      pianoRollTarget: 'synth',
    },
    {
      ...base,
      id: 'nl-verse-a',
      name: 'Verse A · Groove',
      tracks: [
        makePadTrack('nl-va-k', 'A01 808 Kick', 'A01', 'rose', KICK_FOUR),
        makePadTrack('nl-va-s', 'A03 Crisp Snare', 'A03', 'amber', SNARE_BACK),
        makePadTrack('nl-va-h', 'A05 Closed Hat', 'A05', 'sky', HAT_GROOVE),
        makeChordProgTrack('nl-va-ch', [CH_AM9, CH_FMAJ7, CH_CMAJ9, CH_G6], 0.76),
      ],
      pianoRollNotes: makeArpNotes([[45, 52], [41, 48], [48, 55], [43, 50]], 8, 0.74),
      pianoRollTarget: 'synth',
    },
    {
      ...base,
      id: 'nl-verse-b',
      name: 'Verse B · Fill',
      tracks: [
        makePadTrack('nl-vb-k', 'A01 808 Kick', 'A01', 'rose', KICK_FOUR),
        makePadTrack('nl-vb-s', 'A03 Crisp Snare', 'A03', 'amber', SNARE_BACK, SNARE_FILL),
        makePadTrack('nl-vb-h', 'A05 Closed Hat', 'A05', 'sky', HAT_GROOVE),
        makeChordProgTrack('nl-vb-ch', [CH_AM9, CH_FMAJ7, CH_DM9, CH_EM7], 0.78),
      ],
      pianoRollNotes: makeArpNotes([[45, 57, 52], [41, 53, 48], [50, 57, 53], [40, 52, 47]], 4, 0.76),
      pianoRollTarget: 'synth',
    },
    {
      ...base,
      id: 'nl-lift',
      name: 'Lift · Build',
      tracks: [
        makePadTrack('nl-lf-k', 'A01 808 Kick', 'A01', 'rose', KICK_FOUR, [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 1, 1, 1, 0]),
        makePadTrack('nl-lf-c', 'A04 Vintage Clap', 'A04', 'amber', CLAP_LIFT),
        makePadTrack('nl-lf-h', 'A05 Closed Hat', 'A05', 'sky', HAT_16TH),
        makeChordProgTrack('nl-lf-ch', [CH_FMAJ7, CH_G6, CH_DM9, CH_G6], 0.82),
      ],
      pianoRollNotes: makeArpNotes([[60, 64, 67, 72], [62, 67, 71, 74], [62, 65, 69, 72], [67, 71, 74, 79]], 2, 0.72),
      pianoRollTarget: 'synth',
    },
    {
      ...base,
      id: 'nl-chorus-a',
      name: 'Chorus A · Hook',
      tracks: [
        makePadTrack('nl-ca-k', 'A01 808 Kick', 'A01', 'rose', KICK_CHORUS),
        makePadTrack('nl-ca-s', 'A03 Crisp Snare', 'A03', 'amber', SNARE_BACK),
        makePadTrack('nl-ca-h', 'A05 Closed Hat', 'A05', 'sky', HAT_16TH),
        makePadTrack('nl-ca-cr', 'A12 Crash', 'A12', 'sky', EMPTY_BAR, EMPTY_BAR),
        makeChordProgTrack('nl-ca-ch', [CH_FMAJ7, CH_CMAJ9, CH_G6, CH_AM9], 0.86),
      ],
      pianoRollNotes: makeArpNotes([[65, 69, 72, 76], [64, 67, 71, 74], [62, 67, 71, 74], [60, 64, 67, 72]], 4, 0.8),
      pianoRollTarget: 'synth',
    },
    {
      ...base,
      id: 'nl-chorus-b',
      name: 'Chorus B · Turnaround',
      tracks: [
        makePadTrack('nl-cb-k', 'A01 808 Kick', 'A01', 'rose', KICK_CHORUS),
        makePadTrack('nl-cb-s', 'A03 Crisp Snare', 'A03', 'amber', SNARE_BACK, SNARE_FILL),
        makePadTrack('nl-cb-h', 'A05 Closed Hat', 'A05', 'sky', HAT_16TH),
        makeChordProgTrack('nl-cb-ch', [CH_FMAJ7, CH_CMAJ9, CH_DM9, CH_G6], 0.88),
      ],
      pianoRollNotes: makeArpNotes([[69, 72, 76, 77], [67, 71, 72, 76], [65, 69, 72, 74], [67, 71, 74, 76]], 4, 0.82),
      pianoRollTarget: 'synth',
    },
    {
      ...base,
      id: 'nl-bridge-a',
      name: 'Bridge A · Half-Time',
      tracks: [
        makePadTrack('nl-ba-k', 'A01 808 Kick', 'A01', 'rose', KICK_HALF),
        makePadTrack('nl-ba-s', 'A03 Crisp Snare', 'A03', 'amber', SNARE_HALF),
        makeChordProgTrack('nl-ba-ch', [CH_DM9, CH_AM9, CH_FMAJ7, CH_EM7], 0.78),
      ],
      pianoRollNotes: makeArpNotes([[50, 57], [45, 52], [41, 48], [40, 47]], 8, 0.7),
      pianoRollTarget: 'synth',
    },
    {
      ...base,
      id: 'nl-bridge-b',
      name: 'Bridge B · Swell',
      tracks: [
        makePadTrack('nl-bb-k', 'A01 808 Kick', 'A01', 'rose', KICK_HALF, KICK_FOUR),
        makePadTrack('nl-bb-s', 'A03 Crisp Snare', 'A03', 'amber', SNARE_HALF, SNARE_FILL),
        makePadTrack('nl-bb-h', 'A05 Closed Hat', 'A05', 'sky', EMPTY_BAR, HAT_GROOVE),
        makeChordProgTrack('nl-bb-ch', [CH_DM9, CH_FMAJ7, CH_G6, CH_G6], 0.82),
      ],
      pianoRollNotes: makeArpNotes([[57, 62, 65], [60, 65, 69], [62, 67, 71], [67, 71, 74, 79]], 4, 0.75),
      pianoRollTarget: 'synth',
    },
    {
      ...base,
      id: 'nl-final-a',
      name: 'Final Chorus A · Full',
      tracks: [
        makePadTrack('nl-fa-k', 'A01 808 Kick', 'A01', 'rose', KICK_CHORUS),
        makePadTrack('nl-fa-s', 'A03 Crisp Snare', 'A03', 'amber', SNARE_BACK),
        makePadTrack('nl-fa-c', 'A04 Vintage Clap', 'A04', 'amber', CLAP_LIFT),
        makePadTrack('nl-fa-h', 'A05 Closed Hat', 'A05', 'sky', HAT_16TH),
        {
          id: 'nl-fa-cr',
          label: 'A12 Crash',
          type: 'pad',
          padId: 'A12',
          color: 'sky',
          muted: false,
          steps: [...CRASH_DOWN, ...EMPTY_BAR, ...EMPTY_BAR, ...EMPTY_BAR],
        },
        makeChordProgTrack('nl-fa-ch', [CH_FMAJ7, CH_CMAJ9, CH_G6, CH_AM9], 0.92),
      ],
      pianoRollNotes: makeArpNotes([[72, 76, 77, 81], [71, 72, 76, 79], [67, 71, 74, 79], [69, 72, 76, 81]], 2, 0.84),
      pianoRollTarget: 'synth',
    },
    {
      ...base,
      id: 'nl-final-b',
      name: 'Final Chorus B · Climax',
      tracks: [
        makePadTrack('nl-fb-k', 'A01 808 Kick', 'A01', 'rose', KICK_CHORUS),
        makePadTrack('nl-fb-s', 'A03 Crisp Snare', 'A03', 'amber', SNARE_BACK, SNARE_FILL),
        makePadTrack('nl-fb-c', 'A04 Vintage Clap', 'A04', 'amber', CLAP_LIFT),
        makePadTrack('nl-fb-h', 'A05 Closed Hat', 'A05', 'sky', HAT_16TH),
        makeChordProgTrack('nl-fb-ch', [CH_FMAJ7, CH_CMAJ9, CH_DM9, CH_G6], 0.92),
      ],
      pianoRollNotes: makeArpNotes([[77, 76, 72, 69], [76, 74, 72, 67], [74, 72, 69, 65], [79, 74, 71, 67]], 2, 0.86),
      pianoRollTarget: 'synth',
    },
    {
      ...base,
      id: 'nl-outro',
      name: 'Outro · Resolve',
      tracks: [
        makePadTrack('nl-out-k', 'A01 808 Kick', 'A01', 'rose', KICK_HALF, EMPTY_BAR),
        makeChordProgTrack('nl-out-ch', [CH_FMAJ7, CH_G6, CH_AM9, CH_AM9], 0.68),
      ],
      pianoRollNotes: makeArpNotes([[65, 60], [67, 62], [64, 57], [57, 64]], 8, 0.62),
      pianoRollTarget: 'synth',
    },
  ];
}

/** Canonical 16-block linear Night Line arrangement (64 bars = 1,024 16th steps @ 96 BPM). */
export function createNightLineSongBlocks(): SongBlock[] {
  return [
    { id: 'nl-blk-01', seqId: 'nl-intro', repeats: 1 },
    { id: 'nl-blk-02', seqId: 'nl-verse-a', repeats: 1 },
    { id: 'nl-blk-03', seqId: 'nl-verse-b', repeats: 1 },
    { id: 'nl-blk-04', seqId: 'nl-lift', repeats: 1 },
    { id: 'nl-blk-05', seqId: 'nl-chorus-a', repeats: 1 },
    { id: 'nl-blk-06', seqId: 'nl-chorus-b', repeats: 1 },
    { id: 'nl-blk-07', seqId: 'nl-verse-a', repeats: 1 },
    { id: 'nl-blk-08', seqId: 'nl-verse-b', repeats: 1 },
    { id: 'nl-blk-09', seqId: 'nl-lift', repeats: 1 },
    { id: 'nl-blk-10', seqId: 'nl-chorus-a', repeats: 1 },
    { id: 'nl-blk-11', seqId: 'nl-chorus-b', repeats: 1 },
    { id: 'nl-blk-12', seqId: 'nl-bridge-a', repeats: 1 },
    { id: 'nl-blk-13', seqId: 'nl-bridge-b', repeats: 1 },
    { id: 'nl-blk-14', seqId: 'nl-final-a', repeats: 1 },
    { id: 'nl-blk-15', seqId: 'nl-final-b', repeats: 1 },
    { id: 'nl-blk-16', seqId: 'nl-outro', repeats: 1 },
  ];
}

/**
 * Branching FlowArrangement for Night Line matching Section 3's Mermaid diagram:
 * Intro -> Verse -> Lift -> Chorus -> [First pass -> Verse; Second pass -> Bridge; Skip bridge -> Final Chorus] -> Bridge -> Final Chorus -> Outro -> End
 */
export function createNightLineFlowArrangement(options?: {
  chorusReturnLimit?: number;
  useAlternateExits?: boolean;
}): FlowArrangement {
  const blocks = createNightLineSongBlocks();
  const returnLimit = options?.chorusReturnLimit ?? 1;

  const scenes: FlowScene[] = NIGHT_LINE_SCENE_GROUPING.map((g) => ({
    id: g.sceneId,
    name: g.name,
    color: g.color,
    blocks: g.blockIndices.map((idx) => ({ ...blocks[idx] })),
  }));

  const nodes: FlowGraphNode[] = [
    { id: 'node-intro', sceneId: 'scene-intro', label: 'Intro', localRepeats: 1, x: 40, y: 40 },
    { id: 'node-verse', sceneId: 'scene-verse', label: 'Verse', localRepeats: 1, x: 280, y: 40 },
    { id: 'node-lift', sceneId: 'scene-lift', label: 'Lift', localRepeats: 1, x: 520, y: 40 },
    { id: 'node-chorus', sceneId: 'scene-chorus', label: 'Chorus', localRepeats: 1, x: 760, y: 40 },
    { id: 'node-bridge', sceneId: 'scene-bridge', label: 'Bridge', localRepeats: 1, x: 280, y: 210 },
    { id: 'node-final-chorus', sceneId: 'scene-final-chorus', label: 'Final Chorus', localRepeats: 1, x: 520, y: 210 },
    { id: 'node-outro', sceneId: 'scene-outro', label: 'Outro', localRepeats: 1, x: 760, y: 210 },
  ];

  const transitions: FlowTransition[] = [
    { id: 'tr-intro-verse', sourceNodeId: 'node-intro', targetNodeId: 'node-verse', rule: 'default', priority: 1 },
    { id: 'tr-verse-lift', sourceNodeId: 'node-verse', targetNodeId: 'node-lift', rule: 'default', priority: 1 },
    { id: 'tr-lift-chorus', sourceNodeId: 'node-lift', targetNodeId: 'node-chorus', rule: 'default', priority: 1 },
    {
      id: 'tr-chorus-return-verse',
      sourceNodeId: 'node-chorus',
      targetNodeId: 'node-verse',
      rule: 'countedReturn',
      limit: returnLimit,
      priority: 1,
      label: returnLimit === 1 ? 'First pass' : `First ${returnLimit} passes`,
    },
    {
      id: 'tr-chorus-bridge',
      sourceNodeId: 'node-chorus',
      targetNodeId: 'node-bridge',
      rule: 'default',
      priority: 2,
      label: 'Second pass',
    },
    {
      id: 'tr-chorus-skip-bridge',
      sourceNodeId: 'node-chorus',
      targetNodeId: 'node-final-chorus',
      rule: 'alternate',
      priority: 1,
      label: 'Skip bridge',
    },
    { id: 'tr-bridge-final', sourceNodeId: 'node-bridge', targetNodeId: 'node-final-chorus', rule: 'default', priority: 1 },
    { id: 'tr-final-outro', sourceNodeId: 'node-final-chorus', targetNodeId: 'node-outro', rule: 'default', priority: 1 },
    { id: 'tr-outro-end', sourceNodeId: 'node-outro', targetNodeId: FLOW_END_TARGET, rule: 'default', priority: 1, label: 'End' },
  ];

  return {
    enabled: true,
    startNodeId: 'node-intro',
    scenes,
    nodes,
    transitions,
    useAlternateExits: options?.useAlternateExits ?? false,
    bankBSlots: [
      'scene-intro',
      'scene-verse',
      'scene-lift',
      'scene-chorus',
      'scene-bridge',
      'scene-final-chorus',
      'scene-outro',
    ],
  };
}

/** Complete Night Line project snapshot ready to load or serialize. */
export function createNightLineProjectSnapshot(options?: {
  includeFlow?: boolean;
}): ProjectSnapshot {
  const sequences = createNightLineSequences();
  const songBlocks = createNightLineSongBlocks();
  return {
    name: 'Night Line',
    padBanks: createDefaultPadConfigs(),
    sequences,
    activeSequenceId: sequences[0].id,
    songBlocks,
    liveLayers: [],
    patch: JSON.parse(JSON.stringify(DEFAULT_PATCH)),
    mixer: {
      drumVolume: 0.92,
      synthVolume: 0.85,
      masterVolume: 0.92,
      drumMuted: false,
      synthMuted: false,
    },
    ...(options?.includeFlow !== false ? { flowArrangement: createNightLineFlowArrangement() } : {}),
  };
}
