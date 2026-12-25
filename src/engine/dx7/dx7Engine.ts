/**
 * Pure Yamaha DX7 / Dexed-compatible 6-operator FM model, 32-algorithm topology table,
 * SysEx (.syx) 32-voice packed cartridge parser, and classic starter patch bank.
 * Zero DOM / Web Audio dependencies so unit tests run directly in Node.
 */

export interface Dx7Operator {
  /** 1..6 (OP1 is bottom carrier in standard DX7 diagrams). */
  op: number;
  enabled: boolean;
  /** EG Rates R1..R4 (0..99; higher = faster). */
  rates: [number, number, number, number];
  /** EG Levels L1..L4 (0..99). */
  levels: [number, number, number, number];
  /** Output level (0..99). */
  outputLevel: number;
  /** Velocity sensitivity (0..7). */
  velocitySens: number;
  /** 0 = ratio mode, 1 = fixed Hz mode. */
  oscMode: 0 | 1;
  /** Coarse frequency (0..31; 0 maps to 0.5x in ratio mode). */
  coarse: number;
  /** Fine frequency (0..99). */
  fine: number;
  /** Detune (-7..+7 cents-ish offset). */
  detune: number;
}

export interface Dx7Patch {
  name: string;
  /** 1..32 DX7 algorithm number. */
  algorithm: number;
  /** 0..7 operator feedback level. */
  feedback: number;
  /** Transpose in semitones relative to C3 (-24..+24). */
  transpose: number;
  /** 6 operators ordered OP1 (index 0) .. OP6 (index 5). */
  ops: [Dx7Operator, Dx7Operator, Dx7Operator, Dx7Operator, Dx7Operator, Dx7Operator];
  /** Exact untouched 128-byte packed voice data from `.syx` cartridge for bit-exact MSFA/Dexed playback. */
  rawPacked?: Uint8Array;
  /** Exact untouched 145-byte unpacked VCED voice data for single-voice `.syx` playback. */
  rawVced?: Uint8Array;
}

/** Returns the exact MSFA/DX7 unpacked parameter byte offset for live worklet edits. */
export function dx7ParamOffset(
  op1to6: number,
  field: 'outputLevel' | 'coarse' | 'fine' | 'detune' | 'enabled',
): number {
  const clamped = Math.max(1, Math.min(6, Math.round(op1to6)));
  const base = (6 - clamped) * 21;
  switch (field) {
    case 'outputLevel':
      return base + 16;
    case 'coarse':
      return base + 18;
    case 'fine':
      return base + 19;
    case 'detune':
      return base + 20;
    case 'enabled':
      return 155;
  }
}

export const DX7_PARAM_ALGORITHM = 134;
export const DX7_PARAM_FEEDBACK = 135;

/** Serializes a `Dx7Patch` into a 145-byte unpacked DX7 VCED buffer compatible with MSFA `onPatch()`. */
export function dx7PatchToVced145(patch: Dx7Patch): Uint8Array {
  const out = new Uint8Array(145);
  for (let i = 0; i < 6; i++) {
    const op = patch.ops[5 - i]; // OP6 first .. OP1 last
    const b = i * 21;
    out[b + 0] = Math.max(0, Math.min(99, op.rates[0]));
    out[b + 1] = Math.max(0, Math.min(99, op.rates[1]));
    out[b + 2] = Math.max(0, Math.min(99, op.rates[2]));
    out[b + 3] = Math.max(0, Math.min(99, op.rates[3]));
    out[b + 4] = Math.max(0, Math.min(99, op.levels[0]));
    out[b + 5] = Math.max(0, Math.min(99, op.levels[1]));
    out[b + 6] = Math.max(0, Math.min(99, op.levels[2]));
    out[b + 7] = Math.max(0, Math.min(99, op.levels[3]));
    out[b + 8] = 39; // break point C3
    out[b + 15] = op.velocitySens & 0x07;
    out[b + 16] = op.enabled ? Math.max(0, Math.min(99, op.outputLevel)) : 0;
    out[b + 17] = op.oscMode & 0x01;
    out[b + 18] = op.coarse & 0x1f;
    out[b + 19] = Math.max(0, Math.min(99, op.fine));
    out[b + 20] = Math.max(0, Math.min(14, op.detune + 7));
  }
  out[126] = 99; out[127] = 99; out[128] = 99; out[129] = 99; // Pitch EG rates
  out[130] = 50; out[131] = 50; out[132] = 50; out[133] = 50; // Pitch EG levels
  out[134] = Math.max(0, Math.min(31, patch.algorithm - 1));
  out[135] = patch.feedback & 0x07;
  out[136] = 1; // Osc key sync
  out[144] = Math.max(0, Math.min(48, patch.transpose + 24));
  return out;
}

export interface Dx7AlgorithmSpec {
  id: number;
  /** 1-based operator numbers feeding directly to audio output. */
  carriers: readonly number[];
  /** Modulation edges: `[modulatorOp, carrierOrTargetOp]`. */
  edges: readonly (readonly [number, number])[];
  /** 1-based operator number receiving self-feedback. */
  feedbackOp: number;
}

/**
 * All 32 classic Yamaha DX7 operator routing topologies.
 * Operator numbers are 1-based (OP1..OP6).
 */
export const DX7_ALGORITHMS: readonly Dx7AlgorithmSpec[] = [
  { id: 1, carriers: [1, 3], edges: [[2, 1], [4, 3], [5, 4], [6, 5]], feedbackOp: 6 },
  { id: 2, carriers: [1, 3], edges: [[2, 1], [4, 3], [5, 4], [6, 5]], feedbackOp: 2 },
  { id: 3, carriers: [1, 4], edges: [[2, 1], [3, 2], [5, 4], [6, 5]], feedbackOp: 6 },
  { id: 4, carriers: [1, 4], edges: [[2, 1], [3, 2], [5, 4], [6, 5]], feedbackOp: 6 },
  { id: 5, carriers: [1, 3, 5], edges: [[2, 1], [4, 3], [6, 5]], feedbackOp: 6 },
  { id: 6, carriers: [1, 3, 5], edges: [[2, 1], [4, 3], [6, 5]], feedbackOp: 6 },
  { id: 7, carriers: [1, 3], edges: [[2, 1], [4, 3], [5, 3], [6, 5]], feedbackOp: 6 },
  { id: 8, carriers: [1, 3], edges: [[2, 1], [4, 3], [5, 3], [6, 5]], feedbackOp: 4 },
  { id: 9, carriers: [1, 3], edges: [[2, 1], [4, 3], [5, 3], [6, 5]], feedbackOp: 2 },
  { id: 10, carriers: [1, 4], edges: [[2, 1], [3, 2], [5, 4], [6, 4]], feedbackOp: 3 },
  { id: 11, carriers: [1, 4], edges: [[2, 1], [3, 2], [5, 4], [6, 4]], feedbackOp: 6 },
  { id: 12, carriers: [1, 3], edges: [[2, 1], [4, 3], [5, 3], [6, 3]], feedbackOp: 2 },
  { id: 13, carriers: [1, 3], edges: [[2, 1], [4, 3], [5, 3], [6, 3]], feedbackOp: 6 },
  { id: 14, carriers: [1, 3], edges: [[2, 1], [4, 3], [5, 4], [6, 4]], feedbackOp: 6 },
  { id: 15, carriers: [1, 3], edges: [[2, 1], [4, 3], [5, 4], [6, 4]], feedbackOp: 2 },
  { id: 16, carriers: [1], edges: [[2, 1], [3, 1], [4, 3], [5, 1], [6, 5]], feedbackOp: 6 },
  { id: 17, carriers: [1], edges: [[2, 1], [3, 1], [4, 3], [5, 1], [6, 5]], feedbackOp: 2 },
  { id: 18, carriers: [1], edges: [[2, 1], [3, 1], [4, 1], [5, 4], [6, 5]], feedbackOp: 3 },
  { id: 19, carriers: [1, 4, 5], edges: [[2, 1], [3, 2], [6, 4], [6, 5]], feedbackOp: 6 },
  { id: 20, carriers: [1, 2, 4], edges: [[3, 1], [3, 2], [5, 4], [6, 4]], feedbackOp: 3 },
  { id: 21, carriers: [1, 2, 4, 5], edges: [[3, 1], [3, 2], [6, 4], [6, 5]], feedbackOp: 3 },
  { id: 22, carriers: [1, 3, 4, 5], edges: [[2, 1], [6, 3], [6, 4], [6, 5]], feedbackOp: 6 },
  { id: 23, carriers: [1, 2, 4, 5], edges: [[3, 2], [6, 4], [6, 5]], feedbackOp: 6 },
  { id: 24, carriers: [1, 2, 3, 4, 5], edges: [[6, 3], [6, 4], [6, 5]], feedbackOp: 6 },
  { id: 25, carriers: [1, 2, 3, 4, 5], edges: [[6, 4], [6, 5]], feedbackOp: 6 },
  { id: 26, carriers: [1, 2, 4], edges: [[3, 2], [5, 4], [6, 4]], feedbackOp: 6 },
  { id: 27, carriers: [1, 2, 4], edges: [[3, 2], [5, 4], [6, 4]], feedbackOp: 3 },
  { id: 28, carriers: [1, 3, 6], edges: [[2, 1], [4, 3], [5, 4]], feedbackOp: 5 },
  { id: 29, carriers: [1, 2, 3, 5], edges: [[4, 3], [6, 5]], feedbackOp: 6 },
  { id: 30, carriers: [1, 2, 3, 6], edges: [[4, 3], [5, 4]], feedbackOp: 5 },
  { id: 31, carriers: [1, 2, 3, 4, 5], edges: [[6, 5]], feedbackOp: 6 },
  { id: 32, carriers: [1, 2, 3, 4, 5, 6], edges: [], feedbackOp: 6 },
];

export function getDx7Algorithm(algorithm1to32: number): Dx7AlgorithmSpec {
  const idx = Math.max(1, Math.min(32, Math.round(algorithm1to32))) - 1;
  return DX7_ALGORITHMS[idx];
}

export function dx7OpFrequency(noteHz: number, op: Pick<Dx7Operator, 'oscMode' | 'coarse' | 'fine' | 'detune'>): number {
  const detuneRatio = Math.pow(2, op.detune / 1200);
  if (op.oscMode === 1) {
    const exp = (op.coarse & 3) + op.fine / 100;
    return Math.max(1, Math.min(20000, Math.pow(10, exp) * detuneRatio));
  }
  const coarseRatio = op.coarse === 0 ? 0.5 : op.coarse;
  const ratio = coarseRatio * (1 + op.fine / 100);
  return Math.max(1, Math.min(20000, noteHz * ratio * detuneRatio));
}

/** Converts DX7 0..99 output level to normalized linear amplitude (0..1). */
export function dx7LevelToGain(level0to99: number): number {
  const clamped = Math.max(0, Math.min(99, level0to99));
  if (clamped <= 0) return 0;
  return Math.pow(clamped / 99, 2.3);
}

/** Converts DX7 0..99 EG rate to envelope segment time in seconds. */
export function dx7RateToSeconds(rate0to99: number): number {
  const r = Math.max(0, Math.min(99, rate0to99));
  return Math.max(0.004, Math.pow(1 - r / 105, 3.2) * 5.2);
}

function makeOp(
  op: number,
  coarse: number,
  outputLevel: number,
  rates: [number, number, number, number],
  levels: [number, number, number, number],
  opts?: { fine?: number; detune?: number; vel?: number; oscMode?: 0 | 1; enabled?: boolean }
): Dx7Operator {
  return {
    op,
    enabled: opts?.enabled ?? true,
    rates,
    levels,
    outputLevel,
    velocitySens: opts?.vel ?? 2,
    oscMode: opts?.oscMode ?? 0,
    coarse,
    fine: opts?.fine ?? 0,
    detune: opts?.detune ?? 0,
  };
}

/** Built-in classic DX7-style starter bank (8 iconic voices, editable & swappable with any .syx cartridge). */
export const DX7_STARTER_BANK: readonly Dx7Patch[] = [
  {
    name: 'E.PIANO 1',
    algorithm: 5,
    feedback: 5,
    transpose: 0,
    ops: [
      makeOp(1, 1, 99, [96, 36, 20, 62], [99, 82, 0, 0], { vel: 3 }),
      makeOp(2, 14, 70, [99, 58, 32, 68], [99, 48, 0, 0], { vel: 6, detune: 2 }),
      makeOp(3, 1, 95, [96, 32, 18, 60], [99, 84, 0, 0], { vel: 3, detune: -3 }),
      makeOp(4, 1, 78, [96, 48, 22, 60], [99, 54, 0, 0], { vel: 5, detune: 3 }),
      makeOp(5, 1, 90, [95, 42, 24, 58], [99, 75, 0, 0], { vel: 2, detune: 2 }),
      makeOp(6, 1, 66, [95, 52, 26, 56], [99, 32, 0, 0], { vel: 5, fine: 1 }),
    ],
  },
  {
    name: 'FM BASS 1',
    algorithm: 16,
    feedback: 6,
    transpose: -12,
    ops: [
      makeOp(1, 1, 99, [99, 62, 42, 74], [99, 78, 0, 0], { vel: 3 }),
      makeOp(2, 1, 86, [99, 74, 48, 72], [99, 28, 0, 0], { vel: 6 }),
      makeOp(3, 2, 74, [99, 78, 52, 72], [99, 22, 0, 0], { vel: 5 }),
      makeOp(4, 4, 62, [99, 80, 56, 70], [99, 10, 0, 0], { vel: 5 }),
      makeOp(5, 1, 58, [99, 68, 44, 70], [99, 20, 0, 0], { vel: 4, detune: -2 }),
      makeOp(6, 0, 54, [99, 72, 50, 68], [99, 12, 0, 0], { vel: 4 }),
    ],
  },
  {
    name: 'BRASS 1',
    algorithm: 22,
    feedback: 6,
    transpose: 0,
    ops: [
      makeOp(1, 1, 96, [68, 55, 50, 66], [99, 92, 92, 0], { vel: 2, detune: -3 }),
      makeOp(2, 1, 84, [62, 50, 48, 66], [99, 78, 78, 0], { vel: 5 }),
      makeOp(3, 1, 92, [66, 52, 48, 66], [99, 90, 90, 0], { vel: 2, detune: 3 }),
      makeOp(4, 2, 76, [60, 48, 46, 64], [99, 72, 72, 0], { vel: 4 }),
      makeOp(5, 1, 88, [64, 52, 48, 66], [99, 88, 88, 0], { vel: 2, fine: 1 }),
      makeOp(6, 1, 82, [58, 44, 40, 60], [99, 70, 70, 0], { vel: 5 }),
    ],
  },
  {
    name: 'TUB BELLS',
    algorithm: 5,
    feedback: 4,
    transpose: 0,
    ops: [
      makeOp(1, 1, 96, [99, 28, 12, 34], [99, 64, 0, 0], { vel: 3 }),
      makeOp(2, 3, 86, [99, 36, 16, 36], [99, 38, 0, 0], { vel: 5, fine: 51 }),
      makeOp(3, 2, 92, [99, 30, 14, 34], [99, 54, 0, 0], { vel: 3, detune: 2 }),
      makeOp(4, 7, 74, [99, 44, 20, 40], [99, 24, 0, 0], { vel: 5, fine: 12 }),
      makeOp(5, 1, 86, [99, 22, 10, 30], [99, 46, 0, 0], { vel: 2, detune: -2 }),
      makeOp(6, 5, 68, [99, 48, 22, 40], [99, 20, 0, 0], { vel: 4, fine: 41 }),
    ],
  },
  {
    name: 'STRINGS 1',
    algorithm: 19,
    feedback: 5,
    transpose: 0,
    ops: [
      makeOp(1, 1, 92, [42, 40, 40, 44], [99, 94, 94, 0], { vel: 1, detune: -4 }),
      makeOp(2, 1, 66, [36, 40, 40, 44], [99, 76, 76, 0], { vel: 3 }),
      makeOp(3, 2, 48, [34, 40, 40, 44], [99, 60, 60, 0], { vel: 3 }),
      makeOp(4, 1, 88, [38, 40, 40, 42], [99, 92, 92, 0], { vel: 1, detune: 4 }),
      makeOp(5, 2, 64, [36, 40, 40, 42], [99, 80, 80, 0], { vel: 2, fine: 1 }),
      makeOp(6, 1, 62, [34, 40, 40, 42], [99, 66, 66, 0], { vel: 3 }),
    ],
  },
  {
    name: 'CLAV 1',
    algorithm: 12,
    feedback: 5,
    transpose: 0,
    ops: [
      makeOp(1, 1, 98, [99, 58, 38, 82], [99, 70, 0, 0], { vel: 3 }),
      makeOp(2, 3, 88, [99, 68, 46, 84], [99, 44, 0, 0], { vel: 6 }),
      makeOp(3, 1, 90, [99, 60, 40, 82], [99, 68, 0, 0], { vel: 3, detune: 2 }),
      makeOp(4, 4, 72, [99, 72, 48, 84], [99, 28, 0, 0], { vel: 5 }),
      makeOp(5, 6, 62, [99, 78, 52, 84], [99, 16, 0, 0], { vel: 5 }),
      makeOp(6, 2, 76, [99, 70, 46, 82], [99, 34, 0, 0], { vel: 4 }),
    ],
  },
  {
    name: 'MARIMBA',
    algorithm: 5,
    feedback: 3,
    transpose: 0,
    ops: [
      makeOp(1, 1, 99, [99, 64, 34, 68], [99, 42, 0, 0], { vel: 4 }),
      makeOp(2, 4, 78, [99, 86, 60, 78], [99, 0, 0, 0], { vel: 6 }),
      makeOp(3, 1, 72, [99, 62, 30, 66], [99, 34, 0, 0], { vel: 3, detune: 2 }),
      makeOp(4, 10, 48, [99, 90, 72, 80], [99, 0, 0, 0], { vel: 6 }),
      makeOp(5, 2, 66, [99, 74, 42, 70], [99, 18, 0, 0], { vel: 3 }),
      makeOp(6, 3, 52, [99, 84, 58, 76], [99, 0, 0, 0], { vel: 5 }),
    ],
  },
  {
    name: 'SYN LEAD',
    algorithm: 32,
    feedback: 7,
    transpose: 0,
    ops: [
      makeOp(1, 1, 95, [92, 60, 50, 72], [99, 88, 88, 0], { vel: 2, detune: -5 }),
      makeOp(2, 1, 92, [92, 60, 50, 72], [99, 88, 88, 0], { vel: 2, detune: 5 }),
      makeOp(3, 2, 64, [90, 58, 48, 70], [99, 78, 78, 0], { vel: 3, detune: -2 }),
      makeOp(4, 2, 60, [90, 58, 48, 70], [99, 78, 78, 0], { vel: 3, detune: 3 }),
      makeOp(5, 0, 66, [94, 60, 50, 72], [99, 84, 84, 0], { vel: 2 }),
      makeOp(6, 1, 78, [92, 56, 46, 68], [99, 80, 80, 0], { vel: 4, fine: 1 }),
    ],
  },
];

export type Dx7ParseResult =
  | { ok: true; patches: Dx7Patch[]; format: 'packed-32' | 'single-vced' }
  | { ok: false; reason: string };

function decodeAsciiName(bytes: Uint8Array, start: number, len = 10): string {
  let out = '';
  for (let i = 0; i < len; i++) {
    const ch = bytes[start + i] ?? 32;
    out += ch >= 32 && ch <= 126 ? String.fromCharCode(ch) : ' ';
  }
  return out.trim() || 'DX7 VOICE';
}

function parsePackedVoice(bytes: Uint8Array, offset: number): Dx7Patch {
  // DX7 packed voice format is 128 bytes: OP6 first (17 bytes each), OP1 last.
  const ops: Dx7Operator[] = new Array(6);
  for (let i = 0; i < 6; i++) {
    const base = offset + i * 17;
    const opNum = 6 - i;
    const r1 = bytes[base + 0] & 0x7f;
    const r2 = bytes[base + 1] & 0x7f;
    const r3 = bytes[base + 2] & 0x7f;
    const r4 = bytes[base + 3] & 0x7f;
    const l1 = bytes[base + 4] & 0x7f;
    const l2 = bytes[base + 5] & 0x7f;
    const l3 = bytes[base + 6] & 0x7f;
    const l4 = bytes[base + 7] & 0x7f;
    const kvsOut = bytes[base + 13];
    const velocitySens = (kvsOut >> 2) & 0x07;
    const outputLevel = bytes[base + 14] & 0x7f;
    const modeCoarse = bytes[base + 15];
    const oscMode: 0 | 1 = (modeCoarse & 0x01) === 1 ? 1 : 0;
    const coarse = (modeCoarse >> 1) & 0x1f;
    const fine = bytes[base + 16] & 0x7f;
    const detuneByte = (bytes[base + 12] >> 3) & 0x0f;
    const detune = Math.max(-7, Math.min(7, detuneByte - 7));

    ops[opNum - 1] = {
      op: opNum,
      enabled: true,
      rates: [Math.min(99, r1), Math.min(99, r2), Math.min(99, r3), Math.min(99, r4)],
      levels: [Math.min(99, l1), Math.min(99, l2), Math.min(99, l3), Math.min(99, l4)],
      outputLevel: Math.min(99, outputLevel),
      velocitySens,
      oscMode,
      coarse,
      fine: Math.min(99, fine),
      detune,
    };
  }

  const algorithm = (bytes[offset + 110] & 0x1f) + 1;
  const feedback = bytes[offset + 111] & 0x07;
  const transpose = Math.max(-24, Math.min(24, (bytes[offset + 117] & 0x3f) - 24));
  const name = decodeAsciiName(bytes, offset + 118, 10);

  return {
    name,
    algorithm,
    feedback,
    transpose,
    ops: ops as [Dx7Operator, Dx7Operator, Dx7Operator, Dx7Operator, Dx7Operator, Dx7Operator],
    rawPacked: bytes.slice(offset, offset + 128),
  };
}

/**
 * Parses a standard Yamaha DX7 / Dexed `.syx` cartridge (32-voice packed 4104-byte SysEx,
 * raw 4096-byte dump, or single-voice VCED 163/155-byte dump).
 */
export function parseDx7Sysex(buffer: ArrayBuffer | Uint8Array): Dx7ParseResult {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length === 0) {
    return { ok: false, reason: 'The selected .syx file is empty.' };
  }

  // Standard 32-voice packed SysEx: F0 43 0x 09 20 00 [4096 bytes] [checksum] F7
  if (bytes.length >= 4104 && bytes[0] === 0xf0 && bytes[1] === 0x43 && bytes[3] === 0x09) {
    const patches: Dx7Patch[] = [];
    for (let v = 0; v < 32; v++) {
      patches.push(parsePackedVoice(bytes, 6 + v * 128));
    }
    return { ok: true, patches, format: 'packed-32' };
  }

  // Raw 4096-byte packed bank without SysEx header
  if (bytes.length === 4096) {
    const patches: Dx7Patch[] = [];
    for (let v = 0; v < 32; v++) {
      patches.push(parsePackedVoice(bytes, v * 128));
    }
    return { ok: true, patches, format: 'packed-32' };
  }

  // Single-voice VCED (163 bytes with header, or 155 raw bytes)
  if ((bytes.length >= 163 && bytes[0] === 0xf0 && bytes[1] === 0x43 && bytes[3] === 0x00) || bytes.length === 155) {
    const start = bytes.length === 155 ? 0 : 6;
    const ops: Dx7Operator[] = new Array(6);
    for (let i = 0; i < 6; i++) {
      const b = start + i * 21;
      const opNum = 6 - i;
      ops[opNum - 1] = {
        op: opNum,
        enabled: true,
        rates: [
          Math.min(99, bytes[b + 0] & 0x7f),
          Math.min(99, bytes[b + 1] & 0x7f),
          Math.min(99, bytes[b + 2] & 0x7f),
          Math.min(99, bytes[b + 3] & 0x7f),
        ],
        levels: [
          Math.min(99, bytes[b + 4] & 0x7f),
          Math.min(99, bytes[b + 5] & 0x7f),
          Math.min(99, bytes[b + 6] & 0x7f),
          Math.min(99, bytes[b + 7] & 0x7f),
        ],
        velocitySens: bytes[b + 15] & 0x07,
        outputLevel: Math.min(99, bytes[b + 16] & 0x7f),
        oscMode: (bytes[b + 17] & 0x01) === 1 ? 1 : 0,
        coarse: bytes[b + 18] & 0x1f,
        fine: Math.min(99, bytes[b + 19] & 0x7f),
        detune: Math.max(-7, Math.min(7, (bytes[b + 20] & 0x0f) - 7)),
      };
    }
    const algorithm = (bytes[start + 134] & 0x1f) + 1;
    const feedback = bytes[start + 135] & 0x07;
    const transpose = Math.max(-24, Math.min(24, (bytes[start + 144] & 0x3f) - 24));
    const name = decodeAsciiName(bytes, start + 145, 10);
    return {
      ok: true,
      patches: [
        {
          name,
          algorithm,
          feedback,
          transpose,
          ops: ops as [Dx7Operator, Dx7Operator, Dx7Operator, Dx7Operator, Dx7Operator, Dx7Operator],
          rawVced: bytes.slice(start, start + 145),
        },
      ],
      format: 'single-vced',
    };
  }

  return {
    ok: false,
    reason: `Unrecognized DX7 SysEx size (${bytes.length} bytes). Expected a 4,104-byte 32-voice .syx cartridge.`,
  };
}
