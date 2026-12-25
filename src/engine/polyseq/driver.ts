import { collectEvents, createPlayerState, type PlayerState, type PolyEvent } from './player';
import { laneStepSec, type PolyLane, type PolyPattern } from './types';

export const POLY_TICK_MS = 25;
export const POLY_LOOKAHEAD_SEC = 0.12;
export const POLY_START_OFFSET_SEC = 0.06;

export interface PolyDriverDeps {
  /** Audio clock in seconds. */
  now: () => number;
  /** Receives each event slightly before its audio time (schedule it at `event.time`). */
  onEvent: (e: PolyEvent, ccState: Readonly<Record<number, number>>) => void;
  /** Fires when the lane step that is audible changes (called at the audio time via the UI timer). */
  onPlayhead?: (laneId: string, step: number, time: number) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
}

/**
 * Lookahead scheduler for a PolyPattern. The pattern is read through `getPattern` on every tick,
 * so lane edits (length, division, steps, mute) take effect live without restarting.
 */
export class PolySeqDriver {
  private state: PlayerState | null = null;
  private handle: unknown = null;
  private ccByLane = new Map<string, Record<number, number>>();

  constructor(
    private readonly getPattern: () => PolyPattern,
    private readonly deps: PolyDriverDeps
  ) {}

  get running(): boolean {
    return this.state !== null;
  }

  start(): void {
    if (this.state) return;
    this.state = createPlayerState(this.deps.now() + POLY_START_OFFSET_SEC);
    this.ccByLane.clear();
    this.loop();
  }

  stop(): void {
    this.state = null;
    if (this.handle != null) (this.deps.clearTimer ?? ((h) => clearTimeout(h as number)))(this.handle);
    this.handle = null;
  }

  /** Restart every lane from step 1 at the next scheduling moment (used when the play target switches). */
  resetPhase(): void {
    if (!this.state) return;
    this.state = createPlayerState(this.deps.now() + POLY_START_OFFSET_SEC);
    this.ccByLane.clear();
  }

  /**
   * Jump every lane to the position `beats` quarter-notes from the start of the cycle (Song Position Pointer).
   * Each lane lands on the step it would be on after that long, so the polyrhythm stays in phase with a master.
   */
  seekBeats(beats: number): void {
    if (!this.state) return;
    const start = this.deps.now() + POLY_START_OFFSET_SEC;
    const pattern = this.getPattern();
    this.state = createPlayerState(start);
    this.ccByLane.clear();
    const b = Math.max(0, beats);
    for (const lane of pattern.lanes) {
      const stepSec = laneStepSec(pattern.bpm, lane.division);
      const pos = (b * 60) / pattern.bpm / stepSec; // lane steps elapsed
      const whole = Math.floor(pos + 1e-9);
      const frac = pos - whole;
      const nextAbs = frac < 1e-6 ? whole : whole + 1;
      this.state.clocks[lane.id] = {
        step: nextAbs % lane.length,
        time: start + (frac < 1e-6 ? 0 : (1 - frac) * stepSec),
        loopCount: Math.floor(nextAbs / lane.length),
      };
    }
  }

  /** The playing pattern's lanes with the current evolved steps and CC baked in, for snapshots. */
  snapshotLanes(): PolyLane[] {
    const pattern = this.getPattern();
    return pattern.lanes.map((lane) => {
      const ov = this.state?.evolved[lane.id];
      if (!ov) return lane;
      return {
        ...lane,
        steps: ov.steps.map((s) => ({ ...s })),
        ccLanes: lane.ccLanes.map((c, i) => ({ ...c, values: [...(ov.cc[i] ?? c.values)] })),
      };
    });
  }

  /** Run one scheduling pass (exposed for tests). */
  tick(): void {
    if (!this.state) return;
    const events = collectEvents(this.state, this.getPattern(), this.deps.now() + POLY_LOOKAHEAD_SEC);
    for (const e of events) {
      let cc = this.ccByLane.get(e.laneId);
      if (!cc) this.ccByLane.set(e.laneId, (cc = {}));
      if (e.type === 'cc') cc[e.cc] = e.value;
      this.deps.onEvent(e, cc);
      if (e.type === 'note' || e.type === 'cc') this.deps.onPlayhead?.(e.laneId, e.step, e.time);
    }
  }

  private loop = (): void => {
    if (!this.state) return;
    this.tick();
    this.handle = (this.deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms)))(this.loop, POLY_TICK_MS);
  };
}
