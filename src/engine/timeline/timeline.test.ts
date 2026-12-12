import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addTimelineTrack,
  commitMidiOverdubToSession,
  createMidiOverdubBuffer,
  createTimelineFromSpans,
  duplicateTimelineClip,
  editClipNotes,
  moveTimelineClip,
  quantizeTimelineClip,
  recordMidiOverdubEvent,
  splitTimelineClipAtTick,
  toggleTimelineClipLoop,
  trimTimelineClip,
} from './index';
import { compileFlowPlan } from '../flow/compile';
import { createNightLineFlowArrangement, createNightLineSequences } from '../flow/fixtures/nightLine';
import { TICKS_PER_BAR, TICKS_PER_QUARTER, TICKS_PER_SIXTEENTH } from '../flow/model';

function makeNightLineTimeline() {
  const sequences = createNightLineSequences();
  const flow = createNightLineFlowArrangement();
  const compiled = compileFlowPlan(flow, sequences);
  if (!compiled.ok) throw new Error(compiled.error);
  return createTimelineFromSpans({
    name: 'Night Line Plan',
    sourceType: 'plan',
    bpm: 96,
    swing: 54,
    spans: compiled.spans,
    scenes: flow.scenes,
    sequences,
  });
}

test('PR 08: Night Line timeline builds 4 tracks, 10 section markers, and 122,880 total ticks (64 bars)', () => {
  const tl = makeNightLineTimeline();
  assert.equal(tl.tracks.length, 4);
  assert.equal(tl.sectionMarkers.length, 10);
  assert.equal(tl.totalTicks, 64 * TICKS_PER_BAR); // 122,880 ticks
  assert.ok(tl.clips.some((c) => c.trackId === 'trk-chords'));
  assert.ok(tl.clips.some((c) => c.trackId === 'trk-arp'));
  assert.ok(tl.clips.some((c) => c.trackId === 'trk-bass'));
  assert.ok(tl.clips.some((c) => c.trackId === 'trk-drums'));
});

test('PR 08: Edit this copy (default) changes ONLY the target occurrence; earlier appearances remain intact', () => {
  const tl = makeNightLineTimeline();
  // Find the two Chorus chord clips (Chorus pass 1 and Chorus pass 2 share linkedSourceId = scene-chorus:chords)
  const chorusClips = tl.clips.filter(
    (c) => c.trackId === 'trk-chords' && c.sourceSceneId === 'scene-chorus'
  );
  assert.equal(chorusClips.length, 2);
  const firstChorus = chorusClips[0];
  const secondChorus = chorusClips[1];
  assert.equal(firstChorus.linkedSourceId, secondChorus.linkedSourceId);

  const origFirstMidi = firstChorus.notes[0].midi;
  const origSecondMidi = secondChorus.notes[0].midi;

  // Edit secondChorus with default scope ('copy') -> transpose up +5 semitones
  const edited = editClipNotes(
    tl,
    secondChorus.id,
    (notes) => notes.map((n) => ({ ...n, midi: n.midi + 5 })),
    'copy'
  );

  const afterFirst = edited.clips.find((c) => c.id === firstChorus.id)!;
  const afterSecond = edited.clips.find((c) => c.id === secondChorus.id)!;

  assert.equal(afterFirst.notes[0].midi, origFirstMidi, 'Earlier Chorus must remain completely unchanged');
  assert.equal(afterSecond.notes[0].midi, origSecondMidi + 5, 'Edited copy must reflect transposition');
  assert.equal(afterSecond.linkedSourceId, undefined, 'Edited copy is unlinked from shared source');
});

test('PR 08: Edit linked source explicitly updates all linked occurrences together', () => {
  const tl = makeNightLineTimeline();
  const chorusClips = tl.clips.filter(
    (c) => c.trackId === 'trk-chords' && c.sourceSceneId === 'scene-chorus'
  );
  const origFirstMidi = chorusClips[0].notes[0].midi;

  const edited = editClipNotes(
    tl,
    chorusClips[1].id,
    (notes) => notes.map((n) => ({ ...n, midi: n.midi + 2 })),
    'linked'
  );

  assert.equal(edited.clips.find((c) => c.id === chorusClips[0].id)!.notes[0].midi, origFirstMidi + 2);
  assert.equal(edited.clips.find((c) => c.id === chorusClips[1].id)!.notes[0].midi, origFirstMidi + 2);
});

test('PR 08: Move, duplicate, split, trim, loop, and lossless quantize/unquantize preserve rawStartTick', () => {
  const tl = makeNightLineTimeline();
  const clip = tl.clips.find((c) => c.trackId === 'trk-arp')!;

  // Move
  const moved = moveTimelineClip(tl, clip.id, TICKS_PER_BAR * 2, TICKS_PER_QUARTER);
  assert.equal(moved.clips.find((c) => c.id === clip.id)!.startTick, TICKS_PER_BAR * 2);

  // Split in the middle
  const midTick = TICKS_PER_BAR * 2 + Math.floor(clip.lengthTicks / 2);
  const { session: splitSession, rightClipId } = splitTimelineClipAtTick(moved, clip.id, midTick);
  assert.ok(rightClipId);
  const left = splitSession.clips.find((c) => c.id === clip.id)!;
  const right = splitSession.clips.find((c) => c.id === rightClipId)!;
  assert.equal(left.lengthTicks + right.lengthTicks, clip.lengthTicks);
  assert.equal(right.startTick, midTick);

  // Duplicate & loop toggle & trim
  const { session: dupSession, newClipId } = duplicateTimelineClip(splitSession, right.id);
  assert.ok(newClipId);
  const looped = toggleTimelineClipLoop(dupSession, newClipId!);
  assert.equal(looped.clips.find((c) => c.id === newClipId)!.loop, true);
  const trimmed = trimTimelineClip(looped, newClipId!, 'end', TICKS_PER_BAR, TICKS_PER_QUARTER);
  assert.equal(trimmed.clips.find((c) => c.id === newClipId)!.lengthTicks, right.lengthTicks + TICKS_PER_BAR);

  // Lossless quantize -> unquantize restores rawStartTick
  const offGrid = editClipNotes(tl, clip.id, () => [
    {
      id: 'off-1',
      midi: 64,
      rawStartTick: 137, // 17 ticks late off 16th grid (120)
      startTick: 137,
      durationTicks: 240,
      velocity: 0.8,
      channel: 1,
    },
  ]);
  const quantized = quantizeTimelineClip(offGrid, clip.id, TICKS_PER_SIXTEENTH);
  assert.equal(quantized.clips.find((c) => c.id === clip.id)!.notes[0].startTick, 120);
  assert.equal(quantized.clips.find((c) => c.id === clip.id)!.notes[0].rawStartTick, 137);

  const unquantized = quantizeTimelineClip(quantized, clip.id, 0);
  assert.equal(unquantized.clips.find((c) => c.id === clip.id)!.notes[0].startTick, 137);
});

test('PR 08: Simultaneous keyboard (Ch 1) and pad (Ch 10) overdub lands on separate armed tracks and ignores playback', () => {
  let tl = makeNightLineTimeline();
  tl = addTimelineTrack(tl, { name: 'Keys Solo', kind: 'keys', inputSource: 'keys' });
  const keysTrack = tl.tracks[tl.tracks.length - 1];
  const drumsTrack = tl.tracks.find((t) => t.id === 'trk-drums')!;
  // Ensure only keysTrack and drumsTrack are armed
  tl = {
    ...tl,
    tracks: tl.tracks.map((t) => ({
      ...t,
      armed: t.id === keysTrack.id || t.id === drumsTrack.id,
    })),
  };

  const buf = createMidiOverdubBuffer(TICKS_PER_BAR, 0);

  // Playback event must be ignored (prevents double recording)
  const ignoredCount = recordMidiOverdubEvent(buf, tl.tracks, {
    source: 'playback',
    inputKind: 'keys',
    type: 'noteOn',
    tick: TICKS_PER_BAR,
    channel: 0,
    midi: 60,
    velocity: 0.9,
  });
  assert.equal(ignoredCount, 0);

  // Simultaneous live key C4 (Ch 1) + live pad Kick 36 (Ch 10) + sustain pedal + pitch bend
  recordMidiOverdubEvent(buf, tl.tracks, {
    source: 'live',
    inputKind: 'keys',
    type: 'cc',
    tick: TICKS_PER_BAR + 10,
    channel: 0,
    controller: 64,
    value: 127,
  });
  recordMidiOverdubEvent(buf, tl.tracks, {
    source: 'live',
    inputKind: 'keys',
    type: 'noteOn',
    tick: TICKS_PER_BAR + 15,
    channel: 0,
    midi: 60,
    velocity: 0.85,
  });
  recordMidiOverdubEvent(buf, tl.tracks, {
    source: 'live',
    inputKind: 'pads',
    type: 'noteOn',
    tick: TICKS_PER_BAR + 15,
    channel: 9,
    midi: 36,
    velocity: 0.92,
    padId: 'A01',
  });
  // Release key early while sustain is held, release pad immediately
  recordMidiOverdubEvent(buf, tl.tracks, {
    source: 'live',
    inputKind: 'keys',
    type: 'noteOff',
    tick: TICKS_PER_BAR + 120,
    channel: 0,
    midi: 60,
  });
  recordMidiOverdubEvent(buf, tl.tracks, {
    source: 'live',
    inputKind: 'pads',
    type: 'noteOff',
    tick: TICKS_PER_BAR + 135,
    channel: 9,
    midi: 36,
    padId: 'A01',
  });
  // Release sustain pedal at +600 ticks
  recordMidiOverdubEvent(buf, tl.tracks, {
    source: 'live',
    inputKind: 'keys',
    type: 'cc',
    tick: TICKS_PER_BAR + 600,
    channel: 0,
    controller: 64,
    value: 0,
  });

  const { session: committed, createdClipIds } = commitMidiOverdubToSession(
    tl,
    buf,
    TICKS_PER_BAR + 960
  );
  assert.equal(createdClipIds.length, 2);

  const keysClip = committed.clips.find((c) => c.trackId === keysTrack.id && createdClipIds.includes(c.id))!;
  const drumsClip = committed.clips.find((c) => c.trackId === drumsTrack.id && createdClipIds.includes(c.id))!;

  assert.equal(keysClip.notes.length, 1);
  assert.equal(keysClip.notes[0].midi, 60);
  assert.equal(keysClip.notes[0].rawStartTick, 15);
  // Sustained until pedal release at +600 (600 - 15 = 585 ticks)
  assert.equal(keysClip.notes[0].durationTicks, 585);
  assert.equal(keysClip.controllers?.length, 2);

  assert.equal(drumsClip.notes.length, 1);
  assert.equal(drumsClip.notes[0].midi, 36);
  assert.equal(drumsClip.notes[0].padId, 'A01');
  assert.equal(drumsClip.notes[0].durationTicks, 120);
});
