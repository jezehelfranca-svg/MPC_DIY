/**
 * MIDI Settings & Controller Profile Drawer/Modal (PR 02).
 *
 * Exposes separate Performance Port and Software Control Port selectors,
 * MPK mini IV & legacy controller profiles, Key/Pad MIDI channel isolation,
 * Bank B Kit/Perform mode, Knob Pickup mode, Software Control Learn table,
 * live MIDI Monitor log, and Panic button.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CircleDot,
  Clock,
  OctagonX,
  Radio,
  ShieldCheck,
  Trash2,
  Usb,
  X,
} from 'lucide-react';
import {
  USB_MODE_LABELS,
  getUsbHardwareMode,
  setUsbHardwareMode,
  type UsbHardwareMode,
  type UsbModeResponse,
} from '../engine/usbMode';
import {
  BANK_A_LABELS,
  BANK_B_PERFORM_LABELS,
  BUILTIN_CONTROLLER_PROFILES,
  FX_CC_PRESETS,
  TRANSPORT_ACTION_LABELS,
  sanitizeMidiInChannelFilter,
  type BankBMode,
  type ControllerProfile,
  type KnobPickupMode,
  type PadMapPresetId,
  type TransportActionId,
} from '../engine/midi/profiles';
import { PERFORM_FX } from '../engine/performFx';
import type { MidiMonitorEntry } from '../engine/midi/router';
import type {
  MidiSyncConfig,
  MidiSyncFeedbackWarning,
  MidiSyncRole,
  MidiSyncRuntimeStatus,
} from '../engine/midi/sync';
import { isLoopbackMidiPortName } from '../engine/midi/profiles';
import { isLoopbackPortName } from '../engine/midi/sync';
import type { MidiPortSummary } from '../hooks/useMidiInputs';

export interface MidiSettingsProps {
  open: boolean;
  onClose: () => void;
  supported: boolean;
  permissionState: 'pending' | 'granted' | 'denied' | 'unsupported';
  ports: MidiPortSummary[];
  outputPorts: MidiPortSummary[];
  resolvedPerfPortId: string | null;
  resolvedCtrlPortId: string | null;
  resolvedClockOutPortId: string | null;
  resolvedClockInPortId: string | null;
  /** Output port currently used for pad LED feedback (null = off / unresolved). */
  resolvedLedOutPortId?: string | null;
  profile: ControllerProfile;
  onProfileChange: (next: ControllerProfile | ((prev: ControllerProfile) => ControllerProfile)) => void;
  syncConfig: MidiSyncConfig;
  onSyncConfigChange: (next: MidiSyncConfig | ((prev: MidiSyncConfig) => MidiSyncConfig)) => void;
  syncStatus: MidiSyncRuntimeStatus;
  syncFeedbackWarning: MidiSyncFeedbackWarning | null;
  onDismissSyncWarning: () => void;
  projectBpm: number;
  learnAction: TransportActionId | null;
  onStartLearn: (action: TransportActionId | null) => void;
  onClearBinding: (action: TransportActionId) => void;
  learnKnobIndex?: number | null;
  onStartLearnKnob?: (knobIndex: number | null) => void;
  onClearKnobBinding?: (knobIndex: number) => void;
  onClearAllKnobBindings?: () => void;
  monitorLog: MidiMonitorEntry[];
  onClearMonitor: () => void;
  onPanic: () => void;
}

const TRANSPORT_ACTIONS: TransportActionId[] = [
  'play',
  'stop',
  'record',
  'overdub',
  'loop',
  'undo',
  'hold',
];

/** Task 4.2: Raspberry Pi USB-C Device/Host switch with a live status readout. */
const UsbHardwareModeSection: React.FC = () => {
  const [response, setResponse] = useState<UsbModeResponse | null>(null);
  const [pendingMode, setPendingMode] = useState<UsbHardwareMode | null>(null);
  const isPortableStaticBuild =
    import.meta.env.MODE === 'single' ||
    (typeof window !== 'undefined' && window.location.protocol === 'file:');
  const [loading, setLoading] = useState(!isPortableStaticBuild);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    const res = await getUsbHardwareMode();
    if (!mountedRef.current) return;
    setResponse(res);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (isPortableStaticBuild) return;
    void refresh();
  }, [refresh, isPortableStaticBuild]);

  const choose = async (mode: UsbHardwareMode) => {
    if (pendingMode) return;
    setPendingMode(mode);
    const res = await setUsbHardwareMode(mode);
    if (!mountedRef.current) return;
    setPendingMode(null);
    setResponse(res);
  };

  const reported = response?.status?.mode ?? 'unknown';
  const unsupported = response?.unsupportedPlatform === true;
  const statusText = loading
    ? 'Checking USB mode…'
    : response === null && isPortableStaticBuild
      ? 'Portable build — run via Express server on Raspberry Pi'
      : unsupported
      ? 'Unavailable on this platform'
      : reported === 'unknown'
        ? 'Unknown'
        : USB_MODE_LABELS[reported];

  return (
    <div
      data-testid="usb-hardware-mode"
      className="p-3 rounded-md border border-[#22293a] bg-[#0c1019] flex flex-col gap-2"
    >
      <h3 className="font-mono text-[11px] uppercase tracking-wider text-[#9aa5ba] font-semibold flex items-center gap-1.5">
        <Usb className="w-3.5 h-3.5 text-sky-400" />
        USB Mode (Raspberry Pi Hardware)
      </h3>
      <div
        role="group"
        aria-label="USB Hardware Mode"
        className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 bg-[#121723] border border-[#2a3348] rounded p-1"
      >
        {(['device', 'host'] as UsbHardwareMode[]).map((mode) => {
          const active = !unsupported && reported === mode;
          return (
            <button
              key={mode}
              type="button"
              data-testid={`usb-mode-${mode}`}
              aria-pressed={active}
              disabled={pendingMode !== null}
              onClick={() => void choose(mode)}
              className={`py-1.5 px-2 rounded text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap disabled:opacity-60 disabled:cursor-wait ${
                active ? 'bg-sky-500 text-slate-950' : 'text-[#9aa5ba] hover:text-white'
              }`}
            >
              {pendingMode === mode ? 'Switching…' : USB_MODE_LABELS[mode]}
            </button>
          );
        })}
      </div>
      <div
        data-testid="usb-mode-status"
        role="status"
        className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded border border-[#1f2636] bg-[#080b12] font-mono text-[10px]"
      >
        <span className="text-[#c8d2e6]">
          Current: <span className="text-sky-300">{statusText}</span>
          {response?.status && !unsupported && (
            <span className="text-[#7f8ba3]">
              {' '}
              · gadget {response.status.gadgetBound ? 'bound' : 'unbound'}
              {response.status.udc ? ` · UDC ${response.status.udc}` : ''}
              {response.status.role ? ` · role ${response.status.role}` : ''}
            </span>
          )}
        </span>
        <button
          type="button"
          data-testid="usb-mode-refresh"
          disabled={loading || pendingMode !== null}
          onClick={() => void refresh()}
          className="text-[#7f8ba3] hover:text-white cursor-pointer disabled:opacity-50"
        >
          Refresh
        </button>
      </div>
      {response && response.message && (
        <p
          data-testid="usb-mode-message"
          className={`text-[10px] ${response.ok ? 'text-emerald-300' : 'text-amber-300'}`}
        >
          {response.message}
        </p>
      )}
    </div>
  );
};

export const MidiSettings: React.FC<MidiSettingsProps> = ({
  open,
  onClose,
  supported,
  permissionState,
  ports,
  outputPorts,
  resolvedPerfPortId,
  resolvedCtrlPortId,
  resolvedClockOutPortId,
  resolvedClockInPortId,
  resolvedLedOutPortId = null,
  profile,
  onProfileChange,
  syncConfig,
  onSyncConfigChange,
  syncStatus,
  syncFeedbackWarning,
  onDismissSyncWarning,
  projectBpm,
  learnAction,
  onStartLearn,
  onClearBinding,
  learnKnobIndex = null,
  onStartLearnKnob,
  onClearKnobBinding,
  onClearAllKnobBindings,
  monitorLog,
  onClearMonitor,
  onPanic,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (learnAction) onStartLearn(null);
      if (learnKnobIndex !== null) onStartLearnKnob?.(null);
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, learnAction, onStartLearn, learnKnobIndex, onStartLearnKnob, onClose]);

  if (!open) return null;

  const perfSelection = (profile.performancePortId && resolvedPerfPortId) || profile.performancePortId;
  const ctrlSelection = (profile.controlPortId && resolvedCtrlPortId) || profile.controlPortId;
  const clockOutSelection =
    (syncConfig.clockOutPortId && resolvedClockOutPortId) || syncConfig.clockOutPortId;
  const clockInSelection =
    (syncConfig.clockInPortId && resolvedClockInPortId) || syncConfig.clockInPortId;

  const ledEnabled = profile.ledFeedbackEnabled === true;
  const ledCandidatePorts = outputPorts.filter(
    (p) => !isLoopbackMidiPortName(p.name) && !isLoopbackPortName(p.name)
  );
  const ledSelection = (profile.ledOutputPortId && resolvedLedOutPortId) || profile.ledOutputPortId || '';

  const applyPreset = (presetId: PadMapPresetId) => {
    const preset = BUILTIN_CONTROLLER_PROFILES.find((p) => p.padMapPreset === presetId);
    if (!preset) return;
    onProfileChange((prev) => ({
      ...prev,
      id: preset.id,
      name: preset.name,
      padMapPreset: preset.padMapPreset,
      keyChannel: preset.keyChannel,
      padChannel: preset.padChannel,
      bankBMode: preset.bankBMode,
      fxCcStart: preset.fxCcStart,
    }));
  };

  const handleSelectPerfPort = (portId: string) => {
    const found = ports.find((p) => p.id === portId);
    onProfileChange((prev) => ({
      ...prev,
      performancePortId: portId,
      performancePortName: found?.name ?? '',
    }));
  };

  const handleSelectCtrlPort = (portId: string) => {
    const found = ports.find((p) => p.id === portId);
    onProfileChange((prev) => ({
      ...prev,
      controlPortId: portId,
      controlPortName: found?.name ?? '',
    }));
  };

  const handleSelectClockOutPort = (portId: string) => {
    const found = outputPorts.find((p) => p.id === portId);
    onSyncConfigChange((prev) => ({
      ...prev,
      clockOutPortId: portId,
      clockOutPortName: found?.name ?? '',
    }));
  };

  const handleSelectClockInPort = (portId: string) => {
    const found = ports.find((p) => p.id === portId);
    onSyncConfigChange((prev) => ({
      ...prev,
      clockInPortId: portId,
      clockInPortName: found?.name ?? '',
    }));
  };

  const resolvedClockOutPort = outputPorts.find((p) => p.id === resolvedClockOutPortId) ?? null;
  const resolvedClockInPort = ports.find((p) => p.id === resolvedClockInPortId) ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="MIDI Controller Settings"
      data-testid="midi-settings-modal"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] overflow-y-auto rounded-lg border border-[#2a3348] bg-[#10141f] text-[#e5ebf5] shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#222836] bg-[#131826]">
          <div className="flex items-center gap-2.5">
            <Radio className="w-4 h-4 text-amber-400" />
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                MIDI Controller, Port Routing & External Sync
              </h2>
              <p className="text-[11px] text-[#8d98ae]">
                Separate Performance Port (Ch {profile.keyChannel} Keys / Ch {profile.padChannel} Pads), Software Control, and MIDI Clock Sync.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onPanic}
              className="px-2.5 py-1.5 rounded bg-rose-950/60 hover:bg-rose-900/70 border border-rose-500/50 text-rose-200 text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <OctagonX className="w-3.5 h-3.5" />
              <span>MIDI Panic</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close MIDI settings"
              className="p-1.5 rounded bg-[#1c212e] hover:bg-[#262e42] text-[#b8c3d8] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 flex flex-col gap-4 text-xs">
          {/* Web MIDI Status Banner */}
          {!supported || permissionState === 'denied' ? (
            <div className="px-3 py-2 rounded border border-amber-500/40 bg-amber-950/30 text-amber-200">
              {!supported
                ? 'Web MIDI is not available in this browser. All Scenes, Flow transitions, Hold, and Timeline capture controls remain fully usable on screen.'
                : 'Web MIDI permission was denied. Check browser site permissions or continue using the on-screen Scenes and Flow controls.'}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded border border-[#232b3d] bg-[#0b0e16]">
              <span className="font-mono text-[11px] text-[#9aa5ba]">
                Detected MIDI Inputs:{' '}
                <strong className="text-emerald-300">{ports.length}</strong>
                <span className="mx-2 text-[#3a455e]">|</span>
                MIDI Outputs:{' '}
                <strong className="text-sky-300">{outputPorts.length}</strong>
              </span>
              <span className="font-mono text-[11px] text-[#7f8ba3]">
                DAW / Plugin / DIN ports are ignored during auto-pick unless manually selected.
              </span>
            </div>
          )}

          {/* Profile & Port Selectors */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-3 rounded-md border border-[#22293a] bg-[#0c1019] flex flex-col gap-2.5">
              <h3 className="font-mono text-[11px] uppercase tracking-wider text-amber-300 font-semibold">
                1. Controller Profile & Ports
              </h3>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-[#9aa5ba]">Preset Profile</span>
                <select
                  aria-label="Controller Profile Preset"
                  data-testid="midi-profile-select"
                  value={profile.padMapPreset}
                  onChange={(e) => applyPreset(e.target.value as PadMapPresetId)}
                  className="bg-[#121723] border border-[#2a3348] rounded px-2 py-1.5 text-xs text-white focus:outline-none focus:border-amber-400 cursor-pointer"
                >
                  {BUILTIN_CONTROLLER_PROFILES.map((p) => (
                    <option key={p.padMapPreset} value={p.padMapPreset}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-[#9aa5ba]">
                  Performance Port <span className="text-[#6e7b93]">(Keys, Pads, Mod, Bend, FX)</span>
                </span>
                <select
                  aria-label="Performance MIDI Port"
                  data-testid="midi-perf-port-select"
                  value={perfSelection}
                  onChange={(e) => handleSelectPerfPort(e.target.value)}
                  className="bg-[#121723] border border-[#2a3348] rounded px-2 py-1.5 text-xs text-white focus:outline-none focus:border-amber-400 cursor-pointer"
                >
                  <option value="">
                    Auto-pick MIDI Port
                    {resolvedPerfPortId
                      ? ` (${ports.find((p) => p.id === resolvedPerfPortId)?.name ?? 'Connected'})`
                      : ' (None connected)'}
                  </option>
                  <option value="__none__">Disabled (No Performance Port)</option>
                  {perfSelection && perfSelection !== '__none__' && !ports.some((p) => p.id === perfSelection) && (
                    <option value={perfSelection}>{profile.performancePortName || 'Saved port'} (Disconnected)</option>
                  )}
                  {ports.map((p) => (
                    <option key={p.id} value={p.id} disabled={Boolean(profile.controlPortId) && p.id === resolvedCtrlPortId}>
                      {p.name} {p.manufacturer ? `· ${p.manufacturer}` : ''}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-[#9aa5ba]">
                  Software Control Port <span className="text-[#6e7b93]">(Learned Transport Actions)</span>
                </span>
                <select
                  aria-label="Software Control MIDI Port"
                  data-testid="midi-ctrl-port-select"
                  value={ctrlSelection}
                  onChange={(e) => handleSelectCtrlPort(e.target.value)}
                  className="bg-[#121723] border border-[#2a3348] rounded px-2 py-1.5 text-xs text-white focus:outline-none focus:border-sky-400 cursor-pointer"
                >
                  <option value="">
                    Auto-pick Software Control Port
                    {resolvedCtrlPortId
                      ? ` (${ports.find((p) => p.id === resolvedCtrlPortId)?.name ?? 'Connected'})`
                      : ' (None)'}
                  </option>
                  <option value="__none__">Disabled (No Control Port)</option>
                  {ctrlSelection && ctrlSelection !== '__none__' && !ports.some((p) => p.id === ctrlSelection) && (
                    <option value={ctrlSelection}>{profile.controlPortName || 'Saved port'} (Disconnected)</option>
                  )}
                  {ports.map((p) => (
                    <option key={p.id} value={p.id} disabled={Boolean(profile.performancePortId) && p.id === resolvedPerfPortId}>
                      {p.name} {p.manufacturer ? `· ${p.manufacturer}` : ''}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Channel Isolation & Bank B Role */}
            <div className="p-3 rounded-md border border-[#22293a] bg-[#0c1019] flex flex-col gap-2.5">
              <h3 className="font-mono text-[11px] uppercase tracking-wider text-sky-300 font-semibold">
                2. Channel Isolation & Bank B Role
              </h3>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-[#9aa5ba]">Keyboard Channel</span>
                  <select
                    aria-label="Keyboard MIDI Channel"
                    value={profile.keyChannel}
                    onChange={(e) =>
                      onProfileChange((prev) => ({ ...prev, keyChannel: Number(e.target.value) }))
                    }
                    className="bg-[#121723] border border-[#2a3348] rounded px-2 py-1.5 font-mono text-xs text-white cursor-pointer"
                  >
                    {Array.from({ length: 16 }, (_, i) => i + 1).map((ch) => (
                      <option key={ch} value={ch}>
                        Ch {ch}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-[#9aa5ba]">Pads Channel</span>
                  <select
                    aria-label="Pads MIDI Channel"
                    value={profile.padChannel}
                    onChange={(e) =>
                      onProfileChange((prev) => ({ ...prev, padChannel: Number(e.target.value) }))
                    }
                    className="bg-[#121723] border border-[#2a3348] rounded px-2 py-1.5 font-mono text-xs text-white cursor-pointer"
                  >
                    {Array.from({ length: 16 }, (_, i) => i + 1).map((ch) => (
                      <option key={ch} value={ch}>
                        Ch {ch}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-[#9aa5ba]">MIDI In Port Mode</span>
                  <select
                    aria-label="MIDI In Port Mode"
                    data-testid="midi-in-port-mode"
                    value={profile.midiInPortMode ?? 'specific'}
                    onChange={(e) =>
                      onProfileChange((prev) => ({
                        ...prev,
                        midiInPortMode: e.target.value === 'all' ? 'all' : 'specific',
                      }))
                    }
                    className="bg-[#121723] border border-[#2a3348] rounded px-2 py-1.5 text-xs text-white cursor-pointer"
                  >
                    <option value="specific">Specific port</option>
                    <option value="all">All ports</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-[#9aa5ba]">MIDI In Channel</span>
                  <select
                    aria-label="MIDI In Channel"
                    data-testid="midi-in-channel-filter"
                    value={String(profile.midiInChannelFilter ?? 'all')}
                    onChange={(e) =>
                      onProfileChange((prev) => ({
                        ...prev,
                        midiInChannelFilter: sanitizeMidiInChannelFilter(
                          e.target.value === 'all' ? 'all' : Number(e.target.value)
                        ),
                      }))
                    }
                    className="bg-[#121723] border border-[#2a3348] rounded px-2 py-1.5 font-mono text-xs text-white cursor-pointer"
                  >
                    <option value="all">All</option>
                    {Array.from({ length: 16 }, (_, i) => i + 1).map((ch) => (
                      <option key={ch} value={ch}>
                        Ch {ch}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {profile.midiInPortMode === 'all' && (
                <p className="text-[10px] text-[#7f8ba3]">
                  All ports mode ignores loopback / virtual ports and the input matching the Clock Output device.
                </p>
              )}

              <div className="flex flex-col gap-1">
                <span className="text-[11px] text-[#9aa5ba]">Program Change (0xC0)</span>
                <button
                  type="button"
                  data-testid="midi-program-change-toggle"
                  aria-label="Program Change (0xC0)"
                  aria-pressed={profile.programChangeEnabled ?? true}
                  onClick={() =>
                    onProfileChange((prev) => ({
                      ...prev,
                      programChangeEnabled: !(prev.programChangeEnabled ?? true),
                    }))
                  }
                  className={`py-1.5 rounded text-xs font-semibold cursor-pointer transition-colors border border-[#2a3348] ${
                    (profile.programChangeEnabled ?? true)
                      ? 'bg-teal-500 text-slate-950'
                      : 'bg-[#121723] text-[#9aa5ba] hover:text-white'
                  }`}
                >
                  {(profile.programChangeEnabled ?? true) ? 'Enabled' : 'Disabled'}
                </button>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-[11px] text-[#9aa5ba]">Pad LED Feedback</span>
                <button
                  type="button"
                  data-testid="midi-led-feedback-toggle"
                  aria-label="Pad LED Feedback"
                  aria-pressed={ledEnabled}
                  onClick={() => onProfileChange((prev) => ({ ...prev, ledFeedbackEnabled: !(prev.ledFeedbackEnabled === true) }))}
                  className={`py-1.5 rounded text-xs font-semibold cursor-pointer transition-colors border border-[#2a3348] ${
                    ledEnabled ? 'bg-teal-500 text-slate-950' : 'bg-[#121723] text-[#9aa5ba] hover:text-white'
                  }`}
                >
                  {ledEnabled ? 'Enabled' : 'Disabled'}
                </button>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-[#9aa5ba]">LED Output Port</span>
                  <select
                    data-testid="midi-led-output-port"
                    aria-label="LED Output Port"
                    value={ledSelection}
                    onChange={(e) => {
                      const found = ledCandidatePorts.find((p) => p.id === e.target.value);
                      onProfileChange((prev) => ({
                        ...prev,
                        ledOutputPortId: found ? found.id : '',
                        ledOutputPortName: found ? found.name : '',
                      }));
                    }}
                    className="bg-[#121723] border border-[#2a3348] rounded px-2 py-1.5 font-mono text-xs text-white cursor-pointer"
                  >
                    <option value="">Auto / Off</option>
                    {ledSelection && !ledCandidatePorts.some((p) => p.id === ledSelection) && (
                      <option value={ledSelection}>
                        {profile.ledOutputPortName || ledSelection} (disconnected)
                      </option>
                    )}
                    {ledCandidatePorts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="text-[10px] text-[#7f8ba3]">
                  Optional, controller-dependent (many pad controllers such as Akai MPK mini ignore host Note-On LEDs).
                </p>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-[11px] text-[#9aa5ba]">Bank B (Notes 44–51) Role</span>
                <div className="grid grid-cols-2 gap-1.5 bg-[#121723] border border-[#2a3348] rounded p-1">
                  {(['kit', 'perform'] as BankBMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      data-testid={`midi-bankb-${mode}`}
                      aria-pressed={profile.bankBMode === mode}
                      onClick={() => onProfileChange((prev) => ({ ...prev, bankBMode: mode }))}
                      className={`py-1.5 rounded text-xs font-semibold cursor-pointer transition-colors ${
                        profile.bankBMode === mode
                          ? mode === 'perform'
                            ? 'bg-teal-500 text-slate-950'
                            : 'bg-amber-500 text-slate-950'
                          : 'text-[#9aa5ba] hover:text-white'
                      }`}
                    >
                      {mode === 'kit' ? 'Kit (Pads 9–16)' : 'Perform (Scenes + Hold)'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-[#9aa5ba]">FX Knobs Start CC</span>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={profile.fxCcStart}
                    onChange={(e) => {
                      const value = e.currentTarget.valueAsNumber;
                      if (!Number.isFinite(value)) return;
                      onProfileChange((prev) => ({
                        ...prev,
                        fxCcStart: Math.max(0, Math.min(120, Math.round(value))),
                      }));
                    }}
                    className="bg-[#121723] border border-[#2a3348] rounded px-2 py-1 font-mono text-xs text-white"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-[#9aa5ba]">Knob Pickup</span>
                  <select
                    aria-label="Knob Pickup Mode"
                    value={profile.pickupMode}
                    onChange={(e) =>
                      onProfileChange((prev) => ({
                        ...prev,
                        pickupMode: e.target.value as KnobPickupMode,
                      }))
                    }
                    className="bg-[#121723] border border-[#2a3348] rounded px-2 py-1 text-xs text-white cursor-pointer"
                  >
                    <option value="immediate">Immediate</option>
                    <option value="pickup">Pickup (Wait for match)</option>
                  </select>
                </label>

                <label className="col-span-2 flex flex-col gap-1">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-[11px] text-[#9aa5ba]">
                      Akai MPK / Controller CC Range
                    </span>
                    <div className="flex flex-wrap items-center gap-1">
                      {FX_CC_PRESETS.map((preset) => {
                        const active = (profile.fxCcStart ?? 20) === preset.start;
                        return (
                          <button
                            key={preset.start}
                            type="button"
                            data-testid={`midi-fx-cc-preset-${preset.start}`}
                            title={preset.hint}
                            onClick={() =>
                              onProfileChange((prev) => ({
                                ...prev,
                                fxCcStart: preset.start,
                              }))
                            }
                            className={`px-1.5 py-0.5 rounded border font-mono text-[10px] cursor-pointer transition-colors ${
                              active
                                ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                                : 'bg-[#121723] border-[#2a3348] text-[#9aa5ba] hover:text-white'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </label>

                <label className="col-span-2 flex flex-col gap-1">
                  <span className="text-[11px] text-[#9aa5ba]">
                    K1–K8 Knob Target (CC{profile.fxCcStart ?? 20}–{(profile.fxCcStart ?? 20) + 7})
                  </span>
                  <select
                    aria-label="K1–K8 Knob Target"
                    data-testid="midi-fx-knob-target"
                    value={profile.fxKnobTarget === 'padfx' ? 'padfx' : 'perform'}
                    onChange={(e) =>
                      onProfileChange((prev) => ({
                        ...prev,
                        fxKnobTarget: e.target.value === 'padfx' ? 'padfx' : 'perform',
                      }))
                    }
                    className="bg-[#121723] border border-[#2a3348] rounded px-2 py-1 text-xs text-white cursor-pointer"
                  >
                    <option value="perform">Perform FX</option>
                    <option value="padfx">Focused Plugin / Pad FX (K1–K8)</option>
                  </select>
                </label>
              </div>
            </div>
          </div>

          {/* K1–K8 Perform FX / Knob Learn */}
          {onStartLearnKnob && (
            <div
              data-testid="midi-fx-knob-learn-section"
              className="p-3 rounded-md border border-[#22293a] bg-[#0c1019] flex flex-col gap-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-mono text-[11px] uppercase tracking-wider text-amber-300 font-semibold">
                  K1–K8 Perform FX Knob Learn
                </h3>
                <div className="flex items-center gap-1.5">
                  {learnKnobIndex !== null && (
                    <button
                      type="button"
                      onClick={() => onStartLearnKnob(null)}
                      className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/60 text-amber-200 font-mono text-[10px] cursor-pointer"
                    >
                      Turn K{learnKnobIndex + 1} ({PERFORM_FX[learnKnobIndex]?.name}) · Cancel
                    </button>
                  )}
                  {onClearAllKnobBindings &&
                    Object.keys(profile.fxKnobBindings ?? {}).length > 0 && (
                      <button
                        type="button"
                        data-testid="midi-fx-knob-reset-learn"
                        onClick={onClearAllKnobBindings}
                        className="px-2 py-0.5 rounded bg-[#161d2c] border border-[#2a3348] text-[#9aa5ba] hover:text-white font-mono text-[10px] cursor-pointer"
                      >
                        Reset Learn
                      </button>
                    )}
                </div>
              </div>
              <p className="text-[11px] text-[#8d98ae]">
                Turn knobs with the default range above, or click Learn and twist each Akai MPK knob (works on any channel and overrides CC1 Mod Wheel when mapped).
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-1.5">
                {PERFORM_FX.map((fx, idx) => {
                  const learned = profile.fxKnobBindings?.[idx];
                  const isLearning = learnKnobIndex === idx;
                  const defaultCc = (profile.fxCcStart ?? 20) + idx;
                  return (
                    <div
                      key={fx.id}
                      className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded border ${
                        isLearning
                          ? 'border-amber-400 bg-amber-950/30'
                          : 'border-[#202738] bg-[#111623]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[#e5ebf5] text-[11px] truncate">
                          K{idx + 1} · {fx.name}
                        </div>
                        <div className="font-mono text-[10px] text-[#8692aa] truncate">
                          {learned ? (
                            <span className="text-emerald-300">
                              Ch {learned.channel} · CC {learned.cc}
                            </span>
                          ) : (
                            <span>
                              Ch {profile.keyChannel} · CC {defaultCc}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          data-testid={`midi-fx-learn-${idx}`}
                          onClick={() => onStartLearnKnob(isLearning ? null : idx)}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                            isLearning
                              ? 'bg-amber-500 text-slate-950'
                              : 'bg-[#1b2233] hover:bg-[#263047] text-[#d4dceb] border border-[#2d374f]'
                          }`}
                        >
                          {isLearning ? '...' : 'Learn'}
                        </button>
                        {learned && onClearKnobBinding && (
                          <button
                            type="button"
                            aria-label={`Clear K${idx + 1} ${fx.name} binding`}
                            onClick={() => onClearKnobBinding(idx)}
                            className="p-0.5 rounded bg-[#1a2030] hover:bg-rose-950/70 text-[#8d98ae] hover:text-rose-200 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Bank A & Bank B Reference Summary */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
            <div className="px-3 py-2 rounded border border-[#1f2636] bg-[#0b0e15]">
              <div className="font-mono text-[10px] uppercase text-[#7f8ba3] mb-1">
                Bank A (Notes 36–43 · Ch {profile.padChannel})
              </div>
              <div className="flex flex-wrap gap-1">
                {BANK_A_LABELS.map((lbl, idx) => (
                  <span
                    key={lbl}
                    className="px-1.5 py-0.5 rounded bg-[#151b29] border border-[#252e42] font-mono text-[10px] text-[#cbd5e1]"
                  >
                    P{idx + 1} {lbl}
                  </span>
                ))}
              </div>
            </div>
            <div className="px-3 py-2 rounded border border-[#1f2636] bg-[#0b0e15]">
              <div className="font-mono text-[10px] uppercase text-[#7f8ba3] mb-1">
                Bank B ({profile.bankBMode === 'perform' ? 'Perform · Scenes 1–7 + Hold' : 'Kit · Pads 9–16'})
              </div>
              <div className="flex flex-wrap gap-1">
                {BANK_B_PERFORM_LABELS.map((lbl, idx) => (
                  <span
                    key={lbl}
                    className={`px-1.5 py-0.5 rounded border font-mono text-[10px] ${
                      profile.bankBMode === 'perform'
                        ? idx === 7
                          ? 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                          : 'bg-teal-950/40 border-teal-500/40 text-teal-200'
                        : 'bg-[#151b29] border-[#252e42] text-[#cbd5e1]'
                    }`}
                  >
                    B{idx + 1} {profile.bankBMode === 'perform' ? lbl : `Pad ${idx + 9}`}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Software Control Transport Learn */}
          <div className="p-3 rounded-md border border-[#22293a] bg-[#0c1019] flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h3 className="font-mono text-[11px] uppercase tracking-wider text-teal-300 font-semibold">
                3. Software Control Transport Learn
              </h3>
              {learnAction && (
                <button
                  type="button"
                  onClick={() => onStartLearn(null)}
                  className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/60 text-amber-200 font-mono text-[10px] cursor-pointer"
                >
                  Waiting for press ({TRANSPORT_ACTION_LABELS[learnAction]}) · Cancel
                </button>
              )}
            </div>
            <p className="text-[11px] text-[#8d98ae]">
              {resolvedCtrlPortId
                ? 'Click Learn, then press the controller button once. Hardware messages vary by mode and firmware.'
                : 'Connect and select a Software Control Port to learn transport buttons.'}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {TRANSPORT_ACTIONS.map((action) => {
                const binding = profile.transportBindings[action];
                const isLearning = learnAction === action;
                return (
                  <div
                    key={action}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border ${
                      isLearning
                        ? 'border-amber-400 bg-amber-950/30'
                        : 'border-[#202738] bg-[#111623]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#e5ebf5] text-[11px]">
                        {TRANSPORT_ACTION_LABELS[action]}
                      </div>
                      <div className="font-mono text-[10px] text-[#8692aa] flex items-center gap-1">
                        {binding ? (
                          <>
                            <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                            <span>
                              Ch {binding.channel} · {binding.kind.toUpperCase()} {binding.number}
                              {binding.verified ? ' · Verified' : ''}
                            </span>
                          </>
                        ) : (
                          <span>Unmapped</span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onStartLearn(isLearning ? null : action)}
                        disabled={!resolvedCtrlPortId && !isLearning}
                        className={`px-2 py-1 rounded text-[10px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50 ${
                          isLearning
                            ? 'bg-amber-500 text-slate-950'
                            : 'bg-[#1b2233] hover:bg-[#263047] text-[#d4dceb] border border-[#2d374f]'
                        }`}
                      >
                        <CircleDot className="w-3 h-3" />
                        <span>{isLearning ? 'Listening...' : 'Learn'}</span>
                      </button>
                      {binding && (
                        <button
                          type="button"
                          aria-label={`Clear ${TRANSPORT_ACTION_LABELS[action]} binding`}
                          onClick={() => onClearBinding(action)}
                          className="p-1 rounded bg-[#1a2030] hover:bg-rose-950/70 text-[#8d98ae] hover:text-rose-200 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 4. External MIDI Sync (Clock Send / Receive — PR 13) */}
          <div
            data-testid="midi-sync-section"
            className="p-3 rounded-md border border-[#22293a] bg-[#0c1019] flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-mono text-[11px] uppercase tracking-wider text-amber-300 font-semibold flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-amber-400" />
                4. External MIDI Sync (24 PPQN Clock & Transport)
              </h3>
              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-300">
                <ShieldCheck className="w-3 h-3" />
                <span>Send & Receive mutually exclusive (no feedback loops)</span>
              </span>
            </div>

            {/* Role selector */}
            <div
              role="group"
              aria-label="MIDI Clock Sync Role"
              className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 bg-[#121723] border border-[#2a3348] rounded p-1"
            >
              {(
                [
                  { id: 'off', label: 'Off (Internal Clock)' },
                  { id: 'send', label: 'Send Clock (Master → Gear)' },
                  { id: 'receive', label: 'Receive Clock (Ext Master)' },
                ] as { id: MidiSyncRole; label: string }[]
              ).map((opt) => {
                const active = syncConfig.role === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`midi-sync-role-${opt.id}`}
                    aria-pressed={active}
                    onClick={() => onSyncConfigChange((prev) => ({ ...prev, role: opt.id }))}
                    className={`py-1.5 px-2 rounded text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                      active
                        ? opt.id === 'send'
                          ? 'bg-teal-500 text-slate-950'
                          : opt.id === 'receive'
                            ? 'bg-emerald-500 text-slate-950'
                            : 'bg-[#252e42] text-white'
                        : 'text-[#9aa5ba] hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Live Sync Status Readout */}
            <div
              data-testid="midi-sync-status"
              className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded border border-[#1f2636] bg-[#080b12]"
            >
              <div className="flex items-center gap-2 min-w-0">
                <div className="flex items-center gap-1 shrink-0" aria-hidden="true">
                  {[0, 1, 2, 3].map((beat) => {
                    const lit =
                      (syncStatus.lockState === 'sending' || syncStatus.lockState === 'locked') &&
                      syncStatus.beatPhase === beat;
                    return (
                      <span
                        key={beat}
                        className={`w-2 h-2 rounded-full transition-colors ${
                          syncStatus.lockState === 'lost'
                            ? 'bg-rose-500'
                            : lit
                              ? beat === 0
                                ? 'bg-amber-400'
                                : 'bg-emerald-400'
                              : 'bg-[#202738]'
                        }`}
                      />
                    );
                  })}
                </div>
                <span className="font-mono text-[11px] text-[#dce2ee] truncate">
                  {syncConfig.role === 'off' && 'Internal clock active · MIDI Clock Send & Receive off'}
                  {syncConfig.role === 'send' &&
                    (resolvedClockOutPort
                      ? `Sending 24 PPQN · ${projectBpm.toFixed(1)} BPM → ${resolvedClockOutPort.name}`
                      : 'Waiting for a connected MIDI Output port')}
                  {syncConfig.role === 'receive' &&
                    (syncStatus.lockState === 'locked' && syncStatus.externalBpm !== null
                      ? `External Clock Locked · ${syncStatus.externalBpm.toFixed(1)} BPM (±${syncStatus.jitterMs.toFixed(1)} ms)`
                      : syncStatus.lockState === 'locking'
                        ? 'Locking onto incoming 0xF8 pulses...'
                        : syncStatus.lockState === 'lost'
                          ? 'Clock Lost — transport stopped cleanly'
                          : resolvedClockInPort
                            ? `Waiting for external 0xF8 clock on ${resolvedClockInPort.name}...`
                            : 'Select a connected MIDI Input port for external clock')}
                </span>
              </div>
              <span className="font-mono text-[10px] text-[#7f8ba3] shrink-0 tabular-nums">
                {syncConfig.role !== 'off' ? `${syncStatus.pulseCount} pulses` : '24 PPQN'}
              </span>
            </div>

            {/* Clock-Loss / Runtime Warning */}
            {syncStatus.warning && (
              <div
                role="alert"
                data-testid="midi-sync-warning"
                className={`flex items-start justify-between gap-2 px-2.5 py-2 rounded border text-[11px] ${
                  syncStatus.lockState === 'lost'
                    ? 'border-rose-500/60 bg-rose-950/40 text-rose-200'
                    : 'border-amber-500/40 bg-amber-950/30 text-amber-200'
                }`}
              >
                <div className="flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{syncStatus.warning}</span>
                </div>
                <button
                  type="button"
                  onClick={onDismissSyncWarning}
                  aria-label="Dismiss sync warning"
                  className="text-[10px] font-mono underline shrink-0 cursor-pointer hover:text-white"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Feedback Prevention Guard Banner */}
            {syncFeedbackWarning && (
              <div
                data-testid="midi-sync-feedback-guard"
                className={`flex items-start gap-1.5 px-2.5 py-2 rounded border text-[11px] ${
                  syncFeedbackWarning.severity === 'warning'
                    ? 'border-amber-500/50 bg-amber-950/35 text-amber-200'
                    : 'border-sky-500/30 bg-sky-950/25 text-sky-200'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{syncFeedbackWarning.message}</span>
              </div>
            )}

            {/* Send Clock Role Options */}
            {syncConfig.role === 'send' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-[#9aa5ba]">
                    Clock Output Port <span className="text-[#6e7b93]">(MPK mini IV / Synth / Drum Machine)</span>
                  </span>
                  <select
                    aria-label="Clock Output MIDI Port"
                    data-testid="midi-clock-out-select"
                    value={clockOutSelection}
                    onChange={(e) => handleSelectClockOutPort(e.target.value)}
                    className="bg-[#121723] border border-[#2a3348] rounded px-2 py-1.5 text-xs text-white focus:outline-none focus:border-teal-400 cursor-pointer"
                  >
                    <option value="">
                      Auto-pick MIDI Output
                      {resolvedClockOutPort ? ` (${resolvedClockOutPort.name})` : ' (None connected)'}
                    </option>
                    <option value="__none__">Disabled (No Output)</option>
                    {clockOutSelection &&
                      clockOutSelection !== '__none__' &&
                      !outputPorts.some((p) => p.id === clockOutSelection) && (
                        <option value={clockOutSelection}>
                          {syncConfig.clockOutPortName || 'Saved output'} (Disconnected)
                        </option>
                      )}
                    {outputPorts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {p.manufacturer ? `· ${p.manufacturer}` : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-[#9aa5ba]">
                    Clock Send Offset <span className="text-[#6e7b93]">(-50 to +50 ms)</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      aria-label="Clock Send Offset milliseconds"
                      type="range"
                      min={-50}
                      max={50}
                      step={1}
                      value={syncConfig.sendOffsetMs}
                      onChange={(e) =>
                        onSyncConfigChange((prev) => ({
                          ...prev,
                          sendOffsetMs: Number(e.target.value),
                        }))
                      }
                      className="studio-slider flex-1"
                    />
                    <span className="font-mono text-[11px] text-teal-300 tabular-nums w-12 text-right">
                      {syncConfig.sendOffsetMs > 0 ? `+${syncConfig.sendOffsetMs}` : syncConfig.sendOffsetMs} ms
                    </span>
                  </div>
                </label>

                <div className="md:col-span-2 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-[#cbd5e1]">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={syncConfig.sendTransport}
                      onChange={(e) =>
                        onSyncConfigChange((prev) => ({ ...prev, sendTransport: e.target.checked }))
                      }
                    />
                    <span>Send Start / Continue / Stop (0xFA / 0xFB / 0xFC)</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={syncConfig.sendIdleClock}
                      onChange={(e) =>
                        onSyncConfigChange((prev) => ({ ...prev, sendIdleClock: e.target.checked }))
                      }
                    />
                    <span>Send Idle Clock while stopped (locks MPK Arp & Note Repeat)</span>
                  </label>
                </div>

                <p className="md:col-span-2 text-[10px] text-[#7f8ba3]">
                  MPK mini IV tip: Set Global Clock to <strong>External</strong> (Shift + Loop) so hardware Arpeggiator and Note Repeat lock tightly to project BPM.
                </p>
              </div>
            )}

            {/* Receive Clock Role Options */}
            {syncConfig.role === 'receive' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-[#9aa5ba]">
                    Clock Input Port <span className="text-[#6e7b93]">(External DAW / Sequencer Master)</span>
                  </span>
                  <select
                    aria-label="Clock Input MIDI Port"
                    data-testid="midi-clock-in-select"
                    value={clockInSelection}
                    onChange={(e) => handleSelectClockInPort(e.target.value)}
                    className="bg-[#121723] border border-[#2a3348] rounded px-2 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-400 cursor-pointer"
                  >
                    <option value="">
                      Auto-pick MIDI Input
                      {resolvedClockInPort ? ` (${resolvedClockInPort.name})` : ' (None connected)'}
                    </option>
                    <option value="__none__">Disabled (No Clock Input)</option>
                    {clockInSelection &&
                      clockInSelection !== '__none__' &&
                      !ports.some((p) => p.id === clockInSelection) && (
                        <option value={clockInSelection}>
                          {syncConfig.clockInPortName || 'Saved clock input'} (Disconnected)
                        </option>
                      )}
                    {ports.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {p.manufacturer ? `· ${p.manufacturer}` : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-[#9aa5ba]">
                    Clock-Loss Timeout <span className="text-[#6e7b93]">(Clean stop if master drops)</span>
                  </span>
                  <select
                    aria-label="Clock Loss Timeout"
                    data-testid="midi-clock-timeout-select"
                    value={syncConfig.clockLossTimeoutMs}
                    onChange={(e) =>
                      onSyncConfigChange((prev) => ({
                        ...prev,
                        clockLossTimeoutMs: Number(e.target.value),
                      }))
                    }
                    className="bg-[#121723] border border-[#2a3348] rounded px-2 py-1.5 font-mono text-xs text-white focus:outline-none focus:border-emerald-400 cursor-pointer"
                  >
                    <option value={400}>400 ms (Tight)</option>
                    <option value={600}>600 ms (Recommended)</option>
                    <option value={1000}>1000 ms (Relaxed)</option>
                    <option value={1500}>1500 ms (Slow tempos)</option>
                  </select>
                </label>

                <div className="md:col-span-2 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-[#cbd5e1]">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={syncConfig.receiveTransport}
                      onChange={(e) =>
                        onSyncConfigChange((prev) => ({ ...prev, receiveTransport: e.target.checked }))
                      }
                    />
                    <span>Follow External Start / Continue / Stop & Song Position Pointer</span>
                  </label>
                </div>

                <p className="md:col-span-2 text-[10px] text-[#7f8ba3]">
                  While receiving external clock, MIDI Clock Send is disabled automatically. Disconnecting the external clock source halts playback cleanly and displays a warning.
                </p>
              </div>
            )}
          </div>

          {/* Task 4.2: Raspberry Pi USB Device/Host mode */}
          <UsbHardwareModeSection />

          {/* 5. Live MIDI Event Monitor */}
          <div className="p-3 rounded-md border border-[#22293a] bg-[#0c1019] flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h3 className="font-mono text-[11px] uppercase tracking-wider text-[#9aa5ba] font-semibold flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-emerald-400" />
                5. Live MIDI Monitor
              </h3>
              <button
                type="button"
                onClick={onClearMonitor}
                className="text-[10px] font-mono text-[#7f8ba3] hover:text-white cursor-pointer"
              >
                Clear
              </button>
            </div>
            <div className="max-h-28 overflow-y-auto rounded bg-[#080a10] border border-[#1a202e] p-2 font-mono text-[10px]">
              {monitorLog.length === 0 ? (
                <div className="text-[#5e6a82]">
                  No incoming MIDI events yet. Play keys, tap pads, or move knobs to verify port & channel routing.
                </div>
              ) : (
                <div className="flex flex-col gap-0.5">
                  {monitorLog.map((entry) => (
                    <div key={entry.id} className="flex items-center justify-between gap-2">
                      <span className="text-[#8894aa] truncate max-w-[140px]">{entry.portName}</span>
                      <span className="text-[#8894aa] shrink-0 capitalize">{entry.role}</span>
                      <span className="text-sky-300 shrink-0">
                        {entry.channel === 0 ? 'SYS' : `Ch ${entry.channel}`}
                      </span>
                      <span className="text-[#e5ebf5] flex-1 truncate">{entry.summary}</span>
                      <span className="text-teal-300 shrink-0">{entry.action}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
