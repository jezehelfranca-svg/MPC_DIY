/**
 * Release 4 — Musical Timing Engine:
 * - Tempo Map (step changes & smooth linear BPM ramps with exact analytic integration)
 * - Odd Time Signatures (3/4, 5/4, 7/4, 5/8, 6/8, 7/8, 9/8, 11/8, 12/8, etc. + mid-song meter changes)
 * - Custom Scene Launch Quantization intervals (Immediate, 1/4, 1/2, 1 Bar, 2 Bars, 4 Bars, Scene End)
 *
 * Pure, zero-DOM module at 480 PPQ for deterministic scheduling, MIDI/WAV export, and `node:test`.
 */
import { TICKS_PER_BAR, TICKS_PER_QUARTER, TICKS_PER_SIXTEENTH } from '../flow/model';

export const MIN_TIMELINE_BPM = 40;
export const MAX_TIMELINE_BPM = 240;

export type TempoCurve = 'step' | 'ramp';

export interface TempoChangeEvent {
  id: string;
  /** Timeline position in 480-PPQ ticks (>= 0). */
  tick: number;
  /** Target BPM at this tick (40..240). */
  bpm: number;
  /** 'step' jumps at tick; 'ramp' linearly interpolates BPM toward the next tempo event. */
  curve: TempoCurve;
}

export type TimeSignatureDenominator = 2 | 4 | 8 | 16;

export interface TimeSignatureSpec {
  numerator: number; // 1..32
  denominator: TimeSignatureDenominator;
}

export interface TimeSignatureEvent extends TimeSignatureSpec {
  id: string;
  /** Timeline position in 480-PPQ ticks (>= 0). */
  tick: number;
}

export type SceneLaunchQuantize =
  | 'immediate'
  | '1/4'
  | '1/2'
  | '1bar'
  | '2bars'
  | '4bars'
  | 'sceneEnd';

export interface LaunchQuantizeOption {
  id: SceneLaunchQuantize;
  label: string;
  shortLabel: string;
  description: string;
}

export const SCENE_LAUNCH_QUANTIZE_OPTIONS: LaunchQuantizeOption[] = [
  { id: 'immediate', label: 'Immediate (Next 1/16)', shortLabel: 'Now', description: 'Switch on the very next uncommitted 16th step' },
  { id: '1/4', label: '1/4 Beat', shortLabel: '1/4', description: 'Launch on the next quarter-note beat' },
  { id: '1/2', label: '1/2 Bar (2 Beats)', shortLabel: '1/2', description: 'Launch every half bar (2 beats)' },
  { id: '1bar', label: '1 Bar (Default)', shortLabel: '1 Bar', description: 'Launch on the next bar downbeat' },
  { id: '2bars', label: '2 Bars', shortLabel: '2 Bars', description: 'Launch on the next 2-bar phrase boundary' },
  { id: '4bars', label: '4 Bars', shortLabel: '4 Bars', description: 'Launch on the next 4-bar phrase boundary' },
  { id: 'sceneEnd', label: 'Scene End', shortLabel: 'End', description: 'Wait until the active scene finishes naturally' },
];

export const COMMON_TIME_SIGNATURES: { label: string; numerator: number; denominator: TimeSignatureDenominator }[] = [
  { label: '4/4', numerator: 4, denominator: 4 },
  { label: '3/4', numerator: 3, denominator: 4 },
  { label: '2/4', numerator: 2, denominator: 4 },
  { label: '5/4', numerator: 5, denominator: 4 },
  { label: '7/4', numerator: 7, denominator: 4 },
  { label: '5/8', numerator: 5, denominator: 8 },
  { label: '6/8', numerator: 6, denominator: 8 },
  { label: '7/8', numerator: 7, denominator: 8 },
  { label: '9/8', numerator: 9, denominator: 8 },
  { label: '11/8', numerator: 11, denominator: 8 },
  { label: '12/8', numerator: 12, denominator: 8 },
];

export function clampTempoBpm(bpm: number, fallback = 96): number {
  if (!Number.isFinite(bpm)) return fallback;
  return Number(Math.max(MIN_TIMELINE_BPM, Math.min(MAX_TIMELINE_BPM, bpm)).toFixed(2));
}

export function sanitizeTimeSignature(
  sig?: Partial<TimeSignatureSpec> | null
): TimeSignatureSpec {
  const rawNum = typeof sig?.numerator === 'number' && Number.isFinite(sig.numerator)
    ? Math.round(sig.numerator)
    : 4;
  const numerator = Math.max(1, Math.min(32, rawNum));
  const rawDen = sig?.denominator;
  const denominator: TimeSignatureDenominator =
    rawDen === 2 || rawDen === 4 || rawDen === 8 || rawDen === 16 ? rawDen : 4;
  return { numerator, denominator };
}

export function formatTimeSignature(sig: TimeSignatureSpec): string {
  return `${sig.numerator}/${sig.denominator}`;
}

/** Ticks per single beat unit (e.g., /4 => 480, /8 => 240, /2 => 960, /16 => 120). */
export function ticksPerBeatForSignature(sig?: Partial<TimeSignatureSpec> | null): number {
  const safe = sanitizeTimeSignature(sig);
  return Math.round((TICKS_PER_QUARTER * 4) / safe.denominator);
}

/** Ticks per full bar for any simple or odd time signature at 480 PPQ. */
export function ticksPerBarForSignature(sig?: Partial<TimeSignatureSpec> | null): number {
  const safe = sanitizeTimeSignature(sig);
  return safe.numerator * ticksPerBeatForSignature(safe);
}

/**
 * Normalize a tempo map: clamp values, sort ascending by tick, deduplicate identical ticks
 * (later entry wins), and guarantee an anchor event at tick 0 using `baseBpm` if absent.
 */
export function normalizeTempoMap(
  baseBpm: number,
  tempoMap?: TempoChangeEvent[] | null
): TempoChangeEvent[] {
  const safeBase = clampTempoBpm(baseBpm, 96);
  const byTick = new Map<number, TempoChangeEvent>();
  if (Array.isArray(tempoMap)) {
    for (let i = 0; i < tempoMap.length; i++) {
      const ev = tempoMap[i];
      if (!ev || typeof ev.tick !== 'number' || !Number.isFinite(ev.tick)) continue;
      const tick = Math.max(0, Math.round(ev.tick));
      byTick.set(tick, {
        id: typeof ev.id === 'string' && ev.id ? ev.id : `tempo-${tick}-${i}`,
        tick,
        bpm: clampTempoBpm(ev.bpm, safeBase),
        curve: ev.curve === 'ramp' ? 'ramp' : 'step',
      });
    }
  }
  if (!byTick.has(0)) {
    byTick.set(0, {
      id: 'tempo-0',
      tick: 0,
      bpm: safeBase,
      curve: 'step',
    });
  }
  return Array.from(byTick.values()).sort((a, b) => a.tick - b.tick);
}

/** Evaluate instantaneous BPM at `tick` (honors step jumps and linear BPM ramps). */
export function getBpmAtTick(
  tick: number,
  baseBpm: number,
  tempoMap?: TempoChangeEvent[] | null
): number {
  const safeBase = clampTempoBpm(baseBpm, 96);
  if (!tempoMap || tempoMap.length === 0) return safeBase;
  const events = normalizeTempoMap(safeBase, tempoMap);
  const t = Math.max(0, tick);

  let idx = 0;
  for (let i = 0; i < events.length; i++) {
    if (events[i].tick <= t) idx = i;
    else break;
  }

  const cur = events[idx];
  const next = events[idx + 1];
  if (cur.curve === 'ramp' && next && next.tick > cur.tick) {
    const frac = Math.max(0, Math.min(1, (t - cur.tick) / (next.tick - cur.tick)));
    return clampTempoBpm(cur.bpm + (next.bpm - cur.bpm) * frac, cur.bpm);
  }
  return cur.bpm;
}

/**
 * Analytic elapsed seconds across a single segment `[t0, t1]` where BPM moves from
 * `bpm0` at `t0` to `bpm1` at `t1` (either constant when `bpm0 === bpm1` or linear ramp).
 */
function integrateSegmentSeconds(deltaTicks: number, bpm0: number, bpm1: number): number {
  if (deltaTicks <= 0) return 0;
  const b0 = clampTempoBpm(bpm0, 96);
  const b1 = clampTempoBpm(bpm1, b0);
  if (Math.abs(b1 - b0) < 1e-6) {
    return (deltaTicks / TICKS_PER_QUARTER) * (60 / b0);
  }
  // Exact integral of (60 / (PPQ * (b0 + ((b1 - b0)/dT) * u))) du from 0 to dT:
  // = (60 / PPQ) * (dT / (b1 - b0)) * ln(b1 / b0)
  return (60 / TICKS_PER_QUARTER) * (deltaTicks / (b1 - b0)) * Math.log(b1 / b0);
}

/** Convert an absolute 480-PPQ tick to exact elapsed seconds under `tempoMap`. */
export function ticksToSecondsWithTempoMap(
  tick: number,
  baseBpm: number,
  tempoMap?: TempoChangeEvent[] | null
): number {
  const target = Math.max(0, tick);
  const safeBase = clampTempoBpm(baseBpm, 96);
  if (target === 0) return 0;
  if (!tempoMap || tempoMap.length === 0) {
    return (target / TICKS_PER_QUARTER) * (60 / safeBase);
  }

  const events = normalizeTempoMap(safeBase, tempoMap);
  let totalSec = 0;

  for (let i = 0; i < events.length; i++) {
    const cur = events[i];
    if (cur.tick >= target) break;
    const next = events[i + 1];
    const segEnd = next ? Math.min(target, next.tick) : target;
    const delta = segEnd - cur.tick;
    if (delta <= 0) continue;

    if (cur.curve === 'ramp' && next && next.tick > cur.tick) {
      const fracEnd = (segEnd - cur.tick) / (next.tick - cur.tick);
      const bpmEnd = cur.bpm + (next.bpm - cur.bpm) * fracEnd;
      totalSec += integrateSegmentSeconds(delta, cur.bpm, bpmEnd);
    } else {
      totalSec += integrateSegmentSeconds(delta, cur.bpm, cur.bpm);
    }
  }
  return totalSec;
}

/** Exact duration in seconds between `[fromTick, toTick]` under `tempoMap`. */
export function tickSpanToSecondsWithTempoMap(
  fromTick: number,
  toTick: number,
  baseBpm: number,
  tempoMap?: TempoChangeEvent[] | null
): number {
  if (toTick <= fromTick) return 0;
  if (!tempoMap || tempoMap.length === 0) {
    const safeBase = clampTempoBpm(baseBpm, 96);
    return ((toTick - fromTick) / TICKS_PER_QUARTER) * (60 / safeBase);
  }
  return Math.max(
    0,
    ticksToSecondsWithTempoMap(toTick, baseBpm, tempoMap) -
      ticksToSecondsWithTempoMap(fromTick, baseBpm, tempoMap)
  );
}

/** Exact inverse: convert elapsed seconds back to 480-PPQ ticks under `tempoMap`. */
export function secondsToTicksWithTempoMap(
  seconds: number,
  baseBpm: number,
  tempoMap?: TempoChangeEvent[] | null
): number {
  const targetSec = Math.max(0, seconds);
  const safeBase = clampTempoBpm(baseBpm, 96);
  if (targetSec === 0) return 0;
  if (!tempoMap || tempoMap.length === 0) {
    return (targetSec * safeBase * TICKS_PER_QUARTER) / 60;
  }

  const events = normalizeTempoMap(safeBase, tempoMap);
  let accSec = 0;

  for (let i = 0; i < events.length; i++) {
    const cur = events[i];
    const next = events[i + 1];
    if (!next) {
      const remSec = targetSec - accSec;
      return cur.tick + (remSec * cur.bpm * TICKS_PER_QUARTER) / 60;
    }
    const segTicks = next.tick - cur.tick;
    if (segTicks <= 0) continue;
    const isRamp = cur.curve === 'ramp' && Math.abs(next.bpm - cur.bpm) > 1e-6;
    const segSec = integrateSegmentSeconds(segTicks, cur.bpm, isRamp ? next.bpm : cur.bpm);

    if (accSec + segSec >= targetSec - 1e-12) {
      const remSec = Math.max(0, targetSec - accSec);
      if (!isRamp) {
        return cur.tick + (remSec * cur.bpm * TICKS_PER_QUARTER) / 60;
      }
      // Invert: remSec = (60 / PPQ) * (segTicks / (b1 - b0)) * ln(b(u) / b0)
      // => b(u) = b0 * exp(remSec * PPQ * (b1 - b0) / (60 * segTicks))
      // => u = segTicks * (b(u) - b0) / (b1 - b0)
      const db = next.bpm - cur.bpm;
      const exponent = (remSec * TICKS_PER_QUARTER * db) / (60 * segTicks);
      const bpmAtTarget = cur.bpm * Math.exp(exponent);
      const u = (segTicks * (bpmAtTarget - cur.bpm)) / db;
      return cur.tick + Math.max(0, Math.min(segTicks, u));
    }
    accSec += segSec;
  }
  const last = events[events.length - 1];
  return last.tick + ((targetSec - accSec) * last.bpm * TICKS_PER_QUARTER) / 60;
}

/**
 * Expand a Tempo Map (including 'ramp' curves) into stepped SMF `0xFF 0x51` events
 * at 16th-note resolution so external DAWs (FL Studio, Ableton, Logic) play smooth ramps accurately.
 */
export function expandTempoMapForMidiExport(
  baseBpm: number,
  tempoMap?: TempoChangeEvent[] | null,
  totalTicks?: number
): { tick: number; bpm: number }[] {
  const events = normalizeTempoMap(baseBpm, tempoMap);
  const out: { tick: number; bpm: number }[] = [];
  const limit = typeof totalTicks === 'number' && totalTicks > 0 ? Math.round(totalTicks) : Infinity;

  for (let i = 0; i < events.length; i++) {
    const cur = events[i];
    if (cur.tick > limit) break;
    const next = events[i + 1];
    out.push({ tick: cur.tick, bpm: cur.bpm });

    if (cur.curve === 'ramp' && next && next.tick > cur.tick && Math.abs(next.bpm - cur.bpm) > 0.05) {
      const rampEnd = Math.min(limit, next.tick);
      const step = TICKS_PER_SIXTEENTH;
      for (let t = cur.tick + step; t < rampEnd; t += step) {
        const frac = (t - cur.tick) / (next.tick - cur.tick);
        const interp = clampTempoBpm(cur.bpm + (next.bpm - cur.bpm) * frac, cur.bpm);
        out.push({ tick: t, bpm: interp });
      }
    }
  }
  return out;
}

/**
 * Normalize time signature events: clamp values, sort ascending, deduplicate by tick,
 * and guarantee a tick-0 anchor (defaulting to 4/4).
 */
export function normalizeTimeSignatures(
  timeSignatures?: TimeSignatureEvent[] | null,
  fallback: TimeSignatureSpec = { numerator: 4, denominator: 4 }
): TimeSignatureEvent[] {
  const safeFallback = sanitizeTimeSignature(fallback);
  const byTick = new Map<number, TimeSignatureEvent>();
  if (Array.isArray(timeSignatures)) {
    for (let i = 0; i < timeSignatures.length; i++) {
      const ev = timeSignatures[i];
      if (!ev || typeof ev.tick !== 'number' || !Number.isFinite(ev.tick)) continue;
      const tick = Math.max(0, Math.round(ev.tick));
      const clean = sanitizeTimeSignature(ev);
      byTick.set(tick, {
        id: typeof ev.id === 'string' && ev.id ? ev.id : `ts-${tick}-${i}`,
        tick,
        numerator: clean.numerator,
        denominator: clean.denominator,
      });
    }
  }
  if (!byTick.has(0)) {
    byTick.set(0, {
      id: 'ts-0',
      tick: 0,
      numerator: safeFallback.numerator,
      denominator: safeFallback.denominator,
    });
  }
  return Array.from(byTick.values()).sort((a, b) => a.tick - b.tick);
}

export function getTimeSignatureAtTick(
  tick: number,
  timeSignatures?: TimeSignatureEvent[] | null
): TimeSignatureEvent {
  const events = normalizeTimeSignatures(timeSignatures);
  const t = Math.max(0, tick);
  let active = events[0];
  for (const ev of events) {
    if (ev.tick <= t) active = ev;
    else break;
  }
  return active;
}

export interface MeterBarInfo {
  /** 1-based bar number across the arrangement. */
  barNumber: number;
  startTick: number;
  endTick: number;
  numerator: number;
  denominator: TimeSignatureDenominator;
  beatTicks: number;
  /** True when a time signature change takes effect on this bar's downbeat. */
  isMeterChange: boolean;
}

/**
 * Build the exact sequence of bars covering `[0, totalTicks)` across any combination
 * of 4/4, odd meters (5/4, 7/8, 6/8, 11/8, etc.), and mid-song meter changes.
 */
export function buildMeterBarGrid(
  totalTicks: number,
  timeSignatures?: TimeSignatureEvent[] | null
): MeterBarInfo[] {
  const safeTotal = Math.max(TICKS_PER_QUARTER, Math.round(totalTicks));
  const events = normalizeTimeSignatures(timeSignatures);
  const bars: MeterBarInfo[] = [];

  let cursor = 0;
  let barNumber = 1;
  let sigIdx = 0;
  const MAX_BARS = 4096;

  while (cursor < safeTotal && barNumber <= MAX_BARS) {
    // Advance signature pointer if a meter event starts at or before cursor
    let isMeterChange = cursor === 0;
    while (sigIdx + 1 < events.length && events[sigIdx + 1].tick <= cursor) {
      sigIdx += 1;
      isMeterChange = true;
    }
    const activeSig = events[sigIdx];
    const beatTicks = ticksPerBeatForSignature(activeSig);
    const fullBarTicks = activeSig.numerator * beatTicks;

    // If a subsequent meter change occurs mid-bar, start the new bar right at that change tick
    const nextSig = events[sigIdx + 1];
    let endTick = cursor + fullBarTicks;
    if (nextSig && nextSig.tick > cursor && nextSig.tick < endTick) {
      endTick = nextSig.tick;
    }

    bars.push({
      barNumber,
      startTick: cursor,
      endTick,
      numerator: activeSig.numerator,
      denominator: activeSig.denominator,
      beatTicks,
      isMeterChange,
    });

    cursor = endTick;
    barNumber += 1;
  }
  return bars;
}

export interface MeterFormattedPosition {
  bar: number;
  beat: number;
  sixteenth: number;
  numerator: number;
  denominator: TimeSignatureDenominator;
  label: string;
}

/** Format any 480-PPQ tick into Bar:Beat:Sixteenth honoring all odd meters and meter changes. */
export function formatMeterPosition(
  tick: number,
  timeSignatures?: TimeSignatureEvent[] | null
): MeterFormattedPosition {
  const safeTick = Math.max(0, Math.round(tick));
  const events = normalizeTimeSignatures(timeSignatures);
  // Fast path for pure default 4/4
  if (events.length === 1 && events[0].numerator === 4 && events[0].denominator === 4) {
    const bar = Math.floor(safeTick / TICKS_PER_BAR) + 1;
    const remBar = safeTick % TICKS_PER_BAR;
    const beat = Math.floor(remBar / TICKS_PER_QUARTER) + 1;
    const sixteenth = Math.floor((remBar % TICKS_PER_QUARTER) / TICKS_PER_SIXTEENTH) + 1;
    return {
      bar,
      beat,
      sixteenth,
      numerator: 4,
      denominator: 4,
      label: `Bar ${bar} · ${beat}.${sixteenth}`,
    };
  }

  const grid = buildMeterBarGrid(Math.max(safeTick + TICKS_PER_BAR, TICKS_PER_BAR), events);
  const barInfo =
    grid.find((b) => safeTick >= b.startTick && safeTick < b.endTick) ?? grid[grid.length - 1];
  const offset = Math.max(0, safeTick - barInfo.startTick);
  const beat = Math.floor(offset / barInfo.beatTicks) + 1;
  const subUnit = Math.max(1, Math.min(TICKS_PER_SIXTEENTH, barInfo.beatTicks));
  const sixteenth = Math.floor((offset % barInfo.beatTicks) / subUnit) + 1;
  return {
    bar: barInfo.barNumber,
    beat,
    sixteenth,
    numerator: barInfo.numerator,
    denominator: barInfo.denominator,
    label: `Bar ${barInfo.barNumber} · ${beat}.${sixteenth} (${barInfo.numerator}/${barInfo.denominator})`,
  };
}

export interface MetronomeClickEvent {
  tick: number;
  isDownbeat: boolean;
  barNumber: number;
  beatIndex: number; // 0-based within bar
}

/**
 * Collect exact metronome click ticks in `[fromTick, toTick)` honoring odd meters
 * (e.g., 7/8 emits 7 eighth-note clicks per bar with accent on beat 0; 5/4 emits 5 quarter clicks).
 */
export function collectMetronomeClicksInWindow(
  fromTick: number,
  toTick: number,
  timeSignatures?: TimeSignatureEvent[] | null
): MetronomeClickEvent[] {
  const start = Math.max(0, Math.round(fromTick));
  const end = Math.max(start, Math.round(toTick));
  if (end <= start) return [];

  const events = normalizeTimeSignatures(timeSignatures);
  // Fast path for standard 4/4
  if (events.length === 1 && events[0].numerator === 4 && events[0].denominator === 4) {
    const clicks: MetronomeClickEvent[] = [];
    const first = Math.ceil(start / TICKS_PER_QUARTER) * TICKS_PER_QUARTER;
    for (let t = first; t < end; t += TICKS_PER_QUARTER) {
      const barNumber = Math.floor(t / TICKS_PER_BAR) + 1;
      const beatIndex = Math.floor((t % TICKS_PER_BAR) / TICKS_PER_QUARTER);
      clicks.push({ tick: t, isDownbeat: beatIndex === 0, barNumber, beatIndex });
    }
    return clicks;
  }

  const grid = buildMeterBarGrid(end + TICKS_PER_BAR, events);
  const clicks: MetronomeClickEvent[] = [];
  for (const bar of grid) {
    if (bar.endTick <= start) continue;
    if (bar.startTick >= end) break;
    for (let beatIdx = 0; beatIdx < bar.numerator; beatIdx++) {
      const t = bar.startTick + beatIdx * bar.beatTicks;
      if (t >= bar.endTick) break;
      if (t >= start && t < end) {
        clicks.push({
          tick: t,
          isDownbeat: beatIdx === 0,
          barNumber: bar.barNumber,
          beatIndex: beatIdx,
        });
      }
    }
  }
  return clicks;
}

/**
 * Pure session mutators for Tempo Map & Time Signature Map.
 */
export function upsertTempoChange(
  tempoMap: TempoChangeEvent[] | undefined,
  baseBpm: number,
  event: { id?: string; tick: number; bpm: number; curve?: TempoCurve }
): TempoChangeEvent[] {
  const list = normalizeTempoMap(baseBpm, tempoMap);
  const tick = Math.max(0, Math.round(event.tick));
  const next: TempoChangeEvent = {
    id: event.id ?? `tempo-${tick}`,
    tick,
    bpm: clampTempoBpm(event.bpm, baseBpm),
    curve: event.curve === 'ramp' ? 'ramp' : 'step',
  };
  const filtered = list.filter((e) => e.tick !== tick && e.id !== next.id);
  return [...filtered, next].sort((a, b) => a.tick - b.tick);
}

export function removeTempoChange(
  tempoMap: TempoChangeEvent[] | undefined,
  baseBpm: number,
  eventId: string
): TempoChangeEvent[] {
  const list = normalizeTempoMap(baseBpm, tempoMap);
  const filtered = list.filter((e) => e.id !== eventId || e.tick === 0);
  return normalizeTempoMap(baseBpm, filtered);
}

export function upsertTimeSignatureChange(
  timeSignatures: TimeSignatureEvent[] | undefined,
  event: { id?: string; tick: number; numerator: number; denominator: TimeSignatureDenominator }
): TimeSignatureEvent[] {
  const list = normalizeTimeSignatures(timeSignatures);
  const tick = Math.max(0, Math.round(event.tick));
  const clean = sanitizeTimeSignature(event);
  const next: TimeSignatureEvent = {
    id: event.id ?? `ts-${tick}`,
    tick,
    numerator: clean.numerator,
    denominator: clean.denominator,
  };
  const filtered = list.filter((e) => e.tick !== tick && e.id !== next.id);
  return [...filtered, next].sort((a, b) => a.tick - b.tick);
}

export function removeTimeSignatureChange(
  timeSignatures: TimeSignatureEvent[] | undefined,
  eventId: string
): TimeSignatureEvent[] {
  const list = normalizeTimeSignatures(timeSignatures);
  const filtered = list.filter((e) => e.id !== eventId || e.tick === 0);
  return normalizeTimeSignatures(filtered);
}

/**
 * Compute the next eligible launch tick for custom Scene Launch Quantization intervals.
 *
 * Guarantees the returned tick is ALWAYS `>= scheduledThroughTick` so an already-committed
 * audio step is never double-triggered.
 */
export function computeNextLaunchTargetTick(params: {
  scheduledThroughTick: number;
  quantize?: SceneLaunchQuantize;
  barTicks?: number;
  sceneEndTick?: number;
}): { targetTick: number; targetBar: number; quantize: SceneLaunchQuantize } {
  const safe = Math.max(0, Math.floor(params.scheduledThroughTick));
  const barTicks = Math.max(TICKS_PER_QUARTER, Math.round(params.barTicks ?? TICKS_PER_BAR));
  const quantize: SceneLaunchQuantize = params.quantize ?? '1bar';

  let targetTick: number;
  switch (quantize) {
    case 'immediate': {
      targetTick =
        safe === 0
          ? TICKS_PER_SIXTEENTH
          : Math.ceil(safe / TICKS_PER_SIXTEENTH) * TICKS_PER_SIXTEENTH;
      break;
    }
    case '1/4': {
      const unit = TICKS_PER_QUARTER;
      targetTick = safe === 0 ? unit : Math.max(1, Math.ceil(safe / unit)) * unit;
      break;
    }
    case '1/2': {
      const unit = Math.max(TICKS_PER_QUARTER, Math.round(barTicks / 2));
      targetTick = safe === 0 ? unit : Math.max(1, Math.ceil(safe / unit)) * unit;
      break;
    }
    case '2bars': {
      const unit = barTicks * 2;
      targetTick = safe === 0 ? unit : Math.max(1, Math.ceil(safe / unit)) * unit;
      break;
    }
    case '4bars': {
      const unit = barTicks * 4;
      targetTick = safe === 0 ? unit : Math.max(1, Math.ceil(safe / unit)) * unit;
      break;
    }
    case 'sceneEnd': {
      if (
        typeof params.sceneEndTick === 'number' &&
        Number.isFinite(params.sceneEndTick) &&
        params.sceneEndTick >= safe
      ) {
        targetTick = Math.round(params.sceneEndTick);
      } else {
        targetTick = safe === 0 ? barTicks : Math.max(1, Math.ceil(safe / barTicks)) * barTicks;
      }
      break;
    }
    case '1bar':
    default: {
      targetTick = safe === 0 ? barTicks : Math.max(1, Math.ceil(safe / barTicks)) * barTicks;
      break;
    }
  }

  const targetBar = Math.floor(targetTick / barTicks) + 1;
  return { targetTick, targetBar, quantize };
}

export function getLaunchQuantizeLabel(quantize?: SceneLaunchQuantize): string {
  return (
    SCENE_LAUNCH_QUANTIZE_OPTIONS.find((o) => o.id === (quantize ?? '1bar'))?.shortLabel ?? '1 Bar'
  );
}
