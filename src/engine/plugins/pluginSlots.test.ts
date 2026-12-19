import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SLOTS_PER_CHAIN,
  PAD_FX_MIGRATED_SLOT_ID,
  addSlot,
  extractLegacyPadFxState,
  getChain,
  isLegacySinglePadFxChain,
  migratePadFxToChain,
  moveSlot,
  readBuiltinParamsFromState,
  removeSlot,
  sanitizeChains,
  setSlotBypass,
  setSlotMix,
  setSlotState,
  targetKey,
  type ChainTarget,
  type PluginChains,
  type SlotInput,
} from './pluginSlots';

const MASTER: ChainTarget = { type: 'master' };
const T1: ChainTarget = { type: 'track', trackId: 't1' };
const fx = (pluginId: string, extra: Partial<SlotInput> = {}): SlotInput => ({
  kind: 'fx', source: 'builtin', pluginId, ...extra,
});

function build(target: ChainTarget, n: number): PluginChains {
  let c: PluginChains = {};
  for (let i = 0; i < n; i++) c = addSlot(c, target, fx(`p${i}`)).chains;
  return c;
}
const ids = (c: PluginChains, t: ChainTarget) => getChain(c, t).map((s) => s.pluginId);

test('targetKey', () => {
  assert.equal(targetKey(MASTER), 'master');
  assert.equal(targetKey(T1), 'track:t1');
});

test('addSlot defaults and unique ids', () => {
  let c: PluginChains = {};
  const a = addSlot(c, T1, fx('x'));
  assert.ok(a.ok);
  c = a.chains;
  const b = addSlot(c, T1, fx('x'));
  const chain = getChain(b.chains, T1);
  assert.equal(chain.length, 2);
  assert.notEqual(chain[0].id, chain[1].id);
  assert.equal(chain[0].bypass, false);
  assert.equal(chain[0].mix, 1);
  assert.equal(chain[0].state, null);
});

test('addSlot rejects duplicate supplied id by regenerating', () => {
  let c = addSlot({}, MASTER, fx('a', { id: 'same' })).chains;
  c = addSlot(c, MASTER, fx('b', { id: 'same' })).chains;
  const [s1, s2] = getChain(c, MASTER);
  assert.equal(s1.id, 'same');
  assert.notEqual(s2.id, 'same');
});

test('addSlot enforces MAX_SLOTS_PER_CHAIN', () => {
  const c = build(MASTER, MAX_SLOTS_PER_CHAIN);
  assert.equal(getChain(c, MASTER).length, 4);
  const r = addSlot(c, MASTER, fx('extra'));
  assert.equal(r.ok, false);
  assert.ok(r.reason);
  assert.equal(r.chains, c);
  // other target unaffected
  assert.ok(addSlot(c, T1, fx('ok')).ok);
});

test('addSlot clamps mix', () => {
  const c = addSlot({}, MASTER, fx('a', { mix: 5 })).chains;
  assert.equal(getChain(c, MASTER)[0].mix, 1);
  const d = addSlot({}, MASTER, fx('a', { mix: -2 })).chains;
  assert.equal(getChain(d, MASTER)[0].mix, 0);
});

test('removeSlot', () => {
  const c = build(T1, 3);
  const id = getChain(c, T1)[1].id;
  const r = removeSlot(c, T1, id);
  assert.deepEqual(ids(r, T1), ['p0', 'p2']);
  assert.equal(removeSlot(c, T1, 'nope'), c);
  let e = r;
  for (const s of getChain(r, T1)) e = removeSlot(e, T1, s.id);
  assert.equal(Object.keys(e).length, 0);
});

test('moveSlot reorders', () => {
  const c = build(MASTER, 4);
  assert.deepEqual(ids(moveSlot(c, MASTER, 0, 3), MASTER), ['p1', 'p2', 'p3', 'p0']);
  assert.deepEqual(ids(moveSlot(c, MASTER, 3, 0), MASTER), ['p3', 'p0', 'p1', 'p2']);
  assert.deepEqual(ids(moveSlot(c, MASTER, 1, 2), MASTER), ['p0', 'p2', 'p1', 'p3']);
});

test('moveSlot invalid/no-op returns same reference', () => {
  const c = build(MASTER, 3);
  assert.equal(moveSlot(c, MASTER, 1, 1), c);
  assert.equal(moveSlot(c, MASTER, -1, 1), c);
  assert.equal(moveSlot(c, MASTER, 0, 3), c);
  assert.equal(moveSlot(c, MASTER, 0.5, 1), c);
  assert.equal(moveSlot(c, MASTER, NaN, 1), c);
  assert.equal(moveSlot(c, T1, 0, 1), c);
});

test('bypass / mix / state setters', () => {
  let c = build(T1, 2);
  const id = getChain(c, T1)[1].id;
  c = setSlotBypass(c, T1, id, true);
  assert.equal(getChain(c, T1)[1].bypass, true);
  assert.equal(getChain(c, T1)[0].bypass, false);
  c = setSlotMix(c, T1, id, 0.25);
  assert.equal(getChain(c, T1)[1].mix, 0.25);
  assert.equal(getChain(setSlotMix(c, T1, id, 9), T1)[1].mix, 1);
  assert.equal(getChain(setSlotMix(c, T1, id, -9), T1)[1].mix, 0);
  assert.equal(getChain(setSlotMix(c, T1, id, NaN), T1)[1].mix, 1);
  c = setSlotState(c, T1, id, { a: [1, 2] });
  assert.deepEqual(getChain(c, T1)[1].state, { a: [1, 2] });
  assert.equal(setSlotBypass(c, T1, 'missing', true), c);
  assert.equal(setSlotMix(c, T1, 'missing', 0.5), c);
  assert.equal(setSlotState(c, T1, 'missing', 1), c);
});

test('getChain on empty / unknown / hostile target', () => {
  assert.deepEqual(getChain({}, MASTER), []);
  assert.deepEqual(getChain({}, { type: 'track', trackId: '__proto__' }), []);
});

test('immutability: inputs are never mutated', () => {
  const c0 = build(MASTER, 3);
  const snapshot = JSON.stringify(c0);
  const frozen = Object.freeze(
    Object.fromEntries(Object.entries(c0).map(([k, v]) => [k, Object.freeze(v.map((s) => Object.freeze({ ...s })))])),
  ) as PluginChains;
  const id = getChain(frozen, MASTER)[0].id;
  addSlot(frozen, MASTER, fx('z'));
  addSlot(frozen, T1, fx('z'));
  removeSlot(frozen, MASTER, id);
  moveSlot(frozen, MASTER, 0, 2);
  setSlotBypass(frozen, MASTER, id, true);
  setSlotMix(frozen, MASTER, id, 0.1);
  setSlotState(frozen, MASTER, id, { x: 1 });
  assert.equal(JSON.stringify(c0), snapshot);
  const next = setSlotMix(c0, MASTER, id, 0.1);
  assert.notEqual(next, c0);
  assert.notEqual(getChain(next, MASTER), getChain(c0, MASTER));
  assert.equal(getChain(next, MASTER)[1], getChain(c0, MASTER)[1]); // untouched slots shared
});

test('sanitizeChains: garbage input never throws', () => {
  for (const g of [null, undefined, 5, 'x', [], [1], true, () => 1, Symbol('s'), { a: 1 }, { master: 'x' }, { master: [null, 1, 'a', [], {}] }]) {
    const r = sanitizeChains(g);
    assert.deepEqual(Object.keys(r), []);
  }
});

test('sanitizeChains: valid roundtrip', () => {
  const c = build(MASTER, 2);
  const withT = addSlot(c, T1, { kind: 'instrument', source: 'wam', pluginId: 'w', state: { p: 1 }, mix: 0.3, bypass: true }).chains;
  const r = sanitizeChains(JSON.parse(JSON.stringify(withT)));
  assert.deepEqual(JSON.parse(JSON.stringify(r)), JSON.parse(JSON.stringify(withT)));
});

test('sanitizeChains: drops invalid slots and keys', () => {
  const r = sanitizeChains({
    master: [
      { id: 'a', kind: 'fx', source: 'builtin', pluginId: 'ok' },
      { id: 'b', kind: 'bogus', source: 'builtin', pluginId: 'x' },
      { id: 'c', kind: 'fx', source: 'remote', pluginId: 'x' },
      { id: 'd', kind: 'fx', source: 'wam', pluginId: '' },
      { id: 'e', kind: 'fx', source: 'wam', pluginId: 42 },
    ],
    'track:t9': [],
    'track:': [{ kind: 'fx', source: 'wam', pluginId: 'x' }],
    weird: [{ kind: 'fx', source: 'wam', pluginId: 'x' }],
    'track:t2': 'notarray',
  });
  assert.deepEqual(Object.keys(r), ['master']);
  assert.equal(r.master.length, 1);
  assert.equal(r.master[0].pluginId, 'ok');
});

test('sanitizeChains: clamps mix, defaults, fixes ids', () => {
  const r = sanitizeChains({
    master: [
      { id: 'a', kind: 'fx', source: 'builtin', pluginId: 'p', mix: 7, bypass: 'yes' },
      { id: 'a', kind: 'fx', source: 'builtin', pluginId: 'p', mix: -1 },
      { kind: 'fx', source: 'builtin', pluginId: 'p', mix: 'abc' },
      { kind: 'fx', source: 'builtin', pluginId: 'p' },
    ],
  });
  const m = r.master;
  assert.deepEqual(m.map((s) => s.mix), [1, 0, 1, 1]);
  assert.equal(m[0].bypass, false);
  assert.equal(new Set(m.map((s) => s.id)).size, 4);
});

test('sanitizeChains: truncates to MAX_SLOTS_PER_CHAIN', () => {
  const slots = Array.from({ length: 10 }, (_, i) => ({ kind: 'fx', source: 'builtin', pluginId: `p${i}` }));
  const r = sanitizeChains({ master: slots });
  assert.equal(r.master.length, MAX_SLOTS_PER_CHAIN);
  assert.deepEqual(r.master.map((s) => s.pluginId), ['p0', 'p1', 'p2', 'p3']);
});

test('sanitizeChains: state size limit 256KB', () => {
  const small = { blob: 'x'.repeat(200 * 1024) };
  const big = { blob: 'x'.repeat(300 * 1024) };
  const r = sanitizeChains({
    master: [
      { kind: 'fx', source: 'wam', pluginId: 'a', state: small },
      { kind: 'fx', source: 'wam', pluginId: 'b', state: big },
    ],
  });
  assert.equal(r.master.length, 2);
  assert.deepEqual(r.master[0].state, small);
  assert.equal(r.master[1].state, null);
});

test('sanitizeChains: unserialisable state (cycle, bigint) is dropped', () => {
  const cyc: Record<string, unknown> = {};
  cyc.self = cyc;
  const r = sanitizeChains({
    master: [
      { kind: 'fx', source: 'wam', pluginId: 'a', state: cyc },
      { kind: 'fx', source: 'wam', pluginId: 'b', state: 10n },
    ],
  });
  assert.equal(r.master.length, 2);
  assert.equal(r.master[0].state, null);
  assert.equal(r.master[1].state, null);
});

test('sanitizeChains: prototype pollution keys ignored', () => {
  const raw = JSON.parse(
    '{"__proto__":[{"kind":"fx","source":"builtin","pluginId":"x"}],' +
    '"constructor":[{"kind":"fx","source":"builtin","pluginId":"x"}],' +
    '"track:__proto__":[{"kind":"fx","source":"builtin","pluginId":"x"}],' +
    '"master":[{"kind":"fx","source":"wam","pluginId":"p","state":{"__proto__":{"polluted":true},"constructor":1,"ok":2}}]}',
  );
  const r = sanitizeChains(raw);
  assert.deepEqual(Object.keys(r), ['master']);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(Object.getPrototypeOf(r), null);
  const st = r.master[0].state as Record<string, unknown>;
  assert.equal(st.ok, 2);
  assert.equal(Object.prototype.hasOwnProperty.call(st, 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(st, '__proto__'), false);
  assert.equal(st.polluted, undefined);
});

test('sanitizeChains: hostile getters / proxies do not throw', () => {
  const evil = new Proxy({}, { ownKeys() { throw new Error('boom'); } });
  assert.deepEqual(Object.keys(sanitizeChains(evil)), []);
  const slot = { kind: 'fx', source: 'builtin', pluginId: 'p' };
  Object.defineProperty(slot, 'mix', { get() { throw new Error('x'); }, enumerable: true });
  assert.doesNotThrow(() => sanitizeChains({ master: [slot] }));
});

test('pad target key and sanitization', () => {
  const PAD: ChainTarget = { type: 'pad' };
  assert.equal(targetKey(PAD), 'pad');
  const r = sanitizeChains({
    pad: [{ kind: 'fx', source: 'builtin', pluginId: 'builtin-bitbratz', state: { params: { bits: 0.4 } } }],
  });
  assert.equal(r.pad.length, 1);
  assert.equal(r.pad[0].pluginId, 'builtin-bitbratz');
  assert.deepEqual(readBuiltinParamsFromState(r.pad[0].state), { bits: 0.4 });
});

test('migratePadFxToChain, isLegacySinglePadFxChain, and extractLegacyPadFxState round-trip', () => {
  const legacy = { pluginId: 'builtin-genloss', bypass: true, params: { wow: 0.6, model: 3 } };
  const migrated = migratePadFxToChain(legacy);
  assert.equal(migrated.length, 1);
  assert.equal(migrated[0].id, PAD_FX_MIGRATED_SLOT_ID);
  assert.equal(migrated[0].pluginId, 'builtin-genloss');
  assert.equal(migrated[0].bypass, true);
  assert.equal(migrated[0].mix, 1);
  assert.equal(isLegacySinglePadFxChain(migrated), true);
  assert.deepEqual(extractLegacyPadFxState(migrated), legacy);

  // Partial mix or second plugin exits legacy single-slot fast path
  assert.equal(isLegacySinglePadFxChain([{ ...migrated[0], mix: 0.5 }]), false);
  const withWam = [
    migrated[0],
    { id: 'w1', kind: 'fx' as const, source: 'wam' as const, pluginId: 'com.sequencerParty.simpleDelay', bypass: false, mix: 1, state: null },
  ];
  assert.equal(isLegacySinglePadFxChain(withWam), false);
  // Existing pad chain takes priority and applies idMap for community plugins
  const remapped = migratePadFxToChain(
    null,
    [{ ...migrated[0], pluginId: 'old-comm' }],
    new Map([['old-comm', 'new-comm']]),
  );
  assert.equal(remapped[0].pluginId, 'new-comm');
});

