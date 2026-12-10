import {
  createDefaultPadConfigs,
  type PadBankId,
  type PadConfig,
  type SequencePattern,
  type SequenceTrack,
} from './sequencerLogic';

/**
 * Pure, immutable helpers for classic MPC hardware workflows:
 * pad copy / swap / reset, pad mute, sequence erase and count-in math.
 * Every function returns new objects and never mutates its inputs; when an
 * operation is a no-op (unknown pad id, copy onto itself) the input is
 * returned unchanged so React state setters can bail out cheaply.
 */

export type PadBanks = Record<PadBankId, PadConfig[]>;
export type CountInBars = 0 | 1 | 2;

const BANK_IDS: PadBankId[] = ['A', 'B', 'C', 'D'];

interface PadLocation {
  bank: PadBankId;
  slot: number;
  pad: PadConfig;
}

function locatePad(banks: PadBanks, padId: string): PadLocation | null {
  for (const bank of BANK_IDS) {
    const pads = banks[bank];
    if (!pads) continue;
    const slot = pads.findIndex((p) => p.id === padId);
    if (slot >= 0) return { bank, slot, pad: pads[slot] };
  }
  return null;
}

function replacePads(banks: PadBanks, updates: { loc: PadLocation; next: PadConfig }[]): PadBanks {
  const result: PadBanks = { ...banks };
  for (const { loc, next } of updates) {
    // Re-read from result so two updates in the same bank compose.
    const pads = result[loc.bank] === banks[loc.bank] ? [...banks[loc.bank]] : result[loc.bank];
    pads[loc.slot] = next;
    result[loc.bank] = pads;
  }
  return result;
}

/** Strip identity fields so the remaining settings can be placed on another pad. */
function withIdentity(settings: PadConfig, identity: PadConfig): PadConfig {
  return { ...settings, id: identity.id, bank: identity.bank, index: identity.index };
}

/**
 * Clone every musical / sample / envelope / filter / choke setting from the
 * source pad onto the target. The target keeps its id, bank and index, and
 * `solo` is cleared so copying a soloed pad never silences the rest of the kit.
 */
export function copyPadConfig(banks: PadBanks, sourcePadId: string, targetPadId: string): PadBanks {
  if (sourcePadId === targetPadId) return banks;
  const source = locatePad(banks, sourcePadId);
  const target = locatePad(banks, targetPadId);
  if (!source || !target) return banks;
  const next: PadConfig = { ...withIdentity(source.pad, target.pad), solo: false };
  return replacePads(banks, [{ loc: target, next }]);
}

/** Swap all settings between two pads while each keeps its own id, bank and index. */
export function swapPadConfigs(banks: PadBanks, padAId: string, padBId: string): PadBanks {
  if (padAId === padBId) return banks;
  const a = locatePad(banks, padAId);
  const b = locatePad(banks, padBId);
  if (!a || !b) return banks;
  return replacePads(banks, [
    { loc: a, next: withIdentity(b.pad, a.pad) },
    { loc: b, next: withIdentity(a.pad, b.pad) },
  ]);
}

/** Restore a pad to its factory default from `createDefaultPadConfigs()`. */
export function resetPadConfig(banks: PadBanks, padId: string): PadBanks {
  const loc = locatePad(banks, padId);
  if (!loc) return banks;
  const factory = createDefaultPadConfigs()[loc.bank]?.find((p) => p.id === padId);
  if (!factory) return banks;
  return replacePads(banks, [{ loc, next: factory }]);
}

export function togglePadMute(banks: PadBanks, padId: string): PadBanks {
  const loc = locatePad(banks, padId);
  if (!loc) return banks;
  return replacePads(banks, [{ loc, next: { ...loc.pad, muted: !loc.pad.muted } }]);
}

export function setBankPadsMuted(banks: PadBanks, bank: PadBankId, muted: boolean): PadBanks {
  const pads = banks[bank];
  if (!pads || pads.every((p) => p.muted === muted)) return banks;
  return { ...banks, [bank]: pads.map((p) => (p.muted === muted ? p : { ...p, muted })) };
}

export function unmuteAllPads(banks: PadBanks): PadBanks {
  let result = banks;
  for (const bank of BANK_IDS) {
    if (banks[bank]) result = setBankPadsMuted(result, bank, false);
  }
  return result;
}

export function countMutedPads(banks: PadBanks): number {
  let count = 0;
  for (const bank of BANK_IDS) {
    for (const pad of banks[bank] ?? []) if (pad.muted) count++;
  }
  return count;
}

function isPadTrack(track: SequenceTrack, padId: string): boolean {
  return track.type === 'pad' && track.padId === padId;
}

function clearOverride(arr: (number | null)[] | undefined, stepIndex: number): (number | null)[] | undefined {
  if (!arr || stepIndex >= arr.length || arr[stepIndex] == null) return arr;
  const next = [...arr];
  next[stepIndex] = null;
  return next;
}

/** Erase a single step (and its 16-Levels tune/cutoff overrides) on every track playing `padId`. */
export function erasePadStepInSequence(seq: SequencePattern, padId: string, stepIndex: number): SequencePattern {
  if (!Number.isInteger(stepIndex) || stepIndex < 0) return seq;
  let changed = false;
  const tracks = seq.tracks.map((track) => {
    if (!isPadTrack(track, padId) || stepIndex >= track.steps.length) return track;
    const stepTunes = clearOverride(track.stepTunes, stepIndex);
    const stepCutoffs = clearOverride(track.stepCutoffs, stepIndex);
    if (track.steps[stepIndex] === 0 && stepTunes === track.stepTunes && stepCutoffs === track.stepCutoffs) {
      return track;
    }
    changed = true;
    const steps = [...track.steps];
    steps[stepIndex] = 0;
    const next: SequenceTrack = { ...track, steps };
    if (track.stepTunes) next.stepTunes = stepTunes;
    if (track.stepCutoffs) next.stepCutoffs = stepCutoffs;
    return next;
  });
  return changed ? { ...seq, tracks } : seq;
}

/** Clear every step and per-step override on all tracks playing `padId`. */
export function erasePadTrackInSequence(seq: SequencePattern, padId: string): SequencePattern {
  let changed = false;
  const tracks = seq.tracks.map((track) => {
    if (!isPadTrack(track, padId)) return track;
    changed = true;
    const next: SequenceTrack = { ...track, steps: track.steps.map(() => 0) };
    if (track.stepTunes) next.stepTunes = track.stepTunes.map(() => null);
    if (track.stepCutoffs) next.stepCutoffs = track.stepCutoffs.map(() => null);
    return next;
  });
  return changed ? { ...seq, tracks } : seq;
}

/** Number of pre-roll quarter-note beats for a count-in of 0, 1 or 2 bars (4/4). */
export function getCountInBeats(bars: CountInBars): number {
  return bars * 4;
}

/** The downbeat of each count-in bar (beat 0 and beat 4) is accented. */
export function isCountInAccentBeat(beatIndex: number): boolean {
  return beatIndex === 0 || beatIndex === 4;
}
