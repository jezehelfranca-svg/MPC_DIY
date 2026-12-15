/**
 * MIDI controller profiles, pad note maps, and local persistence (PR 02 / Section 4).
 *
 * Separates Performance Port (keys, pads, mod, sustain, bend, FX knobs) from
 * Software Control Port (learned transport actions), and keeps conventional
 * 16-pad consecutive mapping as a selectable legacy profile.
 */

export type PadMapPresetId = 'mpk-custom' | 'mpk-stock-a' | 'legacy-16';
export type BankBMode = 'kit' | 'perform';
export type KnobPickupMode = 'immediate' | 'pickup';
export type FxKnobTarget = 'perform' | 'padfx';

export type TransportActionId =
  | 'play'
  | 'stop'
  | 'record'
  | 'overdub'
  | 'loop'
  | 'undo'
  | 'hold';

export const TRANSPORT_ACTION_LABELS: Record<TransportActionId, string> = {
  play: 'Play / Pause',
  stop: 'Stop',
  record: 'Record',
  overdub: 'Overdub',
  loop: 'Loop / Mode',
  undo: 'Undo',
  hold: 'Hold Scene',
};

export interface MidiTransportBinding {
  /** 'note' (0x90) or 'cc' (0xb0) */
  kind: 'note' | 'cc';
  /** 1-based MIDI channel (1..16) */
  channel: number;
  /** Note number or CC number (0..127) */
  number: number;
  /** Name of the Software Control Port where this binding was learned. */
  portName?: string;
  /** Whether the user has verified this binding with a real controller press. */
  verified: boolean;
}

export interface ControllerProfile {
  id: string;
  name: string;
  /** Performance input port selection ('' = auto-pick first non-control port, '__none__' = disabled). */
  performancePortId: string;
  performancePortName: string;
  /** Software Control input port selection ('' = auto-pick, '__none__' = disabled). */
  controlPortId: string;
  controlPortName: string;
  /** 1-based MIDI channel for keyboard (default 1). */
  keyChannel: number;
  /** 1-based MIDI channel for drum/scene pads (default 10). */
  padChannel: number;
  /** Preset mapping notes 36..43 (and 44..51 in Kit mode) to pad indices 0..15. */
  padMapPreset: PadMapPresetId;
  /** Bank B (notes 44..51) role: 'kit' plays pads 9..16, 'perform' launches scenes 1..7 + Hold. */
  bankBMode: BankBMode;
  /** Starting CC for K1..K8 Performance FX knobs (default 20 -> CC20..27). */
  fxCcStart: number;
  /** K1..K8 target: 'perform' (default) drives Performance FX; 'padfx' drives the selected Pad FX plugin. */
  fxKnobTarget?: FxKnobTarget;
  /** Absolute knob pickup behavior. */
  pickupMode: KnobPickupMode;
  /** Learned transport bindings (Software Control Port). */
  transportBindings: Partial<Record<TransportActionId, MidiTransportBinding>>;
  /** 'specific' (default) accepts only the Performance Port; 'all' accepts every non-excluded input port. */
  midiInPortMode?: MidiInPortMode;
  /** 'all' (default) or 1-based channel 1..16 accepted from performance input. */
  midiInChannelFilter?: MidiInChannelFilter;
  /** Whether 0xC0 Program Change messages switch kits / patches (default true). */
  programChangeEnabled?: boolean;
  /** Optional pad LED feedback to a controller output port (default false; controller-dependent). */
  ledFeedbackEnabled?: boolean;
  /** Selected LED output port id ('' = auto / off). */
  ledOutputPortId?: string;
  /** Selected LED output port name, used to re-resolve after port id changes. */
  ledOutputPortName?: string;
}

export type MidiInPortMode = 'all' | 'specific';
export type MidiInChannelFilter = 'all' | number;

/** True for obvious virtual / loopback MIDI port names that must never feed back into performance input. */
export function isLoopbackMidiPortName(name: string): boolean {
  return /\bloopmidi\b|\biac\s*driver\b|\bthrough\b|\bvirtual\b/i.test(name);
}

export function sanitizeMidiInChannelFilter(value: unknown): MidiInChannelFilter {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 16) return value;
  return 'all';
}

/**
 * Bank A (notes 36..43) pad index maps (0-based into active bank 0..15).
 * - mpk-custom: Kick(A01=0), Snare(A03=2), Closed Hat(A05=4), Open Hat(A06=5),
 *               Clap(A04=3), Rim(A07=6), Low Tom(A09=8), Crash(A12=11)
 * - mpk-stock-a: A02(1), A03(2), A05(4), A06(5), A04(3), A07(6), A09(8), A12(11)
 * - legacy-16: consecutive 0..15 for notes 36..51
 */
export const BANK_A_CUSTOM_MAP: readonly number[] = [0, 2, 4, 5, 3, 6, 8, 11];
export const BANK_A_STOCK_MAP: readonly number[] = [1, 2, 4, 5, 3, 6, 8, 11];
export const BANK_B_KIT_MAP: readonly number[] = [8, 9, 10, 11, 12, 13, 14, 15];

export const BANK_A_LABELS: readonly string[] = [
  'Kick',
  'Snare',
  'Closed Hat',
  'Open Hat',
  'Clap',
  'Rim',
  'Low Tom',
  'Crash',
];

export const BANK_B_PERFORM_LABELS: readonly string[] = [
  'Intro',
  'Verse',
  'Lift',
  'Chorus',
  'Bridge',
  'Final Chorus',
  'Outro',
  'Hold On/Off',
];

export function resolvePadIndexForNote(preset: PadMapPresetId, midiNote: number): number | null {
  if (midiNote < 36 || midiNote > 51) return null;
  const offset = midiNote - 36;
  if (preset === 'legacy-16') return offset;
  if (offset < 8) {
    return preset === 'mpk-stock-a' ? BANK_A_STOCK_MAP[offset] : BANK_A_CUSTOM_MAP[offset];
  }
  return BANK_B_KIT_MAP[offset - 8];
}

/**
 * Inverse of resolvePadIndexForNote: the MIDI note whose press triggers `padIndex`
 * (and therefore the note an LED-capable controller expects for that pad).
 * Returns null for pads with no physical note, and for Bank B in 'perform' mode
 * (notes 44..51 launch scenes there, so lighting them would mislead the player).
 */
export function resolveMidiNoteForPadIndex(
  preset: PadMapPresetId,
  padIndex: number,
  bankBMode: BankBMode
): number | null {
  if (!Number.isInteger(padIndex) || padIndex < 0 || padIndex > 15) return null;
  if (preset === 'legacy-16') return 36 + padIndex;
  if (padIndex >= 8) {
    return bankBMode === 'kit' ? 44 + (padIndex - 8) : null;
  }
  const map = preset === 'mpk-stock-a' ? BANK_A_STOCK_MAP : BANK_A_CUSTOM_MAP;
  const slot = map.indexOf(padIndex);
  return slot >= 0 ? 36 + slot : null;
}

export function createDefaultControllerProfile(preset: PadMapPresetId = 'legacy-16'): ControllerProfile {
  return {
    id: preset === 'legacy-16' ? 'profile-legacy-16' : `profile-${preset}`,
    name:
      preset === 'mpk-custom'
        ? 'MPK mini IV · Custom Perform'
        : preset === 'mpk-stock-a'
          ? 'MPK mini IV · Stock A Kit'
          : 'Standard 16-Pad (Legacy)',
    performancePortId: '',
    performancePortName: '',
    controlPortId: '',
    controlPortName: '',
    keyChannel: 1,
    padChannel: 10,
    padMapPreset: preset,
    bankBMode: preset === 'legacy-16' ? 'kit' : 'perform',
    fxCcStart: 20,
    fxKnobTarget: 'perform',
    pickupMode: 'immediate',
    transportBindings: {},
    midiInPortMode: 'specific',
    midiInChannelFilter: 'all',
    programChangeEnabled: true,
    ledFeedbackEnabled: false,
    ledOutputPortId: '',
    ledOutputPortName: '',
  };
}

export const BUILTIN_CONTROLLER_PROFILES: readonly ControllerProfile[] = [
  createDefaultControllerProfile('legacy-16'),
  createDefaultControllerProfile('mpk-custom'),
  createDefaultControllerProfile('mpk-stock-a'),
];

/**
 * Port selection policy (Section 4):
 * - Avoid auto-selecting DAW, Plugin, or DIN ports unless explicitly assigned by the user.
 * - Prefer MIDI Port for performance and Software Control Port for control.
 */
export function isExcludedAutoPort(portName: string): boolean {
  return /\b(daw|plugin|din)\b/i.test(portName);
}

export function isLikelyControlPort(portName: string): boolean {
  return /software\s*control|control\s*port|mackie|hui/i.test(portName);
}

export function autoPickPorts(
  ports: { id: string; name: string; state?: string }[],
  profile: ControllerProfile
): { performancePortId: string | null; controlPortId: string | null } {
  const connected = ports.filter((port) => port.state !== 'disconnected');
  const resolveSelection = (id: string, name: string): string | null => {
    if (id === '__none__') return null;
    if (connected.some((port) => port.id === id)) return id;
    const matches = connected.filter((port) => name && port.name === name);
    return matches.length === 1 ? matches[0].id : null;
  };

  const explicitPerfId = resolveSelection(profile.performancePortId, profile.performancePortName);
  const ctrlId = profile.controlPortId || profile.controlPortName
    ? resolveSelection(profile.controlPortId, profile.controlPortName)
    : connected.find((port) =>
      port.id !== explicitPerfId && !isExcludedAutoPort(port.name) && isLikelyControlPort(port.name)
    )?.id ?? null;

  const performanceCandidates = connected.filter((port) =>
    port.id !== ctrlId && !isExcludedAutoPort(port.name) && !isLikelyControlPort(port.name)
  );
  const perfId = profile.performancePortId || profile.performancePortName
    ? explicitPerfId
    : (performanceCandidates.find((port) => /\bmidi\s*port\b/i.test(port.name)) ?? performanceCandidates[0])?.id ?? null;

  return { performancePortId: perfId === ctrlId ? null : perfId, controlPortId: ctrlId };
}

export function updateTransportBinding(
  profile: ControllerProfile,
  action: TransportActionId,
  binding: MidiTransportBinding
): ControllerProfile {
  const transportBindings = { ...profile.transportBindings };
  for (const [otherAction, otherBinding] of Object.entries(transportBindings) as [TransportActionId, MidiTransportBinding][]) {
    if (otherBinding && otherBinding.kind === binding.kind && otherBinding.channel === binding.channel &&
      otherBinding.number === binding.number && (!otherBinding.portName || otherBinding.portName === binding.portName)) {
      delete transportBindings[otherAction];
    }
  }
  transportBindings[action] = binding;
  return { ...profile, transportBindings };
}

const STORAGE_KEY = 'mpc_diy_midi_profile_v1';

export function loadSavedControllerProfile(): ControllerProfile {
  try {
    if (typeof localStorage === 'undefined') return createDefaultControllerProfile('legacy-16');
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultControllerProfile('legacy-16');
    const parsed = JSON.parse(raw) as Partial<ControllerProfile>;
    const base = createDefaultControllerProfile(
      parsed.padMapPreset === 'mpk-custom' || parsed.padMapPreset === 'mpk-stock-a'
        ? parsed.padMapPreset
        : 'legacy-16'
    );
    return {
      ...base,
      ...parsed,
      keyChannel: Math.max(1, Math.min(16, Math.round(parsed.keyChannel ?? base.keyChannel))),
      padChannel: Math.max(1, Math.min(16, Math.round(parsed.padChannel ?? base.padChannel))),
      bankBMode: parsed.bankBMode === 'perform' ? 'perform' : 'kit',
      pickupMode: parsed.pickupMode === 'pickup' ? 'pickup' : 'immediate',
      fxKnobTarget: parsed.fxKnobTarget === 'padfx' ? 'padfx' : 'perform',
      transportBindings: parsed.transportBindings && typeof parsed.transportBindings === 'object'
        ? parsed.transportBindings
        : {},
      midiInPortMode: parsed.midiInPortMode === 'all' ? 'all' : 'specific',
      midiInChannelFilter: sanitizeMidiInChannelFilter(parsed.midiInChannelFilter),
      programChangeEnabled: typeof parsed.programChangeEnabled === 'boolean' ? parsed.programChangeEnabled : true,
      ledFeedbackEnabled: typeof parsed.ledFeedbackEnabled === 'boolean' ? parsed.ledFeedbackEnabled : false,
      ledOutputPortId: typeof parsed.ledOutputPortId === 'string' ? parsed.ledOutputPortId : '',
      ledOutputPortName: typeof parsed.ledOutputPortName === 'string' ? parsed.ledOutputPortName : '',
    };
  } catch {
    return createDefaultControllerProfile('legacy-16');
  }
}

export function saveControllerProfile(profile: ControllerProfile): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage failures in private browsing / opaque iframes
  }
}
