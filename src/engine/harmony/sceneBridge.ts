/**
 * PR 07 — Bridge between Harmony Lab generated parts and MPC DIY Scenes / Sequences.
 *
 * Preserves native tick-precision NoteEvents (480 PPQ), syncopation, pickup notes,
 * durations, velocities, instruments, progression metadata, and generation seed.
 */
import {
  createUniqueId,
  type PadAccentColor,
  type PianoRollNote,
  type SequencePattern,
  type SequenceTrack,
  type SongBlock,
} from '../sequencerLogic';
import {
  FLOW_END_TARGET,
  TICKS_PER_QUARTER,
  type FlowArrangement,
  type FlowGraphNode,
  type FlowScene,
} from '../flow/model';
import { isDrumInstrument, isMelodicInstrument } from './instruments';
import { DRUM_MIDI } from './drums';
import type { InstrumentId, NoteEvent, PartId } from './types';

export type HarmonySendMode = 'new' | 'replace' | 'duplicate';

export interface HarmonyPartPayload {
  part: PartId;
  enabled: boolean;
  instrument: InstrumentId;
  volume: number;
  notes: NoteEvent[];
}

export interface HarmonySceneMetadata {
  keyName: string;
  keyRootPc: number;
  scaleId: string;
  styleId: string;
  bpm: number;
  seed: number;
  swing: number;
  humanize: number;
  voicingStyle: string;
  chordRhythmId: string;
  bassStyle: string;
  drumStyle: string;
  progression: { token: string; beats: number }[];
}

export interface HarmonyNoteClip {
  id: string;
  part: PartId;
  instrument: InstrumentId;
  volume: number;
  lengthBeats: number;
  /** Exact NoteEvents in beats (quarter notes), preserving fractional timing and pickups. */
  notes: NoteEvent[];
  metadata?: HarmonySceneMetadata;
}

export interface SendHarmonyToSceneRequest {
  mode: HarmonySendMode;
  sceneName: string;
  targetSceneId?: string;
  selectedParts: PartId[];
  parts: Record<PartId, HarmonyPartPayload>;
  loopBeats: number;
  metadata: HarmonySceneMetadata;
  color?: PadAccentColor;
}

export interface SendHarmonyToSceneResult {
  sequences: SequencePattern[];
  flowArrangement: FlowArrangement;
  sceneId: string;
  sequenceId: string;
  clips: HarmonyNoteClip[];
  summary: string;
}

/** Map Harmony Lab GM drum pitches onto the stock MPC drum pad IDs. */
export const HARMONY_DRUM_TO_PAD: { midi: number; padId: string; label: string; color: PadAccentColor }[] = [
  { midi: DRUM_MIDI.kick, padId: 'A01', label: 'A01 Kick', color: 'rose' },
  { midi: DRUM_MIDI.snare, padId: 'A03', label: 'A03 Snare', color: 'amber' },
  { midi: DRUM_MIDI.clap, padId: 'A04', label: 'A04 Clap', color: 'amber' },
  { midi: DRUM_MIDI.closedHat, padId: 'A05', label: 'A05 Closed Hat', color: 'sky' },
  { midi: DRUM_MIDI.openHat, padId: 'A06', label: 'A06 Open Hat', color: 'sky' },
  { midi: DRUM_MIDI.rim, padId: 'A07', label: 'A07 Rim', color: 'emerald' },
];

export function harmonyDrumMidi(track: SequenceTrack): number | undefined {
  return track.harmonyKit ? HARMONY_DRUM_TO_PAD.find((map) => map.padId === track.padId)?.midi : undefined;
}

/** Older projects kept voices only on clips. Attach them to the editable
 * notes and tracks on import, without regenerating or overwriting edits. */
export function restoreHarmonyRouting(seq: SequencePattern): SequencePattern {
  const clips = seq.harmonyClips;
  if (!clips?.length) return seq;
  const legacy = seq.pianoRollNotes?.some(n => !n.harmonyInstrument && n.id.startsWith(seq.id + '-chords-'));
  const kit = clips.find(c => c?.part === 'drums')?.instrument;
  for (const track of seq.tracks) {
    if (!track.harmonyKit && track.id.startsWith('hl-trk-') && isDrumInstrument(kit)) track.harmonyKit = kit;
    if (legacy && seq.id.startsWith('fs-seq-') && track.id === seq.id + '-chords' && track.label === 'Keys Chords') {
      track.muted = true;
    }
  }
  for (const note of seq.pianoRollNotes ?? []) {
    if (note.harmonyInstrument) continue;
    const id = clips.find(c => c && note.id.startsWith(`${seq.id}-${c.part}-`))?.instrument;
    if (isMelodicInstrument(id)) note.harmonyInstrument = id;
  }
  return seq;
}

export function beatsToTicks(beats: number): number {
  return Math.round(beats * TICKS_PER_QUARTER);
}

export function ticksToBeats(ticks: number): number {
  return ticks / TICKS_PER_QUARTER;
}

/**
 * Normalize a NoteEvent list into a clean clone preserving fractional beat timing,
 * pickup offsets, durations, and velocities without rounding away groove.
 */
export function cloneHarmonyNotes(notes: NoteEvent[]): NoteEvent[] {
  return notes
    .filter((n) => Number.isFinite(n.midi) && Number.isFinite(n.time) && Number.isFinite(n.duration))
    .map((n) => ({
      midi: Math.max(0, Math.min(127, Math.round(n.midi))),
      time: Math.max(0, n.time),
      duration: Math.max(0.03125, n.duration),
      velocity: Math.max(0.05, Math.min(1, n.velocity)),
    }))
    .sort((a, b) => a.time - b.time || a.midi - b.midi);
}

/**
 * Convert Harmony Lab parts into native HarmonyNoteClips plus a playable SequencePattern
 * that keeps Grid, Piano Roll, Flow, and WAV Export completely in sync.
 */
export function buildSequenceFromHarmonyClips(params: {
  sequenceId: string;
  name: string;
  bpm: number;
  swing: number;
  loopBeats: number;
  clips: HarmonyNoteClip[];
}): SequencePattern {
  const { sequenceId, name, bpm, swing, loopBeats, clips } = params;
  const rawBars = Math.max(1, Math.ceil(loopBeats / 4));
  const bars: 1 | 2 | 4 = rawBars <= 1 ? 1 : rawBars <= 2 ? 2 : 4;
  const stepsCount = bars * 16;

  // Build drum pad tracks from the drums clip (if present) so Grid & WAV exporter reflect drums
  const drumClip = clips.find((c) => c.part === 'drums');
  const tracks: SequenceTrack[] = [];

  if (drumClip && drumClip.notes.length > 0) {
    for (const map of HARMONY_DRUM_TO_PAD) {
      const matching = drumClip.notes.filter((n) => n.midi === map.midi);
      if (matching.length === 0) continue;
      const steps = Array.from({ length: stepsCount }, () => 0);
      for (const note of matching) {
        const stepIdx = Math.round(note.time * 4) % stepsCount;
        if (stepIdx >= 0 && stepIdx < stepsCount) {
          steps[stepIdx] = Math.max(0.15, Math.min(1, note.velocity * drumClip.volume));
        }
      }
      tracks.push({
        id: createUniqueId(`hl-trk-${map.padId}`),
        label: map.label,
        type: 'pad',
        padId: map.padId,
        harmonyKit: isDrumInstrument(drumClip.instrument) ? drumClip.instrument : undefined,
        color: map.color,
        muted: false,
        steps,
      });
    }
  }

  // Merge melodic clips into PianoRollNote[] (preserving fractional step & durationSteps)
  const pianoRollNotes: PianoRollNote[] = [];
  let noteCounter = 1;
  for (const clip of clips) {
    if (clip.part === 'drums') continue;
    for (const note of clip.notes) {
      const step = Math.max(0, Math.min(stepsCount - 0.0625, note.time * 4));
      const durationSteps = Math.max(0.125, note.duration * 4);
      pianoRollNotes.push({
        id: `${sequenceId}-${clip.part}-${noteCounter++}`,
        midi: note.midi,
        harmonyInstrument: clip.instrument,
        step: Number(step.toFixed(4)),
        durationSteps: Number(durationSteps.toFixed(4)),
        velocity: Math.max(0.08, Math.min(1, note.velocity * clip.volume)),
      });
    }
  }
  pianoRollNotes.sort((a, b) => a.step - b.step || a.midi - b.midi);

  // Deduplicate exact same (midi, step) collisions within a 1/64-beat tolerance
  const dedupedPianoRoll: PianoRollNote[] = [];
  for (const n of pianoRollNotes) {
    const prev = dedupedPianoRoll[dedupedPianoRoll.length - 1];
    if (prev && prev.harmonyInstrument === n.harmonyInstrument && prev.midi === n.midi && Math.abs(prev.step - n.step) < 0.01) {
      if (n.velocity > prev.velocity) {
        dedupedPianoRoll[dedupedPianoRoll.length - 1] = n;
      }
      continue;
    }
    dedupedPianoRoll.push(n);
  }

  return {
    id: sequenceId,
    name,
    bpm: Math.max(40, Math.min(220, Math.round(bpm))),
    swing: Math.max(50, Math.min(75, Math.round(50 + swing * 25))),
    stepsCount,
    tracks,
    pianoRollNotes: dedupedPianoRoll,
    pianoRollTarget: 'synth',
    harmonyClips: clips,
  };
}

/**
 * Pure state transformation for PR 07 "Send to Scene".
 *
 * Supports:
 * - 'new': creates a brand-new SequencePattern, FlowScene, and FlowGraphNode.
 * - 'replace': replaces ONLY the selected parts inside targetSceneId's primary sequence
 *   while preserving unselected parts and leaving prior captured takes untouched.
 * - 'duplicate': clones targetSceneId into a new scene with the selected parts replaced.
 */
export function applyHarmonySendToScene(params: {
  request: SendHarmonyToSceneRequest;
  sequences: SequencePattern[];
  flowArrangement: FlowArrangement | null;
}): SendHarmonyToSceneResult {
  const { request, sequences } = params;
  const activeParts = request.selectedParts.filter((partId) => {
    const p = request.parts[partId];
    return p && p.notes.length > 0;
  });

  if (activeParts.length === 0) {
    throw new Error('Select at least one Harmony Lab part with notes before sending to a scene.');
  }

  const incomingClips: HarmonyNoteClip[] = activeParts.map((partId) => {
    const p = request.parts[partId];
    return {
      id: createUniqueId(`hclip-${partId}`),
      part: partId,
      instrument: p.instrument,
      volume: Math.max(0.05, Math.min(1.2, p.volume)),
      lengthBeats: Math.max(1, request.loopBeats),
      notes: cloneHarmonyNotes(p.notes),
      metadata: { ...request.metadata, progression: request.metadata.progression.map((item) => ({ ...item })) },
    };
  });

  const existingFlow: FlowArrangement = params.flowArrangement
    ? {
        ...params.flowArrangement,
        scenes: params.flowArrangement.scenes.map((s) => ({
          ...s,
          blocks: s.blocks.map((b) => ({ ...b })),
          harmonyClips: s.harmonyClips ? s.harmonyClips.map((c) => ({ ...c, notes: cloneHarmonyNotes(c.notes) })) : undefined,
        })),
        nodes: params.flowArrangement.nodes.map((n) => ({ ...n })),
        transitions: params.flowArrangement.transitions.map((t) => ({ ...t })),
        bankBSlots: params.flowArrangement.bankBSlots ? [...params.flowArrangement.bankBSlots] : undefined,
      }
    : {
        enabled: true,
        startNodeId: '',
        scenes: [],
        nodes: [],
        transitions: [],
        useAlternateExits: false,
        bankBSlots: [null, null, null, null, null, null, null],
      };

  const nextSequences = sequences.map((s) => ({ ...s }));
  const targetScene =
    request.targetSceneId
      ? existingFlow.scenes.find((s) => s.id === request.targetSceneId) ?? null
      : existingFlow.scenes[0] ?? null;

  // Helper to merge incoming clips with existing clips when replacing selected parts only
  const mergeClips = (existingClips: HarmonyNoteClip[] | undefined): HarmonyNoteClip[] => {
    const replaceSet = new Set(activeParts);
    const kept = (existingClips ?? [])
      .filter((c) => !replaceSet.has(c.part))
      .map((c) => ({ ...c, notes: cloneHarmonyNotes(c.notes) }));
    return [...kept, ...incomingClips];
  };

  if (request.mode === 'replace' && targetScene) {
    const mergedClips = mergeClips(targetScene.harmonyClips);
    const primaryBlock = targetScene.blocks[0];
    const targetSeqIdx = primaryBlock
      ? nextSequences.findIndex((s) => s.id === primaryBlock.seqId)
      : -1;
    const seqId = targetSeqIdx >= 0 ? nextSequences[targetSeqIdx].id : createUniqueId('seq-hl');
    const updatedSeq = buildSequenceFromHarmonyClips({
      sequenceId: seqId,
      name: targetScene.name,
      bpm: request.metadata.bpm,
      swing: request.metadata.swing,
      loopBeats: Math.max(
        request.loopBeats,
        ...mergedClips.map((c) => c.lengthBeats),
      ),
      clips: mergedClips,
    });

    if (targetSeqIdx >= 0) {
      nextSequences[targetSeqIdx] = updatedSeq;
    } else {
      nextSequences.push(updatedSeq);
      targetScene.blocks = [{ id: createUniqueId('blk-hl'), seqId, repeats: 1 }];
    }
    targetScene.harmonyClips = mergedClips;

    return {
      sequences: nextSequences,
      flowArrangement: existingFlow,
      sceneId: targetScene.id,
      sequenceId: seqId,
      clips: mergedClips,
      summary: `Replaced ${activeParts.join(', ')} in scene "${targetScene.name}" (${mergedClips.length} parts total).`,
    };
  }

  // 'new' or 'duplicate'
  const isDuplicate = request.mode === 'duplicate' && !!targetScene;
  const mergedClips = isDuplicate ? mergeClips(targetScene.harmonyClips) : incomingClips;
  const cleanName =
    request.sceneName.trim() ||
    (isDuplicate && targetScene
      ? `${targetScene.name} (Var)`
      : `Harmony ${request.metadata.keyName} ${request.metadata.styleId}`);

  const seqId = createUniqueId('seq-hl');
  const newSeq = buildSequenceFromHarmonyClips({
    sequenceId: seqId,
    name: cleanName,
    bpm: request.metadata.bpm,
    swing: request.metadata.swing,
    loopBeats: Math.max(request.loopBeats, ...mergedClips.map((c) => c.lengthBeats)),
    clips: mergedClips,
  });
  nextSequences.push(newSeq);

  const sceneId = createUniqueId('scene-hl');
  const newBlock: SongBlock = { id: createUniqueId('blk-hl'), seqId, repeats: 1 };
  const newScene: FlowScene = {
    id: sceneId,
    name: cleanName,
    color: request.color ?? (isDuplicate && targetScene ? targetScene.color : 'emerald'),
    blocks: [newBlock],
    harmonyClips: mergedClips,
  };
  existingFlow.scenes.push(newScene);

  // Add a FlowGraphNode for the new scene and place it cleanly on the canvas
  const nodeId = createUniqueId('node-hl');
  const col = existingFlow.nodes.length % 4;
  const row = Math.floor(existingFlow.nodes.length / 4);
  const newNode: FlowGraphNode = {
    id: nodeId,
    sceneId,
    label: cleanName,
    localRepeats: 1,
    x: 40 + col * 240,
    y: 40 + row * 170,
  };
  existingFlow.nodes.push(newNode);
  if (!existingFlow.startNodeId) {
    existingFlow.startNodeId = nodeId;
  }
  existingFlow.transitions.push({
    id: createUniqueId('tr-hl-end'),
    sourceNodeId: nodeId,
    targetNodeId: FLOW_END_TARGET,
    rule: 'default',
    priority: 1,
    label: 'End',
  });

  // Assign to first empty Bank B slot (slots 0..6) if available
  const slots = existingFlow.bankBSlots
    ? [...existingFlow.bankBSlots]
    : [null, null, null, null, null, null, null];
  const emptySlot = slots.findIndex((s) => !s);
  if (emptySlot >= 0 && emptySlot < 7) {
    slots[emptySlot] = sceneId;
  }
  existingFlow.bankBSlots = slots;

  return {
    sequences: nextSequences,
    flowArrangement: existingFlow,
    sceneId,
    sequenceId: seqId,
    clips: mergedClips,
    summary: isDuplicate
      ? `Duplicated "${targetScene!.name}" as "${cleanName}" with updated ${activeParts.join(', ')}.`
      : `Created scene "${cleanName}" with ${activeParts.join(', ')} (${mergedClips.reduce((s, c) => s + c.notes.length, 0)} notes).`,
  };
}
