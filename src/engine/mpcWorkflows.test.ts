import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultPadConfigs, type SequencePattern } from './sequencerLogic';
import {
  copyPadConfig,
  countMutedPads,
  erasePadStepInSequence,
  erasePadTrackInSequence,
  getCountInBeats,
  isCountInAccentBeat,
  resetPadConfig,
  setBankPadsMuted,
  swapPadConfigs,
  togglePadMute,
  unmuteAllPads,
  type PadBanks,
} from './mpcWorkflows';

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object') {
    Object.values(obj as object).forEach(deepFreeze);
    Object.freeze(obj);
  }
  return obj;
}

function frozenBanks(): PadBanks {
  return deepFreeze(createDefaultPadConfigs());
}

function makeSeq(): SequencePattern {
  return {
    id: 'seq-test',
    name: 'Test',
    bpm: 92,
    swing: 50,
    stepsCount: 16,
    tracks: [
      {
        id: 't-kick',
        label: 'Kick',
        type: 'pad',
        padId: 'A01',
        color: 'rose',
        steps: [1, 0, 0, 0, 0.8, 0, 0, 0, 1, 0, 0, 0, 0.8, 0, 0, 0],
        stepTunes: [2, null, null, null, -3, null, null, null, null, null, null, null, null, null, null, null],
        stepCutoffs: [800, null, null, null, 1200, null, null, null, null, null, null, null, null, null, null, null],
        muted: false,
      },
      {
        id: 't-snare',
        label: 'Snare',
        type: 'pad',
        padId: 'A03',
        color: 'amber',
        steps: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
        muted: false,
      },
      {
        id: 't-kick-layer',
        label: 'Kick layer',
        type: 'pad',
        padId: 'A01',
        color: 'rose',
        steps: [0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        muted: false,
      },
      {
        id: 't-synth',
        label: 'Synth',
        type: 'synth',
        synthNote: 'C3',
        color: 'violet',
        steps: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        muted: false,
      },
    ],
  };
}

// ── copyPadConfig ───────────────────────────────────────────────────────────

test('copyPadConfig clones settings onto the target but keeps its identity', () => {
  const banks = frozenBanks();
  const next = copyPadConfig(banks, 'A01', 'A02');
  const src = banks.A[0];
  const tgt = next.A[1];
  assert.equal(tgt.id, 'A02');
  assert.equal(tgt.bank, 'A');
  assert.equal(tgt.index, 1);
  assert.equal(tgt.name, src.name);
  assert.equal(tgt.recipeId, src.recipeId);
  assert.equal(tgt.chokeGroup, src.chokeGroup);
  assert.equal(tgt.gain, src.gain);
  assert.equal(tgt.filterCutoff, src.filterCutoff);
  assert.equal(tgt.decay, src.decay);
  // Untouched pads share references with the input.
  assert.equal(next.A[0], banks.A[0]);
  assert.equal(next.B, banks.B);
  // Input unchanged.
  assert.equal(banks.A[1].id, 'A02');
  assert.equal(banks.A[1].name, createDefaultPadConfigs().A[1].name);
});

test('copyPadConfig works across banks and only touches the target bank', () => {
  const banks = frozenBanks();
  const next = copyPadConfig(banks, 'B03', 'D16');
  const tgt = next.D[15];
  assert.equal(tgt.id, 'D16');
  assert.equal(tgt.bank, 'D');
  assert.equal(tgt.index, 15);
  assert.equal(tgt.recipeId, banks.B[2].recipeId);
  assert.equal(tgt.name, banks.B[2].name);
  assert.equal(next.A, banks.A);
  assert.equal(next.B, banks.B);
  assert.equal(next.C, banks.C);
  assert.notEqual(next.D, banks.D);
});

test('copyPadConfig clears solo on the target so a soloed source does not silence the kit', () => {
  const base = createDefaultPadConfigs();
  base.A[0] = { ...base.A[0], solo: true, tune: 5 };
  const banks = deepFreeze(base);
  const next = copyPadConfig(banks, 'A01', 'C05');
  assert.equal(next.C[4].solo, false);
  assert.equal(next.C[4].tune, 5);
  assert.equal(next.A[0].solo, true);
});

test('copyPadConfig does not carry stale optional fields from the target', () => {
  const base = createDefaultPadConfigs();
  base.D[0] = { ...base.D[0], release: 0.3, chopSampleId: 'chop-1', hasCustomSample: true };
  const banks = deepFreeze(base);
  const next = copyPadConfig(banks, 'A01', 'D01');
  assert.equal(next.D[0].release, undefined);
  assert.equal(next.D[0].chopSampleId, undefined);
  assert.equal(next.D[0].hasCustomSample, undefined);
});

test('copyPadConfig is a no-op for the same pad or unknown ids', () => {
  const banks = frozenBanks();
  assert.equal(copyPadConfig(banks, 'A01', 'A01'), banks);
  assert.equal(copyPadConfig(banks, 'Z99', 'A01'), banks);
  assert.equal(copyPadConfig(banks, 'A01', 'Z99'), banks);
});

// ── swapPadConfigs ──────────────────────────────────────────────────────────

test('swapPadConfigs swaps settings within a bank and keeps identities', () => {
  const banks = frozenBanks();
  const next = swapPadConfigs(banks, 'A01', 'A03');
  assert.equal(next.A[0].id, 'A01');
  assert.equal(next.A[0].index, 0);
  assert.equal(next.A[0].recipeId, banks.A[2].recipeId);
  assert.equal(next.A[2].id, 'A03');
  assert.equal(next.A[2].index, 2);
  assert.equal(next.A[2].recipeId, banks.A[0].recipeId);
  assert.equal(next.A[2].chokeGroup, banks.A[0].chokeGroup);
  assert.equal(next.A[1], banks.A[1]);
  assert.equal(banks.A[0].recipeId, 'kick808');
});

test('swapPadConfigs works across banks', () => {
  const banks = frozenBanks();
  const next = swapPadConfigs(banks, 'A02', 'C10');
  assert.equal(next.A[1].id, 'A02');
  assert.equal(next.A[1].bank, 'A');
  assert.equal(next.A[1].name, banks.C[9].name);
  assert.equal(next.A[1].startNorm, banks.C[9].startNorm);
  assert.equal(next.C[9].id, 'C10');
  assert.equal(next.C[9].bank, 'C');
  assert.equal(next.C[9].index, 9);
  assert.equal(next.C[9].name, banks.A[1].name);
  assert.equal(next.B, banks.B);
  assert.equal(next.D, banks.D);
});

test('swapPadConfigs is a no-op for the same pad or unknown ids', () => {
  const banks = frozenBanks();
  assert.equal(swapPadConfigs(banks, 'A01', 'A01'), banks);
  assert.equal(swapPadConfigs(banks, 'A01', 'nope'), banks);
});

// ── resetPadConfig ──────────────────────────────────────────────────────────

test('resetPadConfig restores the factory default for that pad', () => {
  const edited = copyPadConfig(frozenBanks(), 'A01', 'B05');
  assert.notEqual(edited.B[4].name, createDefaultPadConfigs().B[4].name);
  const next = resetPadConfig(deepFreeze(edited), 'B05');
  assert.deepEqual(next.B[4], createDefaultPadConfigs().B[4]);
  assert.equal(next.A, edited.A);
  assert.equal(resetPadConfig(edited, 'X01'), edited);
});

// ── mute helpers ────────────────────────────────────────────────────────────

test('togglePadMute flips a single pad without mutating input', () => {
  const banks = frozenBanks();
  const muted = togglePadMute(banks, 'B07');
  assert.equal(muted.B[6].muted, true);
  assert.equal(banks.B[6].muted, false);
  assert.equal(countMutedPads(muted), 1);
  const back = togglePadMute(muted, 'B07');
  assert.equal(back.B[6].muted, false);
  assert.equal(togglePadMute(banks, '??'), banks);
});

test('setBankPadsMuted, unmuteAllPads and countMutedPads', () => {
  const banks = frozenBanks();
  const aMuted = setBankPadsMuted(banks, 'A', true);
  assert.equal(countMutedPads(aMuted), 16);
  assert.ok(aMuted.A.every((p) => p.muted));
  assert.equal(aMuted.B, banks.B);
  assert.equal(setBankPadsMuted(aMuted, 'A', true), aMuted);

  const plusOne = togglePadMute(aMuted, 'D01');
  assert.equal(countMutedPads(plusOne), 17);

  const cleared = unmuteAllPads(deepFreeze(plusOne));
  assert.equal(countMutedPads(cleared), 0);
  assert.equal(cleared.B, plusOne.B);
  assert.equal(unmuteAllPads(banks), banks);
  assert.equal(countMutedPads(banks), 0);
});

// ── sequence erase ──────────────────────────────────────────────────────────

test('erasePadStepInSequence clears the step and overrides on matching tracks only', () => {
  const seq = deepFreeze(makeSeq());
  const next = erasePadStepInSequence(seq, 'A01', 4);
  const [kick, snare, layer, synth] = next.tracks;
  assert.equal(kick.steps[4], 0);
  assert.equal(kick.steps[0], 1);
  assert.equal(kick.stepTunes?.[4], null);
  assert.equal(kick.stepTunes?.[0], 2);
  assert.equal(kick.stepCutoffs?.[4], null);
  assert.equal(kick.stepCutoffs?.[0], 800);
  assert.equal(layer.steps[4], 0);
  assert.equal(layer.stepTunes, undefined);
  // Other tracks untouched (same reference).
  assert.equal(snare, seq.tracks[1]);
  assert.equal(synth, seq.tracks[3]);
  assert.equal(snare.steps[4], 1);
  // Input untouched.
  assert.equal(seq.tracks[0].steps[4], 0.8);
  assert.equal(seq.tracks[0].stepTunes?.[4], -3);
});

test('erasePadStepInSequence clears a leftover override even when the step is already off', () => {
  const base = makeSeq();
  base.tracks[0] = { ...base.tracks[0], stepTunes: [...base.tracks[0].stepTunes!] };
  base.tracks[0].stepTunes![1] = 7;
  const seq = deepFreeze(base);
  const next = erasePadStepInSequence(seq, 'A01', 1);
  assert.equal(next.tracks[0].stepTunes?.[1], null);
});

test('erasePadStepInSequence is a no-op when nothing changes', () => {
  const seq = deepFreeze(makeSeq());
  assert.equal(erasePadStepInSequence(seq, 'A01', 2), seq);
  assert.equal(erasePadStepInSequence(seq, 'A16', 0), seq);
  assert.equal(erasePadStepInSequence(seq, 'A01', 99), seq);
  assert.equal(erasePadStepInSequence(seq, 'A01', -1), seq);
});

test('erasePadTrackInSequence clears all steps and overrides for the pad', () => {
  const seq = deepFreeze(makeSeq());
  const next = erasePadTrackInSequence(seq, 'A01');
  const [kick, snare, layer, synth] = next.tracks;
  assert.ok(kick.steps.every((v) => v === 0));
  assert.equal(kick.steps.length, 16);
  assert.ok(kick.stepTunes?.every((v) => v === null));
  assert.ok(kick.stepCutoffs?.every((v) => v === null));
  assert.ok(layer.steps.every((v) => v === 0));
  assert.equal(snare, seq.tracks[1]);
  assert.equal(synth, seq.tracks[3]);
  assert.equal(seq.tracks[0].steps[0], 1);
  assert.equal(erasePadTrackInSequence(seq, 'D09'), seq);
});

// ── count-in ────────────────────────────────────────────────────────────────

test('getCountInBeats maps bars to quarter-note beats', () => {
  assert.equal(getCountInBeats(0), 0);
  assert.equal(getCountInBeats(1), 4);
  assert.equal(getCountInBeats(2), 8);
});

test('isCountInAccentBeat accents the downbeat of each count-in bar', () => {
  const accents = Array.from({ length: 8 }, (_, i) => isCountInAccentBeat(i));
  assert.deepEqual(accents, [true, false, false, false, true, false, false, false]);
});
