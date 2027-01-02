import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildWamParamDescriptors } from '../../plugins/knobMapping';

class FakeParam {
  value = 0;
  setValueAtTime(v: number) { this.value = v; }
  linearRampToValueAtTime(v: number) { this.value = v; }
  exponentialRampToValueAtTime(v: number) { this.value = v; }
  setTargetAtTime(v: number) { this.value = v; }
  cancelScheduledValues() {}
}
class FakeNode {
  connected: unknown[] = [];
  connect(n: unknown) { this.connected.push(n); return n; }
  disconnect() {}
}
class FakeOsc extends FakeNode {
  type = 'sine';
  frequency = new FakeParam();
  stopped = false;
  onended: (() => void) | null = null;
  start() {}
  stop() { this.stopped = true; }
}
class FakeCtx {
  currentTime = 0;
  oscs: FakeOsc[] = [];
  createGain() { return Object.assign(new FakeNode(), { gain: new FakeParam() }); }
  createOscillator() { const o = new FakeOsc(); this.oscs.push(o); return o; }
  createBiquadFilter() { return Object.assign(new FakeNode(), { frequency: new FakeParam(), Q: new FakeParam(), type: 'lowpass' }); }
}

async function load() {
  const src = readFileSync(new URL('./fm4op.js.txt', import.meta.url), 'utf8');
  const mod = await import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`);
  return mod.default as { createInstance(g: string, ctx: unknown, state: unknown): Promise<any> };
}
const noteOn = (n: number) => ({ type: 'wam-midi', time: 0, data: { bytes: [0x90, n, 100] } });
const noteOff = (n: number) => ({ type: 'wam-midi', time: 0, data: { bytes: [0x80, n, 0] } });
const set = (id: string, value: number) => ({ [id]: { id, value } });

test('FM 4-Op exposes eight knob parameters first, then bank, preset and per-operator controls', async () => {
  const Fm = await load();
  const node = (await Fm.createInstance('g', new FakeCtx(), null)).audioNode;
  const info = await node.getParameterInfo();
  const ids = Object.keys(info);
  assert.deepEqual(ids.slice(0, 8), ['algorithm', 'feedback', 'op2Ratio', 'op2Level', 'op1Decay', 'op1Release', 'cutoff', 'gain']);
  for (const id of ['bank', 'preset', 'op4Sustain', 'op3Ratio']) assert.ok(ids.includes(id), id);
  assert.equal(buildWamParamDescriptors(info).length, 8);
});

test('Factory bank is Init plus 16 original named patches', async () => {
  const Fm = await load();
  const node = (await Fm.createInstance('g', new FakeCtx(), null)).audioNode;
  const names = node.getPresetNames()[0] as string[];
  assert.equal(names.length, 17);
  assert.equal(new Set(names).size, 17);
});

test('Every Factory preset loads in range and every algorithm plays and releases cleanly', async () => {
  const Fm = await load();
  const ctx = new FakeCtx();
  const node = (await Fm.createInstance('g', ctx, null)).audioNode;
  const info = await node.getParameterInfo();
  for (let p = 0; p < 17; p++) {
    await node.setParameterValues(set('preset', p));
    const v = (await node.getState()).params;
    for (const [id, meta] of Object.entries(info) as Array<[string, any]>) {
      assert.ok(v[id] >= meta.minValue && v[id] <= meta.maxValue, `${id} in range for preset ${p}`);
    }
    node.scheduleEvents(noteOn(60), noteOff(60));
  }
  for (let a = 0; a < 8; a++) {
    await node.setParameterValues(set('algorithm', a));
    const base = ctx.oscs.length;
    node.scheduleEvents(noteOn(48));
    node.scheduleEvents(noteOff(48));
    assert.ok(ctx.oscs.slice(base).every((o) => o.stopped), `algorithm ${a} releases every oscillator`);
  }
});

test('Algorithm decides how many operators sound: 2-op pair uses 2 oscillators, additive uses 4', async () => {
  const Fm = await load();
  const ctx = new FakeCtx();
  const node = (await Fm.createInstance('g', ctx, null)).audioNode;
  await node.setParameterValues({ ...set('algorithm', 0), ...set('feedback', 0) });
  let base = ctx.oscs.length;
  node.scheduleEvents(noteOn(60));
  assert.equal(ctx.oscs.length - base, 2);
  await node.setParameterValues(set('algorithm', 7));
  base = ctx.oscs.length;
  node.scheduleEvents(noteOn(62));
  assert.equal(ctx.oscs.length - base, 4);
  await node.setParameterValues(set('feedback', 0.5));
  base = ctx.oscs.length;
  node.scheduleEvents(noteOn(64));
  assert.equal(ctx.oscs.length - base, 5, 'feedback adds one helper oscillator');
});

test('Operator ratio sets the operator frequency', async () => {
  const Fm = await load();
  const ctx = new FakeCtx();
  const node = (await Fm.createInstance('g', ctx, null)).audioNode;
  await node.setParameterValues({ ...set('algorithm', 0), ...set('op2Ratio', 3) });
  const base = ctx.oscs.length;
  node.scheduleEvents(noteOn(69));
  const freqs = ctx.oscs.slice(base).map((o) => o.frequency.value).sort((a, b) => a - b);
  assert.deepEqual(freqs, [440, 1320]);
});

test('A saved state restores tweaks made after a preset; out-of-range values clamp', async () => {
  const Fm = await load();
  const node = (await Fm.createInstance('g', new FakeCtx(), null)).audioNode;
  await node.setParameterValues(set('preset', 3));
  await node.setParameterValues(set('cutoff', 5000));
  const saved = await node.getState();
  const restored = (await Fm.createInstance('g', new FakeCtx(), saved)).audioNode;
  const v = (await restored.getState()).params;
  assert.equal(v.cutoff, 5000);
  assert.equal(v.preset, 3);
  const wild = (await Fm.createInstance('g', new FakeCtx(), { params: { cutoff: 1e9, op1Ratio: -5 } })).audioNode;
  const w = (await wild.getState()).params;
  assert.equal(w.cutoff, 16000);
  assert.equal(w.op1Ratio, 0.25);
});

test('Voice stealing caps polyphony at 8 notes', async () => {
  const Fm = await load();
  const ctx = new FakeCtx();
  const node = (await Fm.createInstance('g', ctx, null)).audioNode;
  await node.setParameterValues(set('algorithm', 0));
  const base = ctx.oscs.length;
  for (let n = 40; n < 52; n++) node.scheduleEvents(noteOn(n));
  const live = ctx.oscs.slice(base).filter((o) => !o.stopped).length;
  assert.equal(live, 16);
});

test('Techno/Electro bank: Init plus 12 named patches, each loads in range and plays', async () => {
  const Fm = await load();
  const ctx = new FakeCtx();
  const node = (await Fm.createInstance('g', ctx, null)).audioNode;
  const names = node.getPresetNames()[1] as string[];
  assert.equal(names.length, 13);
  assert.equal(new Set(names).size, 13);
  const info = await node.getParameterInfo();
  for (let p = 0; p < 13; p++) {
    await node.setParameterValues({ ...set('bank', 1), ...set('preset', p) });
    const v = (await node.getState()).params;
    for (const [id, meta] of Object.entries(info) as Array<[string, any]>) assert.ok(v[id] >= meta.minValue && v[id] <= meta.maxValue, `${id} preset ${p}`);
    node.scheduleEvents(noteOn(48), noteOff(48));
  }
  await node.setParameterValues({ ...set('bank', 1), ...set('preset', 1) });
  assert.equal((await node.getState()).params.algorithm, 0, 'Punch Bass is a 2-op patch');
});

test('User slots save, recall, survive project state and the browser store', async () => {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
  try {
    const Fm = await load();
    const inst = await Fm.createInstance('g', new FakeCtx(), null);
    const node = inst.audioNode;
    assert.equal(node.getPresetNames()[2].length, 16);
    await node.setParameterValues({ ...set('bank', 0), ...set('preset', 3) }); // Glass Bell
    await node.setParameterValues(set('cutoff', 4321));
    assert.equal(node.saveUserSlot(5, 'My Bell'), true);
    assert.equal(node.saveUserSlot(99, 'x'), false);
    assert.equal(node.getPresetNames()[2][5], 'My Bell');

    await node.setParameterValues({ ...set('bank', 0), ...set('preset', 9) });
    await node.setParameterValues({ ...set('bank', 2), ...set('preset', 5) });
    const v = (await node.getState()).params;
    assert.equal(v.cutoff, 4321);
    assert.equal(v.algorithm, 0);

    // empty slot leaves the sound untouched
    await node.setParameterValues(set('preset', 6));
    assert.equal((await node.getState()).params.cutoff, 4321);

    // project state carries the slots
    const saved = await node.getState();
    const fromProject = (await Fm.createInstance('g', new FakeCtx(), saved)).audioNode;
    assert.equal(fromProject.getPresetNames()[2][5], 'My Bell');
    // a fresh instance with no state reads the browser store
    const fromBrowser = (await Fm.createInstance('g', new FakeCtx(), null)).audioNode;
    assert.equal(fromBrowser.getPresetNames()[2][5], 'My Bell');

    node.clearUserSlot(5);
    assert.equal(node.getPresetNames()[2][5], '(empty 6)');
    const again = (await Fm.createInstance('g', new FakeCtx(), null)).audioNode;
    assert.equal(again.getPresetNames()[2][5], '(empty 6)');
  } finally {
    delete (globalThis as any).localStorage;
  }
});

test('Malformed saved user slots are ignored or clamped', async () => {
  const Fm = await load();
  const node = (await Fm.createInstance('g', new FakeCtx(), { params: {}, userSlots: [null, { name: 'Bad', params: { cutoff: 1e9, op1Ratio: 'x' } }, 'junk', 5] })).audioNode;
  const names = node.getPresetNames()[2] as string[];
  assert.equal(names[1], 'Bad');
  assert.equal(names[0], '(empty 1)');
  await node.setParameterValues({ ...set('bank', 2), ...set('preset', 1) });
  assert.equal((await node.getState()).params.cutoff, 16000);
});
