import test from 'node:test';
import assert from 'node:assert/strict';
import { createPattern } from '../engine/polyseq/types';
import {
  isGenerative, snapToPatternKey, toggleInterval, withBound, withDeletedScale, withGenerative, withSavedScale,
} from './polySeqUi';

test('generative defaults on, false freezes, resume removes key', () => {
    const p = createPattern();
    assert.equal(isGenerative(p), true);
    const f = withGenerative(p, false);
    assert.equal(isGenerative(f), false);
    assert.equal('generative' in withGenerative(f, true), false);
});
test('save and delete custom scale', () => {
    const p = withSavedScale(createPattern(), ' X ', [0, 4, 7, 15]);
    assert.deepEqual(p.customScales?.[0].intervals, [0, 3, 4, 7]);
    assert.equal(p.key?.scaleId, p.customScales?.[0].id);
    const d = withDeletedScale(p, p.customScales![0].id);
    assert.deepEqual(d.customScales, []);
    assert.equal(d.key?.scaleId, 'chromatic');
});
test('snaps to key and keeps root on', () => {
    const p = createPattern({ key: { root: 0, scaleId: 'major' } });
    assert.equal(snapToPatternKey(p, 61), 60);
    assert.deepEqual(toggleInterval([0, 4], 0), [0, 4]);
    assert.deepEqual(toggleInterval([0, 4], 4), [0]);
});
test('bounds never cross', () => {
    const e = withBound(undefined, 'ratchets', 'min', 7);
    assert.deepEqual(e.bounds.ratchets, { min: 7, max: 7 });
    assert.deepEqual(withBound(e, 'ratchets', 'max', 2).bounds.ratchets, { min: 2, max: 2 });
    assert.equal(withBound(undefined, 'velocity', 'min', -5).bounds.velocity.min, 0.01);
});
