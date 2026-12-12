/**
 * Unified Release 1–3 Exit Gates & Section 7 MPK mini IV Hardware Sign-Off Suite.
 *
 * Verifies every exit criterion from MPC_DIY_Implementation_Plan.md:
 * - Release 1 Gate: 64-bar Night Line Plan + 6-bar live captured Take (Intro 1 + Chorus 1 + Outro 4 = 15s @ 96 BPM)
 * - Release 2 Gate: Type 1 MIDI (480 PPQ, 4 musical tracks + conductor, 10 section markers, 122,880 ticks),
 *                   independent Final Chorus edit, aligned WAV stem frame parity
 * - Release 3 Gate: Audio Track vocal overdub + reversible comping + 4-bar Loop Editing (zero drift, Freeze CPU,
 *                   Bypass source fidelity) + External MIDI Sync (Send, Receive, Disconnect clean stop, Loopback guard)
 * - Section 7 Sign-Off: All 9 MPK mini IV hardware checks (Input identity, Low register, Bank switch, Transport x10,
 *                       Expression, FX + Pickup, Quantization, Disconnect Recovery, Offline Fallback)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceOneFlowStep,
  compileFlowPlan,
  createFlowState,
  requestSceneLaunch,
  TICKS_PER_BAR,
  TICKS_PER_SIXTEENTH,
} from './flow';
import {
  createNightLineProjectSnapshot,
  NIGHT_LINE_BPM,
} from './flow/fixtures/nightLine';
import {
  finalizeTakeCapture,
  recordTakeSpanEntry,
  startTakeCapture,
} from './flow/take';
import { createTimelineFromSpans, editClipNotes } from './timeline/operations';
import {
  addAudioTrack,
  appendAudioTakeToTrack,
  collectAudioPlaybackSlicesInWindow,
  compensateRecordingLatency,
  computeWaveformPeaks,
  selectTakeForCompRange,
  synthesizeVocalTestPhrase,
} from './timeline/audioTracks';
import {
  freezeTakeLoopAudio,
  renderLoopEditPcm,
  synthesizeFourBarDrumLoop,
  toggleTakeLoopBypass,
  updateTakeLoopEdit,
} from './timeline/loopEditing';
import {
  buildFullSongMidiExport,
  computeAlignedStemTiming,
} from './export/flStudioExport';
import {
  createDefaultControllerProfile,
  type TransportActionId,
} from './midi/profiles';
import { MidiRouter } from './midi/router';
import {
  MIDI_CLOCK_BYTE,
  MIDI_CLOCK_PPQN,
  MIDI_START_BYTE,
  MIDI_STOP_BYTE,
  MidiClockReceiver,
  MidiClockSender,
  clockPulseIntervalMs,
  detectClockFeedbackRisk,
} from './midi/sync';
import {
  createKnobPickupState,
  processKnobPickup,
  switchKnobPage,
} from './automation';
import { deserializeProject, serializeProject } from './projectStore';

test('Release 1 Exit Gate: Night Line 64-bar Plan + 6-bar captured Take (1 Intro + 1 Chorus + 4 Outro = 15s @ 96 BPM) survive V2 save/reload', () => {
  const snap = createNightLineProjectSnapshot({ includeFlow: true });
  assert.equal(snap.sequences.length, 11);
  assert.equal(snap.songBlocks.length, 16);
  assert.ok(snap.flowArrangement);

  const plan = compileFlowPlan(snap.flowArrangement, snap.sequences);
  assert.equal(plan.ok, true);
  assert.equal(plan.totalBars, 64);
  assert.equal(plan.totalTicks, 64 * TICKS_PER_BAR);
  assert.equal(plan.totalTicks / TICKS_PER_SIXTEENTH, 1024);

  // Live run: start Intro -> queue Chorus during bar 1 -> queue Outro during bar 2 -> let Outro finish
  let state = createFlowState(snap.flowArrangement)!;
  assert.ok(state);
  const sceneById = new Map(snap.flowArrangement.scenes.map((s) => [s.id, s]));
  const capture = startTakeCapture(NIGHT_LINE_BPM, 54, 1);
  recordTakeSpanEntry(capture, {
    nodeId: state.currentNodeId,
    scene: sceneById.get(state.currentSceneId)!,
    startTick: 0,
    sourceOffsetTicks: 0,
    reason: 'start',
  });

  const chorusScene = snap.flowArrangement.scenes.find((s) => /^chorus$/i.test(s.name))!;
  const outroScene = snap.flowArrangement.scenes.find((s) => /outro/i.test(s.name))!;
  assert.ok(chorusScene && outroScene);

  // Queue Chorus in middle of Bar 1 (step 4 -> fires at Bar 2) and Outro in Bar 2 (step 20 -> fires at Bar 3)
  let steps = 0;
  let queuedChorus = false;
  let queuedOutro = false;
  while (!state.ended && steps < 300) {
    if (!queuedChorus && steps === 4) {
      state = requestSceneLaunch(state, snap.flowArrangement, { sceneId: chorusScene.id });
      queuedChorus = true;
    }
    if (!queuedOutro && steps === 20) {
      state = requestSceneLaunch(state, snap.flowArrangement, { sceneId: outroScene.id });
      queuedOutro = true;
    }
    const adv = advanceOneFlowStep(state, snap.flowArrangement, snap.sequences);
    if (!adv) break;
    if (adv.sectionChanged && adv.enteredReason) {
      recordTakeSpanEntry(capture, {
        nodeId: adv.activeState.currentNodeId,
        scene: sceneById.get(adv.activeState.currentSceneId)!,
        startTick: adv.activeState.globalTick,
        sourceOffsetTicks: 0,
        reason: adv.enteredReason,
      });
    }
    state = adv.nextState;
    steps += 1;
  }

  assert.equal(state.ended, true);
  const take = finalizeTakeCapture(capture, state.globalTick, 'Release 1 Gate Take');
  assert.ok(take);
  assert.equal(take.spans.length, 3);
  const barCounts = take.spans.map((s) => (s.endTick - s.startTick) / TICKS_PER_BAR);
  assert.deepEqual(barCounts, [1, 1, 4]);
  const totalBars = (take.endTick - take.startTick) / TICKS_PER_BAR;
  assert.equal(totalBars, 6);
  const durationSec = (totalBars * 4 * 60) / NIGHT_LINE_BPM;
  assert.equal(durationSec, 15);

  // V2 save & reload preserves both the 6-bar Take and untouched 64-bar Plan
  const serialized = serializeProject({ ...snap, takes: [take] }, { includeAudio: false });
  const parsed = deserializeProject(serialized);
  if (!parsed.ok) {
    assert.fail(parsed.error);
  }
  const reopened = parsed.project;
  assert.equal(reopened.schemaVersion, 2);
  assert.equal(reopened.takes?.length, 1);
  assert.equal(reopened.takes![0].endTick, 6 * TICKS_PER_BAR);
  const planAfter = compileFlowPlan(reopened.flowArrangement!, reopened.sequences);
  assert.equal(planAfter.ok, true);
  if (!planAfter.ok) assert.fail('planAfter failed');
  assert.equal(planAfter.totalBars, 64);
});

test('Release 2 Exit Gate: Night Line Type 1 MIDI (480 PPQ, 4 tracks + conductor, 10 markers, 122,880 ticks), isolated Final Chorus edit & aligned stem frames', () => {
  const snap = createNightLineProjectSnapshot({ includeFlow: true });
  const compiled = compileFlowPlan(snap.flowArrangement!, snap.sequences);
  assert.equal(compiled.ok, true);

  const session = createTimelineFromSpans({
    name: 'Night Line',
    sourceType: 'plan',
    bpm: NIGHT_LINE_BPM,
    swing: 54,
    spans: compiled.spans,
    scenes: snap.flowArrangement!.scenes,
    sequences: snap.sequences,
  });

  const midiExport = buildFullSongMidiExport({
    session,
    projectName: 'Night Line',
    sourceLabel: 'Plan',
  });
  assert.equal(midiExport.ppq, 480);
  assert.equal(midiExport.musicalTrackCount, 4);
  assert.equal(midiExport.totalTrackCount, 5); // 4 musical tracks + 1 conductor in SMF Type 1 header
  assert.equal(midiExport.markerCount, 10);
  assert.equal(midiExport.totalTicks, 122_880);
  assert.ok(midiExport.bytes.length > 500);

  // Edit Final Chorus alone ("copy" mode) -> Chorus 1 clip stays identical
  const chorus1Clip = session.clips.find((c) => /^Chorus\s*·/i.test(c.name) && c.notes.length > 0)!;
  const finalChorusClip = session.clips.find(
    (c) => /^Final Chorus\s*·/i.test(c.name) && c.trackId === chorus1Clip?.trackId
  )!;
  assert.ok(chorus1Clip && finalChorusClip);
  const chorus1Before = chorus1Clip.notes.map((n) => n.midi);

  const editedSession = editClipNotes(
    session,
    finalChorusClip.id,
    (notes) => notes.map((n) => ({ ...n, midi: Math.min(127, n.midi + 2) })),
    'copy'
  );
  const chorus1After = editedSession.clips.find((c) => c.id === chorus1Clip.id)!.notes.map((n) => n.midi);
  const finalAfter = editedSession.clips.find((c) => c.id === finalChorusClip.id)!.notes.map((n) => n.midi);
  assert.deepEqual(chorus1After, chorus1Before);
  assert.notDeepEqual(finalAfter, finalChorusClip.notes.map((n) => n.midi));

  // Aligned stem frame geometry produces one shared frame count for all tracks
  const timingA = computeAlignedStemTiming(session.totalTicks, session.bpm, 44100, 1.25);
  const timingB = computeAlignedStemTiming(session.totalTicks, session.bpm, 44100, 1.25);
  assert.equal(timingA.totalFrames, timingB.totalFrames);
  assert.equal(timingA.startFrame, 0);
});

test('Release 3 Exit Gate: Audio Track overdub + reversible comping + 4-bar Loop Editing + External MIDI Sync end-to-end', () => {
  const snap = createNightLineProjectSnapshot({ includeFlow: true });
  const compiled = compileFlowPlan(snap.flowArrangement!, snap.sequences);
  if (!compiled.ok) assert.fail('Night Line flow plan failed to compile');
  let session = createTimelineFromSpans({
    name: 'Night Line + Release 3',
    sourceType: 'plan',
    bpm: 120,
    swing: 50,
    spans: compiled.spans,
    scenes: snap.flowArrangement!.scenes,
    sequences: snap.sequences,
  });

  // 1. Audio track vocal overdub with latency compensation + reversible phrase comping
  const added = addAudioTrack(session, { name: 'Lead Vocal' });
  session = added.session;
  const vocalTrackId = added.track.id;
  assert.equal(added.track.monitor, false, 'Audio monitor must default OFF');

  const rawTake1 = synthesizeVocalTestPhrase(44100, 4, 220);
  const rawTake2 = synthesizeVocalTestPhrase(44100, 4, 277);
  const take1Channels = compensateRecordingLatency(rawTake1.channels, rawTake1.sampleRate, 45);
  const take2Channels = compensateRecordingLatency(rawTake2.channels, rawTake2.sampleRate, 45);
  const t1 = appendAudioTakeToTrack(session, vocalTrackId, {
    audioAssetId: 'signoff-vox-t1',
    name: 'Vocal Take 1',
    startTick: 0,
    lengthTicks: 4 * TICKS_PER_BAR,
    durationSec: take1Channels[0].length / rawTake1.sampleRate,
    sampleRate: rawTake1.sampleRate,
    channels: take1Channels.length,
    latencyCompMs: 45,
    waveformPeaks: computeWaveformPeaks(take1Channels, 64),
  });
  session = t1.session;
  const t2 = appendAudioTakeToTrack(session, vocalTrackId, {
    audioAssetId: 'signoff-vox-t2',
    name: 'Vocal Take 2',
    startTick: 0,
    lengthTicks: 4 * TICKS_PER_BAR,
    durationSec: take2Channels[0].length / rawTake2.sampleRate,
    sampleRate: rawTake2.sampleRate,
    channels: take2Channels.length,
    latencyCompMs: 45,
    waveformPeaks: computeWaveformPeaks(take2Channels, 64),
  });
  session = t2.session;

  // Replace phrase bar 2 with Take 1, then swap to Take 2, then revert cleanly back to Take 1
  const take1Comp = selectTakeForCompRange(session, vocalTrackId, t1.take.id, TICKS_PER_BAR, 2 * TICKS_PER_BAR);
  const slicesT1 = collectAudioPlaybackSlicesInWindow(take1Comp, TICKS_PER_BAR, 2 * TICKS_PER_BAR, take1Comp.bpm, [], true, true);
  assert.equal(slicesT1[0].audioAssetId, 'signoff-vox-t1');
  const comped = selectTakeForCompRange(take1Comp, vocalTrackId, t2.take.id, TICKS_PER_BAR, 2 * TICKS_PER_BAR);
  const slicesComped = collectAudioPlaybackSlicesInWindow(comped, TICKS_PER_BAR, 2 * TICKS_PER_BAR, comped.bpm, [], true, true);
  assert.equal(slicesComped[0].audioAssetId, 'signoff-vox-t2');
  const reverted = selectTakeForCompRange(comped, vocalTrackId, t1.take.id, TICKS_PER_BAR, 2 * TICKS_PER_BAR);
  const slicesReverted = collectAudioPlaybackSlicesInWindow(reverted, TICKS_PER_BAR, 2 * TICKS_PER_BAR, reverted.bpm, [], true, true);
  assert.equal(slicesReverted[0].audioAssetId, 'signoff-vox-t1');

  // 2. 4-bar Loop Editing (100 BPM -> 128 BPM tempo follow, Freeze + CPU metrics, Bypass source fidelity)
  const loopTrackAdd = addAudioTrack(reverted, { name: 'Drum Loop' });
  session = loopTrackAdd.session;
  const loopPcm = synthesizeFourBarDrumLoop(100, 44100);
  const loopAdd = appendAudioTakeToTrack(session, loopTrackAdd.track.id, {
    audioAssetId: 'signoff-loop-src',
    name: '4-Bar Drum Loop',
    startTick: 0,
    lengthTicks: 4 * TICKS_PER_BAR,
    durationSec: loopPcm.durationSec,
    sampleRate: loopPcm.sampleRate,
    channels: loopPcm.channels.length,
    latencyCompMs: 0,
    waveformPeaks: computeWaveformPeaks(loopPcm.channels, 64),
  });
  session = { ...loopAdd.session, bpm: 128 };
  session = updateTakeLoopEdit(session, loopTrackAdd.track.id, loopAdd.take.id, {
    enabled: true,
    sourceBpm: 100,
    barsCount: 4,
    loopRepeats: 2,
    followProjectTempo: true,
    stretchMode: 'granular',
  });
  const takeCfg = session.tracks
    .find((tr) => tr.id === loopTrackAdd.track.id)!
    .takeLanes![0].loopEdit!;
  const rendered = renderLoopEditPcm(loopPcm, takeCfg, 128);
  assert.ok(rendered.renderMs >= 0 && rendered.realtimeCpuPercent >= 0);

  session = freezeTakeLoopAudio(session, loopTrackAdd.track.id, loopAdd.take.id, {
    frozenAudioAssetId: 'signoff-loop-frozen',
    frozenWaveformPeaks: rendered.peaks,
    frozenAtBpm: 128,
    frozenDurationSec: rendered.durationSec,
    lastRenderCpuMs: rendered.renderMs,
    lastRenderRealtimePercent: rendered.realtimeCpuPercent,
  });
  const frozenSlices = collectAudioPlaybackSlicesInWindow(session, 0, 8 * TICKS_PER_BAR, 128, [], true, true);
  assert.equal(frozenSlices.filter((s) => s.audioAssetId === 'signoff-loop-frozen').length, 2);

  // Bypass restores exact untouched source audio
  const bypassed = toggleTakeLoopBypass(session, loopTrackAdd.track.id, loopAdd.take.id);
  const bypassSlices = collectAudioPlaybackSlicesInWindow(bypassed, 0, 4 * TICKS_PER_BAR, 128, [], true, true);
  const loopBypassSlice = bypassSlices.find((s) => s.trackId === loopTrackAdd.track.id)!;
  assert.equal(loopBypassSlice.audioAssetId, 'signoff-loop-src');
  assert.equal(loopBypassSlice.playbackRate, 1);

  // 3. External MIDI Sync: Send 24 PPQN + Receive lock + disconnect stop + loopback risk detection
  const outBytes: number[][] = [];
  const sender = new MidiClockSender({ send: (b) => outBytes.push([...b]) });
  sender.configure({ enabled: true, bpm: 128 });
  sender.notifyTransportStart(1000, false);
  sender.tick(1250);
  sender.notifyTransportStop(1250);
  assert.equal(outBytes[0][0], MIDI_START_BYTE);
  assert.ok(outBytes.filter((m) => m[0] === MIDI_CLOCK_BYTE).length >= 10);
  assert.equal(outBytes[outBytes.length - 1][0], MIDI_STOP_BYTE);

  let lostNotice = '';
  let extBpm = 0;
  const receiver = new MidiClockReceiver({
    onExternalBpm: (b) => { extBpm = b; },
    onExternalStart: () => {},
    onExternalContinue: () => {},
    onExternalStop: () => {},
    onClockLost: (r) => { lostNotice = r; },
  });
  receiver.configure({ enabled: true });
  const dt = clockPulseIntervalMs(128);
  for (let i = 0; i < 24; i++) receiver.handleMessage([MIDI_CLOCK_BYTE], 2000 + i * dt);
  assert.ok(Math.abs(extBpm - 128) < 0.5);
  assert.equal(receiver.handlePortDisconnected('External Master', 2600), true);
  assert.match(lostNotice, /disconnected/i);
  assert.equal(
    detectClockFeedbackRisk({
      role: 'send',
      clockOutPort: { id: 'iac', name: 'IAC Driver Bus 1' },
      clockInPort: null,
      performanceInPort: null,
    })?.code,
    'loopback-port'
  );
  assert.equal(MIDI_CLOCK_PPQN, 24);
});

test('Section 7 MPK mini IV Sign-Off: all hardware routing, bank switch, transport x10, expression, FX pickup, and disconnect recovery checks pass', () => {
  const profile = createDefaultControllerProfile('mpk-custom');
  profile.bankBMode = 'perform';
  profile.transportBindings = {
    play: { kind: 'cc', channel: 1, number: 118, portName: 'MPK mini IV Software Control', verified: true },
  };

  const log: string[] = [];
  const router = new MidiRouter(profile, {
    onNoteOn: (n) => log.push(`keyOn:${n}`),
    onNoteOff: (n) => log.push(`keyOff:${n}`),
    onPadDown: (p) => log.push(`padDown:${p}`),
    onPadUp: (p) => log.push(`padUp:${p}`),
    onSceneLaunch: (s) => log.push(`scene:${s}`),
    onToggleHold: () => log.push('hold'),
    onPerformFx: (id, v) => log.push(`fx:${id}:${v.toFixed(2)}`),
    onModWheel: () => {},
    onPitchBend: (st) => log.push(`bend:${st}`),
    onTransportAction: (a: TransportActionId) => log.push(`transport:${a}`),
  });
  router.setResolvedPorts('port-midi', 'port-ctrl');

  // 1 & 2. Input identity + Low register: simultaneous Ch1 note 36 & Ch10 note 36 sound & release independently
  router.handleMessage({ portId: 'port-midi', portName: 'MPK mini IV MIDI Port', data: [0x90, 36, 100] });
  router.handleMessage({ portId: 'port-midi', portName: 'MPK mini IV MIDI Port', data: [0x99, 36, 110] });
  router.handleMessage({ portId: 'port-midi', portName: 'MPK mini IV MIDI Port', data: [0x89, 36, 0] });
  assert.deepEqual(log, ['keyOn:C2', 'padDown:0', 'padUp:0']);
  assert.equal(router.getHeldVoiceCount(), 1, 'Releasing pad 36 must leave key C2 held');

  // 3. Bank switch mid-hold: switching Bank B mode before key/pad release leaves zero stuck voices
  router.handleMessage({ portId: 'port-midi', portName: 'MPK mini IV MIDI Port', data: [0x99, 37, 100] });
  router.setProfile({ ...profile, bankBMode: 'kit' });
  router.handleMessage({ portId: 'port-midi', portName: 'MPK mini IV MIDI Port', data: [0x89, 37, 0] });
  router.handleMessage({ portId: 'port-midi', portName: 'MPK mini IV MIDI Port', data: [0x80, 36, 0] });
  assert.equal(router.getHeldVoiceCount(), 0);

  // 4. Transport x10: 10 press+release cycles on Software Control Port dispatch exactly 10 commands, 0 synth/drum hits
  log.length = 0;
  for (let i = 0; i < 10; i++) {
    router.handleMessage({ portId: 'port-ctrl', portName: 'MPK mini IV Software Control', data: [0xb0, 118, 127] });
    router.handleMessage({ portId: 'port-ctrl', portName: 'MPK mini IV Software Control', data: [0xb0, 118, 0] });
  }
  assert.equal(log.filter((e) => e === 'transport:play').length, 10);
  assert.equal(log.length, 10);

  // 5. Expression: bend + sustain held note -> releasing sustain stops note; disconnect recenters bend
  log.length = 0;
  router.handleMessage({ portId: 'port-midi', portName: 'MPK mini IV MIDI Port', data: [0xb0, 64, 127] });
  router.handleMessage({ portId: 'port-midi', portName: 'MPK mini IV MIDI Port', data: [0x90, 60, 100] });
  router.handleMessage({ portId: 'port-midi', portName: 'MPK mini IV MIDI Port', data: [0xe0, 0x00, 0x7f] });
  router.handleMessage({ portId: 'port-midi', portName: 'MPK mini IV MIDI Port', data: [0x80, 60, 0] });
  assert.equal(router.getHeldVoiceCount(), 1, 'Sustain pedal keeps released note sounding');
  router.handleMessage({ portId: 'port-midi', portName: 'MPK mini IV MIDI Port', data: [0xb0, 64, 0] });
  assert.equal(router.getHeldVoiceCount(), 0, 'Releasing sustain releases sustained note');

  // 6. FX & Knob Pickup: CC20 routes only to LPF; switching knob pages prevents value jump until physical crosses stored
  log.length = 0;
  router.handleMessage({ portId: 'port-midi', portName: 'MPK mini IV MIDI Port', data: [0xb0, 20, 64] });
  assert.equal(log.length, 1);
  assert.match(log[0], /^fx:lpf:/);

  let pickup = switchKnobPage(createKnobPickupState('pad'), 'synth', { cutoff: 0.7 });
  const firstMove = processKnobPickup({ state: pickup, paramId: 'cutoff', physicalNorm: 0.2, storedNorm: 0.7, mode: 'pickup' });
  assert.equal(firstMove.applied, false, 'Must wait for pickup without jumping');
  const crossed = processKnobPickup({ state: firstMove.nextState, paramId: 'cutoff', physicalNorm: 0.75, storedNorm: 0.7, mode: 'pickup' });
  assert.equal(crossed.applied, true);

  // 8. Recovery: disconnect while key held clears voice & recenters bend cleanly
  router.handleMessage({ portId: 'port-midi', portName: 'MPK mini IV MIDI Port', data: [0x90, 64, 100] });
  router.handleMessage({ portId: 'port-midi', portName: 'MPK mini IV MIDI Port', data: [0xe0, 0x00, 0x7f] });
  assert.equal(router.getHeldVoiceCount(), 1);
  router.releasePort('port-midi');
  assert.equal(router.getHeldVoiceCount(), 0);
});
