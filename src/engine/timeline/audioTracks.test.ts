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
import { recordAutomationPoint } from '../automation';
import {
  addAudioTrack,
  appendAudioTakeToTrack,
  clampLatencyMs,
  collectAudioPlaybackSlicesInWindow,
  collectReferencedTimelineAudioIds,
  compensateRecordingLatency,
  computeWaveformPeaks,
  DEFAULT_RECORDING_LATENCY_MS,
  isTickInsidePunchRange,
  promoteTakeToFullComp,
  removeAudioTakeLane,
  resolvePunchWindow,
  secondsToTicks,
  selectTakeForCompRange,
  setTimelinePunchRange,
  splitCompRegionAtTick,
  synthesizeVocalTestPhrase,
} from './audioTracks';
import { addTimelineTrack, updateTimelineTrack } from './operations';
import { collectTimelineEventsInWindow } from './playback';
import type { TimelineSession } from './model';

function createBaseSession(bpm = 120, bars = 8): TimelineSession {
  return {
    id: 'tl-test',
    name: 'Vocal Overdub Session',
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

function makeProjectSnapshot(session: TimelineSession, timelineAudio: ProjectSnapshot['timelineAudio']): ProjectSnapshot {
  return {
    name: 'Vocal Session',
    padBanks: createDefaultPadConfigs(),
    sequences: structuredClone(DEMO_SEQUENCES),
    activeSequenceId: DEMO_SEQUENCES[0].id,
    songBlocks: [{ id: 'b1', seqId: DEMO_SEQUENCES[0].id, repeats: 1 }],
    liveLayers: [],
    patch: DEFAULT_PATCH,
    mixer: { drumVolume: 0.9, synthVolume: 0.8, masterVolume: 1, drumMuted: false, synthMuted: false },
    timelineSession: session,
    timelineAudio,
    savedAt: new Date('2026-12-12T10:00:00.000Z'),
  };
}

test('PR 12: addAudioTrack defaults monitoring OFF, inputSource audio, and safe latency calibration', () => {
  const base = createBaseSession(120, 8);
  const { session, track } = addAudioTrack(base, { name: 'Lead Vocal' });

  assert.equal(track.kind, 'audio');
  assert.equal(track.inputSource, 'audio');
  assert.equal(track.instrument, 'audio');
  assert.equal(track.monitor, false, 'monitoring MUST default to OFF to prevent feedback loops');
  assert.equal(track.armed, true);
  assert.equal(track.latencyOffsetMs, DEFAULT_RECORDING_LATENCY_MS);
  assert.deepEqual(track.takeLanes, []);
  assert.deepEqual(track.compRegions, []);
  assert.equal(session.tracks.length, base.tracks.length + 1);

  // Also ensure addTimelineTrack(..., kind: 'audio') obeys monitor: false
  const viaGeneric = addTimelineTrack(base, { kind: 'audio', name: 'Guitar DI' });
  const addedTrack = viaGeneric.tracks[viaGeneric.tracks.length - 1];
  assert.equal(addedTrack.kind, 'audio');
  assert.equal(addedTrack.monitor, false);
  assert.equal(addedTrack.instrument, 'audio');
});

test('PR 12: latency calibration clamps bounds and trims exact leading samples without destroying short takes', () => {
  assert.equal(clampLatencyMs(-20), 0);
  assert.equal(clampLatencyMs(999), 250);
  assert.equal(clampLatencyMs(NaN), DEFAULT_RECORDING_LATENCY_MS);
  assert.equal(clampLatencyMs(64.6), 65);

  // 48 kHz, 50 ms latency => exactly 2400 leading samples trimmed
  const sr = 48000;
  const total = 4800;
  const ch = new Float32Array(total);
  for (let i = 0; i < total; i++) ch[i] = i;

  const trimmed = compensateRecordingLatency([ch], sr, 50);
  assert.equal(trimmed[0].length, 2400);
  assert.equal(trimmed[0][0], 2400);
  assert.equal(trimmed[0][2399], 4799);

  // Short buffer must never become empty
  const shortBuf = new Float32Array(128).fill(0.5);
  const safeShort = compensateRecordingLatency([shortBuf], sr, 200);
  assert.ok(safeShort[0].length > 0, 'short recording retains audio rather than collapsing to 0 frames');
});

test('PR 12: punch-in / punch-out bounds clamp cleanly and gate recording ticks', () => {
  let session = createBaseSession(120, 8);
  assert.equal(resolvePunchWindow(session).enabled, false);
  assert.equal(isTickInsidePunchRange(0, session), true);

  session = setTimelinePunchRange(session, {
    enabled: true,
    startTick: TICKS_PER_BAR * 2,
    endTick: TICKS_PER_BAR * 4,
  });
  const punch = resolvePunchWindow(session);
  assert.equal(punch.enabled, true);
  assert.equal(punch.startTick, TICKS_PER_BAR * 2);
  assert.equal(punch.endTick, TICKS_PER_BAR * 4);

  assert.equal(isTickInsidePunchRange(TICKS_PER_BAR * 1, session), false);
  assert.equal(isTickInsidePunchRange(TICKS_PER_BAR * 2, session), true);
  assert.equal(isTickInsidePunchRange(TICKS_PER_BAR * 3, session), true);
  assert.equal(isTickInsidePunchRange(TICKS_PER_BAR * 4, session), false);

  // Swapped or out-of-range bounds clamp safely inside totalTicks
  session = setTimelinePunchRange(session, {
    enabled: true,
    startTick: TICKS_PER_BAR * 100,
    endTick: 0,
  });
  const clamped = resolvePunchWindow(session);
  assert.ok(clamped.endTick > clamped.startTick);
  assert.ok(clamped.endTick <= session.totalTicks);
});

test('PR 12: multi-take recording and reversible phrase comping preserve all source takes and emit exact audio slices', () => {
  const bpm = 120;
  const barSec = ticksToSeconds(TICKS_PER_BAR, bpm); // 2.0s at 120 BPM
  const fourBarSec = barSec * 4; // 8.0s

  let { session, track } = addAudioTrack(createBaseSession(bpm, 8), { id: 'trk-vox', name: 'Lead Vocal' });

  const pcm1 = synthesizeVocalTestPhrase(22050, fourBarSec, 1);
  const pcm2 = synthesizeVocalTestPhrase(22050, fourBarSec, 2);

  const rec1 = appendAudioTakeToTrack(session, track.id, {
    id: 'take-1',
    name: 'Take 1',
    audioAssetId: 'asset-vox-1',
    startTick: 0,
    lengthTicks: TICKS_PER_BAR * 4,
    durationSec: fourBarSec,
    sampleRate: pcm1.sampleRate,
    channels: pcm1.channels.length,
    latencyCompMs: 45,
    waveformPeaks: computeWaveformPeaks(pcm1.channels, 48),
  });
  session = rec1.session;

  const rec2 = appendAudioTakeToTrack(session, track.id, {
    id: 'take-2',
    name: 'Take 2',
    audioAssetId: 'asset-vox-2',
    startTick: 0,
    lengthTicks: TICKS_PER_BAR * 4,
    durationSec: fourBarSec,
    sampleRate: pcm2.sampleRate,
    channels: pcm2.channels.length,
    latencyCompMs: 45,
    waveformPeaks: computeWaveformPeaks(pcm2.channels, 48),
  });
  session = rec2.session;

  // Both takes are retained non-destructively; newest take covers 0..4 bars initially
  let voxTrack = session.tracks.find((t) => t.id === track.id)!;
  assert.equal(voxTrack.takeLanes?.length, 2);
  assert.equal(voxTrack.compRegions?.length, 1);
  assert.equal(voxTrack.compRegions?.[0].takeId, 'take-2');

  // Switch full comp to Take 1, then replace ONLY Bar 3 (ticks 2..3 bars) with Take 2
  session = promoteTakeToFullComp(session, track.id, 'take-1');
  session = selectTakeForCompRange(session, track.id, 'take-2', TICKS_PER_BAR * 2, TICKS_PER_BAR * 3);

  voxTrack = session.tracks.find((t) => t.id === track.id)!;
  assert.equal(voxTrack.takeLanes?.length, 2, 'both takes remain intact');
  assert.deepEqual(
    voxTrack.compRegions?.map((r) => [r.takeId, r.startTick, r.endTick]),
    [
      ['take-1', 0, TICKS_PER_BAR * 2],
      ['take-2', TICKS_PER_BAR * 2, TICKS_PER_BAR * 3],
      ['take-1', TICKS_PER_BAR * 3, TICKS_PER_BAR * 4],
    ]
  );

  // Verify scheduled playback slices match the 3 comped phrases with exact offsets into each source take
  const slices = collectAudioPlaybackSlicesInWindow(session, 0, TICKS_PER_BAR * 4, bpm, [], true, true);
  assert.equal(slices.length, 3);
  assert.equal(slices[0].audioAssetId, 'asset-vox-1');
  assert.equal(slices[0].startTick, 0);
  assert.ok(Math.abs(slices[0].audioOffsetSec - 0) < 1e-6);
  assert.ok(Math.abs(slices[0].playDurationSec - barSec * 2) < 1e-4);

  assert.equal(slices[1].audioAssetId, 'asset-vox-2');
  assert.equal(slices[1].startTick, TICKS_PER_BAR * 2);
  assert.ok(Math.abs(slices[1].audioOffsetSec - barSec * 2) < 1e-4);
  assert.ok(Math.abs(slices[1].playDurationSec - barSec) < 1e-4);

  assert.equal(slices[2].audioAssetId, 'asset-vox-1');
  assert.equal(slices[2].startTick, TICKS_PER_BAR * 3);
  assert.ok(Math.abs(slices[2].audioOffsetSec - barSec * 3) < 1e-4);

  // ACCEPTANCE CHECK: Replacing one phrase is reversible — flip Bar 3 back to Take 1!
  session = selectTakeForCompRange(session, track.id, 'take-1', TICKS_PER_BAR * 2, TICKS_PER_BAR * 3);
  voxTrack = session.tracks.find((t) => t.id === track.id)!;
  assert.deepEqual(
    voxTrack.compRegions?.map((r) => [r.takeId, r.startTick, r.endTick]),
    [['take-1', 0, TICKS_PER_BAR * 4]]
  );
  // Both source assets are still referenced and preserved
  const referenced = collectReferencedTimelineAudioIds(session);
  assert.deepEqual([...referenced].sort(), ['asset-vox-1', 'asset-vox-2']);

  // Split at Bar 2 preserves boundary cleanly; removing Take 1 falls back seamlessly to Take 2
  session = splitCompRegionAtTick(session, track.id, TICKS_PER_BAR * 2);
  voxTrack = session.tracks.find((t) => t.id === track.id)!;
  assert.equal(voxTrack.compRegions?.length, 2);

  session = removeAudioTakeLane(session, track.id, 'take-1');
  voxTrack = session.tracks.find((t) => t.id === track.id)!;
  assert.equal(voxTrack.takeLanes?.length, 1);
  assert.equal(voxTrack.compRegions?.[0].takeId, 'take-2');
});

test('PR 12: audio playback slices respect mute, solo, automation, mid-clip seek, and never emit bogus MIDI notes', () => {
  const bpm = 120;
  let { session, track } = addAudioTrack(createBaseSession(bpm, 8), { id: 'trk-vox', name: 'Vox' });
  const fourBarSec = ticksToSeconds(TICKS_PER_BAR * 4, bpm);
  session = appendAudioTakeToTrack(session, track.id, {
    id: 'take-1',
    audioAssetId: 'asset-1',
    startTick: 0,
    lengthTicks: TICKS_PER_BAR * 4,
    durationSec: fourBarSec,
    sampleRate: 44100,
    channels: 2,
    latencyCompMs: 45,
    waveformPeaks: [0.5, 0.8, 0.4, 0.6],
  }).session;

  // MIDI event collector cleanly skips audio tracks/clips
  const midiEvents = collectTimelineEventsInWindow(session, 0, TICKS_PER_BAR * 4);
  assert.equal(midiEvents.length, 0);

  // Mid-clip seek at Bar 1.5 with isWindowStartBoundary=true starts immediately with 3.0s offset
  const seekTick = Math.round(TICKS_PER_BAR * 1.5);
  const autoLanes = recordAutomationPoint([], {
    target: `track:${track.id}:gain`,
    label: 'Vox Vol',
    tick: 0,
    value: 0.42,
  });
  const midSlices = collectAudioPlaybackSlicesInWindow(
    session,
    seekTick,
    seekTick + 240,
    bpm,
    autoLanes,
    true,
    true
  );
  assert.equal(midSlices.length, 1);
  assert.equal(midSlices[0].startTick, seekTick);
  assert.ok(Math.abs(midSlices[0].audioOffsetSec - ticksToSeconds(seekTick, bpm)) < 1e-4);
  assert.ok(Math.abs(midSlices[0].trackGain - 0.42) < 1e-4);

  // Muting the audio track silences its slices
  const mutedSession = updateTimelineTrack(session, track.id, { muted: true });
  assert.equal(
    collectAudioPlaybackSlicesInWindow(mutedSession, 0, TICKS_PER_BAR, bpm, [], true, true).length,
    0
  );

  // Soloing a MIDI track silences non-soloed audio tracks
  const midiTrackId = session.tracks.find((t) => t.kind !== 'audio')!.id;
  const soloOtherSession = updateTimelineTrack(session, midiTrackId, { solo: true });
  assert.equal(
    collectAudioPlaybackSlicesInWindow(soloOtherSession, 0, TICKS_PER_BAR, bpm, [], true, true).length,
    0
  );

  // secondsToTicks round-trips cleanly
  assert.equal(secondsToTicks(ticksToSeconds(TICKS_PER_BAR * 2, bpm), bpm), TICKS_PER_BAR * 2);
});

test('PR 12 acceptance: reopening a saved project preserves vocal overdub source audio, takes, comping, latency, and punch bounds intact', () => {
  const bpm = 100;
  const twoBarSec = ticksToSeconds(TICKS_PER_BAR * 2, bpm);

  let { session, track } = addAudioTrack(createBaseSession(bpm, 8), {
    id: 'trk-lead-vox',
    name: 'Lead Vocal',
    latencyOffsetMs: 62,
  });
  session = setTimelinePunchRange(session, {
    enabled: true,
    startTick: TICKS_PER_BAR,
    endTick: TICKS_PER_BAR * 3,
  });

  const voxTake1 = synthesizeVocalTestPhrase(22050, twoBarSec, 1);
  const voxTake2 = synthesizeVocalTestPhrase(22050, twoBarSec, 2);

  session = appendAudioTakeToTrack(session, track.id, {
    id: 'vox-take-1',
    name: 'Verse Take 1',
    audioAssetId: 'tl-vox-1',
    startTick: TICKS_PER_BAR,
    lengthTicks: TICKS_PER_BAR * 2,
    durationSec: twoBarSec,
    sampleRate: voxTake1.sampleRate,
    channels: voxTake1.channels.length,
    latencyCompMs: 62,
    waveformPeaks: computeWaveformPeaks(voxTake1.channels, 48),
  }).session;

  session = appendAudioTakeToTrack(session, track.id, {
    id: 'vox-take-2',
    name: 'Verse Take 2',
    audioAssetId: 'tl-vox-2',
    startTick: TICKS_PER_BAR,
    lengthTicks: TICKS_PER_BAR * 2,
    durationSec: twoBarSec,
    sampleRate: voxTake2.sampleRate,
    channels: voxTake2.channels.length,
    latencyCompMs: 62,
    waveformPeaks: computeWaveformPeaks(voxTake2.channels, 48),
  }).session;

  // Comp Bar 2 from Take 1 and Bar 3 from Take 2
  session = selectTakeForCompRange(session, track.id, 'vox-take-1', TICKS_PER_BAR, TICKS_PER_BAR * 2);

  const snapshot = makeProjectSnapshot(session, {
    'tl-vox-1': voxTake1,
    'tl-vox-2': voxTake2,
  });

  const serialized = serializeProject(snapshot, { includeAudio: true });
  assert.equal(serialized.schemaVersion, 2);
  assert.deepEqual(Object.keys(serialized.audioAssets).sort(), ['tl-vox-1', 'tl-vox-2']);

  // Round-trip through JSON string (exact .mpc.json save/reopen path)
  const parsed = parseProjectJsonString(projectToJsonString(serialized));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.warnings, [], 'reopening vocal project must emit zero warnings');

  const restoredSession = parsed.project.timelineSession!;
  assert.equal(restoredSession.punchInEnabled, true);
  assert.equal(restoredSession.punchInTick, TICKS_PER_BAR);
  assert.equal(restoredSession.punchOutTick, TICKS_PER_BAR * 3);

  const restoredTrack = restoredSession.tracks.find((t) => t.id === 'trk-lead-vox')!;
  assert.equal(restoredTrack.kind, 'audio');
  assert.equal(restoredTrack.monitor, false);
  assert.equal(restoredTrack.latencyOffsetMs, 62);
  assert.equal(restoredTrack.takeLanes?.length, 2);
  assert.equal(restoredTrack.compRegions?.length, 2);
  assert.equal(restoredTrack.compRegions?.[0].takeId, 'vox-take-1');
  assert.equal(restoredTrack.compRegions?.[1].takeId, 'vox-take-2');

  // Decode audio assets and confirm PCM audio fidelity for BOTH takes
  const decoded = decodeProjectAudio(parsed.project);
  assert.ok(decoded['tl-vox-1'], 'Take 1 source audio survived round-trip');
  assert.ok(decoded['tl-vox-2'], 'Take 2 source audio survived round-trip');
  assert.equal(decoded['tl-vox-1'].sampleRate, voxTake1.sampleRate);
  assert.equal(decoded['tl-vox-1'].channels.length, 2);
  assert.equal(decoded['tl-vox-1'].channels[0].length, voxTake1.channels[0].length);
  const midIdx = Math.floor(voxTake1.channels[0].length / 2);
  assert.ok(
    Math.abs(decoded['tl-vox-1'].channels[0][midIdx] - voxTake1.channels[0][midIdx]) <= 1 / 32767 + 1e-6,
    'Vocal PCM samples match within 16-bit quantization tolerance'
  );
});
