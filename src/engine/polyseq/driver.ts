import {
  collectEvents,
  createPlayerState,
  evolveLaneInState,
  resetEvolvedInState,
  type PlayerState,
  type PolyEvent,
} from './player';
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

interface PendingSwitch {
  atTime: number;
  commit: () => void;
}

/**
 * Lookahead scheduler for a PolyPattern. The pattern is read through `getPattern` on every tick,
 * so lane edits (length, division, steps, mute) take effect live without restarting.
 */
export class PolySeqDriver {
  private state: PlayerState | null = null;
  private handle: unknown = null;
  private ccByLane = new Map<string, Record<number, number>>();
  private pendingSwitch: PendingSwitch | null = null;

  constructor(
    private readonly getPattern: () => PolyPattern,
    private readonly deps: PolyDriverDeps
  ) {}

  get running(): boolean {
    return this.state !== null;
  }

  get hasQueuedSwitch(): boolean {
    return this.pendingSwitch !== null;
  }

  start(): void {
    if (this.state) return;
    this.state = createPlayerState(this.deps.now() + POLY_START_OFFSET_SEC);
    this.ccByLane.clear();
    this.pendingSwitch = null;
    this.loop();
  }

  stop(): void {
    this.state = null;
    this.pendingSwitch = null;
    if (this.handle != null) (this.deps.clearTimer ?? ((h) => clearTimeout(h as number)))(this.handle);
    this.handle = null;
  }

  /** Restart every lane from step 1 at the next scheduling moment (Sequentive Re-Align / pattern entry). */
  resetPhase(atTime?: number): void {
    if (!this.state) return;
    const t = atTime ?? this.deps.now() + POLY_START_OFFSET_SEC;
    this.state = createPlayerState(t);
    this.ccByLane.clear();
  }

  /**
   * Queue a pattern switch to happen seamlessly on the next bar boundary (`barBeats`, default 4 beats)
   * without losing the beat (Sequentive "Next Bar" mode).
   */
  queueSwitch(commit: () => void, barBeats = 4): number {
    if (!this.state) {
      commit();
      return this.deps.now();
    }
    const pattern = this.getPattern();
    const barSec = (60 / Math.max(1, pattern.bpm)) * Math.max(1, barBeats);
    const now = this.deps.now();
    const elapsed = Math.max(0, now - this.state.startTime);
    const nextBarIndex = Math.floor(elapsed / barSec) + 1;
    const atTime = this.state.startTime + nextBarIndex * barSec;
    this.pendingSwitch = { atTime, commit };
    return atTime;
  }

  cancelQueuedSwitch(): void {
    this.pendingSwitch = null;
  }

  /** Trigger one immediate deterministic evolution pass on live state (all evolving lanes or one lane). */
  evolveNow(laneId?: string): void {
    if (!this.state) return;
    evolveLaneInState(this.state, this.getPattern(), laneId);
  }

  /** Reset live evolved mutations back to the authored pattern (all lanes or one lane). */
  resetEvolved(laneId?: string): void {
    if (!this.state) return;
    resetEvolvedInState(this.state, laneId);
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
    this.pendingSwitch = null;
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
        steps: ov.steps.map((s) => ({ ...s, ...(s.notes ? { notes: [...s.notes] } : {}) })),
        ccLanes: lane.ccLanes.map((c, i) => ({ ...c, values: [...(ov.cc[i] ?? c.values)] })),
      };
    });
  }

  /** Run one scheduling pass (exposed for tests). */
  tick(): void {
    if (!this.state) return;
    const windowEnd = this.deps.now() + POLY_LOOKAHEAD_SEC;
    const pending = this.pendingSwitch;

    if (pending && pending.atTime <= windowEnd) {
      // Finish scheduling events strictly before the bar boundary on the outgoing pattern
      const preEvents = collectEvents(this.state, this.getPattern(), pending.atTime - 1e-6);
      this.dispatchEvents(preEvents);
      // Commit the queued pattern switch cleanly at the exact bar boundary
      this.pendingSwitch = null;
      pending.commit();
      this.state = createPlayerState(pending.atTime);
      this.ccByLane.clear();
      const postEvents = collectEvents(this.state, this.getPattern(), windowEnd);
      this.dispatchEvents(postEvents);
      return;
    }

    const events = collectEvents(this.state, this.getPattern(), windowEnd);
    this.dispatchEvents(events);
  }

  private dispatchEvents(events: PolyEvent[]): void {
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
