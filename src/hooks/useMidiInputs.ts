/**
 * React hook managing Web MIDI access (Inputs + Outputs), hot-plug cleanup,
 * separate Performance & Software Control port assignment, MIDI Learn,
 * live event monitor (PR 02), and External MIDI Sync Send/Receive (PR 13).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  autoPickPorts,
  loadSavedControllerProfile,
  saveControllerProfile,
  updateTransportBinding,
  type ControllerProfile,
  type MidiTransportBinding,
  type TransportActionId,
} from '../engine/midi/profiles';
import {
  MidiRouter,
  type MidiMonitorEntry,
  type MidiRouterCallbacks,
} from '../engine/midi/router';
import {
  MIDI_CLOCK_PPQN,
  MIDI_CONTINUE_BYTE,
  MIDI_SPP_BYTE,
  MIDI_START_BYTE,
  MIDI_STOP_BYTE,
  MidiClockReceiver,
  MidiClockSender,
  detectClockFeedbackRisk,
  isSystemRealtimeMessage,
  loadSavedMidiSyncConfig,
  parseSongPositionPointer,
  resolveSyncPort,
  sanitizeMidiSyncConfig,
  saveMidiSyncConfig,
  type MidiSyncConfig,
  type MidiSyncFeedbackWarning,
  type MidiSyncRuntimeStatus,
} from '../engine/midi/sync';

export interface MidiPortSummary {
  id: string;
  name: string;
  manufacturer: string;
  state: string;
}

export interface MidiSyncCallbacks {
  bpm: number;
  onExternalBpm?: (bpm: number, jitterMs: number) => void;
  onExternalStart?: () => void;
  onExternalContinue?: () => void;
  onExternalStop?: () => void;
  onExternalSongPosition?: (midiBeats: number, tick: number) => void;
  onClockLost?: (reason: string) => void;
}

export interface UseMidiInputsResult {
  supported: boolean;
  permissionState: 'pending' | 'granted' | 'denied' | 'unsupported';
  statusLabel: string;
  ports: MidiPortSummary[];
  outputPorts: MidiPortSummary[];
  resolvedPerfPortId: string | null;
  resolvedCtrlPortId: string | null;
  resolvedClockOutPortId: string | null;
  resolvedClockInPortId: string | null;
  profile: ControllerProfile;
  setProfile: (next: ControllerProfile | ((prev: ControllerProfile) => ControllerProfile)) => void;
  syncConfig: MidiSyncConfig;
  setSyncConfig: (next: MidiSyncConfig | ((prev: MidiSyncConfig) => MidiSyncConfig)) => void;
  syncStatus: MidiSyncRuntimeStatus;
  syncFeedbackWarning: MidiSyncFeedbackWarning | null;
  dismissSyncWarning: () => void;
  notifySyncTransportStart: (isContinue?: boolean, sppMidiBeats?: number) => void;
  notifySyncTransportStop: () => void;
  learnAction: TransportActionId | null;
  startLearn: (action: TransportActionId | null) => void;
  clearBinding: (action: TransportActionId) => void;
  monitorLog: MidiMonitorEntry[];
  clearMonitor: () => void;
  panicMidi: () => void;
}

const DEFAULT_SYNC_STATUS: MidiSyncRuntimeStatus = {
  role: 'off',
  lockState: 'idle',
  externalBpm: null,
  jitterMs: 0,
  pulseCount: 0,
  beatPhase: 0,
  warning: null,
  clockLostAtMs: null,
};

export function useMidiInputs(
  callbacks: Omit<MidiRouterCallbacks, 'onLearnedBinding' | 'onMonitor'> & MidiSyncCallbacks
): UseMidiInputsResult {
  const [profile, setProfileState] = useState<ControllerProfile>(() => loadSavedControllerProfile());
  const [syncConfig, setSyncConfigState] = useState<MidiSyncConfig>(() => loadSavedMidiSyncConfig());
  const [ports, setPorts] = useState<MidiPortSummary[]>([]);
  const [outputPorts, setOutputPorts] = useState<MidiPortSummary[]>([]);
  const [permissionState, setPermissionState] = useState<'pending' | 'granted' | 'denied' | 'unsupported'>(() =>
    typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function' ? 'pending' : 'unsupported'
  );
  const [learnAction, setLearnAction] = useState<TransportActionId | null>(null);
  const [monitorLog, setMonitorLog] = useState<MidiMonitorEntry[]>([]);
  const [syncStatus, setSyncStatus] = useState<MidiSyncRuntimeStatus>(DEFAULT_SYNC_STATUS);

  const profileRef = useRef(profile);
  profileRef.current = profile;

  const syncConfigRef = useRef(syncConfig);
  syncConfigRef.current = syncConfig;

  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  const outputsMapRef = useRef<Map<string, MIDIOutput>>(new Map());
  const resolvedClockOutPortIdRef = useRef<string | null>(null);
  const resolvedClockInPortIdRef = useRef<string | null>(null);
  const clockInPortNameRef = useRef<string>('');
  const monitorSeqRef = useRef(100_000);

  const pushSyncMonitor = useCallback((portName: string, summary: string, action: string) => {
    setMonitorLog((prev) => [
      {
        id: monitorSeqRef.current++,
        at: Date.now(),
        portName: portName || 'MIDI Sync',
        role: 'sync',
        channel: 0,
        summary,
        action,
      },
      ...prev.slice(0, 29),
    ]);
  }, []);

  const setProfile = useCallback(
    (next: ControllerProfile | ((prev: ControllerProfile) => ControllerProfile)) => {
      setProfileState((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        saveControllerProfile(resolved);
        return resolved;
      });
    },
    []
  );

  const setSyncConfig = useCallback(
    (next: MidiSyncConfig | ((prev: MidiSyncConfig) => MidiSyncConfig)) => {
      setSyncConfigState((prev) => {
        const resolved = sanitizeMidiSyncConfig(typeof next === 'function' ? next(prev) : next);
        saveMidiSyncConfig(resolved);
        return resolved;
      });
    },
    []
  );

  const routerRef = useRef<MidiRouter | null>(null);
  if (!routerRef.current) {
    routerRef.current = new MidiRouter(profileRef.current, {
      onNoteOn: (...args) => callbacksRef.current.onNoteOn(...args),
      onNoteOff: (...args) => callbacksRef.current.onNoteOff(...args),
      onPadDown: (...args) => callbacksRef.current.onPadDown(...args),
      onPadUp: (...args) => callbacksRef.current.onPadUp(...args),
      onSceneLaunch: (...args) => callbacksRef.current.onSceneLaunch(...args),
      onToggleHold: () => callbacksRef.current.onToggleHold(),
      onPerformFx: (...args) => callbacksRef.current.onPerformFx(...args),
      onModWheel: (...args) => callbacksRef.current.onModWheel(...args),
      onPitchBend: (...args) => callbacksRef.current.onPitchBend(...args),
      onTransportAction: (...args) => callbacksRef.current.onTransportAction(...args),
      onChopTap: () => callbacksRef.current.onChopTap?.() ?? false,
      onProgramChange: (...args) => callbacksRef.current.onProgramChange?.(...args),
      onLearnedBinding: (action: TransportActionId, binding: MidiTransportBinding) => {
        setLearnAction(null);
        setProfile((prev) => updateTransportBinding(prev, action, binding));
      },
      onMonitor: (entry: MidiMonitorEntry) => {
        setMonitorLog((prev) => [entry, ...prev.slice(0, 29)]);
      },
    });
  }

  const clockSenderRef = useRef<MidiClockSender | null>(null);
  if (!clockSenderRef.current) {
    clockSenderRef.current = new MidiClockSender({
      send: (bytes, timestampMs) => {
        const outId = resolvedClockOutPortIdRef.current;
        if (!outId) return;
        const output = outputsMapRef.current.get(outId);
        if (!output || output.state !== 'connected') return;
        try {
          if (typeof timestampMs === 'number' && Number.isFinite(timestampMs)) {
            output.send(bytes, timestampMs);
          } else {
            output.send(bytes);
          }
        } catch {
          // ignore transient send errors on hot-unplug
        }
      },
    });
  }

  const clockReceiverRef = useRef<MidiClockReceiver | null>(null);
  if (!clockReceiverRef.current) {
    clockReceiverRef.current = new MidiClockReceiver({
      onExternalBpm: (bpm, jitterMs) => {
        callbacksRef.current.onExternalBpm?.(bpm, jitterMs);
      },
      onExternalStart: () => {
        callbacksRef.current.onExternalStart?.();
      },
      onExternalContinue: () => {
        callbacksRef.current.onExternalContinue?.();
      },
      onExternalStop: () => {
        callbacksRef.current.onExternalStop?.();
      },
      onSongPosition: (midiBeats, tick) => {
        callbacksRef.current.onExternalSongPosition?.(midiBeats, tick);
      },
      onClockLost: (reason) => {
        callbacksRef.current.onClockLost?.(reason);
      },
      onStatusChange: (status) => {
        if (syncConfigRef.current.role === 'receive') {
          setSyncStatus(status);
        }
      },
    });
  }

  const resolved = autoPickPorts(ports, profile);
  const resolvedClockOutPortId = useMemo(
    () => resolveSyncPort(outputPorts, syncConfig.clockOutPortId, syncConfig.clockOutPortName, true),
    [outputPorts, syncConfig.clockOutPortId, syncConfig.clockOutPortName]
  );
  const resolvedClockInPortId = useMemo(
    () => resolveSyncPort(ports, syncConfig.clockInPortId, syncConfig.clockInPortName, true),
    [ports, syncConfig.clockInPortId, syncConfig.clockInPortName]
  );

  resolvedClockOutPortIdRef.current = resolvedClockOutPortId;
  resolvedClockInPortIdRef.current = resolvedClockInPortId;
  clockInPortNameRef.current =
    ports.find((p) => p.id === resolvedClockInPortId)?.name || syncConfig.clockInPortName || '';

  const syncFeedbackWarning = useMemo(
    () =>
      detectClockFeedbackRisk({
        role: syncConfig.role,
        clockOutPort: outputPorts.find((p) => p.id === resolvedClockOutPortId) ?? null,
        clockInPort: ports.find((p) => p.id === resolvedClockInPortId) ?? null,
        performanceInPort: ports.find((p) => p.id === resolved.performancePortId) ?? null,
      }),
    [
      syncConfig.role,
      outputPorts,
      resolvedClockOutPortId,
      ports,
      resolvedClockInPortId,
      resolved.performancePortId,
    ]
  );

  // Keep router profile & resolved port IDs in sync
  useEffect(() => {
    const r = routerRef.current;
    if (!r) return;
    r.setProfile(profile);
    r.setResolvedPorts(resolved.performancePortId, resolved.controlPortId);
  }, [profile, resolved.performancePortId, resolved.controlPortId]);

  // In 'all ports' mode never accept the input that mirrors the active MIDI clock-out device
  // (Web MIDI gives inputs and outputs separate ids, so match by port name).
  const clockOutPortName = outputPorts.find((p) => p.id === resolvedClockOutPortId)?.name ?? '';
  const excludedInputKey = useMemo(() => {
    if (syncConfig.role !== 'send' || !clockOutPortName) return '';
    return ports.filter((p) => p.name === clockOutPortName).map((p) => p.id).join('\n');
  }, [syncConfig.role, clockOutPortName, ports]);
  useEffect(() => {
    routerRef.current?.setExcludedPortIds(excludedInputKey ? excludedInputKey.split('\n') : []);
  }, [excludedInputKey]);

  // Keep sender BPM up to date without re-running receiver configuration
  useEffect(() => {
    clockSenderRef.current?.configure({ bpm: callbacks.bpm });
  }, [callbacks.bpm]);

  // Configure mutually exclusive Clock Sender vs Clock Receiver
  useEffect(() => {
    const sender = clockSenderRef.current;
    const receiver = clockReceiverRef.current;
    if (!sender || !receiver) return;

    const sendActive = syncConfig.role === 'send' && Boolean(resolvedClockOutPortId);
    const recvRole = syncConfig.role === 'receive';

    sender.configure({
      enabled: sendActive,
      bpm: callbacksRef.current.bpm,
      sendTransport: syncConfig.sendTransport,
      sendIdleClock: syncConfig.sendIdleClock,
      sendOffsetMs: syncConfig.sendOffsetMs,
    });
    receiver.configure({
      enabled: recvRole,
      receiveTransport: syncConfig.receiveTransport,
      clockLossTimeoutMs: syncConfig.clockLossTimeoutMs,
    });

    if (syncConfig.role === 'off') {
      setSyncStatus(DEFAULT_SYNC_STATUS);
    } else if (syncConfig.role === 'send') {
      setSyncStatus((prev) => ({
        role: 'send',
        lockState: sendActive ? 'sending' : 'waiting',
        externalBpm: null,
        jitterMs: 0,
        pulseCount: sender.getPulseCount(),
        beatPhase: sender.getBeatPhase(),
        warning: sendActive ? null : 'No MIDI Output port available for Clock Send.',
        clockLostAtMs: prev.role === 'send' ? prev.clockLostAtMs : null,
      }));
    } else if (syncConfig.role === 'receive') {
      const currentRecvStatus = receiver.getStatus();
      // Preserve an active clock-loss warning when the hardware port just disconnected
      if (currentRecvStatus.lockState === 'lost') {
        setSyncStatus(currentRecvStatus);
      } else if (!resolvedClockInPortId) {
        setSyncStatus({
          role: 'receive',
          lockState: 'waiting',
          externalBpm: null,
          jitterMs: 0,
          pulseCount: 0,
          beatPhase: 0,
          warning: 'Select a connected MIDI Input port to receive external clock.',
          clockLostAtMs: null,
        });
      } else {
        setSyncStatus(currentRecvStatus);
      }
    }
  }, [
    syncConfig,
    resolvedClockOutPortId,
    resolvedClockInPortId,
  ]);

  // Clock Send 20 ms lookahead loop (runs only when role === 'send' and output port connected)
  useEffect(() => {
    if (syncConfig.role !== 'send' || !resolvedClockOutPortId) return;
    const sender = clockSenderRef.current;
    if (!sender) return;

    let lastBeatPhase = sender.getBeatPhase();
    const timer = window.setInterval(() => {
      sender.configure({ bpm: callbacksRef.current.bpm });
      const emitted = sender.tick(performance.now());
      if (emitted > 0) {
        const beatPhase = sender.getBeatPhase();
        if (beatPhase !== lastBeatPhase) {
          lastBeatPhase = beatPhase;
          setSyncStatus((prev) =>
            prev.role === 'send'
              ? {
                  ...prev,
                  lockState: 'sending',
                  pulseCount: sender.getPulseCount(),
                  beatPhase,
                  warning: null,
                }
              : prev
          );
        }
      }
    }, 20);

    return () => {
      window.clearInterval(timer);
    };
  }, [syncConfig.role, resolvedClockOutPortId]);

  // Clock Receive watchdog (checks clock loss every 100 ms)
  useEffect(() => {
    if (syncConfig.role !== 'receive' || !resolvedClockInPortId) return;
    const receiver = clockReceiverRef.current;
    if (!receiver) return;

    const timer = window.setInterval(() => {
      receiver.checkClockLoss(performance.now());
    }, 100);

    return () => {
      window.clearInterval(timer);
    };
  }, [syncConfig.role, resolvedClockInPortId]);

  const notifySyncTransportStart = useCallback((isContinue = false, sppMidiBeats?: number) => {
    if (syncConfigRef.current.role !== 'send') return;
    const sender = clockSenderRef.current;
    if (!sender || !sender.isEnabled()) return;
    sender.configure({ bpm: callbacksRef.current.bpm });
    sender.notifyTransportStart(performance.now(), isContinue, sppMidiBeats);
    const outPortName =
      outputsMapRef.current.get(resolvedClockOutPortIdRef.current ?? '')?.name || 'Clock Out';
    pushSyncMonitor(
      outPortName,
      isContinue ? 'MIDI Continue (0xFB)' : 'MIDI Start (0xFA)',
      `Sync Out (${callbacksRef.current.bpm} BPM)`
    );
  }, [pushSyncMonitor]);

  const notifySyncTransportStop = useCallback(() => {
    if (syncConfigRef.current.role !== 'send') return;
    const sender = clockSenderRef.current;
    if (!sender || !sender.isEnabled()) return;
    sender.notifyTransportStop(performance.now());
    const outPortName =
      outputsMapRef.current.get(resolvedClockOutPortIdRef.current ?? '')?.name || 'Clock Out';
    pushSyncMonitor(outPortName, 'MIDI Stop (0xFC)', 'Sync Out');
  }, [pushSyncMonitor]);

  const dismissSyncWarning = useCallback(() => {
    setSyncStatus((prev) => ({ ...prev, warning: null }));
  }, []);

  const startLearn = useCallback((action: TransportActionId | null) => {
    setLearnAction(action);
    routerRef.current?.startLearn(action);
  }, []);

  const clearBinding = useCallback(
    (action: TransportActionId) => {
      setProfile((prev) => {
        const nextBindings = { ...prev.transportBindings };
        delete nextBindings[action];
        return { ...prev, transportBindings: nextBindings };
      });
    },
    [setProfile]
  );

  const clearMonitor = useCallback(() => setMonitorLog([]), []);

  const panicMidi = useCallback(() => {
    routerRef.current?.panic();
    if (syncConfigRef.current.role === 'send') {
      clockSenderRef.current?.notifyTransportStop(performance.now());
    }
  }, []);

  // Subscribe to Web MIDI API (Inputs + Outputs) with hot-plug & clock-loss cleanup
  useEffect(() => {
    if (typeof navigator === 'undefined' || typeof navigator.requestMIDIAccess !== 'function') {
      setPermissionState('unsupported');
      return;
    }

    let cancelled = false;
    let midiAccess: MIDIAccess | null = null;
    const attached = new Map<string, MIDIInput>();

    const syncPorts = () => {
      if (!midiAccess || cancelled) return;
      const currentInputs = new Map<string, MIDIInput>();
      const currentOutputs = new Map<string, MIDIOutput>();

      for (const input of midiAccess.inputs.values()) {
        if (input.state === 'connected') currentInputs.set(input.id, input);
      }
      for (const output of midiAccess.outputs.values()) {
        if (output.state === 'connected') currentOutputs.set(output.id, output);
      }
      outputsMapRef.current = currentOutputs;

      const nextPorts = Array.from(currentInputs.values(), (input) => ({
        id: input.id,
        name: input.name || 'MIDI Input',
        manufacturer: input.manufacturer || '',
        state: input.state,
      }));
      const nextOutputPorts = Array.from(currentOutputs.values(), (output) => ({
        id: output.id,
        name: output.name || 'MIDI Output',
        manufacturer: output.manufacturer || '',
        state: output.state,
      }));

      // Detect disconnected inputs (release held voices + notify clock-loss if active clock source dropped)
      const prevClockInId = resolvedClockInPortIdRef.current;
      const prevClockInName = clockInPortNameRef.current;
      for (const [id, input] of attached.entries()) {
        if (currentInputs.get(id) === input) continue;
        input.onmidimessage = null;
        attached.delete(id);
        routerRef.current?.releasePort(id);
        if (syncConfigRef.current.role === 'receive' && prevClockInId && id === prevClockInId) {
          clockReceiverRef.current?.handlePortDisconnected(
            input.name || prevClockInName || 'Clock Input',
            performance.now()
          );
        }
      }

      const nextResolved = autoPickPorts(nextPorts, profileRef.current);
      routerRef.current?.setResolvedPorts(nextResolved.performancePortId, nextResolved.controlPortId);

      const nextClockInId = resolveSyncPort(
        nextPorts,
        syncConfigRef.current.clockInPortId,
        syncConfigRef.current.clockInPortName,
        true
      );
      const nextClockOutId = resolveSyncPort(
        nextOutputPorts,
        syncConfigRef.current.clockOutPortId,
        syncConfigRef.current.clockOutPortName,
        true
      );
      resolvedClockInPortIdRef.current = nextClockInId;
      resolvedClockOutPortIdRef.current = nextClockOutId;

      for (const input of currentInputs.values()) {
        if (!attached.has(input.id)) {
          const portId = input.id;
          const portName = input.name || 'MIDI Input';
          input.onmidimessage = (ev: MIDIMessageEvent) => {
            if (!ev.data || input.state !== 'connected' || attached.get(portId) !== input) return;

            // System Real-Time & SPP messages are isolated from instrument/control routing
            if (isSystemRealtimeMessage(ev.data)) {
              if (
                syncConfigRef.current.role === 'receive' &&
                portId === resolvedClockInPortIdRef.current
              ) {
                const ts =
                  typeof ev.timeStamp === 'number' && Number.isFinite(ev.timeStamp) && ev.timeStamp > 0
                    ? ev.timeStamp
                    : performance.now();
                clockReceiverRef.current?.handleMessage(ev.data, ts);
                const statusByte = ev.data[0];
                if (statusByte === MIDI_START_BYTE) {
                  pushSyncMonitor(portName, 'MIDI Start (0xFA)', 'Sync In → Start');
                } else if (statusByte === MIDI_CONTINUE_BYTE) {
                  pushSyncMonitor(portName, 'MIDI Continue (0xFB)', 'Sync In → Continue');
                } else if (statusByte === MIDI_STOP_BYTE) {
                  pushSyncMonitor(portName, 'MIDI Stop (0xFC)', 'Sync In → Stop');
                } else if (statusByte === MIDI_SPP_BYTE) {
                  const beats = parseSongPositionPointer(ev.data);
                  if (beats !== null) {
                    pushSyncMonitor(portName, `SPP Beat ${beats}`, 'Sync In → Seek');
                  }
                }
              }
              return;
            }

            routerRef.current?.handleMessage({
              portId,
              portName,
              data: ev.data,
              timestamp: ev.timeStamp,
            });
          };
          attached.set(input.id, input);
        }
      }

      setPorts(nextPorts);
      setOutputPorts(nextOutputPorts);
    };

    navigator
      .requestMIDIAccess()
      .then((access) => {
        if (cancelled) return;
        midiAccess = access;
        setPermissionState('granted');
        access.onstatechange = syncPorts;
        syncPorts();
      })
      .catch(() => {
        if (!cancelled) setPermissionState('denied');
      });

    return () => {
      cancelled = true;
      if (midiAccess) {
        midiAccess.onstatechange = null;
      }
      for (const [id, input] of attached.entries()) {
        input.onmidimessage = null;
        routerRef.current?.releasePort(id);
      }
      attached.clear();
      outputsMapRef.current.clear();
    };
  }, [pushSyncMonitor]);

  const perfPort = ports.find((p) => p.id === resolved.performancePortId);
  const statusLabel =
    permissionState === 'unsupported'
      ? 'MIDI: Off'
      : permissionState === 'denied'
        ? 'MIDI: Denied'
        : perfPort
          ? `MIDI: ${perfPort.name.slice(0, 18)}`
          : ports.length > 0 || outputPorts.length > 0
            ? `MIDI: ${ports.length} in / ${outputPorts.length} out`
            : 'MIDI: Ready';

  return {
    supported: permissionState !== 'unsupported',
    permissionState,
    statusLabel,
    ports,
    outputPorts,
    resolvedPerfPortId: resolved.performancePortId,
    resolvedCtrlPortId: resolved.controlPortId,
    resolvedClockOutPortId,
    resolvedClockInPortId,
    profile,
    setProfile,
    syncConfig,
    setSyncConfig,
    syncStatus,
    syncFeedbackWarning,
    dismissSyncWarning,
    notifySyncTransportStart,
    notifySyncTransportStop,
    learnAction,
    startLearn,
    clearBinding,
    monitorLog,
    clearMonitor,
    panicMidi,
  };
}

// Keep unused constant imported cleanly if needed by diagnostics
export { MIDI_CLOCK_PPQN };
