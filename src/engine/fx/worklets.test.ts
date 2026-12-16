import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { BITBRATZ_WORKLET_SOURCE } from './worklets/bitbratz';
import { GENLOSS_WORKLET_SOURCE } from './worklets/genloss';
import { BITBRATZ_PLUGIN, GENLOSS_PLUGIN, getPluginParams } from './pluginRegistry';

const BLOCK = 128;

interface WorkletProc {
  process(inputs: Float32Array[][], outputs: Float32Array[][], params: Record<string, Float32Array>): boolean;
  port: { onmessage: ((e: { data: unknown }) => void) | null };
  [key: string]: unknown;
}
interface Descriptor {
  name: string;
  defaultValue: number;
  minValue: number;
  maxValue: number;
}
interface Loaded {
  name: string;
  descriptors: Descriptor[];
  create: () => WorkletProc;
  setFrame: (f: number) => void;
}

/** Lightweight AudioWorkletGlobalScope: runs a worklet module source inside node:vm. */
function loadWorklet(source: string, sampleRate = 48000): Loaded {
  const registry = new Map<string, new () => WorkletProc>();
  class AudioWorkletProcessor {
    port = { onmessage: null as ((e: { data: unknown }) => void) | null, postMessage: () => {} };
  }
  const sandbox: Record<string, unknown> = {
    AudioWorkletProcessor,
    registerProcessor: (n: string, c: new () => WorkletProc) => void registry.set(n, c),
    sampleRate,
    currentFrame: 0,
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  assert.equal(registry.size, 1);
  const [name, Cls] = [...registry.entries()][0];
  const descriptors = JSON.parse(
    JSON.stringify((Cls as unknown as { parameterDescriptors: Descriptor[] }).parameterDescriptors)
  ) as Descriptor[];
  return {
    name,
    descriptors,
    create: () => new Cls(),
    setFrame: (f) => {
      sandbox.currentFrame = f;
    },
  };
}

/** Deterministic test signal: 220 Hz tone + loud noise bursts every 250 ms (feeds the transient detector). */
function makeSignal(sampleRate: number, seconds: number): { l: Float32Array; r: Float32Array } {
  const total = Math.ceil((sampleRate * seconds) / BLOCK) * BLOCK;
  const l = new Float32Array(total);
  const r = new Float32Array(total);
  let seed = 12345;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };
  const period = Math.round(sampleRate * 0.25);
  for (let i = 0; i < total; i++) {
    const tone = 0.25 * Math.sin((2 * Math.PI * 220 * i) / sampleRate);
    const inBurst = i % period < sampleRate * 0.03;
    const burst = inBurst ? 1.6 * rnd() * Math.exp(-(i % period) / (sampleRate * 0.015)) : 0;
    l[i] = tone + burst;
    r[i] = 0.8 * tone + burst * 0.9;
  }
  return { l, r };
}

interface RunResult {
  maxAbs: number;
  finite: boolean;
  out: Float32Array;
  observed: Set<unknown>;
}

function run(
  loaded: Loaded,
  proc: WorkletProc,
  paramsAt: (block: number) => Record<string, number>,
  sig: { l: Float32Array; r: Float32Array },
  observe?: string
): RunResult {
  const blocks = sig.l.length / BLOCK;
  const out = new Float32Array(sig.l.length);
  let maxAbs = 0;
  let finite = true;
  const observed = new Set<unknown>();
  for (let b = 0; b < blocks; b++) {
    loaded.setFrame(b * BLOCK);
    const overrides = paramsAt(b);
    const params: Record<string, Float32Array> = {};
    for (const d of loaded.descriptors) params[d.name] = Float32Array.of(overrides[d.name] ?? d.defaultValue);
    const inL = sig.l.subarray(b * BLOCK, (b + 1) * BLOCK);
    const inR = sig.r.subarray(b * BLOCK, (b + 1) * BLOCK);
    const oL = new Float32Array(BLOCK);
    const oR = new Float32Array(BLOCK);
    const alive = proc.process([[inL, inR]], [[oL, oR]], params);
    assert.equal(alive, true);
    for (let i = 0; i < BLOCK; i++) {
      for (const y of [oL[i], oR[i]]) {
        if (!Number.isFinite(y)) finite = false;
        else if (Math.abs(y) > maxAbs) maxAbs = Math.abs(y);
      }
      out[b * BLOCK + i] = oL[i];
    }
    if (observe) observed.add(proc[observe]);
  }
  return { maxAbs, finite, out, observed };
}

function assertDescriptorsMatch(loaded: Loaded, plugin: typeof BITBRATZ_PLUGIN, aux: string[]): void {
  for (const p of getPluginParams(plugin)) {
    const d = loaded.descriptors.find((x) => x.name === p.id);
    assert.ok(d, `worklet is missing parameter ${p.id}`);
    assert.equal(d.minValue, p.min, `${p.id} min`);
    assert.equal(d.maxValue, p.max, `${p.id} max`);
    assert.equal(d.defaultValue, p.defaultValue, `${p.id} default`);
  }
  const extras = loaded.descriptors.map((d) => d.name).filter((n) => !getPluginParams(plugin).some((p) => p.id === n));
  assert.deepEqual(extras.sort(), [...aux].sort());
}

test('BitBratz: processor name, descriptors and registry wiring', () => {
  const w = loadWorklet(BITBRATZ_WORKLET_SOURCE);
  assert.equal(w.name, 'bitbratz-processor');
  assert.equal(BITBRATZ_PLUGIN.processorName, 'bitbratz-processor');
  assert.equal(BITBRATZ_PLUGIN.sourceCode, BITBRATZ_WORKLET_SOURCE);
  assertDescriptorsMatch(w, BITBRATZ_PLUGIN, ['bpm', 'bypass']);
  const bpm = w.descriptors.find((d) => d.name === 'bpm');
  assert.deepEqual([bpm?.minValue, bpm?.defaultValue, bpm?.maxValue], [40, 120, 240]);
  assert.deepEqual(
    BITBRATZ_PLUGIN.primaryParams.map((p) => p.id),
    ['smpRate', 'bits', 'mix']
  );
  assert.deepEqual(
    BITBRATZ_PLUGIN.shiftParams.map((p) => p.id),
    ['filter', 'stutter', 'seq']
  );
});

test('GenLoss: processor name, descriptors, registry wiring and 12 model labels', () => {
  const w = loadWorklet(GENLOSS_WORKLET_SOURCE);
  assert.equal(w.name, 'genloss-processor');
  assert.equal(GENLOSS_PLUGIN.processorName, 'genloss-processor');
  assert.equal(GENLOSS_PLUGIN.sourceCode, GENLOSS_WORKLET_SOURCE);
  assertDescriptorsMatch(w, GENLOSS_PLUGIN, ['bypass']);
  assert.deepEqual(
    GENLOSS_PLUGIN.shiftParams[2].valueLabels,
    [
      'Flat',
      '4-Track',
      'Cassette',
      'VHS',
      'Dictaphone',
      'Reel-to-Reel',
      'Microcassette',
      'AM Radio',
      'Telephone',
      'Vinyl 78',
      'Walkman',
      'Broadcast',
    ]
  );
  assert.equal(GENLOSS_PLUGIN.shiftParams[2].id, 'model');
});

test('worklet sources contain no backticks or template placeholders (escape-safe)', () => {
  for (const src of [BITBRATZ_WORKLET_SOURCE, GENLOSS_WORKLET_SOURCE]) {
    assert.equal(src.includes('`'), false);
    assert.equal(src.includes('${'), false);
  }
});

for (const sr of [44100, 48000, 96000]) {
  test(`BitBratz: extreme parameter sweeps stay finite and bounded @ ${sr} Hz`, () => {
    const w = loadWorklet(BITBRATZ_WORKLET_SOURCE, sr);
    const sig = makeSignal(sr, sr > 48000 ? 1 : 1.5);
    const extremes: Array<Record<string, number>> = [
      { filter: 1, stutter: 1, seq: 1, smpRate: 1, bits: 1, mix: 1, bpm: 240 },
      { filter: 1, stutter: 1, seq: 1, smpRate: 1, bits: 1, mix: 1, bpm: 40 },
      { filter: 1, seq: 1, bpm: 120 },
      { stutter: 1, bpm: 40 },
      { stutter: 0.35, seq: 1, bpm: 200 },
      { smpRate: 1, bits: 1 },
      { filter: 1 },
      { mix: 0.5, filter: 0.7, seq: 0.6, stutter: 0.6, smpRate: 0.4, bits: 0.4 },
    ];
    for (const p of extremes) {
      const proc = w.create();
      const r = run(w, proc, () => p, sig);
      assert.equal(r.finite, true, JSON.stringify(p));
      assert.ok(r.maxAbs <= 4, `${JSON.stringify(p)} peaked at ${r.maxAbs}`);
    }
  });
}

test('BitBratz: random parameter walk stays finite and bounded', () => {
  const w = loadWorklet(BITBRATZ_WORKLET_SOURCE);
  const sig = makeSignal(48000, 3);
  let seed = 99;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const walk: Record<number, Record<string, number>> = {};
  const proc = w.create();
  const r = run(
    w,
    proc,
    (b) => {
      if (b % 20 === 0) {
        walk[b] = {
          smpRate: rnd() > 0.5 ? 1 : rnd(),
          bits: rnd() > 0.5 ? 1 : rnd(),
          mix: rnd(),
          filter: rnd() > 0.5 ? 1 : rnd(),
          stutter: rnd(),
          seq: rnd() > 0.5 ? 1 : rnd(),
          bpm: 40 + rnd() * 200,
        };
      }
      return walk[b - (b % 20)];
    },
    sig
  );
  assert.equal(r.finite, true);
  assert.ok(r.maxAbs <= 4);
});

test('BitBratz: stutter beat-repeat engages on transients and releases again', () => {
  const w = loadWorklet(BITBRATZ_WORKLET_SOURCE);
  const proc = w.create();
  const r = run(w, proc, () => ({ stutter: 1, bpm: 120 }), makeSignal(48000, 3), 'stState');
  assert.ok(r.observed.has(1), 'capture state reached');
  assert.ok(r.observed.has(2), 'loop state reached');
  assert.ok(r.observed.has(0), 'returns to idle');
  assert.equal(r.finite, true);
});

test('BitBratz: bit/sample-rate reduction actually quantises (smpRate=1, bits=1)', () => {
  const w = loadWorklet(BITBRATZ_WORKLET_SOURCE);
  const sig = makeSignal(48000, 1);
  const crushed = run(w, w.create(), () => ({ smpRate: 1, bits: 1 }), sig).out;
  const clean = run(w, w.create(), () => ({}), sig).out;
  let diff = 0;
  for (let i = 0; i < crushed.length; i++) diff += Math.abs(crushed[i] - clean[i]);
  assert.ok(diff / crushed.length > 1e-3, 'crushed output differs from clean');
});

test('BitBratz: seq steps move with the transport (tempo-synced) without zipper jumps', () => {
  const w = loadWorklet(BITBRATZ_WORKLET_SOURCE);
  const sr = 48000;
  const total = sr * 2;
  const tone = new Float32Array(total);
  for (let i = 0; i < total; i++) tone[i] = 0.5 * Math.sin((2 * Math.PI * 100 * i) / sr);
  const sig = { l: tone, r: tone };
  const out = run(w, w.create(), () => ({ seq: 1, filter: 0, bpm: 120 }), sig).out;
  let maxStep = 0;
  for (let i = 1; i < out.length; i++) maxStep = Math.max(maxStep, Math.abs(out[i] - out[i - 1]));
  // 100 Hz sine @ 0.5 amplitude moves at most ~0.0065 / sample; gain/cutoff glides must not exceed a few times that.
  assert.ok(maxStep < 0.05, `max sample delta ${maxStep}`);
});

for (const sr of [44100, 48000, 96000]) {
  test(`GenLoss: extreme sweeps incl. all 12 models stay finite and bounded @ ${sr} Hz`, () => {
    const w = loadWorklet(GENLOSS_WORKLET_SOURCE, sr);
    const sig = makeSignal(sr, sr > 48000 ? 0.6 : 1);
    for (let model = 0; model <= 11; model++) {
      const proc = w.create();
      const p = { wow: 1, flutter: 1, saturate: 1, failure: 1, volume: 1.5, model };
      const r = run(w, proc, () => p, sig);
      assert.equal(r.finite, true, `model ${model}`);
      assert.ok(r.maxAbs <= 4, `model ${model} peaked at ${r.maxAbs}`);
      assert.ok(r.maxAbs > 0, `model ${model} produced audio`);
    }
  });
}

test('GenLoss: switching model every few blocks never blows up or clicks hard', () => {
  const w = loadWorklet(GENLOSS_WORKLET_SOURCE);
  const sig = makeSignal(48000, 2.5);
  const proc = w.create();
  const r = run(
    w,
    proc,
    (b) => ({ model: Math.floor(b / 7) % 12, wow: 1, flutter: 1, saturate: 1, failure: 1, volume: 1.5 }),
    sig
  );
  assert.equal(r.finite, true);
  assert.ok(r.maxAbs <= 4);

  // Smoothness: a steady tone with model switching must not produce large sample-to-sample jumps.
  const sr = 48000;
  const tone = new Float32Array(sr * 2);
  for (let i = 0; i < tone.length; i++) tone[i] = 0.3 * Math.sin((2 * Math.PI * 440 * i) / sr);
  const t = run(w, w.create(), (b) => ({ model: Math.floor(b / 40) % 12, wow: 0, flutter: 0, saturate: 0 }), {
    l: tone,
    r: tone,
  });
  let maxStep = 0;
  for (let i = 1; i < t.out.length; i++) maxStep = Math.max(maxStep, Math.abs(t.out[i] - t.out[i - 1]));
  assert.ok(maxStep < 0.3, `max sample delta ${maxStep}`);
});

test('GenLoss: defaults pass audio; wow/flutter delay line never over/under-runs', () => {
  const w = loadWorklet(GENLOSS_WORKLET_SOURCE);
  const sig = makeSignal(48000, 2);
  const r = run(w, w.create(), () => ({}), sig);
  assert.equal(r.finite, true);
  let energy = 0;
  for (let i = 0; i < r.out.length; i++) energy += r.out[i] * r.out[i];
  assert.ok(energy > 1, 'default settings produce signal');
});

test('GenLoss: asymmetric saturation leaves no DC offset', () => {
  const w = loadWorklet(GENLOSS_WORKLET_SOURCE);
  const sr = 48000;
  const tone = new Float32Array(sr * 3);
  for (let i = 0; i < tone.length; i++) tone[i] = 0.8 * Math.sin((2 * Math.PI * 330 * i) / sr);
  const r = run(w, w.create(), () => ({ saturate: 1, wow: 0, flutter: 0, model: 0 }), { l: tone, r: tone });
  let sum = 0;
  const from = sr * 2;
  for (let i = from; i < r.out.length; i++) sum += r.out[i];
  const mean = sum / (r.out.length - from);
  assert.ok(Math.abs(mean) < 0.02, `mean ${mean}`);
});

test('GenLoss: failure dropouts are deterministic (seeded)', () => {
  const w = loadWorklet(GENLOSS_WORKLET_SOURCE);
  const sig = makeSignal(48000, 1.5);
  const a = run(w, w.create(), () => ({ failure: 1 }), sig).out;
  const b = run(w, w.create(), () => ({ failure: 1 }), sig).out;
  assert.deepEqual(Array.from(a), Array.from(b));
});

for (const [label, source] of [
  ['BitBratz', BITBRATZ_WORKLET_SOURCE],
  ['GenLoss', GENLOSS_WORKLET_SOURCE],
] as const) {
  test(`${label}: bypass=1 passes dry input exactly`, () => {
    const w = loadWorklet(source);
    const sig = makeSignal(48000, 1);
    const r = run(w, w.create(), () => ({ bypass: 1, filter: 1, stutter: 1, smpRate: 1, bits: 1, failure: 1, wow: 1 }), sig);
    for (let i = 0; i < r.out.length; i++) assert.equal(r.out[i], sig.l[i]);
  });

  test(`${label}: bypass toggled mid-stream stays finite and ends dry`, () => {
    const w = loadWorklet(source);
    const sig = makeSignal(48000, 1);
    const r = run(w, w.create(), (b) => ({ bypass: b > 100 ? 1 : 0, filter: 1, wow: 1 }), sig);
    assert.equal(r.finite, true);
    for (let i = r.out.length - 256; i < r.out.length; i++) assert.equal(r.out[i], sig.l[i]);
  });

  test(`${label}: dispose message makes process() return false`, () => {
    const w = loadWorklet(source);
    const proc = w.create();
    const z = new Float32Array(BLOCK);
    const params: Record<string, Float32Array> = {};
    for (const d of w.descriptors) params[d.name] = Float32Array.of(d.defaultValue);
    assert.equal(proc.process([[z, z]], [[new Float32Array(BLOCK), new Float32Array(BLOCK)]], params), true);
    assert.equal(typeof proc.port.onmessage, 'function');
    proc.port.onmessage?.({ data: { type: 'dispose' } });
    assert.equal(proc.process([[z, z]], [[new Float32Array(BLOCK), new Float32Array(BLOCK)]], params), false);
  });

  test(`${label}: unconnected input and NaN input produce finite output`, () => {
    const w = loadWorklet(source);
    const proc = w.create();
    const params: Record<string, Float32Array> = {};
    for (const d of w.descriptors) params[d.name] = Float32Array.of(d.defaultValue);
    const oL = new Float32Array(BLOCK);
    const oR = new Float32Array(BLOCK);
    assert.equal(proc.process([[]], [[oL, oR]], params), true);
    assert.ok(oL.every(Number.isFinite));
    const nan = new Float32Array(BLOCK).fill(Number.NaN);
    assert.equal(proc.process([[nan, nan]], [[oL, oR]], params), true);
    assert.ok(oL.every(Number.isFinite) && oR.every(Number.isFinite));
  });
}

test('BitBratz / GenLoss: poisoned internal state is flushed by the finite-output guard', () => {
  const bb = loadWorklet(BITBRATZ_WORKLET_SOURCE);
  const bProc = bb.create();
  (bProc.fs as Float64Array)[0] = Number.NaN;
  const sig = makeSignal(48000, 0.2);
  const rb = run(bb, bProc, () => ({}), sig);
  assert.equal(rb.finite, true);
  assert.ok(rb.out[rb.out.length - 1] !== undefined);

  const gl = loadWorklet(GENLOSS_WORKLET_SOURCE);
  const gProc = gl.create();
  (gProc.svf as Float64Array)[0] = Number.NaN;
  const rg = run(gl, gProc, () => ({}), sig);
  assert.equal(rg.finite, true);
});
