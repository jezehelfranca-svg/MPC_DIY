import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildWamParamDescriptors } from '../../plugins/knobMapping';

/** Minimal Web Audio stand-in: records nodes so voice wiring and params can be asserted in Node. */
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
  detune = new FakeParam();
  stopped = false;
  onended: (() => void) | null = null;
  start() {}
  stop() { this.stopped = true; }
}
class FakeCtx {
  currentTime = 0;
  oscs: FakeOsc[] = [];
  filters: Array<FakeNode & { frequency: FakeParam; Q: FakeParam; detune: FakeParam; type: string }> = [];
  createGain() { return Object.assign(new FakeNode(), { gain: new FakeParam() }); }
  createOscillator() { const o = new FakeOsc(); this.oscs.push(o); return o; }
  createBiquadFilter() {
    const f = Object.assign(new FakeNode(), { frequency: new FakeParam(), Q: new FakeParam(), detune: new FakeParam(), type: 'lowpass' });
    this.filters.push(f);
    return f;
  }
}

async function loadSynth() {
  const src = readFileSync(new URL('./polySynth.js.txt', import.meta.url), 'utf8');
  const mod = await import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`);
  return mod.default as { createInstance(g: string, ctx: unknown, state: unknown): Promise<any> };
}

const noteOn = (n: number) => ({ type: 'wam-midi', time: 0, data: { bytes: [0x90, n, 100] } });
const noteOff = (n: number) => ({ type: 'wam-midi', time: 0, data: { bytes: [0x80, n, 0] } });

test('Poly Synth keeps its original eight knob parameters first and adds the new ones after', async () => {
  const Synth = await loadSynth();
  const node = (await Synth.createInstance('g', new FakeCtx(), null)).audioNode;
  const info = await node.getParameterInfo();
  const ids = Object.keys(info);
  assert.deepEqual(ids.slice(0, 8), ['waveform', 'cutoff', 'resonance', 'attack', 'decay', 'sustain', 'release', 'gain']);
  for (const id of ['osc2Wave', 'unison', 'fEnvAmount', 'lfoRate', 'vintage', 'preset']) assert.ok(ids.includes(id), id);
  assert.equal(buildWamParamDescriptors(info).length, 8);
});

test('Poly Synth defaults sound like the old synth: two oscillators per voice detuned +-5 cents', async () => {
  const Synth = await loadSynth();
  const ctx = new FakeCtx();
  const node = (await Synth.createInstance('g', ctx, null)).audioNode;
  const lfoCount = ctx.oscs.length;
  node.scheduleEvents(noteOn(60));
  const voiceOscs = ctx.oscs.slice(lfoCount);
  assert.equal(voiceOscs.length, 2);
  assert.deepEqual(voiceOscs.map((o) => o.detune.value).sort((a, b) => a - b), [-5, 5]);
});

test('Unison stacks oscillators and a filter envelope gives each voice its own filter', async () => {
  const Synth = await loadSynth();
  const ctx = new FakeCtx();
  const node = (await Synth.createInstance('g', ctx, null)).audioNode;
  const base = ctx.oscs.length;
  await node.setParameterValues({ unison: { id: 'unison', value: 3 }, fEnvAmount: { id: 'fEnvAmount', value: 2 } });
  node.scheduleEvents(noteOn(60), noteOn(64));
  assert.equal(ctx.oscs.length - base, 12);
  assert.equal(ctx.filters.length, 2);
});

test('Presets load every parameter, and a saved state restores without re-applying the preset', async () => {
  const Synth = await loadSynth();
  const node = (await Synth.createInstance('g', new FakeCtx(), null)).audioNode;
  await node.setParameterValues({ preset: { id: 'preset', value: 2 }, });
  let v = (await node.getState()).params;
  assert.equal(v.preset, 2);
  assert.equal(v.unison, 2);
  assert.ok(v.fEnvAmount > 3);
  await node.setParameterValues({ cutoff: { id: 'cutoff', value: 5000 } });
  const saved = await node.getState();
  const restored = (await Synth.createInstance('g', new FakeCtx(), saved)).audioNode;
  v = (await restored.getState()).params;
  assert.equal(v.cutoff, 5000, 'tweak after the preset survives a reload');
  assert.equal(v.preset, 2);
  const legacy = (await Synth.createInstance('g', new FakeCtx(), { params: { cutoff: 3400, waveform: 2 } })).audioNode;
  v = (await legacy.getState()).params;
  assert.equal(v.cutoff, 3400);
  assert.equal(v.unison, 1);
});

test('Vintage drift adds a per-voice drift oscillator and notes release cleanly', async () => {
  const Synth = await loadSynth();
  const ctx = new FakeCtx();
  const node = (await Synth.createInstance('g', ctx, null)).audioNode;
  const base = ctx.oscs.length;
  await node.setParameterValues({ vintage: { id: 'vintage', value: 0.8 } });
  node.scheduleEvents(noteOn(60));
  assert.equal(ctx.oscs.length - base, 3);
  node.scheduleEvents(noteOff(60));
  assert.ok(ctx.oscs.slice(base).every((o) => o.stopped));
});

test('Keyboard split plays the Low Zone Preset below the split point and the main sound above it', async () => {
  const Synth = await loadSynth();
  const ctx = new FakeCtx();
  const node = (await Synth.createInstance('g', ctx, null)).audioNode;
  await node.setParameterValues({ split: { id: 'split', value: 60 }, lowPreset: { id: 'lowPreset', value: 3 } });
  let base = ctx.oscs.length;
  node.scheduleEvents(noteOn(48));
  const low = ctx.oscs.slice(base).map((o) => o.detune.value).sort((a, b) => a - b);
  assert.deepEqual(low, [-1197, -3], 'Sub Bass: osc 2 one octave down, detune 3 cents');
  base = ctx.oscs.length;
  node.scheduleEvents(noteOn(72));
  const high = ctx.oscs.slice(base).map((o) => o.detune.value).sort((a, b) => a - b);
  assert.deepEqual(high, [-5, 5], 'above the split the main (default) sound plays');
  // split off: everything plays the main sound again
  await node.setParameterValues({ split: { id: 'split', value: 0 } });
  base = ctx.oscs.length;
  node.scheduleEvents(noteOn(40));
  assert.deepEqual(ctx.oscs.slice(base).map((o) => o.detune.value).sort((a, b) => a - b), [-5, 5]);
});

test('Loading a preset leaves the split setup alone', async () => {
  const Synth = await loadSynth();
  const node = (await Synth.createInstance('g', new FakeCtx(), null)).audioNode;
  await node.setParameterValues({ split: { id: 'split', value: 55 }, lowPreset: { id: 'lowPreset', value: 7 } });
  await node.setParameterValues({ preset: { id: 'preset', value: 6 } });
  const v = (await node.getState()).params;
  assert.equal(v.split, 55);
  assert.equal(v.lowPreset, 7);
});

test('Choosing Init after another preset resets every sound parameter but keeps the split setup', async () => {
  const Synth = await loadSynth();
  const node = (await Synth.createInstance('g', new FakeCtx(), null)).audioNode;
  await node.setParameterValues({ split: { id: 'split', value: 55 }, lowPreset: { id: 'lowPreset', value: 7 } });
  await node.setParameterValues({ preset: { id: 'preset', value: 3 } });
  assert.notEqual((await node.getState()).params.cutoff, 3200);
  await node.setParameterValues({ preset: { id: 'preset', value: 0 } });
  const v = (await node.getState()).params;
  assert.equal(v.cutoff, 3200);
  assert.equal(v.unison, 1);
  assert.equal(v.fEnvAmount, 0);
  assert.equal(v.split, 55);
  assert.equal(v.lowPreset, 7);
});

test('A low-zone voice gets its own LFO from the Low Zone Preset; main voices share the global LFO', async () => {
  const Synth = await loadSynth();
  const ctx = new FakeCtx();
  const node = (await Synth.createInstance('g', ctx, null)).audioNode;
  await node.setParameterValues({ split: { id: 'split', value: 60 }, lowPreset: { id: 'lowPreset', value: 7 } }); // Wobble Bass: LFO to cutoff
  const before = ctx.oscs.length;
  node.scheduleEvents(noteOn(40));
  const added = ctx.oscs.length - before;
  assert.equal(added, 3, 'two voice oscillators plus the voice LFO');
  const before2 = ctx.oscs.length;
  node.scheduleEvents(noteOn(72));
  assert.equal(ctx.oscs.length - before2, 2, 'main voice shares the global LFO, no extra oscillator');
});

test('Release changes apply to a held main-zone note', async () => {
  const Synth = await loadSynth();
  const ctx = new FakeCtx();
  const inst = await Synth.createInstance('g', ctx, null);
  const node = inst.audioNode;
  node.scheduleEvents(noteOn(60));
  await node.setParameterValues({ release: { id: 'release', value: 1.5 } });
  const voice = inst.voices.get(60);
  let rampTo = 0;
  voice.env.gain.exponentialRampToValueAtTime = (_v: number, t: number) => { rampTo = t; };
  node.scheduleEvents(noteOff(60));
  assert.equal(rampTo, 1.5);
});
