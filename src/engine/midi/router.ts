/**
 * Pure, testable MIDI message router (PR 02 / Section 4).
 *
 * Key guarantees:
 * - Separates Performance Port from Software Control Port.
 * - Routes by port, channel (1-based), message type, and current mode.
 * - Channel 1 notes (including pitches 36..51) ALWAYS route to the armed synth/keygroup,
 *   never colliding with Channel 10 drum/scene pads.
 * - Normalizes Note-On velocity 0 to Note-Off.
 * - Tracks every held voice by `${portId}:${channel}:${pitch}` storing its original
 *   destination until release (so switching banks, target, or Kit/Perform mode mid-hold
 *   never leaves stuck notes or runaway repeats).
 * - Handles Sustain Pedal (CC64), 14-bit Pitch Bend, Mod Wheel (CC1), Perform FX (CC20..27).
 * - Consumes learned transport controls before instrument routing, dispatching once per press
 *   and ignoring release messages.
 */
import { midiNumberToNoteName } from '../musicTheory';
import { PERFORM_FX, type PerformFxId } from '../performFx';
import {
  resolvePadIndexForNote,
  type ControllerProfile,
  type MidiTransportBinding,
  type TransportActionId,
} from './profiles';

export interface MidiPacket {
  portId: string;
  portName: string;
  data: Uint8Array | number[];
  timestamp?: number;
}

export interface MidiMonitorEntry {
  id: number;
  at: number;
  portName: string;
  role: 'performance' | 'control' | 'unassigned';
  channel: number;
  summary: string;
  action: string;
}

export interface MidiRouterCallbacks {
  onNoteOn: (noteName: string, velocity: number, midi: number) => void;
  onNoteOff: (noteName: string, midi: number) => void;
  onPadDown: (padIndex: number, velocity: number) => void;
  onPadUp: (padIndex: number) => void;
  onSceneLaunch: (slotIndex: number) => void;
  onToggleHold: () => void;
  onPerformFx: (id: PerformFxId, value: number) => void;
  onModWheel: (norm: number) => void;
  onPitchBend: (semitones: number) => void;
  onTransportAction: (action: TransportActionId) => void;
  onChopTap?: () => boolean;
  onLearnedBinding?: (action: TransportActionId, binding: MidiTransportBinding) => void;
  onMonitor?: (entry: MidiMonitorEntry) => void;
}

type HeldVoice =
  | { kind: 'note'; portId: string; noteName: string; midi: number; sustained: boolean }
  | { kind: 'pad'; portId: string; padIndex: number };

export class MidiRouter {
  private profile: ControllerProfile;
  private perfPortId: string | null = null;
  private ctrlPortId: string | null = null;
  private heldVoices = new Map<string, HeldVoice>();
  private sustainDown = false;
  private learnTarget: TransportActionId | null = null;
  private monitorSeq = 1;
  private callbacks: MidiRouterCallbacks;

  constructor(profile: ControllerProfile, callbacks: MidiRouterCallbacks) {
    this.profile = profile;
    this.callbacks = callbacks;
  }

  public setProfile(profile: ControllerProfile): void {
    this.profile = profile;
  }

  public setResolvedPorts(perfPortId: string | null, ctrlPortId: string | null): void {
    this.perfPortId = perfPortId;
    this.ctrlPortId = ctrlPortId;
  }

  public setCallbacks(callbacks: MidiRouterCallbacks): void {
    this.callbacks = callbacks;
  }

  public startLearn(action: TransportActionId | null): void {
    this.learnTarget = action;
  }

  public getLearnTarget(): TransportActionId | null {
    return this.learnTarget;
  }

  public getHeldVoiceCount(): number {
    return this.heldVoices.size;
  }

  private emitMonitor(
    portName: string,
    role: 'performance' | 'control' | 'unassigned',
    channel: number,
    summary: string,
    action: string
  ): void {
    this.callbacks.onMonitor?.({
      id: this.monitorSeq++,
      at: Date.now(),
      portName: portName || 'MIDI Input',
      role,
      channel,
      summary,
      action,
    });
  }

  /** Releases all voices owned by a disconnected port. */
  public releasePort(portId: string): void {
    for (const [key, voice] of Array.from(this.heldVoices.entries())) {
      if (voice.portId !== portId) continue;
      this.heldVoices.delete(key);
      if (voice.kind === 'note') {
        this.callbacks.onNoteOff(voice.noteName, voice.midi);
      } else {
        this.callbacks.onPadUp(voice.padIndex);
      }
    }
    if (this.perfPortId === portId && this.sustainDown) {
      this.sustainDown = false;
    }
  }

  /** Panic: releases all held voices, clears sustain, and recenters pitch bend. */
  public panic(): void {
    for (const [key, voice] of Array.from(this.heldVoices.entries())) {
      this.heldVoices.delete(key);
      if (voice.kind === 'note') {
        this.callbacks.onNoteOff(voice.noteName, voice.midi);
      } else {
        this.callbacks.onPadUp(voice.padIndex);
      }
    }
    this.sustainDown = false;
    this.callbacks.onPitchBend(0);
  }

  public handleMessage(packet: MidiPacket): void {
    const { portId, portName, data } = packet;
    if (!data || data.length < 2) return;

    const status = data[0];
    // Ignore System Realtime / Common messages (0xf0+) in Release 1 router
    if (status >= 0xf0) return;

    const rawCmd = status & 0xf0;
    const channel = (status & 0x0f) + 1; // 1..16
    const data1 = data[1] ?? 0;
    const data2 = data[2] ?? 0;

    // Normalize Note-On velocity 0 to Note-Off
    const isNoteOn = rawCmd === 0x90 && data2 > 0;
    const isNoteOff = rawCmd === 0x80 || (rawCmd === 0x90 && data2 === 0);
    const isCC = rawCmd === 0xb0;
    const isPitchBend = rawCmd === 0xe0;

    const isControlPort = this.ctrlPortId !== null && portId === this.ctrlPortId;
    const isPerfPort =
      this.perfPortId !== null
        ? portId === this.perfPortId
        : !isControlPort && this.profile.performancePortId !== '__none__';

    const role: 'performance' | 'control' | 'unassigned' = isControlPort
      ? 'control'
      : isPerfPort
        ? 'performance'
        : 'unassigned';

    // 1. MIDI Learn mode intercepts first Note-On or CC press (> 0)
    if (this.learnTarget && (isNoteOn || (isCC && data2 > 0))) {
      const action = this.learnTarget;
      const binding: MidiTransportBinding = {
        kind: isNoteOn ? 'note' : 'cc',
        channel,
        number: data1,
        portName: portName || undefined,
        verified: true,
      };
      this.learnTarget = null;
      this.callbacks.onLearnedBinding?.(action, binding);
      this.emitMonitor(
        portName,
        role,
        channel,
        isNoteOn ? `Note ${data1} vel ${data2}` : `CC ${data1} val ${data2}`,
        `Learned → ${action}`
      );
      return;
    }

    // 2. Check learned transport bindings BEFORE instrument routing (prevents sound bleed)
    if (isNoteOn || isNoteOff || isCC) {
      const matchedAction = this.findMatchingTransportBinding(
        isCC ? 'cc' : 'note',
        channel,
        data1,
        portName,
        isControlPort
      );
      if (matchedAction) {
        const isPress = isNoteOn || (isCC && data2 > 0);
        if (isPress) {
          this.callbacks.onTransportAction(matchedAction);
          this.emitMonitor(
            portName,
            role,
            channel,
            isCC ? `CC ${data1} val ${data2}` : `Note ${data1} vel ${data2}`,
            `Transport: ${matchedAction}`
          );
        }
        // Release messages (note-off or CC value 0) are consumed silently
        return;
      }
    }

    // Software Control Port never plays synth or drum sounds even if unmapped
    if (isControlPort && !isPerfPort) {
      if (isNoteOn || (isCC && data2 > 0)) {
        this.emitMonitor(
          portName,
          'control',
          channel,
          isCC ? `CC ${data1} val ${data2}` : `Note ${data1} vel ${data2}`,
          'Unmapped control (ignored)'
        );
      }
      return;
    }

    if (!isPerfPort) {
      return;
    }

    // 3. Performance Port: Pitch Bend (14-bit, +/- 2 semitones)
    if (isPitchBend && channel === this.profile.keyChannel) {
      const raw14 = ((data2 & 0x7f) << 7) | (data1 & 0x7f);
      const norm = (raw14 - 8192) / 8192; // -1..+1
      const semitones = Number((norm * 2).toFixed(3));
      this.callbacks.onPitchBend(semitones);
      this.emitMonitor(portName, 'performance', channel, `Pitch Bend ${raw14}`, `Bend ${semitones.toFixed(2)}st`);
      return;
    }

    // 4. Performance Port: Control Change (Mod, Sustain, Perform FX)
    if (isCC) {
      const norm = data2 / 127;
      if (data1 === 1 && channel === this.profile.keyChannel) {
        this.callbacks.onModWheel(norm);
        this.emitMonitor(portName, 'performance', channel, `CC1 Mod ${data2}`, `Mod ${Math.round(norm * 100)}%`);
        return;
      }
      if (data1 === 64 && channel === this.profile.keyChannel) {
        const down = data2 >= 64;
        this.handleSustainChange(down);
        this.emitMonitor(portName, 'performance', channel, `CC64 Sustain ${data2}`, down ? 'Sustain ON' : 'Sustain OFF');
        return;
      }
      const fxStart = this.profile.fxCcStart ?? 20;
      if (data1 >= fxStart && data1 < fxStart + PERFORM_FX.length) {
        const fx = PERFORM_FX[data1 - fxStart];
        this.callbacks.onPerformFx(fx.id, norm);
        this.emitMonitor(portName, 'performance', channel, `CC${data1} val ${data2}`, `FX ${fx.name}`);
        return;
      }
      return;
    }

    // 5. Performance Port: Note-On
    const voiceKey = `${portId}:${channel}:${data1}`;
    if (isNoteOn) {
      if (this.callbacks.onChopTap?.()) {
        this.emitMonitor(portName, 'performance', channel, `Note ${data1} vel ${data2}`, 'Chop tap');
        return;
      }
      const velocity = Math.max(0.12, Math.min(1, data2 / 127));

      // Pad channel (default Ch 10)
      if (channel === this.profile.padChannel && data1 >= 36 && data1 <= 51) {
        const offset = data1 - 36;
        // Bank B (notes 44..51) in Perform mode launches scenes 0..6 or toggles Hold (slot 7)
        if (offset >= 8 && this.profile.bankBMode === 'perform') {
          const slot = offset - 8;
          if (slot === 7) {
            this.callbacks.onToggleHold();
            this.emitMonitor(portName, 'performance', channel, `Pad B8 (Note ${data1})`, 'Toggle Hold');
          } else {
            this.callbacks.onSceneLaunch(slot);
            this.emitMonitor(
              portName,
              'performance',
              channel,
              `Pad B${slot + 1} (Note ${data1})`,
              `Launch Scene Slot ${slot + 1}`
            );
          }
          return;
        }

        const padIndex = resolvePadIndexForNote(this.profile.padMapPreset, data1);
        if (padIndex !== null) {
          // Release any stale held voice on same key before re-triggering
          this.releaseKey(voiceKey);
          this.heldVoices.set(voiceKey, { kind: 'pad', portId, padIndex });
          this.callbacks.onPadDown(padIndex, velocity);
          this.emitMonitor(
            portName,
            'performance',
            channel,
            `Pad Note ${data1} vel ${data2}`,
            `Pad #${padIndex + 1}`
          );
          return;
        }
      }

      // Keyboard channel (default Ch 1, or non-pad notes when channels match)
      if (channel === this.profile.keyChannel || this.profile.keyChannel === this.profile.padChannel) {
        const noteName = midiNumberToNoteName(data1);
        // If re-striking a sustained note on the same key, release prior voice cleanly first
        this.releaseKey(voiceKey, true);
        this.heldVoices.set(voiceKey, { kind: 'note', portId, noteName, midi: data1, sustained: false });
        this.callbacks.onNoteOn(noteName, velocity, data1);
        this.emitMonitor(
          portName,
          'performance',
          channel,
          `Note ${noteName} (${data1}) vel ${data2}`,
          `Key ${noteName}`
        );
      }
      return;
    }

    // 6. Performance Port: Note-Off (always releases original destination owned by voiceKey)
    if (isNoteOff) {
      this.releaseKey(voiceKey);
    }
  }

  private releaseKey(voiceKey: string, forceImmediate = false): void {
    const voice = this.heldVoices.get(voiceKey);
    if (!voice) return;
    if (voice.kind === 'pad') {
      this.heldVoices.delete(voiceKey);
      this.callbacks.onPadUp(voice.padIndex);
      return;
    }
    if (this.sustainDown && !forceImmediate) {
      voice.sustained = true;
      return;
    }
    this.heldVoices.delete(voiceKey);
    this.callbacks.onNoteOff(voice.noteName, voice.midi);
  }

  private handleSustainChange(down: boolean): void {
    this.sustainDown = down;
    if (!down) {
      for (const [key, voice] of Array.from(this.heldVoices.entries())) {
        if (voice.kind === 'note' && voice.sustained) {
          this.heldVoices.delete(key);
          this.callbacks.onNoteOff(voice.noteName, voice.midi);
        }
      }
    }
  }

  private findMatchingTransportBinding(
    kind: 'note' | 'cc',
    channel: number,
    number: number,
    portName: string,
    isControlPort: boolean
  ): TransportActionId | null {
    for (const [action, binding] of Object.entries(this.profile.transportBindings) as [
      TransportActionId,
      MidiTransportBinding | undefined,
    ][]) {
      if (!binding) continue;
      if (binding.kind !== kind || binding.channel !== channel || binding.number !== number) continue;
      // Match if port is Software Control Port or matches recorded portName (or binding has no portName filter)
      if (!binding.portName || binding.portName === portName || isControlPort) {
        return action;
      }
    }
    return null;
  }
}
