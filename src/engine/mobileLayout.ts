export type MobileDeckTab = 'pads' | 'keys' | 'screen' | 'fx';

export type KeybedOctaveMode = 'auto' | '1oct' | '2oct';

export const COMPACT_MOBILE_BREAKPOINT_PX = 640;
export const DESKTOP_WORKSTATION_BREAKPOINT_PX = 1024;
export const IOS_MIN_TOUCH_TARGET_PX = 44;

export interface MobileDeckItem {
  id: MobileDeckTab;
  label: string;
}

export const MOBILE_DECK_ITEMS: readonly MobileDeckItem[] = [
  { id: 'pads', label: 'Pads' },
  { id: 'keys', label: 'Keys' },
  { id: 'screen', label: 'Studio' },
  { id: 'fx', label: 'FX / Mix' },
] as const;

const SCREEN_SHORT_LABELS: Record<string, string> = {
  sampler: 'Sampler',
  chop: 'Chop',
  sequencer: 'Seq',
  pianoroll: 'Piano',
  pianoRoll: 'Piano',
  synth: 'Synth',
  orbit: 'Orbit',
  torus: 'Torus',
  mixer: 'Mixer',
  harmony: 'Harmony',
  loops: 'Loops',
};

/**
 * Returns a short, crisp label for the active workstation screen inside the
 * compact iPhone bottom dock.
 */
export function getScreenShortLabel(screenId: string): string {
  return SCREEN_SHORT_LABELS[screenId] ?? 'Studio';
}

/**
 * Detects iPhone / iPad / iPod touch devices, including iPadOS Safari which
 * reports a Macintosh user agent alongside multi-touch points.
 */
export function isIosDevice(userAgent: string, maxTouchPoints = 0): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) {
    return true;
  }
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) {
    return true;
  }
  return false;
}

/**
 * Detects whether the web app is running full-screen from the iPhone Home
 * Screen ("Add to Home Screen") or as a standalone PWA.
 */
export function isStandalonePwaMode(
  matchMediaStandalone: boolean,
  navigatorStandalone = false,
): boolean {
  return Boolean(matchMediaStandalone || navigatorStandalone);
}

/**
 * Resolves how many octaves the touch keybed should display.
 * On narrow iPhone screens (< 640px), defaults to 1 octave (8 white keys,
 * ~46px per key on 390px iPhone) so every key meets Apple's 44px touch target.
 */
export function resolveKeybedOctaveSpan(
  viewportWidth: number,
  preference: KeybedOctaveMode,
): 1 | 2 {
  if (preference === '1oct') return 1;
  if (preference === '2oct') return 2;
  return viewportWidth < COMPACT_MOBILE_BREAKPOINT_PX ? 1 : 2;
}

/**
 * When a user picks a studio screen from mobile shortcuts, switch the mobile
 * deck to the Studio screen view so the selection is immediately visible.
 */
export function resolveMobileDeckForScreenNavigation(
  _currentDeck: MobileDeckTab,
): MobileDeckTab {
  return 'screen';
}

export interface PointerNoteTransition {
  noteOn: string | null;
  noteOff: string | null;
}

/**
 * Pure multi-touch pointer tracker for touch piano keys and drum pads.
 * Tracks active notes per `pointerId` so multi-finger chords and simultaneous
 * pad strikes work cleanly on iPhone touchscreens, and sliding a single finger
 * across keys never releases a note still held by another finger.
 */
export class PointerNoteTracker {
  private readonly pointerToNote = new Map<number, string>();

  private countPointersHolding(note: string, excludePointerId?: number): number {
    let count = 0;
    for (const [pid, held] of this.pointerToNote.entries()) {
      if (pid !== excludePointerId && held === note) {
        count += 1;
      }
    }
    return count;
  }

  press(pointerId: number, note: string): PointerNoteTransition {
    const prev = this.pointerToNote.get(pointerId) ?? null;
    if (prev === note) {
      return { noteOn: null, noteOff: null };
    }

    let noteOff: string | null = null;
    if (prev !== null && this.countPointersHolding(prev, pointerId) === 0) {
      noteOff = prev;
    }

    const alreadyHeldByOther = this.countPointersHolding(note, pointerId) > 0;
    this.pointerToNote.set(pointerId, note);

    return {
      noteOn: alreadyHeldByOther ? null : note,
      noteOff,
    };
  }

  move(pointerId: number, nextNote: string | null): PointerNoteTransition {
    if (!this.pointerToNote.has(pointerId)) {
      return { noteOn: null, noteOff: null };
    }
    const prev = this.pointerToNote.get(pointerId) ?? null;
    if (nextNote === null) {
      const released = this.release(pointerId);
      return { noteOn: null, noteOff: released };
    }
    if (prev === nextNote) {
      return { noteOn: null, noteOff: null };
    }
    return this.press(pointerId, nextNote);
  }

  release(pointerId: number): string | null {
    const prev = this.pointerToNote.get(pointerId);
    if (prev === undefined) {
      return null;
    }
    this.pointerToNote.delete(pointerId);
    if (this.countPointersHolding(prev) === 0) {
      return prev;
    }
    return null;
  }

  releaseAll(): string[] {
    const unique = new Set<string>(this.pointerToNote.values());
    this.pointerToNote.clear();
    return Array.from(unique);
  }

  activeNotes(): string[] {
    return Array.from(new Set<string>(this.pointerToNote.values()));
  }

  size(): number {
    return this.pointerToNote.size;
  }
}
