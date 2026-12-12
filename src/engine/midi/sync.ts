/**
 * Pure, testable External MIDI Sync engine (Release 3 · PR 13).
 *
 * Implements:
 * - Separate, mutually exclusive MIDI Clock Send (Master) and Receive (External Master) roles
 * - Standard MIDI System Real-Time messages:
 *   - 0xF8 Timing Clock (24 PPQN)
 *   - 0xFA Start
 *   - 0xFB Continue
 *   - 0xFC Stop
 *   - 0xF2 Song Position Pointer (SPP, 14-bit 16th-note beats = 6 clock pulses each)
 * - Drift-free 24 PPQN lookahead pulse scheduler for MIDI Clock Send
 * - Jitter-smoothed BPM estimator with lock state machine for MIDI Clock Receive
 * - Watchdog & disconnect clock-loss detection that triggers a clear warning and clean stop
 * - Multi-layer feedback loop prevention (role exclusion, echo suppression, loopback port guard)
 */

export const MIDI_CLOCK_BYTE = 0xf8;
export const MIDI_START_BYTE = 0xfa;
export const MIDI_CONTINUE_BYTE = 0xfb;
export const MIDI_STOP_BYTE = 0xfc;
export const MIDI_SPP_BYTE = 0xf2;
export const MIDI_CLOCK_PPQN = 24;
export const TICKS_PER_MIDI_CLOCK = 480 / MIDI_CLOCK_PPQN; // 20 ticks per 0xF8 pulse
export const TICKS_PER_SPP_BEAT = 120; // 1 MIDI beat = 1/16th note = 6 clocks = 120 ticks at 480 PPQ

export type MidiSyncRole = 'off' | 'send' | 'receive';

export type MidiClockLockState = 'idle' | 'sending' | 'waiting' | 'locking' | 'locked' | 'lost';

export interface MidiSyncConfig {
  /** Mutually exclusive sync role: never sends and receives clock simultaneously. */
  role: MidiSyncRole;
  /** Selected MIDI output port ID for Clock Send ('' = auto-pick, '__none__' = disabled). */
  clockOutPortId: string;
  clockOutPortName: string;
  /** Selected MIDI input port ID for Clock Receive ('' = auto-pick, '__none__' = disabled). */
  clockInPortId: string;
  clockInPortName: string;
  /** Transmit 0xFA Start, 0xFB Continue, and 0xFC Stop when role === 'send'. */
  sendTransport: boolean;
  /** Keep sending 24 PPQN 0xF8 pulses while stopped so hardware arps/Note Repeat stay locked. */
  sendIdleClock: boolean;
  /** Clock send timing compensation in milliseconds (-50..+50 ms). */
  sendOffsetMs: number;
  /** Respond to incoming 0xFA Start, 0xFB Continue, 0xFC Stop, and 0xF2 SPP when role === 'receive'. */
  receiveTransport: boolean;
  /** Milliseconds without a 0xF8 pulse before declaring clock loss (300..2000 ms, default 600 ms). */
  clockLossTimeoutMs: number;
}

export interface MidiSyncPortInfo {
  id: string;
  name: string;
  manufacturer?: string;
  state?: string;
}

export interface MidiSyncFeedbackWarning {
  severity: 'info' | 'warning';
  code: 'loopback-port' | 'same-device-pair';
  message: string;
}

export interface MidiSyncRuntimeStatus {
  role: MidiSyncRole;
  lockState: MidiClockLockState;
  /** Estimated BPM from external master (null when not receiving or waiting). */
  externalBpm: number | null;
  /** Smoothed clock interval jitter in milliseconds. */
  jitterMs: number;
  /** Total 0xF8 pulses sent or received in the current session. */
  pulseCount: number;
  /** Beat phase 0..3 for visual pulse LED without high-frequency React spam. */
  beatPhase: number;
  /** Active warning when clock is lost or a loopback risk is detected. */
  warning: string | null;
  /** Timestamp (ms) of last clock-loss event, if any. */
  clockLostAtMs: number | null;
}

const SYNC_STORAGE_KEY = 'mpc_diy_midi_sync_v1';

export function createDefaultMidiSyncConfig(): MidiSyncConfig {
  return {
    role: 'off',
    clockOutPortId: '',
    clockOutPortName: '',
    clockInPortId: '',
    clockInPortName: '',
    sendTransport: true,
    sendIdleClock: true,
    sendOffsetMs: 0,
    receiveTransport: true,
    clockLossTimeoutMs: 600,
  };
}

export function sanitizeMidiSyncConfig(raw: Partial<MidiSyncConfig> | null | undefined): MidiSyncConfig {
  const base = createDefaultMidiSyncConfig();
  if (!raw || typeof raw !== 'object') return base;
  const role: MidiSyncRole =
    raw.role === 'send' || raw.role === 'receive' || raw.role === 'off' ? raw.role : 'off';
  const sendOffsetMs = Number.isFinite(raw.sendOffsetMs)
    ? Math.max(-50, Math.min(50, Math.round(raw.sendOffsetMs!)))
    : base.sendOffsetMs;
  const clockLossTimeoutMs = Number.isFinite(raw.clockLossTimeoutMs)
    ? Math.max(300, Math.min(2000, Math.round(raw.clockLossTimeoutMs!)))
    : base.clockLossTimeoutMs;
  return {
    role,
    clockOutPortId: typeof raw.clockOutPortId === 'string' ? raw.clockOutPortId : '',
    clockOutPortName: typeof raw.clockOutPortName === 'string' ? raw.clockOutPortName : '',
    clockInPortId: typeof raw.clockInPortId === 'string' ? raw.clockInPortId : '',
    clockInPortName: typeof raw.clockInPortName === 'string' ? raw.clockInPortName : '',
    sendTransport: typeof raw.sendTransport === 'boolean' ? raw.sendTransport : base.sendTransport,
    sendIdleClock: typeof raw.sendIdleClock === 'boolean' ? raw.sendIdleClock : base.sendIdleClock,
    sendOffsetMs,
    receiveTransport: typeof raw.receiveTransport === 'boolean' ? raw.receiveTransport : base.receiveTransport,
    clockLossTimeoutMs,
  };
}

export function loadSavedMidiSyncConfig(): MidiSyncConfig {
  try {
    if (typeof localStorage === 'undefined') return createDefaultMidiSyncConfig();
    const raw = localStorage.getItem(SYNC_STORAGE_KEY);
    if (!raw) return createDefaultMidiSyncConfig();
    return sanitizeMidiSyncConfig(JSON.parse(raw) as Partial<MidiSyncConfig>);
  } catch {
    return createDefaultMidiSyncConfig();
  }
}

export function saveMidiSyncConfig(config: MidiSyncConfig): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(sanitizeMidiSyncConfig(config)));
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export function isSystemRealtimeMessage(data: Uint8Array | number[]): boolean {
  if (!data || data.length === 0) return false;
  const status = data[0];
  return (
    status === MIDI_CLOCK_BYTE ||
    status === MIDI_START_BYTE ||
    status === MIDI_CONTINUE_BYTE ||
    status === MIDI_STOP_BYTE ||
    status === MIDI_SPP_BYTE
  );
}

export function parseSongPositionPointer(data: Uint8Array | number[]): number | null {
  if (!data || data.length < 3 || data[0] !== MIDI_SPP_BYTE) return null;
  const lsb = data[1] & 0x7f;
  const msb = data[2] & 0x7f;
  return (msb << 7) | lsb; // 16th-note MIDI beats (6 clocks each)
}

export function buildSongPositionPointer(midiBeats: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(16383, Math.round(midiBeats)));
  return [MIDI_SPP_BYTE, clamped & 0x7f, (clamped >> 7) & 0x7f];
}

export function clockPulseIntervalMs(bpm: number): number {
  const safeBpm = Math.max(40, Math.min(240, Number.isFinite(bpm) ? bpm : 120));
  return 60000 / (safeBpm * MIDI_CLOCK_PPQN);
}

function normalizePortIdentity(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(in|out|input|output|port|midi)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function isLoopbackPortName(name: string): boolean {
  return /\b(iac\s*driver|loopmidi|loopbe|midi\s*through|through\s*port|virtual\s*loopback)\b/i.test(name);
}

/**
 * Resolves the active clock output or clock input port from connected ports,
 * falling back by port name across USB re-enumeration.
 */
export function resolveSyncPort(
  ports: MidiSyncPortInfo[],
  selectedId: string,
  selectedName: string,
  preferNonControl = true
): string | null {
  if (selectedId === '__none__') return null;
  const connected = ports.filter((p) => p.state !== 'disconnected');
  if (connected.length === 0) return null;
  if (selectedId) {
    if (connected.some((p) => p.id === selectedId)) return selectedId;
    if (selectedName) {
      const byName = connected.filter((p) => p.name === selectedName);
      if (byName.length === 1) return byName[0].id;
    }
    return null;
  }
  if (selectedName) {
    const byName = connected.filter((p) => p.name === selectedName);
    if (byName.length === 1) return byName[0].id;
    return null;
  }
  const filtered = preferNonControl
    ? connected.filter((p) => !/software\s*control|mackie|hui/i.test(p.name) && !isLoopbackPortName(p.name))
    : connected;
  const preferred =
    filtered.find((p) => /\bmidi\s*port\b/i.test(p.name)) ??
    filtered[0] ??
    connected.find((p) => !isLoopbackPortName(p.name)) ??
    null;
  return preferred?.id ?? null;
}

/**
 * Evaluates MIDI clock feedback loop risk.
 * Even though Send and Receive roles are strictly mutually exclusive, virtual loopback
 * buses (IAC Driver, loopMIDI, MIDI Through) or matching hardware DIN/USB port names
 * can still echo clock externally if a user has MIDI Thru enabled on external gear.
 */
export function detectClockFeedbackRisk(params: {
  role: MidiSyncRole;
  clockOutPort: MidiSyncPortInfo | null;
  clockInPort: MidiSyncPortInfo | null;
  performanceInPort: MidiSyncPortInfo | null;
}): MidiSyncFeedbackWarning | null {
  const { role, clockOutPort, clockInPort, performanceInPort } = params;
  if (role === 'off') return null;

  const activePort = role === 'send' ? clockOutPort : clockInPort;
  if (activePort && isLoopbackPortName(activePort.name)) {
    return {
      severity: 'warning',
      code: 'loopback-port',
      message: `Loopback port "${activePort.name}" selected for clock ${role}. Ensure no external MIDI Thru echoes clock back into this bus.`,
    };
  }

  if (role === 'send' && clockOutPort && performanceInPort) {
    const outNorm = normalizePortIdentity(clockOutPort.name);
    const inNorm = normalizePortIdentity(performanceInPort.name);
    if (outNorm && outNorm === inNorm) {
      return {
        severity: 'info',
        code: 'same-device-pair',
        message: `Sending clock to "${clockOutPort.name}" while receiving notes from it — incoming clock bytes are automatically ignored to prevent feedback loops.`,
      };
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// MIDI CLOCK SENDER (Master -> External Hardware / MPK mini IV Arp & Note Repeat)
// ---------------------------------------------------------------------------

export interface MidiClockSendSink {
  send: (bytes: number[], timestampMs?: number) => void;
}

export interface MidiClockSenderOptions {
  lookaheadMs?: number;
  sendTransport?: boolean;
  sendIdleClock?: boolean;
  sendOffsetMs?: number;
}

/**
 * Drift-free 24 PPQN MIDI clock generator.
 * Tracks cumulative floating-point nextPulseMs so tempo-locked pulses never accumulate
 * rounding drift over long 4-bar / 64-bar sets.
 */
export class MidiClockSender {
  private sink: MidiClockSendSink;
  private enabled = false;
  private playing = false;
  private bpm = 120;
  private lookaheadMs: number;
  private sendTransport: boolean;
  private sendIdleClock: boolean;
  private sendOffsetMs: number;
  private nextPulseMs: number | null = null;
  private pulseCount = 0;

  constructor(sink: MidiClockSendSink, options: MidiClockSenderOptions = {}) {
    this.sink = sink;
    this.lookaheadMs = Math.max(15, Math.min(200, options.lookaheadMs ?? 60));
    this.sendTransport = options.sendTransport ?? true;
    this.sendIdleClock = options.sendIdleClock ?? true;
    this.sendOffsetMs = Math.max(-50, Math.min(50, options.sendOffsetMs ?? 0));
  }

  public configure(opts: {
    enabled?: boolean;
    bpm?: number;
    sendTransport?: boolean;
    sendIdleClock?: boolean;
    sendOffsetMs?: number;
  }): void {
    if (typeof opts.bpm === 'number' && Number.isFinite(opts.bpm)) {
      this.bpm = Math.max(40, Math.min(240, opts.bpm));
    }
    if (typeof opts.sendTransport === 'boolean') this.sendTransport = opts.sendTransport;
    if (typeof opts.sendIdleClock === 'boolean') this.sendIdleClock = opts.sendIdleClock;
    if (typeof opts.sendOffsetMs === 'number' && Number.isFinite(opts.sendOffsetMs)) {
      this.sendOffsetMs = Math.max(-50, Math.min(50, opts.sendOffsetMs));
    }
    if (typeof opts.enabled === 'boolean') {
      if (this.enabled && !opts.enabled) {
        this.nextPulseMs = null;
      }
      this.enabled = opts.enabled;
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public getPulseCount(): number {
    return this.pulseCount;
  }

  public getBeatPhase(): number {
    return Math.floor(this.pulseCount / MIDI_CLOCK_PPQN) % 4;
  }

  /**
   * Called when internal transport starts from bar 1 or resumes from pause.
   * Aligns pulse 0 precisely with the Start/Continue message at `atMs`.
   */
  public notifyTransportStart(atMs: number, isContinue = false, sppMidiBeats?: number): void {
    this.playing = true;
    if (!this.enabled) return;

    const scheduledAt = Math.max(0, atMs + this.sendOffsetMs);
    if (this.sendTransport) {
      if (isContinue) {
        if (typeof sppMidiBeats === 'number' && sppMidiBeats >= 0) {
          this.sink.send(buildSongPositionPointer(sppMidiBeats), scheduledAt);
        }
        this.sink.send([MIDI_CONTINUE_BYTE], scheduledAt);
      } else {
        this.sink.send([MIDI_START_BYTE], scheduledAt);
      }
    }
    if (!isContinue) {
      this.pulseCount = 0;
    }
    // Emit pulse 0 on the downbeat right after Start/Continue and schedule subsequent pulses cleanly
    this.nextPulseMs = atMs;
    this.tick(atMs);
  }

  /** Called when internal transport stops or pauses. */
  public notifyTransportStop(atMs: number): void {
    const wasPlaying = this.playing;
    this.playing = false;
    if (!this.enabled) {
      this.nextPulseMs = null;
      return;
    }
    if (wasPlaying && this.sendTransport) {
      const scheduledAt = Math.max(0, atMs + this.sendOffsetMs);
      this.sink.send([MIDI_STOP_BYTE], scheduledAt);
    }
    if (!this.sendIdleClock) {
      this.nextPulseMs = null;
    }
  }

  /**
   * Advances the lookahead window and emits any 0xF8 pulses due within `[nowMs, nowMs + lookaheadMs]`.
   * Returns the number of pulses emitted during this call.
   */
  public tick(nowMs: number): number {
    if (!this.enabled) return 0;
    if (!this.playing && !this.sendIdleClock) {
      this.nextPulseMs = null;
      return 0;
    }

    const intervalMs = clockPulseIntervalMs(this.bpm);
    const horizonMs = nowMs + this.lookaheadMs;

    if (this.nextPulseMs === null) {
      this.nextPulseMs = nowMs;
    } else if (this.nextPulseMs < nowMs - 250) {
      // Background tab stall: re-anchor cleanly without bursting stale clock pulses
      this.nextPulseMs = nowMs;
    }

    let emitted = 0;
    // Safety cap prevents infinite loops on extreme synthetic jumps
    const MAX_PER_TICK = 48;
    while (this.nextPulseMs <= horizonMs && emitted < MAX_PER_TICK) {
      const sendAt = Math.max(0, this.nextPulseMs + this.sendOffsetMs);
      this.sink.send([MIDI_CLOCK_BYTE], sendAt);
      this.pulseCount += 1;
      this.nextPulseMs += intervalMs;
      emitted += 1;
    }
    return emitted;
  }

  public reset(): void {
    this.playing = false;
    this.nextPulseMs = null;
    this.pulseCount = 0;
  }
}

// ---------------------------------------------------------------------------
// MIDI CLOCK RECEIVER (External Master -> MPC DIY Transport & BPM)
// ---------------------------------------------------------------------------

export interface MidiClockReceiverCallbacks {
  onExternalBpm: (bpm: number, jitterMs: number) => void;
  onExternalStart: (timestampMs: number) => void;
  onExternalContinue: (timestampMs: number) => void;
  onExternalStop: (timestampMs: number) => void;
  onSongPosition?: (midiBeats: number, tick: number) => void;
  onClockLost: (reason: string) => void;
  onStatusChange?: (status: MidiSyncRuntimeStatus) => void;
}

export interface MidiClockReceiverOptions {
  receiveTransport?: boolean;
  clockLossTimeoutMs?: number;
  minPulsesToLock?: number;
  windowSize?: number;
}

/**
 * External MIDI Clock follower (24 PPQN) with trimmed-mean tempo estimation,
 * Start/Stop/Continue/SPP transport handling, and watchdog / disconnect clock-loss recovery.
 */
export class MidiClockReceiver {
  private callbacks: MidiClockReceiverCallbacks;
  private enabled = false;
  private receiveTransport: boolean;
  private clockLossTimeoutMs: number;
  private minPulsesToLock: number;
  private windowSize: number;

  private lockState: MidiClockLockState = 'idle';
  private lastPulseMs: number | null = null;
  private pulseTimesMs: number[] = [];
  private intervalsMs: number[] = [];
  private smoothedBpm: number | null = null;
  private lastReportedBpm: number | null = null;
  private jitterMs = 0;
  private pulseCount = 0;
  private externalRunning = false;
  private warning: string | null = null;
  private clockLostAtMs: number | null = null;

  constructor(callbacks: MidiClockReceiverCallbacks, options: MidiClockReceiverOptions = {}) {
    this.callbacks = callbacks;
    this.receiveTransport = options.receiveTransport ?? true;
    this.clockLossTimeoutMs = Math.max(300, Math.min(2000, options.clockLossTimeoutMs ?? 600));
    this.minPulsesToLock = Math.max(6, Math.min(48, options.minPulsesToLock ?? 12));
    this.windowSize = Math.max(12, Math.min(48, options.windowSize ?? 24));
  }

  public configure(opts: {
    enabled?: boolean;
    receiveTransport?: boolean;
    clockLossTimeoutMs?: number;
  }): void {
    if (typeof opts.receiveTransport === 'boolean') this.receiveTransport = opts.receiveTransport;
    if (typeof opts.clockLossTimeoutMs === 'number' && Number.isFinite(opts.clockLossTimeoutMs)) {
      this.clockLossTimeoutMs = Math.max(300, Math.min(2000, Math.round(opts.clockLossTimeoutMs)));
    }
    if (typeof opts.enabled === 'boolean' && opts.enabled !== this.enabled) {
      this.enabled = opts.enabled;
      this.reset(opts.enabled ? 'waiting' : 'idle');
    }
  }

  public getStatus(): MidiSyncRuntimeStatus {
    return {
      role: this.enabled ? 'receive' : 'off',
      lockState: this.lockState,
      externalBpm: this.smoothedBpm !== null ? Number(this.smoothedBpm.toFixed(1)) : null,
      jitterMs: Number(this.jitterMs.toFixed(2)),
      pulseCount: this.pulseCount,
      beatPhase: Math.floor(this.pulseCount / MIDI_CLOCK_PPQN) % 4,
      warning: this.warning,
      clockLostAtMs: this.clockLostAtMs,
    };
  }

  public reset(nextLockState: MidiClockLockState = this.enabled ? 'waiting' : 'idle'): void {
    this.lockState = nextLockState;
    this.lastPulseMs = null;
    this.pulseTimesMs = [];
    this.intervalsMs = [];
    this.smoothedBpm = null;
    this.lastReportedBpm = null;
    this.jitterMs = 0;
    this.pulseCount = 0;
    this.externalRunning = false;
    this.warning = null;
    this.clockLostAtMs = null;
    this.emitStatus();
  }

  private emitStatus(): void {
    this.callbacks.onStatusChange?.(this.getStatus());
  }

  /**
   * Processes one incoming MIDI message from the selected Clock In port.
   * Returns true if the message was a System Real-Time / SPP sync message and was handled.
   */
  public handleMessage(data: Uint8Array | number[], timestampMs: number): boolean {
    if (!this.enabled || !data || data.length === 0) return false;
    const status = data[0];

    if (status === MIDI_CLOCK_BYTE) {
      this.handleClockPulse(timestampMs);
      return true;
    }
    if (status === MIDI_START_BYTE) {
      this.pulseCount = 0;
      this.externalRunning = true;
      this.warning = null;
      this.clockLostAtMs = null;
      if (this.lockState === 'lost' || this.lockState === 'idle') {
        this.lockState = 'waiting';
      }
      if (this.receiveTransport) {
        this.callbacks.onExternalStart(timestampMs);
      }
      this.emitStatus();
      return true;
    }
    if (status === MIDI_CONTINUE_BYTE) {
      this.externalRunning = true;
      this.warning = null;
      this.clockLostAtMs = null;
      if (this.lockState === 'lost' || this.lockState === 'idle') {
        this.lockState = 'waiting';
      }
      if (this.receiveTransport) {
        this.callbacks.onExternalContinue(timestampMs);
      }
      this.emitStatus();
      return true;
    }
    if (status === MIDI_STOP_BYTE) {
      this.externalRunning = false;
      if (this.receiveTransport) {
        this.callbacks.onExternalStop(timestampMs);
      }
      this.emitStatus();
      return true;
    }
    if (status === MIDI_SPP_BYTE) {
      const midiBeats = parseSongPositionPointer(data);
      if (midiBeats !== null && this.receiveTransport) {
        this.callbacks.onSongPosition?.(midiBeats, midiBeats * TICKS_PER_SPP_BEAT);
      }
      return true;
    }

    return false;
  }

  private handleClockPulse(timestampMs: number): void {
    const prevState = this.lockState;
    const prevBeat = Math.floor(this.pulseCount / MIDI_CLOCK_PPQN) % 4;
    this.pulseCount += 1;

    if (this.lastPulseMs !== null) {
      const dt = timestampMs - this.lastPulseMs;
      // Valid 24 PPQN interval spans 40 BPM (62.5 ms) to 240 BPM (10.416 ms) with margin
      if (dt >= 8 && dt <= 100) {
        this.intervalsMs.push(dt);
        if (this.intervalsMs.length > this.windowSize) {
          this.intervalsMs.shift();
        }
        this.pulseTimesMs.push(timestampMs);
        if (this.pulseTimesMs.length > this.windowSize + 1) {
          this.pulseTimesMs.shift();
        }
      } else if (dt > this.clockLossTimeoutMs) {
        // Fresh stream resumed after a gap
        this.intervalsMs = [];
        this.pulseTimesMs = [timestampMs];
      }
    } else {
      this.pulseTimesMs = [timestampMs];
    }
    this.lastPulseMs = timestampMs;
    this.warning = null;
    this.clockLostAtMs = null;

    if (this.intervalsMs.length < this.minPulsesToLock || this.pulseTimesMs.length < 2) {
      this.lockState = 'locking';
      if (prevState !== this.lockState) this.emitStatus();
      return;
    }

    // Exact span average over the sliding pulse window cancels interior USB jitter without bias
    const spanMs = this.pulseTimesMs[this.pulseTimesMs.length - 1] - this.pulseTimesMs[0];
    const avgIntervalMs = spanMs / (this.pulseTimesMs.length - 1);
    const meanAbsDev =
      this.intervalsMs.reduce((acc, v) => acc + Math.abs(v - avgIntervalMs), 0) /
      this.intervalsMs.length;

    const rawBpm = Math.max(40, Math.min(240, 60000 / (avgIntervalMs * MIDI_CLOCK_PPQN)));
    this.smoothedBpm =
      this.smoothedBpm === null
        ? rawBpm
        : Math.abs(rawBpm - this.smoothedBpm) > 4
          ? rawBpm
          : this.smoothedBpm * 0.65 + rawBpm * 0.35;
    this.jitterMs = meanAbsDev;
    this.lockState = 'locked';

    const roundedBpm = Math.round(this.smoothedBpm * 10) / 10;
    const nextBeat = Math.floor(this.pulseCount / MIDI_CLOCK_PPQN) % 4;
    const bpmChanged =
      this.lastReportedBpm === null || Math.abs(roundedBpm - this.lastReportedBpm) >= 0.2;

    if (bpmChanged) {
      this.lastReportedBpm = roundedBpm;
      this.callbacks.onExternalBpm(roundedBpm, this.jitterMs);
    }
    if (prevState !== this.lockState || bpmChanged || nextBeat !== prevBeat) {
      this.emitStatus();
    }
  }

  /**
   * Periodic watchdog check (called every ~100 ms).
   * Detects silence after receiving clock pulses and triggers a clean transport stop.
   */
  public checkClockLoss(nowMs: number): boolean {
    if (!this.enabled) return false;
    if (this.lockState === 'lost' || this.lockState === 'idle') return false;
    if (this.lastPulseMs === null) return false;

    const elapsed = nowMs - this.lastPulseMs;
    if (elapsed >= this.clockLossTimeoutMs) {
      const reason = `External MIDI clock timed out (${Math.round(elapsed)} ms without 0xF8 pulse) — transport stopped cleanly.`;
      this.triggerClockLost(nowMs, reason);
      return true;
    }
    return false;
  }

  /**
   * Called immediately by Web MIDI `onstatechange` when the active clock input port disconnects.
   */
  public handlePortDisconnected(portName: string, nowMs: number): boolean {
    if (!this.enabled) return false;
    if (
      this.lockState === 'locked' ||
      this.lockState === 'locking' ||
      this.externalRunning
    ) {
      const label = portName ? `"${portName}"` : 'Clock Input';
      const reason = `External MIDI clock source ${label} disconnected — transport stopped cleanly.`;
      this.triggerClockLost(nowMs, reason);
      return true;
    }
    return false;
  }

  private triggerClockLost(nowMs: number, reason: string): void {
    this.lockState = 'lost';
    this.externalRunning = false;
    this.lastPulseMs = null;
    this.pulseTimesMs = [];
    this.intervalsMs = [];
    this.warning = reason;
    this.clockLostAtMs = nowMs;
    this.callbacks.onClockLost(reason);
    this.emitStatus();
  }
}
