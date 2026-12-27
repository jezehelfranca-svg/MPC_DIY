import type { InstrumentId, NoteEvent, PartId } from './types';
import { playNote, type Voice } from './instruments';

export interface SchedulerPart {
  part: PartId;
  notes: NoteEvent[];
  instrument: InstrumentId;
  /** Optional WAM 2.0 instrument plugin ID; when set, notes route via `onScheduleWamNote`. */
  wamPluginId?: string;
  volume: number;
  muted: boolean;
  /** Sustained instruments follow the sounding notes on this loop's audio clock. */
  followNotes?: (notes: NoteEvent[], volume: number, cycle: number) => void;
}

export interface DueNote {
  note: NoteEvent;
  absBeat: number;
}

/**
 * Pure window math: all notes whose absolute beat (k*loopBeats + note.time) lies in [fromBeat, toBeat).
 * Results are sorted by absBeat.
 */
export function collectDueNotes(
  notes: NoteEvent[],
  loopBeats: number,
  fromBeat: number,
  toBeat: number,
): DueNote[] {
  const out: DueNote[] = [];
  if (!(loopBeats > 0) || toBeat <= fromBeat) return out;
  const firstLoop = Math.max(0, Math.floor(fromBeat / loopBeats));
  const lastLoop = Math.floor((toBeat - 1e-9) / loopBeats);
  for (let k = firstLoop; k <= lastLoop; k++) {
    const base = k * loopBeats;
    for (const note of notes) {
      if (note.time < 0 || note.time >= loopBeats) continue;
      const absBeat = base + note.time;
      if (absBeat >= fromBeat && absBeat < toBeat) out.push({ note, absBeat });
    }
  }
  out.sort((a, b) => a.absBeat - b.absBeat);
  return out;
}

interface ActiveVoice {
  voice: Voice;
  part: PartId;
}

const LOOKAHEAD_SEC = 0.12;
const TICK_MS = 25;
const START_OFFSET = 0.05;

export class LoopScheduler {
  private parts: SchedulerPart[] = [];
  private loopBeats = 4;
  private bpm = 120;
  private playing = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ctx: AudioContext | null = null;
  /** ctx time at which absolute beat `anchorBeat` occurs. */
  private anchorTime = 0;
  private anchorBeat = 0;
  private scheduledUntil = 0;
  private partGains = new Map<PartId, GainNode>();
  private active: ActiveVoice[] = [];

  constructor(
    private getContext: () => AudioContext | null,
    private getDestination: () => AudioNode | null,
    private getDrumDestination?: () => AudioNode | null,
    private onScheduleWamNote?: (
      part: PartId,
      pluginId: string,
      midi: number,
      velocity: number,
      when: number,
      durationSec: number,
    ) => void,
    private onStopWamNotes?: () => void,
  ) {}

  setParts(parts: SchedulerPart[], loopBeats: number): void {
    for (const old of this.parts) {
      if (old.followNotes && !parts.some((p) => p.followNotes === old.followNotes)) {
        old.followNotes([], 0, 0);
      }
    }
    this.parts = parts.map((p) => ({ ...p }));
    if (loopBeats > 0) this.loopBeats = loopBeats;
    for (const p of this.parts) {
      const g = this.partGains.get(p.part);
      if (g && this.ctx) g.gain.setTargetAtTime(p.muted ? 0 : clamp01(p.volume), this.ctx.currentTime, 0.01);
    }
  }

  setBpm(bpm: number): void {
    const next = Math.max(20, Math.min(400, bpm));
    if (this.playing && this.ctx) {
      const now = this.ctx.currentTime;
      const beatNow = this.anchorBeat + ((now - this.anchorTime) * this.bpm) / 60;
      this.anchorBeat = beatNow;
      this.anchorTime = now;
    }
    this.bpm = next;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  start(): void {
    if (this.playing) return;
    const ctx = this.getContext();
    const dest = this.getDestination();
    if (!ctx || !dest) return;
    this.ctx = ctx;
    this.playing = true;
    this.anchorTime = ctx.currentTime + START_OFFSET;
    this.anchorBeat = 0;
    this.scheduledUntil = 0;
    for (const g of this.partGains.values()) g.disconnect();
    this.partGains.clear();
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.tick();
  }

  stop(): void {
    if (!this.playing) return;
    this.playing = false;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    const ctx = this.ctx;
    if (ctx) {
      const t = ctx.currentTime;
      for (const a of this.active) a.voice.stop(t);
      const gains = [...this.partGains.values()];
      setTimeout(() => gains.forEach((g) => g.disconnect()), 100);
    }
    this.active = [];
    this.partGains.clear();
    for (const part of this.parts) part.followNotes?.([], 0, 0);
    this.onStopWamNotes?.();
  }

  /** Current position within the loop, in beats (0..loopBeats). */
  getPositionBeats(): number {
    if (!this.playing || !this.ctx) return 0;
    const beat = this.anchorBeat + ((this.ctx.currentTime - this.anchorTime) * this.bpm) / 60;
    if (beat <= 0) return 0;
    return beat % this.loopBeats;
  }

  private gainFor(ctx: AudioContext, dest: AudioNode, p: SchedulerPart): GainNode {
    let g = this.partGains.get(p.part);
    if (!g) {
      g = ctx.createGain();
      g.gain.value = p.muted ? 0 : clamp01(p.volume);
      const drumBus = p.part === 'drums' ? this.getDrumDestination?.() : null;
      g.connect(drumBus ?? dest);
      this.partGains.set(p.part, g);
    }
    return g;
  }

  private tick(): void {
    const ctx = this.ctx;
    const dest = this.getDestination();
    if (!this.playing || !ctx || !dest) return;
    const now = ctx.currentTime;
    const beat = this.anchorBeat + ((now - this.anchorTime) * this.bpm) / 60;
    for (const p of this.parts) {
      if (!p.followNotes || beat < 0) continue;
      const position = beat % this.loopBeats;
      const sounding = p.muted ? [] : p.notes.filter((n) => n.time <= position && position < n.time + n.duration);
      p.followNotes(sounding, p.muted ? 0 : p.volume, Math.floor(beat / this.loopBeats));
    }
    const horizon = this.anchorBeat + ((now + LOOKAHEAD_SEC - this.anchorTime) * this.bpm) / 60;
    if (horizon > this.scheduledUntil) {
      const secPerBeat = 60 / this.bpm;
      for (const p of this.parts) {
        if (p.followNotes) continue;
        const due = collectDueNotes(p.notes, this.loopBeats, this.scheduledUntil, horizon);
        if (due.length === 0) continue;
        const gain = this.gainFor(ctx, dest, p);
        for (const { note, absBeat } of due) {
          const when = Math.max(now, this.anchorTime + (absBeat - this.anchorBeat) * secPerBeat);
          if (p.wamPluginId && this.onScheduleWamNote) {
            if (!p.muted && p.volume > 0) {
              this.onScheduleWamNote(
                p.part,
                p.wamPluginId,
                note.midi,
                Math.min(1, note.velocity * clamp01(p.volume)),
                when,
                note.duration * secPerBeat,
              );
            }
            continue;
          }
          const voice = playNote(ctx, gain, p.instrument, note.midi, when, note.duration * secPerBeat, note.velocity);
          this.active.push({ voice, part: p.part });
        }
      }
      this.scheduledUntil = horizon;
    }
    this.active = this.active.filter((a) => a.voice.endTime > now);
  }
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/** One-shot chord audition. */
export function previewChord(
  ctx: BaseAudioContext,
  dest: AudioNode,
  instrument: InstrumentId,
  midis: number[],
  durationSec: number,
  velocity: number,
): Voice[] {
  const when = ctx.currentTime + 0.02;
  return midis.map((m) => playNote(ctx, dest, instrument, m, when, durationSec, velocity));
}
