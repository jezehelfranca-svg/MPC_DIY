import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWamParamDescriptors,
  mapKnobToParamList,
  mapKnobToSlotTarget,
  paramValueToNorm,
  scaleNormToParam,
} from './knobMapping';

test('buildWamParamDescriptors extracts up to 8 params in order with safe bounds', () => {
  const info: Record<string, unknown> = {
    delayTime: { label: 'Time', minValue: 0, maxValue: 2, defaultValue: 0.5, units: 's' },
    feedback: { minValue: 0, maxValue: 0.95, defaultValue: 0.35 },
    enabled: { type: 'boolean', minValue: 0, maxValue: 1, defaultValue: 1 },
    mode: { minValue: 0, maxValue: 2, defaultValue: 0, choices: ['Tape', 'Digital', 'Ping'] },
    badNull: null,
    p5: { minValue: 10, maxValue: 10, defaultValue: 99 }, // degenerate range -> max=min+1, def clamped
    p6: { minValue: 0, maxValue: 1, defaultValue: 0.2 },
    p7: { minValue: 0, maxValue: 1, defaultValue: 0.3 },
    p8: { minValue: 0, maxValue: 1, defaultValue: 0.4 },
    p9: { minValue: 0, maxValue: 1, defaultValue: 0.5 }, // beyond K8 -> ignored
  };
  const desc = buildWamParamDescriptors(info);
  assert.equal(desc.length, 8);
  assert.equal(desc[0].id, 'delayTime');
  assert.equal(desc[0].label, 'Time');
  assert.equal(desc[0].unit, 's');
  assert.equal(desc[1].label, 'Feedback');
  assert.equal(desc[2].step, 1);
  assert.deepEqual(desc[3].valueLabels, ['Tape', 'Digital', 'Ping']);
  assert.equal(desc[4].id, 'p5');
  assert.equal(desc[4].max, 11);
  assert.equal(desc[4].defaultValue, 11);
  assert.equal(desc.some((d) => d.id === 'p9'), false);
});

test('scaleNormToParam and paramValueToNorm clamp and snap to step', () => {
  const cont = { id: 'mix', label: 'Mix', min: 0, max: 2, defaultValue: 1 };
  assert.equal(scaleNormToParam(cont, -0.5), 0);
  assert.equal(scaleNormToParam(cont, 0.5), 1);
  assert.equal(scaleNormToParam(cont, 1.5), 2);
  assert.equal(scaleNormToParam(cont, Number.NaN), 0);
  assert.equal(paramValueToNorm(cont, 1), 0.5);
  assert.equal(paramValueToNorm(cont, 5), 1);

  const disc = { id: 'model', label: 'Model', min: 0, max: 3, defaultValue: 0, step: 1, valueLabels: ['A', 'B', 'C', 'D'] };
  assert.equal(scaleNormToParam(disc, 0.49), 1);
  assert.equal(scaleNormToParam(disc, 0.85), 3);
});

test('mapKnobToParamList maps K1..K8 (0..7) and rejects out-of-range indices', () => {
  const desc = buildWamParamDescriptors({
    a: { minValue: 0, maxValue: 10, defaultValue: 0 },
    b: { minValue: -1, maxValue: 1, defaultValue: 0 },
  });
  const k1 = mapKnobToParamList(desc, 0, 0.5);
  assert.equal(k1?.paramId, 'a');
  assert.equal(k1?.value, 5);
  const k2 = mapKnobToParamList(desc, 1, 1);
  assert.equal(k2?.paramId, 'b');
  assert.equal(k2?.value, 1);
  assert.equal(mapKnobToParamList(desc, 2, 0.5), null);
  assert.equal(mapKnobToParamList(desc, -1, 0.5), null);
  assert.equal(mapKnobToParamList(desc, 8, 0.5), null);
});

function makeDesc(count: number) {
  const info: Record<string, unknown> = {};
  for (let i = 0; i < count; i++) {
    info[`p${i + 1}`] = { minValue: 0, maxValue: 10, defaultValue: 0 };
  }
  return buildWamParamDescriptors(info, count);
}

test('mapKnobToSlotTarget: 4-param plugin maps K1-K4 to params, K7 to bypass, K8 to mix', () => {
  const desc = makeDesc(4);
  for (let k = 0; k < 4; k++) {
    const t = mapKnobToSlotTarget(desc, k, 0.5);
    assert.equal(t?.kind, 'param');
    if (t?.kind === 'param') {
      assert.equal(t.paramId, `p${k + 1}`);
      assert.equal(t.value, 5);
    }
  }
  assert.equal(mapKnobToSlotTarget(desc, 4, 0.5), null);
  assert.equal(mapKnobToSlotTarget(desc, 5, 0.5), null);
  assert.deepEqual(mapKnobToSlotTarget(desc, 6, 0), { kind: 'bypass', bypass: false });
  assert.deepEqual(mapKnobToSlotTarget(desc, 6, 0.49), { kind: 'bypass', bypass: false });
  assert.deepEqual(mapKnobToSlotTarget(desc, 6, 0.5), { kind: 'bypass', bypass: true });
  assert.deepEqual(mapKnobToSlotTarget(desc, 6, 1), { kind: 'bypass', bypass: true });
  assert.deepEqual(mapKnobToSlotTarget(desc, 7, 0.25), { kind: 'mix', mix: 0.25 });
  assert.deepEqual(mapKnobToSlotTarget(desc, 7, -0.5), { kind: 'mix', mix: 0 });
  assert.deepEqual(mapKnobToSlotTarget(desc, 7, 1.5), { kind: 'mix', mix: 1 });
  assert.deepEqual(mapKnobToSlotTarget(desc, 7, Number.NaN), { kind: 'mix', mix: 0 });
});

test('mapKnobToSlotTarget: 7-param plugin keeps K7 as param 7 and only K8 as mix', () => {
  const desc = makeDesc(7);
  const k7 = mapKnobToSlotTarget(desc, 6, 0.8);
  assert.equal(k7?.kind, 'param');
  if (k7?.kind === 'param') {
    assert.equal(k7.paramId, 'p7');
    assert.equal(k7.value, 8);
  }
  assert.deepEqual(mapKnobToSlotTarget(desc, 7, 0.6), { kind: 'mix', mix: 0.6 });
});

test('mapKnobToSlotTarget: 8+ param plugin uses K1-K8 for params with no spare fallback', () => {
  const desc = makeDesc(10);
  for (let k = 0; k < 8; k++) {
    const t = mapKnobToSlotTarget(desc, k, 0.3);
    assert.equal(t?.kind, 'param');
    if (t?.kind === 'param') {
      assert.equal(t.paramId, `p${k + 1}`);
      assert.equal(t.value, 3);
    }
  }
  assert.equal(mapKnobToSlotTarget(desc, -1, 0.5), null);
  assert.equal(mapKnobToSlotTarget(desc, 8, 0.5), null);
  assert.equal(mapKnobToSlotTarget(desc, Number.NaN, 0.5), null);
});

test('mapKnobToSlotTarget: 0-param and 6-param plugins still expose K7 bypass and K8 mix', () => {
  assert.equal(mapKnobToSlotTarget([], 0, 0.5), null);
  assert.equal(mapKnobToSlotTarget([], 5, 0.5), null);
  assert.deepEqual(mapKnobToSlotTarget([], 6, 0.5), { kind: 'bypass', bypass: true });
  assert.deepEqual(mapKnobToSlotTarget([], 7, 0.4), { kind: 'mix', mix: 0.4 });

  const desc6 = makeDesc(6);
  assert.equal(mapKnobToSlotTarget(desc6, 5, 0.2)?.kind, 'param');
  assert.deepEqual(mapKnobToSlotTarget(desc6, 6, 0.2), { kind: 'bypass', bypass: false });
  assert.deepEqual(mapKnobToSlotTarget(desc6, 7, 0.9), { kind: 'mix', mix: 0.9 });
});

