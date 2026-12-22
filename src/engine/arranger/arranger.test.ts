import test from 'node:test';
import assert from 'node:assert/strict';
import type { TimelineClip, TimelineSession, TimelineTrack } from '../timeline/model';
import {
  QUARTET_ROLES,
  ROLE_SPECS,
  allocateChannels,
  applyDraft,
  barsToSelection,
  buildQuartetFixtureDraft,
  draftPreviewEvents,
  draftStaleReason,
  FIXTURE_CHORDS,
  FIXTURE_MELODY,
  isArrangerEnabled,
  makeRunContext,
  validateDraft,
  type ArrangerDraft,
  type ArrangerRole,
} from './index';

const SEL = barsToSelection(9, 16);

function mkTrack(id: string, channel: number, kind: TimelineTrack['kind'] = 'keys'): TimelineTrack {
  return {
    id, name: id, kind, color: 'sky', inputSource: 'none', armed: false, monitor: false,
    muted: false, solo: false, gain: 1, pan: 0, reverbSend: 0, delaySend: 0,
    instrument: kind === "drums" ? "kitAcoustic" : "keys", midiChannel: channel, midiProgram: 0,
  };
}
function mkClip(id: string, trackId: string, startTick: number): TimelineClip {
  return {
    id, trackId, name: id, clipType: 'midi', sourceRevision: 0, startTick, sourceOffsetTicks: 0,
    lengthTicks: 1920, gain: 1, muted: false, loop: false, loopLengthTicks: 1920, quantizeGridTicks: 0,
    notes: [{ id: `${id}-n0`, midi: 60, rawStartTick: 0, startTick: 0, durationTicks: 480, velocity: 0.8, channel: 0 }],
  };
}
function mkSession(channels: number[] = [0, 1, 9], bpm = 120): TimelineSession {
  const tracks = channels.map((ch, i) => mkTrack(`t${i}`, ch, ch === 9 ? 'drums' : 'keys'));
  return {
    id: 'sess-1', name: 'Test', sourceType: 'custom', bpm, swing: 0, totalTicks: 15360,
    tracks, clips: tracks.map((t, i) => mkClip(`c${i}`, t.id, 0)), sectionMarkers: [],
  };
}
function counterId() {
  let n = 0;
  return (p: string) => `${p}-${++n}`;
}
function draftFor(session: TimelineSession | null, opts: Parameters<typeof makeRunContext>[2] = {}) {
  return buildQuartetFixtureDraft(makeRunContext(session, SEL, opts));
}
function clone<T>(x: T): T {
  return structuredClone(x);
}
/** Mutate a draft's first part of a role via callback; returns the draft. */
function tweak(d: ArrangerDraft, fn: (d: ArrangerDraft) => void): ArrangerDraft {
  const c = clone(d);
  fn(c);
  return c;
}
function assertRejected(session: TimelineSession | null, draft: ArrangerDraft, label: string) {
  const before = clone(session);
  const v = validateDraft(draft, session);
  assert.equal(v.ok, false, `${label}: validateDraft should fail`);
  assert.throws(() => applyDraft(session, draft), Error, `${label}: applyDraft should throw`);
  assert.deepEqual(session, before, `${label}: session untouched`);
}

test('barsToSelection maps 1-based inclusive bars to half-open tick ranges', () => {
  assert.deepEqual(barsToSelection(9, 16), { startTick: 15360, endTickExclusive: 30720 });
  assert.deepEqual(barsToSelection(13, 14), { startTick: 23040, endTickExclusive: 26880 });
});

test('fixture quartet validates; violin1 is the melody; cello respects minimum duration', () => {
  assert.equal(FIXTURE_CHORDS.length, 8);
  const d = draftFor(null);
  assert.deepEqual(validateDraft(d, null), { ok: true });
  assert.deepEqual(d.parts.map((p) => p.role), [...QUARTET_ROLES]);
  assert.deepEqual(d.parts[0].notes, FIXTURE_MELODY);
  const cello = d.parts.find((p) => p.role === 'cello')!;
  assert.ok(cello.notes.length > 0);
  assert.ok(cello.notes.every((n) => n.durationTicks >= 240));
  for (const n of FIXTURE_MELODY) {
    assert.ok(n.midi >= 55 && n.midi <= 103);
    assert.ok(n.startTick + n.durationTicks <= 15360);
  }
  // at least one rest in the melody
  assert.ok(FIXTURE_MELODY.some((n, i) => i > 0 && n.startTick > FIXTURE_MELODY[i - 1].startTick + FIXTURE_MELODY[i - 1].durationTicks));
});

test('fixture respects requested and locked roles; throws on wrong length', () => {
  const d = draftFor(null, { requestedRoles: ['violin1', 'cello', 'viola'], lockedRoles: ['viola'] });
  assert.deepEqual(d.parts.map((p) => p.role), ['violin1', 'cello']);
  assert.deepEqual(validateDraft(d, null), { ok: true });
  assert.throws(() => buildQuartetFixtureDraft(makeRunContext(null, barsToSelection(9, 14))));
});

test('applyDraft adds 4 tracks + 4 clips at bar 9 with relative notes and safe channels, without mutating', () => {
  const session = mkSession();
  const snapshot = clone(session);
  const d = draftFor(session);
  const { session: out } = applyDraft(session, d, { makeId: counterId() });
  assert.deepEqual(session, snapshot, 'input not mutated');
  assert.equal(out.tracks.length, session.tracks.length + 4);
  assert.equal(out.clips.length, session.clips.length + 4);
  assert.deepEqual(out.tracks.slice(0, 3), snapshot.tracks);
  assert.deepEqual(out.clips.slice(0, 3), snapshot.clips);
  const newClips = out.clips.slice(3);
  for (const c of newClips) {
    assert.equal(c.startTick, 15360);
    assert.equal(c.lengthTicks, 15360);
  }
  const v1 = newClips[0];
  assert.equal(v1.notes[0].startTick, FIXTURE_MELODY[0].startTick);
  assert.equal(v1.notes[0].rawStartTick, FIXTURE_MELODY[0].startTick);
  assert.equal(out.totalTicks, 30720);
  const newTracks = out.tracks.slice(3);
  const chans = newTracks.map((t) => t.midiChannel);
  assert.equal(new Set(chans).size, 4);
  for (const ch of chans) {
    assert.notEqual(ch, 9);
    assert.ok(![0, 1].includes(ch));
  }
  for (const c of newClips) assert.ok(c.notes.every((n) => chans.includes(n.channel)));
});

test('applyDraft is deterministic with a deterministic makeId', () => {
  const session = mkSession();
  const d = draftFor(session, { runId: 'r1' });
  const a = applyDraft(session, d, { makeId: counterId() });
  const b = applyDraft(session, d, { makeId: counterId() });
  assert.deepEqual(a, b);
});

test('apply / undo / redo with a history stack yields exactly one entry', () => {
  const before = mkSession();
  const history: TimelineSession[] = [before];
  const after = applyDraft(before, draftFor(before), { makeId: counterId() }).session;
  history.push(after);
  assert.equal(history.length, 2);
  let cursor = history.length - 1;
  cursor -= 1; // undo
  assert.deepEqual(history[cursor], before);
  cursor += 1; // redo
  assert.deepEqual(history[cursor], after);
  assert.equal(after.tracks.length - before.tracks.length, 4);
});

test('cancel / preview makes no edits', () => {
  const session = mkSession();
  const snapshot = clone(session);
  const d = draftFor(session);
  draftPreviewEvents(d);
  draftPreviewEvents(d, ['cello']);
  assert.deepEqual(session, snapshot);
});

test('invalid drafts are rejected by validateDraft and applyDraft, leaving the session untouched', () => {
  const session = mkSession();
  const base = draftFor(session);
  const part = (d: ArrangerDraft, role: ArrangerRole) => d.parts.find((p) => p.role === role)!;

  assertRejected(session, tweak(base, (d) => { part(d, 'violin1').notes[0].startTick = NaN; }), 'NaN start');
  assertRejected(session, tweak(base, (d) => { part(d, 'violin1').notes[0].startTick = Infinity; }), 'Infinity start');
  assertRejected(session, tweak(base, (d) => { part(d, 'violin1').notes[0].midi = 128; }), 'pitch 128');
  assertRejected(session, tweak(base, (d) => { part(d, 'violin1').notes[0].midi = 40; }), 'pitch out of role range');
  assertRejected(session, tweak(base, (d) => { part(d, 'cello').notes[0].midi = 90; }), 'cello pitch too high');
  assertRejected(session, tweak(base, (d) => { part(d, 'violin1').notes[0].durationTicks = 0; }), 'duration 0');
  assertRejected(session, tweak(base, (d) => { part(d, 'violin1').notes[0].durationTicks = -10; }), 'negative duration');
  assertRejected(session, tweak(base, (d) => {
    const n = part(d, 'violin1').notes.at(-1)!;
    n.startTick = 15360 - 100;
    n.durationTicks = 480;
  }), 'note past selection');
  assertRejected(session, tweak(base, (d) => { part(d, 'violin1').notes[0].velocity = 0; }), 'velocity 0');
  assertRejected(session, tweak(base, (d) => { (part(d, 'violin1') as { role: string }).role = 'theremin'; }), 'unknown role');
  assertRejected(session, tweak(base, (d) => { d.parts.push(clone(part(d, 'viola'))); }), 'duplicate role');
  assertRejected(session, tweak(base, (d) => { d.context.lockedRoles = ['viola']; }), 'locked role edited');
  assertRejected(session, tweak(base, (d) => { d.context.requestedRoles = ['violin1', 'violin2', 'viola']; }), 'role not requested');
  assertRejected(session, tweak(base, (d) => { part(d, 'cello').notes[0].durationTicks = 120; }), 'below minDurationTicks');
  assertRejected(session, tweak(base, (d) => { (d as { version: number }).version = 2; }), 'version 2');
  assertRejected(session, tweak(base, (d) => { d.context.selection = { startTick: 15360, endTickExclusive: 15360 }; }), 'empty selection');
  assertRejected(session, tweak(base, (d) => { d.context.selection = { startTick: 15360, endTickExclusive: 1000 }; }), 'reversed selection');
});

test('stale drafts are detected after session change, tempo change, or any edit', () => {
  const session = mkSession();
  const d = draftFor(session);
  assert.equal(draftStaleReason(d, session), null);
  assert.deepEqual(validateDraft(d, session), { ok: true });

  const otherSession = { ...clone(session), id: 'sess-2' };
  assert.ok(draftStaleReason(d, otherSession));
  assert.throws(() => applyDraft(otherSession, d));
  assert.ok(draftStaleReason(d, null));
  assert.throws(() => applyDraft(null, d));

  const tempo = { ...clone(session), bpm: 90 };
  assert.ok(draftStaleReason(d, tempo));
  assert.throws(() => applyDraft(tempo, d));

  const edited = clone(session);
  edited.clips[0].notes[0].midi += 1;
  assert.ok(draftStaleReason(d, edited));
  assert.throws(() => applyDraft(edited, d));

  const moved = clone(session);
  moved.clips[0].startTick += 480;
  assert.ok(draftStaleReason(d, moved));
  assert.throws(() => applyDraft(moved, d));

  // session draft applied to a null timeline
  assert.throws(() => applyDraft(session, draftFor(null)));
});

test('channel exhaustion throws without changing the session; drum channel is never allocated', () => {
  const session = mkSession([0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14]);
  const snapshot = clone(session);
  const d = draftFor(session);
  assert.throws(() => applyDraft(session, d), /channels/i);
  assert.deepEqual(session, snapshot);
  assert.deepEqual(allocateChannels(session, 1), [15]);
  assert.throws(() => allocateChannels(session, 2));
  const all = allocateChannels(null, 15);
  assert.equal(all.length, 15);
  assert.ok(!all.includes(9));
  assert.throws(() => allocateChannels(null, 16));
});

test('null session: applyDraft creates a timeline at the draft tempo covering the selection', () => {
  const d = draftFor(null, { bpm: 100 });
  assert.equal(d.context.sessionId, null);
  assert.equal(d.context.bpm, 100);
  const { session } = applyDraft(null, d, { makeId: counterId() });
  assert.equal(session.bpm, 100);
  assert.ok(session.totalTicks >= 30720);
  assert.equal(session.tracks.length, 4);
  assert.equal(session.clips.length, 4);
});

test('makeRunContext fills defaults', () => {
  const s = mkSession([0], 96);
  const c = makeRunContext(s, SEL, { bpm: 150 });
  assert.equal(c.sessionId, 'sess-1');
  assert.equal(c.bpm, 96);
  assert.deepEqual(c.requestedRoles, [...QUARTET_ROLES]);
  assert.deepEqual(c.lockedRoles, []);
  assert.ok(c.runId.length > 0);
  assert.equal(makeRunContext(null, SEL).bpm, 120);
  assert.equal(makeRunContext(null, SEL, { runId: 'x' }).runId, 'x');
});

test('isArrangerEnabled reads VITE_ARRANGER', () => {
  assert.equal(isArrangerEnabled({}), false);
  assert.equal(isArrangerEnabled({ VITE_ARRANGER: '1' }), true);
});

test('draftPreviewEvents converts ticks to seconds and filters by role', () => {
  const d = draftFor(null, { bpm: 120 });
  const custom = tweak(d, (x) => {
    x.parts = [
      { role: 'violin1', notes: [{ midi: 72, startTick: 480, durationTicks: 960, velocity: 0.8 }] },
      { role: 'cello', notes: [{ midi: 48, startTick: 0, durationTicks: 1920, velocity: 0.8 }] },
    ];
  });
  const all = draftPreviewEvents(custom);
  assert.equal(all.length, 2);
  const v = all.find((e) => e.role === 'violin1')!;
  assert.equal(v.atSec, 0.5);
  assert.equal(v.durationSec, 1);
  assert.equal(v.instrument, ROLE_SPECS.violin1.previewInstrument);
  const only = draftPreviewEvents(custom, ['cello']);
  assert.deepEqual(only.map((e) => e.role), ['cello']);
  assert.equal(only[0].durationSec, 2);
});

test('a draft made before any timeline exists goes stale when the project tempo changes', () => {
  const d = buildQuartetFixtureDraft(makeRunContext(null, barsToSelection(9, 16), { bpm: 100 }));
  assert.equal(draftStaleReason(d, null, 100), null);
  assert.equal(draftStaleReason(d, null, 120), 'The tempo changed.');
});
