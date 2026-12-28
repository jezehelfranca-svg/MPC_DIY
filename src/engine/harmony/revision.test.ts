import assert from 'node:assert/strict';
import test from 'node:test';
import type { SongPart } from './rebuild';
import { reviseBacking } from './revision';

const rate = 1000;
const bpm = 120;
const frames = 1523; // Include an incomplete final window.
function keys(): SongPart {
  return {
    id: 'keys', name: 'Keys', kind: 'chords', instrument: 'keys',
    channel: 0, program: 4, gain: 1, pan: 0,
    notes: [0, 1, 2].map((time, i) => ({ time, duration: .75, midi: 60 + i, velocity: .5 })),
  };
}
function synth(part: SongPart) {
  const pcm = new Float32Array(frames);
  for (const n of part.notes) pcm.fill(n.velocity, n.time * 500, (n.time + n.duration) * 500);
  return pcm;
}
function reference() {
  const track = keys();
  track.notes[0].velocity = .15;
  track.notes[1].velocity = .95;
  return synth(track);
}

test('improves dynamics in two passes without altering pad or note positions', async () => {
  const pad = { ...keys(), id: 'pad' };
  const parts = [keys(), pad];
  const saved = structuredClone(parts);
  const takes: Float32Array[][] = [];
  const result = await reviseBacking(reference(), parts, bpm, async band => {
    assert.deepEqual(band.map(p => p.id), ['keys']);
    const mono = synth(band[0]);
    const audio = [mono, mono.map(x => -x)];
    takes.push(audio);
    return audio;
  }, rate);
  assert.equal(takes.length, 2);
  assert.equal(result.audio, takes[1]);
  assert.equal(result.report.accepted, true);
  assert.equal(result.report.passes, 2);
  assert.ok(result.report.after < result.report.before * .99);
  assert.equal(result.parts[1], pad);
  assert.deepEqual(parts, saved);
  const notes = result.parts[0].notes;
  assert.ok(notes[0].velocity < .5 && notes[1].velocity > .5);
  assert.equal(result.report.changedNotes, notes.filter(n => n.velocity !== .5).length);
  for (const [i, note] of notes.entries()) {
    assert.ok(note.velocity >= .42 && note.velocity <= .58);
    assert.deepEqual({ ...note, velocity: .5 }, parts[0].notes[i]);
  }
});

test('overall gain and panning do not trigger a revision', async () => {
  const pcm = synth(keys());
  const audio = [pcm.map(v => v * 6), new Float32Array(frames)];
  const result = await reviseBacking(pcm, [keys()], bpm, async () => audio, rate);
  assert.equal(result.audio, audio);
  assert.ok(result.report.before < 1e-10);
  assert.equal(result.report.passes, 1);
  assert.equal(result.report.changedNotes, 0);
});

test('worse, equivalent, silent and malformed second passes all keep the initial render and notes', async () => {
  const first = synth(keys());
  const invalid = new Float32Array(frames).fill(NaN);
  for (const next of [first.map((v, i) => i < 500 ? v * 4 : v), first, new Float32Array(frames), invalid, first.slice(1)]) {
    const original = [first, first];
    const parts = [keys()];
    let calls = 0;
    const out = await reviseBacking(reference(), parts, bpm, async () =>
      ++calls === 1 ? original : [next, next], rate);
    assert.equal(out.audio, original);
    assert.equal(out.parts, parts);
    assert.equal(calls, 2);
    assert.equal(out.report.after, out.report.before);
    assert.equal(out.report.accepted, false);
    assert.equal(out.report.changedNotes, 0);
  }
});

test('silence and disjoint attacks are bounded, with no invented notes', async () => {
  const silent = new Float32Array(frames);
  const a = silent.slice().fill(.1, 0, 40);
  const b = silent.slice().fill(.1, 1500);
  for (const [ref, render] of [[silent, silent], [a, silent], [silent, b], [a, b]]) {
    const out = await reviseBacking(ref, [], bpm, async () => [render, render], rate);
    assert.deepEqual(out.parts, []);
    assert.equal(out.report.before, ref === render ? 0 : 1);
    assert.equal(out.report.passes, 1);
  }
});

test('invalid tempo, nonfinite reference and invalid primary renders fail before any revision', async () => {
  const mono = reference();
  await assert.rejects(reviseBacking(mono, [], 0, async () => [], rate), /tempo/);
  await assert.rejects(reviseBacking(mono.map(() => NaN), [], bpm, async () => [], rate), /reference/);
  await assert.rejects(reviseBacking(mono, [], bpm, async () => [mono, mono.slice(1)], rate), /render/);
});
