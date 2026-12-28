import { makeOrbit } from './orbit/pattern';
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
  padBanks.D[0] = { ...padBanks.D[0], hasCustomSample: true, gain: 1.2, tune: -5, decay: 12.5 };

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
  assert.equal(restored.padBanks.D[0].decay, 12.5, 'long emulator takes keep a duration-based decay across save/load');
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

function makeRoutedTimelineSnapshot() {
  const nlSnap = createNightLineProjectSnapshot({ includeFlow: true });
  const arr = createNightLineFlowArrangement();
  const compiled = compileFlowPlan(arr, nlSnap.sequences);
  assert.ok(compiled.ok);
  if (!compiled.ok) throw new Error('compile failed');
  const session = createTimelineFromSpans({
    name: 'Routed',
    sourceType: 'plan',
    bpm: 96,
    swing: 54,
    spans: compiled.spans,
    scenes: arr.scenes,
    sequences: nlSnap.sequences,
  });
  return { nlSnap, session };
}

test('Milestone 1: TimelineTrack outputRoute and routeRemoveFromMain round-trip cleanly', () => {
  const { nlSnap, session } = makeRoutedTimelineSnapshot();
  session.tracks[0].outputRoute = 'mono-5';
  session.tracks[0].routeRemoveFromMain = true;
  session.tracks[1].outputRoute = 'stereo-3-4';
  session.tracks[1].routeRemoveFromMain = false;
  const v2 = serializeProject({ ...nlSnap, timelineSession: session }, { includeAudio: false });
  const restored = roundTrip(v2);
  assert.deepEqual(restored.warnings, []);
  const tracks = restored.project.timelineSession!.tracks;
  assert.equal(tracks[0].outputRoute, 'mono-5');
  assert.equal(tracks[0].routeRemoveFromMain, true);
  assert.equal(tracks[1].outputRoute, 'stereo-3-4');
  assert.equal(tracks[1].routeRemoveFromMain, false);
  assert.equal(tracks[2].outputRoute, undefined);
  // Machine-local device settings never leak into the project file.
  assert.equal('audioOutputMode' in restored.project, false);
  assert.equal('outputDeviceId' in restored.project, false);
});

test('Milestone 1: invalid timeline outputRoute is reset to main with a warning', () => {
  const { nlSnap, session } = makeRoutedTimelineSnapshot();
  const v2 = serializeProject({ ...nlSnap, timelineSession: session }, { includeAudio: false });
  const raw = JSON.parse(projectToJsonString(v2));
  raw.timelineSession.tracks[0].outputRoute = 'stereo-4-5'; // even-starting pair is invalid
  raw.timelineSession.tracks[1].outputRoute = 'mono-99';
  raw.timelineSession.tracks[2].outputRoute = 'mono-7';
  raw.timelineSession.tracks[2].routeRemoveFromMain = 'yes'; // non-boolean coerces to false
  const result = deserializeProject(raw);
  assert.ok(result.ok);
  if (!result.ok) return;
  const tracks = result.project.timelineSession!.tracks;
  assert.equal(tracks[0].outputRoute, 'main');
  assert.equal(tracks[1].outputRoute, 'main');
  assert.equal(tracks[2].outputRoute, 'mono-7');
  assert.equal(tracks[2].routeRemoveFromMain, false);
  assert.equal(result.warnings.filter((w) => w.includes('invalid output route')).length, 2);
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

// ---------------------------------------------------------------------------
// Epic 5: pad layers / links / submix / zones and multi-program kits
// ---------------------------------------------------------------------------

test('Epic 5 pad fields round-trip through .mpc.json', () => {
  const padBanks = createDefaultPadConfigs();
  padBanks.A[0] = {
    ...padBanks.A[0],
    layers: [
      { id: 'l1', label: 'Snap', sourcePadId: 'B03', startNorm: 0.1, endNorm: 0.6, gain: 0.8, tune: 3, velMin: 0, velMax: 0.5 },
      { id: 'l2', startNorm: 0, endNorm: 1, gain: 1.2, velMin: 0.5, muted: true },
    ],
    layerPlayMode: 'velocity',
    linkedPadIds: ['B01', 'C16'],
    submix: 'sub2',
    zoneLayout: 'split',
  };
  const { project, warnings } = roundTrip(serializeProject(makeSnapshot({ padBanks })));
  assert.deepEqual(warnings, []);
  assert.deepEqual(project.padBanks.A[0].layers, padBanks.A[0].layers);
  assert.equal(project.padBanks.A[0].layerPlayMode, 'velocity');
  assert.deepEqual(project.padBanks.A[0].linkedPadIds, ['B01', 'C16']);
  assert.equal(project.padBanks.A[0].submix, 'sub2');
  assert.equal(project.padBanks.A[0].zoneLayout, 'split');
  for (const key of ['layers', 'layerPlayMode', 'linkedPadIds', 'submix', 'zoneLayout']) {
    assert.ok(!(key in project.padBanks.A[1]), `${key} stays absent on untouched pads`);
  }
  assert.deepEqual(project.padBanks.B, createDefaultPadConfigs().B);
});

test('Epic 6 loop trigger mode, loopBpm and loopBars round-trip through .mpc.json', () => {
  const padBanks = createDefaultPadConfigs();
  padBanks.A[2] = { ...padBanks.A[2], triggerMode: 'loop', loopBpm: 93.5, loopBars: 4 };
  const { project, warnings } = roundTrip(serializeProject(makeSnapshot({ padBanks })));
  assert.deepEqual(warnings, []);
  assert.equal(project.padBanks.A[2].triggerMode, 'loop');
  assert.equal(project.padBanks.A[2].loopBpm, 93.5);
  assert.equal(project.padBanks.A[2].loopBars, 4);
  for (const key of ['loopBpm', 'loopBars']) {
    assert.ok(!(key in project.padBanks.A[3]), `${key} stays absent on untouched pads`);
  }
});

test('Epic 6 loopBpm / loopBars are sanitized on load', () => {
  const doc = JSON.parse(projectToJsonString(serializeProject(makeSnapshot())));
  rawPad(doc, 'A01').loopBpm = 9999;
  rawPad(doc, 'A01').loopBars = 2.4;
  rawPad(doc, 'A02').loopBpm = 'fast';
  rawPad(doc, 'A02').loopBars = -3;
  const result = deserializeProject(doc);
  assert.ok(result.ok);
  assert.equal(result.project.padBanks.A[0].loopBpm, 400);
  assert.equal(result.project.padBanks.A[0].loopBars, 2);
  assert.ok(!('loopBpm' in result.project.padBanks.A[1]));
  assert.ok(!('loopBars' in result.project.padBanks.A[1]));
});

test('Epic 5 pad fields are sanitized on load', () => {
  const doc = JSON.parse(projectToJsonString(serializeProject(makeSnapshot())));
  const layer = (id: string, extra: Record<string, unknown> = {}) => ({ id, startNorm: 0, endNorm: 1, gain: 1, ...extra });
  const pad = rawPad(doc, 'A01');
  pad.layers = [
    layer('a', { startNorm: -5, endNorm: 9, gain: 99, tune: 40, velMin: -1, velMax: 7 }),
    layer('b', { startNorm: 0.9, endNorm: 0.1, gain: -2, tune: -40, velMin: 0.8, velMax: 0.2 }),
    'junk',
    layer('c'),
    layer('d'),
    layer('e'),
  ];
  pad.layerPlayMode = 'bogus';
  pad.linkedPadIds = ['A01', 'B02', 'B02', 'ZZ9', 42, 'D16'];
  pad.submix = 'main';
  pad.zoneLayout = 'octo';
  rawPad(doc, 'A02').layerPlayMode = 'random';
  rawPad(doc, 'A02').zoneLayout = 'quad';

  const result = deserializeProject(doc);
  assert.ok(result.ok);
  const a1 = result.project.padBanks.A[0];
  assert.deepEqual(a1.layers?.map((l) => l.id), ['a', 'b', 'c', 'd'], 'max 4 layers, junk entries dropped');
  const [la, lb] = a1.layers!;
  assert.deepEqual([la.startNorm, la.endNorm, la.gain, la.tune, la.velMin, la.velMax], [0, 1, 1.5, 12, 0, 1]);
  assert.ok(lb.endNorm > lb.startNorm && lb.endNorm <= 1 && lb.startNorm <= 0.95, 'range is repaired');
  assert.equal(lb.gain, 0);
  assert.equal(lb.tune, -12);
  assert.ok(lb.velMax! >= lb.velMin!);
  assert.ok(!('layerPlayMode' in a1));
  assert.deepEqual(a1.linkedPadIds, ['B02', 'D16'], 'self, duplicates, unknown ids and non-strings are dropped');
  assert.ok(!('submix' in a1));
  assert.ok(!('zoneLayout' in a1));
  assert.ok(result.warnings.some((w) => /A01.*layers/.test(w)));
  assert.equal(result.project.padBanks.A[1].layerPlayMode, 'random');
  assert.equal(result.project.padBanks.A[1].zoneLayout, 'quad');
});

test('drumPrograms and activeProgramId stay undefined when absent', () => {
  const doc = serializeProject(makeSnapshot());
  assert.ok(!('drumPrograms' in doc));
  assert.ok(!('activeProgramId' in doc));
  const { project } = roundTrip(doc);
  assert.equal(project.drumPrograms, undefined);
  assert.equal(project.activeProgramId, undefined);
  assert.ok(!('drumPrograms' in project));
  assert.ok(!('activeProgramId' in project));
});

test('drumPrograms round-trip with their own pad banks and active id', () => {
  const kitA = createDefaultPadConfigs();
  const kitB = createDefaultPadConfigs();
  kitB.A[0] = {
    ...kitB.A[0],
    name: 'Trap Kick',
    submix: 'sub1',
    layerPlayMode: 'cycle',
    layers: [{ id: 'x', startNorm: 0, endNorm: 0.5, gain: 1 }],
  };
  const drumPrograms = [
    { id: 'prog-a', name: 'Boom Bap', padBanks: kitA },
    { id: 'prog-b', name: 'Trap', padBanks: kitB },
  ];
  const { project, warnings } = roundTrip(serializeProject(makeSnapshot({ drumPrograms, activeProgramId: 'prog-b' })));
  assert.deepEqual(warnings, []);
  assert.equal(project.schemaVersion, 1, 'programs alone do not force schema v2');
  assert.equal(project.activeProgramId, 'prog-b');
  assert.deepEqual(project.drumPrograms?.map((p) => [p.id, p.name]), [['prog-a', 'Boom Bap'], ['prog-b', 'Trap']]);
  assert.equal(project.drumPrograms?.[1].padBanks.A[0].name, 'Trap Kick');
  assert.equal(project.drumPrograms?.[1].padBanks.A[0].submix, 'sub1');
  assert.deepEqual(project.drumPrograms?.[1].padBanks.A[0].layers, kitB.A[0].layers);
  assert.deepEqual(project.drumPrograms?.[0].padBanks, createDefaultPadConfigs());
});

test('drumPrograms validation drops invalid slots and repairs activeProgramId', () => {
  const doc = JSON.parse(
    projectToJsonString(
      serializeProject(
        makeSnapshot({ drumPrograms: [{ id: 'p1', name: 'One', padBanks: createDefaultPadConfigs() }], activeProgramId: 'p1' })
      )
    )
  );
  doc.drumPrograms.push({ id: 'p1', name: 'Dup', padBanks: {} }, 'junk', { name: 'no id' }, { id: 'p2', padBanks: {} });
  doc.activeProgramId = 'ghost';

  const result = deserializeProject(doc);
  assert.ok(result.ok);
  assert.deepEqual(result.project.drumPrograms?.map((p) => p.id), ['p1', 'p2']);
  assert.equal(result.project.drumPrograms?.[1].name, 'Program 2');
  assert.deepEqual(result.project.drumPrograms?.[1].padBanks, createDefaultPadConfigs(), 'missing banks fall back to factory pads');
  assert.equal(result.project.activeProgramId, 'p1');
  assert.ok(result.warnings.some((w) => /activeProgramId/.test(w)));

  const malformed = deserializeProject({ ...doc, drumPrograms: 'nope' });
  assert.ok(malformed.ok);
  assert.equal(malformed.project.drumPrograms, undefined);
  assert.equal(malformed.project.activeProgramId, undefined);
  assert.ok(malformed.warnings.some((w) => /drumPrograms/.test(w)));
});

test('drumPrograms are kept in the IndexedDB document (serialize without audio)', () => {
  const drumPrograms = [{ id: 'p1', name: 'One', padBanks: createDefaultPadConfigs() }];
  const doc = serializeProject(makeSnapshot({ drumPrograms, activeProgramId: 'p1' }), { includeAudio: false });
  assert.equal(doc.activeProgramId, 'p1');
  assert.equal(doc.drumPrograms?.length, 1);
});

test('inactive program padAudioRefs survive serialize/deserialize and keep their audio assets', () => {
  const kitA = createDefaultPadConfigs();
  const kitB = createDefaultPadConfigs();
  kitB.A[0] = { ...kitB.A[0], recipeId: 'custom', hasCustomSample: true };
  const drumPrograms = [
    { id: 'prog-a', name: 'Live', padBanks: kitA },
    { id: 'prog-b', name: 'Sampled', padBanks: kitB, padAudioRefs: { A01: 'aud-b', Z99: 'aud-b', A02: 'aud-missing' } },
  ];
  const programAudio = { 'aud-b': { sampleRate: 8000, channels: [Float32Array.from([0, 0.5, -0.5, 0.25])] } };
  const doc = serializeProject(makeSnapshot({ drumPrograms, activeProgramId: 'prog-a', programAudio }));

  assert.deepEqual(doc.drumPrograms?.[1].padAudioRefs, { A01: 'aud-b' }, 'unknown pads and unresolved audio are dropped');
  assert.ok(!('padAudioRefs' in (doc.drumPrograms?.[0] ?? {})));
  assert.deepEqual(Object.keys(doc.audioAssets), ['aud-b'], 'the inactive program audio is embedded');

  const { project, warnings } = roundTrip(doc);
  assert.deepEqual(warnings, []);
  assert.deepEqual(project.drumPrograms?.[1].padAudioRefs, { A01: 'aud-b' });
  assert.deepEqual(Object.keys(project.audioAssets), ['aud-b'], 'inactive refs keep the asset through the prune');
  assert.deepEqual(project.padAudioRefs, {});
  const decoded = decodeProjectAudio(project)['aud-b'];
  assert.equal(decoded.sampleRate, 8000);
  assert.ok(Math.abs(decoded.channels[0][1] - 0.5) < 2 * PCM_STEP);

  // A ref whose audio is gone reverts the pad with a warning instead of dangling
  const stripped = JSON.parse(projectToJsonString(doc));
  stripped.audioAssets = {};
  const result = deserializeProject(stripped);
  assert.ok(result.ok);
  assert.equal(result.project.drumPrograms?.[1].padAudioRefs, undefined);
  assert.ok(result.warnings.some((w) => /aud-b/.test(w)));
});

test('submixMix round-trips and is clamped on load', () => {
  const submixMix = { sub1Volume: 0.4, sub2Volume: 1.25, sub1Muted: true, sub2Muted: false };
  const { project, warnings } = roundTrip(serializeProject(makeSnapshot({ submixMix })));
  assert.deepEqual(warnings, []);
  assert.deepEqual(project.submixMix, submixMix);

  const doc = JSON.parse(projectToJsonString(serializeProject(makeSnapshot({ submixMix }))));
  doc.submixMix = { sub1Volume: 9, sub2Volume: -3, sub1Muted: 'yes' };
  const clamped = deserializeProject(doc);
  assert.ok(clamped.ok);
  assert.deepEqual(clamped.project.submixMix, { sub1Volume: 1.5, sub2Volume: 0, sub1Muted: false, sub2Muted: false });

  const absent = roundTrip(serializeProject(makeSnapshot()));
  assert.equal(absent.project.submixMix, undefined);
});

test('Pad FX: pad.fxEnabled, padFxScope, activePadFx and communityFxPlugins round-trip', () => {
  const banks = createDefaultPadConfigs();
  banks.A[2] = { ...banks.A[2], fxEnabled: true };
  const activePadFx = { pluginId: 'builtin-bitbratz', bypass: true, params: { bits: 6, mix: 0.5 } };
  const communityFxPlugins = [
    { id: 'community-fuzz-1', name: 'Fuzz', author: 'Me', sourceCode: "registerProcessor('fuzz', F);" },
  ];
  const { project, warnings } = roundTrip(
    serializeProject(makeSnapshot({ padBanks: banks, padFxScope: 'all', activePadFx, communityFxPlugins }))
  );
  assert.deepEqual(warnings, []);
  assert.equal(project.padBanks.A[2].fxEnabled, true);
  assert.equal(project.padBanks.A[0].fxEnabled, undefined);
  assert.equal(project.padFxScope, 'all');
  assert.deepEqual(project.activePadFx, activePadFx);
  assert.deepEqual(project.communityFxPlugins, communityFxPlugins);
});

test('Plugin chains: master, pad, and track slots with saved plugin state round-trip; garbage is dropped', () => {
  const slot = { id: 's1', kind: 'fx', source: 'wam', pluginId: 'com.sequencerParty.simpleDelay', bypass: false, mix: 0.4, state: { time: 0.3 } };
  const padSlot = { id: 'p1', kind: 'fx', source: 'builtin', pluginId: 'builtin-bitbratz', bypass: false, mix: 1, state: { params: { bits: 0.5 } } };
  const trkSlot = { id: 't1', kind: 'fx', source: 'wam', pluginId: 'com.sequencerParty.simpleEQ', bypass: true, mix: 0.8, state: { low: 0.6 } };
  const json = JSON.stringify(
    serializeProject(
      makeSnapshot({
        pluginChains: {
          master: [slot as never],
          pad: [padSlot as never],
          'track:trk-1': [trkSlot as never],
        },
      }),
    ),
  );
  const { project } = parseProjectJsonString(json) as { project: { pluginChains?: Record<string, unknown[]> } };
  assert.deepEqual(project.pluginChains?.master, [slot]);
  assert.deepEqual(project.pluginChains?.pad, [padSlot]);
  assert.deepEqual(project.pluginChains?.['track:trk-1'], [trkSlot]);
  const bad = JSON.parse(json);
  bad.pluginChains = { master: [{ kind: 'nope' }], __proto__: [] };
  const again = parseProjectJsonString(JSON.stringify(bad)) as { project: { pluginChains?: unknown } };
  assert.equal(again.project.pluginChains, undefined);
});

test('Pad FX: legacy projects default to padFxScope selected with no FX state', () => {
  const { project } = roundTrip(serializeProject(makeSnapshot()));
  assert.equal(project.padFxScope, 'selected');
  assert.equal(project.activePadFx, undefined);
  assert.equal(project.communityFxPlugins, undefined);
  assert.ok(project.padBanks.A.every((p) => p.fxEnabled === undefined));
});

test('Pad FX: malformed FX fields are sanitized on load', () => {
  const banks = createDefaultPadConfigs();
  banks.A[0] = { ...banks.A[0], fxEnabled: true };
  const doc = JSON.parse(projectToJsonString(serializeProject(makeSnapshot({ padBanks: banks }))));
  doc.padBanks.A[0].fxEnabled = 'yes';
  doc.padBanks.A[1].fxEnabled = false;
  doc.padFxScope = 'bogus';
  doc.activePadFx = { pluginId: 'p', bypass: 'no', params: { good: 1, bad: 'x', nan: null } };
  doc.communityFxPlugins = [
    { id: 'ok', name: 5, sourceCode: 'registerProcessor("a", A);' },
    { id: 'ok', sourceCode: 'dup' },
    { id: 'big', sourceCode: 'x'.repeat(512 * 1024 + 1) },
    { id: 'nosrc' },
    'junk',
  ];
  const res = deserializeProject(doc);
  assert.ok(res.ok);
  const { project, warnings } = res;
  assert.equal(project.padBanks.A[0].fxEnabled, undefined);
  assert.equal(project.padBanks.A[1].fxEnabled, undefined);
  assert.equal(project.padFxScope, 'selected');
  assert.deepEqual(project.activePadFx, { pluginId: 'p', bypass: false, params: { good: 1 } });
  assert.equal(project.communityFxPlugins?.length, 1);
  assert.equal(project.communityFxPlugins?.[0].id, 'ok');
  assert.equal(project.communityFxPlugins?.[0].name, 'ok'); // non-string name falls back to id
  assert.ok(warnings.some((w) => /512 KB/.test(w)));

  doc.activePadFx = { bypass: true };
  doc.communityFxPlugins = 'nope';
  const bad = deserializeProject(doc);
  assert.ok(bad.ok);
  assert.equal(bad.project.activePadFx, undefined);
  assert.equal(bad.project.communityFxPlugins, undefined);
});

test('layer sourcePadId must reference a real pad', () => {
  const banks = createDefaultPadConfigs();
  banks.A[0] = {
    ...banks.A[0],
    layers: [
      { id: 'ok', sourcePadId: 'B02', startNorm: 0, endNorm: 1, gain: 1 },
      { id: 'bad', sourcePadId: 'Z99', startNorm: 0, endNorm: 1, gain: 1 },
    ],
  };
  const { project, warnings } = roundTrip(serializeProject(makeSnapshot({ padBanks: banks })));
  const layers = project.padBanks.A[0].layers ?? [];
  assert.equal(layers[0].sourcePadId, 'B02');
  assert.equal(layers[1].sourcePadId, undefined);
  assert.ok(warnings.some((w) => /Z99/.test(w)));
});

const TINY_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';

test('Epic 3: pad thumbnailDataUrl round-trips and unsafe thumbnails are stripped with a warning', () => {
  const banks = createDefaultPadConfigs();
  banks.A[1] = { ...banks.A[1], thumbnailDataUrl: TINY_JPEG };
  const ok = roundTrip(serializeProject(makeSnapshot({ padBanks: banks })));
  assert.deepEqual(ok.warnings, []);
  assert.equal(ok.project.padBanks.A[1].thumbnailDataUrl, TINY_JPEG);
  assert.equal(ok.project.padBanks.A[0].thumbnailDataUrl, undefined);

  const doc = JSON.parse(projectToJsonString(serializeProject(makeSnapshot({ padBanks: banks }))));
  doc.padBanks.A[0].thumbnailDataUrl = 'javascript:alert(1)';
  doc.padBanks.A[2].thumbnailDataUrl = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=';
  doc.padBanks.A[3].thumbnailDataUrl = `data:image/png;base64,${'A'.repeat(40000)}`;
  doc.padBanks.A[4].thumbnailDataUrl = 42;
  const res = deserializeProject(doc);
  assert.ok(res.ok);
  if (!res.ok) return;
  for (const i of [0, 2, 3, 4]) assert.equal(res.project.padBanks.A[i].thumbnailDataUrl, undefined);
  assert.equal(res.project.padBanks.A[1].thumbnailDataUrl, TINY_JPEG);
  assert.equal(res.warnings.filter((w) => w.includes('thumbnail')).length, 4);
});

test('Epic 3: TimelineTrack eqLowDb/eqMidDb/eqHighDb round-trip, clamp to -12..12, and invalid values reset', () => {
  const { nlSnap, session } = makeRoutedTimelineSnapshot();
  session.tracks[0].eqLowDb = 3.5;
  session.tracks[0].eqMidDb = -6;
  session.tracks[0].eqHighDb = 12;
  const v2 = serializeProject({ ...nlSnap, timelineSession: session }, { includeAudio: false });
  const restored = roundTrip(v2);
  assert.deepEqual(restored.warnings, []);
  const t0 = restored.project.timelineSession!.tracks[0];
  assert.equal(t0.eqLowDb, 3.5);
  assert.equal(t0.eqMidDb, -6);
  assert.equal(t0.eqHighDb, 12);
  assert.equal(restored.project.timelineSession!.tracks[1].eqLowDb, undefined);

  const raw = JSON.parse(projectToJsonString(v2));
  raw.timelineSession.tracks[0].eqLowDb = 99;
  raw.timelineSession.tracks[0].eqMidDb = -99;
  raw.timelineSession.tracks[0].eqHighDb = 'loud';
  const res = deserializeProject(raw);
  assert.ok(res.ok);
  if (!res.ok) return;
  const r0 = res.project.timelineSession!.tracks[0];
  assert.equal(r0.eqLowDb, 12);
  assert.equal(r0.eqMidDb, -12);
  assert.equal(r0.eqHighDb, undefined);
  assert.ok(res.warnings.some((w) => w.includes('eqHighDb')));
});

test('PR 3: WAM instrument plugin IDs, Piano Roll WAM target, and instrumentPluginStates round-trip cleanly', () => {
  const { nlSnap, session } = makeRoutedTimelineSnapshot();
  const sequences = nlSnap.sequences.map((s) => ({ ...s, tracks: s.tracks.map((t) => ({ ...t })) }));
  sequences[0].tracks[0].instrumentPluginId = 'com.mpcDiy.polySynth';
  sequences[0].pianoRollTarget = 'wam';
  sequences[0].pianoRollInstrumentId = 'com.mpcDiy.fmBass';
  session.tracks[0].instrumentPluginId = 'com.mpcDiy.fmBass';

  const doc = serializeProject(
    {
      ...nlSnap,
      sequences,
      timelineSession: session,
      instrumentPluginStates: {
        [`seq:${sequences[0].id}:${sequences[0].tracks[0].id}`]: { params: { cutoff: 2600 } },
        [`pianoroll:${sequences[0].id}`]: { params: { ratio: 3.0 } },
      },
    },
    { includeAudio: false },
  );
  const restored = roundTrip(doc);
  assert.deepEqual(restored.warnings, []);
  assert.equal(restored.project.sequences[0].tracks[0].instrumentPluginId, 'com.mpcDiy.polySynth');
  assert.equal(restored.project.sequences[0].pianoRollTarget, 'wam');
  assert.equal(restored.project.sequences[0].pianoRollInstrumentId, 'com.mpcDiy.fmBass');
  assert.equal(restored.project.timelineSession!.tracks[0].instrumentPluginId, 'com.mpcDiy.fmBass');
  assert.deepEqual(
    restored.project.instrumentPluginStates?.[`pianoroll:${sequences[0].id}`],
    { params: { ratio: 3.0 } },
  );

  // Missing pianoRollInstrumentId when target is 'wam' safely falls back to 'synth' with a warning
  const raw = JSON.parse(projectToJsonString(doc));
  raw.sequences[0].pianoRollTarget = 'wam';
  delete raw.sequences[0].pianoRollInstrumentId;
  const fallback = deserializeProject(raw);
  assert.ok(fallback.ok);
  if (!fallback.ok) return;
  assert.equal(fallback.project.sequences[0].pianoRollTarget, 'synth');
  assert.ok(fallback.warnings.some((w) => w.includes('pianoRollInstrumentId')));
});


test('Orbit patch round-trips with the project and remains optional for older documents', () => {
  const orbitPatch = makeOrbit('Glass tide');
  orbitPatch.picks[0].speed = -1.5;
  orbitPatch.curves[4].target = 'Pitch';
  orbitPatch.strings[3].position = 0.1208;
  const result = roundTrip(serializeProject(makeSnapshot({orbitPatch})));
  assert.deepEqual(result.project.orbitPatch, orbitPatch);
  assert.equal(roundTrip(serializeProject(makeSnapshot())).project.orbitPatch, undefined);
});
