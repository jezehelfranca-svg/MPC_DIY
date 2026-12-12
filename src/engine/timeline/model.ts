/**
 * PR 08 — Multitrack Arrangement Timeline & MIDI Recording data model.
 *
 * Uses 480 PPQ (matching Flow & Harmony MIDI writer):
 * - 1 quarter note = 480 ticks
 * - 1 sixteenth    = 120 ticks
 * - 1 bar (4/4)    = 1920 ticks
 */
import type { PadAccentColor } from '../sequencerLogic';
import type { InstrumentId } from '../harmony/types';

export type TrackKind = 'chords' | 'arp' | 'bass' | 'drums' | 'keys' | 'pads';

export type TrackInputSource = 'none' | 'keys' | 'pads' | 'both';

export interface TimelineTrack {
  id: string;
  name: string;
  kind: TrackKind;
  color: PadAccentColor;
  inputSource: TrackInputSource;
  armed: boolean;
  monitor: boolean;
  muted: boolean;
  solo: boolean;
  /** Per-track gain (0..1.4, 1.0 = unity). */
  gain: number;
  /** Stereo pan (-1..1, 0 = center). */
  pan: number;
  /** Reverb aux send (0..1). */
  reverbSend: number;
  /** Delay aux send (0..1). */
  delaySend: number;
  /** Sound target: 'synth', 'kit', or a Harmony Lab InstrumentId. */
  instrument: InstrumentId | 'synth' | 'kit';
  /** Zero-based MIDI channel (0..15; 9 = drums). */
  midiChannel: number;
  /** General MIDI program number (0..127). */
  midiProgram: number;
}

export interface RecordedMidiNote {
  id: string;
  midi: number; // 0..127
  /** Raw recorded tick offset relative to clip startTick (always preserved losslessly). */
  rawStartTick: number;
  /** Active quantized or unquantized tick offset relative to clip startTick. */
  startTick: number;
  /** Duration in ticks (480 PPQ). */
  durationTicks: number;
  /** Normalized velocity 0..1. */
  velocity: number;
  /** Zero-based MIDI channel. */
  channel: number;
  /** Optional drum pad ID if recorded/mapped to a specific MPC pad. */
  padId?: string;
}

export interface RecordedMidiCc {
  id: string;
  /** Tick offset relative to clip startTick. */
  tick: number;
  /** 'cc' (controller number 0..127) or 'pitchBend' (-8192..8191). */
  kind: 'cc' | 'pitchBend';
  controller?: number;
  value: number;
}

export type ClipEditScope = 'copy' | 'linked';

export interface TimelineClip {
  id: string;
  trackId: string;
  name: string;
  sourceSceneId?: string;
  sourceRevision: number;
  /**
   * When set, clips sharing the same `linkedSourceId` represent occurrences of the
   * same musical section. Editing with scope `'copy'` (the default) clears
   * `linkedSourceId` on this clip so earlier occurrences stay untouched.
   */
  linkedSourceId?: string;
  /** Start tick on the arrangement timeline. */
  startTick: number;
  /** Source tick offset into the clip content (for start trimming). */
  sourceOffsetTicks: number;
  /** Visible clip length on the arrangement timeline in ticks. */
  lengthTicks: number;
  /** Per-clip gain multiplier (0..1.5). */
  gain: number;
  muted: boolean;
  /** When true, content repeats to fill lengthTicks beyond its base loop length. */
  loop: boolean;
  /** Base loop length in ticks (used when loop === true). */
  loopLengthTicks: number;
  /** Active quantization grid in ticks (0 = raw/unquantized). */
  quantizeGridTicks: number;
  notes: RecordedMidiNote[];
  controllers?: RecordedMidiCc[];
}

export interface TimelineSectionMarker {
  id: string;
  tick: number;
  name: string;
  sceneId: string;
  color: PadAccentColor;
}

export interface TimelineSession {
  id: string;
  name: string;
  sourceType: 'plan' | 'take' | 'custom';
  sourceTakeId?: string;
  bpm: number;
  swing: number;
  totalTicks: number;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  sectionMarkers: TimelineSectionMarker[];
}
