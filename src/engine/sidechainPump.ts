/**
 * Pure helpers for the 4/4 sidechain "pump": quarter-note gain-duck events for loop / synth buses.
 * No Web Audio access, so the scheduling math is unit-testable.
 */

export type SidechainPumpTarget = 'loops' | 'loops-and-synth';

export type PumpBeatEvent = {
  /** Audio time of the quarter-note beat (duck starts). */
  beatTime: number;
  /** End of the fast attack ramp down to `duckGain`. */
  attackEnd: number;
  /** End of the recovery ramp back to unity. */
  recoveryEnd: number;
  duckGain: number;
};

const PUMP_MIN_DEPTH = 0.001;
const PUMP_ATTACK_SEC = 0.012;
const PUMP_RECOVERY_FRACTION = 0.85;
const PUMP_MAX_EVENTS = 4096;

/** Quarter-note beats on the `anchorSec` grid inside `[fromSec, toSec)`, each with its duck envelope. */
export function computePumpBeatEvents(
  fromSec: number,
  toSec: number,
  anchorSec: number,
  bpm: number,
  depth: number
): PumpBeatEvent[] {
  if (![fromSec, toSec, anchorSec, bpm, depth].every(Number.isFinite)) return [];
  const safeDepth = Math.min(1, Math.max(0, depth));
  const safeBpm = Math.min(240, Math.max(40, bpm));
  if (safeDepth <= PUMP_MIN_DEPTH || toSec <= fromSec) return [];

  const beatSec = 60 / safeBpm;
  const duckGain = Math.max(0.1, 1 - safeDepth * 0.88);
  // Epsilon keeps a beat sitting exactly on `fromSec` from slipping to the next index.
  let k = Math.ceil((fromSec - anchorSec) / beatSec - 1e-9);
  const events: PumpBeatEvent[] = [];
  for (let guard = 0; guard < PUMP_MAX_EVENTS; guard++, k++) {
    const beatTime = anchorSec + k * beatSec;
    if (beatTime >= toSec) break;
    if (beatTime < fromSec) continue;
    events.push({
      beatTime,
      attackEnd: beatTime + PUMP_ATTACK_SEC,
      recoveryEnd: beatTime + beatSec * PUMP_RECOVERY_FRACTION,
      duckGain,
    });
  }
  return events;
}
