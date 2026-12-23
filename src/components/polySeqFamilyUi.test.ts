import test from 'node:test';
import assert from 'node:assert/strict';
import { keyLabel, targetStatus } from './polySeqFamilyUi';
import { addFamily, createBank, setPlayTarget } from '../engine/polyseq/bank';
import { createPattern } from '../engine/polyseq/types';

test('keyLabel default and custom key', () => {
  assert.match(keyLabel(createPattern({ name: 'x', lanes: [] })), /^C /);
  const p = createPattern({ name: 'x', lanes: [], key: { root: 2, scaleId: 'dorian' } });
  assert.match(keyLabel(p), /^D /);
});

test('targetStatus flags background edit', () => {
  let b = createBank();
  assert.equal(targetStatus(b), 'Editing A · Playing A');
  b = addFamily(b);
  assert.equal(targetStatus(b), 'Editing B · Playing A (background edit)');
  b = setPlayTarget(b, b.editId);
  assert.equal(targetStatus(b), 'Editing B · Playing B');
});
