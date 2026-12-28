import type { TimelineSession } from '../timeline/model';
import { addAudioTrack, appendAudioTakeToTrack, computeWaveformPeaks } from '../timeline/audioTracks';
import { TICKS_PER_BAR, TICKS_PER_QUARTER } from '../flow/model';
import type { Phrase } from './layers';

// Rebuild Song writes one muted, sustained MIDI triad per detected span.
// Use that part only. The audio stems and melody fills never become chord input.
export function rebuildPhrase(session: TimelineSession | null, bar: number, bars: number): Phrase | null {
  if (session?.id !== 'rebuild' || session.tempoMap?.length || session.timeSignatures?.length ||
      !session.tracks.some(t => t.id === 'pad' && t.kind === 'chords')) return null;
  const first = (bar - 1) * TICKS_PER_BAR, last = first + bars * TICKS_PER_BAR;
  const notes = session.clips.flatMap(c => {
    if (c.trackId !== 'pad' || c.muted || c.clipType !== 'midi' || c.loop) return [];
    return c.notes.flatMap(n => {
      const start = c.startTick + n.startTick - c.sourceOffsetTicks;
      const a = Math.max(first, start, c.startTick);
      const b = Math.min(last, start + n.durationTicks, c.startTick + c.lengthTicks, session.totalTicks);
      return b > a ? [{a, b, midi:n.midi}] : [];
    });
  });
  const edges = [...new Set([first, last, ...notes.flatMap(n => [n.a, n.b])])].sort((a,b) => a-b);
  const voiced: number[][] = [], beats: number[] = [];
  edges.slice(1).forEach((end, i) => {
    const start = edges[i];
    voiced.push([...new Set(notes.filter(n => n.a <= start && n.b > start).map(n => n.midi))].sort((a,b) => a-b));
    beats.push((end - start) / TICKS_PER_QUARTER);
  });
  // Track mute controls the mix. Clip mute removes material from the source line.
  const lines: NonNullable<Phrase['lines']> = {};
  for (const [trackId, pattern] of [['guitar','songLead'],['bass','songBass']] as const) {
    if (!session.tracks.some(t => t.id===trackId)) continue;
    lines[pattern] = session.clips.flatMap(c => {
      if (c.trackId!==trackId || c.muted || c.clipType!=='midi' || c.loop) return [];
      return c.notes.flatMap(n => {
        const onset = c.startTick + n.startTick - c.sourceOffsetTicks;
        const a = Math.max(first, c.startTick, onset);
        const b = Math.min(last, session.totalTicks, c.startTick+c.lengthTicks, onset+n.durationTicks);
        return b > a ? [{ midi:n.midi, velocity:n.velocity, time:(a-first)/TICKS_PER_QUARTER,
          duration:(b-a)/TICKS_PER_QUARTER }] : [];
      });
    }).sort((a,b)=>a.time-b.time);
  }
  return {voiced, beats, bpm:session.bpm, lines};
}

export function addLayerBacking(session: TimelineSession, bar: number, channels: Float32Array[], rate: number, audioAssetId: string) {
  const startTick = (bar - 1) * TICKS_PER_BAR;
  const durationSec = channels[0].length / rate;
  const lengthTicks = Math.min(session.totalTicks - startTick, Math.round(durationSec * session.bpm * TICKS_PER_QUARTER / 60));
  if (session.id !== 'rebuild' || startTick < 0 || lengthTicks < TICKS_PER_QUARTER) throw Error('Outside the song');
  const added = addAudioTrack(session, {name: 'Harmony layers · bar ' + bar, latencyOffsetMs: 0});
  Object.assign(added.track, {armed: false, reverbSend: 0, delaySend: 0, gain: .7});
  const next = appendAudioTakeToTrack(added.session, added.track.id, {
    name: added.track.name, startTick, lengthTicks, durationSec, audioAssetId, sampleRate: rate,
    latencyCompMs: 0, channels: channels.length, waveformPeaks: computeWaveformPeaks(channels),
  }).session;
  return {...next, totalTicks:session.totalTicks};
}
