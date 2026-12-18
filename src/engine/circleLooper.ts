import type { LiveLoopCaptureSource, LiveLoopLengthBars, LiveLoopPadStatus, LiveLoopRecMode } from './liveLoop';

export const CIRCLE_LOOP_COUNT = 16;

export type CircleColorId =
  | 'rose'
  | 'amber'
  | 'sky'
  | 'emerald'
  | 'violet'
  | 'orange'
  | 'cyan'
  | 'lime';

export const CIRCLE_COLOR_PALETTE: readonly CircleColorId[] = [
  'rose',
  'amber',
  'sky',
  'emerald',
  'violet',
  'orange',
  'cyan',
  'lime',
] as const;

export interface CircleLoopSlot {
  /** Stable slot ID: 'L01' .. 'L16' */
  id: string;
  /** 0-based index 0..15 */
  index: number;
  /** User-editable label */
  name: string;
  /** Ring accent color */
  color: CircleColorId;
  /** Current transport / capture status */
  status: LiveLoopPadStatus;
  /** Whether a recorded AudioBuffer exists for this circle */
  hasAudio: boolean;
  /** Requested bar length when armed/recording (0 = free) */
  lengthBars: LiveLoopLengthBars;
  /** Actual bar length of the stored loop */
  recordedBars: number;
  /** BPM at which the loop was captured */
  recordedBpm: number;
  /** 0..1 radial playback/recording sweep progress */
  progress: number;
  /** Normalized radial waveform ring peaks (0..1, length = WAVEFORM_RING_BINS) */
  waveformPeaks: number[];
  /** Per-circle volume 0..1 */
  volume: number;
  /** Per-circle mute flag */
  muted: boolean;
  /** Per-circle solo flag */
  solo: boolean;
  /** True when layering an overdub pass on top of existing loop */
  isOverdub: boolean;
  /** True when an undo buffer is stored for the previous overdub pass */
  canUndo: boolean;
  /** Capture source used when arming */
  captureSource: LiveLoopCaptureSource;
  /** AudioContext time of scheduled bar transition */
  transitionAt?: number;
  /** AudioContext time the current loop pass or recording started */
  loopStartAt?: number;
  /** Monotonic state token to guard async commits */
  token: number;
}

export const WAVEFORM_RING_BINS = 48;

const DEFAULT_ROW_COLORS: readonly CircleColorId[] = [
  'rose',
  'amber',
  'sky',
  'emerald',
];

/** Creates the initial 16 empty loop recorder circles (`L01`..`L16`). */
export function createInitialCircleLoops(
  defaultBars: LiveLoopLengthBars = 4,
  defaultSource: LiveLoopCaptureSource = 'all',
): CircleLoopSlot[] {
  return Array.from({ length: CIRCLE_LOOP_COUNT }, (_, index) => {
    const num = String(index + 1).padStart(2, '0');
    const rowColor = DEFAULT_ROW_COLORS[Math.floor(index / 4) % DEFAULT_ROW_COLORS.length];
    return {
      id: `L${num}`,
      index,
      name: `Loop ${index + 1}`,
      color: rowColor,
      status: 'empty',
      hasAudio: false,
      lengthBars: defaultBars,
      recordedBars: 0,
      recordedBpm: 0,
      progress: 0,
      waveformPeaks: [],
      volume: 0.9,
      muted: false,
      solo: false,
      isOverdub: false,
      canUndo: false,
      captureSource: defaultSource,
      token: 0,
    };
  });
}

/**
 * Computes effective playback gain for a circle loop considering mute and
 * global solo precedence (if any circle is soloed, non-soloed circles output 0).
 */
export function resolveCircleEffectiveGain(
  circle: Pick<CircleLoopSlot, 'volume' | 'muted' | 'solo'>,
  anySoloed: boolean,
): number {
  if (circle.muted) return 0;
  if (anySoloed && !circle.solo) return 0;
  if (!Number.isFinite(circle.volume)) return 0;
  return Math.max(0, Math.min(1, circle.volume));
}

/**
 * Computes the SVG `stroke-dashoffset` for a circular progress ring.
 * Progress is clamped to [0, 1].
 */
export function computeRingArcDashOffset(progress: number, circumference: number): number {
  if (!(circumference > 0) || !Number.isFinite(progress)) return Math.max(0, circumference);
  const clamped = Math.max(0, Math.min(1, progress));
  return circumference * (1 - clamped);
}

/**
 * Downsamples a PCM Float32Array into `bins` normalized amplitude peaks (0..1)
 * for drawing a Loopy-Pro-style radial waveform ring inside a loop circle.
 */
export function extractRadialWaveformPeaks(
  channelData: Float32Array,
  bins = WAVEFORM_RING_BINS,
): number[] {
  if (bins <= 0 || channelData.length === 0) return [];
  const raw: number[] = new Array(bins);
  let maxPeak = 0;
  const step = channelData.length / bins;

  for (let b = 0; b < bins; b++) {
    const start = Math.floor(b * step);
    const end = Math.max(start + 1, Math.min(channelData.length, Math.floor((b + 1) * step)));
    let peak = 0;
    // Stride through very long buffers so peak extraction stays sub-millisecond
    const stride = Math.max(1, Math.floor((end - start) / 128));
    for (let i = start; i < end; i += stride) {
      const v = Math.abs(channelData[i]);
      if (v > peak) peak = v;
    }
    raw[b] = peak;
    if (peak > maxPeak) maxPeak = peak;
  }

  const norm = maxPeak > 0.02 ? maxPeak : 1;
  return raw.map((v) => Number(Math.min(1, v / norm).toFixed(3)));
}

export const DEFAULT_INPUT_TRIGGER_THRESHOLD = 0.008;

/**
 * Scans a stereo PCM block and returns the first sample index where either channel's
 * absolute amplitude reaches `threshold`, or `-1` if the block is silent.
 * Used for input-triggered live loop recording so recording waits until the user
 * actually plays a pad, keyboard note, synth, or mic/USB audio.
 */
export function findAudioInputOnsetIndex(
  left: Float32Array,
  right: Float32Array,
  threshold = DEFAULT_INPUT_TRIGGER_THRESHOLD,
): number {
  const len = Math.min(left.length, right.length);
  const minAmp = Math.max(0.0005, threshold);
  for (let i = 0; i < len; i++) {
    if (Math.abs(left[i]) >= minAmp || Math.abs(right[i]) >= minAmp) {
      return i;
    }
  }
  return -1;
}

/**
 * Human-readable status text paired with semantic state so state is never
 * communicated by color alone.
 */
export function getCircleStatusLabel(
  status: LiveLoopPadStatus,
  isOverdub: boolean,
  hasAudio: boolean,
  waitingForInput = false,
): string {
  switch (status) {
    case 'armed':
      if (waitingForInput) return isOverdub ? 'OVD WAIT' : 'WAIT INPUT';
      return isOverdub ? 'OVD ARM' : 'ARMED';
    case 'recording':
      return isOverdub ? 'OVERDUB' : 'REC';
    case 'playing':
      return 'PLAY';
    case 'queued-start':
      return 'NEXT';
    case 'queued-stop':
      return 'STOPPING';
    case 'stopped':
      return hasAudio ? 'STOPPED' : 'EMPTY';
    case 'empty':
    default:
      return 'TAP REC';
  }
}

/**
 * Returns the tap action for one of the 16 circular loop recorders.
 */
export function resolveCircleTapAction(
  status: LiveLoopPadStatus,
  hasAudio: boolean,
  tapMode: LiveLoopRecMode,
):
  | 'arm-record'
  | 'arm-overdub'
  | 'cancel-arm'
  | 'finish-record'
  | 'toggle-stop'
  | 'toggle-start'
  | 'cancel-queue' {
  switch (status) {
    case 'armed':
      return 'cancel-arm';
    case 'recording':
      return 'finish-record';
    case 'playing':
      return tapMode === 'overdub' ? 'arm-overdub' : 'toggle-stop';
    case 'stopped':
      return hasAudio ? 'toggle-start' : 'arm-record';
    case 'queued-start':
    case 'queued-stop':
      return 'cancel-queue';
    case 'empty':
    default:
      return 'arm-record';
  }
}
