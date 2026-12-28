import type { SongPart } from './rebuild';

export interface RevisionReport {
  before: number;
  after: number;
  accepted: boolean;
  changedNotes: number;
  passes: number;
}

interface Revision {
  parts: SongPart[];
  audio: Float32Array[];
  report: RevisionReport;
}

// Square roots of the fractions of total energy in consecutive 50 ms windows.
// Measure channel power independently, so hard panning or polarity cannot cancel a note.
// Only the short envelope survives this pass. No extra full-length PCM is allocated.
function envelope(channels: Float32Array[], frames: number, hop: number): Float64Array | null {
  if (channels.some(channel => channel.length !== frames)) return null;
  const windows = new Float64Array(Math.ceil(frames / hop));
  let total = 0;
  for (let i = 0; i < windows.length; i++) {
    const stop = Math.min((i + 1) * hop, frames);
    let power = 0;
    for (const channel of channels) {
      for (let j = i * hop; j < stop; j++) power += channel[j] * channel[j];
    }
    windows[i] = power;
    total += power;
  }
  if (!Number.isFinite(total)) return null;
  if (total <= frames * channels.length * 1e-14) return new Float64Array(0);
  for (let i = 0; i < windows.length; i++) windows[i] = Math.sqrt(windows[i] / total);
  return windows;
}

// Hellinger distance between energy distributions, 0 (same dynamics) to 1
// (no overlap). One silent input counts as 1 and two silent inputs as 0.
function distance(a: Float64Array, b: Float64Array) {
  if (!a.length || !b.length) return a.length === b.length ? 0 : 1;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return Math.min(1, Math.sqrt(sum / 2));
}

export async function reviseBacking(
  reference: Float32Array,
  parts: SongPart[],
  bpm: number,
  render: (parts: SongPart[]) => Promise<Float32Array[]>,
  sampleRate = 44100,
): Promise<Revision> {
  if (!Number.isFinite(bpm) || bpm <= 0 || !Number.isSafeInteger(sampleRate) || sampleRate < 1)
    throw new RangeError('Invalid tempo or sample rate');
  const hop = Math.max(1, Math.round(sampleRate * .05));
  const target = envelope([reference], reference.length, hop);
  if (!target) throw new Error('Invalid reference samples');

  const band = (list: SongPart[]) => list.filter(part => part.id !== 'pad');
  const audio = await render(band(parts));
  const source = audio.length === 2 && envelope(audio, reference.length, hop);
  if (!source) throw new Error('Invalid first backing render');
  const before = distance(target, source);
  const original = (passes: number): Revision => ({
    parts, audio, report: { before, after: before, accepted: false, changedNotes: 0, passes },
  });
  if (!target.length || !source.length || before < .001) return original(1);

  const samplesPerBeat = 60 * sampleRate / bpm;
  let changedNotes = 0;
  const candidate = parts.map(part => {
    if (part.id === 'pad') return part;
    const notes = part.notes.map(note => {
      const start = note.time * samplesPerBeat;
      // Use only the initial 250 ms of long notes. A distant drum hit in a
      // sustained chord should not determine the attack of that chord.
      const end = Math.min(reference.length, start + Math.min(note.duration * samplesPerBeat, 5 * hop));
      if (!(start >= 0 && end > start && note.velocity > 0 && note.velocity <= 1)) return note;
      let wanted = 0, heard = 0;
      for (let i = Math.floor(start / hop); i < Math.ceil(end / hop); i++) {
        const coverage = (Math.min(end, (i + 1) * hop) - Math.max(start, i * hop)) / hop;
        wanted += coverage * target[i] ** 2;
        heard += coverage * source[i] ** 2;
      }
      // Do not amplify missing notes or very quiet tails. Apply only half
      // the estimated change in dB, capped at 16% in either direction.
      if (heard < .0001 / source.length) return note;
      const factor = Math.max(.84, Math.min(1.16, (wanted / heard) ** .25));
      const velocity = Math.min(1, note.velocity * factor);
      if (Math.abs(velocity - note.velocity) < 1 / 127) return note;
      changedNotes++;
      return { ...note, velocity };
    });
    return { ...part, notes };
  });
  if (!changedNotes) return original(1);

  const revised = await render(band(candidate));
  const check = revised.length === 2 && envelope(revised, reference.length, hop);
  if (!check || !check.length) return original(2);
  const after = distance(target, check);
  // Require at least a 1% relative improvement and a .001 absolute reduction.
  if (before - after < Math.max(.001, before * .01)) return original(2);
  return { parts: candidate, audio: revised, report: { before, after, accepted: true, changedNotes, passes: 2 } };
}
