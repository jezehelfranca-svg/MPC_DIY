import { writeMidiFile, type MidiTrackSpec } from '../harmony/midiFile.ts';
import { strikes, type OrbitPatch } from './pattern.ts';

export function orbitMidi(p: OrbitPatch, bpm: number) {
  const ppq = 480, endTick = p.bars * 4 * ppq;
  const tracks: MidiTrackSpec[] = [];
  const hits = strikes(p, 0, 4 * p.bars);
  p.strings.forEach((s, channel) => {
    if (!s.enabled) return;
    const track: MidiTrackSpec = { channel, name: 'String ' + (channel + 1) + ' · ' + s.body,
      program: { String: 45, Bell: 14, Bowl: 11, Plate: 10, Membrane: 115 }[s.body], notes: [] };
    const previous = new Map<number, MidiTrackSpec['notes'][number]>();
    for (const h of hits) {
      if (h.wire !== channel) continue;
      const tick = Math.min(endTick - 1, Math.round(h.beat * ppq));
      const time = tick / ppq, prior = previous.get(h.pitch);
      if (prior?.time === time) {
        prior.velocity = Math.max(prior.velocity, h.velocity);
        continue;
      }
      if (prior) prior.duration = Math.min(prior.duration, time - prior.time);
      const duration = Math.min((endTick - tick) / ppq, h.decay * bpm / 120);
      const note = { time, duration, velocity: h.velocity, midi: h.pitch };
      track.notes.push(note);
      previous.set(h.pitch, note);
    }
    if (track.notes.length) tracks.push(track);
  });
  return tracks.length ? writeMidiFile({ tracks, bpm, ppq, endTick }) : null;
}
