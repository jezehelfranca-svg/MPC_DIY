import { clamp, strikes, type Body, type Insert, type OrbitPatch, type Strike } from './pattern.ts';

// Modal ratios, relative gains and damping. Upper modes ring independently.
const modes: Record<Body, [number[], number[], number[]]> = {
  String: [[1, 2.003, 3.01, 4.02, 6.07], [1, .53, .32, .17, .12], [1, .72, .42, .31, .2]],
  Bell: [[1, 2.01, 2.4, 3.02, 4.17, 5.43], [.82, .39, .62, .25, .22, .12], [1, .88, .79, .47, .29, .16]],
  Bowl: [[1, 1.006, 2.72, 4.94, 8.2], [.83, .47, .36, .19, .085], [1, .94, .82, .6, .41]],
  Membrane: [[1, 1.594, 2.136, 2.296, 2.65], [1, .48, .38, .32, .25], [.6, .29, .19, .11, .07]],
  Plate: [[1, 1.41, 1.95, 2.55, 3.88, 5.62, 7.21], [.53, .65, .47, .34, .26, .21, .19], [1, .9, .67, .51, .36, .34, .26]],
};

function voice(hit: Strike, rate: number) {
  const freq = 440 * 2 ** ((hit.pitch - 69) / 12);
  const [ratios, amplitudes, lengths] = modes[hit.body];
  const attack = Math.max(1, Math.round(hit.attack * rate));
  const partials = ratios.flatMap((ratio, i) => {
    if (ratio * freq >= rate * .47) return [];
    const angle = 2 * Math.PI * freq * ratio / rate;
    const damping = Math.exp(-7 / (hit.decay * lengths[i] * rate));
    return [{ y: 0, prev: -Math.sin(angle) * amplitudes[i], c: 2 * Math.cos(angle), damping, d: damping ** 2 }];
  });
  const pan = (hit.pan + 1) * Math.PI / 4;
  return { partials, age: 0, attack, end: attack + Math.ceil(hit.decay * rate),
    left: .19 * hit.velocity * Math.cos(pan), right: .19 * hit.velocity * Math.sin(pan) };
}

// Stateful stereo processors. Delay buffers are allocated only for time effects.
function processor(kind: Insert['kind'], rate: number, bpm: number) {
  const echo = kind === 'Echo' || kind === 'Ping pong';
  const delay = echo ? .75 * 60 / bpm : kind === 'Room' ? .081 : kind === 'Chorus' ? .025 : kind === 'Flanger' ? .005 : 0;
  const size = Math.ceil(rate * delay) + 2;
  const left = new Float32Array(size), right = new Float32Array(size);
  const low = 1 - Math.exp(-2 * Math.PI * (kind === 'Low pass' ? 1400 : 380) / rate);
  const hz = kind === 'Tremolo' ? bpm / 30 : kind === 'Auto pan' ? bpm / 240 : .37;
  let cursor = 0, l = 0, r = 0, phase = 0;
  function tap(buf: Float32Array, time: number) {
    const x = (cursor + size - time * rate) % size, j = Math.floor(x);
    return buf[j] + (buf[(j + 1) % size] - buf[j]) * (x - j);
  }
  return { kind, run(a: Float32Array, b: Float32Array, mix: number) {
    for (let i = 0; i < a.length; i++) {
      const x = a[i], y = b[i];
      let u = x, v = y;
      switch (kind) {
        case 'Low pass': case 'High pass':
          l += low * (x - l); r += low * (y - r);
          u = kind === 'Low pass' ? l : x - l;
          v = kind === 'Low pass' ? r : y - r;
          break;
        case 'Drive': u = Math.tanh(4 * x) * .65; v = Math.tanh(4 * y) * .65; break;
        case 'Crush': u = Math.round(x * 32) / 32; v = Math.round(y * 32) / 32; break;
        case 'Width': u = 1.4 * x - .4 * y; v = 1.4 * y - .4 * x; break;
        case 'Tremolo': u *= .6 + .4 * Math.cos(phase); v *= .6 + .4 * Math.cos(phase); break;
        case 'Auto pan': u *= .6 + .4 * Math.sin(phase); v *= .6 - .4 * Math.sin(phase); break;
        case 'Room':
          u = .44 * tap(left, .029) + .32 * tap(right, .047) + .24 * tap(left, .073);
          v = .44 * tap(right, .031) + .32 * tap(left, .053) + .24 * tap(right, .079);
          left[cursor] = x + .72 * u; right[cursor] = y + .72 * v;
          break;
        default: {
          const sweep = echo ? 0 : .23 * Math.sin(phase);
          u = tap(kind === 'Ping pong' ? right : left, delay * (echo ? 1 : .73 + sweep));
          v = tap(kind === 'Ping pong' ? left : right, delay * (echo ? 1 : .73 - sweep));
          const feedback = kind === 'Chorus' ? 0 : kind === 'Flanger' ? .52 : .37;
          left[cursor] = x + feedback * u; right[cursor] = y + feedback * v;
        }
      }
      cursor = (cursor + 1) % size;
      phase += 2 * Math.PI * hz / rate;
      a[i] = x + (u - x) * mix; b[i] = y + (v - y) * mix;
    }
  }};
}

export class OrbitRenderer {
  private voices: ReturnType<typeof voice>[] = [];
  private chain: ReturnType<typeof processor>[] = [];
  private rate: number;
  private bpm: number;
  constructor(rate: number, bpm: number) {
    this.rate = rate;
    this.bpm = bpm;
  }

  // Render a half-open interval. Keep oscillator and insert state between blocks.
  block(p: OrbitPatch, first: number, frames: number, events?: Strike[]) {
    const perBeat = 60 * this.rate / this.bpm;
    const hits = events ?? strikes(p, first / perBeat, (first + frames) / perBeat);
    const a = new Float32Array(frames), b = new Float32Array(frames);
    let next = 0;
    for (let i = 0; i < frames; i++) {
      while (next < hits.length && Math.floor(hits[next].beat * perBeat + 1e-7) <= first + i) {
        if (this.voices.length >= 64) this.voices.shift();
        this.voices.push(voice(hits[next++], this.rate));
      }
      for (let j = this.voices.length - 1; j >= 0; j--) {
        const v = this.voices[j];
        const rising = v.age < v.attack;
        let sample = 0;
        for (const m of v.partials) {
          const y = rising ? m.c * m.y - m.prev : m.c * m.damping * m.y - m.d * m.prev;
          m.prev = m.y; m.y = y;
          sample += y;
        }
        if (rising) sample *= v.age / v.attack;
        a[i] += v.left * sample;
        b[i] += v.right * sample;
        if (++v.age >= v.end) this.voices.splice(j, 1);
      }
    }
    this.chain.length = p.rack.length;
    p.rack.forEach(({kind, mix}, i) => {
      if (this.chain[i]?.kind !== kind) this.chain[i] = processor(kind, this.rate, this.bpm);
      this.chain[i].run(a, b, mix);
    });
    for (let i = 0; i < frames; i++) {
      a[i] = Math.tanh(a[i]); b[i] = Math.tanh(b[i]);
    }
    return [a, b] as const;
  }
}

export async function renderLoop(p: OrbitPatch, bpm: number, rate: number, cancelled: () => boolean,
  events?: (from: number, to: number) => Strike[], preRoll = true) {
  const frames = Math.round(rate * 240 * p.bars / bpm);
  const audio = [new Float32Array(frames), new Float32Array(frames)];
  const engine = new OrbitRenderer(rate, bpm);
  // A short pre-roll of the same phrase carries ringing notes over the seam.
  const warm = Math.min(frames, rate * 4);
  let peak = 0, lastYield = performance.now();
  for (const start of preRoll ? [frames - warm, 0] : [0]) {
    for (let i = start; i < frames; i += 4096) {
      if (cancelled()) return null;
      const size = Math.min(4096, frames - i);
      const perBeat = rate * 60 / bpm;
      const block = engine.block(p, i, size, events?.(i / perBeat, (i + size) / perBeat));
      for (let c = 0; c < 2; c++) audio[c].set(block[c], i);
      if (performance.now() - lastYield > 12) {
        await new Promise(resolve => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
    }
  }
  for (const channel of audio) {
    for (let i = 0; i < frames; i++) {
      channel[i] *= clamp(Math.min(i, frames - 1 - i) / (rate * .002));
      peak = Math.max(peak, Math.abs(channel[i]));
    }
  }
  return peak > 1e-6 ? audio : null;
}
