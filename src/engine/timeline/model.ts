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
import type { TempoChangeEvent, TimeSignatureEvent } from './musicalTiming';
import type { TrackOutputRoute } from '../audioRouting';

export type TrackKind = 'chords' | 'arp' | 'bass' | 'drums' | 'keys' | 'pads' | 'audio';

export type TrackInputSource = 'none' | 'keys' | 'pads' | 'both' | 'audio';

export type AudioStretchMode = 'off' | 'repitch' | 'granular';

export interface AudioLoopEditConfig {
  /** Whether loop warp / trim / fade editing is active on this take/clip. */
  enabled: boolean;
  /** Non-destructive bypass: restores untouched source audio immediately without losing settings. */
  bypass: boolean;
  /** Detected or user-entered original loop tempo (40..240 BPM). */
  sourceBpm: number;
  /** Musical length of one loop cycle in bars (e.g. 1, 2, 4, 8). */
  barsCount: number;
  /** Number of consecutive bar-locked loop cycles (1..16) with zero cumulative drift. */
  loopRepeats: number;
  /** When true, loop automatically tracks the project timeline BPM. */
  followProjectTempo: boolean;
  /** Time-stretch engine: pitch-preserving granular/WSOLA, classic repitch, or off. */
  stretchMode: AudioStretchMode;
  /** Non-destructive trim start in seconds relative to original source audio. */
  trimStartSec: number;
  /** Non-destructive trim end in seconds relative to original source audio. */
  trimEndSec: number;
  /** Non-destructive fade-in duration in seconds (0..2). */
  fadeInSec: number;
  /** Non-destructive fade-out duration in seconds (0..2). */
  fadeOutSec: number;
  /** Transient detection sensitivity (0.1..1.0). */
  transientSensitivity: number;
  /** Detected or user-edited transient onset timestamps in seconds (source audio time). */
  transientMarkersSec: number[];
  /** True when rendered & frozen to a pre-stretched buffer (zero live DSP stretch overhead). */
  frozen: boolean;
  /** Frozen rendered audio asset ID (source `audioAssetId` always remains intact). */
  frozenAudioAssetId?: string;
  /** Waveform peaks of the frozen rendered loop. */
  frozenWaveformPeaks?: number[];
  /** Target BPM used when generating the current frozen buffer. */
  frozenAtBpm?: number;
  /** Duration in seconds of the frozen rendered loop buffer. */
  frozenDurationSec?: number;
  /** Measured CPU render time in milliseconds for the last stretch/freeze render. */
  lastRenderCpuMs?: number;
  /** Measured realtime CPU load percentage (`renderMs / outputDurationMs * 100`). */
  lastRenderRealtimePercent?: number;
}

export interface AudioTakeLane {
  id: string;
  name: string;
  /** References an entry in `project.audioAssets` / IndexedDB `audio` store. */
  audioAssetId: string;
  recordedAt: string;
  /** Timeline tick where this recorded take begins (after latency compensation). */
  startTick: number;
  /** Timeline length of this take in 480-PPQ ticks. */
  lengthTicks: number;
  /** Source audio duration in seconds. */
  durationSec: number;
  sampleRate: number;
  channels: number;
  /** Round-trip recording latency compensation applied in milliseconds. */
  latencyCompMs: number;
  /** Compact normalized amplitude peaks (0..1) for fast waveform rendering. */
  waveformPeaks: number[];
  muted?: boolean;
  /** Non-destructive loop editing, time-stretch, transient markers, trim/fades, and freeze state. */
  loopEdit?: AudioLoopEditConfig;
}

export interface AudioCompRegion {
  id: string;
  /** References `AudioTakeLane.id` on the owning track. */
  takeId: string;
  /** Half-open timeline range `[startTick, endTick)` in 480-PPQ ticks. */
  startTick: number;
  endTick: number;
  gain?: number;
  muted?: boolean;
}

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
  /** 3-band EQ low shelf gain @ 120 Hz in dB (-12..+12, undefined/0 = flat). */
  eqLowDb?: number;
  /** 3-band EQ mid peaking gain @ 1 kHz (Q 1.0) in dB (-12..+12, undefined/0 = flat). */
  eqMidDb?: number;
  /** 3-band EQ high shelf gain @ 8 kHz in dB (-12..+12, undefined/0 = flat). */
  eqHighDb?: number;
  /** Reverb aux send (0..1). */
  reverbSend: number;
  /** Delay aux send (0..1). */
  delaySend: number;
  /** Sound target: 'synth', 'kit', 'audio', or a Harmony Lab InstrumentId. */
  instrument: InstrumentId | 'synth' | 'kit' | 'audio';
  /** Optional WAM 2.0 instrument plugin ID (overrides `instrument` when set). */
  instrumentPluginId?: string;
  /** Zero-based MIDI channel (0..15; 9 = drums). */
  midiChannel: number;
  /** General MIDI program number (0..127). */
  midiProgram: number;
  /** Audio track input device ID (empty string = system default microphone). */
  audioInputDeviceId?: string;
  /** Round-trip latency compensation in ms for audio overdubs on this track. */
  latencyOffsetMs?: number;
  /** Non-destructive recorded/imported audio take lanes (for `kind === 'audio'`). */
  takeLanes?: AudioTakeLane[];
  /** Active non-destructive phrase comping regions referencing `takeLanes`. */
  compRegions?: AudioCompRegion[];
  /** UI hint: whether the track's take lanes & comping drawer is expanded. */
  takeLanesExpanded?: boolean;
  /** Hardware output route (default `'main'`). Direct routes only sound in `main-and-tracks` output mode. */
  outputRoute?: TrackOutputRoute;
  /** When true (and the route is a direct out that fits the device), the track is removed from the Main 1-2 mix. */
  routeRemoveFromMain?: boolean;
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
  /** Defaults to `'midi'` when omitted for full backward compatibility. */
  clipType?: 'midi' | 'audio';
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
  /** Optional per-clip instrument override when a scene's Harmony Lab instrument differs from the track default. */
  instrument?: InstrumentId | 'synth' | 'kit' | 'audio';
  /** Optional audio clip references (when `clipType === 'audio'`). */
  audioAssetId?: string;
  audioOffsetSec?: number;
  audioDurationSec?: number;
  waveformPeaks?: number[];
  sourceTakeId?: string;
  /** Projected non-destructive loop editing config from the owning take lane. */
  loopEdit?: AudioLoopEditConfig;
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
  /** Optional arrangement loop region toggle & bounds (480 PPQ). */
  loopEnabled?: boolean;
  loopStartTick?: number;
  loopEndTick?: number;
  /** Optional punch-in / punch-out recording range (480 PPQ). */
  punchInEnabled?: boolean;
  punchInTick?: number;
  punchOutTick?: number;
  /** Release 4: Optional tempo change map (step jumps & smooth BPM ramps). */
  tempoMap?: TempoChangeEvent[];
  /** Release 4: Optional odd time signature & mid-song meter change map. */
  timeSignatures?: TimeSignatureEvent[];
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  sectionMarkers: TimelineSectionMarker[];
}
