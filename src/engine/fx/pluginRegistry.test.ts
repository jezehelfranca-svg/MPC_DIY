import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BITBRATZ_PLUGIN,
  BUILTIN_FX_PLUGINS,
  GENLOSS_PLUGIN,
  computeSourceHash,
  ensureWorkletModule,
  getPluginDefaultParams,
  mapKnobCcToPluginParam,
  normalizedToParamValue,
  registerCommunityPluginFromSource,
  rewriteProcessorRegistration,
} from './pluginRegistry';
import { MAX_FX_PLUGIN_SOURCE_BYTES } from './types';

const COMMUNITY_SRC = `/** @author Test Author */
class Fuzz extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'gain', defaultValue: 0.5, minValue: 0, maxValue: 2 },
      { name: 'tone', defaultValue: 1000, minValue: 100, maxValue: 8000 },
      { name: "mix", defaultValue: 1, minValue: 0, maxValue: 1 },
    ];
  }
  process() { return true; }
}
registerProcessor('fuzz-box', Fuzz);
`;

test('computeSourceHash is deterministic, short hex, and content-sensitive', () => {
  assert.equal(computeSourceHash('abc'), computeSourceHash('abc'));
  assert.match(computeSourceHash('abc'), /^[0-9a-f]{8}$/);
  assert.notEqual(computeSourceHash('abc'), computeSourceHash('abd'));
});

test('rewriteProcessorRegistration appends the hash suffix for single and double quotes', () => {
  const single = rewriteProcessorRegistration(`registerProcessor('foo', Foo);`, 'abc123');
  assert.ok(single.ok);
  assert.equal(single.processorName, 'foo__abc123');
  assert.equal(single.code, `registerProcessor('foo__abc123', Foo);`);

  const dbl = rewriteProcessorRegistration(`registerProcessor( "bar" , Bar);`, 'abc123');
  assert.ok(dbl.ok);
  assert.equal(dbl.processorName, 'bar__abc123');
  assert.ok(dbl.code.includes('"bar__abc123"'));
});

test('rewriteProcessorRegistration: edited sources get distinct processor names', () => {
  const a = `registerProcessor('same', A); // v1`;
  const b = `registerProcessor('same', A); // v2`;
  const ra = rewriteProcessorRegistration(a, computeSourceHash(a));
  const rb = rewriteProcessorRegistration(b, computeSourceHash(b));
  assert.ok(ra.ok && rb.ok);
  assert.notEqual(ra.processorName, rb.processorName);
});

test('rewriteProcessorRegistration rejects missing registerProcessor, empty, and oversized sources', () => {
  const missing = rewriteProcessorRegistration('class X {}', 'h');
  assert.equal(missing.ok, false);
  assert.match(missing.ok ? '' : missing.reason, /registerProcessor/);

  assert.equal(rewriteProcessorRegistration('   ', 'h').ok, false);

  const big = `registerProcessor('x', X);${' '.repeat(MAX_FX_PLUGIN_SOURCE_BYTES)}`;
  const tooBig = rewriteProcessorRegistration(big, 'h');
  assert.equal(tooBig.ok, false);
  assert.match(tooBig.ok ? '' : tooBig.reason, /512 KB/);
});

test('registerCommunityPluginFromSource extracts descriptors into a complete plugin', () => {
  const res = registerCommunityPluginFromSource('Fuzz Box.js', COMMUNITY_SRC);
  assert.ok(res.ok);
  const { plugin } = res;
  assert.match(plugin.processorName, /^fuzz-box__[0-9a-f]{8}$/);
  assert.ok(plugin.sourceCode.includes(plugin.processorName));
  assert.equal(plugin.author, 'Test Author');
  assert.equal(plugin.bypass, false);
  assert.deepEqual(plugin.primaryParams.map((p) => p.id), ['gain', 'tone', 'mix']);
  assert.equal(plugin.primaryParams[1].min, 100);
  assert.equal(plugin.primaryParams[1].max, 8000);
  assert.equal(plugin.primaryParams[1].defaultValue, 1000);
  // Only 3 declared params: shift slots are inert placeholders.
  assert.ok(plugin.shiftParams.every((p) => p.id.startsWith('__unused')));
  // Deterministic id for identical input; different for edited source.
  const again = registerCommunityPluginFromSource('Fuzz Box.js', COMMUNITY_SRC);
  assert.ok(again.ok && again.plugin.id === plugin.id);
  const edited = registerCommunityPluginFromSource('Fuzz Box.js', `${COMMUNITY_SRC}\n// edit`);
  assert.ok(edited.ok && edited.plugin.id !== plugin.id);
});

test('registerCommunityPluginFromSource falls back to six generic slots without descriptors', () => {
  const res = registerCommunityPluginFromSource('plain.js', `registerProcessor('plain', P);`);
  assert.ok(res.ok);
  assert.deepEqual(
    [...res.plugin.primaryParams, ...res.plugin.shiftParams].map((p) => p.id),
    ['param1', 'param2', 'param3', 'param4', 'param5', 'param6']
  );
});

test('registerCommunityPluginFromSource caps descriptors at six and rejects invalid sources', () => {
  const many = Array.from({ length: 9 }, (_, i) => `{ name: 'p${i}', defaultValue: 0, minValue: 0, maxValue: 1 }`).join(',');
  const src = `class M extends AudioWorkletProcessor { static get parameterDescriptors() { return [${many}]; } }
registerProcessor('many', M);`;
  const res = registerCommunityPluginFromSource('many.js', src);
  assert.ok(res.ok);
  assert.equal(res.plugin.shiftParams[2].id, 'p5');

  assert.equal(registerCommunityPluginFromSource('bad.js', 'console.log(1)').ok, false);
});

test('built-in plugins are well-formed and self-register their processor name', () => {
  assert.deepEqual(BUILTIN_FX_PLUGINS.map((p) => p.id), [BITBRATZ_PLUGIN.id, GENLOSS_PLUGIN.id]);
  for (const plugin of BUILTIN_FX_PLUGINS) {
    assert.equal(plugin.builtIn, true);
    assert.ok(plugin.sourceCode.includes(`registerProcessor("${plugin.processorName}"`));
    const defaults = getPluginDefaultParams(plugin);
    assert.equal(Object.keys(defaults).length, 6);
  }
});

test('mapKnobCcToPluginParam: K1-K3 primary, shift-held K1-K3 shift', () => {
  const p = BITBRATZ_PLUGIN;
  for (let k = 0; k < 3; k++) {
    const t = mapKnobCcToPluginParam(p, k, false, 1);
    assert.ok(t && t.kind === 'param');
    assert.equal(t.paramId, p.primaryParams[k].id);
    const s = mapKnobCcToPluginParam(p, k, true, 1);
    assert.ok(s && s.kind === 'param');
    assert.equal(s.paramId, p.shiftParams[k].id);
  }
});

test('mapKnobCcToPluginParam: K4-K6 hit shift params directly regardless of Shift', () => {
  const p = GENLOSS_PLUGIN;
  for (let k = 3; k < 6; k++) {
    for (const shift of [false, true]) {
      const t = mapKnobCcToPluginParam(p, k, shift, 0.5);
      assert.ok(t && t.kind === 'param');
      assert.equal(t.paramId, p.shiftParams[k - 3].id);
    }
  }
});

test('mapKnobCcToPluginParam: K7 prefers mix/volume, else primary 3; K8 toggles bypass at 0.5', () => {
  const mix = mapKnobCcToPluginParam(BITBRATZ_PLUGIN, 6, false, 0.25);
  assert.ok(mix && mix.kind === 'param');
  assert.equal(mix.paramId, 'mix');
  assert.equal(mix.value, 0.25);

  const community = registerCommunityPluginFromSource('plain.js', `registerProcessor('plain', P);`);
  assert.ok(community.ok);
  const fallback = mapKnobCcToPluginParam(community.plugin, 6, false, 1);
  assert.ok(fallback && fallback.kind === 'param');
  assert.equal(fallback.paramId, community.plugin.primaryParams[2].id);

  const vol = registerCommunityPluginFromSource(
    'vol.js',
    `class V extends AudioWorkletProcessor { static get parameterDescriptors() { return [{ name: 'volume', defaultValue: 1, minValue: 0, maxValue: 2 }]; } }
registerProcessor('vol', V);`
  );
  assert.ok(vol.ok);
  const volT = mapKnobCcToPluginParam(vol.plugin, 6, false, 0.5);
  assert.ok(volT && volT.kind === 'param');
  assert.equal(volT.paramId, 'volume');
  assert.equal(volT.value, 1);

  assert.deepEqual(mapKnobCcToPluginParam(BITBRATZ_PLUGIN, 7, false, 0.49), { kind: 'bypass', bypass: false });
  assert.deepEqual(mapKnobCcToPluginParam(BITBRATZ_PLUGIN, 7, false, 0.5), { kind: 'bypass', bypass: true });
  assert.deepEqual(mapKnobCcToPluginParam(BITBRATZ_PLUGIN, 7, true, 1), { kind: 'bypass', bypass: true });
});

test('mapKnobCcToPluginParam: out-of-range knobs return null; values scale and snap to step', () => {
  assert.equal(mapKnobCcToPluginParam(BITBRATZ_PLUGIN, -1, false, 0.5), null);
  assert.equal(mapKnobCcToPluginParam(BITBRATZ_PLUGIN, 8, false, 0.5), null);
  // BitBratz primaryParams: [0] smpRate, [1] bits, [2] mix — all 0..1, step 0.01
  assert.deepEqual(BITBRATZ_PLUGIN.primaryParams.map((d) => d.id), ['smpRate', 'bits', 'mix']);
  for (const d of BITBRATZ_PLUGIN.primaryParams) {
    assert.equal(d.min, 0);
    assert.equal(d.max, 1);
  }
  assert.equal(normalizedToParamValue(BITBRATZ_PLUGIN.primaryParams[0], 0), 0);
  assert.equal(normalizedToParamValue(BITBRATZ_PLUGIN.primaryParams[0], 1), 1);
  assert.equal(normalizedToParamValue(BITBRATZ_PLUGIN.primaryParams[1], 0.37), 0.37); // snaps to 0.01 step
  assert.equal(normalizedToParamValue(BITBRATZ_PLUGIN.primaryParams[2], 2), 1); // clamped
  assert.equal(normalizedToParamValue(BITBRATZ_PLUGIN.primaryParams[2], -1), 0); // clamped
  // GenLoss shiftParams[2] = model: 0..11, integer step 1
  const model = GENLOSS_PLUGIN.shiftParams[2];
  assert.equal(model.id, 'model');
  assert.equal(model.min, 0);
  assert.equal(model.max, 11);
  assert.equal(model.step, 1);
  assert.equal(normalizedToParamValue(model, 0), 0);
  assert.equal(normalizedToParamValue(model, 1), 11);
  assert.equal(Number.isInteger(normalizedToParamValue(model, 0.37)), true);
  assert.equal(normalizedToParamValue(model, 2), 11); // clamped
});

test('ensureWorkletModule caches per context, revokes the blob URL, and evicts failures', async () => {
  const g = globalThis as unknown as { URL: typeof URL };
  const origCreate = g.URL.createObjectURL;
  const origRevoke = g.URL.revokeObjectURL;
  let created = 0;
  const revoked: string[] = [];
  g.URL.createObjectURL = () => `blob:test-${++created}`;
  g.URL.revokeObjectURL = (u: string) => void revoked.push(u);
  try {
    const added: string[] = [];
    let fail = true;
    const ctx = {
      audioWorklet: {
        addModule: async (url: string) => {
          added.push(url);
          if (fail) throw new Error('boom');
        },
      },
    } as unknown as BaseAudioContext;

    await assert.rejects(ensureWorkletModule(ctx, 'k', 'src'), /boom/);
    assert.deepEqual(revoked, ['blob:test-1']); // revoked even on failure
    await new Promise((r) => setTimeout(r, 0)); // let the eviction handler run

    fail = false;
    await ensureWorkletModule(ctx, 'k', 'src'); // retried after eviction
    await ensureWorkletModule(ctx, 'k', 'src'); // cached
    assert.equal(added.length, 2);

    const otherCtx = { audioWorklet: { addModule: async () => {} } } as unknown as BaseAudioContext;
    await ensureWorkletModule(otherCtx, 'k', 'src'); // separate cache per context
    assert.equal(created, 3);

    const noWorklet = {} as unknown as BaseAudioContext;
    await assert.rejects(ensureWorkletModule(noWorklet, 'k', 'src'), /not available/);
  } finally {
    g.URL.createObjectURL = origCreate;
    g.URL.revokeObjectURL = origRevoke;
  }
});
