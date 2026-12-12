import test from 'node:test';
import assert from 'node:assert/strict';
import { TICKS_PER_BAR, ticksToSeconds } from '../flow/model';
import { createDefaultPadConfigs, DEMO_SEQUENCES } from '../sequencerLogic';
import { DEFAULT_PATCH } from '../patchDesigner';
import {
  decodeProjectAudio,
  parseProjectJsonString,
  projectToJsonString,
  serializeProject,
  type ProjectSnapshot,
} from '../projectStore';
import {
  addAudioTrack,
  addTakeTransientMarker,
  appendAudioTakeToTrack,
  applyTrimAndFadesPcm,
  collectAudioPlaybackSlicesInWindow,
  collectReferencedTimelineAudioIds,
  computeBarLockedCycleStartsSec,
  computeStretchRatio,
  computeWaveformPeaks,
  createDefaultLoopEditConfig,
  detectTransients,
  estimateLoopBpm,
  freezeTakeLoopAudio,
  removeTakeTransientMarker,
  renderLoopEditPcm,
  synthesizeFourBarDrumLoop,
  timeStretchPcmPitchPreserving,
  timeStretchPcmRepitch,
  toggleTakeLoopBypass,
  unfreezeTakeLoopAudio,
  updateTakeLoopEdit,
  type TimelineSession,
} from './index';

function createBaseSession(bpm = 128, bars = 20): TimelineSession {
  return {
    id: 'tl-loop-test',
    name: 'Loop Edit Session',
    sourceType: 'custom',
    bpm,
    swing: 50,
    totalTicks: bars * TICKS_PER_BAR,
    loopEnabled: false,
    loopStartTick: 0,
    loopEndTick: bars * TICKS_PER_BAR,
    tracks: [
      {
        id: 'trk-chords',
        name: 'Chords',
        kind: 'chords',
        color: 'sky',
        inputSource: 'keys',
        armed: false,
        monitor: true,
        muted: false,
        solo: false,
        gain: 0.85,
        pan: 0,
        reverbSend: 0.15,
        delaySend: 0.05,
        instrument: 'pad',
        midiChannel: 0,
        midiProgram: 4,
      },
    ],
    clips: [],
    sectionMarkers: [],
  };
}

function makeProjectSnapshot(
  session: TimelineSession,
  timelineAudio: ProjectSnapshot['timelineAudio']
): ProjectSnapshot {
  return {
    name: 'Loop Warp Project',
    padBanks: createDefaultPadConfigs(),
    sequences: structuredClone(DEMO_SEQUENCES),
    activeSequenceId: DEMO_SEQUENCES[0].id,
    songBlocks: [{ id: 'b1', seqId: DEMO_SEQUENCES[0].id, repeats: 1 }],
    liveLayers: [],
    patch: DEFAULT_PATCH,
    mixer: { drumVolume: 0.9, synthVolume: 0.8, masterVolume: 1, drumMuted: false, synthMuted: false },
    timelineSession: session,
    timelineAudio,
    savedAt: new Date('2026-12-12T12:00:00.000Z'),
  };
}

test('Loop Editing: source BPM estimation and transient detection accurately locate beat onsets on a 4-bar drum loop', () => {
  const loop = synthesizeFourBarDrumLoop(100, 22050);
  assert.ok(Math.abs(loop.durationSec - 9.6) < 1e-4, '4 bars at 100 BPM = 9.6s');
  assert.equal(estimateLoopBpm(loop.durationSec, 4), 100);

  const transients = detectTransients(loop.channels, loop.sampleRate, 0.55);
  assert.ok(transients.length >= 12, `expected at least 12 transients across 16 beats, got ${transients.length}`);

  // Every quarter-note downbeat/backbeat (0.0s, 0.6s, 1.2s, ...) should have a detected transient within ±25ms
  let matchedBeats = 0;
  for (const beatSec of loop.expectedBeatTimesSec) {
    const hasNear = transients.some((t) => Math.abs(t - beatSec) <= 0.025);
    if (hasNear) matchedBeats++;
  }
  assert.ok(
    matchedBeats >= 14,
    `expected at least 14/16 beat transients within 25ms, matched ${matchedBeats}/16`
  );

  // Higher sensitivity finds at least as many transients as low sensitivity
  const lowSens = detectTransients(loop.channels, loop.sampleRate, 0.2);
  const highSens = detectTransients(loop.channels, loop.sampleRate, 0.9);
  assert.ok(highSens.length >= lowSens.length);
});

test('Loop Editing: non-destructive trim and cosine fades never mutate source PCM', () => {
  const sr = 20000;
  const src = new Float32Array(sr * 2).fill(0.8); // 2.0s constant signal
  const srcCopy = src.slice();

  const out = applyTrimAndFadesPcm([src], sr, 0.25, 1.25, 0.1, 0.1);
  // Original untouched
  assert.deepEqual(src, srcCopy);
  // Exact 1.0s trimmed length
  assert.equal(out[0].length, sr);
  // First & last samples tapered to 0, middle stays at unity 0.8
  assert.ok(Math.abs(out[0][0]) < 1e-4, 'fade-in starts at 0');
  assert.ok(Math.abs(out[0][out[0].length - 1]) < 1e-4, 'fade-out ends at 0');
  assert.ok(Math.abs(out[0][Math.floor(sr / 2)] - 0.8) < 1e-4, 'mid-loop amplitude untouched');
});

test('Loop Editing acceptance: a known 4-bar loop follows target tempo across repeats with ZERO cumulative drift', () => {
  const sourceBpm = 100;
  const targetBpm = 128;
  const loop = synthesizeFourBarDrumLoop(sourceBpm, 22050);
  const transients = detectTransients(loop.channels, loop.sampleRate, 0.55);

  const ratio = computeStretchRatio(sourceBpm, targetBpm);
  assert.ok(Math.abs(ratio - 1.28) < 1e-6);

  // Pitch-preserving WSOLA stretch outputs exact target duration for 4 bars @ 128 BPM (7.500s)
  const expectedTargetSec = ticksToSeconds(TICKS_PER_BAR * 4, targetBpm); // 7.5s
  const stretched = timeStretchPcmPitchPreserving(loop.channels, loop.sampleRate, ratio, transients);
  const actualSec = stretched.channels[0].length / loop.sampleRate;
  assert.ok(
    Math.abs(actualSec - expectedTargetSec) < 0.001,
    `WSOLA duration ${actualSec}s must match target 4-bar duration ${expectedTargetSec}s within 1ms`
  );
  // CPU telemetry is measured and well faster than realtime
  assert.ok(stretched.renderMs > 0);
  assert.ok(
    stretched.realtimeCpuPercent < 100,
    `WSOLA render should run faster than realtime, got ${stretched.realtimeCpuPercent}% RT CPU`
  );

  // Classic repitch mode also hits exact target length
  const repitched = timeStretchPcmRepitch(loop.channels, loop.sampleRate, ratio);
  assert.equal(repitched.channels[0].length, stretched.channels[0].length);

  // Schedule 4 consecutive repeats (16 bars total) on the timeline and assert 0.000ms drift on every cycle!
  let { session, track } = addAudioTrack(createBaseSession(targetBpm, 20), {
    id: 'trk-loop',
    name: 'Drum Loop',
  });
  const appended = appendAudioTakeToTrack(session, track.id, {
    id: 'take-loop-1',
    name: '4-Bar Break',
    audioAssetId: 'asset-break-100',
    startTick: 0,
    lengthTicks: TICKS_PER_BAR * 4,
    durationSec: loop.durationSec,
    sampleRate: loop.sampleRate,
    channels: loop.channels.length,
    latencyCompMs: 0,
    waveformPeaks: computeWaveformPeaks(loop.channels, 64),
  });
  session = appended.session;
  session = updateTakeLoopEdit(session, track.id, 'take-loop-1', {
    ...createDefaultLoopEditConfig(loop.durationSec, targetBpm, transients, 4),
    sourceBpm,
    barsCount: 4,
    loopRepeats: 4, // 4 x 4 = 16 bars
    followProjectTempo: true,
    stretchMode: 'granular',
  });

  // Collect audio playback slices across all 16 bars in realistic 120-tick (1/16th) scheduler windows
  const allSlices = [];
  for (let tick = 0; tick < TICKS_PER_BAR * 16; tick += 120) {
    const chunk = collectAudioPlaybackSlicesInWindow(
      session,
      tick,
      tick + 120,
      targetBpm,
      [],
      true,
      tick === 0
    );
    allSlices.push(...chunk);
  }

  assert.equal(allSlices.length, 4, '4 repeats emit exactly 4 bar-locked loop cycles');
  const expectedCycleStartsSec = computeBarLockedCycleStartsSec(0, 4, 4, targetBpm);
  assert.deepEqual(expectedCycleStartsSec, [0, 7.5, 15, 22.5]);

  allSlices.forEach((slice, idx) => {
    const actualStartSec = ticksToSeconds(slice.startTick, targetBpm);
    assert.equal(slice.startTick, idx * 4 * TICKS_PER_BAR);
    assert.ok(
      Math.abs(actualStartSec - expectedCycleStartsSec[idx]) < 1e-9,
      `cycle ${idx} start drift must be 0.000ms`
    );
    assert.ok(Math.abs((slice.playbackRate ?? 1) - 1.28) < 1e-6);
    assert.equal(slice.isFrozen, false);
    assert.equal(slice.isBypassed, false);
  });
});

test('Loop Editing acceptance: Freeze switches to pre-rendered buffer with CPU metrics, and Bypass restores exact source audio', () => {
  const sourceBpm = 100;
  const targetBpm = 120;
  const loop = synthesizeFourBarDrumLoop(sourceBpm, 22050);
  const transients = detectTransients(loop.channels, loop.sampleRate, 0.55);

  let { session, track } = addAudioTrack(createBaseSession(targetBpm, 16), {
    id: 'trk-loop',
    name: 'Breakbeat',
  });
  session = appendAudioTakeToTrack(session, track.id, {
    id: 'take-1',
    name: 'Break 100',
    audioAssetId: 'asset-src',
    startTick: 0,
    lengthTicks: TICKS_PER_BAR * 4,
    durationSec: loop.durationSec,
    sampleRate: loop.sampleRate,
    channels: loop.channels.length,
    latencyCompMs: 0,
    waveformPeaks: computeWaveformPeaks(loop.channels, 64),
  }).session;

  session = updateTakeLoopEdit(session, track.id, 'take-1', {
    ...createDefaultLoopEditConfig(loop.durationSec, targetBpm, transients, 4),
    sourceBpm,
    barsCount: 4,
    loopRepeats: 2,
    trimStartSec: 0.2,
    trimEndSec: loop.durationSec - 0.1,
    fadeInSec: 0.04,
    fadeOutSec: 0.06,
    followProjectTempo: true,
    stretchMode: 'granular',
  });

  // Render & Freeze
  const cfg = session.tracks.find((t) => t.id === track.id)!.takeLanes![0].loopEdit!;
  const rendered = renderLoopEditPcm(
    { sampleRate: loop.sampleRate, channels: loop.channels },
    cfg,
    targetBpm
  );
  assert.equal(rendered.bypassed, false);
  assert.ok(rendered.renderMs > 0);
  assert.ok(rendered.realtimeCpuPercent > 0);

  session = freezeTakeLoopAudio(session, track.id, 'take-1', {
    frozenAudioAssetId: 'asset-frozen',
    frozenWaveformPeaks: rendered.peaks,
    frozenAtBpm: targetBpm,
    frozenDurationSec: rendered.durationSec,
    lastRenderCpuMs: rendered.renderMs,
    lastRenderRealtimePercent: rendered.realtimeCpuPercent,
  });

  // Frozen playback schedules the frozen buffer at playbackRate 1.0 (zero live stretch DSP)
  const frozenSlices = collectAudioPlaybackSlicesInWindow(
    session,
    0,
    TICKS_PER_BAR * 8,
    targetBpm,
    [],
    true,
    true
  );
  assert.equal(frozenSlices.length, 2);
  assert.equal(frozenSlices[0].audioAssetId, 'asset-frozen');
  assert.equal(frozenSlices[0].playbackRate, 1.0);
  assert.equal(frozenSlices[0].isFrozen, true);

  // BYPASS: immediately restores untouched source audio!
  session = toggleTakeLoopBypass(session, track.id, 'take-1');
  const bypassedCfg = session.tracks.find((t) => t.id === track.id)!.takeLanes![0].loopEdit!;
  assert.equal(bypassedCfg.bypass, true);

  const bypassRender = renderLoopEditPcm(
    { sampleRate: loop.sampleRate, channels: loop.channels },
    bypassedCfg,
    targetBpm
  );
  assert.equal(bypassRender.bypassed, true);
  assert.equal(bypassRender.stretchRatio, 1);
  assert.deepEqual(bypassRender.channels[0], loop.channels[0], 'Bypass must restore bit-identical source audio');
  assert.deepEqual(bypassRender.channels[1], loop.channels[1]);

  const bypassSlices = collectAudioPlaybackSlicesInWindow(
    session,
    0,
    TICKS_PER_BAR * 8,
    targetBpm,
    [],
    true,
    true
  );
  assert.equal(bypassSlices.length, 1);
  assert.equal(bypassSlices[0].audioAssetId, 'asset-src');
  assert.equal(bypassSlices[0].playbackRate, 1.0);
  assert.equal(bypassSlices[0].isFrozen, false);
  assert.equal(bypassSlices[0].isBypassed, true);

  // Un-bypassing restores the frozen loop immediately, and Unfreeze returns cleanly to live mode
  session = toggleTakeLoopBypass(session, track.id, 'take-1');
  session = unfreezeTakeLoopAudio(session, track.id, 'take-1');
  const liveSlices = collectAudioPlaybackSlicesInWindow(
    session,
    0,
    TICKS_PER_BAR * 4,
    targetBpm,
    [],
    true,
    true
  );
  assert.equal(liveSlices[0].audioAssetId, 'asset-src');
  assert.ok(Math.abs((liveSlices[0].playbackRate ?? 1) - 1.2) < 1e-6);

  // Adding and removing a custom transient marker works cleanly
  const beforeCount = session.tracks.find((t) => t.id === track.id)!.takeLanes![0].loopEdit!.transientMarkersSec.length;
  session = addTakeTransientMarker(session, track.id, 'take-1', 0.333);
  const afterAdd = session.tracks.find((t) => t.id === track.id)!.takeLanes![0].loopEdit!.transientMarkersSec;
  assert.equal(afterAdd.length, beforeCount + 1);
  const addedIdx = afterAdd.findIndex((m) => Math.abs(m - 0.333) < 1e-4);
  assert.ok(addedIdx >= 0);
  session = removeTakeTransientMarker(session, track.id, 'take-1', addedIdx);
  assert.equal(
    session.tracks.find((t) => t.id === track.id)!.takeLanes![0].loopEdit!.transientMarkersSec.length,
    beforeCount
  );
});

test('Loop Editing persistence: V2 project save/reopen preserves source audio, frozen audio, transients, trim, fades, and CPU stats', () => {
  const loop = synthesizeFourBarDrumLoop(100, 16000);
  const transients = detectTransients(loop.channels, loop.sampleRate, 0.55);
  let { session, track } = addAudioTrack(createBaseSession(112, 12), { id: 'trk-drums', name: 'Loop' });
  session = appendAudioTakeToTrack(session, track.id, {
    id: 'take-loop',
    name: 'Break 100',
    audioAssetId: 'asset-loop-src',
    startTick: 0,
    lengthTicks: TICKS_PER_BAR * 4,
    durationSec: loop.durationSec,
    sampleRate: loop.sampleRate,
    channels: loop.channels.length,
    latencyCompMs: 0,
    waveformPeaks: computeWaveformPeaks(loop.channels, 48),
  }).session;

  session = updateTakeLoopEdit(session, track.id, 'take-loop', {
    ...createDefaultLoopEditConfig(loop.durationSec, 112, transients, 4),
    sourceBpm: 100,
    barsCount: 4,
    loopRepeats: 2,
    trimStartSec: 0.1,
    trimEndSec: loop.durationSec - 0.1,
    fadeInSec: 0.02,
    fadeOutSec: 0.03,
  });

  const rendered = renderLoopEditPcm(
    { sampleRate: loop.sampleRate, channels: loop.channels },
    session.tracks.find((t) => t.id === track.id)!.takeLanes![0].loopEdit!,
    112
  );
  session = freezeTakeLoopAudio(session, track.id, 'take-loop', {
    frozenAudioAssetId: 'asset-loop-frz',
    frozenWaveformPeaks: rendered.peaks,
    frozenAtBpm: 112,
    frozenDurationSec: rendered.durationSec,
    lastRenderCpuMs: rendered.renderMs,
    lastRenderRealtimePercent: rendered.realtimeCpuPercent,
  });

  const refs = collectReferencedTimelineAudioIds(session);
  assert.deepEqual([...refs].sort(), ['asset-loop-frz', 'asset-loop-src']);

  const serialized = serializeProject(
    makeProjectSnapshot(session, {
      'asset-loop-src': { sampleRate: loop.sampleRate, channels: loop.channels },
      'asset-loop-frz': { sampleRate: rendered.sampleRate, channels: rendered.channels },
    }),
    { includeAudio: true }
  );

  const parsed = parseProjectJsonString(projectToJsonString(serialized));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.warnings, []);

  const restoredTake = parsed.project.timelineSession!.tracks.find((t) => t.id === 'trk-drums')!.takeLanes![0];
  assert.equal(restoredTake.loopEdit?.sourceBpm, 100);
  assert.equal(restoredTake.loopEdit?.loopRepeats, 2);
  assert.equal(restoredTake.loopEdit?.frozen, true);
  assert.equal(restoredTake.loopEdit?.frozenAudioAssetId, 'asset-loop-frz');
  assert.equal(restoredTake.loopEdit?.transientMarkersSec.length, transients.length);

  const decoded = decodeProjectAudio(parsed.project);
  assert.ok(decoded['asset-loop-src'], 'source loop audio preserved');
  assert.ok(decoded['asset-loop-frz'], 'frozen stretched audio preserved');
  assert.equal(decoded['asset-loop-frz'].channels[0].length, rendered.channels[0].length);
});
