/**
 * Catalog of all 35 Yamaha Black Boxes DX7 SysEx (.syx) cartridge banks
 * installed locally under `/dx7/banks/` (1,120 classic 6-operator voices total).
 */

export type Dx7BankGroup = 'Factory ROMs' | 'VRC Voice ROMs' | 'Grey Matter E!';

export interface Dx7InstalledBank {
  id: string;
  group: Dx7BankGroup;
  code: string;
  title: string;
  url: string;
  voiceCount: number;
}

export const DX7_INSTALLED_BANKS: readonly Dx7InstalledBank[] = [
  // Factory ROMs (8 banks, 256 voices)
  { id: 'factory_rom1a', group: 'Factory ROMs', code: 'ROM1A', title: 'Master (EU/JP)', url: '/dx7/banks/factory_rom1a.syx', voiceCount: 32 },
  { id: 'factory_rom1b', group: 'Factory ROMs', code: 'ROM1B', title: 'Keyboard & Plucked', url: '/dx7/banks/factory_rom1b.syx', voiceCount: 32 },
  { id: 'factory_rom2a', group: 'Factory ROMs', code: 'ROM2A', title: 'Orchestral & Percussive', url: '/dx7/banks/factory_rom2a.syx', voiceCount: 32 },
  { id: 'factory_rom2b', group: 'Factory ROMs', code: 'ROM2B', title: 'Synth, Complex & Effects', url: '/dx7/banks/factory_rom2b.syx', voiceCount: 32 },
  { id: 'factory_rom3a', group: 'Factory ROMs', code: 'ROM3A', title: 'Master (US)', url: '/dx7/banks/factory_rom3a.syx', voiceCount: 32 },
  { id: 'factory_rom3b', group: 'Factory ROMs', code: 'ROM3B', title: 'Keyboard & Plucked (US)', url: '/dx7/banks/factory_rom3b.syx', voiceCount: 32 },
  { id: 'factory_rom4a', group: 'Factory ROMs', code: 'ROM4A', title: 'Orchestral & Percussive (US)', url: '/dx7/banks/factory_rom4a.syx', voiceCount: 32 },
  { id: 'factory_rom4b', group: 'Factory ROMs', code: 'ROM4B', title: 'Synth, Complex & Effects (US)', url: '/dx7/banks/factory_rom4b.syx', voiceCount: 32 },

  // VRC Voice ROMs (24 banks, 768 voices)
  { id: 'vrc_vrc101a', group: 'VRC Voice ROMs', code: 'VRC101A', title: 'Keyboard, Plucked & Tuned Perc.', url: '/dx7/banks/vrc_vrc101a.syx', voiceCount: 32 },
  { id: 'vrc_vrc101b', group: 'VRC Voice ROMs', code: 'VRC101B', title: 'Keyboard, Plucked & Tuned Perc.', url: '/dx7/banks/vrc_vrc101b.syx', voiceCount: 32 },
  { id: 'vrc_vrc102a', group: 'VRC Voice ROMs', code: 'VRC102A', title: 'Wind Instrument', url: '/dx7/banks/vrc_vrc102a.syx', voiceCount: 32 },
  { id: 'vrc_vrc102b', group: 'VRC Voice ROMs', code: 'VRC102B', title: 'Wind Instrument', url: '/dx7/banks/vrc_vrc102b.syx', voiceCount: 32 },
  { id: 'vrc_vrc103a', group: 'VRC Voice ROMs', code: 'VRC103A', title: 'Sustain', url: '/dx7/banks/vrc_vrc103a.syx', voiceCount: 32 },
  { id: 'vrc_vrc103b', group: 'VRC Voice ROMs', code: 'VRC103B', title: 'Sustain', url: '/dx7/banks/vrc_vrc103b.syx', voiceCount: 32 },
  { id: 'vrc_vrc104a', group: 'VRC Voice ROMs', code: 'VRC104A', title: 'Percussion', url: '/dx7/banks/vrc_vrc104a.syx', voiceCount: 32 },
  { id: 'vrc_vrc104b', group: 'VRC Voice ROMs', code: 'VRC104B', title: 'Percussion', url: '/dx7/banks/vrc_vrc104b.syx', voiceCount: 32 },
  { id: 'vrc_vrc105a', group: 'VRC Voice ROMs', code: 'VRC105A', title: 'Sound Effect', url: '/dx7/banks/vrc_vrc105a.syx', voiceCount: 32 },
  { id: 'vrc_vrc105b', group: 'VRC Voice ROMs', code: 'VRC105B', title: 'Sound Effect', url: '/dx7/banks/vrc_vrc105b.syx', voiceCount: 32 },
  { id: 'vrc_vrc106a', group: 'VRC Voice ROMs', code: 'VRC106A', title: 'Synthesizer', url: '/dx7/banks/vrc_vrc106a.syx', voiceCount: 32 },
  { id: 'vrc_vrc106b', group: 'VRC Voice ROMs', code: 'VRC106B', title: 'Synthesizer', url: '/dx7/banks/vrc_vrc106b.syx', voiceCount: 32 },
  { id: 'vrc_vrc107a', group: 'VRC Voice ROMs', code: 'VRC107A', title: 'David Bristow Selection', url: '/dx7/banks/vrc_vrc107a.syx', voiceCount: 32 },
  { id: 'vrc_vrc107b', group: 'VRC Voice ROMs', code: 'VRC107B', title: 'David Bristow Selection', url: '/dx7/banks/vrc_vrc107b.syx', voiceCount: 32 },
  { id: 'vrc_vrc108a', group: 'VRC Voice ROMs', code: 'VRC108A', title: 'Gary Leuenberger Selection', url: '/dx7/banks/vrc_vrc108a.syx', voiceCount: 32 },
  { id: 'vrc_vrc108b', group: 'VRC Voice ROMs', code: 'VRC108B', title: 'Gary Leuenberger Selection', url: '/dx7/banks/vrc_vrc108b.syx', voiceCount: 32 },
  { id: 'vrc_vrc109a', group: 'VRC Voice ROMs', code: 'VRC109A', title: 'Studio 64', url: '/dx7/banks/vrc_vrc109a.syx', voiceCount: 32 },
  { id: 'vrc_vrc109b', group: 'VRC Voice ROMs', code: 'VRC109B', title: 'Studio 64', url: '/dx7/banks/vrc_vrc109b.syx', voiceCount: 32 },
  { id: 'vrc_vrc110a', group: 'VRC Voice ROMs', code: 'VRC110A', title: 'Bo Tomlyn Selection', url: '/dx7/banks/vrc_vrc110a.syx', voiceCount: 32 },
  { id: 'vrc_vrc110b', group: 'VRC Voice ROMs', code: 'VRC110B', title: 'Bo Tomlyn Selection', url: '/dx7/banks/vrc_vrc110b.syx', voiceCount: 32 },
  { id: 'vrc_vrc111a', group: 'VRC Voice ROMs', code: 'VRC111A', title: 'Bo Tomlyn Selection II', url: '/dx7/banks/vrc_vrc111a.syx', voiceCount: 32 },
  { id: 'vrc_vrc111b', group: 'VRC Voice ROMs', code: 'VRC111B', title: 'Bo Tomlyn Selection II', url: '/dx7/banks/vrc_vrc111b.syx', voiceCount: 32 },
  { id: 'vrc_vrc112a', group: 'VRC Voice ROMs', code: 'VRC112A', title: 'Live 64 — Akira Inoue', url: '/dx7/banks/vrc_vrc112a.syx', voiceCount: 32 },
  { id: 'vrc_vrc112b', group: 'VRC Voice ROMs', code: 'VRC112B', title: 'Live 64 — Akira Inoue', url: '/dx7/banks/vrc_vrc112b.syx', voiceCount: 32 },

  // Grey Matter E! Card (3 banks, 96 voices)
  { id: 'greymatter_2', group: 'Grey Matter E!', code: 'GM-2', title: 'Soundbank Disk #2', url: '/dx7/banks/greymatter_2.syx', voiceCount: 32 },
  { id: 'greymatter_5', group: 'Grey Matter E!', code: 'GM-5', title: 'Soundbank Disk #5', url: '/dx7/banks/greymatter_5.syx', voiceCount: 32 },
  { id: 'greymatter_7', group: 'Grey Matter E!', code: 'GM-7', title: 'Soundbank Disk #7', url: '/dx7/banks/greymatter_7.syx', voiceCount: 32 },
];

export const DX7_BANK_GROUPS: readonly Dx7BankGroup[] = [
  'Factory ROMs',
  'VRC Voice ROMs',
  'Grey Matter E!',
];

export function formatDx7BankLabel(bank: Dx7InstalledBank): string {
  return `${bank.code} — ${bank.title}`;
}
