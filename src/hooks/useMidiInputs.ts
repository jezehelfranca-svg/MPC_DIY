/**
 * React hook managing Web MIDI access, hot-plug cleanup, separate Performance &
 * Software Control port assignment, MIDI Learn, and live event monitor (PR 02).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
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

export interface MidiPortSummary {
  id: string;
  name: string;
  manufacturer: string;
  state: string;
}

export interface UseMidiInputsResult {
  supported: boolean;
  permissionState: 'pending' | 'granted' | 'denied' | 'unsupported';
  statusLabel: string;
  ports: MidiPortSummary[];
  resolvedPerfPortId: string | null;
  resolvedCtrlPortId: string | null;
  profile: ControllerProfile;
  setProfile: (next: ControllerProfile | ((prev: ControllerProfile) => ControllerProfile)) => void;
  learnAction: TransportActionId | null;
  startLearn: (action: TransportActionId | null) => void;
  clearBinding: (action: TransportActionId) => void;
  monitorLog: MidiMonitorEntry[];
  clearMonitor: () => void;
  panicMidi: () => void;
}

export function useMidiInputs(callbacks: Omit<MidiRouterCallbacks, 'onLearnedBinding' | 'onMonitor'>): UseMidiInputsResult {
  const [profile, setProfileState] = useState<ControllerProfile>(() => loadSavedControllerProfile());
  const [ports, setPorts] = useState<MidiPortSummary[]>([]);
  const [permissionState, setPermissionState] = useState<'pending' | 'granted' | 'denied' | 'unsupported'>(() =>
    typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function' ? 'pending' : 'unsupported'
  );
  const [learnAction, setLearnAction] = useState<TransportActionId | null>(null);
  const [monitorLog, setMonitorLog] = useState<MidiMonitorEntry[]>([]);

  const profileRef = useRef(profile);
  profileRef.current = profile;

  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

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
      onLearnedBinding: (action: TransportActionId, binding: MidiTransportBinding) => {
        setLearnAction(null);
        setProfile((prev) => updateTransportBinding(prev, action, binding));
      },
      onMonitor: (entry: MidiMonitorEntry) => {
        setMonitorLog((prev) => [entry, ...prev.slice(0, 29)]);
      },
    });
  }

  const resolved = autoPickPorts(ports, profile);

  // Keep router profile & resolved port IDs in sync
  useEffect(() => {
    const r = routerRef.current;
    if (!r) return;
    r.setProfile(profile);
    r.setResolvedPorts(resolved.performancePortId, resolved.controlPortId);
  }, [profile, resolved.performancePortId, resolved.controlPortId]);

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
  }, []);

  // Subscribe to Web MIDI API with hot-plug cleanup
  useEffect(() => {
    if (typeof navigator === 'undefined' || typeof navigator.requestMIDIAccess !== 'function') {
      setPermissionState('unsupported');
      return;
    }

    let cancelled = false;
    let midiAccess: MIDIAccess | null = null;
    const attached = new Map<string, MIDIInput>();

    const syncInputs = () => {
      if (!midiAccess || cancelled) return;
      const currentInputs = new Map<string, MIDIInput>();

      for (const input of midiAccess.inputs.values()) {
        if (input.state === 'connected') currentInputs.set(input.id, input);
      }
      const nextPorts = Array.from(currentInputs.values(), (input) => ({
        id: input.id,
        name: input.name || 'MIDI Input',
        manufacturer: input.manufacturer || '',
        state: input.state,
      }));

      for (const [id, input] of attached.entries()) {
        if (currentInputs.get(id) === input) continue;
        input.onmidimessage = null;
        attached.delete(id);
        routerRef.current?.releasePort(id);
      }

      const nextResolved = autoPickPorts(nextPorts, profileRef.current);
      routerRef.current?.setResolvedPorts(nextResolved.performancePortId, nextResolved.controlPortId);

      for (const input of currentInputs.values()) {
        if (!attached.has(input.id)) {
          const portId = input.id;
          const portName = input.name || 'MIDI Input';
          input.onmidimessage = (ev: MIDIMessageEvent) => {
            if (!ev.data || input.state !== 'connected' || attached.get(portId) !== input) return;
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
    };

    navigator
      .requestMIDIAccess()
      .then((access) => {
        if (cancelled) return;
        midiAccess = access;
        setPermissionState('granted');
        access.onstatechange = syncInputs;
        syncInputs();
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
    };
  }, []);

  const perfPort = ports.find((p) => p.id === resolved.performancePortId);
  const statusLabel =
    permissionState === 'unsupported'
      ? 'MIDI: Off'
      : permissionState === 'denied'
        ? 'MIDI: Denied'
        : perfPort
          ? `MIDI: ${perfPort.name.slice(0, 18)}`
          : ports.length > 0
            ? `MIDI: ${ports.length} ports`
            : 'MIDI: Ready';

  return {
    supported: permissionState !== 'unsupported',
    permissionState,
    statusLabel,
    ports,
    resolvedPerfPortId: resolved.performancePortId,
    resolvedCtrlPortId: resolved.controlPortId,
    profile,
    setProfile,
    learnAction,
    startLearn,
    clearBinding,
    monitorLog,
    clearMonitor,
    panicMidi,
  };
}
