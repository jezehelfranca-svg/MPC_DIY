import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FLOW_END_TARGET,
  TICKS_PER_BAR,
  TICKS_PER_SIXTEENTH,
  advanceOneFlowStep,
  compileFlowPlan,
  computeNextEligibleBarTick,
  convertTakeToSongBlocks,
  createFlowState,
  createNightLineFlowArrangement,
  createNightLineSequences,
  deleteTake,
  duplicateTake,
  finalizeTakeCapture,
  recordTakeSpanEntry,
  renameTake,
  requestSceneLaunch,
  resolveSpansToScheduledSteps,
  startTakeCapture,
  ticksToSeconds,
  toggleFlowHold,
  validateFlowArrangement,
  type FlowArrangement,
} from './index';

test('PR 03: all six Night Line routes produce expected bar counts (44/64/84 with bridge; 36/56/76 without)', () => {
  const sequences = createNightLineSequences();
  const cases: { passes: number; returnLimit: number; skipBridge: boolean; expectedBars: number }[] = [
    { passes: 1, returnLimit: 0, skipBridge: false, expectedBars: 44 },
    { passes: 2, returnLimit: 1, skipBridge: false, expectedBars: 64 },
    { passes: 3, returnLimit: 2, skipBridge: false, expectedBars: 84 },
    { passes: 1, returnLimit: 0, skipBridge: true, expectedBars: 36 },
    { passes: 2, returnLimit: 1, skipBridge: true, expectedBars: 56 },
    { passes: 3, returnLimit: 2, skipBridge: true, expectedBars: 76 },
  ];

  for (const c of cases) {
    const arr = createNightLineFlowArrangement({
      chorusReturnLimit: c.returnLimit,
      useAlternateExits: c.skipBridge,
    });
    const compiled = compileFlowPlan(arr, sequences);
    assert.equal(compiled.ok, true, `Expected valid plan for ${c.passes} passes (skipBridge=${c.skipBridge})`);
    if (!compiled.ok) continue;
    assert.equal(compiled.totalBars, c.expectedBars);
  }
});

test('PR 03: validation reports missing targets, duplicate IDs, unreachable nodes, and unbounded cycles with node names', () => {
  const sequences = createNightLineSequences();
  const base = createNightLineFlowArrangement();

  // 1. Missing target
  const missingTarget: FlowArrangement = {
    ...base,
    transitions: base.transitions.map((t) =>
      t.id === 'tr-outro-end' ? { ...t, targetNodeId: 'node-ghost' } : t
    ),
  };
  const r1 = validateFlowArrangement(missingTarget, sequences);
  assert.equal(r1.valid, false);
  assert.ok(r1.diagnostics.some((d) => d.code === 'missing-transition-target'));

  // 2. Unreachable node
  const withOrphan: FlowArrangement = {
    ...base,
    nodes: [
      ...base.nodes,
      { id: 'node-orphan', sceneId: 'scene-outro', label: 'Hidden Outro', localRepeats: 1, x: 0, y: 400 },
    ],
    transitions: [
      ...base.transitions,
      { id: 'tr-orphan-end', sourceNodeId: 'node-orphan', targetNodeId: FLOW_END_TARGET, rule: 'default', priority: 1 },
    ],
  };
  const r2 = validateFlowArrangement(withOrphan, sequences);
  assert.equal(r2.valid, true); // warning only
  assert.ok(r2.diagnostics.some((d) => d.code === 'unreachable-node' && d.message.includes('Hidden Outro')));

  // 3. Unbounded cycle (Outro loops back to Intro with default exit)
  const unbounded: FlowArrangement = {
    ...base,
    transitions: base.transitions.map((t) =>
      t.id === 'tr-outro-end' ? { ...t, targetNodeId: 'node-intro' } : t
    ),
  };
  const r3 = validateFlowArrangement(unbounded, sequences);
  assert.equal(r3.exportable, false);
  const cycleDiag = r3.diagnostics.find((d) => d.code === 'unbounded-cycle');
  assert.ok(cycleDiag, 'Expected unbounded-cycle diagnostic');
  assert.ok(cycleDiag.message.includes('Outro') && cycleDiag.message.includes('Intro'));

  // compileFlowPlan refuses to silently truncate an unbounded cycle
  const compiled = compileFlowPlan(unbounded, sequences);
  assert.equal(compiled.ok, false);
});

test('PR 03: moving a node canvas position never changes playback order or exits', () => {
  const sequences = createNightLineSequences();
  const orig = createNightLineFlowArrangement();
  const moved: FlowArrangement = {
    ...orig,
    nodes: orig.nodes.map((n) => (n.id === 'node-chorus' ? { ...n, x: 10, y: 900 } : n)),
  };
  const p1 = compileFlowPlan(orig, sequences);
  const p2 = compileFlowPlan(moved, sequences);
  assert.equal(p1.ok, true);
  assert.equal(p2.ok, true);
  if (!p1.ok || !p2.ok) return;
  assert.deepEqual(
    p1.spans.map((s) => [s.nodeId, s.startTick, s.endTick]),
    p2.spans.map((s) => [s.nodeId, s.startTick, s.endTick])
  );
});

test('PR 04: Hold repeats active scene without consuming counted return; manual launch clears Hold & supports cancel/replace', () => {
  const sequences = createNightLineSequences();
  const arr = createNightLineFlowArrangement({ chorusReturnLimit: 1 });
  let state = createFlowState(arr, { startNodeId: 'node-chorus' })!;
  assert.equal(state.currentNodeId, 'node-chorus');

  // Enable Hold during Chorus and run through all 8 bars (128 steps)
  state = toggleFlowHold(state, true);
  for (let i = 0; i < 128; i++) {
    const res = advanceOneFlowStep(state, arr, sequences)!;
    state = res.nextState;
  }
  // Should still be on Chorus at localStep 0 and countedReturn should still be 0!
  assert.equal(state.currentNodeId, 'node-chorus');
  assert.equal(state.localStep, 0);
  assert.equal(state.returnCounts['tr-chorus-return-verse'] ?? 0, 0);

  // Release Hold and complete one pass -> should now traverse countedReturn to Verse
  state = toggleFlowHold(state, false);
  for (let i = 0; i < 128; i++) {
    const res = advanceOneFlowStep(state, arr, sequences)!;
    state = res.nextState;
  }
  assert.equal(state.currentNodeId, 'node-verse');
  assert.equal(state.returnCounts['tr-chorus-return-verse'], 1);

  // Test launch cancel & replace
  state = toggleFlowHold(state, true);
  state = requestSceneLaunch(state, arr, { sceneId: 'scene-bridge' });
  assert.equal(state.hold, false, 'Manual launch must clear Hold');
  assert.equal(state.pendingLaunch?.sceneId, 'scene-bridge');

  // Replace with Outro
  state = requestSceneLaunch(state, arr, { sceneId: 'scene-outro' });
  assert.equal(state.pendingLaunch?.sceneId, 'scene-outro');

  // Second tap on Outro cancels
  state = requestSceneLaunch(state, arr, { sceneId: 'scene-outro' });
  assert.equal(state.pendingLaunch, null);
});

test('PR 04: Launch cutoff before vs after scheduler commits a bar boundary; no downbeat double-trigger', () => {
  // Bar 1 steps 0..15 committed -> scheduledThroughTick = 1920 -> bar 2 (tick 1920) is still eligible
  assert.equal(computeNextEligibleBarTick(1920), 1920);
  // Bar 2 step 0 committed -> scheduledThroughTick = 2040 -> bar 2 already committed, next eligible is bar 3 (tick 3840)
  assert.equal(computeNextEligibleBarTick(2040), 3840);
});

test('PR 04 + PR 06 Release 1 Gate: 1 bar Intro + 1 bar Chorus + 4 bars Outro = 6 bars (15s @ 96 BPM), live === offline', () => {
  const sequences = createNightLineSequences();
  const arr = createNightLineFlowArrangement();
  let state = createFlowState(arr)!;
  const capture = startTakeCapture(96, 54, 1);

  const sceneMap = new Map(arr.scenes.map((s) => [s.id, s]));
  recordTakeSpanEntry(capture, {
    scene: sceneMap.get(state.currentSceneId)!,
    nodeId: state.currentNodeId,
    startTick: 0,
    reason: 'start',
  });

  // Simulated live run tracking every scheduled step
  const liveSteps: { tick: number; sceneId: string; localStep: number }[] = [];
  let prevNodeId = state.currentNodeId;
  let prevLocalStep = 0;

  while (!state.ended && liveSteps.length < 2048) {
    // During bar 1 (e.g., after step 8 committed, scheduledThroughTick = 9 * 120 = 1080 < 1920), queue Chorus
    if (state.globalTick === 8 * TICKS_PER_SIXTEENTH) {
      state = requestSceneLaunch(state, arr, { sceneId: 'scene-chorus' });
      assert.equal(state.pendingLaunch?.targetTick, TICKS_PER_BAR);
      assert.equal(state.pendingLaunch?.targetBar, 2);
    }
    // During bar 2 (after step 20 committed, scheduledThroughTick = 21 * 120 = 2520 < 3840), queue Outro
    if (state.globalTick === 20 * TICKS_PER_SIXTEENTH) {
      state = requestSceneLaunch(state, arr, { sceneId: 'scene-outro' });
      assert.equal(state.pendingLaunch?.targetTick, 2 * TICKS_PER_BAR);
      assert.equal(state.pendingLaunch?.targetBar, 3);
    }

    const stepRes = advanceOneFlowStep(state, arr, sequences);
    if (!stepRes) break;

    const active = stepRes.activeState;
    if (stepRes.sectionChanged || active.currentNodeId !== prevNodeId || (active.localStep === 0 && prevLocalStep > 0)) {
      recordTakeSpanEntry(capture, {
        scene: sceneMap.get(active.currentSceneId)!,
        nodeId: active.currentNodeId,
        startTick: active.globalTick,
        reason: stepRes.enteredReason ?? 'defaultExit',
      });
    }

    liveSteps.push({
      tick: active.globalTick,
      sceneId: active.currentSceneId,
      localStep: active.localStep,
    });

    prevNodeId = active.currentNodeId;
    prevLocalStep = active.localStep;
    state = stepRes.nextState;
  }

  const take = finalizeTakeCapture(capture, state.globalTick, 'Shortened Gate Take');
  assert.ok(take);
  assert.equal(take.spans.length, 3);
  assert.deepEqual(
    take.spans.map((s) => ({ scene: s.sceneId, startBar: s.startTick / TICKS_PER_BAR, endBar: s.endTick / TICKS_PER_BAR })),
    [
      { scene: 'scene-intro', startBar: 0, endBar: 1 },
      { scene: 'scene-chorus', startBar: 1, endBar: 2 },
      { scene: 'scene-outro', startBar: 2, endBar: 6 },
    ]
  );
  assert.equal(take.endTick, 6 * TICKS_PER_BAR);
  assert.ok(Math.abs(ticksToSeconds(take.endTick, 96) - 15) < 0.001);

  // Offline resolver must produce exact step count (6 bars * 16 = 96 steps) and identical timing
  const offline = resolveSpansToScheduledSteps(take.spans, arr.scenes, sequences, 96, 54);
  assert.equal(offline.totalBars, 6);
  assert.equal(offline.events.length, 96);
  assert.ok(Math.abs(offline.totalDurationSec - 15) < 0.001);
  assert.equal(liveSteps.length, 96);

  // Partial-block Take-to-Song conversion must refuse silent rounding and explain why
  const conv = convertTakeToSongBlocks(take, arr.scenes, sequences);
  assert.equal(conv.ok, false);
  if (!conv.ok) {
    assert.ok(conv.partialSpanIds.length >= 2);
    assert.ok(conv.reason.includes('V2'));
  }

  // Whole-block plan converts cleanly to Song blocks
  const fullPlan = compileFlowPlan(arr, sequences);
  assert.equal(fullPlan.ok, true);
  if (fullPlan.ok) {
    const fullTake = finalizeTakeCapture(
      {
        bpm: 96,
        swing: 54,
        sourceRevision: 1,
        spans: fullPlan.spans,
        sceneSnapshots: sceneMap,
      },
      fullPlan.totalTicks,
      'Full 64-bar Plan'
    )!;
    const convFull = convertTakeToSongBlocks(fullTake, arr.scenes, sequences);
    assert.equal(convFull.ok, true);
    if (convFull.ok) {
      assert.equal(convFull.blocks.length, 16);
    }
  }

  // Take CRUD helpers
  let list = [take];
  list = renameTake(list, take.id, 'Live Set 1');
  assert.equal(list[0].name, 'Live Set 1');
  list = duplicateTake(list, take.id);
  assert.equal(list.length, 2);
  list = deleteTake(list, list[1].id);
  assert.equal(list.length, 1);
});
