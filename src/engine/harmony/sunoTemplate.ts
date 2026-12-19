/**
 * Pure math, naming, sizing, and template snippet helpers for pairing
 * bar-locked 1–4 bar Suno WAV loops with Harmony Lab GenrePresets.
 */

export const SUNO_TARGET_BASE64_BYTES = 2.5 * 1024 * 1024;
export const DRIVE_UPLOAD_CAP_BYTES = 7 * 1024 * 1024;
export const MIDI_PPQ = 960;

export interface Pcm16SizeEstimate {
  frames: number;
  rawBytes: number;
  /** Approximate base64 payload size (~4/3 of raw PCM16 bytes). */
  base64Bytes: number;
  exceedsTarget: boolean;
  exceedsDriveCap: boolean;
}

export interface SunoTemplateEntry {
  id: string;
  name: string;
  bpm: number | null;
  bpmLabel: string;
  keyLabel: string;
  loopSummary: string;
  pairedPresetId: string | null;
  note: string;
}

export const SUNO_TEMPLATES: readonly SunoTemplateEntry[] = [
  {
    id: 'elasticFretlessBass',
    name: 'Elastic Fretless Bass',
    bpm: 97.9,
    bpmLabel: '97.9 · Dm · 4/4',
    keyLabel: 'dm',
    loopSummary: '2-bar: 4.903 s · 4-bar: 9.806 s',
    pairedPresetId: 'fretlessJungle',
    note: 'Real drum stem + fretlessJungle (swap to sd:rhodes-mk1 for keys).',
  },
  {
    id: 'safeInsideBurrow',
    name: 'Safe Inside the Burrow',
    bpm: 84.1,
    bpmLabel: '84.1 · Em · 4/4',
    keyLabel: 'em',
    loopSummary: '2-bar: 5.708 s · 4-bar: 11.415 s',
    pairedPresetId: 'lofiRhodes84',
    note: 'Real Suno drums + lofiRhodes84. Bass led kick by −54.3 ms median; nudge +35 ms if needed.',
  },
  {
    id: 'jacoGarage',
    name: 'Jaco Garage',
    bpm: 132.0,
    bpmLabel: '132.0 · C Dor · 60%',
    keyLabel: 'cdor',
    loopSummary: '2-bar: 3.636 s · 4-bar: 7.273 s',
    pairedPresetId: 'jacoGarage',
    note: 'Shuffled top/percussion WAV + jacoGarage (ukGarage2Bar, slapSyncopation).',
  },
  {
    id: 'vocalChopKit',
    name: 'Vocal Chop Kit',
    bpm: null,
    bpmLabel: 'Any steady BPM',
    keyLabel: 'c',
    loopSummary: '1–2 bar phrase',
    pairedPresetId: 'vocalChopKit',
    note: 'Slice short Suno vocal phrase across Bank C (startNorm/endNorm, chokeGroup: 3, oneshot) + vocalChopKit.',
  },
];

export const SUNO_STEM_OPTIONS = ['drums', 'perc', 'vox', 'texture', 'chops'] as const;

export function calcLoopDurationSec(bars: number, bpm: number, beatsPerBar = 4): number {
  const safeBars = Math.max(0.25, Number.isFinite(bars) ? bars : 1);
  const safeBpm = Math.max(20, Math.min(300, Number.isFinite(bpm) ? bpm : 120));
  const safeBeats = Math.max(1, Number.isFinite(beatsPerBar) ? beatsPerBar : 4);
  return (safeBars * safeBeats * 60) / safeBpm;
}

export function estimatePcm16Size(opts: {
  durationSec: number;
  sampleRate?: number;
  channels?: 1 | 2;
}): Pcm16SizeEstimate {
  const safeDur = Math.max(0, Number.isFinite(opts.durationSec) ? opts.durationSec : 0);
  const sampleRate = Math.max(8000, Math.round(opts.sampleRate ?? 44100));
  const channels = opts.channels === 1 ? 1 : 2;
  const frames = Math.round(safeDur * sampleRate);
  const rawBytes = frames * channels * 2;
  const base64Bytes = Math.ceil(rawBytes / 3) * 4;
  return {
    frames,
    rawBytes,
    base64Bytes,
    exceedsTarget: base64Bytes > SUNO_TARGET_BASE64_BYTES,
    exceedsDriveCap: base64Bytes > DRIVE_UPLOAD_CAP_BYTES,
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes))} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function slugPart(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/#/g, 's')
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 28);
  return cleaned || fallback;
}

export function formatSunoStemFilename(opts: {
  name: string;
  bpm: number;
  key: string;
  bars: number;
  stem: string;
}): string {
  const name = slugPart(opts.name, 'loop');
  const bpmNum = Math.max(20, Math.min(300, Number.isFinite(opts.bpm) ? opts.bpm : 120));
  const bpmStr = Number.isInteger(bpmNum) ? String(bpmNum) : bpmNum.toFixed(1).replace(/\.0$/, '');
  const key = slugPart(opts.key, 'c');
  const bars = Math.max(1, Math.round(Number.isFinite(opts.bars) ? opts.bars : 2));
  const stem = slugPart(opts.stem, 'drums');
  return `${name}_${bpmStr}bpm_${key}_${bars}bar_${stem}.wav`;
}

/**
 * Generates an accurate `MpcProjectV1` (schemaVersion: 2) snippet for referencing
 * an embedded PCM16 loop across Bank C slices (matches `projectStore.ts`).
 */
export function buildBankCSliceSnippet(opts: {
  audioId: string;
  sampleRate?: number;
  channels?: 1 | 2;
  durationSec: number;
  sliceCount?: number;
}): string {
  const sampleRate = opts.sampleRate ?? 44100;
  const channels = opts.channels === 1 ? 1 : 2;
  const length = Math.round(Math.max(0, opts.durationSec) * sampleRate);
  const count = Math.max(2, Math.min(16, Math.round(opts.sliceCount ?? 4)));
  const padAudioRefs: Record<string, string> = {};
  const bankC: Array<{
    id: string;
    startNorm: number;
    endNorm: number;
    playMode: 'oneshot';
    chokeGroup: number;
  }> = [];

  for (let i = 0; i < count; i++) {
    const id = `C${i + 1}`;
    padAudioRefs[id] = opts.audioId;
    bankC.push({
      id,
      startNorm: Number((i / count).toFixed(4)),
      endNorm: Number(((i + 1) / count).toFixed(4)),
      playMode: 'oneshot',
      chokeGroup: 3,
    });
  }

  const doc = {
    schemaVersion: 2,
    audioAssets: {
      [opts.audioId]: {
        sampleRate,
        channels,
        length,
        scale: 1,
        pcm16Base64: '<PLANAR_LE_INT16_BASE64>',
      },
    },
    padAudioRefs,
    padBanks: {
      C: bankC,
    },
  };
  return JSON.stringify(doc, null, 2);
}
