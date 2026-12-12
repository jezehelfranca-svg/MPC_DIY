import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearProjectStorage,
  decodePcm16Base64ToChannels,
  decodeProjectAudio,
  deserializeProject,
  encodeChannelDataToPcm16Base64,
  loadProjectFromStorage,
  parseProjectJsonString,
  projectToJsonString,
  saveProjectToStorage,
  serializeProject,
  type MpcProjectV1,
  type PadAudioSource,
  type ProjectSnapshot,
} from './projectStore';
import { createDefaultPadConfigs, DEMO_SEQUENCES } from './sequencerLogic';
import { DEFAULT_PATCH } from './patchDesigner';

const PCM_STEP = 1 / 32767;

function makeSnapshot(overrides: Partial<ProjectSnapshot> = {}): ProjectSnapshot {
  return {
    name: 'Test Beat',
    padBanks: createDefaultPadConfigs(),
    sequences: structuredClone(DEMO_SEQUENCES),
    activeSequenceId: DEMO_SEQUENCES[0].id,
    songBlocks: [{ id: 'b1', seqId: DEMO_SEQUENCES[0].id, repeats: 2 }],
    liveLayers: [],
    patch: DEFAULT_PATCH,
    mixer: { drumVolume: 0.9, synthVolume: 0.8, masterVolume: 1, drumMuted: false, synthMuted: true },
    savedAt: new Date('2026-12-08T10:00:00.000Z'),
    ...overrides,
  };
}

function roundTrip(project: MpcProjectV1) {
  const parsed = parseProjectJsonString(projectToJsonString(project));
  assert.ok(parsed.ok, parsed.ok ? '' : parsed.error);
  return parsed;
}

// ---------------------------------------------------------------------------
// PCM16 codec
// ---------------------------------------------------------------------------

test('PCM16 base64 round-trip preserves peaks above ±1.0 via scale', () => {
  const left = new Float32Array([0, 0.5, 1.8, -1.4, 0.25, -0.75]);
  const right = new Float32Array([-1, 1, 0.1, -0.1, 0, 0.9]);
  const encoded = encodeChannelDataToPcm16Base64([left, right], 48000);
  assert.equal(encoded.sampleRate, 48000);
  assert.equal(encoded.channels, 2);
  assert.equal(encoded.length, 6);
  assert.ok(Math.abs(encoded.scale - 1.8) < 1e-6, 'scale tracks the absolute peak');

  const decoded = decodePcm16Base64ToChannels(encoded);
  assert.equal(decoded.sampleRate, 48000);
  assert.equal(decoded.channels.length, 2);
  const tolerance = encoded.scale * PCM_STEP;
  [left, right].forEach((src, c) => {
    src.forEach((v, i) => assert.ok(Math.abs(decoded.channels[c][i] - v) <= tolerance, `ch${c}[${i}]`));
  });
  assert.ok(Math.abs(decoded.channels[0][2] - 1.8) <= tolerance, '1.8 peak is not clipped');
  assert.ok(Math.abs(decoded.channels[0][3] + 1.4) <= tolerance, '-1.4 peak is not clipped');
});

test('PCM16 scale is 1 for in-range audio, and NaN samples encode as silence', () => {
  const encoded = encodeChannelDataToPcm16Base64([new Float32Array([0.2, NaN, -0.5])], 44100);
  assert.equal(encoded.scale, 1);
  const decoded = decodePcm16Base64ToChannels(encoded);
  assert.equal(decoded.channels[0][1], 0);
});

test('PCM16 encoding handles buffers larger than one base64 chunk', () => {
  const length = 70000; // > 0x8000 bytes per channel
  const data = new Float32Array(length);
  for (let i = 0; i < length; i++) data[i] = Math.sin(i / 10) * 0.8;
  const encoded = encodeChannelDataToPcm16Base64([data], 22050);
  const decoded = decodePcm16Base64ToChannels(encoded);
  assert.equal(decoded.channels[0].length, length);
  assert.ok(Math.abs(decoded.channels[0][12345] - data[12345]) <= PCM_STEP);
});

test('decodePcm16Base64ToChannels rejects truncated payloads', () => {
  const encoded = encodeChannelDataToPcm16Base64([new Float32Array(8)], 44100);
  assert.throws(() => decodePcm16Base64ToChannels({ ...encoded, length: 100 }), /too short/);
});

// ---------------------------------------------------------------------------
// serialize / deserialize
// ---------------------------------------------------------------------------

test('serialize/deserialize round-trip dedupes shared audio and restores state', () => {
  const shared: PadAudioSource = {
    audioId: 'loop-1',
    sampleRate: 44100,
    channels: [new Float32Array([0.1, -0.2, 0.3, 1.2])],
  };
  const padAudio: Record<string, PadAudioSource> = {};
  for (let i = 1; i <= 16; i++) padAudio[`C${String(i).padStart(2, '0')}`] = shared;
  padAudio.D01 = { audioId: 'vox', sampleRate: 48000, channels: [new Float32Array([0.5]), new Float32Array([-0.5])] };
  padAudio.Z99 = { audioId: 'ghost', sampleRate: 48000, channels: [new Float32Array([0.5])] }; // unknown pad

  const padBanks = createDefaultPadConfigs();
  padBanks.C = padBanks.C.map((p) => ({ ...p, hasCustomSample: true, chopSampleId: 'chop-xyz', sourcePadId: 'C01' }));
  padBanks.D[0] = { ...padBanks.D[0], hasCustomSample: true, gain: 1.2, tune: -5 };

  const project = serializeProject(
    makeSnapshot({ padBanks, padAudio, liveLayers: [{ seqId: DEMO_SEQUENCES[1].id, muted: false, volume: 0.7 }] })
  );
  assert.deepEqual(Object.keys(project.audioAssets).sort(), ['loop-1', 'vox']);
  assert.equal(Object.keys(project.padAudioRefs).length, 17);
  assert.equal(project.padAudioRefs.C07, 'loop-1');
  assert.equal(project.padAudioRefs.Z99, undefined);
  assert.equal(project.savedAt, '2026-12-08T10:00:00.000Z');
  assert.ok(!('performFx' in project), 'momentary perform FX are not persisted');
  assert.ok(project.padBanks.C.every((p) => !('chopSampleId' in p)));

  const { project: restored, warnings } = roundTrip(project);
  assert.deepEqual(warnings, []);
  assert.deepEqual(restored.padAudioRefs, project.padAudioRefs);
  assert.deepEqual(Object.keys(restored.audioAssets).sort(), ['loop-1', 'vox']);
  assert.deepEqual(restored.sequences, project.sequences);
  assert.deepEqual(restored.songBlocks, project.songBlocks);
  assert.deepEqual(restored.liveLayers, project.liveLayers);
  assert.deepEqual(restored.patch, DEFAULT_PATCH);
  assert.deepEqual(restored.mixer, project.mixer);
  assert.equal(restored.padBanks.D[0].gain, 1.2);
  assert.equal(restored.padBanks.D[0].tune, -5);
  assert.equal(restored.padBanks.C[4].hasCustomSample, true);
  assert.equal(restored.padBanks.C[4].sourcePadId, 'C01');

  const audio = decodeProjectAudio(restored);
  const tol = 1.2 * PCM_STEP;
  assert.ok(Math.abs(audio['loop-1'].channels[0][3] - 1.2) <= tol);
  assert.equal(audio.vox.channels.length, 2);
});

test('serializeProject can omit embedded audio for IndexedDB documents', () => {
  const project = serializeProject(
    makeSnapshot({ padAudio: { A01: { audioId: 'k', sampleRate: 44100, channels: [new Float32Array(4)] } } }),
    { includeAudio: false }
  );
  assert.deepEqual(project.audioAssets, {});
  assert.equal(project.padAudioRefs.A01, 'k');
});

test('malformed and corrupt JSON is rejected with an error', () => {
  const bad = parseProjectJsonString('{"schemaVersion": 1, "padBanks": ');
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.match(bad.error, /Invalid JSON/);

  assert.equal(deserializeProject(null).ok, false);
  assert.equal(deserializeProject([]).ok, false);
  assert.equal(deserializeProject('project').ok, false);

  const base = JSON.parse(projectToJsonString(serializeProject(makeSnapshot())));
  const wrongVersion = deserializeProject({ ...base, schemaVersion: 99 });
  assert.equal(wrongVersion.ok, false);
  if (!wrongVersion.ok) assert.match(wrongVersion.error, /schemaVersion/);
  assert.equal(deserializeProject({ ...base, padBanks: undefined }).ok, false);
  assert.equal(deserializeProject({ ...base, sequences: 'nope' }).ok, false);
  assert.equal(deserializeProject({ ...base, sequences: [{ name: 'no id' }] }).ok, false);
});

test('corrupt audio assets are dropped and their pads lose the custom flag', () => {
  const project = serializeProject(
    makeSnapshot({
      padBanks: (() => {
        const banks = createDefaultPadConfigs();
        banks.D[0] = { ...banks.D[0], hasCustomSample: true };
        return banks;
      })(),
      padAudio: { D01: { audioId: 'a1', sampleRate: 44100, channels: [new Float32Array(10)] } },
    })
  );
  project.audioAssets.a1 = { ...project.audioAssets.a1, pcm16Base64: 'AAAA' };
  const result = deserializeProject(JSON.parse(projectToJsonString(project)));
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.deepEqual(result.project.audioAssets, {});
  assert.deepEqual(result.project.padAudioRefs, {});
  assert.equal(result.project.padBanks.D[0].hasCustomSample, undefined);
  assert.ok(result.warnings.some((w) => /corrupt/.test(w)));
  assert.ok(result.warnings.some((w) => /D01/.test(w)));
});

test('out-of-range values are clamped and missing pads fall back to factory defaults', () => {
  const raw = JSON.parse(projectToJsonString(serializeProject(makeSnapshot())));
  raw.sequences[0].bpm = 999;
  raw.sequences[0].swing = 10;
  raw.sequences[0].stepsCount = 32;
  raw.sequences[0].tracks[0].steps = [2, -1, 'x', 0.5]; // too short, out of range
  raw.sequences[1].bpm = 5;
  raw.sequences[1].swing = 99;
  raw.padBanks.A = [{ id: 'A01', gain: 9, tune: -40, pan: 3, filterCutoff: 5, chokeGroup: 12, startNorm: 0.9, endNorm: 0.1, triggerMode: 'bogus', color: 'neon', chopSampleId: 'chop-1' }];
  raw.padBanks.B = 'oops';
  raw.mixer = { drumVolume: 5, synthVolume: -1, masterVolume: 'loud', drumMuted: 'yes', synthMuted: true };
  raw.patch = { filter: { frequency: 1e9 } };
  raw.songBlocks = [{ id: 'b1', seqId: raw.sequences[0].id, repeats: 50 }];

  const result = deserializeProject(raw);
  assert.ok(result.ok);
  if (!result.ok) return;
  const { project, warnings } = result;
  const [s0, s1] = project.sequences;
  assert.equal(s0.bpm, 240);
  assert.equal(s0.swing, 50);
  assert.equal(s1.bpm, 40);
  assert.equal(s1.swing, 75);
  assert.equal(s0.stepsCount, 32);
  for (const seq of project.sequences) {
    for (const t of seq.tracks) assert.equal(t.steps.length, seq.stepsCount, `${seq.id}/${t.id}`);
  }
  assert.deepEqual(s0.tracks[0].steps.slice(0, 5), [1, 0, 0, 0.5, 0]);

  const a01 = project.padBanks.A[0];
  assert.equal(a01.gain, 1.5);
  assert.equal(a01.tune, -12);
  assert.equal(a01.pan, 1);
  assert.equal(a01.filterCutoff, 120);
  assert.equal(a01.chokeGroup, 4);
  assert.ok(a01.endNorm > a01.startNorm);
  assert.equal(a01.triggerMode, 'oneshot');
  assert.equal(a01.color, 'rose');
  assert.ok(!('chopSampleId' in a01), 'dangling chop sample ref stripped');

  const factory = createDefaultPadConfigs();
  assert.equal(project.padBanks.A.length, 16);
  assert.deepEqual(project.padBanks.A[1], factory.A[1], 'unsaved pads come from factory defaults');
  assert.deepEqual(project.padBanks.B, factory.B);
  assert.ok(warnings.some((w) => /padBanks\.B/.test(w)));

  assert.deepEqual(project.mixer, { drumVolume: 1.2, synthVolume: 0, masterVolume: 0.92, drumMuted: false, synthMuted: true });
  assert.equal(project.patch.filter.frequency, 14000);
  assert.equal(project.songBlocks[0].repeats, 8);
});

test('songBlocks and liveLayers that reference missing sequences are dropped', () => {
  const raw = JSON.parse(projectToJsonString(serializeProject(makeSnapshot())));
  const [a, b] = raw.sequences.map((s: { id: string }) => s.id);
  raw.songBlocks = [
    { id: 'ok', seqId: a, repeats: 1, layers: [{ seqId: b, muted: false, volume: 3 }, { seqId: 'gone', muted: false, volume: 1 }] },
    { id: 'dangling', seqId: 'deleted-seq', repeats: 2 },
    'garbage',
  ];
  raw.liveLayers = [{ seqId: b, muted: true, volume: 0.5 }, { seqId: 'deleted-seq', muted: false, volume: 1 }];
  raw.activeSequenceId = 'deleted-seq';

  const result = deserializeProject(raw);
  assert.ok(result.ok);
  if (!result.ok) return;
  const { project, warnings } = result;
  assert.deepEqual(project.songBlocks, [{ id: 'ok', seqId: a, repeats: 1, layers: [{ seqId: b, muted: false, volume: 1.2 }] }]);
  assert.deepEqual(project.liveLayers, [{ seqId: b, muted: true, volume: 0.5 }]);
  assert.equal(project.activeSequenceId, a);
  assert.ok(warnings.length >= 4);
});

test('malformed optional fields fall back with warnings instead of failing', () => {
  const raw = JSON.parse(projectToJsonString(serializeProject(makeSnapshot())));
  raw.songBlocks = 'nope';
  raw.liveLayers = { a: 1 };
  raw.mixer = null;
  delete raw.patch;
  raw.padAudioRefs = 7;
  raw.savedAt = 'not a date';
  raw.name = 42;
  const result = deserializeProject(raw);
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.deepEqual(result.project.songBlocks, []);
  assert.deepEqual(result.project.liveLayers, []);
  assert.equal(result.project.mixer.masterVolume, 0.92);
  assert.equal(result.project.name, 'Untitled Project');
  assert.ok(result.warnings.length >= 5);
});

// ---------------------------------------------------------------------------
// IndexedDB helpers: failure paths never throw
// ---------------------------------------------------------------------------

type FakeRequest = {
  onupgradeneeded?: () => void;
  onblocked?: () => void;
  onerror?: (e: unknown) => void;
  onsuccess?: () => void;
  error: Error | null;
};

function fakeFactory(behaviour: 'throw' | 'blocked' | 'error'): IDBFactory {
  return {
    open() {
      if (behaviour === 'throw') throw new DOMException('denied', 'SecurityError');
      const req: FakeRequest = { error: behaviour === 'error' ? new Error('disk full') : null };
      setTimeout(() => {
        if (behaviour === 'blocked') req.onblocked?.();
        else req.onerror?.({ preventDefault() {} });
      }, 0);
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
}

test('storage helpers report IndexedDB unavailable/blocked/error without throwing', async () => {
  const snapshot = makeSnapshot();
  const unavailable = await saveProjectToStorage(snapshot);
  assert.equal(unavailable.ok, false);
  if (!unavailable.ok) assert.match(unavailable.reason, /unavailable/);
  assert.equal((await loadProjectFromStorage()).ok, false);
  assert.equal((await clearProjectStorage()).ok, false);

  const thrown = await saveProjectToStorage(snapshot, { indexedDB: fakeFactory('throw') });
  assert.equal(thrown.ok, false);
  if (!thrown.ok) assert.match(thrown.reason, /SecurityError/);

  const blocked = await loadProjectFromStorage({ indexedDB: fakeFactory('blocked') });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.match(blocked.reason, /blocked/);

  const failed = await clearProjectStorage({ indexedDB: fakeFactory('error') });
  assert.equal(failed.ok, false);
  if (!failed.ok) assert.match(failed.reason, /disk full/);
});

// ---------------------------------------------------------------------------
// Piano roll
// ---------------------------------------------------------------------------

test('piano-roll notes, target and pad round-trip; empty note lists are omitted', () => {
  const sequences = structuredClone(DEMO_SEQUENCES);
  sequences[0].pianoRollNotes = [
    { id: 'n1', midi: 60, step: 0, durationSteps: 4, velocity: 0.9 },
    { id: 'n2', midi: 67, step: 15, durationSteps: 1, velocity: 0.4 },
  ];
  sequences[0].pianoRollTarget = 'keygroup';
  sequences[0].pianoRollPadId = 'A13';
  sequences[1].pianoRollNotes = [];
  sequences[1].pianoRollTarget = 'synth';

  const serialized = serializeProject(makeSnapshot({ sequences }));
  assert.ok(!('pianoRollNotes' in serialized.sequences[1]));
  const { project, warnings } = roundTrip(serialized);
  assert.deepEqual(warnings, []);
  assert.deepEqual(project.sequences[0].pianoRollNotes, sequences[0].pianoRollNotes);
  assert.equal(project.sequences[0].pianoRollTarget, 'keygroup');
  assert.equal(project.sequences[0].pianoRollPadId, 'A13');
  assert.equal(project.sequences[1].pianoRollTarget, 'synth');
  assert.ok(!('pianoRollNotes' in project.sequences[1]));
  assert.ok(!('pianoRollTarget' in project.sequences[2]));
  assert.ok(!('pianoRollPadId' in project.sequences[2]));
});

test('invalid piano-roll notes are clamped or dropped and ids are made unique', () => {
  const raw = JSON.parse(projectToJsonString(serializeProject(makeSnapshot())));
  raw.sequences[0].pianoRollNotes = [
    { id: 'dup', midi: 500, step: 99, durationSteps: 99, velocity: 9 },
    { id: 'dup', midi: -5, step: -2, durationSteps: 0, velocity: 0 },
    { id: '', midi: 60.4, step: 12, durationSteps: 99, velocity: 'x' },
    { id: 'no-pitch', step: 0 },
    'garbage',
    null,
  ];
  raw.sequences[1].pianoRollNotes = 'nope';
  raw.sequences[2].pianoRollNotes = Array.from({ length: 17000 }, (_, i) => ({
    id: `n${i}`, midi: 60, step: i % 16, durationSteps: 1, velocity: 0.5,
  }));

  const result = deserializeProject(raw);
  assert.ok(result.ok);
  if (!result.ok) return;
  const [s0, s1, s2] = result.project.sequences;
  const notes = s0.pianoRollNotes!;
  assert.deepEqual(
    notes.map((n) => [n.midi, n.step, n.durationSteps, n.velocity]),
    [
      [127, 15, 1, 1],
      [0, 0, 1, 0.01],
      [60, 12, 4, 0.8],
    ]
  );
  assert.ok(notes.every((n) => n.id));
  assert.equal(new Set(notes.map((n) => n.id)).size, 3);
  assert.ok(!('pianoRollNotes' in s1));
  assert.equal(s2.pianoRollNotes?.length, 16384);
  assert.ok(result.warnings.some((w) => /dropped 3 invalid/.test(w)));
  assert.ok(result.warnings.some((w) => /malformed/.test(w)));
  assert.ok(result.warnings.some((w) => /16384/.test(w)));
});

test('an invalid pianoRollPadId or target falls back to the synth with a warning', () => {
  const raw = JSON.parse(projectToJsonString(serializeProject(makeSnapshot())));
  Object.assign(raw.sequences[0], { pianoRollTarget: 'keygroup', pianoRollPadId: 'Z99' });
  Object.assign(raw.sequences[1], { pianoRollTarget: 'keygroup' });
  Object.assign(raw.sequences[2], { pianoRollTarget: 'theremin', pianoRollPadId: 'B09' });

  const result = deserializeProject(raw);
  assert.ok(result.ok);
  if (!result.ok) return;
  const [s0, s1, s2] = result.project.sequences;
  assert.equal(s0.pianoRollTarget, 'synth');
  assert.ok(!('pianoRollPadId' in s0));
  assert.equal(s1.pianoRollTarget, 'synth');
  assert.ok(!('pianoRollTarget' in s2));
  assert.equal(s2.pianoRollPadId, 'B09');
  assert.equal(result.warnings.filter((w) => /pianoRollPadId/.test(w)).length, 2);
  assert.ok(result.warnings.some((w) => /pianoRollTarget/.test(w)));
});

// ---------------------------------------------------------------------------
// Pad keynote (rootNote)
// ---------------------------------------------------------------------------

type RawPad = Record<string, unknown> & { id: string };

function rawPad(raw: { padBanks: Record<string, RawPad[]> }, id: string): RawPad {
  const pad = raw.padBanks[id[0]].find((p) => p.id === id);
  assert.ok(pad, `raw pad ${id}`);
  return pad;
}

test('pad rootNote round-trips, including on user pads and custom samples', () => {
  const padBanks = createDefaultPadConfigs();
  padBanks.D[2] = { ...padBanks.D[2], hasCustomSample: true, rootNote: 'G#2' };
  padBanks.B[8] = { ...padBanks.B[8], rootNote: 'D5' }; // override a factory keynote
  const padAudio: Record<string, PadAudioSource> = {
    D03: { audioId: 'keys', sampleRate: 44100, channels: [new Float32Array([0.1, -0.1])] },
  };

  const { project, warnings } = roundTrip(serializeProject(makeSnapshot({ padBanks, padAudio })));
  assert.deepEqual(warnings, []);
  assert.equal(project.padBanks.D[2].rootNote, 'G#2');
  assert.equal(project.padBanks.B[8].rootNote, 'D5');
  assert.equal(project.padBanks.B[9].rootNote, 'F#4', 'factory keynotes persist');
  assert.ok(!('rootNote' in project.padBanks.A[2]), 'unpitched pads stay unset');
  assert.deepEqual(project.padBanks.A, createDefaultPadConfigs().A, 'untouched factory bank is unchanged');
});

test('invalid rootNote values are stripped with a warning', () => {
  const raw = JSON.parse(projectToJsonString(serializeProject(makeSnapshot())));
  rawPad(raw, 'D01').rootNote = 'H9';
  rawPad(raw, 'B09').rootNote = 42;
  rawPad(raw, 'B12').rootNote = 'C7'; // well-formed but outside C1..C6

  const result = deserializeProject(raw);
  assert.ok(result.ok);
  if (!result.ok) return;
  const { project, warnings } = result;
  assert.ok(!('rootNote' in project.padBanks.D[0]));
  assert.ok(!('rootNote' in project.padBanks.B[8]), 'invalid value does not fall back to the factory keynote');
  assert.ok(!('rootNote' in project.padBanks.B[11]));
  for (const id of ['D01', 'B09', 'B12']) {
    assert.ok(warnings.some((w) => w.includes(id) && /rootNote/.test(w)), `warning for ${id}`);
  }
});

test("clearing a factory pad's rootNote persists across serialize/deserialize", () => {
  const padBanks = createDefaultPadConfigs();
  assert.equal(padBanks.B[11].rootNote, 'A2');
  const { rootNote: _cleared, ...cleared } = padBanks.B[11];
  padBanks.B[11] = cleared;

  const { project, warnings } = roundTrip(serializeProject(makeSnapshot({ padBanks })));
  assert.deepEqual(warnings, []);
  assert.ok(!('rootNote' in project.padBanks.B[11]));

  // An explicit null from another writer is also treated as cleared, without a warning.
  const raw = JSON.parse(projectToJsonString(serializeProject(makeSnapshot())));
  rawPad(raw, 'B12').rootNote = null;
  const fromNull = deserializeProject(raw);
  assert.ok(fromNull.ok);
  if (!fromNull.ok) return;
  assert.ok(!('rootNote' in fromNull.project.padBanks.B[11]));
  assert.deepEqual(fromNull.warnings, []);
});

test('projects saved before rootNote existed inherit factory keynotes only for factory sounds', () => {
  const raw = JSON.parse(projectToJsonString(serializeProject(makeSnapshot())));
  for (const bank of ['A', 'B', 'C', 'D']) for (const p of raw.padBanks[bank] as RawPad[]) delete p.rootNote;
  rawPad(raw, 'B10').hasCustomSample = true; // flagged custom, but its audio is gone

  const result = deserializeProject(raw);
  assert.ok(result.ok);
  if (!result.ok) return;
  const banks = result.project.padBanks;
  assert.equal(banks.B[8].rootNote, 'C5');
  assert.equal(banks.C[5].rootNote, 'D4');
  assert.ok(!('rootNote' in banks.A[3]));
  // B10 reverts to its factory sound, so it takes the factory keynote back.
  assert.equal(banks.B[9].hasCustomSample, undefined);
  assert.equal(banks.B[9].rootNote, 'F#4');
});

test('legacy custom-sample pads with audio present do not inherit the factory keynote', () => {
  const padBanks = createDefaultPadConfigs();
  padBanks.B[9] = { ...padBanks.B[9], hasCustomSample: true };
  const padAudio: Record<string, PadAudioSource> = {
    B10: { audioId: 'x', sampleRate: 44100, channels: [new Float32Array([0.2])] },
  };
  const raw = JSON.parse(projectToJsonString(serializeProject(makeSnapshot({ padBanks, padAudio }))));
  delete rawPad(raw, 'B10').rootNote;

  const result = deserializeProject(raw);
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.project.padBanks.B[9].hasCustomSample, true);
  assert.ok(!('rootNote' in result.project.padBanks.B[9]));
});

// ---------------------------------------------------------------------------
// V2 Song Flow & Takes migration
// ---------------------------------------------------------------------------

import {
  createNightLineFlowArrangement,
  createNightLineProjectSnapshot,
  compileFlowPlan,
  finalizeTakeCapture,
  startTakeCapture,
  recordTakeSpanEntry,
} from './flow';

test('PR 03: V2 projects round-trip flowArrangement and takes cleanly; V1 projects migrate without warnings', () => {
  const nlSnap = createNightLineProjectSnapshot({ includeFlow: true });
  const arr = createNightLineFlowArrangement();
  const compiled = compileFlowPlan(arr, nlSnap.sequences);
  assert.ok(compiled.ok);
  const cap = startTakeCapture(96, 54, 1);
  recordTakeSpanEntry(cap, { scene: arr.scenes[0], nodeId: 'node-intro', startTick: 0, reason: 'start' });
  const take = finalizeTakeCapture(cap, 1920, '1-Bar Intro Take')!;

  const v2 = serializeProject({ ...nlSnap, takes: [take] }, { includeAudio: false });
  assert.equal(v2.schemaVersion, 2);

  const restored = roundTrip(v2);
  assert.deepEqual(restored.warnings, []);
  assert.equal(restored.project.schemaVersion, 2);
  assert.equal(restored.project.flowArrangement?.nodes.length, 7);
  assert.equal(restored.project.takes?.length, 1);
  assert.equal(restored.project.takes?.[0].endTick, 1920);

  // V1 project loads seamlessly with zero warnings
  const v1 = serializeProject(makeSnapshot(), { includeAudio: false });
  assert.equal(v1.schemaVersion, 1);
  const restoredV1 = roundTrip(v1);
  assert.deepEqual(restoredV1.warnings, []);
  assert.equal(restoredV1.project.schemaVersion, 1);
});

import { createTimelineFromSpans } from './timeline';
import { recordAutomationPoint } from './automation';

test('Release 2: V2 projects round-trip timelineSession and automationLanes without warnings', () => {
  const nlSnap = createNightLineProjectSnapshot({ includeFlow: true });
  const arr = createNightLineFlowArrangement();
  const compiled = compileFlowPlan(arr, nlSnap.sequences);
  assert.ok(compiled.ok);
  if (!compiled.ok) return;
  const session = createTimelineFromSpans({
    name: 'Night Line Edited',
    sourceType: 'plan',
    bpm: 96,
    swing: 54,
    spans: compiled.spans,
    scenes: arr.scenes,
    sequences: nlSnap.sequences,
  });
  const lanes = recordAutomationPoint([], {
    target: 'fx:filterSweep',
    label: 'Filter Sweep',
    tick: 1920,
    value: 0.72,
  });
  const v2 = serializeProject(
    { ...nlSnap, timelineSession: session, automationLanes: lanes },
    { includeAudio: false }
  );
  assert.equal(v2.schemaVersion, 2);
  const restored = roundTrip(v2);
  assert.deepEqual(restored.warnings, []);
  assert.equal(restored.project.timelineSession?.tracks.length, 4);
  assert.equal(restored.project.timelineSession?.totalTicks, 122880);
  assert.equal(restored.project.automationLanes?.[0].target, 'fx:filterSweep');
  assert.equal(restored.project.automationLanes?.[0].points[0].value, 0.72);
});



test('New Project commits the replacement in the same transaction that clears old audio and sequences', async () => {
  const calls: string[] = [];
  const replacement = serializeProject(makeSnapshot());
  const db = {
    close() {},
    transaction(stores: string[], mode: string) {
      assert.equal(mode, 'readwrite');
      assert.deepEqual(stores, ['project', 'audio']);
      const tx = {
        oncomplete: () => {},
        objectStore(name: string) {
          return {
            clear() { calls.push('clear ' + name); },
            put(value: unknown, key: string) {
              assert.equal(value, replacement);
              calls.push('put ' + name + ' ' + key);
            },
          };
        },
      };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    },
  };
  const factory = {
    open() {
      const req = { result: db, onsuccess: () => {} };
      queueMicrotask(() => req.onsuccess());
      return req;
    },
  } as unknown as IDBFactory;
  const result = await clearProjectStorage({ indexedDB: factory, replacement });
  assert.ok(result.ok);
  assert.deepEqual(calls, ['clear project', 'clear audio', 'put project latest']);
});
