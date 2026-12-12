/**
 * Full 9-Section Song Template & Demo Generator.
 *
 * Pre-generates a complete, editable 9-section arrangement:
 *   Intro → Verse 1 → Pre-Chorus → Chorus → Verse 2 → Bridge → Pre-Chorus → Chorus → Outro
 *
 * Respects the user's chosen key, scale, genre/style, BPM, and optional custom chord tokens,
 * producing:
 *   - 7 reusable 4-bar SequencePatterns (with drum pad tracks, chordProg track, pianoRollNotes, and native HarmonyNoteClips)
 *   - 7 FlowScenes (mapped 1-to-1 to Bank B performance pads 1..7)
 *   - 9 FlowGraphNodes wired in exact song order (56 bars = 107,520 ticks @ 480 PPQ)
 *   - 9 linear SongBlocks for classic Song Mode / Playlist
 *   - Ready-to-edit 4-track Multitrack TimelineSession (Chords, Arp & Lead, Bass, Drums) with 9 section markers
 *   - Starter automation lanes for Intro/Bridge dynamics
 */
import { midiNumberToNoteName } from '../musicTheory';
import { DEFAULT_PATCH, PRESET_PATCHES, type SynthPatch } from '../patchDesigner';
import {
  createDefaultPadConfigs,
  type ChordStepEvent,
  type PadAccentColor,
  type SequencePattern,
  type SequenceTrack,
  type SongBlock,
} from '../sequencerLogic';
import type { ProjectSnapshot } from '../projectStore';
import {
  compileFlowPlan,
  FLOW_END_TARGET,
  type FlowArrangement,
  type FlowGraphNode,
  type FlowScene,
  type FlowTransition,
} from '../flow';
import { createTimelineFromSpans, type TimelineSession } from '../timeline';
import { recordAutomationPoint, type AutomationLane } from '../automation';
import { generateArp, getArpPattern } from './arpeggiator';
import { generateBass, type BassStyle } from './bassline';
import { generateChordEvents, type ChordRhythmId } from './chordRhythms';
import { generateDrums, type DrumStyleId } from './drums';
import { GENRE_PRESETS, getGenrePreset, type GenrePreset } from './genrePresets';
import { getStyle, resolveToken } from './progressions';
import { buildSequenceFromHarmonyClips, type HarmonyNoteClip, type HarmonySceneMetadata } from './sceneBridge';
import { keyPrefersFlats, pitchName, type ChordExtension } from './theory';
import type { InstrumentId, PartId } from './types';
import { voiceProgression, type VoicingStyle } from './voicing';

export const FULL_SONG_SECTION_ORDER = [
  'Intro',
  'Verse 1',
  'Pre-Chorus',
  'Chorus',
  'Verse 2',
  'Bridge',
  'Pre-Chorus 2',
  'Final Chorus',
  'Outro',
] as const;

export interface FullSongTemplateOptions {
  /** Song title shown in project bar and export metadata. */
  title?: string;
  /** Pitch class 0..11 (0 = C, 5 = F, 9 = A, etc.). */
  keyRootPc: number;
  /** Scale id from Harmony Lab SCALES (e.g. 'minor', 'major', 'dorian'). */
  scaleId: string;
  /** Harmony Lab style id (e.g. 'neoSoul', 'cityPop', 'house', 'boomBap'). */
  styleId: string;
  /** Optional coordinated GenrePreset id from GENRE_PRESETS. */
  genrePresetId?: string | null;
  /** Tempo in BPM (60..180). */
  bpm: number;
  /** Optional chord extension override ('triad' | '7th' | '9th' | ...). */
  extension?: ChordExtension;
  /** Deterministic seed for arp/bass/drum variations. */
  seed?: number;
  /** Optional custom 4-chord progression tokens to anchor Verse 1. */
  verseTokens?: string[];
  /** Optional swing 0..0.5 (Harmony Lab scale). */
  swing?: number;
  /** Optional instruments chosen in Harmony Lab. */
  instruments?: Partial<Record<PartId, InstrumentId>>;
}

export interface FullSongTemplateBundle {
  snapshot: ProjectSnapshot;
  timelineSession: TimelineSession;
  automationLanes: AutomationLane[];
  totalBars: number;
  sectionCount: number;
  summary: string;
}

interface SectionBlueprint {
  sceneId: string;
  seqId: string;
  name: string;
  color: PadAccentColor;
  tokens: [string, string, string, string];
  voicing: VoicingStyle;
  chordRhythm: ChordRhythmId;
  centerMidi: number;
  arpOn: boolean;
  arpDensity: number;
  arpOctaves: number;
  bassOn: boolean;
  bassStyle: BassStyle;
  drumsOn: boolean;
  drumFills: boolean;
  drumPerc: boolean;
  volumes: Record<PartId, number>;
}

/** Map any Harmony Lab styleId to a well-matched GenrePreset when no explicit preset is selected. */
function resolvePresetForStyle(styleId: string, explicitPresetId?: string | null): GenrePreset {
  if (explicitPresetId) {
    const found = getGenrePreset(explicitPresetId);
    if (found) return found;
  }
  const byStyle: Record<string, string> = {
    neoSoul: 'neoSoulPocket',
    lofi: 'boomBap90s',
    boomBap: 'boomBap90s',
    jazz: 'jazzQuartet',
    cityPop: 'cityPopFunk',
    funk: 'cityPopFunk',
    house: 'classicHouse',
    pop: 'cityPopFunk',
    rnb: 'neoSoulPocket',
    bossa: 'bossaNova',
    reggae: 'dubReggae',
    ukGarage: 'ukGarage2Step',
    dnb: 'dnbRoller',
    afrobeats: 'afrobeatsBounce',
  };
  const mappedId = byStyle[styleId];
  return (mappedId ? getGenrePreset(mappedId) : undefined) ?? GENRE_PRESETS[2] ?? GENRE_PRESETS[0];
}

function normalizeFourTokens(tokens: string[] | undefined, fallback: [string, string, string, string]): [string, string, string, string] {
  if (!tokens || tokens.length === 0) return fallback;
  const clean = tokens.filter((t) => typeof t === 'string' && t.trim().length > 0);
  if (clean.length === 0) return fallback;
  return [
    clean[0 % clean.length],
    clean[1 % clean.length],
    clean[2 % clean.length],
    clean[3 % clean.length],
  ];
}

function buildSectionBlueprints(
  preset: GenrePreset,
  verseTokensOverride?: string[]
): SectionBlueprint[] {
  const verseTokens = normalizeFourTokens(verseTokensOverride, ['1', '6', '4', '5']);
  const introTokens: [string, string, string, string] = [verseTokens[0], verseTokens[2], verseTokens[0], verseTokens[1]];
  const preChorusTokens: [string, string, string, string] = ['4', '5', '6', '5'];
  const chorusTokens: [string, string, string, string] = ['6', '4', '1', '5'];
  const verse2Tokens: [string, string, string, string] = [verseTokens[0], '3', verseTokens[2], verseTokens[3]];
  const bridgeTokens: [string, string, string, string] = ['2', '6', '4', '5'];
  const outroTokens: [string, string, string, string] = ['4', '1', '6', '1'];

  return [
    {
      sceneId: 'fs-scene-intro',
      seqId: 'fs-seq-intro',
      name: 'Intro',
      color: 'violet',
      tokens: introTokens,
      voicing: 'open',
      chordRhythm: 'sustain',
      centerMidi: 62,
      arpOn: true,
      arpDensity: 0.45,
      arpOctaves: 1,
      bassOn: false,
      bassStyle: 'sustain',
      drumsOn: false,
      drumFills: false,
      drumPerc: false,
      volumes: { chords: 0.72, arp: 0.46, bass: 0.55, drums: 0.45 },
    },
    {
      sceneId: 'fs-scene-verse1',
      seqId: 'fs-seq-verse1',
      name: 'Verse 1',
      color: 'sky',
      tokens: verseTokens,
      voicing: preset.voicingStyle,
      chordRhythm: preset.chordRhythmId,
      centerMidi: 60,
      arpOn: false,
      arpDensity: 0.4,
      arpOctaves: 1,
      bassOn: true,
      bassStyle: 'sustain',
      drumsOn: true,
      drumFills: false,
      drumPerc: false,
      volumes: { chords: 0.74, arp: 0.48, bass: 0.8, drums: 0.74 },
    },
    {
      sceneId: 'fs-scene-prechorus',
      seqId: 'fs-seq-prechorus',
      name: 'Pre-Chorus',
      color: 'amber',
      tokens: preChorusTokens,
      voicing: 'drop2',
      chordRhythm: preset.chordRhythmId,
      centerMidi: 63,
      arpOn: true,
      arpDensity: 0.75,
      arpOctaves: 1,
      bassOn: true,
      bassStyle: preset.bassStyle,
      drumsOn: true,
      drumFills: true,
      drumPerc: true,
      volumes: { chords: 0.78, arp: 0.62, bass: 0.84, drums: 0.8 },
    },
    {
      sceneId: 'fs-scene-chorus',
      seqId: 'fs-seq-chorus',
      name: 'Chorus',
      color: 'rose',
      tokens: chorusTokens,
      voicing: 'spread',
      chordRhythm: preset.chordRhythmId,
      centerMidi: 64,
      arpOn: true,
      arpDensity: 1.0,
      arpOctaves: 2,
      bassOn: true,
      bassStyle: preset.bassStyle,
      drumsOn: true,
      drumFills: true,
      drumPerc: true,
      volumes: { chords: 0.85, arp: 0.72, bass: 0.9, drums: 0.88 },
    },
    {
      sceneId: 'fs-scene-verse2',
      seqId: 'fs-seq-verse2',
      name: 'Verse 2',
      color: 'sky',
      tokens: verse2Tokens,
      voicing: preset.voicingStyle,
      chordRhythm: preset.chordRhythmId,
      centerMidi: 60,
      arpOn: true,
      arpDensity: 0.6,
      arpOctaves: 1,
      bassOn: true,
      bassStyle: preset.bassStyle,
      drumsOn: true,
      drumFills: true,
      drumPerc: true,
      volumes: { chords: 0.76, arp: 0.56, bass: 0.84, drums: 0.8 },
    },
    {
      sceneId: 'fs-scene-bridge',
      seqId: 'fs-seq-bridge',
      name: 'Bridge',
      color: 'emerald',
      tokens: bridgeTokens,
      voicing: 'open',
      chordRhythm: 'sustain',
      centerMidi: 65,
      arpOn: true,
      arpDensity: 0.65,
      arpOctaves: 2,
      bassOn: true,
      bassStyle: 'sustain',
      drumsOn: true,
      drumFills: true,
      drumPerc: false,
      volumes: { chords: 0.82, arp: 0.66, bass: 0.76, drums: 0.62 },
    },
    {
      sceneId: 'fs-scene-outro',
      seqId: 'fs-seq-outro',
      name: 'Outro',
      color: 'violet',
      tokens: outroTokens,
      voicing: 'open',
      chordRhythm: 'sustain',
      centerMidi: 60,
      arpOn: true,
      arpDensity: 0.4,
      arpOctaves: 1,
      bassOn: true,
      bassStyle: 'sustain',
      drumsOn: false,
      drumFills: false,
      drumPerc: false,
      volumes: { chords: 0.7, arp: 0.5, bass: 0.62, drums: 0.4 },
    },
  ];
}

function buildChordProgTrackFromVoicing(
  seqId: string,
  chords: { symbol: string }[],
  voiced: number[][],
  velocity = 0.76
): SequenceTrack {
  const steps = Array<number>(64).fill(0);
  const stepChords = Array<ChordStepEvent | null>(64).fill(null);
  const stepGates = Array<number | null>(64).fill(null);

  for (let bar = 0; bar < 4; bar++) {
    const idx = bar * 16;
    const chord = chords[bar];
    const midis = voiced[bar] ?? [];
    if (!chord || midis.length === 0) continue;
    steps[idx] = velocity;
    stepChords[idx] = {
      symbol: chord.symbol,
      notes: midis.map((m) => midiNumberToNoteName(m)),
      padIndex: bar % 4,
    };
    stepGates[idx] = 16;
  }

  return {
    id: `${seqId}-chords`,
    label: 'Keys Chords',
    type: 'chordProg',
    color: 'violet',
    muted: false,
    steps,
    stepChords,
    stepGates,
  };
}

/**
 * Generates a complete, immediately editable 9-section full song arrangement:
 *   Intro (4B) → Verse 1 (8B) → Pre-Chorus (4B) → Chorus (8B) → Verse 2 (8B)
 *   → Bridge (8B) → Pre-Chorus 2 (4B) → Final Chorus (8B) → Outro (4B) = 56 bars.
 */
export function generateFullSongTemplate(options: FullSongTemplateOptions): FullSongTemplateBundle {
  const keyRootPc = ((Math.round(options.keyRootPc) % 12) + 12) % 12;
  const scaleId = options.scaleId || 'minor';
  const styleId = options.styleId || 'neoSoul';
  const style = getStyle(styleId);
  const preset = resolvePresetForStyle(styleId, options.genrePresetId);
  const bpm = Math.max(60, Math.min(180, Math.round(options.bpm || preset.suggestedBpm || 100)));
  const swingNorm = Math.max(0, Math.min(0.45, options.swing ?? preset.swing));
  const mpcSwing = Math.max(50, Math.min(75, Math.round(50 + swingNorm * 25)));
  const extension: ChordExtension = options.extension ?? style.extension;
  const seed = options.seed ?? 2026;
  const flats = keyPrefersFlats(keyRootPc, scaleId);
  const keyName = pitchName(keyRootPc, flats);

  const instruments: Record<PartId, InstrumentId> = {
    chords: options.instruments?.chords ?? 'pad',
    arp: options.instruments?.arp ?? 'pluck',
    bass: options.instruments?.bass ?? 'subBass',
    drums: options.instruments?.drums ?? preset.drumKit,
  };

  const blueprints = buildSectionBlueprints(preset, options.verseTokens);
  const arpPattern = getArpPattern(preset.arpPatternId);
  const beats = [4, 4, 4, 4];
  const loopBeats = 16;

  const sequences: SequencePattern[] = [];
  const scenes: FlowScene[] = [];

  blueprints.forEach((bp, idx) => {
    const sectionSeed = seed + idx * 101;
    const resolvedChords = bp.tokens.map((tok) => resolveToken(tok, keyRootPc, scaleId, extension));
    const voiced = voiceProgression(resolvedChords, bp.voicing, bp.centerMidi, true);

    const chordNotes = generateChordEvents(voiced, beats, bp.chordRhythm, { swing: swingNorm });
    const arpNotes = bp.arpOn
      ? generateArp(voiced, beats, arpPattern, {
          density: bp.arpDensity,
          octavesOverride: bp.arpOctaves,
          swing: swingNorm,
          seed: sectionSeed,
        })
      : [];
    const bassNotes = bp.bassOn
      ? generateBass(resolvedChords, beats, bp.bassStyle, { seed: sectionSeed, swing: swingNorm })
      : [];
    const drumNotes = bp.drumsOn
      ? generateDrums(loopBeats, preset.drumStyle as DrumStyleId, {
          swing: swingNorm,
          perc: bp.drumPerc,
          fills: bp.drumFills,
          seed: sectionSeed,
        })
      : [];

    const metadata: HarmonySceneMetadata = {
      keyName,
      keyRootPc,
      scaleId,
      styleId,
      bpm,
      seed: sectionSeed,
      swing: swingNorm,
      humanize: 0,
      voicingStyle: bp.voicing,
      chordRhythmId: bp.chordRhythm,
      bassStyle: bp.bassStyle,
      drumStyle: preset.drumStyle,
      progression: bp.tokens.map((token) => ({ token, beats: 4 })),
    };

    const clips: HarmonyNoteClip[] = [];
    if (chordNotes.length > 0) {
      clips.push({
        id: `${bp.seqId}-clip-chords`,
        part: 'chords',
        instrument: instruments.chords,
        volume: bp.volumes.chords,
        lengthBeats: loopBeats,
        notes: chordNotes,
        metadata,
      });
    }
    if (arpNotes.length > 0) {
      clips.push({
        id: `${bp.seqId}-clip-arp`,
        part: 'arp',
        instrument: instruments.arp,
        volume: bp.volumes.arp,
        lengthBeats: loopBeats,
        notes: arpNotes,
        metadata,
      });
    }
    if (bassNotes.length > 0) {
      clips.push({
        id: `${bp.seqId}-clip-bass`,
        part: 'bass',
        instrument: instruments.bass,
        volume: bp.volumes.bass,
        lengthBeats: loopBeats,
        notes: bassNotes,
        metadata,
      });
    }
    if (drumNotes.length > 0) {
      clips.push({
        id: `${bp.seqId}-clip-drums`,
        part: 'drums',
        instrument: instruments.drums,
        volume: bp.volumes.drums,
        lengthBeats: loopBeats,
        notes: drumNotes,
        metadata,
      });
    }

    const seq = buildSequenceFromHarmonyClips({
      sequenceId: bp.seqId,
      name: bp.name,
      bpm,
      swing: swingNorm,
      loopBeats,
      clips,
    });

    // Add a real chordProg track so Web Audio synth chords play identically in Grid, Flow & WAV export
    const chordTrack = buildChordProgTrackFromVoicing(bp.seqId, resolvedChords, voiced, bp.volumes.chords);
    const enrichedSeq: SequencePattern = {
      ...seq,
      swing: mpcSwing,
      tracks: [...seq.tracks, chordTrack],
    };
    sequences.push(enrichedSeq);

    scenes.push({
      id: bp.sceneId,
      name: bp.name,
      color: bp.color,
      blocks: [{ id: `fs-blk-${bp.sceneId}`, seqId: bp.seqId, repeats: 1 }],
      harmonyClips: clips,
    });
  });

  // Exact 9-section arrangement:
  // Intro (4B) -> Verse 1 (8B) -> Pre-Chorus (4B) -> Chorus (8B) -> Verse 2 (8B)
  // -> Bridge (8B) -> Pre-Chorus 2 (4B) -> Final Chorus (8B) -> Outro (4B) = 56 bars
  const nodePlan: {
    id: string;
    sceneId: string;
    seqId: string;
    label: string;
    repeats: number;
    x: number;
    y: number;
  }[] = [
    { id: 'fs-node-1', sceneId: 'fs-scene-intro', seqId: 'fs-seq-intro', label: 'Intro', repeats: 1, x: 40, y: 40 },
    { id: 'fs-node-2', sceneId: 'fs-scene-verse1', seqId: 'fs-seq-verse1', label: 'Verse 1', repeats: 2, x: 250, y: 40 },
    { id: 'fs-node-3', sceneId: 'fs-scene-prechorus', seqId: 'fs-seq-prechorus', label: 'Pre-Chorus', repeats: 1, x: 460, y: 40 },
    { id: 'fs-node-4', sceneId: 'fs-scene-chorus', seqId: 'fs-seq-chorus', label: 'Chorus', repeats: 2, x: 670, y: 40 },
    { id: 'fs-node-5', sceneId: 'fs-scene-verse2', seqId: 'fs-seq-verse2', label: 'Verse 2', repeats: 2, x: 880, y: 40 },
    { id: 'fs-node-6', sceneId: 'fs-scene-bridge', seqId: 'fs-seq-bridge', label: 'Bridge', repeats: 2, x: 140, y: 210 },
    { id: 'fs-node-7', sceneId: 'fs-scene-prechorus', seqId: 'fs-seq-prechorus', label: 'Pre-Chorus 2', repeats: 1, x: 380, y: 210 },
    { id: 'fs-node-8', sceneId: 'fs-scene-chorus', seqId: 'fs-seq-chorus', label: 'Final Chorus', repeats: 2, x: 620, y: 210 },
    { id: 'fs-node-9', sceneId: 'fs-scene-outro', seqId: 'fs-seq-outro', label: 'Outro', repeats: 1, x: 860, y: 210 },
  ];

  const nodes: FlowGraphNode[] = nodePlan.map((n) => ({
    id: n.id,
    sceneId: n.sceneId,
    label: n.label,
    localRepeats: n.repeats,
    x: n.x,
    y: n.y,
  }));

  const transitions: FlowTransition[] = nodePlan.map((n, i) => {
    const nextNode = nodePlan[i + 1];
    return {
      id: `fs-tr-${i + 1}`,
      sourceNodeId: n.id,
      targetNodeId: nextNode ? nextNode.id : FLOW_END_TARGET,
      rule: 'default',
      priority: 1,
      label: nextNode ? nextNode.label : 'End',
    };
  });

  const flowArrangement: FlowArrangement = {
    enabled: true,
    startNodeId: nodes[0].id,
    scenes,
    nodes,
    transitions,
    useAlternateExits: false,
    bankBSlots: scenes.slice(0, 7).map((s) => s.id),
  };

  const songBlocks: SongBlock[] = nodePlan.map((n, i) => ({
    id: `fs-songblk-${i + 1}`,
    seqId: n.seqId,
    repeats: n.repeats,
  }));

  const compiled = compileFlowPlan(flowArrangement, sequences);
  if (!compiled.ok) {
    throw new Error(`Failed to compile Full Song Template: ${compiled.error}`);
  }

  // Stamp the explicit 9 section labels onto spans so markers clearly show Pre-Chorus 2 & Final Chorus
  const labeledSpans = compiled.spans.map((span) => {
    const nodeMeta = nodePlan.find((n) => n.id === span.nodeId);
    return nodeMeta ? { ...span, sceneName: nodeMeta.label } : span;
  });

  const title = options.title?.trim() || `${keyName} ${style.name} · Full Song`;

  const rawTimelineSession = createTimelineFromSpans({
    name: `${title} (56 Bars)`,
    sourceType: 'plan',
    bpm,
    swing: mpcSwing,
    spans: labeledSpans,
    scenes,
    sequences,
  });

  // Keep one clean section marker at the start of each of the 9 song sections
  // (rather than duplicating markers on pass 2 of 8-bar sections).
  const seenNodeIds = new Set<string>();
  const sectionMarkers = labeledSpans
    .filter((span) => {
      if (seenNodeIds.has(span.nodeId)) return false;
      seenNodeIds.add(span.nodeId);
      return true;
    })
    .map((span, idx) => ({
      id: `fs-marker-${idx + 1}`,
      name: span.sceneName,
      tick: span.startTick,
      sceneId: span.sceneId,
      color: scenes.find((s) => s.id === span.sceneId)?.color ?? 'sky',
    }));

  const timelineSession: TimelineSession = {
    ...rawTimelineSession,
    sectionMarkers,
  };

  // Musical starter automation: gentle LPF sweep rising out of Intro & opening into Final Chorus
  let automationLanes: AutomationLane[] = [];
  automationLanes = recordAutomationPoint(automationLanes, {
    target: 'fx:lpf',
    label: 'FX: LPF Sweep',
    tick: 0,
    value: 0.32,
  });
  automationLanes = recordAutomationPoint(automationLanes, {
    target: 'fx:lpf',
    label: 'FX: LPF Sweep',
    tick: 4 * 1920, // Bar 5 (Verse 1)
    value: 0,
  });
  automationLanes = recordAutomationPoint(automationLanes, {
    target: 'fx:reverb',
    label: 'FX: Reverb',
    tick: 32 * 1920, // Bar 33 (Bridge)
    value: 0.42,
  });
  automationLanes = recordAutomationPoint(automationLanes, {
    target: 'fx:reverb',
    label: 'FX: Reverb',
    tick: 44 * 1920, // Bar 45 (Final Chorus)
    value: 0.14,
  });

  const warmPatch: SynthPatch = JSON.parse(
    JSON.stringify(PRESET_PATCHES[0] ?? DEFAULT_PATCH)
  );

  const totalBars = nodePlan.reduce((sum, n) => sum + n.repeats * 4, 0);

  const snapshot: ProjectSnapshot = {
    name: title,
    padBanks: createDefaultPadConfigs(),
    sequences,
    activeSequenceId: sequences[0].id,
    songBlocks,
    liveLayers: [],
    patch: warmPatch,
    mixer: {
      drumVolume: 0.9,
      synthVolume: 0.86,
      masterVolume: 0.92,
      drumMuted: false,
      synthMuted: false,
    },
    flowArrangement,
    takes: [],
    timelineSession,
    automationLanes,
  };

  return {
    snapshot,
    timelineSession,
    automationLanes,
    totalBars,
    sectionCount: nodePlan.length,
    summary: `Generated "${title}" (${nodePlan.length} sections · ${totalBars} bars · ${keyName} ${scaleId} @ ${bpm} BPM).`,
  };
}

/**
 * Hand-tuned full 9-section showcase demo ("Midnight Skyline"):
 * F Minor · Neo-Soul / Synth-Pop · 102 BPM · 56 bars across
 * Intro → Verse 1 → Pre-Chorus → Chorus → Verse 2 → Bridge → Pre-Chorus 2 → Final Chorus → Outro.
 */
export function createFullSongDemo(): FullSongTemplateBundle {
  return generateFullSongTemplate({
    title: 'Midnight Skyline (Full Demo)',
    keyRootPc: 5, // F
    scaleId: 'minor',
    styleId: 'neoSoul',
    genrePresetId: 'neoSoulPocket',
    bpm: 102,
    extension: 'ninth',
    seed: 9091,
    swing: 0.18,
    verseTokens: ['1', '6', '4', '5'],
    instruments: {
      chords: 'pad',
      arp: 'pluck',
      bass: 'subBass',
      drums: 'kitLofi',
    },
  });
}
