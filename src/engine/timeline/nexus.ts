import { parseMidiFile, type ParsedMidiFile } from '../harmony/midiImporter';
import { createUniqueId } from '../sequencerLogic';
import { TICKS_PER_BAR, TICKS_PER_QUARTER } from '../flow/model';
import type { TimelineSession, TimelineTrack } from './model';

export const MAX_MASTER_BYTES = 8 * 1024 * 1024;
export type NexusVariant = 'raw' | 'quantized' | 'rejected';
export interface NexusRun {
  run: string;
  warning?: string;
  masters: Partial<Record<NexusVariant, string>>;
  projects: string[];
}

export function readMaster(bytes: Uint8Array): ParsedMidiFile {
  if (bytes.length > MAX_MASTER_BYTES) throw new Error('MIDI exceeds 8 MiB.');
  const file = parseMidiFile(bytes, { maxNotes: 100_000 });
  if (file.format !== 1 || file.ppq !== TICKS_PER_QUARTER) {
    throw new Error('Choose a Type 1, 480 PPQ NEXUS MIDI file.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8 + view.getUint32(4);
  if (file.tracks.length !== view.getUint16(10)) throw new Error('Incomplete MIDI tracks.');
  for (const track of file.tracks) {
    const end = offset + 8 + view.getUint32(offset + 4);
    if (end > bytes.length || bytes[end-3] !== 255 || bytes[end-2] !== 47 || bytes[end-1] !== 0) {
      throw new Error('Incomplete MIDI track.');
    }
    offset = end;
    if (track.notes.some(n => n.midi > 127 || n.startTick + n.durationTicks > TICKS_PER_BAR * 10000)) {
      throw new Error('Invalid pitch or arrangement exceeds 10,000 bars.');
    }
  }
  if (!file.tracks.some(t => t.notes.length)) throw new Error('No playable notes in this MIDI.');
  return file;
}

function routing(name: string, drums: boolean): Pick<TimelineTrack, 'kind' | 'instrument' | 'midiProgram' | 'color'> {
  if (drums) return { kind: 'drums', instrument: 'kitAcoustic', midiProgram: 0, color: 'emerald' };
  if (/bass/i.test(name)) return { kind: 'bass', instrument: 'subBass', midiProgram: 38, color: 'sky' };
  if (/guitar/i.test(name)) return { kind: 'keys', instrument: 'pluck', midiProgram: 27, color: 'amber' };
  if (/piano/i.test(name)) return { kind: 'chords', instrument: 'keys', midiProgram: 0, color: 'violet' };
  return { kind: 'keys', instrument: 'keys', midiProgram: 4, color: 'rose' };
}

/** Build the entire addition before committing. No quick-extract note sanitization or truncation. */
export function appendMaster(
  session: TimelineSession | null, file: ParsedMidiFile, projectBpm: number, muted = false,
): TimelineSession {
  const base: TimelineSession = session ?? {
    id: createUniqueId('tl'), name: 'NEXUS', sourceType: 'custom', bpm: projectBpm,
    swing: 0, totalTicks: 0, tracks: [], clips: [], sectionMarkers: [],
  };
  const next = { ...base, tracks: [...base.tracks], clips: [...base.clips] };
  const used = new Set(base.tracks.map(t => t.midiChannel));
  const groups = file.tracks.filter(t => t.notes.length);
  if (!groups.length) throw new Error('No MIDI tracks to import.');
  const end = groups.reduce((last, t) => t.notes.reduce((n, v) =>
    Math.max(n, v.startTick + v.durationTicks), Math.max(last, t.endTick ?? 0)), 0);
  const lengthTicks = Math.ceil(end / TICKS_PER_BAR) * TICKS_PER_BAR;
  if (!lengthTicks || lengthTicks > TICKS_PER_BAR * 10000) throw new Error('Invalid arrangement length.');
  for (const group of groups) {
    const drums = group.notes.every(n => n.channel === 9);
    if (!drums && group.notes.some(n => n.channel === 9)) throw new Error('Use separate GM drum and melodic tracks.');
    let channel = drums ? 9 : 0;
    while (!drums && channel < 16 && (channel === 9 || used.has(channel))) channel++;
    if (channel >= 16) throw new Error('No free melodic MIDI channel. Import in a new project.');
    used.add(channel);
    const id = createUniqueId('trk');
    const name = (muted ? 'Review · ' : '') + group.name.slice(0, 64);
    next.tracks.push({
      id, name, ...routing(group.name, drums), inputSource: drums ? 'pads' : 'keys',
      armed: false, monitor: true, muted, solo: false, gain: 0.85, pan: 0,
      reverbSend: 0, delaySend: 0, midiChannel: channel,
    });
    next.clips.push({
      id: createUniqueId('clip'), trackId: id, name, clipType: 'midi', sourceRevision: 1,
      startTick: 0, sourceOffsetTicks: 0, lengthTicks, gain: 1, muted: false,
      loop: false, loopLengthTicks: lengthTicks, quantizeGridTicks: 0,
      notes: group.notes.map(n => ({
        id: createUniqueId('nt'), midi: n.midi, channel, rawStartTick: n.startTick,
        startTick: n.startTick, durationTicks: n.durationTicks, velocity: n.velocity,
      })),
    });
  }
  next.totalTicks = Math.max(base.totalTicks, lengthTicks);
  return next;
}
