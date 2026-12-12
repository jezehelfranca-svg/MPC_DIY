import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createFullSongDemo,
  FULL_SONG_SECTION_ORDER,
  generateFullSongTemplate,
} from './fullSongTemplate';
import { compileFlowPlan, TICKS_PER_BAR } from '../flow';
import { buildFullSongMidiExport } from '../export/flStudioExport';
import { deserializeProject, serializeProject } from '../projectStore';

test('Full Song Template generates exact 9-section arrangement in user key, genre, and BPM', () => {
  const bundle = generateFullSongTemplate({
    keyRootPc: 2, // D
    scaleId: 'major',
    styleId: 'cityPop',
    genrePresetId: 'cityPopFunk',
    bpm: 118,
    seed: 4242,
  });

  assert.equal(bundle.sectionCount, 9);
  assert.equal(bundle.totalBars, 56);

  const flow = bundle.snapshot.flowArrangement;
  assert.ok(flow);
  assert.equal(flow.scenes.length, 7);
  assert.equal(flow.nodes.length, 9);
  assert.deepEqual(
    flow.nodes.map((n) => n.label),
    [...FULL_SONG_SECTION_ORDER]
  );

  // Compiles cleanly with zero errors (14 four-bar passes = 56 bars across 9 sections)
  const compiled = compileFlowPlan(flow, bundle.snapshot.sequences);
  assert.equal(compiled.ok, true);
  if (!compiled.ok) return;
  assert.equal(compiled.spans.length, 14);
  assert.equal(compiled.totalTicks, 56 * TICKS_PER_BAR);

  // Timeline session has 4 tracks, 9 section markers, and exact 107,520 ticks
  assert.equal(bundle.timelineSession.tracks.length, 4);
  assert.equal(bundle.timelineSession.sectionMarkers.length, 9);
  assert.deepEqual(
    bundle.timelineSession.sectionMarkers.map((m) => m.name),
    [...FULL_SONG_SECTION_ORDER]
  );
  assert.equal(bundle.timelineSession.totalTicks, 56 * TICKS_PER_BAR);
  assert.equal(bundle.timelineSession.bpm, 118);

  // Every sequence carries playable chordProg track + harmonyClips
  for (const seq of bundle.snapshot.sequences) {
    assert.equal(seq.bpm, 118);
    assert.ok(seq.tracks.some((t) => t.type === 'chordProg'));
    assert.ok((seq.harmonyClips?.length ?? 0) > 0);
  }

  // FL Studio Type 1 MIDI export preserves all 9 section markers and exact shared end tick
  const midi = buildFullSongMidiExport({
    session: bundle.timelineSession,
    projectName: bundle.snapshot.name,
    sourceLabel: 'Plan',
  });
  assert.equal(midi.markerCount, 9);
  assert.equal(midi.musicalTrackCount, 4);
  assert.equal(midi.totalTicks, 56 * TICKS_PER_BAR);
  assert.ok(midi.totalNotes > 400);
});

test('Full Song Demo (Midnight Skyline) builds 56-bar 9-section arrangement and round-trips V2 storage', () => {
  const demo = createFullSongDemo();
  assert.equal(demo.snapshot.name, 'Midnight Skyline (Full Demo)');
  assert.equal(demo.sectionCount, 9);
  assert.equal(demo.totalBars, 56);
  assert.equal(demo.timelineSession.bpm, 102);
  assert.ok(demo.automationLanes.length >= 2);

  // Chorus has higher note density / more active parts than Intro
  const introSeq = demo.snapshot.sequences.find((s) => s.name === 'Intro');
  const chorusSeq = demo.snapshot.sequences.find((s) => s.name === 'Chorus');
  assert.ok(introSeq && chorusSeq);
  assert.equal(introSeq.harmonyClips?.some((c) => c.part === 'drums'), false);
  assert.equal(chorusSeq.harmonyClips?.some((c) => c.part === 'drums'), true);

  // Round-trips cleanly through projectStore V2 serialization
  const serialized = serializeProject(demo.snapshot, { includeAudio: false });
  assert.equal(serialized.schemaVersion, 2);
  const restored = deserializeProject(serialized);
  assert.equal(restored.ok, true);
  if (!restored.ok) return;
  assert.deepEqual(restored.warnings, []);
  assert.equal(restored.project.flowArrangement?.nodes.length, 9);
  assert.equal(restored.project.timelineSession?.sectionMarkers.length, 9);
});

test('full-song chord guides do not double the selected sound with the project synth', () => {
  const { snapshot } = createFullSongDemo();
  for (const seq of snapshot.sequences) {
    assert.ok(seq.tracks.find(t => t.type === 'chordProg')?.muted);
    const instrument = seq.harmonyClips!.find(c => c.part === 'chords')!.instrument;
    assert.ok(seq.pianoRollNotes!.some(n => n.harmonyInstrument === instrument));
  }
});
