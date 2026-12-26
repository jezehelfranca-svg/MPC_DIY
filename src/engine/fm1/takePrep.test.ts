import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareTakeChannels } from './fm1Catalog';

test('prepareTakeChannels trims leading silence and normalizes', () => {
  const sr = 1000;
  const c = new Float32Array(5000);
  for (let i = 3000; i < 3200; i++) c[i] = 0.2;
  const out = prepareTakeChannels([c, c], sr)!;
  assert.ok(out[0].length < 600, `trimmed length ${out[0].length}`);
  assert.ok(Math.abs(Math.max(...out[0]) - 0.9) < 1e-5);
  assert.equal(out.length, 2);
});

test('prepareTakeChannels returns null for silence and caps the boost', () => {
  assert.equal(prepareTakeChannels([new Float32Array(100)], 1000), null);
  const quiet = new Float32Array(100).fill(0.01);
  const out = prepareTakeChannels([quiet], 1000)!;
  assert.ok(Math.abs(out[0][50] - 0.08) < 1e-6);
});
