/** Shared contracts for the Harmony Lab modules. Times and durations are in beats (quarter notes). */
import type { SoundDesignId } from '../soundDesignCatalog';

export interface NoteEvent {
  midi: number; // 0..127
  time: number; // start, in beats from loop start
  duration: number; // in beats
  velocity: number; // 0..1
}

export type PartId = 'chords' | 'arp' | 'bass' | 'drums';

export interface PartEvents {
  part: PartId;
  notes: NoteEvent[];
}

export type ClassicInstrumentId = 'keys' | 'pluck' | 'pad' | 'subBass' | 'bell' | 'stab';

/** Keys into PRESET_PATCHES (patchDesigner.ts). */
export type EdmInstrumentId =
  | 'electronight'
  | 'acidParty'
  | 'aliveMau5'
  | 'angryMan'
  | 'asperasHelix'
  | 'blackAshes'
  | 'brassCarnival'
  | 'brazilianFlow'
  | 'brokenBits'
  | 'catchMe'
  | 'chasingCar'
  | 'coinSweeper';

export type DrumInstrumentId =
  | 'kitMpc808'
  | 'kitElectro'
  | 'kitLofi'
  | 'kitHouse'
  | 'kitBoomBap'
  | 'kitTrapSub'
  | 'kitDnbBreak'
  | 'kitAcoustic'
  | 'kitAfroPerc'
  | 'kitSynthwave'
  | 'kitTechno'
  | 'kitJazzBrush';

export type SoundDesignInstrumentId = SoundDesignId;

export type InstrumentId = ClassicInstrumentId | EdmInstrumentId | DrumInstrumentId | SoundDesignInstrumentId;
