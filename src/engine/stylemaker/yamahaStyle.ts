/**
 * Yamaha Style (.sty / SFF1 + CASM) Converter Engine (pure, browser + Node safe).
 *
 * Inspired by Quandle's browser-based MIDI-to-Yamaha-Style workflow:
 * - Reads any ParsedMidiFile (.mid / .kar / HyperRiff output / demo song)
 * - Detects tempo, key, bar-by-bar chords, and rhythmic density
 * - Auto-proposes Intro, Main A–D, Fill In AA, and Ending A sections
 * - Auto-maps MIDI tracks to Yamaha's 8 style channels (Rhythm 1/2, Bass, Chord 1/2, Pad, Phrase 1/2)
 *   plus Exclude (Lead Melody) so the keyboard player plays the melody live
 * - Real-time chord-following pitch transposition for in-browser audition
 * - Encodes a genuine binary Yamaha SFF1 .sty file (SMF Format 0 + SFF1/SInt/section markers + CASM/CSEG/Sdec/Ctab)
 */
import { encodeVlq } from '../harmony/midiFile';
import { parseMidiFile, type ParsedMidiFile, type ParsedMidiNote } from '../harmony/midiImporter';
import { detectKeyFromNotes, NOTE_LABELS } from '../hyperriff/audioToMidi';

export type YamahaRole =
  | 'rhythm1' // Ch 10 (index 9) — sub percussion / kits
  | 'rhythm2' // Ch 9  (index 8) — main drums
  | 'bass'    // Ch 11 (index 10)
  | 'chord1'  // Ch 12 (index 11)
  | 'chord2'  // Ch 13 (index 12)
  | 'pad'     // Ch 14 (index 13)
  | 'phrase1' // Ch 15 (index 14)
  | 'phrase2' // Ch 16 (index 15)
  | 'exclude'; // Lead melody (left out so player performs live!)

export const YAMAHA_ROLE_META: Record<
  YamahaRole,
  { label: string; short: string; channel: number; defaultProgram: number; color: string }
> = {
  rhythm2: { label: 'Rhythm 2 (Drums)', short: 'Rhy 2', channel: 9, defaultProgram: 0, color: '#f43f5e' },
  rhythm1: { label: 'Rhythm 1 (Perc)', short: 'Rhy 1', channel: 8, defaultProgram: 0, color: '#fb7185' },
  bass:    { label: 'Bass',             short: 'Bass',  channel: 10, defaultProgram: 33, color: '#f59e0b' },
  chord1:  { label: 'Chord 1',          short: 'Chd 1', channel: 11, defaultProgram: 4,  color: '#10b981' },
  chord2:  { label: 'Chord 2',          short: 'Chd 2', channel: 12, defaultProgram: 25, color: '#14b8a6' },
  pad:     { label: 'Pad',              short: 'Pad',   channel: 13, defaultProgram: 89, color: '#38bdf8' },
  phrase1: { label: 'Phrase 1',         short: 'Phr 1', channel: 14, defaultProgram: 61, color: '#a855f7' },
  phrase2: { label: 'Phrase 2',         short: 'Phr 2', channel: 15, defaultProgram: 81, color: '#ec4899' },
  exclude: { label: 'Exclude (Melody)', short: 'Excl',  channel: -1, defaultProgram: 0,  color: '#64748b' },
};

export const YAMAHA_ACTIVE_ROLES: YamahaRole[] = [
  'rhythm1', 'rhythm2', 'bass', 'chord1', 'chord2', 'pad', 'phrase1', 'phrase2',
];

export const YAMAHA_SECTIONS = [
  { id: 'Intro A',    short: 'Intro',   color: '#38bdf8' },
  { id: 'Main A',     short: 'Main A',  color: '#10b981' },
  { id: 'Main B',     short: 'Main B',  color: '#34d399' },
  { id: 'Main C',     short: 'Main C',  color: '#fbbf24' },
  { id: 'Main D',     short: 'Main D',  color: '#f59e0b' },
  { id: 'Fill In AA', short: 'Fill AA', color: '#a855f7' },
  { id: 'Ending A',   short: 'End A',   color: '#f43f5e' },
] as const;

export type YamahaSectionId = (typeof YAMAHA_SECTIONS)[number]['id'];

export interface StyleSectionRegion {
  id: YamahaSectionId;
  startBar: number; // 1-indexed inclusive
  lengthBars: number; // >= 1
}

export interface StyleTrackMapping {
  trackIndex: number;
  trackName: string;
  originalChannel: number;
  noteCount: number;
  avgPitch: number;
  role: YamahaRole;
  muted: boolean;
}

export type ChordQuality = 'maj' | 'min' | '7' | 'maj7' | 'min7';

export interface LiveChord {
  root: number; // 0..11 (C=0)
  quality: ChordQuality;
}

export const CHORD_PRESETS: { label: string; chord: LiveChord }[] = [
  { label: 'C',    chord: { root: 0, quality: 'maj' } },
  { label: 'Cm',   chord: { root: 0, quality: 'min' } },
  { label: 'Dm7',  chord: { root: 2, quality: 'min7' } },
  { label: 'Em',   chord: { root: 4, quality: 'min' } },
  { label: 'F',    chord: { root: 5, quality: 'maj' } },
  { label: 'G7',   chord: { root: 7, quality: '7' } },
  { label: 'Am',   chord: { root: 9, quality: 'min' } },
  { label: 'Bb',   chord: { root: 10, quality: 'maj' } },
  { label: 'Eb',   chord: { root: 3, quality: 'maj' } },
  { label: 'G',    chord: { root: 7, quality: 'maj' } },
];

export interface DetectedBarInfo {
  bar: number; // 1-indexed
  density: number; // normalized 0..1
  chord: LiveChord;
  chordName: string;
}

export interface StyleProject {
  name: string;
  bpm: number;
  timeSignature: [number, number];
  ppq: number;
  totalBars: number;
  keyRoot: number;
  keyScaleId: string;
  bars: DetectedBarInfo[];
  sections: StyleSectionRegion[];
  mappings: StyleTrackMapping[];
  parsed: ParsedMidiFile;
}

export function formatChord(chord: LiveChord): string {
  const rootName = NOTE_LABELS[((chord.root % 12) + 12) % 12];
  const suffix = chord.quality === 'maj' ? '' : chord.quality === 'min' ? 'm' : chord.quality;
  return `${rootName}${suffix}`;
}

export function chordIntervals(quality: ChordQuality): number[] {
  switch (quality) {
    case 'min': return [0, 3, 7];
    case '7': return [0, 4, 7, 10];
    case 'maj7': return [0, 4, 7, 11];
    case 'min7': return [0, 3, 7, 10];
    default: return [0, 4, 7];
  }
}

/** Detect the closest triad/7th chord from a set of pitches. */
export function detectChordFromPitches(midis: readonly number[]): LiveChord {
  if (midis.length === 0) return { root: 0, quality: 'maj' };
  const pcs = new Array(12).fill(0);
  const lowest = Math.min(...midis);
  for (const m of midis) {
    pcs[((Math.round(m) % 12) + 12) % 12] += 1;
  }
  const templates: { q: ChordQuality; ivs: number[] }[] = [
    { q: 'maj', ivs: [0, 4, 7] },
    { q: 'min', ivs: [0, 3, 7] },
    { q: '7', ivs: [0, 4, 7, 10] },
    { q: 'maj7', ivs: [0, 4, 7, 11] },
    { q: 'min7', ivs: [0, 3, 7, 10] },
  ];
  let bestScore = -1e9;
  let best: LiveChord = { root: ((lowest % 12) + 12) % 12, quality: 'maj' };
  for (let root = 0; root < 12; root++) {
    for (const tpl of templates) {
      let score = ((lowest % 12) + 12) % 12 === root ? 0.65 : 0;
      const inTpl = new Set(tpl.ivs.map((i) => (root + i) % 12));
      for (let pc = 0; pc < 12; pc++) {
        if (pcs[pc] > 0) score += inTpl.has(pc) ? pcs[pc] * 1.2 : -pcs[pc] * 0.45;
        else if (inTpl.has(pc)) score -= 0.15;
      }
      if (tpl.ivs.length === 4) score -= 0.08; // prefer simpler triad on tie
      if (score > bestScore) {
        bestScore = score;
        best = { root, quality: tpl.q };
      }
    }
  }
  return best;
}

/** Auto-detect role for a MIDI track based on channel, track name, pitch register, and polyphony. */
function guessTrackRole(trackName: string, channel: number, avgPitch: number, noteCount: number, used: Set<YamahaRole>): YamahaRole {
  const name = trackName.toLowerCase();
  const take = (r: YamahaRole): YamahaRole => {
    used.add(r);
    return r;
  };
  if (channel === 9 || /drum|kit|kick|snare|hat/.test(name)) {
    if (!used.has('rhythm2')) return take('rhythm2');
    if (!used.has('rhythm1')) return take('rhythm1');
  }
  if (/perc|conga|shaker|bongo|tamb/.test(name) && !used.has('rhythm1')) return take('rhythm1');
  if (/melody|vocal|vox|lead|solo|flute|voice/.test(name) && noteCount > 0) return 'exclude';
  if ((/bass|sub|808/.test(name) || avgPitch < 48) && !used.has('bass')) return take('bass');
  if (/pad|string|choir|warm|atmos|organ/.test(name) && !used.has('pad')) return take('pad');
  if (/brass|horn|stab|riff|arp|synth|phrase/.test(name)) {
    if (!used.has('phrase1')) return take('phrase1');
    if (!used.has('phrase2')) return take('phrase2');
  }
  if (/piano|ep|rhodes|key|guitar|gtr|chord|comp/.test(name)) {
    if (!used.has('chord1')) return take('chord1');
    if (!used.has('chord2')) return take('chord2');
  }
  // Fallback ordering by register
  if (avgPitch >= 69 && used.has('phrase1')) return 'exclude';
  for (const r of ['chord1', 'chord2', 'pad', 'phrase1', 'phrase2', 'bass', 'rhythm1', 'rhythm2'] as YamahaRole[]) {
    if (!used.has(r)) return take(r);
  }
  return 'exclude';
}

/** Auto-propose Yamaha style section bar regions from bar count and energy profile. */
export function proposeSections(totalBars: number): StyleSectionRegion[] {
  const bars = Math.max(1, totalBars);
  if (bars <= 4) {
    return [
      { id: 'Intro A', startBar: 1, lengthBars: 1 },
      { id: 'Main A', startBar: 1, lengthBars: Math.min(2, bars) },
      { id: 'Main B', startBar: Math.min(2, bars), lengthBars: Math.min(2, bars) },
      { id: 'Fill In AA', startBar: bars, lengthBars: 1 },
      { id: 'Ending A', startBar: bars, lengthBars: 1 },
    ];
  }
  if (bars <= 8) {
    return [
      { id: 'Intro A', startBar: 1, lengthBars: 2 },
      { id: 'Main A', startBar: 1, lengthBars: 4 },
      { id: 'Main B', startBar: 3, lengthBars: 4 },
      { id: 'Main C', startBar: 5, lengthBars: Math.min(4, bars - 4) },
      { id: 'Fill In AA', startBar: Math.min(4, bars), lengthBars: 1 },
      { id: 'Ending A', startBar: Math.max(1, bars - 1), lengthBars: 2 },
    ];
  }
  const introLen = Math.min(4, Math.max(2, Math.floor(bars * 0.125)));
  const endLen = Math.min(4, Math.max(2, Math.floor(bars * 0.125)));
  const bodyStart = Math.min(bars, introLen + 1);
  const bodyEnd = Math.max(bodyStart, bars - endLen);
  const bodySpan = Math.max(1, bodyEnd - bodyStart + 1);
  const seg = Math.max(2, Math.min(4, Math.floor(bodySpan / 4) || 2));
  const clampStart = (s: number, len: number) => Math.max(1, Math.min(bars - len + 1, s));

  const mainA = clampStart(bodyStart, Math.min(seg, bars));
  const mainB = clampStart(bodyStart + seg, Math.min(seg, bars));
  const mainC = clampStart(bodyStart + seg * 2, Math.min(seg, bars));
  const mainD = clampStart(bodyEnd - seg + 1, Math.min(seg, bars));

  return [
    { id: 'Intro A', startBar: 1, lengthBars: introLen },
    { id: 'Main A', startBar: mainA, lengthBars: Math.min(seg, bars - mainA + 1) },
    { id: 'Main B', startBar: mainB, lengthBars: Math.min(seg, bars - mainB + 1) },
    { id: 'Main C', startBar: mainC, lengthBars: Math.min(seg, bars - mainC + 1) },
    { id: 'Main D', startBar: mainD, lengthBars: Math.min(seg, bars - mainD + 1) },
    { id: 'Fill In AA', startBar: Math.max(1, mainB - 1), lengthBars: 1 },
    { id: 'Ending A', startBar: Math.max(1, bars - endLen + 1), lengthBars: Math.min(endLen, bars) },
  ];
}

/** Analyse a ParsedMidiFile into a complete editable StyleProject. */
export function analyzeMidiToStyleProject(parsed: ParsedMidiFile, name = 'Custom Style'): StyleProject {
  const [num, den] = parsed.timeSignature;
  const beatsPerBar = num > 0 && den > 0 ? (num * 4) / den : 4;
  let lastBeat = 0;
  for (const t of parsed.tracks) {
    for (const n of t.notes) lastBeat = Math.max(lastBeat, n.timeBeats + n.durationBeats);
  }
  const totalBars = Math.max(1, Math.min(256, Math.ceil((lastBeat - 1e-6) / beatsPerBar) || 4));

  const melodicNotes = parsed.tracks.flatMap((t) => t.notes.filter((n) => n.channel !== 9));
  const key = detectKeyFromNotes(melodicNotes.map((n) => ({ midi: n.midi, durationBeats: n.durationBeats })));

  // Compute bar density and chords
  const rawDensities = new Array(totalBars).fill(0);
  const barMidis: number[][] = Array.from({ length: totalBars }, () => []);
  for (const t of parsed.tracks) {
    for (const n of t.notes) {
      const bIdx = Math.min(totalBars - 1, Math.max(0, Math.floor(n.timeBeats / beatsPerBar)));
      rawDensities[bIdx] += 1;
      if (n.channel !== 9) barMidis[bIdx].push(n.midi);
    }
  }
  const maxD = Math.max(1, ...rawDensities);
  const bars: DetectedBarInfo[] = [];
  let prevChord: LiveChord = { root: key.root, quality: key.scaleId === 'minor' ? 'min' : 'maj' };
  for (let b = 0; b < totalBars; b++) {
    const chord = barMidis[b].length >= 2 ? detectChordFromPitches(barMidis[b]) : prevChord;
    prevChord = chord;
    bars.push({
      bar: b + 1,
      density: Math.round((rawDensities[b] / maxD) * 100) / 100,
      chord,
      chordName: formatChord(chord),
    });
  }

  // Track-to-Yamaha role mappings
  const used = new Set<YamahaRole>();
  const mappings: StyleTrackMapping[] = parsed.tracks
    .filter((t) => t.notes.length > 0)
    .map((t) => {
      const ch = t.notes[0]?.channel ?? 0;
      const avgPitch = t.notes.reduce((s, n) => s + n.midi, 0) / Math.max(1, t.notes.length);
      const role = guessTrackRole(t.name, ch, avgPitch, t.notes.length, used);
      return {
        trackIndex: t.index,
        trackName: t.name,
        originalChannel: ch,
        noteCount: t.notes.length,
        avgPitch: Math.round(avgPitch),
        role,
        muted: false,
      };
    });

  return {
    name,
    bpm: Math.max(40, Math.min(240, Math.round(parsed.bpm || 120))),
    timeSignature: parsed.timeSignature,
    ppq: parsed.ppq || 480,
    totalBars,
    keyRoot: key.root,
    keyScaleId: key.scaleId,
    bars,
    sections: proposeSections(totalBars),
    mappings,
    parsed,
  };
}

/**
 * Transpose a note from its source chord to a live target chord (Yamaha NTR/NTT approximation).
 * Drums (rhythm1 / rhythm2) never transpose!
 */
export function transposeNoteForChord(
  midi: number,
  role: YamahaRole,
  sourceChord: LiveChord,
  targetChord: LiveChord
): number {
  if (role === 'rhythm1' || role === 'rhythm2' || role === 'exclude') return midi;
  const rootDelta = ((targetChord.root - sourceChord.root + 18) % 12) - 6; // shortest shift
  if (role === 'bass') {
    const bassPitch = midi + rootDelta;
    return Math.max(28, Math.min(60, bassPitch));
  }
  // Map source pitch class relative to source root onto target chord tone
  const relPc = (((midi - sourceChord.root) % 12) + 12) % 12;
  const targetIvs = chordIntervals(targetChord.quality);
  let mapped = midi + rootDelta;
  // Adjust 3rd / 7th quality smoothly
  if (relPc === 4 && targetChord.quality.startsWith('min')) mapped -= 1;
  else if (relPc === 3 && !targetChord.quality.startsWith('min')) mapped += 1;
  else if (relPc === 11 && (targetChord.quality === '7' || targetChord.quality === 'min7')) mapped -= 1;
  else if (relPc === 10 && targetChord.quality === 'maj7') mapped += 1;
  else if (!targetIvs.includes((((mapped - targetChord.root) % 12) + 12) % 12)) {
    // Keep non-chord passing tones shifted cleanly by rootDelta
    mapped = midi + rootDelta;
  }
  return Math.max(24, Math.min(96, mapped));
}

/** Extract notes within a section region (relative beat 0 at section start), remapped by Yamaha role. */
export interface SectionNoteEvent {
  role: Exclude<YamahaRole, 'exclude'>;
  channel: number;
  midi: number;
  timeBeats: number;
  durationBeats: number;
  velocity: number;
  sourceChord: LiveChord;
}

export function getSectionNotes(project: StyleProject, sectionId: YamahaSectionId): {
  events: SectionNoteEvent[];
  lengthBeats: number;
} {
  const region = project.sections.find((s) => s.id === sectionId) ?? project.sections[0];
  if (!region) return { events: [], lengthBeats: 4 };
  const [num, den] = project.timeSignature;
  const beatsPerBar = num > 0 && den > 0 ? (num * 4) / den : 4;
  const startBeat = (region.startBar - 1) * beatsPerBar;
  const lengthBeats = Math.max(beatsPerBar, region.lengthBars * beatsPerBar);
  const endBeat = startBeat + lengthBeats;

  const mapByTrack = new Map(project.mappings.map((m) => [m.trackIndex, m]));
  const events: SectionNoteEvent[] = [];

  for (const track of project.parsed.tracks) {
    const mapping = mapByTrack.get(track.index);
    if (!mapping || mapping.muted || mapping.role === 'exclude') continue;
    const roleMeta = YAMAHA_ROLE_META[mapping.role];
    for (const n of track.notes) {
      if (n.timeBeats < startBeat - 1e-4 || n.timeBeats >= endBeat - 1e-4) continue;
      const barIdx = Math.min(project.bars.length - 1, Math.max(0, Math.floor(n.timeBeats / beatsPerBar)));
      const srcChord = project.bars[barIdx]?.chord ?? { root: project.keyRoot, quality: 'maj' };
      const relTime = Math.max(0, n.timeBeats - startBeat);
      const dur = Math.min(n.durationBeats, Math.max(0.0625, lengthBeats - relTime));
      events.push({
        role: mapping.role,
        channel: roleMeta.channel,
        midi: n.midi,
        timeBeats: relTime,
        durationBeats: dur,
        velocity: n.velocity,
        sourceChord: srcChord,
      });
    }
  }
  events.sort((a, b) => a.timeBeats - b.timeBeats || a.channel - b.channel);
  return { events, lengthBeats };
}

/* -------------------------------------------------------------------------- */
/* Binary Yamaha SFF1 (.sty) Encoder (SMF Format 0 + Markers + CASM Chunk)    */
/* -------------------------------------------------------------------------- */

const u16 = (n: number) => [(n >>> 8) & 0xff, n & 0xff];
const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const ascii = (s: string) => Array.from(s).map((c) => c.charCodeAt(0) & 0x7f);

function chunk(tag: string, data: number[]): number[] {
  return [...ascii(tag.slice(0, 4).padEnd(4, ' ')), ...u32(data.length), ...data];
}

function metaMarker(text: string): number[] {
  const bytes = ascii(text);
  return [0xff, 0x06, ...encodeVlq(bytes.length), ...bytes];
}

function metaText(type: number, text: string): number[] {
  const bytes = ascii(text);
  return [0xff, type, ...encodeVlq(bytes.length), ...bytes];
}

/**
 * Build a genuine binary Yamaha SFF1 Style file (`.sty`):
 * - SMF Format 0 header (`MThd`, 1 track, 480 PPQ)
 * - Track 0 (`MTrk`): style name, tempo, time signature, `SFF1` marker, `SInt` marker,
 *   initial bank/program setup for active Yamaha style channels (9..16),
 *   and every section region prefixed by its exact Yamaha marker (`Intro A`, `Main A`..`D`, `Fill In AA`, `Ending A`).
 * - Trailing `CASM` chunk containing `CSEG` / `Sdec` / `Ctab` entries mapping each active
 *   style channel to source root/chord and transposition rules (NTR/NTT).
 */
export function buildYamahaStyleBytes(project: StyleProject): Uint8Array {
  const ppq = 480;
  const [num, den] = project.timeSignature;
  const mpqn = Math.round(60_000_000 / Math.max(40, Math.min(240, project.bpm)));

  const evs: { tick: number; order: number; bytes: number[] }[] = [];
  evs.push({ tick: 0, order: 0, bytes: metaText(0x03, project.name || 'MPC Style') });
  evs.push({ tick: 0, order: 1, bytes: [0xff, 0x51, 0x03, (mpqn >> 16) & 255, (mpqn >> 8) & 255, mpqn & 255] });
  evs.push({ tick: 0, order: 2, bytes: [0xff, 0x58, 0x04, num & 255, Math.round(Math.log2(Math.max(1, den))) & 255, 24, 8] });
  evs.push({ tick: 0, order: 3, bytes: metaMarker('SFF1') });
  evs.push({ tick: 0, order: 4, bytes: metaMarker('SInt') });

  // Program setups per active Yamaha role (channels 8..15, 0-based)
  const activeRoles = new Set<Exclude<YamahaRole, 'exclude'>>();
  for (const m of project.mappings) {
    if (!m.muted && m.role !== 'exclude') activeRoles.add(m.role);
  }
  for (const role of activeRoles) {
    const meta = YAMAHA_ROLE_META[role];
    evs.push({ tick: 0, order: 5, bytes: [0xc0 | meta.channel, meta.defaultProgram & 0x7f] });
    evs.push({ tick: 0, order: 6, bytes: [0xb0 | meta.channel, 7, 100] }); // Channel volume
  }

  // Lay out sections sequentially inside the SMF track starting at bar 2 (tick = 4 * ppq)
  let cursorTick = Math.round(((num * 4) / den) * ppq);
  const includedSections: string[] = [];
  const usedChannels = new Set<number>();

  for (const region of project.sections) {
    const { events, lengthBeats } = getSectionNotes(project, region.id);
    if (events.length === 0) continue;
    includedSections.push(region.id);
    evs.push({ tick: cursorTick, order: 7, bytes: metaMarker(region.id) });

    for (const ev of events) {
      usedChannels.add(ev.channel);
      const start = cursorTick + Math.round(ev.timeBeats * ppq);
      const end = start + Math.max(10, Math.round(ev.durationBeats * ppq));
      const ch = Math.max(0, Math.min(15, ev.channel));
      const pitch = Math.max(0, Math.min(127, Math.round(ev.midi)));
      const vel = Math.max(1, Math.min(127, Math.round(ev.velocity * 127)));
      evs.push({ tick: start, order: 9, bytes: [0x90 | ch, pitch, vel] });
      evs.push({ tick: end, order: 8, bytes: [0x80 | ch, pitch, 0] });
    }
    cursorTick += Math.round(lengthBeats * ppq);
  }

  evs.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const trackData: number[] = [];
  let lastTick = 0;
  for (const e of evs) {
    const delta = Math.max(0, e.tick - lastTick);
    trackData.push(...encodeVlq(delta), ...e.bytes);
    lastTick = e.tick;
  }
  const endDelta = Math.max(0, cursorTick - lastTick);
  trackData.push(...encodeVlq(endDelta), 0xff, 0x2f, 0x00);

  const mthd = chunk('MThd', [...u16(0), ...u16(1), ...u16(ppq)]);
  const mtrk = chunk('MTrk', trackData);

  // Build CASM chunk (SFF1 style assignment rules)
  const sdecText = includedSections.length > 0 ? includedSections.join(',') : 'Main A';
  const sdec = chunk('Sdec', ascii(sdecText));
  const ctabs: number[] = [];
  const sourceChordType = project.keyScaleId === 'minor' ? 0x08 : 0x00; // Minor / Major source chord
  const sourceRoot = ((project.keyRoot % 12) + 12) % 12;

  for (const role of YAMAHA_ACTIVE_ROLES) {
    const meta = YAMAHA_ROLE_META[role];
    if (!usedChannels.has(meta.channel)) continue;
    const isDrum = role === 'rhythm1' || role === 'rhythm2';
    const isBass = role === 'bass';
    const ntr = isDrum ? 0x00 : 0x00; // Root Trans (drums ignore via NTT=0x00 bypass)
    const ntt = isDrum ? 0x00 : isBass ? 0x02 : 0x01; // Bypass / Bass / Melody-Chord
    const name8 = ascii(meta.short.slice(0, 8).padEnd(8, ' '));
    const ctabBody = [
      meta.channel & 0x0f, // source channel
      ...name8,            // 8-byte name
      meta.channel & 0x0f, // dest channel
      0x01,                // editable
      0x7f, 0x7f,          // note mute bits
      0x00, 0x00, 0x00, 0x00, // chord mute mask
      sourceRoot,          // source root (0=C .. 11=B)
      sourceChordType,     // source chord type (0=Maj, 8=Min)
      ntr,                 // Note Transposition Rule
      ntt,                 // Note Transposition Table
      0x00,                // high key
      isBass ? 28 : 0,     // note low limit
      isBass ? 60 : 127,   // note high limit
      0x00,                // retrigger rule
    ];
    ctabs.push(...chunk('Ctab', ctabBody));
  }

  const cseg = chunk('CSEG', [...sdec, ...ctabs]);
  const casm = chunk('CASM', cseg);

  return Uint8Array.from([...mthd, ...mtrk, ...casm]);
}

export function downloadYamahaStyle(bytes: Uint8Array, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([bytes as BlobPart], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.sty') ? filename : `${filename}.sty`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Deterministic 16-bar pop/groove demo song (Drums, Bass, Keys Chords, Pad, Brass Phrase, Lead Melody)
 * so Style Maker works out of the box with live chord-following and `.sty` export!
 */
export function createDemoSongMidi(): ParsedMidiFile {
  const ppq = 480;
  const bpm = 96;
  const totalBars = 16;
  const makeNote = (
    trackIndex: number,
    trackName: string,
    channel: number,
    midi: number,
    timeBeats: number,
    durationBeats: number,
    velocity = 0.8
  ): ParsedMidiNote => ({
    trackIndex,
    trackName,
    channel,
    midi,
    startTick: Math.round(timeBeats * ppq),
    durationTicks: Math.max(1, Math.round(durationBeats * ppq)),
    timeBeats,
    durationBeats,
    velocity,
  });

  // Bar chord progression: | Am | F | C | G | repeated with variations
  const prog: { root: number; chord: number[] }[] = [
    { root: 45, chord: [57, 60, 64] }, // Am
    { root: 41, chord: [53, 57, 60] }, // F
    { root: 48, chord: [55, 60, 64] }, // C
    { root: 43, chord: [55, 59, 62] }, // G
  ];

  const drums: ParsedMidiNote[] = [];
  const bass: ParsedMidiNote[] = [];
  const chords: ParsedMidiNote[] = [];
  const pad: ParsedMidiNote[] = [];
  const phrase: ParsedMidiNote[] = [];
  const melody: ParsedMidiNote[] = [];

  for (let bar = 0; bar < totalBars; bar++) {
    const b0 = bar * 4;
    const { root, chord } = prog[bar % prog.length];
    const energetic = bar >= 6 && bar < 14;
    const isEnding = bar >= 14;

    // Drums (Ch 10 -> index 9)
    drums.push(makeNote(0, 'Drums', 9, 36, b0 + 0, 0.25, 0.92));
    if (!isEnding) {
      drums.push(makeNote(0, 'Drums', 9, 38, b0 + 1, 0.25, 0.85));
      drums.push(makeNote(0, 'Drums', 9, 36, b0 + 2, 0.25, 0.88));
      drums.push(makeNote(0, 'Drums', 9, 38, b0 + 3, 0.25, 0.88));
      const hatStep = energetic ? 0.5 : 1;
      for (let h = 0; h < 4; h += hatStep) {
        drums.push(makeNote(0, 'Drums', 9, 42, b0 + h, 0.15, h % 1 === 0 ? 0.7 : 0.48));
      }
      if (bar === 7 || bar === 11) {
        // Fill snare hits
        drums.push(makeNote(0, 'Drums', 9, 38, b0 + 3.25, 0.15, 0.75));
        drums.push(makeNote(0, 'Drums', 9, 38, b0 + 3.5, 0.15, 0.85));
        drums.push(makeNote(0, 'Drums', 9, 45, b0 + 3.75, 0.15, 0.9));
      }
    } else if (bar === 14) {
      drums.push(makeNote(0, 'Drums', 9, 49, b0 + 0, 0.5, 0.9));
    }

    // Bass (Ch 2 -> index 1)
    bass.push(makeNote(1, 'Bass', 1, root, b0 + 0, 0.9, 0.9));
    if (!isEnding) {
      bass.push(makeNote(1, 'Bass', 1, root, b0 + 1.5, 0.5, 0.76));
      bass.push(makeNote(1, 'Bass', 1, root + 7, b0 + 2.0, 0.8, 0.82));
      if (energetic) bass.push(makeNote(1, 'Bass', 1, root + 12, b0 + 3.5, 0.4, 0.72));
    }

    // Rhodes Chords (Ch 3 -> index 2)
    for (const m of chord) {
      chords.push(makeNote(2, 'Electric Piano', 2, m, b0 + 0, isEnding ? 3.5 : 0.9, 0.72));
      if (!isEnding) {
        chords.push(makeNote(2, 'Electric Piano', 2, m, b0 + 1.5, 0.8, 0.62));
        chords.push(makeNote(2, 'Electric Piano', 2, m, b0 + 2.5, 1.0, 0.68));
      }
    }

    // Warm Pad (Ch 4 -> index 3)
    if (bar >= 2) {
      for (const m of chord) {
        pad.push(makeNote(3, 'Warm Pad', 3, m + 12, b0 + 0, 3.8, 0.48));
      }
    }

    // Synth Brass Phrase (Ch 5 -> index 4)
    if (energetic) {
      phrase.push(makeNote(4, 'Brass Phrase', 4, chord[2] + 12, b0 + 0.5, 0.4, 0.7));
      phrase.push(makeNote(4, 'Brass Phrase', 4, chord[1] + 12, b0 + 2.0, 0.35, 0.66));
      phrase.push(makeNote(4, 'Brass Phrase', 4, chord[2] + 12, b0 + 3.5, 0.4, 0.74));
    }

    // Lead Melody (Ch 6 -> index 5, auto-excluded so player performs live)
    if (bar >= 2 && !isEnding) {
      melody.push(makeNote(5, 'Lead Melody', 5, chord[2] + 12, b0 + 0.0, 0.75, 0.82));
      melody.push(makeNote(5, 'Lead Melody', 5, chord[1] + 12, b0 + 1.0, 0.5, 0.76));
      melody.push(makeNote(5, 'Lead Melody', 5, chord[0] + 12, b0 + 2.0, 1.0, 0.8));
      melody.push(makeNote(5, 'Lead Melody', 5, chord[2] + 12, b0 + 3.25, 0.5, 0.74));
    }
  }

  const endTick = totalBars * 4 * ppq;
  const endBeats = totalBars * 4;
  return {
    format: 1,
    ppq,
    bpm,
    timeSignature: [4, 4],
    tracks: [
      { index: 0, name: 'Drums', notes: drums, endTick, endBeats },
      { index: 1, name: 'Bass', notes: bass, endTick, endBeats },
      { index: 2, name: 'Electric Piano', notes: chords, endTick, endBeats },
      { index: 3, name: 'Warm Pad', notes: pad, endTick, endBeats },
      { index: 4, name: 'Brass Phrase', notes: phrase, endTick, endBeats },
      { index: 5, name: 'Lead Melody', notes: melody, endTick, endBeats },
    ],
  };
}

/** Convenience wrapper around existing SMF parser for `.mid` / `.kar` uploads. */
export function parseStyleMidiUpload(bytes: Uint8Array): ParsedMidiFile {
  return parseMidiFile(bytes, { maxNotes: 32000 });
}
