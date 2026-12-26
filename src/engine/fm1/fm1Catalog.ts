/**
 * Pure catalog, hardware layout, RGB565 LCD decoder, MIDI encoder, and capture helpers
 * for the MIT-licensed M-VAVE FM-1 emulator (`joakimeriksson/fm1-emu`).
 * Zero DOM / Web Audio dependencies so unit tests run directly in Node.
 */

export const FM1_LCD_SIZE = 240;
export const FM1_LCD_PIXELS = FM1_LCD_SIZE * FM1_LCD_SIZE;
export const FM1_LED_COUNT = 41;
export const FM1_MAX_FIRMWARE_BYTES = 16 * 1024 * 1024;
export const FM1_POT_REST = 900;
export const FM1_POT_MAX = 1023;

export interface Fm1Cartridge {
  id: string;
  name: string;
  version: string;
  author: string;
  license: string;
  about: string;
  url: string;
  repo: string;
  defaultMidiChannel: number;
  midiNote: string;
  tag: 'Multi-Synth' | 'Minimoog' | 'Poly Synth' | 'FM Synth' | 'C64 SID' | 'Groovebox' | 'Drums';
  recommendedMhz?: 80 | 120 | 160;
  webEditorUrl?: string;
  webDemoUrl?: string;
  webInstallerUrl?: string;
}

export const FM1_CARTRIDGES: readonly Fm1Cartridge[] = [
  {
    id: 'fm1dock',
    name: 'fm1-dock',
    version: '1.1.3',
    author: 'joakimeriksson',
    license: 'GPL-3.0',
    about: 'One firmware, many synths: CS-1, Scintilla, OberVave and sine fallback. HOME opens the picker.',
    url: 'https://thefirmwarehub.com/fw/fm1dock-1.1.3.fwsc',
    repo: 'https://github.com/joakimeriksson/fm1-dock',
    defaultMidiChannel: 1,
    midiNote: 'MIDI Ch 1',
    tag: 'Multi-Synth',
    recommendedMhz: 120,
  },
  {
    id: 'felucca',
    name: 'Felucca',
    version: '1.8.6',
    author: 'hugelton',
    license: 'GPL-3.0',
    about: '9-engine custom synth firmware: VA, 6-op FM, Phase Distortion, Sampler, Lo-Fi, step sequencer and FX.',
    url: 'https://thefirmwarehub.com/fw/felucca-1.8.6.fwsc',
    repo: 'https://github.com/hugelton/Felucca',
    webEditorUrl: 'https://hugelton.github.io/Felucca/webapp/editor/',
    webDemoUrl: 'https://hugelton.github.io/Felucca/webapp/try/',
    webInstallerUrl: 'https://hugelton.github.io/Felucca/',
    defaultMidiChannel: 1,
    midiNote: 'MIDI Ch 1–4',
    tag: 'Multi-Synth',
    recommendedMhz: 120,
  },
  {
    id: 'melodee',
    name: 'Melodee',
    version: '1.6.1',
    author: 'keremimo',
    license: 'GPL-3.0',
    about: 'Dual-core multi-engine synth & sequencer: Prophet-5, FM6, Casio CZ-1 and 808/909/SID drum tracks.',
    url: 'https://thefirmwarehub.com/fw/melodee-1.6.1.fwsc',
    repo: 'https://github.com/keremimo/melodee',
    webEditorUrl: 'https://keremimo.github.io/melodee/webapp/editor/',
    webInstallerUrl: 'https://keremimo.github.io/melodee/',
    defaultMidiChannel: 1,
    midiNote: 'MIDI Ch 1–4',
    tag: 'Multi-Synth',
    recommendedMhz: 120,
  },
  {
    id: 'fmini-1',
    name: 'FMini-1',
    version: '2.6.0',
    author: 'ruppert',
    license: 'GPL-3.0',
    about: 'Minimoog Model D emulation with 12-voice poly mode, arpeggiator, 64-note SEQ, USB audio and built-in FX.',
    url: 'https://thefirmwarehub.com/fw/fmini-2.6.0.fwsc',
    repo: 'https://github.com/ruppert/fmini-1',
    webEditorUrl: 'https://ruppert.github.io/fmini-1/editor/',
    webDemoUrl: 'https://ruppert.github.io/fmini-1/emu/',
    webInstallerUrl: 'https://ruppert.github.io/fmini-1/',
    defaultMidiChannel: 1,
    midiNote: 'MIDI Ch 1–4',
    tag: 'Minimoog',
    recommendedMhz: 120,
  },
  {
    id: 'problem6',
    name: 'PROBLEM 6',
    version: '1.8.0',
    author: 'swtdr34mz',
    license: 'MPL-2.0',
    about: '7-voice analogue-style polysynth: two oscillators, POLY MOD, VINTAGE voice drift, voice spread, reverbs with shimmer, arpeggiator and a low split. Unofficial, in the spirit of the Prophet-6.',
    url: 'https://thefirmwarehub.com/fw/prophet67-1.8.0.fwsc',
    repo: 'https://github.com/swtdr34mz-afk/PROBLEM-6',
    webDemoUrl: 'https://swtdr34mz-afk.github.io/PROBLEM-6/emu/',
    defaultMidiChannel: 1,
    midiNote: 'MIDI Ch 1',
    tag: 'Poly Synth',
    recommendedMhz: 120,
  },
  {
    id: 'mvave-v15',
    name: 'M-VAVE Stock V15',
    version: 'V15',
    author: 'M-VAVE',
    license: 'Apache-2.0',
    about: 'Official FM1 Open recovery image: classic DX7-style FM synthesizer.',
    url: 'https://thefirmwarehub.com/fw/mvave/FM-1_015.fwsc',
    repo: 'https://github.com/m-vave/fm1_open',
    defaultMidiChannel: 2,
    midiNote: 'MIDI Ch 2',
    tag: 'FM Synth',
    recommendedMhz: 120,
  },
  {
    id: 'felucca-salt',
    name: 'Felucca [Salt]',
    version: '0.9-salt14',
    author: 'ChanceTheMaker',
    license: 'GPL-3.0',
    about: '4-operator FM synth, step sequencer, arpeggiator and built-in FX.',
    url: 'https://thefirmwarehub.com/fw/salt-0.9-salt14.fwsc',
    repo: 'https://github.com/ChanceTheMaker/Felucca',
    defaultMidiChannel: 1,
    midiNote: 'MIDI Ch 1–4',
    tag: 'FM Synth',
    recommendedMhz: 120,
  },
  {
    id: 'sid',
    name: 'FM-1 SID',
    version: '0.3',
    author: 'joakimeriksson',
    license: 'GPL-3.0',
    about: 'Commodore 64 SID synth (reSID 0.16 + 6510) with 12 instruments and FX.',
    url: 'https://thefirmwarehub.com/fw/fm1sid-0.3.fwsc',
    repo: 'https://github.com/joakimeriksson/fm1-sid',
    defaultMidiChannel: 1,
    midiNote: 'MIDI Ch 1',
    tag: 'C64 SID',
    recommendedMhz: 120,
  },
  {
    id: 'sid1',
    name: 'SID-1',
    version: '1.0.1',
    author: 'putchdev',
    license: 'GPL-3.0',
    about: 'Dual Commodore 64 SID chips for 6 voices of retro chiptune grit.',
    url: 'https://thefirmwarehub.com/fw/sid1-1.0.1.fwsc',
    repo: 'https://github.com/putchdev/sid-1',
    defaultMidiChannel: 1,
    midiNote: 'MIDI Ch 1',
    tag: 'C64 SID',
    recommendedMhz: 80,
  },
  {
    id: 'sloop',
    name: 'SLOOP',
    version: '2.8.5',
    author: 'isod89',
    license: 'GPL-3.0',
    about: 'Four-track live looping groovebox right inside the pocket synth.',
    url: 'https://thefirmwarehub.com/fw/sloop-2.8.5.fwsc',
    repo: 'https://github.com/isod89/sloop-fm1',
    defaultMidiChannel: 1,
    midiNote: 'MIDI Ch 1',
    tag: 'Groovebox',
    recommendedMhz: 120,
  },
  {
    id: 'x0x',
    name: 'X0X',
    version: '1.3.1',
    author: 'Community',
    license: 'GPL-3.0',
    about: 'Classic X0X drum machine and acid step sequencer firmware.',
    url: 'https://thefirmwarehub.com/fw/x0x-1.3.1.fwsc',
    repo: 'https://thefirmwarehub.com/',
    defaultMidiChannel: 1,
    midiNote: 'MIDI Ch 1',
    tag: 'Drums',
    recommendedMhz: 120,
  },
];

export type EmulatorViewId = 'fm1' | 'dx7' | 'zynthian' | 'hub';

export interface EmulatorMenuItem {
  id: EmulatorViewId;
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
}

export const EMULATOR_MENU_ITEMS: readonly EmulatorMenuItem[] = [
  {
    id: 'fm1',
    label: 'M-VAVE FM-1 (WASM)',
    shortLabel: 'FM-1 WASM',
    badge: 'Live',
    description: 'Boot 11 community .fwsc firmwares (incl. FMini-1, Felucca & Melodee) in-browser',
  },
  {
    id: 'dx7',
    label: 'DX7 6-Op FM (.syx)',
    shortLabel: 'DX7 FM',
    badge: 'Live',
    description: 'MSFA/Dexed WASM 6-op FM synth · 35 installed .syx banks (1,120 voices)',
  },
  {
    id: 'zynthian',
    label: 'Zynthian DIY (Pi)',
    shortLabel: 'Zynthian Pi',
    badge: 'Guide',
    description: 'Raspberry Pi 3/4/5 build docs, ZynthianOS image & HiFiBerry guide',
  },
  {
    id: 'hub',
    label: 'FM-1 Hub & Flasher',
    shortLabel: 'FW Hub',
    badge: 'Tools',
    description: 'Web flashers, editors, Dexed VST3/CLAP & DX7 patch archives',
  },
];

export interface EmulatorExternalLink {
  label: string;
  url: string;
}

export interface EmulatorResourceCard {
  id: string;
  category: 'fm1' | 'zynthian' | 'dexed';
  title: string;
  subtitle: string;
  description: string;
  primaryUrl: string;
  primaryLabel: string;
  extraLinks?: readonly EmulatorExternalLink[];
  tag: string;
}

export const EMULATOR_RESOURCES: readonly EmulatorResourceCard[] = [
  {
    id: 'aroum-hub',
    category: 'fm1',
    title: 'FM-1 Custom Firmware Hub & Flasher',
    subtitle: 'aroum/fm1-custom-fw',
    description: 'Community directory of M-VAVE FM-1 custom firmwares, MIDI SysEx tools, documentation, and Web MIDI flashers.',
    primaryUrl: 'https://github.com/aroum/fm1-custom-fw',
    primaryLabel: 'Open GitHub',
    extraLinks: [{ label: 'The Firmware Hub', url: 'https://thefirmwarehub.com/' }],
    tag: 'Flasher',
  },
  {
    id: 'felucca-fw',
    category: 'fm1',
    title: 'Felucca Custom Firmware',
    subtitle: 'hugelton/Felucca',
    description: 'Open-source 9-engine synth firmware for FM-1 with browser-based installer, live web editor, and no-hardware demo.',
    primaryUrl: 'https://github.com/hugelton/Felucca',
    primaryLabel: 'GitHub Repo',
    extraLinks: [
      { label: 'Web Installer', url: 'https://hugelton.github.io/Felucca/' },
      { label: 'Web Editor', url: 'https://hugelton.github.io/Felucca/webapp/editor/' },
      { label: 'Try Demo', url: 'https://hugelton.github.io/Felucca/webapp/try/' },
    ],
    tag: 'Multi-Engine',
  },
  {
    id: 'melodee-fw',
    category: 'fm1',
    title: 'Melodee Custom Firmware',
    subtitle: 'keremimo/melodee',
    description: 'Dual-core multi-engine synthesizer and sequencer firmware with a Chrome/Edge web installer and editor.',
    primaryUrl: 'https://github.com/keremimo/melodee',
    primaryLabel: 'GitHub Repo',
    extraLinks: [
      { label: 'Web Installer', url: 'https://keremimo.github.io/melodee/' },
      { label: 'Web Editor', url: 'https://keremimo.github.io/melodee/webapp/editor/' },
    ],
    tag: 'Dual-Core',
  },
  {
    id: 'fmini-1-fw',
    category: 'fm1',
    title: 'FMini-1 (Minimoog Model D)',
    subtitle: 'ruppert/fmini-1 · v2.6.0',
    description: 'Minimoog emulation for M-VAVE FM-1 & SMK-37 with 12-voice polyphony, ARP, 64-note REC sequencer, USB audio, and internal FX.',
    primaryUrl: 'https://ruppert.github.io/fmini-1/',
    primaryLabel: 'Web Installer',
    extraLinks: [
      { label: 'Try FM-1 Emu', url: 'https://ruppert.github.io/fmini-1/emu/' },
      { label: 'SMK-37 Emu', url: 'https://ruppert.github.io/fmini-1/emu/smk/' },
      { label: 'Web Editor', url: 'https://ruppert.github.io/fmini-1/editor/' },
      { label: 'Manual', url: 'https://ruppert.github.io/fmini-1/manual/fm1/' },
      { label: 'GitHub Repo', url: 'https://github.com/ruppert/fmini-1' },
    ],
    tag: 'Minimoog',
  },
  {
    id: 'zynthian-nohw',
    category: 'zynthian',
    title: 'ZynthianWiki — No Hardware Build',
    subtitle: 'Raspberry Pi 3, 4, or 5',
    description: 'Official step-by-step guide to run ZynthianOS on a bare Raspberry Pi with a microSD card, monitor, or USB audio interface.',
    primaryUrl: 'https://wiki.zynthian.org/index.php/No_Hardware_Build',
    primaryLabel: 'Read Build Guide',
    tag: 'Pi-Only',
  },
  {
    id: 'zynthian-image',
    category: 'zynthian',
    title: 'ZynthianOS Stable Image',
    subtitle: 'zynthianos-last-stable.zip',
    description: 'Direct pre-configured Linux real-time audio image ready to flash onto a microSD card with Raspberry Pi Imager.',
    primaryUrl: 'https://os.zynthian.org/zynthianos-last-stable.zip',
    primaryLabel: 'Download .zip',
    tag: 'OS Image',
  },
  {
    id: 'hifiberry-box',
    category: 'zynthian',
    title: 'Building a Zynthian Box',
    subtitle: 'HiFiBerry Tutorial',
    description: 'Full hardware enclosure walkthrough adding a HiFiBerry DAC+, rotary encoders, display, and case.',
    primaryUrl: 'https://www.hifiberry.com/blog/building-a-zynthian-box/',
    primaryLabel: 'Open Tutorial',
    tag: 'Hardware',
  },
  {
    id: 'dexed-site',
    category: 'dexed',
    title: 'Dexed by Digital Suburban',
    subtitle: 'VST3 / CLAP / Standalone',
    description: 'Free open-source Yamaha DX7 emulator for Windows/FL Studio, macOS, and Linux — ideal for pairing with your Akai MPK Mini IV.',
    primaryUrl: 'https://asb2m10.github.io/dexed/',
    primaryLabel: 'Downloads Site',
    tag: 'Plugin',
  },
  {
    id: 'dexed-source',
    category: 'dexed',
    title: 'Dexed Source Code',
    subtitle: 'asb2m10/dexed',
    description: 'Official GitHub repository for inspecting, compiling, or grabbing older VST2 releases.',
    primaryUrl: 'https://github.com/asb2m10/dexed',
    primaryLabel: 'View Source',
    tag: 'Open Source',
  },
  {
    id: 'dx7-patches',
    category: 'dexed',
    title: 'Yamaha Black Boxes — DX7 Patches',
    subtitle: 'Classic .syx Cartridge Banks',
    description: 'Free vintage DX7 factory ROM and cartridge .syx banks — drop them into Dexed CART or our built-in DX7 6-Op FM emulator.',
    primaryUrl: 'https://yamahablackboxes.com/collection/yamaha-dx7-synthesizer/patches/',
    primaryLabel: 'Browse .syx Banks',
    tag: 'Patches',
  },
];

export interface Fm1ButtonDef {
  id: number;
  label: string;
}

export interface Fm1EncoderDef {
  id: number;
  label: string;
  group: 'left' | 'right';
}

export interface Fm1KeyDef {
  id: number;
  midi: number;
  label: string;
  isBlack: boolean;
  /** Left white-key index (0..15) for layout placement. */
  whiteIndex: number;
}

/** Exact matrix IDs from `joakimeriksson/fm1-emu/crates/fm1-live/src/panel.rs`. */
export const FM1_OCT_BUTTONS: readonly Fm1ButtonDef[] = [
  { id: 0, label: 'OCT-' },
  { id: 1, label: 'OCT+' },
];

export const FM1_MATRIX_ROWS: readonly (readonly Fm1ButtonDef[])[] = [
  [
    { id: 2, label: 'FX' },
    { id: 3, label: 'SEL' },
    { id: 4, label: 'ENV' },
    { id: 5, label: 'LFO' },
    { id: 6, label: 'EDIT' },
    { id: 7, label: 'GLO' },
  ],
  [
    { id: 8, label: 'HOME' },
    { id: 9, label: 'SAVE' },
    { id: 10, label: 'ARP' },
    { id: 11, label: 'SEQ' },
    { id: 12, label: 'PLAY' },
    { id: 13, label: 'REC' },
  ],
];

export const FM1_ENCODERS: readonly Fm1EncoderDef[] = [
  { id: 6, label: 'PRESETS', group: 'left' },
  { id: 0, label: 'SELECT', group: 'left' },
  { id: 1, label: 'ALGO', group: 'left' },
  { id: 2, label: 'KNOB 1', group: 'right' },
  { id: 3, label: 'KNOB 2', group: 'right' },
  { id: 4, label: 'KNOB 3', group: 'right' },
  { id: 5, label: 'KNOB 4', group: 'right' },
];

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

/** Builds the 27-key FM-1 keybed (F3..G5, MIDI 53..79, matrix IDs 14..40). */
export const FM1_KEYS: readonly Fm1KeyDef[] = (() => {
  const keys: Fm1KeyDef[] = [];
  let whiteIdx = -1;
  for (let offset = 0; offset < 27; offset++) {
    const midi = 53 + offset;
    const pc = midi % 12;
    const isBlack = pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10;
    if (!isBlack) whiteIdx += 1;
    const octave = Math.floor(midi / 12) - 1;
    keys.push({
      id: 14 + offset,
      midi,
      label: `${NOTE_NAMES[pc]}${octave}`,
      isBlack,
      whiteIndex: whiteIdx,
    });
  }
  return keys;
})();

export function isSupportedFirmwareName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return lower.endsWith('.fwsc') || lower.endsWith('.bin');
}

export function validateFirmwareBytes(name: string, byteLength: number): { ok: true } | { ok: false; reason: string } {
  if (!isSupportedFirmwareName(name)) {
    return { ok: false, reason: 'Please choose an FM-1 .fwsc package or .bin firmware file.' };
  }
  if (!Number.isFinite(byteLength) || byteLength <= 0) {
    return { ok: false, reason: 'The selected firmware file is empty.' };
  }
  if (byteLength > FM1_MAX_FIRMWARE_BYTES) {
    return { ok: false, reason: 'Firmware file exceeds the 16 MB safety limit.' };
  }
  return { ok: true };
}

let cachedRgb565Lut: Uint32Array | null = null;

/** Lazily builds a 65,536-entry RGB565 -> little-endian RGBA32 lookup table. */
export function getRgb565Lut(): Uint32Array {
  if (cachedRgb565Lut) return cachedRgb565Lut;
  const lut = new Uint32Array(65536);
  for (let p = 0; p < 65536; p++) {
    const r = Math.round(((p >> 11) & 31) * (255 / 31));
    const g = Math.round(((p >> 5) & 63) * (255 / 63));
    const b = Math.round((p & 31) * (255 / 31));
    lut[p] = 0xff000000 | (b << 16) | (g << 8) | r;
  }
  cachedRgb565Lut = lut;
  return lut;
}

/** Decodes a 240×240 RGB565 framebuffer into a little-endian RGBA32 pixel buffer. */
export function decodeRgb565ToRgba(src: Uint16Array, dst?: Uint32Array): Uint32Array {
  const lut = getRgb565Lut();
  const out = dst && dst.length >= src.length ? dst : new Uint32Array(src.length);
  for (let i = 0; i < src.length; i++) {
    out[i] = lut[src[i]];
  }
  return out;
}

function clampChannel1to16(ch: number): number {
  if (!Number.isFinite(ch)) return 1;
  return Math.min(16, Math.max(1, Math.trunc(ch)));
}

function clampMidi7(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(127, Math.max(0, Math.round(v)));
}

export function encodeMidiNoteOn(channel1to16: number, note: number, velocity0to127 = 100): number[] {
  const ch = clampChannel1to16(channel1to16) - 1;
  return [0x90 | ch, clampMidi7(note), clampMidi7(velocity0to127)];
}

export function encodeMidiNoteOff(channel1to16: number, note: number): number[] {
  const ch = clampChannel1to16(channel1to16) - 1;
  return [0x80 | ch, clampMidi7(note), 0];
}

export function encodeMidiCC(channel1to16: number, cc: number, value0to127: number): number[] {
  const ch = clampChannel1to16(channel1to16) - 1;
  return [0xb0 | ch, clampMidi7(cc), clampMidi7(value0to127)];
}

export function encodeMidiAllNotesOff(channel1to16: number): number[] {
  const ch = clampChannel1to16(channel1to16) - 1;
  return [0xb0 | ch, 123, 0, 0xb0 | ch, 120, 0];
}

/** Concatenates recorded Float32 chunks into a single trimmed, peak-safe channel buffer. */
export function mergeCaptureChunks(chunks: readonly Float32Array[], maxPeak = 0.96): Float32Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  if (total === 0) return new Float32Array(0);
  const out = new Float32Array(total);
  let offset = 0;
  let peak = 0;
  for (const c of chunks) {
    out.set(c, offset);
    for (let i = 0; i < c.length; i++) {
      const a = Math.abs(c[i]);
      if (a > peak) peak = a;
    }
    offset += c.length;
  }
  if (peak > maxPeak && peak > 0) {
    const scale = maxPeak / peak;
    for (let i = 0; i < out.length; i++) out[i] *= scale;
  }
  return out;
}

/** Computes CPU load % from worklet frame timing message. */
export function computeCpuPercent(busyMs: number, frames: number, quanta: number, sampleRate: number): number {
  if (!(busyMs >= 0) || !(frames > 0) || !(quanta > 0) || !(sampleRate > 0)) return 0;
  const budgetMs = (frames * quanta * 1000) / sampleRate;
  if (!(budgetMs > 0)) return 0;
  return Math.min(999, Math.round((busyMs / budgetMs) * 100));
}

/** True when an AudioBuffer holds no audible signal (peak below about -60 dBFS on every channel). */
export function isSilentBuffer(buf: AudioBuffer, threshold = 0.001): boolean {
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) {
      if (Math.abs(d[i]) > threshold) return false;
    }
  }
  return true;
}

/**
 * Prepares a recorded emulator take for a pad: trims leading/trailing silence (so the pad's decay
 * envelope starts at the first note instead of fading out during a quiet intro) and normalizes the peak.
 * Pure on channel arrays; returns null when the take is silent.
 */
export function prepareTakeChannels(
  channels: readonly Float32Array[],
  sampleRate: number,
  opts: { threshold?: number; leadSec?: number; tailSec?: number; targetPeak?: number; maxBoost?: number } = {},
): Float32Array[] | null {
  const { threshold = 0.004, leadSec = 0.01, tailSec = 0.15, targetPeak = 0.9, maxBoost = 8 } = opts;
  if (channels.length === 0) return null;
  const len = Math.min(...channels.map((c) => c.length));
  let first = -1;
  let last = -1;
  let peak = 0;
  for (let i = 0; i < len; i++) {
    let a = 0;
    for (const c of channels) a = Math.max(a, Math.abs(c[i]));
    if (a > peak) peak = a;
    if (a > threshold) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0 || peak <= 0) return null;
  const start = Math.max(0, first - Math.round(leadSec * sampleRate));
  const end = Math.min(len, last + 1 + Math.round(tailSec * sampleRate));
  const boost = Math.min(maxBoost, Math.max(1, targetPeak / peak));
  return channels.map((c) => {
    const out = c.slice(start, end);
    if (boost !== 1) for (let i = 0; i < out.length; i++) out[i] *= boost;
    return out;
  });
}
