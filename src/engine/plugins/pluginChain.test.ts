import test from 'node:test';
import assert from 'node:assert/strict';
import { PluginChainRuntime } from './pluginChain';
import { setSlotBypass, setSlotMix, type PluginSlot } from './pluginSlots';
import type { LoadedWam } from '../wam/wamTypes';

class FakeGainNode {
  gain = { value: 1 };
  connect() { /* noop */ }
  disconnect() { /* noop */ }
}

function makeFakeContext(): BaseAudioContext {
  return {
    currentTime: 0,
    createGain: () => new FakeGainNode() as unknown as GainNode,
  } as unknown as BaseAudioContext;
}

test('PluginChainRuntime.setParamValue writes WAM setParameterValues exactly once', () => {
  const ctx = makeFakeContext();
  const runtime = new PluginChainRuntime(ctx);
  const calls: Array<Record<string, { id?: string; value: number; normalized?: boolean }>> = [];

  const fakeWam: Partial<LoadedWam> = {
    audioNode: new FakeGainNode() as unknown as AudioNode,
    setParameterValues: async (values) => {
      calls.push(values);
    },
    dispose() { /* noop */ },
  };

  // Seed a ready WAM slot directly (avoids dynamic import of Vite ?raw manifest in Node).
  (runtime as unknown as { slots: unknown[] }).slots.push({
    id: 'slot-1',
    source: 'wam',
    pluginId: 'com.sequencerParty.simpleDistortion',
    input: ctx.createGain(),
    dry: ctx.createGain(),
    wet: ctx.createGain(),
    output: ctx.createGain(),
    wam: fakeWam as LoadedWam,
    builtin: null,
    paramDescriptors: [
      { id: 'overdrive', label: 'Overdrive', min: 1, max: 10, defaultValue: 1 },
    ],
    status: 'ready',
    appliedState: null,
  });

  runtime.setParamValue('slot-1', 'overdrive', 99);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { overdrive: { id: 'overdrive', value: 10, normalized: false } });
});

test('PluginChainRuntime.sync keeps dry/wet gains in sync with setSlotMix and setSlotBypass', async () => {
  const ctx = makeFakeContext();
  const runtime = new PluginChainRuntime(ctx);
  const dry = ctx.createGain() as unknown as FakeGainNode;
  const wet = ctx.createGain() as unknown as FakeGainNode;

  const slot: PluginSlot = {
    id: 'slot-1',
    kind: 'fx',
    source: 'wam',
    pluginId: 'com.sequencerParty.simpleDistortion',
    bypass: false,
    mix: 1,
    state: null,
  };

  (runtime as unknown as { slots: unknown[] }).slots.push({
    id: slot.id,
    source: slot.source,
    pluginId: slot.pluginId,
    input: ctx.createGain(),
    dry,
    wet,
    output: ctx.createGain(),
    wam: { audioNode: new FakeGainNode() as unknown as AudioNode, dispose() {} } as LoadedWam,
    builtin: null,
    paramDescriptors: [],
    status: 'ready',
    appliedState: null,
  });

  const mixedChains = setSlotMix({ master: [slot] }, { type: 'master' }, slot.id, 0.25);
  await runtime.sync(mixedChains.master);
  assert.equal(wet.gain.value, 0.25);
  assert.equal(dry.gain.value, 0.75);

  const bypassedChains = setSlotBypass(mixedChains, { type: 'master' }, slot.id, true);
  await runtime.sync(bypassedChains.master);
  assert.equal(wet.gain.value, 0);
  assert.equal(dry.gain.value, 1);

  const unbypassedChains = setSlotBypass(bypassedChains, { type: 'master' }, slot.id, false);
  await runtime.sync(unbypassedChains.master);
  assert.equal(wet.gain.value, 0.25);
  assert.equal(dry.gain.value, 0.75);
});
