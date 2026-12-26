/**
 * Shared input routing for the Emulators screen (FM-1 and DX7).
 * Pure helpers so the App wiring (MIDI keyboards, computer keys, on-screen keybed) stays testable.
 */

export type EmulatorViewKind = 'fm1' | 'dx7' | string;
export type EmulatorNoteTarget = 'fm1' | 'dx7';

/** Which emulator should receive live notes right now, or null when notes belong to the normal synth. */
export function resolveEmulatorNoteTarget(
  activeScreen: string,
  emulatorView: EmulatorViewKind,
  fm1Running: boolean
): EmulatorNoteTarget | null {
  if (activeScreen !== 'fm1') return null;
  if (emulatorView === 'dx7') return 'dx7';
  if (emulatorView === 'fm1' && fm1Running) return 'fm1';
  return null;
}

/** MIDI pitch-bend message (14-bit). `semitones` is clamped to +/- `rangeSemitones`. */
export function encodeMidiPitchBend(channel1to16: number, semitones: number, rangeSemitones = 2): number[] {
  const ch = Math.min(16, Math.max(1, Math.trunc(channel1to16))) - 1;
  const norm = Math.max(-1, Math.min(1, semitones / rangeSemitones));
  const raw = Math.max(0, Math.min(16383, Math.round(8192 + norm * 8191)));
  return [0xe0 | ch, raw & 0x7f, (raw >> 7) & 0x7f];
}

/**
 * Remembers which MIDI note each held computer key started, so a key-up always releases
 * the note it pressed even if the octave changed while it was held.
 */
export class HeldKeyNotes {
  private held = new Map<string, number>();

  press(key: string, midi: number): boolean {
    if (this.held.has(key)) return false;
    this.held.set(key, midi);
    return true;
  }

  release(key: string): number | null {
    const midi = this.held.get(key);
    if (midi === undefined) return null;
    this.held.delete(key);
    return midi;
  }

  releaseAll(): number[] {
    const notes = [...this.held.values()];
    this.held.clear();
    return notes;
  }

  get size(): number {
    return this.held.size;
  }
}
