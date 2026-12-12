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
  updateTransportBinding,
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
  role: 'performance' | 'control' | 'sync' | 'unassigned';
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
  | { kind: 'note'; portId: string; channel: number; noteName: string; midi: number; sustained: boolean }
  | { kind: 'pad'; portId: string; padIndex: number };

export class MidiRouter {
  private profile: ControllerProfile;
  private perfPortId: string | null = null;
  private ctrlPortId: string | null = null;
  private heldVoices = new Map<string, HeldVoice>();
  private sustainDown = false;
  private pitchBend = 0;
  private pressedControlCcs = new Set<string>();
  private learnTarget: TransportActionId | null = null;
  private monitorSeq = 1;
  private callbacks: MidiRouterCallbacks;

  constructor(profile: ControllerProfile, callbacks: MidiRouterCallbacks) {
    this.profile = profile;
    this.callbacks = callbacks;
  }

  public setProfile(profile: ControllerProfile): void {
    const keyChannelChanged = this.profile.keyChannel !== profile.keyChannel;
    this.profile = profile;
    if (keyChannelChanged) {
      this.handleSustainChange(false);
      this.resetPitchBend();
    }
  }

  public setResolvedPorts(perfPortId: string | null, ctrlPortId: string | null): void {
    const nextPerfPortId = perfPortId === ctrlPortId ? null : perfPortId;
    if (this.perfPortId && this.perfPortId !== nextPerfPortId) this.releasePort(this.perfPortId);
    if (this.ctrlPortId !== ctrlPortId) this.pressedControlCcs.clear();
    this.perfPortId = nextPerfPortId;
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
      if (voice.portId === portId) this.releaseKey(key, true);
    }
    if (this.perfPortId === portId) {
      this.sustainDown = false;
      this.resetPitchBend();
    }
    if (this.ctrlPortId === portId) this.pressedControlCcs.clear();
  }

  /** Panic: releases all held voices, clears sustain, and recenters pitch bend. */
  public panic(): void {
    for (const key of this.heldVoices.keys()) this.releaseKey(key, true);
    this.sustainDown = false;
    this.pitchBend = 0;
    this.callbacks.onPitchBend(0);
  }

  private resetPitchBend(): void {
    if (this.pitchBend === 0) return;
    this.pitchBend = 0;
    this.callbacks.onPitchBend(0);
  }

  public handleMessage(packet: MidiPacket): void {
    const { portId, portName, data } = packet;
    if (data.length < 3) return;

    const [status, data1, data2] = data;
    const command = status & 0xf0;
    const channel = (status & 0x0f) + 1; // 1..16

    // Normalize Note-On velocity 0 to Note-Off
    const isNoteOn = command === 0x90 && data2 > 0;
    const isNoteOff = command === 0x80 || (command === 0x90 && data2 === 0);
    const isCC = command === 0xb0;
    const isPitchBend = command === 0xe0;
    if (!isNoteOn && !isNoteOff && !isCC && !isPitchBend) return;

    const summary = isCC ? `CC ${data1} val ${data2}`
      : isPitchBend ? `Pitch Bend ${data2 * 128 + data1}`
        : isNoteOn ? `Note ${data1} vel ${data2}` : `Note Off ${data1}`;

    if (portId === this.ctrlPortId) {
      if (!isPitchBend) {
        this.handleControl(portName, isCC ? 'cc' : 'note', channel, data1, isNoteOn || (isCC && data2 > 0), summary);
      }
      return;
    }
    if (portId !== this.perfPortId) {
      this.emitMonitor(portName, 'unassigned', channel, summary, 'Ignored');
      return;
    }

    // 3. Performance Port: Pitch Bend (14-bit, +/- 2 semitones)
    if (isPitchBend && channel === this.profile.keyChannel) {
      const raw14 = ((data2 & 0x7f) << 7) | (data1 & 0x7f);
      const norm = (raw14 - 8192) / 8192; // -1..+1
      const semitones = Number((norm * 2).toFixed(3));
      this.pitchBend = semitones;
      this.callbacks.onPitchBend(semitones);
      this.emitMonitor(portName, 'performance', channel, `Pitch Bend ${raw14}`, `Bend ${semitones.toFixed(2)}st`);
      return;
    }

    // 4. Performance Port: Control Change (Mod, Sustain, Perform FX)
    if (isCC && channel === this.profile.keyChannel) {
      const norm = data2 / 127;
      if (data1 === 1) {
        this.callbacks.onModWheel(norm);
        this.emitMonitor(portName, 'performance', channel, `CC1 Mod ${data2}`, `Mod ${Math.round(norm * 100)}%`);
        return;
      }
      if (data1 === 64) {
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
      const isPad = channel === this.profile.padChannel && data1 >= 36 && data1 <= 51;
      if (!isPad && channel !== this.profile.keyChannel) return;
      if (this.callbacks.onChopTap?.()) {
        this.emitMonitor(portName, 'performance', channel, `Note ${data1} vel ${data2}`, 'Chop tap');
        return;
      }
      const velocity = Math.max(0.12, Math.min(1, data2 / 127));

      // Pad channel (default Ch 10)
      if (isPad) {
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
      if (channel === this.profile.keyChannel) {
        const noteName = midiNumberToNoteName(data1);
        // If re-striking a sustained note on the same key, release prior voice cleanly first
        this.releaseKey(voiceKey, true);
        this.heldVoices.set(voiceKey, { kind: 'note', portId, channel, noteName, midi: data1, sustained: false });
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
      this.emitMonitor(portName, 'performance', channel, summary, 'Release');
    }
  }

  private releaseKey(voiceKey: string, forceImmediate = false): void {
    const voice = this.heldVoices.get(voiceKey);
    if (!voice) return;
    if (voice.kind === 'pad') {
      this.heldVoices.delete(voiceKey);
      const stillHeld = [...this.heldVoices.values()].some((other) =>
        other.kind === 'pad' && other.padIndex === voice.padIndex
      );
      if (!stillHeld) this.callbacks.onPadUp(voice.padIndex);
      return;
    }
    if (this.sustainDown && voice.channel === this.profile.keyChannel && !forceImmediate) {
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
          this.releaseKey(key, true);
        }
      }
    }
  }

  private handleControl(
    portName: string,
    kind: 'note' | 'cc',
    channel: number,
    number: number,
    isPress: boolean,
    summary: string
  ): void {
    const key = `${channel}:${number}`;
    if (!isPress) {
      if (kind === 'cc') this.pressedControlCcs.delete(key);
      this.emitMonitor(portName, 'control', channel, summary, 'Release');
      return;
    }
    // MPK transport can send Note On only. CC buttons use a zero value to re-arm.
    if (kind === 'cc') {
      if (this.pressedControlCcs.has(key)) return;
      this.pressedControlCcs.add(key);
    }

    if (this.learnTarget) {
      const action = this.learnTarget;
      const binding: MidiTransportBinding = {
        kind, channel, number, portName: portName || undefined, verified: true,
      };
      this.learnTarget = null;
      this.profile = updateTransportBinding(this.profile, action, binding);
      this.callbacks.onLearnedBinding?.(action, binding);
      this.emitMonitor(portName, 'control', channel, summary, `Learned → ${action}`);
      return;
    }

    const match = Object.entries(this.profile.transportBindings).find(([, binding]) =>
      binding && binding.kind === kind && binding.channel === channel && binding.number === number &&
      (!binding.portName || binding.portName === portName)
    );
    if (match) {
      const action = match[0] as TransportActionId;
      this.callbacks.onTransportAction(action);
      this.emitMonitor(portName, 'control', channel, summary, `Transport: ${action}`);
    } else {
      this.emitMonitor(portName, 'control', channel, summary, 'Unmapped');
    }
  }
}
