import type { OrbitPatch } from './pattern.ts';
import { OrbitRenderer } from './sound.ts';

export function playOrbit(bus: AudioNode, patch: () => OrbitPatch, bpm: number, onError: () => void) {
  const ctx = bus.context;
  const rate = ctx.sampleRate;
  const renderer = new OrbitRenderer(rate, bpm);
  const output = ctx.createGain();
  const sources = new Set<AudioBufferSourceNode>();
  output.connect(bus);
  let origin = ctx.currentTime + .045, frame = 0, stopped = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  function stop() {
    stopped = true;
    clearInterval(timer);
    output.disconnect();
    for (const source of sources) {
      source.stop();
      source.disconnect();
    }
    sources.clear();
  }
  function schedule() {
    if (stopped) return;
    try {
      // Rebase after a suspended tab. Never catch up by firing stale buffers.
      if (origin + frame / rate < ctx.currentTime) origin = ctx.currentTime + .025 - frame / rate;
      const horizon = ctx.currentTime + .11;
      while (origin + frame / rate < horizon) {
        const samples = renderer.block(patch(), frame, 2048);
        const buffer = ctx.createBuffer(2, 2048, rate);
        samples.forEach((s, i) => buffer.getChannelData(i).set(s));
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(output);
        source.onended = () => { sources.delete(source); source.disconnect(); };
        sources.add(source);
        source.start(origin + frame / rate);
        frame += 2048;
      }
    } catch {
      stop();
      onError();
    }
  }
  timer = setInterval(schedule, 25);
  schedule();
  return { stop, beat: () => Math.max(0, ctx.currentTime - origin) * bpm / 60 };
}
