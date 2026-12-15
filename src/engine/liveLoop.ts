/**
 * Pure helpers for the pad live-loop engine (Epic 6): bar-quantized timing, PCM quantization
 * and tap-state logic. No Web Audio / DOM access, so everything here is unit-testable.
 */

export type LiveLoopCaptureSource = 'synth' | 'drums' | 'mic' | 'usb';
/** `0` = free: record until a bar-quantized stop, then round to the nearest whole bar count. */
export type LiveLoopLengthBars = 0 | 1 | 2 | 4 | 8;
export type LiveLoopPadStatus =
  | 'empty'
  | 'armed'
  | 'recording'
  | 'playing'
  | 'stopped'
  | 'queued-start'
  | 'queued-stop';

export interface LiveLoopPadState {
  padId: string;
  status: LiveLoopPadStatus;
  lengthBars: LiveLoopLengthBars;
  recordedBars: number;
  /** 0..1 position inside the current loop / recording. */
  progress: number;
  captureSource: LiveLoopCaptureSource;
  /** Audio time of the pending bar-boundary transition (queued / armed states). */
  transitionAt?: number;
  /** Audio time the current loop pass (or recording) began. */
  loopStartAt?: number;
  /** Bumped on every state change so stale timers can detect they were superseded. */
  token: number;
}

export type LiveLoopTapAction =
  | 'arm-record'
  | 'cancel-arm'
  | 'queue-stop-record'
  | 'queue-stop'
  | 'queue-start'
  | 'cancel-queue';

/** Overlap-add window for the post-loop tail (reverb / release that rings past the last bar line). */
export const LIVE_LOOP_TAIL_SEC = 0.06;
/** Longest boundary fade ever applied to a quantized loop. */
export const LIVE_LOOP_MAX_FADE_SEC = 0.001;
/** Loop-end to loop-start jump (abs sample delta) that warrants a boundary fade. */
const BOUNDARY_JUMP_THRESHOLD = 0.01;

export function barDurationSec(bpm: number, beatsPerBar = 4): number {
  const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : 120;
  return (beatsPerBar * 60) / safeBpm;
}

/**
 * First bar line on the `anchorSec` grid that is at least `minLeadSec` after `nowSec`.
 * Returns `anchorSec` itself when the transport has not reached it yet.
 */
export function nextBarBoundaryTime(
  nowSec: number,
  anchorSec: number,
  bpm: number,
  beatsPerBar = 4,
  minLeadSec = 0.015
): number {
  const barSec = barDurationSec(bpm, beatsPerBar);
  const earliest = nowSec + Math.max(0, minLeadSec);
  if (earliest <= anchorSec) return anchorSec;
  // Epsilon keeps a boundary that lands exactly on `earliest` from slipping a whole bar.
  const bars = Math.ceil((earliest - anchorSec) / barSec - 1e-9);
  return anchorSec + bars * barSec;
}

/** Position inside a loop of `totalBars` bars as 0..1 (wraps each pass; 0 before `startSec`). */
export function computeBarProgress(nowSec: number, startSec: number, barSec: number, totalBars: number): number {
  const total = barSec * totalBars;
  if (!(total > 0) || !(nowSec > startSec)) return 0;
  const elapsed = nowSec - startSec;
  const progress = (elapsed % total) / total;
  return Math.min(1, Math.max(0, progress));
}

/**
 * Exact loop length in frames. Rounds the TOTAL (not per-bar frames x bars) so multi-bar
 * loops carry no accumulated rounding drift against the sequencer grid.
 */
export function computeExactLoopFrames(sampleRate: number, bpm: number, bars: number, beatsPerBar = 4): number {
  if (!(sampleRate > 0) || !(bpm > 0) || !(bars > 0)) return 0;
  return Math.round((bars * beatsPerBar * 60 * sampleRate) / bpm);
}

function concatChunks(chunks: readonly Float32Array[]): Float32Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/**
 * Turns raw captured chunks into a gapless, bar-exact stereo loop.
 * - Slices `[startOffsetFrames, startOffsetFrames + exactLoopFrames)`.
 * - `requestedBars === 0` rounds the captured duration to the nearest whole bar count (>= 1).
 * - Up to ~60 ms of audio recorded past the loop end is overlap-added onto the loop start, so a
 *   reverb tail / release rings across the seam instead of being cut, and the downbeat transient
 *   is left intact. A boundary fade of at most 1 ms is applied only if the seam still jumps.
 * - A right channel shorter than (or missing relative to) the left is mirrored from the left.
 */
export function quantizeLoopPcm(
  leftChunks: Float32Array[],
  rightChunks: Float32Array[],
  sampleRate: number,
  bpm: number,
  requestedBars: LiveLoopLengthBars,
  beatsPerBar = 4,
  startOffsetFrames = 0
): { left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer>; bars: number; totalFrames: number } {
  const srcL = concatChunks(leftChunks);
  const rawR = rightChunks.length > 0 ? concatChunks(rightChunks) : srcL;
  // A right channel shorter than the left cannot be trusted: mirror the left instead.
  const srcR = rawR.length >= srcL.length ? rawR : srcL;
  const offset = Math.max(0, Math.floor(startOffsetFrames));
  const available = Math.max(0, srcL.length - offset);

  let bars: number = requestedBars;
  if (bars === 0) {
    const barFrames = computeExactLoopFrames(sampleRate, bpm, 1, beatsPerBar);
    bars = barFrames > 0 ? Math.max(1, Math.round(available / barFrames)) : 1;
  }
  const totalFrames = computeExactLoopFrames(sampleRate, bpm, bars, beatsPerBar);
  const left = new Float32Array(totalFrames);
  const right = new Float32Array(totalFrames);
  if (totalFrames === 0) return { left, right, bars, totalFrames };

  const copyLen = Math.min(totalFrames, available);
  left.set(srcL.subarray(offset, offset + copyLen));
  right.set(srcR.subarray(offset, offset + copyLen));

  // Overlap-add whatever rang past the loop end onto the loop start (wrapped tail).
  const tailStart = offset + totalFrames;
  const maxTail = Math.round(LIVE_LOOP_TAIL_SEC * sampleRate);
  const tailLen = Math.max(0, Math.min(maxTail, available - totalFrames, totalFrames));
  for (let i = 0; i < tailLen; i++) {
    left[i] += srcL[tailStart + i];
    right[i] += srcR[tailStart + i];
  }

  // Subtle seam fade (<= 1 ms) only when the loop end and start still disagree noticeably.
  const jump = Math.max(Math.abs(left[0] - left[totalFrames - 1]), Math.abs(right[0] - right[totalFrames - 1]));
  if (jump > BOUNDARY_JUMP_THRESHOLD) {
    const fadeFrames = Math.min(Math.floor(totalFrames / 2), Math.max(1, Math.floor(LIVE_LOOP_MAX_FADE_SEC * sampleRate)));
    for (let i = 0; i < fadeFrames; i++) {
      const g = (i + 1) / (fadeFrames + 1);
      left[i] *= g;
      right[i] *= g;
      left[totalFrames - 1 - i] *= g;
      right[totalFrames - 1 - i] *= g;
    }
  }
  return { left, right, bars, totalFrames };
}

export function resolveLiveLoopTapAction(status: LiveLoopPadStatus, hasAudio: boolean): LiveLoopTapAction {
  switch (status) {
    case 'armed':
      return 'cancel-arm';
    case 'recording':
      return 'queue-stop-record';
    case 'playing':
      return 'queue-stop';
    case 'stopped':
      return hasAudio ? 'queue-start' : 'arm-record';
    case 'queued-start':
    case 'queued-stop':
      return 'cancel-queue';
    case 'empty':
    default:
      return 'arm-record';
  }
}

/** Pad LED velocity for a loop pad: 0 off/empty, 1 stopped, 21 playing, 5 armed/recording, 9 queued. */
export function getLoopPadLedVelocity(status: LiveLoopPadStatus, hasAudio: boolean): number {
  switch (status) {
    case 'playing':
      return 21;
    case 'armed':
    case 'recording':
      return 5;
    case 'queued-start':
    case 'queued-stop':
      return 9;
    case 'stopped':
      return hasAudio ? 1 : 0;
    case 'empty':
    default:
      return 0;
  }
}
