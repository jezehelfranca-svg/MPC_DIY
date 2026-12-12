import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyHarmonySendToScene,
  beatsToTicks,
  harmonyDrumMidi,
  type HarmonyPartPayload,
  type HarmonySceneMetadata,
} from './sceneBridge';
import { deserializeProject, serializeProject } from '../projectStore';
import { createNightLineProjectSnapshot, createNightLineFlowArrangement, createNightLineSequences } from '../flow/fixtures/nightLine';
import { finalizeTakeCapture, recordTakeSpanEntry, startTakeCapture } from '../flow/take';
import { compileFlowPlan } from '../flow/compile';
import type { PartId } from './types';

function makeMeta(): HarmonySceneMetadata {
  return {
    keyName: 'C',
    keyRootPc: 0,
    scaleId: 'minor',
    styleId: 'neoSoul',
    bpm: 96,
    seed: 4242,
    swing: 0.16,
    humanize: 0.08,
    voicingStyle: 'close',
    chordRhythmId: 'sustain',
    bassStyle: 'sustain',
    drumStyle: 'boomBap',
    progression: [
      { token: 'i', beats: 4 },
      { token: 'VI', beats: 4 },
      { token: 'III', beats: 4 },
      { token: 'VII', beats: 4 },
    ],
  };
}

function makeParts(bassPitch = 36): Record<PartId, HarmonyPartPayload> {
  return {
    chords: {
      part: 'chords',
      enabled: true,
      instrument: 'pad',
      volume: 0.75,
      notes: [
        { midi: 60, time: 0, duration: 3.9, velocity: 0.8 },
        { midi: 63, time: 0.02, duration: 3.88, velocity: 0.76 }, // fractional timing / strum
        { midi: 67, time: 4.5, duration: 4.0, velocity: 0.82 }, // syncopated / crosses bar boundary
      ],
    },
    arp: {
      part: 'arp',
      enabled: true,
      instrument: 'pluck',
      volume: 0.65,
      notes: [
        { midi: 72, time: 0, duration: 0.5, velocity: 0.7 },
        { midi: 75, time: 0.5, duration: 0.5, velocity: 0.68 },
      ],
    },
    bass: {
      part: 'bass',
      enabled: true,
      instrument: 'subBass',
      volume: 0.85,
      notes: [
        { midi: bassPitch, time: 0, duration: 2.0, velocity: 0.9 },
        { midi: bassPitch + 3, time: 3.75, duration: 0.5, velocity: 0.84 }, // pickup crossing bar 1 -> 2
      ],
    },
    drums: {
      part: 'drums',
      enabled: true,
      instrument: 'kitMpc808',
      volume: 0.8,
      notes: [
        { midi: 36, time: 0, duration: 0.25, velocity: 0.95 },
        { midi: 38, time: 1, duration: 0.25, velocity: 0.88 },
        { midi: 42, time: 0.5, duration: 0.2, velocity: 0.72 },
      ],
    },
  };
}

test('PR 07: Send to Scene (New) creates scene with 4 parts, preserves fractional timing and pickup notes, and assigns Bank B slot', () => {
  const sequences = createNightLineSequences();
  const res = applyHarmonySendToScene({
    request: {
      mode: 'new',
      sceneName: 'Neo-Soul Hook',
      selectedParts: ['chords', 'arp', 'bass', 'drums'],
      parts: makeParts(),
      loopBeats: 16,
      metadata: makeMeta(),
    },
    sequences,
    flowArrangement: null,
  });

  assert.equal(res.flowArrangement.scenes.length, 1);
  assert.equal(res.flowArrangement.nodes.length, 1);
  assert.equal(res.flowArrangement.startNodeId, res.flowArrangement.nodes[0].id);
  assert.equal(res.flowArrangement.bankBSlots?.[0], res.sceneId);
  assert.equal(res.clips.length, 4);

  // Verify fractional timing (0.02 beat) & boundary-crossing pickup note (3.75 + 0.5 = 4.25) preserved
  const chordsClip = res.clips.find((c) => c.part === 'chords')!;
  assert.equal(chordsClip.notes[1].time, 0.02);
  assert.equal(beatsToTicks(chordsClip.notes[1].time), Math.round(0.02 * 480));

  const bassClip = res.clips.find((c) => c.part === 'bass')!;
  assert.equal(bassClip.notes[1].time, 3.75);
  assert.equal(bassClip.notes[1].duration, 0.5);

  // Verify sequence has drum tracks + deduped pianoRoll notes (no duplicates)
  const createdSeq = res.sequences.find((s) => s.id === res.sequenceId)!;
  assert.equal(createdSeq.stepsCount, 64);
  assert.equal(createdSeq.tracks.length, 3); // kick, snare, closed hat
  assert.equal(createdSeq.pianoRollNotes?.length, 7); // 3 chords + 2 arp + 2 bass
});

test('PR 07: Replace selected parts updates ONLY bass while leaving chords/arp/drums and prior captured takes unchanged', () => {
  const sequences = createNightLineSequences();
  const first = applyHarmonySendToScene({
    request: {
      mode: 'new',
      sceneName: 'Verse Groove',
      selectedParts: ['chords', 'arp', 'bass', 'drums'],
      parts: makeParts(36),
      loopBeats: 16,
      metadata: makeMeta(),
    },
    sequences,
    flowArrangement: null,
  });

  // Capture a take before editing bass
  const compiled = compileFlowPlan(first.flowArrangement, first.sequences);
  assert.equal(compiled.ok, true);
  if (!compiled.ok) return;
  const buf = startTakeCapture(96, 54, 1);
  for (const sp of compiled.spans) {
    const sc = first.flowArrangement.scenes.find((s) => s.id === sp.sceneId)!;
    recordTakeSpanEntry(buf, {
      scene: sc,
      nodeId: sp.nodeId,
      startTick: sp.startTick,
      reason: sp.reason,
    });
  }
  const capturedTake = finalizeTakeCapture(buf, compiled.totalTicks, 'Before Bass Edit')!;

  // Replace ONLY bass with pitch 41
  const replaced = applyHarmonySendToScene({
    request: {
      mode: 'replace',
      sceneName: 'Verse Groove',
      targetSceneId: first.sceneId,
      selectedParts: ['bass'],
      parts: makeParts(41),
      loopBeats: 16,
      metadata: { ...makeMeta(), seed: 9999 },
    },
    sequences: first.sequences,
    flowArrangement: first.flowArrangement,
  });

  assert.equal(replaced.flowArrangement.scenes.length, 1);
  assert.equal(replaced.clips.length, 4);
  assert.equal(replaced.clips.find((c) => c.part === 'bass')?.notes[0].midi, 41);
  assert.equal(replaced.clips.find((c) => c.part === 'chords')?.notes[0].midi, 60);
  assert.equal(replaced.clips.find((c) => c.part === 'arp')?.notes[0].midi, 72);
  assert.equal(replaced.clips.find((c) => c.part === 'drums')?.notes.length, 3);

  // Prior captured take snapshot still retains original bass pitch 36
  const priorSceneSnap = capturedTake.sceneSnapshots?.find((s) => s.id === first.sceneId);
  assert.equal(priorSceneSnap?.harmonyClips?.find((c) => c.part === 'bass')?.notes[0].midi, 36);
});

test('PR 07: Duplicate scene creates independent variation while leaving target scene intact', () => {
  const sequences = createNightLineSequences();
  const flow = createNightLineFlowArrangement();

  const dup = applyHarmonySendToScene({
    request: {
      mode: 'duplicate',
      sceneName: 'Chorus Harmony Var',
      targetSceneId: 'scene-chorus',
      selectedParts: ['chords', 'arp'],
      parts: makeParts(),
      loopBeats: 16,
      metadata: makeMeta(),
    },
    sequences,
    flowArrangement: flow,
  });

  assert.equal(dup.flowArrangement.scenes.length, flow.scenes.length + 1);
  assert.equal(dup.flowArrangement.nodes.length, flow.nodes.length + 1);
  assert.notEqual(dup.sceneId, 'scene-chorus');
  assert.equal(dup.clips.length, 2);
});

function soundCheck() {
  const parts = makeParts();
  parts.chords.instrument = 'bell';
  parts.arp.notes[0].midi = 60; // the first chord and arp play the same pitch
  parts.drums.instrument = 'kitHouse';
  const result = applyHarmonySendToScene({
    request: {
      mode: 'new', sceneName: 'Sound Check', selectedParts: ['chords', 'arp', 'bass', 'drums'],
      parts, loopBeats: 16, metadata: makeMeta(),
    },
    sequences: [], flowArrangement: null,
  });
  return serializeProject({
    ...createNightLineProjectSnapshot(), sequences: result.sequences, songBlocks: [], liveLayers: [],
    activeSequenceId: result.sequenceId, flowArrangement: result.flowArrangement,
  });
}

test('a chord and an arp can sound different instruments on the same pitch and tick', () => {
  const doc = soundCheck();
  const notes = doc.sequences[0].pianoRollNotes!;
  const unison = notes.filter(n => n.step === 0 && n.midi === 60);
  assert.deepEqual(unison.map(n => n.harmonyInstrument).sort(), ['bell', 'pluck']);
  assert.equal(notes.find(n => n.midi === 36)?.harmonyInstrument, 'subBass');
  assert.deepEqual(doc.sequences[0].tracks.map(harmonyDrumMidi), [36, 38, 42]);
  assert.ok(doc.sequences[0].tracks.every(t => t.harmonyKit === 'kitHouse'));
});

test('instrument choices survive a file round trip even after note duplication and clip removal', () => {
  const doc = soundCheck();
  const seq = doc.sequences[0];
  delete seq.harmonyClips;
  seq.pianoRollNotes![0].id = 'new-note';
  const restored = deserializeProject(doc);
  assert.ok(restored.ok);
  assert.deepEqual(restored.project.sequences[0].pianoRollNotes, seq.pianoRollNotes);
  assert.equal(restored.project.sequences[0].tracks[0].harmonyKit, 'kitHouse');
});

test('older generated clips restore instrument routing without replacing edited notes or ordinary notes', () => {
  const doc = soundCheck();
  const seq = doc.sequences[0];
  for (const t of seq.tracks) delete t.harmonyKit;
  for (const n of seq.pianoRollNotes!) delete n.harmonyInstrument;
  const chord = seq.pianoRollNotes!.find(n => n.id.includes('-chords-'))!;
  chord.midi = 61;
  seq.pianoRollNotes!.push({ ...chord, id: 'manual', step: 3 });
  const restored = deserializeProject(doc);
  assert.ok(restored.ok);
  const result = restored.project.sequences[0];
  assert.equal(result.pianoRollNotes!.find(n => n.midi === 61)?.harmonyInstrument, 'bell');
  assert.equal(result.pianoRollNotes!.find(n => n.id === 'manual')?.harmonyInstrument, undefined);
  assert.equal(result.tracks[0].harmonyKit, 'kitHouse');
});
