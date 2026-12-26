import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildWamParamDescriptors } from '../../plugins/knobMapping';

/** Generic Web Audio stand-in: every node has permissive AudioParams and records its connections. */
class FakeParam {
  value = 0;
  setValueAtTime(v: number) { this.value = v; }
  setTargetAtTime(v: number) { this.value = v; }
}
function fakeNode(extra: Record<string, unknown> = {}): any {
  const params = new Map<string, FakeParam>();
  const target: Record<string, unknown> = { connections: [] as unknown[], ...extra };
  return new Proxy(target, {
    get(t, prop: string) {
      if (prop === 'connect') return (n: unknown) => { (t.connections as unknown[]).push(n); return n; };
      if (prop === 'disconnect' || prop === 'start' || prop === 'stop') return () => {};
      if (prop in t) return t[prop];
      if (['gain', 'delayTime', 'frequency', 'Q', 'detune'].includes(prop)) {
        if (!params.has(prop)) params.set(prop, new FakeParam());
        return params.get(prop);
      }
      return undefined;
    },
    set(t, prop: string, v) { t[prop] = v; return true; },
  });
}
class FakeCtx {
  currentTime = 0;
  sampleRate = 48000;
  nodes: any[] = [];
  private make(extra: Record<string, unknown> = {}) { const n = fakeNode(extra); this.nodes.push(n); return n; }
  createGain() { return this.make(); }
  createDelay() { return this.make(); }
  createBiquadFilter() { return this.make({ type: 'lowpass' }); }
  createOscillator() { return this.make(); }
  createWaveShaper() { return this.make({ curve: null }); }
  createChannelMerger() { return this.make(); }
  createBufferSource() { return this.make({ buffer: null, loop: false }); }
  createBuffer(_ch: number, n: number) { const d = new Float32Array(n); return { getChannelData: () => d }; }
}

async function load(file: string) {
  const src = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
  const mod = await import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`);
  return mod.default as { createInstance(g: string, ctx: unknown, state: unknown): Promise<any> };
}

for (const [file, id, firstParams] of [
  ['shimmerReverb.js.txt', 'com.mpcDiy.shimmerReverb', ['decay', 'shimmer', 'damping']],
  ['tapeDelay.js.txt', 'com.mpcDiy.tapeDelay', ['time', 'feedback', 'tone']],
] as const) {
  test(`${id} exposes a WAM effect node with knob-mappable parameters and a state round trip`, async () => {
    const Fx = await load(file);
    const ctx = new FakeCtx();
    const inst = await Fx.createInstance('g', ctx, { params: { level: 0.5 } });
    const node = inst.audioNode;
    assert.equal(inst.descriptor.identifier, id);
    assert.equal(inst.descriptor.isInstrument, false);
    const info = await node.getParameterInfo();
    assert.deepEqual(Object.keys(info).slice(0, 3), firstParams);
    assert.ok(buildWamParamDescriptors(info).length >= 6);
    assert.equal((await node.getState()).params.level, 0.5);
    await node.setParameterValues({ [firstParams[0]]: { id: firstParams[0], value: 99999 } });
    const clamped = (await node.getState()).params[firstParams[0]];
    assert.equal(clamped, info[firstParams[0]].maxValue, 'out-of-range values clamp');
    const sink = fakeNode();
    node.connect(sink);
    node.disconnect();
    node.destroy();
  });
}

test('Shimmer Reverb and Tape Delay are registered as bundled effects with an MIT licence note', () => {
  const manifest = readFileSync(new URL('./manifest.ts', import.meta.url), 'utf8');
  const licences = readFileSync(new URL('./LICENSES.md', import.meta.url), 'utf8');
  for (const id of ['com.mpcDiy.shimmerReverb', 'com.mpcDiy.tapeDelay']) {
    assert.ok(manifest.includes(`id: '${id}'`), `${id} in manifest`);
    assert.ok(licences.includes(id), `${id} in LICENSES.md`);
  }
});
