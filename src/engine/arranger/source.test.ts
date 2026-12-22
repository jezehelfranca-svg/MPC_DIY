import test from 'node:test';
import assert from 'node:assert/strict';
import type { AudioLoopEditConfig, AudioTakeLane, TimelineClip, TimelineSession, TimelineTrack } from '../timeline/model';
import { syncAudioTrackClipsFromComp } from '../timeline/audioTracks';
import { barsToSelection, type DraftNote } from './types';
import {
  checkSliceLimits,
  placeTranscribedNotes,
  resolveMelodySource,
  secToTicks,
  ticksToSec,
  type AudioSlice,
  type BeatNote,
  type MelodySource,
  type ResolveResult,
} from './source';

const BAR = 1920;
const SEL = barsToSelection(9, 16);
const BPM = 120;
const BOUNCE = 'This audio is time-stretched or looped. Bounce it to a new take first, then select that take.';

function mkTake(over: Partial<AudioTakeLane> = {}): AudioTakeLane {
  return {
    id: 'take1', name: 'Take 1', audioAssetId: 'asset1', recordedAt: '2026-01-01T00:00:00Z',
    startTick: 15360, lengthTicks: 15360, durationSec: 16, sampleRate: 44100, channels: 1,
    latencyCompMs: 0, waveformPeaks: [], ...over,
  };
}
function mkLoopEdit(over: Partial<AudioLoopEditConfig> = {}): AudioLoopEditConfig {
  return {
    enabled: true, bypass: false, sourceBpm: 120, barsCount: 8, loopRepeats: 1, followProjectTempo: false,
    stretchMode: 'off', trimStartSec: 1, trimEndSec: 10, fadeInSec: 0, fadeOutSec: 0,
    transientSensitivity: 0.5, transientMarkersSec: [], frozen: false, ...over,
  };
}
function mkTrack(over: Partial<TimelineTrack> = {}): TimelineTrack {
  return {
    id: 'trk1', name: 'Audio', kind: 'audio', color: 'sky', inputSource: 'audio', armed: false, monitor: false,
    muted: false, solo: false, gain: 1, pan: 0, reverbSend: 0, delaySend: 0,
    instrument: 'audio', midiChannel: 0, midiProgram: 0, takeLanes: [mkTake()], ...over,
  };
}
function mkClip(over: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id: 'clip1', trackId: 'trk1', name: 'Clip', clipType: 'midi', sourceRevision: 0, startTick: 15360,
    sourceOffsetTicks: 0, lengthTicks: 15360, gain: 1, muted: false, loop: false, loopLengthTicks: 15360,
    quantizeGridTicks: 0, notes: [], ...over,
  };
}
function mkAudioClip(over: Partial<TimelineClip> = {}): TimelineClip {
  return mkClip({ clipType: 'audio', audioAssetId: 'asset2', ...over });
}
function note(startTick: number, durationTicks = 480, midi = 60) {
  return { id: `n${startTick}-${midi}`, midi, rawStartTick: startTick, startTick, durationTicks, velocity: 0.8, channel: 0 };
}
function mkSession(tracks: TimelineTrack[] = [mkTrack()], clips: TimelineClip[] = []): TimelineSession {
  return {
    id: 's1', name: 'S', sourceType: 'custom', bpm: BPM, swing: 0, totalTicks: 30720,
    tracks, clips, sectionMarkers: [],
  };
}
const takeSource: MelodySource = { kind: 'take', trackId: 'trk1', takeId: 'take1' };

function resolveTake(over: Partial<AudioTakeLane> = {}): ResolveResult {
  return resolveMelodySource(mkSession([mkTrack({ takeLanes: [mkTake(over)] })]), takeSource, SEL, BPM);
}
function sliceOf(r: ResolveResult): AudioSlice {
  assert.ok(r.ok && r.kind === 'audio', `expected audio result, got ${JSON.stringify(r)}`);
  return r.slice;
}
function notesOf(r: ResolveResult): DraftNote[] {
  assert.ok(r.ok && r.kind === 'midi', `expected midi result, got ${JSON.stringify(r)}`);
  return r.notes;
}
function reasonOf(r: ResolveResult): string {
  assert.ok(!r.ok, `expected failure, got ${JSON.stringify(r)}`);
  return r.reason;
}
function resolveClip(clip: TimelineClip, kind: 'midiClip' | 'audioClip', bpm = BPM): ResolveResult {
  return resolveMelodySource(mkSession([mkTrack()], [clip]), { kind, clipId: clip.id }, SEL, bpm);
}
const beat = (startBeat: number, duration = 1, pitch = 60, velocity = 0.8): BeatNote => ({ pitch, startBeat, duration, velocity });

test('tick/second conversions at 120 and 90 bpm', () => {
  assert.equal(ticksToSec(BAR, 120), 2);
  assert.equal(secToTicks(2, 120), BAR);
  assert.equal(secToTicks(ticksToSec(BAR, 90), 90), BAR);
});

test('take at bar 9 covering bars 9-16 is used whole', () => {
  const s = sliceOf(resolveTake());
  assert.equal(s.sourceStartSec, 0);
  assert.equal(s.sourceEndSec, 16);
  assert.equal(s.projectStartTick, 15360);
  assert.deepEqual(s.from, { kind: 'asset', audioAssetId: 'asset1' });
  assert.equal(s.label, 'Take 1');
});

test('take starting at bar 7 is cut 4 s in', () => {
  const s = sliceOf(resolveTake({ startTick: 11520 }));
  assert.equal(s.sourceStartSec, 4);
  assert.equal(s.sourceEndSec, 16);
  assert.equal(s.projectStartTick, 15360);
});

test('take starting at bar 10 keeps the leading rest; offset is added exactly once', () => {
  const s = sliceOf(resolveTake({ startTick: 17280 }));
  assert.equal(s.sourceStartSec, 0);
  assert.equal(s.sourceEndSec, 14);
  assert.equal(s.projectStartTick, 17280);
  const [n] = placeTranscribedNotes([beat(0)], s, SEL);
  assert.notEqual(n.startTick, 17280);
  assert.notEqual(n.startTick, 3840);
  assert.equal(n.startTick, 1920);
});

test('trimmed take adds trimStart and clamps to trimEnd', () => {
  const s = sliceOf(resolveTake({ loopEdit: mkLoopEdit() }));
  assert.equal(s.sourceStartSec, 1);
  assert.equal(s.sourceEndSec, 10);
  assert.equal(s.projectStartTick, 15360);
});

test('trimmed take starting before the selection adds trim and lead-in once each', () => {
  const s = sliceOf(resolveTake({ startTick: 11520, loopEdit: mkLoopEdit({ trimEndSec: 15 }) }));
  assert.equal(s.sourceStartSec, 5);
  assert.equal(s.sourceEndSec, 15);
});

test('bypassed or disabled loopEdit ignores trim, even with stretch settings', () => {
  for (const loopEdit of [
    mkLoopEdit({ bypass: true }),
    mkLoopEdit({ enabled: false }),
    mkLoopEdit({ bypass: true, stretchMode: 'granular', loopRepeats: 4 }),
  ]) {
    const s = sliceOf(resolveTake({ loopEdit }));
    assert.equal(s.sourceStartSec, 0);
    assert.equal(s.sourceEndSec, 16);
  }
});

test('stretched, tempo-following, looped or frozen audio asks for a bounce', () => {
  const variants: Partial<AudioLoopEditConfig>[] = [
    { stretchMode: 'granular' }, { stretchMode: 'repitch' }, { followProjectTempo: true },
    { loopRepeats: 2 }, { frozen: true },
  ];
  for (const v of variants) {
    assert.equal(reasonOf(resolveTake({ loopEdit: mkLoopEdit(v) })), BOUNCE, JSON.stringify(v));
    assert.equal(reasonOf(resolveClip(mkAudioClip({ loopEdit: mkLoopEdit(v) }), 'audioClip')), BOUNCE, JSON.stringify(v));
  }
});

test('take source is clamped to the recorded duration', () => {
  assert.equal(sliceOf(resolveTake({ durationSec: 12 })).sourceEndSec, 12);
});

test('audio clip offset is included exactly once', () => {
  const s = sliceOf(resolveClip(mkAudioClip({ audioOffsetSec: 0.5 }), 'audioClip'));
  assert.equal(s.sourceStartSec, 0.5);
  assert.equal(s.sourceEndSec, 16.5);
  assert.equal(s.projectStartTick, 15360);
  assert.deepEqual(s.from, { kind: 'asset', audioAssetId: 'asset2' });
});

test('audio clip starting before the selection: offset plus lead-in', () => {
  const s = sliceOf(resolveClip(mkAudioClip({ startTick: 11520, audioOffsetSec: 0.5 }), 'audioClip'));
  assert.equal(s.sourceStartSec, 4.5);
  assert.equal(s.sourceEndSec, 16.5);
  assert.equal(s.projectStartTick, 15360);
});

// audioDurationSec is the playable length counted from audioOffsetSec (see
// syncAudioTrackClipsFromComp and buildAudioSlicesForWindow), not an absolute end.
test('comp-generated audio clip with a non-zero offset keeps its full range', () => {
  const take = mkTake({ startTick: 0, lengthTicks: 30720, durationSec: 32 });
  const track = mkTrack({
    takeLanes: [take],
    compRegions: [{ id: 'r1', takeId: 'take1', startTick: 15360, endTick: 30720 }],
  });
  const session = syncAudioTrackClipsFromComp(mkSession([track]), track);
  const [clip] = session.clips;
  assert.equal(clip.audioOffsetSec, 16);
  assert.equal(clip.audioDurationSec, 16);
  const s = sliceOf(resolveMelodySource(session, { kind: 'audioClip', clipId: clip.id }, SEL, BPM));
  assert.equal(s.sourceStartSec, 16);
  assert.equal(s.sourceEndSec, 32);
  assert.equal(checkSliceLimits(s), null);
});

test('take or audio clip outside the selection fails', () => {
  assert.match(reasonOf(resolveTake({ startTick: 0 })), /outside/);
  // Touching the start of a half-open range is not overlap.
  assert.match(reasonOf(resolveTake({ startTick: 0, lengthTicks: 15360 })), /outside/);
  assert.match(reasonOf(resolveTake({ startTick: 30720 })), /outside/);
  assert.match(reasonOf(resolveClip(mkAudioClip({ startTick: 30720 }), 'audioClip')), /outside/);
});

test('missing take, track or clip fails', () => {
  const session = mkSession();
  const sources: MelodySource[] = [
    { kind: 'take', trackId: 'trk1', takeId: 'nope' },
    { kind: 'take', trackId: 'nope', takeId: 'take1' },
    { kind: 'audioClip', clipId: 'nope' },
    { kind: 'midiClip', clipId: 'nope' },
  ];
  for (const src of sources) assert.match(reasonOf(resolveMelodySource(session, src, SEL, BPM)), /no longer exists/);
});

test('clip kind mismatches and asset-less audio clips fail', () => {
  reasonOf(resolveClip(mkAudioClip(), 'midiClip'));
  reasonOf(resolveClip(mkClip(), 'audioClip'));
  reasonOf(resolveClip(mkAudioClip({ audioAssetId: undefined }), 'audioClip'));
});

test('null session fails for every non-pad source', () => {
  const sources: MelodySource[] = [takeSource, { kind: 'audioClip', clipId: 'c' }, { kind: 'midiClip', clipId: 'c' }];
  for (const src of sources) reasonOf(resolveMelodySource(null, src, SEL, BPM));
});

test('pad source starts at the selection and lasts its length at the given tempo', () => {
  const src: MelodySource = { kind: 'pad', padId: 'p1', label: 'Pad 1' };
  for (const [bpm, sec] of [[120, 16], [90, (8 * 4 * 60) / 90]]) {
    const s = sliceOf(resolveMelodySource(null, src, SEL, bpm));
    assert.equal(s.projectStartTick, SEL.startTick);
    assert.equal(s.sourceStartSec, 0);
    assert.ok(Math.abs(s.sourceEndSec - sec) < 1e-9);
    assert.deepEqual(s.from, { kind: 'pad', padId: 'p1', startNorm: 0, endNorm: 1 });
    assert.equal(s.label, 'Pad 1');
  }
});

test('MIDI clip at bar 9 gives selection-relative notes, sorted', () => {
  const r = resolveClip(mkClip({ notes: [note(960, 480, 64), note(0, 480, 60)] }), 'midiClip');
  assert.deepEqual(notesOf(r).map((n) => [n.startTick, n.midi, n.durationTicks]), [[0, 60, 480], [960, 64, 480]]);
});

test('MIDI clip starting at bar 5: notes are relative to the selection; earlier notes excluded', () => {
  const clip = mkClip({
    startTick: 7680, lengthTicks: 23040, loopLengthTicks: 23040,
    notes: [
      note(0, 480, 50), // bar 5
      note(7200, 960, 51), // starts in bar 8, held into bar 9
      note(7680, 480, 60), // bar 9
      note(9600 + 240, 480, 62), // bar 10 + an eighth
    ],
  });
  const notes = notesOf(resolveClip(clip, 'midiClip'));
  assert.deepEqual(notes.map((n) => [n.midi, n.startTick]), [[60, 0], [62, 2160]]);
});

test('MIDI note crossing the selection end is shortened; later notes dropped', () => {
  const clip = mkClip({
    lengthTicks: 17280, loopLengthTicks: 17280,
    notes: [note(15360 - 480, 1920), note(15360, 480, 70)],
  });
  const notes = notesOf(resolveClip(clip, 'midiClip'));
  assert.deepEqual(notes.map((n) => [n.startTick, n.durationTicks]), [[14880, 480]]);
});

test('muted MIDI clip yields no notes', () => {
  assert.deepEqual(notesOf(resolveClip(mkClip({ muted: true, notes: [note(0)] }), 'midiClip')), []);
});

test('placeTranscribedNotes clips to the selection, sanitizes and sorts', () => {
  const slice = sliceOf(resolveTake());
  const out = placeTranscribedNotes(
    [
      beat(31, 4, 72), // crosses the end
      beat(32, 1, 73), // starts at the end
      beat(40, 1, 74), // beyond
      beat(-1, 2, 75), // before 0
      beat(Number.NaN, 1, 76),
      beat(2, Number.POSITIVE_INFINITY, 77),
      beat(2, 1, Number.NaN),
      beat(2, 1, 78, Number.NaN),
      beat(4, 0, 65), // zero duration
      beat(4, -1, 64), // negative duration
      beat(1, 1, 67.4),
    ],
    slice,
    SEL
  );
  assert.deepEqual(out.map((n) => [n.midi, n.startTick, n.durationTicks]), [
    [67, 480, 480],
    [64, 1920, 1],
    [65, 1920, 1],
    [72, 14880, 480],
  ]);
  assert.equal(out[3].startTick + out[3].durationTicks, 15360);
});

test('placeTranscribedNotes: offset pushes late notes past the end; velocity is clamped', () => {
  const slice = sliceOf(resolveTake({ startTick: 17280 }));
  const out = placeTranscribedNotes([beat(0, 1, 60, 3), beat(1, 1, 60, 0), beat(28, 1)], slice, SEL);
  assert.deepEqual(out.map((n) => n.startTick), [1920, 2400]);
  assert.deepEqual(out.map((n) => n.velocity), [1, 0.05]);
});

test('checkSliceLimits', () => {
  const slice = (sourceStartSec: number, sourceEndSec: number): AudioSlice => ({
    from: { kind: 'pad', padId: 'p', startNorm: 0, endNorm: 1 }, label: 'x', sourceStartSec, sourceEndSec, projectStartTick: 0,
  });
  assert.match(checkSliceLimits(slice(0, 61)) ?? '', /60/);
  assert.ok(checkSliceLimits(slice(0, 0)));
  assert.ok(checkSliceLimits(slice(5, 4)));
  assert.equal(checkSliceLimits(slice(0, 30)), null);
  assert.equal(checkSliceLimits(slice(10, 70)), null);
});

test('pad source carries its trim points and refuses a reversed pad', () => {
  const trimmed = sliceOf(resolveMelodySource(null, { kind: 'pad', padId: 'p1', label: 'P', startNorm: 0.25, endNorm: 0.75 }, SEL, 120));
  assert.deepEqual(trimmed.from, { kind: 'pad', padId: 'p1', startNorm: 0.25, endNorm: 0.75 });
  const reversed = resolveMelodySource(null, { kind: 'pad', padId: 'p1', label: 'P', reverse: true }, SEL, 120);
  assert.equal(reversed.ok, false);
});

test('audio clip with active loop editing reads from the trim start, like playback', () => {
  const clip = mkAudioClip({ audioOffsetSec: 16, audioDurationSec: 16, loopEdit: mkLoopEdit({ trimStartSec: 2, trimEndSec: 30 }) });
  const s = sliceOf(resolveMelodySource(mkSession([mkTrack()], [clip]), { kind: 'audioClip', clipId: 'clip1' }, SEL, 120));
  assert.equal(s.sourceStartSec, 2);
  assert.equal(s.sourceEndSec, 18);
});

test('a take longer than its loop-edit cycle is treated as a loop', () => {
  const r = resolveTake({ loopEdit: mkLoopEdit({ barsCount: 2 }) });
  assert.equal(r.ok, false);
});
