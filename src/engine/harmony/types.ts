/** Shared contracts for the Harmony Lab modules. Times and durations are in beats (quarter notes). */

export interface NoteEvent {
  midi: number; // 0..127
  time: number; // start, in beats from loop start
  duration: number; // in beats
  velocity: number; // 0..1
}

export type PartId = 'chords' | 'arp' | 'bass';

export interface PartEvents {
  part: PartId;
  notes: NoteEvent[];
}

export type InstrumentId = 'keys' | 'pluck' | 'pad' | 'subBass' | 'bell' | 'stab';
