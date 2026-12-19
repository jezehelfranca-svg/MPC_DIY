/**
 * Harmony Lab: zero-dependency Standard MIDI File (SMF) parser & pattern extractor (Phase 4).
 * Converts ticks strictly via ticks / ppq, explicitly rejects SMPTE timecode division,
 * and extracts attributed drum grooves and chord rhythm masks into the ImportedPattern schema.
 */
import type { PatternProvenance } from './magentaGrooves';
import type { DrumLaneName, ImportedPattern, PatternEvent } from './patternManifest';
import type { NoteEvent } from './types';

export interface ParsedMidiNote {
  trackIndex: number;
  trackName: string;
  channel: number; // 0..15 (9 = GM drums)
  midi: number; // 0..127
  startTick: number;
  durationTicks: number;
  timeBeats: number;
  durationBeats: number;
  velocity: number; // 0..1
}

export interface ParsedMidiTrack {
  index: number;
  name: string;
  notes: ParsedMidiNote[];
  /** Final tick of the track (End-of-Track position). Optional so hand-built fixtures stay valid. */
  endTick?: number;
  endBeats?: number;
}

export interface ParsedMidiFile {
  format: number;
  ppq: number;
  bpm: number;
  timeSignature: [number, number];
  tracks: ParsedMidiTrack[];
}

function readU16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length && offset + i < bytes.length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

function readVlq(bytes: Uint8Array, start: number, end: number): { value: number; next: number } {
  let value = 0;
  let pos = start;
  for (let i = 0; i < 4; i++) {
    if (pos >= end) throw new Error('Unexpected end of MIDI track while reading VLQ');
    const b = bytes[pos++];
    value = (value << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) return { value, next: pos };
  }
  throw new Error('Malformed MIDI VLQ exceeding 4 bytes');
}

/**
 * Parses a Standard MIDI File (SMF Format 0 or 1).
 * Rejects SMPTE timing divisions as required by docs/HARMONY_LAB_PATTERN_SOURCES.md.
 */
export function parseMidiFile(bytes: Uint8Array, opts?: { maxNotes?: number }): ParsedMidiFile {
  if (bytes.length < 14 || readAscii(bytes, 0, 4) !== 'MThd') {
    throw new Error('Invalid MIDI file: missing MThd header');
  }
  const headerLen = readU32(bytes, 4);
  if (headerLen < 6 || 8 + headerLen > bytes.length) {
    throw new Error('Invalid MIDI file: truncated MThd header');
  }
  const format = readU16(bytes, 8);
  const numTracks = readU16(bytes, 10);
  const division = readU16(bytes, 12);

  // Bit 15 set => SMPTE timecode division (negative frames/sec), explicitly unsupported.
  if ((division & 0x8000) !== 0) {
    throw new Error('Unsupported MIDI timing: SMPTE timecode division is not supported');
  }
  if (division === 0) {
    throw new Error('Invalid MIDI file: PPQ division cannot be 0');
  }
  const ppq = division;

  let bpm = 120;
  let timeSignature: [number, number] = [4, 4];
  const tracks: ParsedMidiTrack[] = [];
  let totalNotes = 0;

  let offset = 8 + headerLen;
  for (let t = 0; t < numTracks && offset + 8 <= bytes.length; t++) {
    const tag = readAscii(bytes, offset, 4);
    const chunkLen = readU32(bytes, offset + 4);
    const chunkStart = offset + 8;
    const chunkEnd = Math.min(bytes.length, chunkStart + chunkLen);
    offset = chunkStart + chunkLen;

    if (tag !== 'MTrk') continue;

    let pos = chunkStart;
    let tick = 0;
    let runningStatus = 0;
    let trackName = `Track ${t + 1}`;
    const active = new Map<string, { startTick: number; velocity: number }[]>();
    const notes: ParsedMidiNote[] = [];
    let activeCount = 0;

    const pushNote = (
      channel: number,
      midi: number,
      started: { startTick: number; velocity: number },
      endTick: number,
    ) => {
      const durationTicks = Math.max(1, endTick - started.startTick);
      notes.push({
        trackIndex: t,
        trackName,
        channel,
        midi,
        startTick: started.startTick,
        durationTicks,
        timeBeats: started.startTick / ppq,
        durationBeats: durationTicks / ppq,
        velocity: Math.min(1, Math.max(0.05, started.velocity)),
      });
      totalNotes++;
      if (opts?.maxNotes !== undefined && totalNotes > opts.maxNotes) {
        throw new Error(`MIDI file is too dense (>${opts.maxNotes.toLocaleString()} notes) to import safely.`);
      }
    };

    while (pos < chunkEnd) {
      const vlq = readVlq(bytes, pos, chunkEnd);
      tick += vlq.value;
      pos = vlq.next;
      if (pos >= chunkEnd) break;

      let status = bytes[pos];
      if (status < 0x80) {
        if (runningStatus === 0) throw new Error('Invalid MIDI stream: data byte without running status');
        status = runningStatus;
      } else {
        pos++;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        if (pos >= chunkEnd) break;
        const metaType = bytes[pos++];
        const lenInfo = readVlq(bytes, pos, chunkEnd);
        const dataStart = lenInfo.next;
        const dataEnd = Math.min(chunkEnd, dataStart + lenInfo.value);

        if (metaType === 0x03) {
          const decoded = new TextDecoder().decode(bytes.subarray(dataStart, dataEnd)).replace(/\0+/g, '').trim();
          trackName = decoded || trackName;
        } else if (metaType === 0x51 && lenInfo.value === 3) {
          const usPerQuarter = (bytes[dataStart] << 16) | (bytes[dataStart + 1] << 8) | bytes[dataStart + 2];
          if (usPerQuarter > 0) bpm = Math.round((60_000_000 / usPerQuarter) * 100) / 100;
        } else if (metaType === 0x58 && lenInfo.value >= 2) {
          const num = bytes[dataStart];
          const exp = bytes[dataStart + 1];
          if (exp > 8) throw new Error(`Unsupported MIDI time signature denominator (2^${exp}).`);
          const den = 2 ** exp;
          if (num > 0 && den > 0) timeSignature = [num, den];
        } else if (metaType === 0x2f) {
          pos = dataEnd;
          break;
        }
        pos = dataEnd;
        continue;
      }

      if (status === 0xf0 || status === 0xf7) {
        const lenInfo = readVlq(bytes, pos, chunkEnd);
        pos = Math.min(chunkEnd, lenInfo.next + lenInfo.value);
        continue;
      }

      const kind = status & 0xf0;
      const channel = status & 0x0f;

      if (kind === 0xc0 || kind === 0xd0) {
        pos = Math.min(chunkEnd, pos + 1);
        continue;
      }

      if (pos + 1 >= chunkEnd) break;
      const d1 = bytes[pos++];
      const d2 = bytes[pos++];

      if (kind === 0x90 && d2 > 0) {
        // Enforce the note budget on Note On so unclosed notes can't pile up unbounded.
        if (opts?.maxNotes !== undefined && totalNotes + activeCount + 1 > opts.maxNotes) {
          throw new Error(`MIDI file is too dense (>${opts.maxNotes.toLocaleString()} notes) to import safely.`);
        }
        const key = `${channel}:${d1}`;
        const stack = active.get(key) ?? [];
        stack.push({ startTick: tick, velocity: d2 / 127 });
        active.set(key, stack);
        activeCount++;
      } else if (kind === 0x80 || (kind === 0x90 && d2 === 0)) {
        const key = `${channel}:${d1}`;
        const stack = active.get(key);
        const started = stack?.shift();
        if (started) {
          activeCount--;
          pushNote(channel, d1, started, tick);
        }
      }
    }

    // Flush notes left open at track end (e.g. GM drum files that omit Note Off events).
    for (const [key, stack] of active) {
      const [chStr, midiStr] = key.split(':');
      for (const entry of stack) {
        const flushEndTick = tick > entry.startTick ? tick : entry.startTick + 1;
        pushNote(Number(chStr), Number(midiStr), entry, flushEndTick);
      }
    }
    active.clear();

    notes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
    tracks.push({ index: t, name: trackName, notes, endTick: tick, endBeats: tick / ppq });
  }

  return { format, ppq, bpm, timeSignature, tracks };
}

/** Standard General MIDI drum pitch mapping to MPC Key Studio's 6 drum lanes. */
/**
 * Loop length in quarter-note beats: whole bars covering the latest note END (onset + duration)
 * across all tracks, so sustained chords keep their full length. Minimum 1 bar, capped at `maxBars`.
 */
export function deriveImportLoopBeats(parsed: ParsedMidiFile, maxBars = 8): number {
  const [num, den] = parsed.timeSignature;
  const beatsPerBar = num > 0 && den > 0 ? (num * 4) / den : 4;
  let lastEnd = 0;
  for (const track of parsed.tracks) {
    const hasEnd = track.endBeats !== undefined && Number.isFinite(track.endBeats) && track.endBeats > 0;
    for (const note of track.notes) {
      // An unclosed hit flushed at End-of-Track (+1 tick) must not push a bar-aligned track into an extra bar.
      const noteEnd = hasEnd ? Math.min(note.timeBeats + note.durationBeats, track.endBeats as number) : note.timeBeats + note.durationBeats;
      lastEnd = Math.max(lastEnd, noteEnd);
    }
    if (track.endBeats !== undefined && Number.isFinite(track.endBeats)) lastEnd = Math.max(lastEnd, track.endBeats);
  }
  if (lastEnd <= 0) return Math.min(Math.max(1, maxBars), 1) * beatsPerBar;
  // Epsilon keeps a note ending exactly on a bar line from spilling into an extra bar.
  const bars = Math.min(Math.max(1, maxBars), Math.max(1, Math.ceil((lastEnd - 1e-6) / beatsPerBar)));
  return bars * beatsPerBar;
}

export const GM_TO_DRUM_LANE:Readonly<Record<number, DrumLaneName>> = {
  // Kick
  35: 'kick',
  36: 'kick',
  // Rim / percussion accents
  37: 'rim',
  56: 'rim',
  75: 'rim',
  76: 'rim',
  77: 'rim',
  // Snare
  38: 'snare',
  40: 'snare',
  // Clap
  39: 'clap',
  // Closed / pedal hi-hat / ride
  42: 'closedHat',
  44: 'closedHat',
  51: 'closedHat',
  53: 'closedHat',
  59: 'closedHat',
  // Open hi-hat / crash accent
  46: 'openHat',
  49: 'openHat',
  55: 'openHat',
  57: 'openHat',
};

export interface ExtractDrumOptions {
  id: string;
  name: string;
  genre: string;
  startBeat?: number;
  loopBeats?: number;
  /** Explicit 0-based MIDI channel to extract from (defaults to GM channel 9 / human channel 10). */
  channel?: number;
  /**
   * When true and no notes exist on GM channel 9 (e.g., Akai MPC Beats kit exports on channel 1),
   * extract notes whose pitches map through GM_TO_DRUM_LANE from any channel.
   */
  allowNonGmChannelFallback?: boolean;
  source: PatternProvenance;
}

export interface DrumExtractionResult {
  pattern: ImportedPattern;
  droppedPitches: number[];
  droppedCount: number;
  /** True when notes were extracted from a non-GM channel via allowNonGmChannelFallback. */
  usedFallbackChannel?: boolean;
}

/**
 * Extracts a normalized 6-lane drum ImportedPattern from GM channel 10 (index 9),
 * preserving native microtiming in beats, resolving closed/open hat collisions (open wins),
 * and documenting dropped unmapped pitches.
 */
export function extractDrumPatternFromMidi(
  parsed: ParsedMidiFile,
  opts: ExtractDrumOptions,
): DrumExtractionResult {
  const startBeat = opts.startBeat ?? 0;
  const loopBeats = opts.loopBeats ?? 8;
  const hasChannel9 = parsed.tracks.some((t) => t.notes.some((n) => n.channel === 9));
  const useFallback =
    opts.channel === undefined && opts.allowNonGmChannelFallback === true && !hasChannel9;
  const targetChannel = opts.channel ?? (useFallback ? undefined : 9);

  const rawEvents: PatternEvent[] = [];
  const dropped = new Set<number>();
  let droppedCount = 0;

  for (const track of parsed.tracks) {
    for (const note of track.notes) {
      if (targetChannel !== undefined && note.channel !== targetChannel) continue;
      const relBeat = note.timeBeats - startBeat;
      if (relBeat < -1e-6 || relBeat >= loopBeats - 1e-6) continue;
      const lane = GM_TO_DRUM_LANE[note.midi];
      if (!lane) {
        dropped.add(note.midi);
        droppedCount++;
        continue;
      }
      const clampedBeat = Math.max(0, Math.round(relBeat * 1000) / 1000);
      rawEvents.push({
        beat: clampedBeat,
        duration: Math.min(0.125, Math.max(0.02, loopBeats - clampedBeat)),
        velocity: Math.round(note.velocity * 1000) / 1000,
        lane,
      });
    }
  }

  rawEvents.sort((a, b) => a.beat - b.beat || (a.lane ?? '').localeCompare(b.lane ?? ''));

  // Resolve simultaneous closedHat + openHat collisions (openHat wins) & deduplicate same-lane collisions
  const openBeats = rawEvents.filter((e) => e.lane === 'openHat').map((e) => e.beat);
  const events: PatternEvent[] = [];
  for (const ev of rawEvents) {
    if (ev.lane === 'closedHat' && openBeats.some((ob) => Math.abs(ob - ev.beat) < 0.03)) {
      continue;
    }
    const prevSameLane = events.find((e) => e.lane === ev.lane && Math.abs(e.beat - ev.beat) < 0.02);
    if (prevSameLane) {
      if (ev.velocity > prevSameLane.velocity) prevSameLane.velocity = ev.velocity;
      continue;
    }
    events.push(ev);
  }

  return {
    pattern: {
      id: opts.id,
      name: opts.name,
      part: 'drums',
      genre: opts.genre,
      meter: parsed.timeSignature,
      loopBeats,
      events,
      source: opts.source,
    },
    droppedPitches: [...dropped].sort((a, b) => a - b),
    droppedCount,
    ...(useFallback ? { usedFallbackChannel: true } : {}),
  };
}

export interface ExtractChordRhythmOptions {
  id: string;
  name: string;
  genre: string;
  channel?: number;
  startBeat?: number;
  loopBeats?: number;
  /** Near-simultaneous onset grouping tolerance in quarter-note beats (default 0.06). */
  onsetToleranceBeats?: number;
  /** When true, skip pitches mapped to GM drum lanes (useful for combined single-channel MPC kit exports). */
  excludeDrumMapped?: boolean;
  source: PatternProvenance;
}

export interface ChordRhythmExtractionResult {
  pattern: ImportedPattern;
  maxStrumSpreadBeats: number;
}

/**
 * Extracts a chord-agnostic rhythmic mask (onset, duration, velocity) from melodic MIDI notes
 * by clustering near-simultaneous onsets within onsetToleranceBeats.
 */
export function extractChordRhythmFromMidi(
  parsed: ParsedMidiFile,
  opts: ExtractChordRhythmOptions,
): ChordRhythmExtractionResult {
  const startBeat = opts.startBeat ?? 0;
  const loopBeats = opts.loopBeats ?? 8;
  const tolerance = opts.onsetToleranceBeats ?? 0.06;

  const melodic: ParsedMidiNote[] = [];
  for (const track of parsed.tracks) {
    for (const note of track.notes) {
      if (opts.channel !== undefined ? note.channel !== opts.channel : note.channel === 9) continue;
      if (opts.excludeDrumMapped && GM_TO_DRUM_LANE[note.midi] !== undefined) continue;
      const relBeat = note.timeBeats - startBeat;
      if (relBeat < -1e-6 || relBeat >= loopBeats - 1e-6) continue;
      melodic.push(note);
    }
  }
  melodic.sort((a, b) => a.timeBeats - b.timeBeats || a.midi - b.midi);

  const clusters: ParsedMidiNote[][] = [];
  for (const note of melodic) {
    const last = clusters[clusters.length - 1];
    if (last && note.timeBeats - last[0].timeBeats <= tolerance) {
      last.push(note);
    } else {
      clusters.push([note]);
    }
  }

  let maxStrumSpreadBeats = 0;
  const events: PatternEvent[] = [];

  for (let i = 0; i < clusters.length; i++) {
    const group = clusters[i];
    const onset = Math.max(0, group[0].timeBeats - startBeat);
    const spread = group[group.length - 1].timeBeats - group[0].timeBeats;
    if (spread > maxStrumSpreadBeats) maxStrumSpreadBeats = spread;

    const avgVel = group.reduce((sum, n) => sum + n.velocity, 0) / group.length;
    const medianDur = group
      .map((n) => n.durationBeats)
      .sort((a, b) => a - b)[Math.floor(group.length / 2)];
    const nextOnset = i + 1 < clusters.length ? clusters[i + 1][0].timeBeats - startBeat : loopBeats;
    const clampedDur = Math.min(medianDur, loopBeats - onset, Math.max(0.05, nextOnset - onset - 0.01));

    events.push({
      beat: Math.round(onset * 1000) / 1000,
      duration: Math.round(Math.max(0.05, clampedDur) * 1000) / 1000,
      velocity: Math.round(Math.min(1, Math.max(0.05, avgVel)) * 1000) / 1000,
      chord: true,
    });
  }

  return {
    pattern: {
      id: opts.id,
      name: opts.name,
      part: 'chords',
      genre: opts.genre,
      meter: parsed.timeSignature,
      loopBeats,
      events,
      source: opts.source,
    },
    maxStrumSpreadBeats: Math.round(maxStrumSpreadBeats * 1000) / 1000,
  };
}

/**
 * Extracts every note from a parsed MIDI file verbatim as Harmony Lab NoteEvents,
 * preserving pitches, fractional beat microtiming, velocities, and durations clamped to loopBeats.
 */
export function extractAllMidiNotes(
  parsed: ParsedMidiFile,
  opts?: { startBeat?: number; loopBeats?: number },
): NoteEvent[] {
  const startBeat = opts?.startBeat ?? 0;
  const loopBeats = opts?.loopBeats;
  const out: NoteEvent[] = [];

  for (const track of parsed.tracks) {
    for (const note of track.notes) {
      const relBeat = note.timeBeats - startBeat;
      if (relBeat < -1e-6) continue;
      if (loopBeats !== undefined && relBeat >= loopBeats - 1e-6) continue;
      const time = Math.max(0, relBeat);
      const maxDur = loopBeats !== undefined ? Math.max(0.03125, loopBeats - time) : note.durationBeats;
      out.push({
        midi: Math.max(0, Math.min(127, Math.round(note.midi))),
        time,
        duration: Math.max(0.03125, Math.min(note.durationBeats, maxDur)),
        velocity: Math.max(0.05, Math.min(1, note.velocity)),
      });
    }
  }

  out.sort((a, b) => a.time - b.time || a.midi - b.midi);
  return out;
}

