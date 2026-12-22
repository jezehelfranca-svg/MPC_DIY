import { playNote, type Voice } from '../harmony/instruments';
import type { InstrumentId } from '../harmony/types';
import { ARRANGER_PPQ, ROLE_SPECS, selectionLength, type ArrangerDraft, type ArrangerRole } from './types';

export interface PreviewEvent {
  role: ArrangerRole;
  instrument: InstrumentId;
  midi: number;
  /** Seconds from preview start. */
  atSec: number;
  durationSec: number;
  velocity: number;
}

/** Flatten a draft into timed events using the draft's own tempo. Pure. */
export function draftPreviewEvents(draft: ArrangerDraft, roles?: ArrangerRole[]): PreviewEvent[] {
  const secPerTick = 60 / (draft.context.bpm * ARRANGER_PPQ);
  const only = roles ? new Set(roles) : null;
  const events: PreviewEvent[] = [];
  for (const part of draft.parts) {
    if (only && !only.has(part.role)) continue;
    const instrument = ROLE_SPECS[part.role].previewInstrument;
    for (const n of part.notes) {
      events.push({
        role: part.role,
        instrument,
        midi: n.midi,
        atSec: n.startTick * secPerTick,
        durationSec: n.durationTicks * secPerTick,
        velocity: n.velocity,
      });
    }
  }
  return events.sort((a, b) => a.atSec - b.atSec || a.midi - b.midi);
}

export function draftDurationSec(draft: ArrangerDraft): number {
  return selectionLength(draft.context.selection) * (60 / (draft.context.bpm * ARRANGER_PPQ));
}

export interface PreviewHandle {
  /** Silence every preview voice within a few milliseconds. Safe to call twice. */
  stop(): void;
  /** Audio-clock time when the preview ends on its own. */
  endsAt: number;
}

/**
 * Play a draft through built-in substitute sounds on a private gain node, so
 * stopping the preview never touches project playback voices.
 */
export function startDraftPreview(
  ctx: BaseAudioContext,
  destination: AudioNode,
  draft: ArrangerDraft,
  roles?: ArrangerRole[]
): PreviewHandle {
  const out = ctx.createGain();
  out.gain.value = 0.8;
  out.connect(destination);
  const t0 = ctx.currentTime + 0.08;
  const voices: Voice[] = [];
  for (const e of draftPreviewEvents(draft, roles)) {
    voices.push(playNote(ctx, out, e.instrument, e.midi, t0 + e.atSec, e.durationSec, e.velocity * 0.8));
  }
  let stopped = false;
  return {
    endsAt: t0 + draftDurationSec(draft),
    stop() {
      if (stopped) return;
      stopped = true;
      const now = ctx.currentTime;
      for (const v of voices) {
        try {
          v.stop(now);
        } catch {
          /* voice already ended */
        }
      }
      out.gain.cancelScheduledValues(now);
      out.gain.setValueAtTime(out.gain.value, now);
      out.gain.linearRampToValueAtTime(0, now + 0.03);
      setTimeout(() => {
        try {
          out.disconnect();
        } catch {
          /* already disconnected */
        }
      }, 80);
    },
  };
}
