import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSongTotalBars,
  getStackLengthSteps,
  resolveLayerStack,
  type SongBlock,
} from '../../sequencerLogic';
import { computeSongSchedule } from '../../wavExporter';
import { deserializeProject, serializeProject } from '../../projectStore';
import { collectDueSteps, nearestStep } from '../../transportClock';
import {
  NIGHT_LINE_BPM,
  createNightLineProjectSnapshot,
  createNightLineSequences,
  createNightLineSongBlocks,
} from './nightLine';

test('PR 01: Night Line fixture loads with zero warnings, 11 unique sequences and 16 blocks', () => {
  const snapshot = createNightLineProjectSnapshot({ includeFlow: false });
  assert.equal(snapshot.sequences.length, 11);
  assert.equal(new Set(snapshot.sequences.map((s) => s.id)).size, 11);
  assert.equal(snapshot.songBlocks.length, 16);

  const serialized = serializeProject(snapshot, { includeAudio: false });
  const parsed = deserializeProject(serialized);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.warnings, []);
  assert.equal(parsed.project.sequences.length, 11);
  assert.equal(parsed.project.songBlocks.length, 16);
});

test('PR 01: Night Line one-pass schedule has 1,024 sixteenth-note positions over 64 bars at 96 BPM (160s)', () => {
  const sequences = createNightLineSequences();
  const blocks = createNightLineSongBlocks();
  const totalBars = computeSongTotalBars(blocks, sequences);
  assert.equal(totalBars, 64);

  const schedule = computeSongSchedule(blocks, sequences, NIGHT_LINE_BPM, 50);
  assert.equal(schedule.totalBars, 64);
  assert.equal(schedule.events.length, 1024);
  assert.ok(Math.abs(schedule.totalDurationSec - 160) < 0.001);
});

test('PR 01: regression tests for layered loops, muted layers, repeats, and missing references', () => {
  const sequences = createNightLineSequences();
  const seqA = sequences[0]; // 64 steps (4 bars)
  const seqB = { ...sequences[1], id: 'short-1bar', stepsCount: 16 };
  const allSeqs = [...sequences, seqB];

  // Layered stack with one active layer and one muted layer
  const stack = resolveLayerStack(
    seqA.id,
    [
      { seqId: seqB.id, muted: false, volume: 0.75 },
      { seqId: sequences[2].id, muted: true, volume: 1.0 },
      { seqId: 'non-existent-seq', muted: false, volume: 1.0 },
    ],
    allSeqs
  );
  assert.equal(stack.length, 2);
  assert.equal(stack[0].seq.id, seqA.id);
  assert.equal(stack[1].seq.id, seqB.id);
  assert.equal(stack[1].volume, 0.75);
  assert.equal(getStackLengthSteps(stack), 64);

  // Repeats & missing block reference handling
  const blocks: SongBlock[] = [
    { id: 'b1', seqId: seqB.id, repeats: 3, layers: [{ seqId: seqA.id, muted: false, volume: 0.8 }] },
    { id: 'b-missing', seqId: 'missing-id', repeats: 2 },
  ];
  // Block 1 stack length = max(16, 64) = 64 steps = 4 bars * 3 repeats = 12 bars; missing block contributes 0
  assert.equal(computeSongTotalBars(blocks, allSeqs), 12);
  const sched = computeSongSchedule(blocks, allSeqs, 120, 50);
  assert.equal(sched.totalBars, 12);
  // 2 layers * 64 steps * 3 repeats = 384 events
  assert.equal(sched.events.length, 384);
});

test('PR 01: transportClock deterministic lookahead and nearest-step quantization', () => {
  const res = collectDueSteps({
    nextGridTime: 0,
    nextStep: 0,
    now: 0.2,
    bpm: 120, // 16th = 0.125s
    swing: 50,
    wrapAt: 16,
    lookahead: 0.1,
  });
  // Due grid times < 0.30s: 0.000, 0.125, 0.250 -> 3 steps
  assert.equal(res.due.length, 3);
  assert.equal(res.nextStep, 3);
  const timeline = res.due.map((d) => ({ time: d.time, localStep: d.step }));
  assert.equal(nearestStep(timeline, 0.11), 1);
});
