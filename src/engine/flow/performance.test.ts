import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPianoRollStepMap, pianoRollOnsetSec } from '../pianoRoll';
import { serializeProject, deserializeProject } from '../projectStore';
import { createTimelineFromTake } from '../timeline';
import { computeSequenceSchedule, getPianoRollEndSec } from '../wavExporter';
import {
  advanceOneFlowStep, captureStopTick, convertTakeToSongBlocks, createFlowState,
  createNightLineFlowArrangement, createNightLineProjectSnapshot, createNightLineSequences,
  finalizeTakeCapture, recordTakeSpanEntry, relativeTakeSpans, requestSceneLaunch,
  resolveSpansToScheduledSteps, startTakeCapture,
} from './index';

test('a manual stop excludes an already scheduled but inaudible transition', () => {
  const arr = createNightLineFlowArrangement();
  const buf = startTakeCapture(120, 50, 1);
  recordTakeSpanEntry(buf, { scene: arr.scenes[0], nodeId: 'node-intro', startTick: 0, reason: 'start' });
  recordTakeSpanEntry(buf, { scene: arr.scenes[1], nodeId: 'node-verse', startTick: 1920, reason: 'manualLaunch' });
  const clock = { gridTime: 2, tick: 1920, stepSec: 0.125 };
  const stop = captureStopTick(clock, 1.9375, 2040);
  assert.equal(stop, 1860);
  const take = finalizeTakeCapture(buf, stop)!;
  assert.equal(take.spans.length, 1);
  assert.equal(take.endTick, 1860);
  assert.equal(captureStopTick(clock, 3, 2040), 2040);
  assert.equal(captureStopTick({ ...clock, tick: 0 }, 1.99, 120), 0);
});

test('capture partway through a scene has no silent lead-in and retains its final partial step', () => {
  const arr = createNightLineFlowArrangement();
  const seqs = createNightLineSequences();
  const buf = startTakeCapture(120, 50, 1);
  recordTakeSpanEntry(buf, {
    scene: arr.scenes[0], nodeId: 'node-intro', startTick: 2400, sourceOffsetTicks: 480, reason: 'start',
  });
  const take = finalizeTakeCapture(buf, 2580)!;
  const schedule = resolveSpansToScheduledSteps(relativeTakeSpans(take), arr.scenes, seqs, 120, 50);
  assert.deepEqual(schedule.events.map(e => [e.stepIdx, e.timeSec]), [[4, 0], [5, 0.125]]);
  assert.equal(schedule.totalDurationSec, 0.1875);
  const timeline = createTimelineFromTake(take, arr, seqs);
  assert.equal(timeline.totalTicks, 180);
  assert.equal(timeline.sectionMarkers[0].tick, 0);
  assert.ok(timeline.clips.some(c => c.trackId === 'trk-arp' && c.notes[0].startTick === 0));
  assert.equal(take.spans[0].startTick, 2400);
});

test('native Harmony clips resume from the captured loop position in the timeline', () => {
  const arr = createNightLineFlowArrangement();
  const scene = arr.scenes[0];
  scene.harmonyClips = [{
    id: 'clip', part: 'chords', lengthBeats: 2, volume: 1, instrument: 'keys',
    notes: [60, 65].map((midi, time) => ({ midi, time, duration: 0.5, velocity: 1 })),
  }];
  const buf = startTakeCapture(96, 50, 1);
  recordTakeSpanEntry(buf, { scene, nodeId: 'node-intro', startTick: 480, sourceOffsetTicks: 480, reason: 'start' });
  const take = finalizeTakeCapture(buf, 1440)!;
  const session = createTimelineFromTake(take, arr, createNightLineSequences());
  assert.deepEqual(session.clips[0].notes.map(n => [n.midi, n.startTick]), [[65, 0], [60, 480]]);
});

test('take conversion uses captured scene blocks after a graph edit', () => {
  const arr = createNightLineFlowArrangement();
  const scene = arr.scenes[0];
  const buf = startTakeCapture(96, 50, 1);
  recordTakeSpanEntry(buf, { scene, nodeId: 'node-intro', startTick: 0, reason: 'start' });
  const take = finalizeTakeCapture(buf, 7680)!;
  const original = scene.blocks[0].seqId;
  scene.blocks[0].seqId = arr.scenes[1].blocks[0].seqId;
  const result = convertTakeToSongBlocks(take, arr.scenes, createNightLineSequences());
  assert.ok(result.ok);
  assert.equal(result.blocks[0].seqId, original);
});

test('fractional piano-roll onsets and gates survive project save, lookup and WAV scheduling', () => {
  const project = createNightLineProjectSnapshot();
  const notes = [
    { id: 'swing', midi: 60, step: 1.5, durationSteps: 0.375, velocity: 0.9 },
    { id: 'last', midi: 72, step: 63.5, durationSteps: 0.5, velocity: 0.8 },
  ];
  project.sequences[0].pianoRollNotes = notes;
  const result = deserializeProject(serializeProject(project));
  assert.ok(result.ok);
  const seq = result.project.sequences[0];
  assert.deepEqual(seq.pianoRollNotes, notes);
  const map = buildPianoRollStepMap(seq.pianoRollNotes!);
  assert.equal(map.get(1)?.[0].step, 1.5);
  assert.equal(map.get(63)?.length, 1);
  const { events } = computeSequenceSchedule(seq, 120, 65, 4);
  const onset = pianoRollOnsetSec(1.5, events[1].timeSec, events[1].stepWindowSec!);
  assert.equal(onset, (events[1].timeSec + events[2].timeSec) / 2);
  assert.equal(getPianoRollEndSec([events[1]]), onset + 0.375 * 0.125);
  assert.equal(getPianoRollEndSec([{ ...events[1], spanEndSec: onset }]), 0);
});

test('queueing a second node of the same scene replaces the first target', () => {
  const arr = createNightLineFlowArrangement();
  const chorus = arr.nodes.find(n => n.id === 'node-chorus')!;
  arr.nodes.push({ ...chorus, id: 'other' });
  const state = requestSceneLaunch(createFlowState(arr)!, arr, { nodeId: chorus.id, sceneId: chorus.sceneId });
  const queued = requestSceneLaunch(state, arr, { nodeId: 'other', sceneId: chorus.sceneId });
  assert.equal(queued.pendingLaunch?.nodeId, 'other');
});

test('cancelling a launch after the last step restores the normal next section', () => {
  const arr = createNightLineFlowArrangement();
  const sequences = createNightLineSequences();
  const lastIntroStep = { ...createFlowState(arr)!, globalTick: 7560, scheduledThroughTick: 7560, localStep: 63 };
  const target = { nodeId: 'node-outro' };
  const queued = requestSceneLaunch(lastIntroStep, arr, target);
  const boundary = advanceOneFlowStep(queued, arr, sequences)!.nextState;
  const cancelled = requestSceneLaunch(boundary, arr, target);
  const next = advanceOneFlowStep(cancelled, arr, sequences)!;
  assert.equal(next.activeState.currentNodeId, 'node-verse');
  assert.equal(next.activeState.localStep, 0);
});
