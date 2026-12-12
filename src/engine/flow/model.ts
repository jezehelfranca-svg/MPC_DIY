/**
 * Branching Song Flow & Performance Take data model.
 *
 * Uses 480 ticks per quarter note (matching Harmony MIDI writer):
 * - 1 beat (quarter note) = 480 ticks
 * - 1 sixteenth-note step = 120 ticks
 * - 1 bar (4/4)           = 1920 ticks
 */
import type { PadAccentColor, SongBlock } from '../sequencerLogic';
import type { HarmonyNoteClip } from '../harmony/sceneBridge';
import type { SceneLaunchQuantize, TimeSignatureSpec } from '../timeline/musicalTiming';

export const TICKS_PER_QUARTER = 480;
export const TICKS_PER_SIXTEENTH = 120;
export const TICKS_PER_BAR = 1920; // 4/4 time

export type PlaybackSource = 'pattern' | 'song' | 'flow' | 'take' | 'timeline';

export type TransitionRule = 'default' | 'countedReturn' | 'alternate';

export const FLOW_END_TARGET = 'END' as const;

export interface FlowScene {
  id: string;
  name: string;
  /** Ordered block definitions belonging to this reusable scene. */
  blocks: SongBlock[];
  color: PadAccentColor;
  /** Optional explicit length in bars; when omitted, derived from blocks & layer stacks. */
  explicitBars?: number;
  /** PR 07: Optional native Harmony Lab clips attached to this scene. */
  harmonyClips?: HarmonyNoteClip[];
}

export interface FlowGraphNode {
  id: string;
  sceneId: string;
  /** Optional display label override; defaults to the scene's name. */
  label?: string;
  /** Local repeats of this node before evaluating outgoing exits (1..8). */
  localRepeats: number;
  /** Visual canvas coordinates; moving a node never changes playback order. */
  x: number;
  y: number;
}

export interface FlowTransition {
  id: string;
  sourceNodeId: string;
  /** Target FlowGraphNode.id or 'END' to stop musical events. */
  targetNodeId: string;
  rule: TransitionRule;
  /** Maximum traversals when rule === 'countedReturn' (e.g., 1 = return once). */
  limit?: number;
  /** Lower number = evaluated earlier among edges of the same rule. */
  priority: number;
  /** Optional label shown on the edge (e.g., "First pass", "Skip bridge"). */
  label?: string;
}

export interface FlowArrangement {
  /** Whether graph-based Flow mode is active for this project. */
  enabled: boolean;
  startNodeId: string;
  scenes: FlowScene[];
  nodes: FlowGraphNode[];
  transitions: FlowTransition[];
  /** When true, nodes with an 'alternate' transition take it instead of default (e.g., Skip Bridge). */
  useAlternateExits?: boolean;
  /** Optional Bank B slot assignments (up to 7 sceneIds; slot 8 is Hold). */
  bankBSlots?: (string | null)[];
  /** Release 4: Custom scene launch quantization interval (defaults to '1bar'). */
  launchQuantize?: SceneLaunchQuantize;
  /** Release 4: Optional global meter override (defaults to 4/4). */
  timeSignature?: TimeSignatureSpec;
}

export interface PendingSceneLaunch {
  /** Target node to enter (or first node matching sceneId). */
  nodeId: string;
  sceneId: string;
  /** Global timeline tick at which the transition will take effect. */
  targetTick: number;
  /** 1-based bar number for UI display. */
  targetBar: number;
  /** Active launch quantization interval used to schedule this launch. */
  quantize?: SceneLaunchQuantize;
}

export interface FlowRuntimeState {
  currentNodeId: string;
  currentSceneId: string;
  /** Step index (0-based 16th) within one pass of the current scene. */
  localStep: number;
  /** 0-based repeat index within the current node's localRepeats. */
  localRepeat: number;
  /** Global 16th step / tick elapsed since performance started. */
  globalTick: number;
  /** Highest tick already committed to the audio clock (exclusive). */
  scheduledThroughTick: number;
  /** Number of times each countedReturn transition ID has been traversed. */
  returnCounts: Record<string, number>;
  /** Pending manual scene launch quantized to the next eligible bar. */
  pendingLaunch: PendingSceneLaunch | null;
  /** A queued launch displaced an exit whose downbeat is still uncommitted. */
  deferredExit?: boolean;
  /** Natural transition to report once, when the next section actually starts. */
  entryReason?: TransitionReason;
  /** Hold repeats the whole active scene without consuming counted returns. */
  hold: boolean;
  /** Whether playback reached an explicit End node. */
  ended: boolean;
  /** Whether alternate exits are enabled for this run (e.g. Skip Bridge). */
  useAlternateExits: boolean;
}

export type TransitionReason =
  | 'start'
  | 'localRepeat'
  | 'holdRepeat'
  | 'countedReturn'
  | 'alternateExit'
  | 'defaultExit'
  | 'manualLaunch'
  | 'end'
  | 'noExit';

export interface TimedSectionSpan {
  /** Unique span ID inside a plan or take. */
  id: string;
  sceneId: string;
  nodeId: string;
  sceneName: string;
  color: PadAccentColor;
  /** Inclusive start tick on the performance timeline. */
  startTick: number;
  /** Exclusive end tick on the performance timeline (half-open [startTick, endTick)). */
  endTick: number;
  /** Tick offset into the scene where playback started (normally 0). */
  sourceOffsetTicks: number;
  /** Reason this span was entered. */
  reason: TransitionReason;
}

export interface FlowTake {
  id: string;
  name: string;
  createdAt: string; // ISO-8601
  bpm: number;
  swing: number;
  startTick: number;
  endTick: number;
  /** Incremented revision token of the source arrangement when captured. */
  sourceRevision: number;
  /** Ordered half-open section spans captured during the performance. */
  spans: TimedSectionSpan[];
  /** Snapshot of the scenes used by this take so later scene edits do not corrupt it. */
  sceneSnapshots?: FlowScene[];
}

export function ticksToSteps(ticks: number): number {
  return Math.floor(ticks / TICKS_PER_SIXTEENTH);
}

export function stepsToTicks(steps: number): number {
  return Math.round(steps * TICKS_PER_SIXTEENTH);
}

export function ticksToBars(ticks: number): number {
  return ticks / TICKS_PER_BAR;
}

export function barsToTicks(bars: number): number {
  return Math.round(bars * TICKS_PER_BAR);
}

export function ticksToSeconds(ticks: number, bpm: number): number {
  const safeBpm = Math.max(40, Math.min(240, bpm || 96));
  return (ticks / TICKS_PER_QUARTER) * (60 / safeBpm);
}
