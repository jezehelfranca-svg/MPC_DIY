import { isMelodicInstrument, playNote, type Voice } from '../harmony/instruments';
import { layerWindow, type LayerScore } from './layers';
import { clamp, type OrbitPatch } from './pattern';
import type { LayerPlayback } from './player';
import { renderLoop } from './sound';

export function layerPlayback(getScore: () => LayerScore): LayerPlayback {
  let voices: Voice[] = [];
  const buses = new Map<number, {gain: GainNode; pan: StereoPannerNode}>();
  return {
    schedule(output, origin, from, to) {
      const score = getScore(), ctx = output.context;
      const events = layerWindow(score, from, to);
      voices = voices.filter(v => v.endTime > ctx.currentTime);
      for (const [index, bus] of buses) {
        const track = score.tracks.find(t => t.index === index && !t.hits.length);
        bus.gain.gain.value = track?.level ?? 0;
        bus.pan.pan.value = track?.pan ?? 0;
      }
      for (const {note, track, beat} of events.native) {
        if (!isMelodicInstrument(track.sound)) continue;
        let bus = buses.get(track.index);
        if (!bus) {
          bus = {gain: ctx.createGain(), pan: ctx.createStereoPanner()};
          bus.gain.gain.value = track.level;
          bus.pan.pan.value = track.pan;
          bus.gain.connect(bus.pan).connect(output);
          buses.set(track.index, bus);
        }
        voices.push(playNote(ctx, bus.gain, track.sound, note.midi, origin + beat * 60 / score.bpm,
          note.duration * 60 / score.bpm, note.velocity));
      }
      return events.hits;
    },
    stop() {
      for (const v of voices) v.stop();
      for (const bus of buses.values()) bus.pan.disconnect();
      voices = [];
      buses.clear();
    },
  };
}

export async function renderLayers(p: OrbitPatch, score: LayerScore, cancelled: () => boolean, song: boolean) {
  const rate = 44100;
  const frames = Math.round(rate * 240 * p.bars / score.bpm);
  if (!score.tracks.length || cancelled()) return null;
  const modal = score.tracks.some(t => t.hits.length)
    ? await renderLoop(p, score.bpm, rate, cancelled, (a, b) => layerWindow(score, a, b).hits, !song) : null;
  if (cancelled()) return null;
  const result = modal ?? [new Float32Array(frames), new Float32Array(frames)];
  if (score.tracks.some(t => !t.hits.length)) {
    const ctx = new OfflineAudioContext(2, frames, rate);
    const playback = layerPlayback(() => score);
    playback.schedule(ctx.destination, 0, 0, p.bars * 4);
    const native = await ctx.startRendering();
    if (cancelled()) return null;
    for (let c = 0; c < 2; c++) {
      const data = native.getChannelData(c);
      for (let i = 0; i < frames; i++) result[c][i] += data[i] * clamp(Math.min(i, frames-1-i) / (rate * .002));
    }
  }
  let peak = 0;
  for (const channel of result) for (const v of channel) peak = Math.max(peak, Math.abs(v));
  if (!Number.isFinite(peak) || peak < 1e-6) return null;
  if (peak > .97) for (const ch of result) for (let i = 0; i < frames; i++) ch[i] *= .97 / peak;
  return result;
}
