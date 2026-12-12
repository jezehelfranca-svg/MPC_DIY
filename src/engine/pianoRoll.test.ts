import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addPianoNote,
  buildPianoRollStepMap,
  computeKeygroupGateEnvelope,
  duplicateSelectionNextBar,
  importHarmonyEventsToPianoRoll,
  isMidiInScale,
  movePianoNotes,
  PIANO_ROLL_SCALES,
  quantizePianoNotes,
  removePianoNotes,
  resizePianoNote,
  setPianoNoteVelocity,
  transposePianoNotes,
} from './pianoRoll';
import {
  createDefaultPadConfigs,
  DEMO_SEQUENCES,
  mergeLayerStack,
  setSequenceBarLength,
  type PianoRollNote,
  type SequencePattern,
} from './sequencerLogic';
import { MAX_SCHEDULED_SYNTH_VOICES, MpcAudioEngine } from './audioEngine';
import { computeSequenceSchedule, getPianoRollEndSec, renderSequenceToWavBlob } from './wavExporter';
import { DEFAULT_PATCH } from './patchDesigner';

const note = (id: string, midi: number, step: number, durationSteps = 2, velocity = 0.8): PianoRollNote => ({
  id,
  midi,
  step,
  durationSteps,
  velocity,
});

const byId = (notes: PianoRollNote[], id: string): PianoRollNote => notes.find((n) => n.id === id)!;

const emptySeq = (id: string, stepsCount: number, extra: Partial<SequencePattern> = {}): SequencePattern => ({
  id,
  name: id,
  bpm: 120,
  swing: 50,
  stepsCount,
  tracks: [],
  ...extra,
});

// ---------------------------------------------------------------------------
// Editing
// ---------------------------------------------------------------------------

test('addPianoNote clamps values, assigns unique ids and rejects exact duplicates', () => {
  const empty: PianoRollNote[] = [];
  const one = addPianoNote(empty, { midi: 60, step: 4, durationSteps: 2, velocity: 0.7 }, 16);
  assert.equal(empty.length, 0);
  assert.equal(one.length, 1);
  assert.ok(one[0].id);
  assert.equal(addPianoNote(one, { midi: 60, step: 4, durationSteps: 8, velocity: 1 }, 16), one);

  const clamped = addPianoNote(one, { midi: 200, step: 99, durationSteps: 40, velocity: 5 }, 16)[1];
  assert.deepEqual([clamped.midi, clamped.step, clamped.durationSteps, clamped.velocity], [96, 15, 1, 1]);
  assert.notEqual(clamped.id, one[0].id);
  const low = addPianoNote(one, { midi: 0, step: -3, durationSteps: 0, velocity: 0 }, 16)[1];
  assert.deepEqual([low.midi, low.step, low.durationSteps, low.velocity], [24, 0, 1, 0.01]);
});

test('removePianoNotes drops only the listed ids', () => {
  const notes = [note('a', 60, 0), note('b', 64, 4), note('c', 67, 8)];
  assert.deepEqual(removePianoNotes(notes, ['a', 'c']).map((n) => n.id), ['b']);
  assert.equal(notes.length, 3);
});

test('movePianoNotes moves the selection as a block and stops at the edges', () => {
  const notes = [note('a', 60, 2), note('b', 64, 6), note('c', 67, 0)];
  const moved = movePianoNotes(notes, ['a', 'b'], 3, 2, 16);
  assert.deepEqual([byId(moved, 'a').step, byId(moved, 'a').midi], [5, 62]);
  assert.deepEqual([byId(moved, 'b').step, byId(moved, 'b').midi], [9, 66]);
  assert.deepEqual(byId(moved, 'c'), notes[2]);
  assert.equal(notes[0].step, 2, 'input untouched');

  const right = movePianoNotes(notes, ['a', 'b'], 100, 100, 16);
  assert.deepEqual([byId(right, 'a').step, byId(right, 'b').step], [10, 14]);
  assert.deepEqual([byId(right, 'a').midi, byId(right, 'b').midi], [92, 96]);
  const left = movePianoNotes(notes, ['a', 'b'], -100, -100, 16);
  assert.deepEqual([byId(left, 'a').step, byId(left, 'b').step], [0, 4]);
  assert.deepEqual([byId(left, 'a').midi, byId(left, 'b').midi], [24, 28]);
});

test('resizePianoNote and setPianoNoteVelocity clamp their values', () => {
  const notes = [note('a', 60, 12)];
  assert.equal(resizePianoNote(notes, 'a', 99, 16)[0].durationSteps, 4);
  assert.equal(resizePianoNote(notes, 'a', 0, 16)[0].durationSteps, 1);
  assert.equal(setPianoNoteVelocity(notes, 'a', 3)[0].velocity, 1);
  assert.equal(setPianoNoteVelocity(notes, 'a', -1)[0].velocity, 0.01);
  assert.equal(setPianoNoteVelocity(notes, 'a', 0.5)[0].velocity, 0.5);
  assert.equal(notes[0].velocity, 0.8);
});

test('duplicateSelectionNextBar copies into the next bar with new ids', () => {
  const notes = [note('a', 60, 2), note('b', 64, 10)];
  const one = duplicateSelectionNextBar(notes, ['a'], 32);
  assert.equal(one.newIds.length, 1);
  assert.deepEqual([byId(one.notes, one.newIds[0]).step, byId(one.notes, one.newIds[0]).midi], [18, 60]);

  const all = duplicateSelectionNextBar(notes, [], 32);
  assert.deepEqual(all.newIds.map((id) => byId(all.notes, id).step), [18, 26]);
  assert.equal(new Set(all.notes.map((n) => n.id)).size, 4);

  // A selection that crosses into bar 2 repeats two bars later, trimmed to the pattern
  const wide = duplicateSelectionNextBar([note('a', 60, 0), note('b', 62, 14, 4), note('c', 64, 30)], ['a', 'b'], 48);
  assert.deepEqual(wide.newIds.map((id) => byId(wide.notes, id).step), [32, 46]);
  assert.equal(byId(wide.notes, wide.newIds[1]).durationSteps, 2);
});

test('duplicateSelectionNextBar does nothing when there is no room or the copy already exists', () => {
  const notes = [note('a', 60, 2)];
  const full = duplicateSelectionNextBar(notes, [], 16);
  assert.equal(full.notes, notes);
  assert.deepEqual(full.newIds, []);

  const twice = duplicateSelectionNextBar([note('a', 60, 2), note('b', 60, 18)], ['a'], 32);
  assert.deepEqual(twice.newIds, []);
});

test('transposePianoNotes keeps intervals at the range limit', () => {
  const notes = [note('a', 60, 0), note('b', 90, 0)];
  assert.deepEqual(transposePianoNotes(notes, ['a', 'b'], -12).map((n) => n.midi), [48, 78]);
  assert.deepEqual(transposePianoNotes(notes, ['a', 'b'], 12).map((n) => n.midi), [66, 96]);
  assert.deepEqual(transposePianoNotes(notes, ['a'], 1).map((n) => n.midi), [61, 90]);
  assert.deepEqual(transposePianoNotes(notes, ['a'], 1).map((n) => n.step), [0, 0]);
});

test('quantizePianoNotes snaps selected starts to the grid inside the pattern', () => {
  const notes = [note('a', 60, 1), note('b', 62, 7), note('c', 64, 15, 1), note('d', 65, 3)];
  const out = quantizePianoNotes(notes, ['a', 'b', 'c'], 4, 16);
  assert.deepEqual(out.map((n) => n.step), [0, 8, 12, 3]);
  assert.ok(out.every((n) => n.step + n.durationSteps <= 16));
});

test('isMidiInScale respects root and scale', () => {
  assert.deepEqual(Object.keys(PIANO_ROLL_SCALES), [
    'off', 'major', 'minor', 'pentatonic', 'dorian', 'phrygian', 'harmonicMinor',
  ]);
  assert.ok(isMidiInScale(61, 0, 'off'));
  assert.ok(isMidiInScale(64, 0, 'major'));
  assert.ok(!isMidiInScale(63, 0, 'major'));
  assert.ok(isMidiInScale(63, 0, 'minor'));
  assert.ok(isMidiInScale(66, 2, 'major'), 'F# is in D major');
  assert.ok(!isMidiInScale(65, 0, 'pentatonic'));
  assert.ok(isMidiInScale(69, 0, 'dorian'));
  assert.ok(isMidiInScale(61, 0, 'phrygian'));
  assert.ok(isMidiInScale(71, 0, 'harmonicMinor'));
  assert.ok(isMidiInScale(47, 0, 'major'), 'works below the root');
});

test('importHarmonyEventsToPianoRoll converts beats to steps and counts truncated notes', () => {
  const { notes, truncatedCount } = importHarmonyEventsToPianoRoll(
    [
      { midi: 60, time: 0, duration: 1, velocity: 0.9 },
      { midi: 64, time: 1.52, duration: 0.1, velocity: 0.5 },
      { midi: 67, time: 3.5, duration: 4, velocity: 0.7 },
      { midi: 72, time: 4, duration: 1, velocity: 0.7 },
      { midi: 74, time: 9, duration: 1, velocity: 0.7 },
    ],
    16
  );
  assert.equal(truncatedCount, 2);
  assert.deepEqual(
    notes.map((n) => [n.midi, n.step, n.durationSteps, n.velocity]),
    [
      [60, 0, 4, 0.9],
      [64, 6, 1, 0.5],
      [67, 14, 2, 0.7],
    ]
  );
  assert.equal(new Set(notes.map((n) => n.id)).size, 3);
});

test('buildPianoRollStepMap groups by step and caches per array', () => {
  const notes = [note('a', 60, 0), note('b', 64, 0), note('c', 67, 4)];
  const map = buildPianoRollStepMap(notes);
  assert.deepEqual(map.get(0)?.map((n) => n.id), ['a', 'b']);
  assert.equal(map.get(1), undefined);
  assert.equal(buildPianoRollStepMap(notes), map);
  assert.notEqual(buildPianoRollStepMap([...notes]), map);
});

// ---------------------------------------------------------------------------
// Sequence integration
// ---------------------------------------------------------------------------

test('setSequenceBarLength trims piano-roll notes when shrinking and keeps them when growing', () => {
  const seq = emptySeq('s', 32, {
    pianoRollNotes: [note('a', 60, 0), note('b', 62, 14, 8), note('c', 64, 20)],
    pianoRollTarget: 'keygroup',
    pianoRollPadId: 'A13',
  });
  const shrunk = setSequenceBarLength(seq, 1);
  assert.deepEqual(shrunk.pianoRollNotes?.map((n) => [n.id, n.step, n.durationSteps]), [
    ['a', 0, 2],
    ['b', 14, 2],
  ]);
  assert.equal(shrunk.pianoRollTarget, 'keygroup');
  assert.equal(shrunk.pianoRollPadId, 'A13');
  assert.equal(seq.pianoRollNotes?.[1].durationSteps, 8, 'input untouched');

  const grown = setSequenceBarLength(seq, 4);
  assert.deepEqual(grown.pianoRollNotes, seq.pianoRollNotes);
  assert.equal(grown.pianoRollTarget, 'keygroup');
  assert.equal(grown.pianoRollPadId, 'A13');
  assert.ok(!('pianoRollNotes' in setSequenceBarLength(DEMO_SEQUENCES[0], 2)));
});

test('mergeLayerStack tiles, scales and preserves piano-roll notes', () => {
  const main = emptySeq('main', 32, {
    pianoRollNotes: [note('a', 60, 0, 4, 0.9)],
    pianoRollTarget: 'keygroup',
    pianoRollPadId: 'A13',
  });
  const layer = emptySeq('layer', 16, {
    pianoRollNotes: [note('a', 67, 4, 2, 0.8), note('b', 60, 0, 1, 1)],
    pianoRollTarget: 'synth',
  });
  const merged = mergeLayerStack([
    { seq: main, volume: 1, isMain: true },
    { seq: layer, volume: 0.5, isMain: false },
  ])!;
  assert.deepEqual(merged.pianoRollNotes?.map((n) => [n.midi, n.step, n.durationSteps, n.velocity]), [
    [60, 0, 4, 0.9], // main wins over the quieter layer note at the same position
    [67, 4, 2, 0.4],
    [60, 16, 1, 0.5],
    [67, 20, 2, 0.4],
  ]);
  assert.equal(new Set(merged.pianoRollNotes?.map((n) => n.id)).size, 4);
  assert.equal(merged.pianoRollTarget, 'keygroup');
  assert.equal(merged.pianoRollPadId, 'A13');
});

test('mergeLayerStack takes the instrument from a layer when the main has no notes', () => {
  const main = emptySeq('main', 16);
  const layer = emptySeq('layer', 16, {
    pianoRollNotes: [note('a', 60, 0)],
    pianoRollTarget: 'keygroup',
    pianoRollPadId: 'B09',
  });
  const stack = [
    { seq: main, volume: 1, isMain: true },
    { seq: layer, volume: 1, isMain: false },
  ];
  const merged = mergeLayerStack(stack)!;
  assert.equal(merged.pianoRollNotes?.length, 1);
  assert.equal(merged.pianoRollTarget, 'keygroup');
  assert.equal(merged.pianoRollPadId, 'B09');

  const silent = mergeLayerStack([stack[0], { ...stack[1], volume: 0 }])!;
  assert.ok(!('pianoRollNotes' in silent));
  assert.ok(!('pianoRollTarget' in silent));
});

// ---------------------------------------------------------------------------
// Keygroup playback (live engine and WAV bounce, against a fake Web Audio graph)
// ---------------------------------------------------------------------------

test('computeKeygroupGateEnvelope ends at the gate, or earlier with the sample', () => {
  const gated = computeKeygroupGateEnvelope({ gateSec: 0.5, regionSec: 2, attackSec: 0.002, targetGain: 1 });
  assert.equal(gated.stopSec, 0.5);
  assert.equal(gated.endSec, 0.5);
  assert.ok(Math.abs(gated.fadeStartSec - 0.48) < 1e-9);
  assert.equal(gated.peakGain, 1);

  const short = computeKeygroupGateEnvelope({ gateSec: 0.001, regionSec: 2, attackSec: 0.5, targetGain: 1 });
  assert.equal(short.stopSec, 0.03);
  assert.ok(short.attackEndSec <= short.fadeStartSec && short.fadeStartSec < short.endSec);
  assert.ok(short.peakGain < 0.1, 'a slow attack only gets part way up');

  const sampleEnds = computeKeygroupGateEnvelope({
    gateSec: 2, regionSec: 1, attackSec: 0.002, targetGain: 1, releaseSec: 0.2,
  });
  assert.equal(sampleEnds.endSec, 1);
  assert.ok(Math.abs(sampleEnds.fadeStartSec - 0.8) < 1e-9);
});

interface FakeSource {
  rate: number;
  startedAt: number | null;
  stops: number[];
}

/** Just enough of Web Audio to observe what gets scheduled. */
function createFakeAudio() {
  const sources: FakeSource[] = [];
  const oscillatorStarts: number[] = [];
  const param = () => ({
    value: 1,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
    setTargetAtTime() {},
    cancelScheduledValues() {},
    cancelAndHoldAtTime() {},
  });
  const node = () => ({
    gain: param(), frequency: param(), Q: param(), pan: param(), detune: param(), delayTime: param(),
    threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
    connect() {},
    disconnect() {},
  });
  const buffer = (channels: number, length: number, sampleRate: number) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: (c: number) => data[c],
    };
  };
  const renders: number[] = [];

  class FakeContext {
    currentTime = 0;
    state = 'running';
    sampleRate = 44100;
    destination = node();
    frames: number;
    constructor(_channels = 2, frames = 0) {
      this.frames = frames;
    }
    createGain = node;
    createBiquadFilter = node;
    createStereoPanner = node;
    createDynamicsCompressor = node;
    createWaveShaper = node;
    createDelay = node;
    createConvolver = node;
    createBuffer = buffer;
    createOscillator = () => ({
      ...node(),
      type: 'sine',
      start: (t: number) => oscillatorStarts.push(t),
      stop() {},
    });
    createBufferSource = () => {
      const record: FakeSource = { rate: 1, startedAt: null, stops: [] };
      const playbackRate = { ...param(), setValueAtTime: (v: number) => (record.rate = v) };
      return {
        ...node(),
        buffer: null as unknown,
        playbackRate,
        onended: null,
        start(t: number) {
          // The engine's one-sample unlock blip has no filter chain and is not recorded
          if ((this.buffer as { length: number } | null)?.length === 1) return;
          record.startedAt = t;
          sources.push(record);
        },
        stop: (t: number) => record.stops.push(t),
      };
    };
    async startRendering() {
      renders.push(this.frames);
      return buffer(2, 8, 44100);
    }
  }

  return { FakeContext, sources, oscillatorStarts, renders, buffer };
}

async function withFakeWindow<T>(FakeContext: unknown, run: () => T | Promise<T>): Promise<T> {
  const g = globalThis as Record<string, unknown>;
  const saved = { window: g.window, OfflineAudioContext: g.OfflineAudioContext };
  g.window = { AudioContext: FakeContext, setTimeout, clearTimeout };
  g.OfflineAudioContext = FakeContext;
  try {
    return await run();
  } finally {
    g.window = saved.window;
    g.OfflineAudioContext = saved.OfflineAudioContext;
  }
}

test('scheduleKeygroupNote pitches, gates and cancels without touching held keys', async () => {
  assert.equal(MAX_SCHEDULED_SYNTH_VOICES, 32);
  const fake = createFakeAudio();
  await withFakeWindow(fake.FakeContext, () => {
    const engine = new MpcAudioEngine();
    const internals = engine as unknown as {
      ctx: unknown;
      drumBus: unknown;
      keygroupVoices: Map<string, unknown>;
      scheduledKeygroupVoices: Map<unknown, unknown>;
    };
    const ctx = new fake.FakeContext();
    internals.ctx = ctx;
    internals.drumBus = ctx.createGain();
    const pad = { ...createDefaultPadConfigs().A[12], tune: 0, fineTune: 0 }; // keynote C4, choke group 3
    engine.setPadBuffer(pad.id, fake.buffer(1, 44100 * 4, 44100) as unknown as AudioBuffer);

    engine.triggerKeygroupNote(pad, 'C5');
    const held = fake.sources[0];

    engine.scheduleKeygroupNote(pad, 'C5', 0.8, 1, 0.5, 'roll');
    engine.scheduleKeygroupNote(pad, 'C3', 0.8, 2, 0.001, 'roll');
    const [, first, second] = fake.sources;
    assert.equal(first.startedAt, 1);
    assert.equal(first.rate, 2);
    assert.deepEqual(first.stops, [1.5], 'not choked by the later note');
    assert.equal(second.rate, 0.5);
    assert.deepEqual(second.stops, [2.03]);
    assert.equal(internals.scheduledKeygroupVoices.size, 2);
    assert.equal(internals.keygroupVoices.size, 1);

    engine.cancelScheduledNotes();
    assert.equal(first.stops.at(-1), 0);
    assert.equal(second.stops.at(-1), 0);
    assert.equal(internals.scheduledKeygroupVoices.size, 0);
    assert.equal(internals.keygroupVoices.size, 1, 'the held key survives');
    assert.deepEqual(held.stops, []);
  });
});

test('WAV bounce schedules piano-roll notes and extends the render to the last note', async () => {
  const pads = createDefaultPadConfigs();
  const seq = emptySeq('roll', 64, { pianoRollNotes: [note('a', 72, 0, 64, 1)] });
  const { events } = computeSequenceSchedule(seq, 120, 50, 1);
  assert.equal(getPianoRollEndSec(events), 8); // 64 steps at 0.125 s
  assert.equal(getPianoRollEndSec(computeSequenceSchedule(emptySeq('x', 16), 120, 50, 1).events), 0);

  const options = {
    sequence: seq,
    bpm: 120,
    swing: 50,
    bars: 1,
    patch: DEFAULT_PATCH,
    mirrorMode: 'off' as const,
    drumVolume: 1,
    synthVolume: 1,
    masterVolume: 1,
    drumMuted: false,
    synthMuted: false,
    findPadById: () => ({ ...pads.A[12], tune: 0, fineTune: 0 }),
    getLivePadBuffer: () => null as AudioBuffer | null,
  };

  const synth = createFakeAudio();
  await withFakeWindow(synth.FakeContext, async () => {
    const result = await renderSequenceToWavBlob(options);
    assert.equal(result.durationSec, 8.65);
    assert.ok(synth.oscillatorStarts.length > 0);
    assert.equal(synth.sources.length, 0);
  });

  const keygroup = createFakeAudio();
  await withFakeWindow(keygroup.FakeContext, async () => {
    const live = keygroup.buffer(1, 44100 * 20, 44100) as unknown as AudioBuffer;
    await renderSequenceToWavBlob({
      ...options,
      sequence: { ...seq, pianoRollTarget: 'keygroup', pianoRollPadId: 'A13' },
      getLivePadBuffer: () => live,
    });
    assert.equal(keygroup.oscillatorStarts.length, 0);
    assert.equal(keygroup.sources.length, 1);
    assert.equal(keygroup.sources[0].rate, 2);
    assert.deepEqual(keygroup.sources[0].stops, [8]);
  });
});
