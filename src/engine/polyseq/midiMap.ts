/**
 * MIDI Learn for Poly Seq: map hardware CCs to lane mute/solo, evolution amount, Generative,
 * Play, Snapshot and family switching. Pure so it is unit-testable; the app only feeds it CCs.
 */
import { playFamily, setPlayTarget, type PolyBank } from './bank';
import { createEvolve } from './evolve';
import type { PolyPattern } from './types';

export interface CcBinding {
  /** 1..16 */
  channel: number;
  /** 0..127 */
  cc: number;
}
export type PolyBindings = Record<string, CcBinding>;
export type PolyCommand = 'togglePlay' | 'snapshot';

export interface PolyControl {
  id: string;
  label: string;
  /** 'button' fires on a press (value rises through 64); 'knob' follows the CC value. */
  kind: 'button' | 'knob';
}

export const MAX_MAPPED_LANES = 8;

export function listControls(laneCount: number, familyLetters: string[]): PolyControl[] {
  const out: PolyControl[] = [
    { id: 'play', label: 'Play / Stop', kind: 'button' },
    { id: 'generative', label: 'Generative Running / Frozen', kind: 'button' },
    { id: 'snapshot', label: 'Capture snapshot', kind: 'button' },
  ];
  for (let n = 1; n <= Math.min(MAX_MAPPED_LANES, Math.max(0, laneCount)); n++) {
    out.push({ id: `laneMute:${n}`, label: `Lane ${n} mute`, kind: 'button' });
    out.push({ id: `laneSolo:${n}`, label: `Lane ${n} solo`, kind: 'button' });
    out.push({ id: `evolve:${n}`, label: `Lane ${n} evolve amount`, kind: 'knob' });
  }
  for (const l of familyLetters) out.push({ id: `family:${l}`, label: `Play family ${l}`, kind: 'button' });
  return out;
}

export function controlKind(id: string): 'button' | 'knob' {
  return id.startsWith('evolve:') ? 'knob' : 'button';
}

export function sanitizeBindings(raw: unknown): PolyBindings {
  const out: PolyBindings = {};
  if (typeof raw !== 'object' || raw === null) return out;
  const used = new Set<string>();
  for (const [id, b] of Object.entries(raw as Record<string, unknown>).slice(0, 128)) {
    if (!/^(play|generative|snapshot|laneMute:[1-8]|laneSolo:[1-8]|evolve:[1-8]|family:[A-Z])$/.test(id)) continue;
    if (typeof b !== 'object' || b === null) continue;
    const { channel, cc } = b as Record<string, unknown>;
    if (typeof channel !== 'number' || typeof cc !== 'number') continue;
    const ch = Math.round(channel);
    const c = Math.round(cc);
    if (ch < 1 || ch > 16 || c < 0 || c > 127) continue;
    const key = `${ch}:${c}`;
    if (used.has(key)) continue; // one control per CC
    used.add(key);
    out[id] = { channel: ch, cc: c };
  }
  return out;
}

/** Bind a CC to a control, removing any other control that used the same CC. */
export function bindControl(bindings: PolyBindings, id: string, binding: CcBinding): PolyBindings {
  const out: PolyBindings = {};
  for (const [k, b] of Object.entries(bindings)) {
    if (k !== id && !(b.channel === binding.channel && b.cc === binding.cc)) out[k] = b;
  }
  out[id] = binding;
  return out;
}

export function unbindControl(bindings: PolyBindings, id: string): PolyBindings {
  const out = { ...bindings };
  delete out[id];
  return out;
}

export function ccLabel(b: CcBinding): string {
  return `Ch ${b.channel} · CC ${b.cc}`;
}

export function findControlForCc(bindings: PolyBindings, channel: number, cc: number): string | null {
  for (const [id, b] of Object.entries(bindings)) if (b.channel === channel && b.cc === cc) return id;
  return null;
}

/** Tracks the last value per control so buttons fire once per press instead of on every CC message. */
export class PolyCcTracker {
  private last = new Map<string, number>();
  /** Returns true when a button control should fire for this value (a rising edge through 64). */
  press(id: string, value: number): boolean {
    const prev = this.last.get(id) ?? 0;
    this.last.set(id, value);
    return value >= 64 && prev < 64;
  }
}

function mapPattern(bank: PolyBank, fn: (p: PolyPattern) => PolyPattern): PolyBank {
  return {
    ...bank,
    families: bank.families.map((f) => (f.id === bank.playId ? { ...f, pattern: fn(f.pattern) } : f)),
  };
}

/** Apply a mapped control to the bank (always the playing family). `value` is the raw CC 0..127. */
export function applyPolyControl(
  bank: PolyBank,
  id: string,
  value: number,
  pressed: boolean
): { bank: PolyBank; command?: PolyCommand } {
  const [kind, arg] = id.split(':');
  const laneIdx = kind === 'laneMute' || kind === 'laneSolo' || kind === 'evolve' ? Number(arg) - 1 : -1;
  if (kind === 'evolve') {
    const amount = Math.min(1, Math.max(0, value / 127));
    return {
      bank: mapPattern(bank, (p) => ({
        ...p,
        lanes: p.lanes.map((l, i) => (i === laneIdx ? { ...l, evolve: { ...(l.evolve ?? createEvolve()), amount } } : l)),
      })),
    };
  }
  if (!pressed) return { bank };
  switch (kind) {
    case 'play':
      return { bank, command: 'togglePlay' };
    case 'snapshot':
      return { bank, command: 'snapshot' };
    case 'generative':
      return {
        bank: mapPattern(bank, (p) => {
          const next = { ...p };
          if (p.generative === false) delete next.generative;
          else next.generative = false;
          return next;
        }),
      };
    case 'laneMute':
      return { bank: mapPattern(bank, (p) => ({ ...p, lanes: p.lanes.map((l, i) => (i === laneIdx ? { ...l, mute: !l.mute } : l)) })) };
    case 'laneSolo':
      return { bank: mapPattern(bank, (p) => ({ ...p, lanes: p.lanes.map((l, i) => (i === laneIdx ? { ...l, solo: !l.solo } : l)) })) };
    case 'family': {
      const fam = bank.families.find((f) => f.letter === arg);
      return { bank: fam && fam.id !== playFamily(bank).id ? setPlayTarget(bank, fam.id) : bank };
    }
    default:
      return { bank };
  }
}
