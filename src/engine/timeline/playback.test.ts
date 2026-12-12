import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addTimelineTrack,
  advanceTimelineWindow,
  collectTimelineEventsInWindow,
  duplicateTimelineClip,
  editClipNotes,
  formatTimelinePosition,
  moveTimelineClip,
  pauseTimelineCursor,
  resolveEffectiveTrackMixMap,
  resolveTimelineFxAutomationAtTick,
  resolveTimelineLoopBounds,
  seekTimelineCursor,
  setTimelineLoopRegion,
  splitTimelineClipAtTick,
  startOrResumeTimelineCursor,
  stopTimelineCursor,
  toggleTimelineClipMute,
  trimTimelineClip,
  updateTimelineTrack,
} from './index';
import { TICKS_PER_BAR, TICKS_PER_QUARTER, TICKS_PER_SIXTEENTH } from '../flow/model';
import { createFullSongDemo, generateFullSongTemplate } from '../harmony/fullSongTemplate';
import { recordAutomationPoint } from '../automation';
import { deserializeProject, serializeProject } from '../projectStore';

test('PR #11: Preserves Harmony Lab instrument assignments across Chords, Arp, Bass, and Drums tracks', () => {
  const bundle = generateFullSongTemplate({
    title: 'Instrument Fidelity Check',
    keyRootPc: 2,
    scaleId: 'minor',
    styleId: 'neoSoul',
    bpm: 92,
    instruments: {
      chords: 'keys',
      arp: 'bell',
      bass: 'subBass',
      drums: 'kitLofi',
    },
  });

  const tl = bundle.timelineSession;
  assert.equal(tl.tracks.find((t) => t.id === 'trk-chords')?.instrument, 'keys');
  assert.equal(tl.tracks.find((t) => t.id === 'trk-arp')?.instrument, 'bell');
  assert.equal(tl.tracks.find((t) => t.id === 'trk-bass')?.instrument, 'subBass');
  assert.equal(tl.tracks.find((t) => t.id === 'trk-drums')?.instrument, 'kitLofi');

  // Verify playback events carry those exact preserved Harmony Lab instruments
  const chorusMarker = tl.sectionMarkers.find((m) => m.name === 'Chorus')!;
  const events = collectTimelineEventsInWindow(
    tl,
    chorusMarker.tick,
    chorusMarker.tick + TICKS_PER_BAR * 2
  );
  const byTrack = new Map<string, Set<string>>();
  for (const ev of events) {
    if (!byTrack.has(ev.trackId)) byTrack.set(ev.trackId, new Set());
    byTrack.get(ev.trackId)!.add(ev.instrument);
  }
  assert.deepEqual(Array.from(byTrack.get('trk-chords') ?? []), ['keys']);
  assert.deepEqual(Array.from(byTrack.get('trk-arp') ?? []), ['bell']);
  assert.deepEqual(Array.from(byTrack.get('trk-bass') ?? []), ['subBass']);
  assert.deepEqual(Array.from(byTrack.get('trk-drums') ?? []), ['kitLofi']);

  // Reassigning track instrument immediately updates scheduled playback events
  const reassigned = updateTimelineTrack(tl, 'trk-chords', { instrument: 'pad' });
  const afterEvents = collectTimelineEventsInWindow(
    reassigned,
    chorusMarker.tick,
    chorusMarker.tick + TICKS_PER_BAR
  );
  assert.ok(afterEvents.some((e) => e.trackId === 'trk-chords'));
  assert.ok(
    afterEvents.filter((e) => e.trackId === 'trk-chords').every((e) => e.instrument === 'pad')
  );
});

test('PR #11: Additional MIDI instrument tracks play alongside Chords, Arp, Bass, and Drums', () => {
  const demo = createFullSongDemo();
  let tl = addTimelineTrack(demo.timelineSession, {
    name: 'Lead Synth',
    kind: 'keys',
    instrument: 'stab',
    inputSource: 'keys',
  });
  const extraTrack = tl.tracks[tl.tracks.length - 1];
  tl = {
    ...tl,
    clips: [
      ...tl.clips,
      {
        id: 'clip-extra-lead',
        trackId: extraTrack.id,
        name: 'Lead Hook',
        sourceRevision: 1,
        startTick: 0,
        sourceOffsetTicks: 0,
        lengthTicks: TICKS_PER_BAR * 2,
        gain: 1,
        muted: false,
        loop: false,
        loopLengthTicks: TICKS_PER_BAR * 2,
        quantizeGridTicks: 0,
        notes: [
          {
            id: 'lead-n1',
            midi: 76,
            rawStartTick: TICKS_PER_QUARTER,
            startTick: TICKS_PER_QUARTER,
            durationTicks: TICKS_PER_QUARTER,
            velocity: 0.9,
            channel: extraTrack.midiChannel,
          },
        ],
      },
    ],
  };

  const events = collectTimelineEventsInWindow(tl, 0, TICKS_PER_BAR);
  const leadEvents = events.filter((e) => e.trackId === extraTrack.id);
  assert.equal(leadEvents.length, 1);
  assert.equal(leadEvents[0].instrument, 'stab');
  assert.equal(leadEvents[0].midi, 76);
  assert.equal(leadEvents[0].startTick, TICKS_PER_QUARTER);
});

test('PR #11: Per-track volume, pan, mute, solo precedence, and automation playback', () => {
  const demo = createFullSongDemo();
  let tl = demo.timelineSession;
  const chorusMarker = tl.sectionMarkers.find((m) => m.name === 'Chorus')!;

  // Adjust volume & pan on Bass and Solo Bass
  tl = updateTimelineTrack(tl, 'trk-bass', { gain: 0.65, pan: -0.4, solo: true });
  const soloEvents = collectTimelineEventsInWindow(
    tl,
    chorusMarker.tick,
    chorusMarker.tick + TICKS_PER_BAR
  );
  assert.ok(soloEvents.length > 0);
  assert.ok(soloEvents.every((e) => e.trackId === 'trk-bass'));
  assert.equal(soloEvents[0].trackGain, 0.65);
  assert.equal(soloEvents[0].trackPan, -0.4);

  // Muting a soloed track silences it cleanly
  const mutedSolo = updateTimelineTrack(tl, 'trk-bass', { muted: true });
  const mutedEvents = collectTimelineEventsInWindow(
    mutedSolo,
    chorusMarker.tick,
    chorusMarker.tick + TICKS_PER_BAR
  );
  assert.equal(mutedEvents.length, 0);

  // Automation lanes override static gain/pan/mute & evaluate Perform FX at any tick
  const unSolo = updateTimelineTrack(demo.timelineSession, 'trk-chords', { gain: 0.9, pan: 0 });
  let lanes = recordAutomationPoint([], {
    target: 'track:trk-chords:gain',
    label: 'Chords Gain',
    tick: 0,
    value: 0.2,
    min: 0,
    max: 1.4,
  });
  lanes = recordAutomationPoint(lanes, {
    target: 'track:trk-chords:gain',
    label: 'Chords Gain',
    tick: TICKS_PER_BAR * 2,
    value: 1.0,
    min: 0,
    max: 1.4,
  });
  lanes = recordAutomationPoint(lanes, {
    target: 'track:trk-chords:pan',
    label: 'Chords Pan',
    tick: 0,
    value: -0.5,
    min: -1,
    max: 1,
  });
  lanes = recordAutomationPoint(lanes, {
    target: 'track:trk-chords:pan',
    label: 'Chords Pan',
    tick: TICKS_PER_BAR * 2,
    value: 0.5,
    min: -1,
    max: 1,
  });
  lanes = recordAutomationPoint(lanes, {
    target: 'fx:lpf',
    label: 'Master LPF',
    tick: 0,
    value: 0.2,
  });
  lanes = recordAutomationPoint(lanes, {
    target: 'fx:lpf',
    label: 'Master LPF',
    tick: TICKS_PER_BAR * 2,
    value: 0.8,
  });

  // Midpoint at Bar 1 (TICKS_PER_BAR) should interpolate gain=0.6, pan=0.0, fx:lpf=0.5
  const mixMid = resolveEffectiveTrackMixMap(unSolo, TICKS_PER_BAR, lanes, true).get('trk-chords')!;
  assert.ok(Math.abs(mixMid.gain - 0.6) < 0.001);
  assert.ok(Math.abs(mixMid.pan - 0.0) < 0.001);
  const fxMid = resolveTimelineFxAutomationAtTick(TICKS_PER_BAR, lanes, true);
  assert.ok(Math.abs(fxMid.lpf - 0.5) < 0.001);
});

test('PR #11: Loop region splits boundary windows losslessly without dropping or doubling notes', () => {
  const demo = createFullSongDemo();
  const loopStart = TICKS_PER_BAR * 4; // Bar 5
  const loopEnd = TICKS_PER_BAR * 8;   // Bar 9
  const tl = setTimelineLoopRegion(demo.timelineSession, {
    loopEnabled: true,
    loopStartTick: loopStart,
    loopEndTick: loopEnd,
  });

  const bounds = resolveTimelineLoopBounds(tl);
  assert.equal(bounds.enabled, true);
  assert.equal(bounds.startTick, loopStart);
  assert.equal(bounds.endTick, loopEnd);

  // Advance across the loop end boundary (100 ticks before loopEnd, advancing by 240 ticks)
  const adv = advanceTimelineWindow(tl, loopEnd - 100, 240);
  assert.equal(adv.ended, false);
  assert.equal(adv.loopWrapped, true);
  assert.equal(adv.segments.length, 2);
  assert.deepEqual(adv.segments[0], {
    fromTick: loopEnd - 100,
    toTick: loopEnd,
    offsetTicksFromWindowStart: 0,
    wrapped: false,
  });
  assert.deepEqual(adv.segments[1], {
    fromTick: loopStart,
    toTick: loopStart + 140,
    offsetTicksFromWindowStart: 100,
    wrapped: true,
  });
  assert.equal(adv.nextTick, loopStart + 140);

  // Non-looping advance stops cleanly at totalTicks
  const nonLoop = setTimelineLoopRegion(tl, { loopEnabled: false });
  const endAdv = advanceTimelineWindow(nonLoop, nonLoop.totalTicks - 80, 240);
  assert.equal(endAdv.ended, true);
  assert.equal(endAdv.nextTick, nonLoop.totalTicks);
  assert.equal(endAdv.segments[0].toTick, nonLoop.totalTicks);
});

test('PR #11: Play, Pause, Resume, Seek, and Stop cursor transitions preserve exact timing', () => {
  const demo = createFullSongDemo();
  const tl = setTimelineLoopRegion(demo.timelineSession, {
    loopEnabled: true,
    loopStartTick: TICKS_PER_BAR * 4,
    loopEndTick: TICKS_PER_BAR * 8,
  });

  // Start with loop enabled jumps playhead into loop region
  const started = startOrResumeTimelineCursor({ status: 'stopped', playheadTick: 0 }, tl);
  assert.equal(started.status, 'playing');
  assert.equal(started.playheadTick, TICKS_PER_BAR * 4);

  // Pause at Bar 6 beat 2 preserves exact tick
  const pausedTick = TICKS_PER_BAR * 5 + TICKS_PER_QUARTER;
  const paused = pauseTimelineCursor(started, pausedTick);
  assert.equal(paused.status, 'paused');
  assert.equal(paused.playheadTick, pausedTick);

  // Resume continues seamlessly from exact paused tick
  const resumed = startOrResumeTimelineCursor(paused, tl);
  assert.equal(resumed.status, 'playing');
  assert.equal(resumed.playheadTick, pausedTick);

  // Seek while paused/playing clamps within [0, totalTicks]
  const sought = seekTimelineCursor(resumed, TICKS_PER_BAR * 6 + TICKS_PER_SIXTEENTH * 2, tl);
  assert.equal(sought.playheadTick, TICKS_PER_BAR * 6 + TICKS_PER_SIXTEENTH * 2);

  // Stop returns to loopStart when loop is ON, and 0 when loop is OFF
  assert.equal(stopTimelineCursor(tl).playheadTick, TICKS_PER_BAR * 4);
  const noLoop = setTimelineLoopRegion(tl, { loopEnabled: false });
  assert.equal(stopTimelineCursor(noLoop).playheadTick, 0);

  // Position formatter
  const pos = formatTimelinePosition(TICKS_PER_BAR * 5 + TICKS_PER_QUARTER * 2 + TICKS_PER_SIXTEENTH, 120);
  assert.equal(pos.bar, 6);
  assert.equal(pos.beat, 3);
  assert.equal(pos.sixteenth, 2);
  assert.equal(pos.barBeatLabel, '06:3:2');
});

test('PR #11: Moving, trimming, splitting, duplicating, and muting clips immediately affects playback', () => {
  const demo = createFullSongDemo();
  const base = demo.timelineSession;
  const introChordClip = base.clips.find((c) => c.trackId === 'trk-chords' && c.startTick === 0)!;
  assert.ok(introChordClip);

  // 1. Move clip forward by 2 bars -> Bar 1 has zero chords, Bar 3 now has them
  const moved = moveTimelineClip(base, introChordClip.id, TICKS_PER_BAR * 2, TICKS_PER_BAR);
  const bar1Chords = collectTimelineEventsInWindow(moved, 0, TICKS_PER_BAR).filter(
    (e) => e.trackId === 'trk-chords'
  );
  const bar3Chords = collectTimelineEventsInWindow(
    moved,
    TICKS_PER_BAR * 2,
    TICKS_PER_BAR * 3
  ).filter((e) => e.trackId === 'trk-chords');
  assert.equal(bar1Chords.length, 0);
  assert.ok(bar3Chords.length > 0);

  // 2. Trim end shorter by 3 bars -> only first bar of clip plays
  const trimmed = trimTimelineClip(base, introChordClip.id, 'end', -TICKS_PER_BAR * 3, TICKS_PER_BAR);
  const trimmedLater = collectTimelineEventsInWindow(
    trimmed,
    TICKS_PER_BAR,
    TICKS_PER_BAR * 4
  ).filter((e) => e.clipId === introChordClip.id);
  assert.equal(trimmedLater.length, 0);

  // 3. Split in the middle & mute the right half -> left half plays, right half is silent
  const splitTick = introChordClip.startTick + TICKS_PER_BAR * 2;
  const { session: splitSession, rightClipId } = splitTimelineClipAtTick(
    base,
    introChordClip.id,
    splitTick
  );
  assert.ok(rightClipId);
  const mutedRight = toggleTimelineClipMute(splitSession, rightClipId!);
  const leftEvents = collectTimelineEventsInWindow(mutedRight, 0, splitTick).filter(
    (e) => e.trackId === 'trk-chords'
  );
  const rightEvents = collectTimelineEventsInWindow(
    mutedRight,
    splitTick,
    TICKS_PER_BAR * 4
  ).filter((e) => e.trackId === 'trk-chords');
  assert.ok(leftEvents.length > 0);
  assert.equal(rightEvents.length, 0);

  // 4. Duplicate clip to an empty region beyond song end -> duplicated clip immediately plays & is unlinked
  const { session: dupSession, newClipId } = duplicateTimelineClip(
    base,
    introChordClip.id,
    base.totalTicks
  );
  assert.ok(newClipId);
  const dupClip = dupSession.clips.find((c) => c.id === newClipId)!;
  assert.equal(dupClip.linkedSourceId, undefined);
  const dupEvents = collectTimelineEventsInWindow(
    dupSession,
    dupClip.startTick,
    dupClip.startTick + TICKS_PER_BAR
  ).filter((e) => e.clipId === newClipId);
  assert.ok(dupEvents.length > 0);
});

test('PR #11: Independent editing of repeated song section (Final Chorus) does not modify Chorus 1 or source', () => {
  const demo = createFullSongDemo();
  const base = demo.timelineSession;
  const chorusClips = base.clips.filter(
    (c) => c.trackId === 'trk-chords' && c.sourceSceneId === 'fs-scene-chorus'
  );
  assert.ok(chorusClips.length >= 2, 'Full song has repeated Chorus occurrences');
  const chorus1 = chorusClips[0];
  const finalChorus = chorusClips[chorusClips.length - 1];

  const origChorus1Midis = collectTimelineEventsInWindow(
    base,
    chorus1.startTick,
    chorus1.startTick + TICKS_PER_BAR
  )
    .filter((e) => e.trackId === 'trk-chords')
    .map((e) => e.midi);

  // Transpose Final Chorus up +7 semitones in default 'copy' scope
  const edited = editClipNotes(
    base,
    finalChorus.id,
    (notes) => notes.map((n) => ({ ...n, midi: n.midi + 7 })),
    'copy'
  );

  const afterChorus1Midis = collectTimelineEventsInWindow(
    edited,
    chorus1.startTick,
    chorus1.startTick + TICKS_PER_BAR
  )
    .filter((e) => e.trackId === 'trk-chords')
    .map((e) => e.midi);
  const afterFinalMidis = collectTimelineEventsInWindow(
    edited,
    finalChorus.startTick,
    finalChorus.startTick + TICKS_PER_BAR
  )
    .filter((e) => e.trackId === 'trk-chords')
    .map((e) => e.midi);

  assert.deepEqual(afterChorus1Midis, origChorus1Midis, 'Chorus 1 playback must stay completely unchanged');
  assert.deepEqual(
    afterFinalMidis,
    origChorus1Midis.map((m) => m + 7),
    'Final Chorus playback must reflect the independent +7 semitone edit'
  );
});

test('PR #11: V2 projectStore round-trip preserves TimelineSession loop region and track instruments', () => {
  const demo = createFullSongDemo();
  let tl = setTimelineLoopRegion(demo.timelineSession, {
    loopEnabled: true,
    loopStartTick: TICKS_PER_BAR * 8,
    loopEndTick: TICKS_PER_BAR * 16,
  });
  tl = updateTimelineTrack(tl, 'trk-arp', { instrument: 'bell', gain: 0.72, pan: 0.35 });

  const serialized = serializeProject({
    ...demo.snapshot,
    timelineSession: tl,
    automationLanes: demo.automationLanes,
  });
  assert.equal(serialized.schemaVersion, 2);

  const res = deserializeProject(serialized);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.warnings.length, 0);
  const restored = res.project.timelineSession!;
  assert.equal(restored.loopEnabled, true);
  assert.equal(restored.loopStartTick, TICKS_PER_BAR * 8);
  assert.equal(restored.loopEndTick, TICKS_PER_BAR * 16);
  const arpTrack = restored.tracks.find((t) => t.id === 'trk-arp')!;
  assert.equal(arpTrack.instrument, 'bell');
  assert.equal(arpTrack.gain, 0.72);
  assert.equal(arpTrack.pan, 0.35);
});
