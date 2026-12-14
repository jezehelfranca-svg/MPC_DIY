import test from 'node:test';
import assert from 'node:assert/strict';
import { MpcAudioEngine } from './audioEngine';
import { DEFAULT_PATCH } from './patchDesigner';
import type { TimelineClip, TimelineSession, TimelineTrack } from './timeline/model';
import { planTimelineTrackBounce, renderTimelineTrackToAudioSample } from './wavExporter';
import {
  MAX_PAD_LAYERS,
  VALID_LAYER_PLAY_MODES,
  VALID_PAD_SUBMIXES,
  VALID_ZONE_LAYOUTS,
  bulkUpdatePads,
  createDefaultProgramSlot,
  deleteProgramSlot,
  duplicateProgramSlot,
  renameProgramSlot,
  resolveLayersToTrigger,
  resolvePadZoneIndex,
  resolveSimultaneousPads,
} from './padLayers';
import {
  createDefaultPadConfigs,
  type PadConfig,
  type PadLayerConfig,
} from './sequencerLogic';

function layer(id: string, extra: Partial<PadLayerConfig> = {}): PadLayerConfig {
  return { id, startNorm: 0, endNorm: 1, gain: 1, ...extra };
}

function padWith(extra: Partial<PadConfig>): PadConfig {
  return { ...createDefaultPadConfigs().A[0], ...extra };
}

const ids = (layers: PadLayerConfig[]) => layers.map((l) => l.id);

test('constants expose the valid option sets', () => {
  assert.equal(MAX_PAD_LAYERS, 4);
  assert.deepEqual([...VALID_PAD_SUBMIXES], ['drum', 'sub1', 'sub2']);
  assert.deepEqual([...VALID_LAYER_PLAY_MODES], ['stack', 'cycle', 'velocity', 'random']);
  assert.deepEqual([...VALID_ZONE_LAYOUTS], ['off', 'split', 'quad']);
});

test('resolveLayersToTrigger: no / all-muted layers return nothing and keep the cycle index', () => {
  assert.deepEqual(resolveLayersToTrigger(padWith({}), 0.5, 3), { layers: [], nextCycleIndex: 3 });
  const muted = padWith({ layers: [layer('a', { muted: true })] });
  assert.deepEqual(resolveLayersToTrigger(muted, 0.5, 2), { layers: [], nextCycleIndex: 2 });
});

test('resolveLayersToTrigger: stack is the default and plays every unmuted layer', () => {
  const pad = padWith({ layers: [layer('a'), layer('b', { muted: true }), layer('c')] });
  const res = resolveLayersToTrigger(pad, 0.5, 1);
  assert.deepEqual(ids(res.layers), ['a', 'c']);
  assert.equal(res.nextCycleIndex, 1);
});

test('resolveLayersToTrigger: cycle round-robins over unmuted layers and wraps', () => {
  const pad = padWith({ layerPlayMode: 'cycle', layers: [layer('a'), layer('x', { muted: true }), layer('b'), layer('c')] });
  let idx = 0;
  const played: string[] = [];
  for (let i = 0; i < 5; i++) {
    const res = resolveLayersToTrigger(pad, 0.5, idx);
    played.push(res.layers[0].id);
    idx = res.nextCycleIndex;
  }
  assert.deepEqual(played, ['a', 'b', 'c', 'a', 'b']);
  // An out-of-range / negative counter is normalized instead of crashing.
  assert.deepEqual(ids(resolveLayersToTrigger(pad, 0.5, 7).layers), ['b']);
  assert.deepEqual(ids(resolveLayersToTrigger(pad, 0.5, -1).layers), ['c']);
});

test('resolveLayersToTrigger: velocity picks matching ranges, falling back to the first unmuted layer', () => {
  const pad = padWith({
    layerPlayMode: 'velocity',
    layers: [
      layer('soft', { velMax: 0.4 }),
      layer('mid', { velMin: 0.4, velMax: 0.8 }),
      layer('hard', { velMin: 0.8 }),
    ],
  });
  assert.deepEqual(ids(resolveLayersToTrigger(pad, 0.2, 0).layers), ['soft']);
  assert.deepEqual(ids(resolveLayersToTrigger(pad, 0.6, 0).layers), ['mid']);
  assert.deepEqual(ids(resolveLayersToTrigger(pad, 1, 0).layers), ['hard']);
  assert.deepEqual(ids(resolveLayersToTrigger(pad, 0.4, 0).layers), ['soft', 'mid'], 'bounds are inclusive');

  const gap = padWith({
    layerPlayMode: 'velocity',
    layers: [layer('a', { velMin: 0.9 }), layer('b', { velMin: 0.95 })],
  });
  assert.deepEqual(ids(resolveLayersToTrigger(gap, 0.1, 0).layers), ['a'], 'fallback is the first unmuted layer');
});

test('resolveLayersToTrigger: random uses the injected rng', () => {
  const pad = padWith({ layerPlayMode: 'random', layers: [layer('a'), layer('b'), layer('c')] });
  assert.deepEqual(ids(resolveLayersToTrigger(pad, 0.5, 0, { rng: () => 0 }).layers), ['a']);
  assert.deepEqual(ids(resolveLayersToTrigger(pad, 0.5, 0, { rng: () => 0.5 }).layers), ['b']);
  assert.deepEqual(ids(resolveLayersToTrigger(pad, 0.5, 0, { rng: () => 0.999999 }).layers), ['c']);
  assert.deepEqual(ids(resolveLayersToTrigger(pad, 0.5, 0, { rng: () => 1 }).layers), ['c'], 'rng()=1 is clamped');
  assert.equal(resolveLayersToTrigger(pad, 0.5, 4, { rng: () => 0 }).nextCycleIndex, 4);
  assert.equal(resolveLayersToTrigger(pad, 0.5, 0).layers.length, 1, 'defaults to Math.random');
});

test('resolveLayersToTrigger: zones select the positional layer; empty or muted zones stay silent', () => {
  const pad = padWith({
    zoneLayout: 'quad',
    layerPlayMode: 'cycle',
    layers: [layer('tl'), layer('tr', { muted: true }), layer('bl'), layer('br')],
  });
  assert.deepEqual(ids(resolveLayersToTrigger(pad, 0.5, 0, { zoneIndex: 0 }).layers), ['tl']);
  assert.deepEqual(resolveLayersToTrigger(pad, 0.5, 5, { zoneIndex: 1 }), { layers: [], nextCycleIndex: 5 });
  assert.deepEqual(ids(resolveLayersToTrigger(pad, 0.5, 0, { zoneIndex: 3 }).layers), ['br']);
  assert.deepEqual(resolveLayersToTrigger(pad, 0.5, 0, { zoneIndex: 9 }).layers, []);

  const off = padWith({ zoneLayout: 'off', layers: [layer('a'), layer('b')] });
  assert.deepEqual(ids(resolveLayersToTrigger(off, 0.5, 0, { zoneIndex: 1 }).layers), ['a', 'b'], 'zones ignored when off');
  const none = padWith({ layers: [layer('a'), layer('b')] });
  assert.deepEqual(ids(resolveLayersToTrigger(none, 0.5, 0, { zoneIndex: 1 }).layers), ['a', 'b']);
});

test('resolveLayersToTrigger: a zoned pad hit without a zone (sequencer) plays only the first audible layer', () => {
  const pad = padWith({
    zoneLayout: 'quad',
    layers: [layer('tl', { muted: true }), layer('tr'), layer('bl'), layer('br')],
  });
  const res = resolveLayersToTrigger(pad, 0.5, 4, { zoneIndex: undefined });
  assert.deepEqual(ids(res.layers), ['tr'], 'first unmuted layer, never the whole zone stack');
  assert.equal(res.nextCycleIndex, 4);
  assert.deepEqual(ids(resolveLayersToTrigger(pad, 0.5, 0).layers), ['tr'], 'omitted opts behave the same');

  const split = padWith({ zoneLayout: 'split', layers: [layer('top'), layer('bottom')] });
  assert.deepEqual(ids(resolveLayersToTrigger(split, 0.9, 0).layers), ['top']);

  const allMuted = padWith({ zoneLayout: 'split', layers: [layer('a', { muted: true })] });
  assert.deepEqual(resolveLayersToTrigger(allMuted, 0.5, 1).layers, []);
});

test('resolvePadZoneIndex maps hit position to zones', () => {
  assert.equal(resolvePadZoneIndex(undefined, 0.2, 0.2), undefined);
  assert.equal(resolvePadZoneIndex('off', 0.2, 0.2), undefined);
  assert.equal(resolvePadZoneIndex('split', 0.9, 0.2), 0);
  assert.equal(resolvePadZoneIndex('split', 0.1, 0.5), 1);
  assert.equal(resolvePadZoneIndex('quad', 0.1, 0.1), 0);
  assert.equal(resolvePadZoneIndex('quad', 0.9, 0.1), 1);
  assert.equal(resolvePadZoneIndex('quad', 0.1, 0.9), 2);
  assert.equal(resolvePadZoneIndex('quad', 0.5, 0.5), 3);
});

test('resolveSimultaneousPads: BFS across banks, cycle-safe, skips muted and missing pads', () => {
  const banks = createDefaultPadConfigs();
  const a = { ...banks.A[0], linkedPadIds: ['B01', 'A02', 'NOPE'] };
  const a2 = { ...banks.A[1], muted: true, linkedPadIds: ['D01'] };
  const b1 = { ...banks.B[0], linkedPadIds: ['C01', 'A01'] }; // back-link to root = cycle
  const c1 = { ...banks.C[0], linkedPadIds: ['C01', 'B01'] }; // self + cycle
  const d1 = banks.D[0];
  const map = new Map([a, a2, b1, c1, d1].map((p) => [p.id, p] as const));

  const out = resolveSimultaneousPads('A01', map);
  assert.deepEqual(out.map((p) => p.id), ['A01', 'B01', 'C01']);
  assert.ok(!out.some((p) => p.id === 'D01'), 'links reachable only through a muted pad are skipped');

  assert.deepEqual(resolveSimultaneousPads('ZZZ', map), []);
  assert.deepEqual(resolveSimultaneousPads('A02', map), [], 'muted root yields nothing');
  assert.deepEqual(resolveSimultaneousPads('D01', map).map((p) => p.id), ['D01']);
});

test('bulkUpdatePads patches only the listed pads and does not mutate the input', () => {
  const banks = createDefaultPadConfigs();
  const snapshot = structuredClone(banks);
  const out = bulkUpdatePads(banks, ['A01', 'B02', 'GHOST'], { chokeGroup: 3, submix: 'sub1', color: 'violet' });

  assert.deepEqual(banks, snapshot, 'input untouched');
  assert.equal(out.A[0].chokeGroup, 3);
  assert.equal(out.A[0].submix, 'sub1');
  assert.equal(out.A[0].color, 'violet');
  assert.equal(out.B[1].chokeGroup, 3);
  assert.equal(out.A[1], banks.A[1], 'untouched pads keep identity');
  assert.equal(out.D[5], banks.D[5]);

  const partial = bulkUpdatePads(banks, new Set(['A01']), { submix: 'sub2' });
  assert.equal(partial.A[0].submix, 'sub2');
  assert.equal(partial.A[0].chokeGroup, banks.A[0].chokeGroup, 'unspecified keys are preserved');
  assert.equal(partial.A[0].color, banks.A[0].color);
});

test('bulkUpdatePads clamps chokeGroup to an integer 0..4', () => {
  const banks = createDefaultPadConfigs();
  const choke = (value: number) => bulkUpdatePads(banks, ['A01'], { chokeGroup: value }).A[0].chokeGroup;
  assert.equal(choke(9), 4);
  assert.equal(choke(-3), 0);
  assert.equal(choke(2.9), 2);
  assert.equal(choke(4), 4);
  assert.equal(choke(0), 0, 'an explicit 0 (off) is applied, not skipped');
  assert.equal(choke(Number.NaN), 0);
  assert.equal(choke(Number.POSITIVE_INFINITY), 0, 'non-finite values fall back to off');
});

test('multi-program helpers: create, duplicate, rename and delete', () => {
  const banks = createDefaultPadConfigs();
  const first = createDefaultProgramSlot(banks, 'Kit One', 'p1');
  assert.equal(first.id, 'p1');
  assert.equal(first.name, 'Kit One');
  assert.deepEqual(first.padBanks, banks);
  assert.notEqual(first.padBanks.A[0], banks.A[0], 'pads are cloned');
  first.padBanks.A[0].name = 'Mutated';
  assert.notEqual(banks.A[0].name, 'Mutated', 'clone is independent of the source');

  const auto = createDefaultProgramSlot(banks);
  assert.ok(auto.id.length > 0);
  assert.equal(auto.name, 'Program 1');

  const copy = duplicateProgramSlot(first);
  assert.notEqual(copy.id, first.id);
  assert.equal(copy.name, 'Kit One Copy');
  assert.deepEqual(copy.padBanks, first.padBanks);
  assert.notEqual(copy.padBanks.B[0], first.padBanks.B[0]);
  assert.equal(duplicateProgramSlot(first, 'Alt').name, 'Alt');

  const list = [first, copy];
  const renamed = renameProgramSlot(list, copy.id, '  Trap Kit  ');
  assert.equal(renamed[1].name, 'Trap Kit');
  assert.equal(list[1].name, 'Kit One Copy', 'rename is immutable');
  assert.equal(renameProgramSlot(list, copy.id, '   '), list, 'blank names are rejected');
  assert.equal(renameProgramSlot(list, 'nope', 'X'), list);

  const afterDelete = deleteProgramSlot(list, first.id);
  assert.deepEqual(afterDelete.map((p) => p.id), [copy.id]);
  assert.equal(deleteProgramSlot(afterDelete, copy.id), afterDelete, 'last program is never deleted');
  assert.equal(deleteProgramSlot(list, 'nope'), list);
});

// ---------------------------------------------------------------------------
// Audio engine submixes (safe without an AudioContext)
// ---------------------------------------------------------------------------

test('MpcAudioEngine submix API is safe before init()', () => {
  const engine = new MpcAudioEngine();
  assert.equal(engine.getSubmixBus('sub1'), null);
  assert.equal(engine.getSubmixBus('sub2'), null);
  assert.equal(engine.getSubmixBus('drum'), null);
  assert.equal(engine.getSubmixBus(), null);
  assert.doesNotThrow(() => {
    engine.setSubmixVolume('sub1', 0.5);
    engine.setSubmixVolume('sub2', Number.NaN);
    engine.setSubmixMuted('sub1', true);
    engine.setSubmixMuted('sub2', false);
    engine.resetLayerCycles();
    engine.stopAll();
  });
});

// ---------------------------------------------------------------------------
// Bounce Track to Sample: pure planning (no OfflineAudioContext needed)
// ---------------------------------------------------------------------------

function bounceTrack(extra: Partial<TimelineTrack> = {}): TimelineTrack {
  return {
    id: 'trk-a',
    name: 'Keys',
    kind: 'keys',
    color: 'rose',
    inputSource: 'keys',
    armed: false,
    monitor: false,
    muted: false,
    solo: false,
    gain: 0.8,
    pan: 0.25,
    reverbSend: 0,
    delaySend: 0,
    instrument: 'synth',
    midiChannel: 0,
    midiProgram: 0,
    ...extra,
  };
}

function bounceClip(extra: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id: 'clip-a',
    trackId: 'trk-a',
    name: 'Clip',
    sourceRevision: 0,
    startTick: 0,
    sourceOffsetTicks: 0,
    lengthTicks: 1920,
    gain: 1,
    muted: false,
    loop: false,
    loopLengthTicks: 1920,
    quantizeGridTicks: 0,
    notes: [],
    ...extra,
  };
}

function bounceSession(tracks: TimelineTrack[], clips: TimelineClip[]): TimelineSession {
  return {
    id: 'tl',
    name: 'Session',
    sourceType: 'custom',
    bpm: 120,
    swing: 0,
    totalTicks: 7680,
    tracks,
    clips,
    sectionMarkers: [],
  };
}

test('planTimelineTrackBounce throws a clear error for an unknown track', () => {
  assert.throws(() => planTimelineTrackBounce(bounceSession([bounceTrack()], []), 'nope'), /"nope" was not found/);
});

test('planTimelineTrackBounce gives an empty track one bar of silence', () => {
  const plan = planTimelineTrackBounce(bounceSession([bounceTrack()], []), 'trk-a');
  assert.equal(plan.totalTicks, 1920);
  assert.equal(plan.contentSec, 2); // one 4/4 bar at 120 BPM
  assert.equal(plan.notes.length, 0);
  assert.equal(plan.audioSlices.length, 0);
  assert.equal(plan.trackName, 'Keys');
});

test('planTimelineTrackBounce converts clip notes to seconds, bar-aligned, ignoring mute and solo', () => {
  const clip = bounceClip({
    lengthTicks: 2400,
    notes: [
      { id: 'n1', midi: 60, rawStartTick: 0, startTick: 0, durationTicks: 480, velocity: 0.8, channel: 0 },
      { id: 'n2', midi: 64, rawStartTick: 480, startTick: 480, durationTicks: 240, velocity: 0.5, channel: 0 },
    ],
  });
  const muted = bounceTrack({ muted: true });
  const other = bounceTrack({ id: 'trk-b', solo: true });
  const plan = planTimelineTrackBounce(bounceSession([muted, other], [clip]), 'trk-a');

  assert.equal(plan.totalTicks, 3840, '2400 ticks round up to two bars');
  assert.equal(plan.trackGain, 0.8);
  assert.equal(plan.trackPan, 0.25);
  assert.deepEqual(
    plan.notes.map((n) => [n.midi, n.startSec, n.durationSec, n.instrument]),
    [
      [60, 0, 0.5, 'synth'],
      [64, 0.5, 0.25, 'synth'],
    ]
  );
});

test('planTimelineTrackBounce resolves kit notes to their GM pad and skips other tracks', () => {
  const kit = bounceTrack({ kind: 'drums', instrument: 'kit' });
  const clip = bounceClip({
    notes: [{ id: 'k', midi: 36, rawStartTick: 0, startTick: 0, durationTicks: 120, velocity: 1, channel: 9 }],
  });
  const foreign = bounceClip({
    id: 'clip-b',
    trackId: 'trk-b',
    notes: [{ id: 'x', midi: 40, rawStartTick: 0, startTick: 0, durationTicks: 120, velocity: 1, channel: 0 }],
  });
  const plan = planTimelineTrackBounce(bounceSession([kit, bounceTrack({ id: 'trk-b' })], [clip, foreign]), 'trk-a');
  assert.equal(plan.notes.length, 1);
  assert.equal(plan.notes[0].instrument, 'kit');
  assert.ok(plan.notes[0].padId, 'GM kick maps to a pad id');
});

/** Minimal Web Audio stand-in: counts `create*` calls and renders silence, so offline bounces run under node. */
function installFakeOfflineAudio(): { counts: Record<string, number>; restore: () => void } {
  const counts: Record<string, number> = {};
  const makeNode = (): unknown => {
    const handler: ProxyHandler<() => unknown> = {
      get: (_t, prop) => (prop === Symbol.toPrimitive ? () => 0 : proxy),
      set: () => true,
      apply: () => proxy,
    };
    const proxy: unknown = new Proxy(() => undefined, handler);
    return proxy;
  };
  class FakeOfflineAudioContext {
    readonly sampleRate: number;
    readonly destination = makeNode();
    readonly currentTime = 0;
    private readonly frames: number;
    constructor(_channels: number, frames: number, sampleRate: number) {
      this.frames = frames;
      this.sampleRate = sampleRate;
      return new Proxy(this, {
        get: (target, prop, receiver) => {
          if (typeof prop === 'string' && prop.startsWith('create') && !(prop in target)) {
            return () => {
              counts[prop] = (counts[prop] ?? 0) + 1;
              return makeNode();
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
    }
    startRendering() {
      const frames = this.frames;
      const sampleRate = this.sampleRate;
      return Promise.resolve({ numberOfChannels: 2, sampleRate, getChannelData: () => new Float32Array(frames) });
    }
  }
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevCtx = g.OfflineAudioContext;
  g.window = prevWindow ?? {};
  g.OfflineAudioContext = FakeOfflineAudioContext;
  return {
    counts,
    restore: () => {
      if (prevWindow === undefined) delete g.window;
      else g.window = prevWindow;
      if (prevCtx === undefined) delete g.OfflineAudioContext;
      else g.OfflineAudioContext = prevCtx;
    },
  };
}

function kitBounceSession() {
  const kit = bounceTrack({ kind: 'drums', instrument: 'kit' });
  const clip = bounceClip({
    notes: [{ id: 'k', midi: 36, rawStartTick: 0, startTick: 0, durationTicks: 120, velocity: 1, channel: 9 }],
  });
  return bounceSession([kit], [clip]);
}

test('planTimelineTrackBounce keeps the pad id of a kit note even when that pad is muted (the renderer decides)', () => {
  const plan = planTimelineTrackBounce(kitBounceSession(), 'trk-a');
  assert.equal(plan.notes.length, 1);
  assert.ok(plan.notes[0].padId, 'GM kick maps to a pad id');
});

test('renderTimelineTrackToAudioSample: a muted kit pad is silent instead of falling back to the 808', async () => {
  const session = kitBounceSession();
  const padId = planTimelineTrackBounce(session, 'trk-a').notes[0].padId!;
  const padBanks = createDefaultPadConfigs();
  for (const bank of Object.values(padBanks)) {
    bank.forEach((p, i) => {
      if (p.id === padId) bank[i] = { ...p, muted: true };
    });
  }
  assert.ok(Object.values(padBanks).some((bank) => bank.some((p) => p.id === padId && p.muted)), 'pad found and muted');

  const fake = installFakeOfflineAudio();
  try {
    const sample = await renderTimelineTrackToAudioSample({
      session,
      trackId: 'trk-a',
      padBanks,
      getPadBuffer: () => null,
      synthPatch: DEFAULT_PATCH,
    });
    assert.ok(sample.totalFrames > 0);
    assert.equal(fake.counts.createOscillator ?? 0, 0, 'no 808 oscillators for a muted pad');
    assert.equal(fake.counts.createBufferSource ?? 0, 0, 'no sample / noise voices for a muted pad');
  } finally {
    fake.restore();
  }
});

test('planTimelineTrackBounce plans audio take lanes and comp regions when no clips exist', () => {
  const take = {
    id: 'take-1',
    name: 'Take 1',
    audioAssetId: 'asset-1',
    recordedAt: '2026-01-01T00:00:00.000Z',
    startTick: 1920,
    lengthTicks: 3840,
    durationSec: 4,
    sampleRate: 44100,
    channels: 1,
    latencyCompMs: 0,
    waveformPeaks: [],
  };
  const audioTrack = bounceTrack({
    kind: 'audio',
    instrument: 'audio',
    takeLanes: [take],
    compRegions: [{ id: 'r1', takeId: 'take-1', startTick: 2880, endTick: 3840 }],
  });
  const plan = planTimelineTrackBounce(bounceSession([audioTrack], []), 'trk-a');
  assert.equal(plan.totalTicks, 3840);
  assert.equal(plan.audioSlices.length, 1);
  const slice = plan.audioSlices[0];
  assert.deepEqual([slice.audioAssetId, slice.startSec, slice.offsetSec, slice.durationSec], ['asset-1', 3, 1, 1]);

  const noComp = planTimelineTrackBounce(bounceSession([{ ...audioTrack, compRegions: [] }], []), 'trk-a');
  assert.equal(noComp.audioSlices.length, 1);
  assert.equal(noComp.audioSlices[0].startSec, 2);
  assert.equal(noComp.audioSlices[0].durationSec, 4);
});

test('planTimelineTrackBounce bounces silence when every audio clip is muted (no take-lane fallback)', () => {
  const take = {
    id: 'take-1',
    name: 'Take 1',
    audioAssetId: 'asset-1',
    recordedAt: '2026-01-01T00:00:00.000Z',
    startTick: 0,
    lengthTicks: 1920,
    durationSec: 2,
    sampleRate: 44100,
    channels: 1,
    latencyCompMs: 0,
    waveformPeaks: [],
  };
  const audioTrack = bounceTrack({
    kind: 'audio',
    instrument: 'audio',
    takeLanes: [take],
    compRegions: [{ id: 'r1', takeId: 'take-1', startTick: 0, endTick: 1920, muted: true }],
  });
  const mutedClip = bounceClip({ clipType: 'audio', audioAssetId: 'asset-1', lengthTicks: 1920, muted: true });
  const plan = planTimelineTrackBounce(bounceSession([audioTrack], [mutedClip]), 'trk-a');
  assert.equal(plan.audioSlices.length, 0);
  assert.equal(plan.notes.length, 0);

  // Muting every comp region on a clip-less track is silence too, not a fall back to the newest take
  const noClips = planTimelineTrackBounce(bounceSession([audioTrack], []), 'trk-a');
  assert.equal(noClips.audioSlices.length, 0);
});

test('renderTimelineTrackToAudioSample rejects an unknown track before touching Web Audio', async () => {
  await assert.rejects(
    renderTimelineTrackToAudioSample({
      session: bounceSession([bounceTrack()], []),
      trackId: 'missing',
      padBanks: createDefaultPadConfigs(),
      getPadBuffer: () => null,
      synthPatch: DEFAULT_PATCH,
    }),
    /was not found/
  );
});
