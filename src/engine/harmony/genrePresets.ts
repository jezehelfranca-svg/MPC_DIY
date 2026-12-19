/**
 * Harmony Lab: coordinated genre arrangement presets (Phase 5).
 * Coordinates voicing, chord comping rhythm, arp, bass, drums, swing, and drum kit
 * WITHOUT automatically overwriting user tempo (BPM) or chord progression.
 */
import type { BassStyle } from './bassline';
import type { ChordRhythmId } from './chordRhythms';
import type { DrumStyleId } from './drums';
import { isMagentaDrumStyle } from './drums';
import type { DrumInstrumentId, PartId } from './types';
import type { VoicingStyle } from './voicing';

export interface GenrePreset {
  id: string;
  name: string;
  family: string;
  description: string;
  /** Optional suggested tempo shown for manual user opt-in; never applied automatically. */
  suggestedBpm: number;
  voicingStyle: VoicingStyle;
  chordRhythmId: ChordRhythmId;
  arpPatternId: string;
  bassStyle: BassStyle;
  drumStyle: DrumStyleId;
  drumKit: DrumInstrumentId;
  swing: number;
}

export const GENRE_PRESETS: readonly GenrePreset[] = [
  {
    id: 'cityPopFunk',
    name: 'City Pop / Funk',
    family: 'Funk & Disco',
    description: 'Crisp 16th guitar/keys chanks, 2-bar pickup bass and four-on-the-floor Tokyo disco groove.',
    suggestedBpm: 116,
    voicingStyle: 'drop2',
    chordRhythmId: 'cityPopChanks',
    arpPatternId: 'junoTurnaround',
    bassStyle: 'cityPopPickup',
    drumStyle: 'cityPopDisco',
    drumKit: 'kitHouse',
    swing: 0.08,
  },
  {
    id: 'classicHouse',
    name: 'Classic House',
    family: 'House & Techno',
    description: 'Gated piano-house stabs, pumping off-beat sub bass and 909 four-on-the-floor.',
    suggestedBpm: 124,
    voicingStyle: 'spread',
    chordRhythmId: 'gatedHouseKeys',
    arpPatternId: 'housePianoPump',
    bassStyle: 'houseOffbeat',
    drumStyle: 'fourOnFloor',
    drumKit: 'kitHouse',
    swing: 0.12,
  },
  {
    id: 'neoSoulPocket',
    name: 'Neo-Soul Pocket',
    family: 'Hip-Hop & R&B',
    description: 'Rootless lush voicings, warm push comping, 2-bar melodic bass and Magenta live soul pocket.',
    suggestedBpm: 86,
    voicingStyle: 'rootless',
    chordRhythmId: 'neoSoulPush',
    arpPatternId: 'neoSoulRoll',
    bassStyle: 'neoSoulPocket',
    drumStyle: 'mgSoulPocket',
    drumKit: 'kitLofi',
    swing: 0.22,
  },
  {
    id: 'jazzQuartet',
    name: 'Jazz Quartet',
    family: 'Jazz & Swing',
    description: 'Charleston comping over rootless voicings, walking bass and Magenta live jazz swing.',
    suggestedBpm: 128,
    voicingStyle: 'rootless',
    chordRhythmId: 'charlestonComp',
    arpPatternId: 'albertiBass',
    bassStyle: 'walking',
    drumStyle: 'mgJazzSwing',
    drumKit: 'kitJazzBrush',
    swing: 0.3,
  },
  {
    id: 'bossaNova',
    name: 'Bossa Nova',
    family: 'Latin & Brazilian',
    description: '2-bar bossa piano comping, dotted-quarter two-feel bass and Brazilian surdo clave groove.',
    suggestedBpm: 122,
    voicingStyle: 'drop2',
    chordRhythmId: 'bossaComp',
    arpPatternId: 'bossaComp',
    bassStyle: 'bossaTwoFeel',
    drumStyle: 'bossaNova',
    drumKit: 'kitAcoustic',
    swing: 0,
  },
  {
    id: 'dubReggae',
    name: 'Dub / Reggae',
    family: 'Reggae & Dub',
    description: 'Tight off-beat dub skank chords, spacious one-drop sub bass and roots one-drop drums.',
    suggestedBpm: 78,
    voicingStyle: 'close',
    chordRhythmId: 'dubSkank',
    arpPatternId: 'reggaeSkank',
    bassStyle: 'reggaeOneDrop',
    drumStyle: 'reggaeOneDrop',
    drumKit: 'kitBoomBap',
    swing: 0.14,
  },
  {
    id: 'boomBap90s',
    name: 'Boom Bap 90s',
    family: 'Hip-Hop & R&B',
    description: 'Sampled-stab push comping, syncopated dusty bass and MPC boom-bap swing.',
    suggestedBpm: 92,
    voicingStyle: 'drop2',
    chordRhythmId: 'neoSoulPush',
    arpPatternId: 'lofiTapeFlutter',
    bassStyle: 'boomBapSync',
    drumStyle: 'boomBap',
    drumKit: 'kitBoomBap',
    swing: 0.28,
  },
  {
    id: 'ukGarage2Step',
    name: 'UK 2-Step Garage',
    family: 'UK & Bass',
    description: 'WaivOps club skip stabs, skipping 2-step sub bass and 2-bar UKG shuffled groove.',
    suggestedBpm: 132,
    voicingStyle: 'close',
    chordRhythmId: 'waivElectroShuffle',
    arpPatternId: 'ukGarageSkip',
    bassStyle: 'ukgTwoStep',
    drumStyle: 'ukGarage2Bar',
    drumKit: 'kitHouse',
    swing: 0.34,
  },
  {
    id: 'dnbRoller',
    name: 'DnB Liquid Roller',
    family: 'UK & Bass',
    description: 'Open voicings, WaivOps gated chords, 2-bar broken sub bass and fast two-step break.',
    suggestedBpm: 172,
    voicingStyle: 'open',
    chordRhythmId: 'waivTranceGate',
    arpPatternId: 'risingTide',
    bassStyle: 'dnbBrokenSub',
    drumStyle: 'dnbTwoStep',
    drumKit: 'kitDnbBreak',
    swing: 0,
  },
  {
    id: 'afrobeatsBounce',
    name: 'Afrobeats Bounce',
    family: 'Afro & Latin',
    description: 'WaivOps syncopated afro stabs, 3-3-2 interlocking bass and Magenta live afrobeat drums.',
    suggestedBpm: 106,
    voicingStyle: 'close',
    chordRhythmId: 'waivTresilloStabs',
    arpPatternId: 'afrobeatLog',
    bassStyle: 'afrobeatInterlock',
    drumStyle: 'mgAfrobeat',
    drumKit: 'kitAfroPerc',
    swing: 0.1,
  },
  {
    id: 'trapNightShift',
    name: 'Trap Night Shift',
    family: 'Hip-Hop & R&B',
    description: 'Sustained atmospheric pads, 2-bar gliding 808 sub, dark bell arp and half-time trap drums.',
    suggestedBpm: 140,
    voicingStyle: 'spread',
    chordRhythmId: 'sustain',
    arpPatternId: 'darkTrapBell',
    bassStyle: 'trapGlideSub',
    drumStyle: 'trap',
    drumKit: 'kitTrapSub',
    swing: 0,
  },
  {
    id: 'progressiveEdm',
    name: 'Progressive EDM',
    family: 'House & Techno',
    description: 'WaivOps progressive bounce chords, deep rolling bass and driving 4/4 techno kit.',
    suggestedBpm: 126,
    voicingStyle: 'spread',
    chordRhythmId: 'waivProgBounce',
    arpPatternId: 'trancePulse',
    bassStyle: 'deepHouseRoller',
    drumStyle: 'drivingTechno',
    drumKit: 'kitTechno',
    swing: 0,
  },
  {
    id: 'fretlessJungle',
    name: 'Fretless Jungle',
    family: 'Bass & UK',
    description: 'Fast Amen breakbeats paired with rootless jazz push chords and syncopated broken sub bass.',
    suggestedBpm: 173,
    voicingStyle: 'rootless',
    chordRhythmId: 'neoSoulPush',
    arpPatternId: 'risingTide',
    bassStyle: 'dnbBrokenSub',
    drumStyle: 'amenJungle',
    drumKit: 'kitDnbBreak',
    swing: 0.14,
  },
  {
    id: 'jacoGarage',
    name: 'Jaco Garage',
    family: 'Jazz & Fusion',
    description: '2-bar UK garage shuffle with Charleston fusion comping, swung skips, and slap-syncopated bass.',
    suggestedBpm: 132,
    voicingStyle: 'rootless',
    chordRhythmId: 'charlestonComp',
    arpPatternId: 'ukGarageSkip',
    bassStyle: 'slapSyncopation',
    drumStyle: 'ukGarage2Bar',
    drumKit: 'kitHouse',
    swing: 0.2,
  },
  {
    id: 'neoSoul106',
    name: 'Neo-Soul 106',
    family: 'Hip-Hop & R&B',
    description: 'Slow-motion 106 BPM bounce with rootless push voicings, melodic pocket bass, and ghosted snares.',
    suggestedBpm: 106,
    voicingStyle: 'rootless',
    chordRhythmId: 'neoSoulPush',
    arpPatternId: 'neoSoulRoll',
    bassStyle: 'neoSoulPocket',
    drumStyle: 'neoSoul',
    drumKit: 'kitLofi',
    swing: 0.18,
  },
  {
    id: 'lofiRhodes84',
    name: 'Lo-Fi Rhodes 84',
    family: 'Hip-Hop & R&B',
    description: 'Warm spread A Dorian voicings over dusty chillhop drums, relaxed swing, and tape-flutter arps.',
    suggestedBpm: 84,
    voicingStyle: 'spread',
    chordRhythmId: 'sustain',
    arpPatternId: 'lofiTapeFlutter',
    bassStyle: 'neoSoulPocket',
    drumStyle: 'lofiChill',
    drumKit: 'kitLofi',
    swing: 0.16,
  },
  {
    id: 'vocalChopKit',
    name: 'Vocal Chop Kit',
    family: 'Hip-Hop & R&B',
    description: 'Wide sustained pad space, future-bass flutter arp, syncopated 808 sub, and crisp half-time bounce built for sliced Bank C vocal chops.',
    suggestedBpm: 112,
    voicingStyle: 'spread',
    chordRhythmId: 'sustain',
    arpPatternId: 'futureBassFlutter',
    bassStyle: 'syncopated808',
    drumStyle: 'futureBass',
    drumKit: 'kitMpc808',
    swing: 0.14,
  },
];

const PRESET_BY_ID = new Map<string, GenrePreset>(GENRE_PRESETS.map((p) => [p.id, p]));

export function getGenrePreset(id: string): GenrePreset | undefined {
  return PRESET_BY_ID.get(id);
}

export interface ArrangementState {
  voicingStyle: VoicingStyle;
  chordRhythmId: ChordRhythmId;
  arpPatternId: string;
  bassStyle: BassStyle;
  drumStyle: DrumStyleId;
  drumFills: boolean;
  drumKit: DrumInstrumentId;
  swing: number;
}

export type PartLocks = Record<PartId, boolean>;

/**
 * Applies a coordinated genre preset onto the current arrangement state while respecting
 * independent part locks. Never alters tempo or chord progression.
 */
export function applyGenrePreset(
  current: ArrangementState,
  preset: GenrePreset,
  locks: Partial<PartLocks> = {},
): ArrangementState {
  const next = { ...current };
  if (!locks.chords) {
    next.voicingStyle = preset.voicingStyle;
    next.chordRhythmId = preset.chordRhythmId;
  }
  if (!locks.arp) {
    next.arpPatternId = preset.arpPatternId;
  }
  if (!locks.bass) {
    next.bassStyle = preset.bassStyle;
  }
  if (!locks.drums) {
    next.drumStyle = preset.drumStyle;
    next.drumFills = !isMagentaDrumStyle(preset.drumStyle);
    next.drumKit = preset.drumKit;
  }
  if (!locks.arp && !locks.drums) {
    next.swing = preset.swing;
  }
  return next;
}

/** Returns which parts currently diverge from the selected genre preset. */
export function getPresetOverriddenParts(current: ArrangementState, preset: GenrePreset): PartId[] {
  const overridden: PartId[] = [];
  if (current.voicingStyle !== preset.voicingStyle || current.chordRhythmId !== preset.chordRhythmId) {
    overridden.push('chords');
  }
  if (current.arpPatternId !== preset.arpPatternId) {
    overridden.push('arp');
  }
  if (current.bassStyle !== preset.bassStyle) {
    overridden.push('bass');
  }
  if (current.drumStyle !== preset.drumStyle) {
    overridden.push('drums');
  }
  return overridden;
}
