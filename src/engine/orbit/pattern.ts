export const bodies = ['String', 'Bell', 'Bowl', 'Membrane', 'Plate'] as const;
export const effects = ['Echo', 'Ping pong', 'Room', 'Chorus', 'Flanger', 'Drive', 'Crush', 'Low pass', 'High pass', 'Tremolo', 'Auto pan', 'Width'] as const;
export const targets = ['Off', 'String position', 'Pitch', 'Pan', 'Decay', 'String level', 'Plucker phase', 'Attack', 'Strength'] as const;
export const periods = [1, 2, 4, 8, 16, 32];
export const speeds = [-4, -3, -2, -1.5, -1, -0.75, -0.5, -0.25, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
export const lengths = [1, 2, 4, 8];
export type Body = typeof bodies[number];
export type Insert = { kind: typeof effects[number]; mix: number };
export type Wire = { enabled: boolean; position: number; pitch: number; pan: number; decay: number; level: number; body: Body };
export type Pick = { enabled: boolean; phase: number; speed: number; attack: number; strength: number };
export type Curve = { target: typeof targets[number]; index: number; depth: number; beats: number; points: number[] };
export type OrbitPatch = { strings: Wire[]; picks: Pick[]; curves: Curve[]; rack: Insert[]; bars: number };
export type Strike = { beat: number; wire: number; pick: number; pitch: number; body: Body; decay: number; pan: number; velocity: number; attack: number };

export const clamp = (v: number, min = 0, max = 1) => Math.max(min, Math.min(max, v));
export const wrap = (n: number) => n - Math.floor(n);
export function noteName(n: number) {
  return 'C C♯ D D♯ E F F♯ G G♯ A A♯ B'.split(' ')[n % 12] + (Math.floor(n / 12) - 1);
}

export const presets = ['Copper rain', 'Glass tide', 'Skin & steel', 'First string'] as const;
export function makeOrbit(preset: typeof presets[number] = presets[0]): OrbitPatch {
  const glass = preset === 'Glass tide', drum = preset === 'Skin & steel', single = preset === 'First string';
  const notes = drum ? [36, 48, 43, 50, 60, 55, 62, 67] : [50, 57, 62, 64, 66, 69, 73, 76];
  const strings = notes.map((pitch, i): Wire => ({
    enabled: i < (single ? 1 : glass ? 8 : 6), pitch, position: i / 8,
    body: glass ? (i % 2 ? 'Bell' : 'Bowl') : drum ? (i % 3 ? 'Membrane' : 'Plate') : i % 3 === 2 ? 'Bell' : 'String',
    pan: i === 0 ? 0 : (i % 2 ? 1 : -1) * i / 11, decay: glass ? 5.5 : drum ? 0.38 : 1.45, level: 0.8,
  }));
  const picks = [1, -0.75, 1.5, -2, 0.25, -1, 3, 0.5].map((speed, i) => ({
    enabled: i < (single ? 1 : drum ? 3 : 2), speed: glass ? [0.5, -0.25][i] ?? speed : speed,
    phase: i / 16, attack: glass ? 0.12 : 0.003, strength: i === 0 ? 0.9 : 0.58,
  }));
  const curves = Array.from({length: 6}, (_, i): Curve => ({
    target: !single && i === 0 ? 'String position' : 'Off', index: i + 1, depth: 0.28, beats: 8,
    points: [0, 0.7, 1, 0.7, 0, -0.7, -1, -0.7],
  }));
  return { strings, picks, curves, bars: 4, rack: single ? [] : [{ kind: glass ? 'Chorus' : 'Ping pong', mix: 0.23 }] };
}

export function randomize(p: OrbitPatch, wild: boolean, random = Math.random): OrbitPatch {
  const choose = <T,>(choices: readonly T[]) => choices[Math.floor(random() * choices.length)];
  const near = (v: number, d: number) => v + (random() * 2 - 1) * d;
  return {
    ...p,
    strings: p.strings.map((s, i) => ({
      ...s, position: wild ? random() : wrap(near(s.position, 0.035)),
      pan: clamp(near(s.pan, wild ? 1 : 0.2), -1, 1), decay: clamp(s.decay * near(1, 0.35), 0.1, 8),
      ...(wild ? { enabled: i === 0 || random() > 0.23, pitch: choose([38, 45, 50, 53, 55, 57, 60, 62, 65, 69, 72, 74]), body: choose(bodies) } : {}),
    })),
    picks: p.picks.map((k, i) => ({
      ...k, phase: wild ? random() : wrap(near(k.phase, 0.04)), strength: clamp(near(k.strength, 0.16), 0.1, 1),
      ...(wild ? { enabled: i === 0 || random() > 0.7, speed: choose(speeds), attack: random() ** 3 * 0.22 } : {}),
    })),
  };
}

// Rebuild only known fields. Project files can be from an older release or edited by hand.
export function readOrbit(input: unknown): OrbitPatch {
  const base = makeOrbit();
  const obj = (v: unknown): Record<string, unknown> => v && typeof v === 'object' ? v as Record<string, unknown> : {};
  const arr = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
  const num = (v: unknown, fallback: number, min = 0, max = 1) =>
    typeof v === 'number' && Number.isFinite(v) ? clamp(v, min, max) : fallback;
  const choice = <T,>(v: unknown, list: readonly T[], fallback: T) => list.includes(v as T) ? v as T : fallback;
  const raw = obj(input);
  return {
    bars: choice(raw.bars, lengths, base.bars),
    strings: base.strings.map((s, i) => {
      const r = obj(arr(raw.strings)[i]);
      return { enabled: typeof r.enabled === 'boolean' ? r.enabled : s.enabled, position: num(r.position, s.position),
        pitch: Math.round(num(r.pitch, s.pitch, 24, 96)), body: choice(r.body, bodies, s.body),
        pan: num(r.pan, s.pan, -1, 1), decay: num(r.decay, s.decay, 0.1, 8), level: num(r.level, s.level) };
    }),
    picks: base.picks.map((k, i) => {
      const r = obj(arr(raw.picks)[i]);
      return { enabled: typeof r.enabled === 'boolean' ? r.enabled : k.enabled, phase: num(r.phase, k.phase),
        speed: choice(r.speed, speeds, k.speed), attack: num(r.attack, k.attack, 0.001, 0.4), strength: num(r.strength, k.strength) };
    }),
    curves: base.curves.map((c, i) => {
      const r = obj(arr(raw.curves)[i]);
      return { target: choice(r.target, targets, c.target), index: Math.round(num(r.index, c.index, 0, 7)),
        depth: num(r.depth, c.depth, -1, 1), beats: choice(r.beats, periods, c.beats),
        points: c.points.map((v, j) => num(arr(r.points)[j], v, -1, 1)) };
    }),
    rack: Array.isArray(raw.rack) ? raw.rack.slice(0, 10).map(v => ({
      kind: choice(obj(v).kind, effects, 'Echo'), mix: num(obj(v).mix, 0.2),
    })) : base.rack,
  };
}

function mod(p: OrbitPatch, target: Curve['target'], i: number, beat: number) {
  let value = 0;
  for (const c of p.curves) {
    if (c.target !== target || c.index !== i) continue;
    const x = wrap(beat / c.beats) * 8, j = Math.floor(x);
    value += c.depth * (c.points[j] + (x - j) * (c.points[(j + 1) % 8] - c.points[j]));
  }
  return value;
}
export const wireTurn = (p: OrbitPatch, i: number, beat: number) =>
  p.strings[i].position + mod(p, 'String position', i, beat) / 4;
export const pickTurn = (p: OrbitPatch, i: number, beat: number) =>
  p.picks[i].phase + beat * p.picks[i].speed / 4 + mod(p, 'Plucker phase', i, beat) / 4;

// Every curve is linear between eighth-beat boundaries. Intersect unwrapped
// relative angles with integers, including the left edge and excluding the right.
export function strikes(p: OrbitPatch, from: number, to: number): Strike[] {
  const hits: Strike[] = [];
  for (let a = from; a < to;) {
    const b = Math.min(to, (Math.floor(a * 8) + 1) / 8);
    p.picks.forEach((k, pick) => {
      if (!k.enabled) return;
      const start = pickTurn(p, pick, a), end = pickTurn(p, pick, b);
      p.strings.forEach((s, wire) => {
        if (!s.enabled) return;
        const u = start - wireTurn(p, wire, a), v = end - wireTurn(p, wire, b);
        if (Math.abs(u - v) < 1e-12) return;
        const dir = Math.sign(v - u);
        for (let n = Math.ceil(dir * u - 1e-10); n < dir * v - 1e-10; n++) {
          const beat = a + (b - a) * clamp((dir * n - u) / (v - u));
          const velocity = clamp(s.level + mod(p, 'String level', wire, beat)) * clamp(k.strength + mod(p, 'Strength', pick, beat));
          if (!velocity) continue;
          hits.push({ beat, wire, pick, body: s.body, velocity,
            pitch: Math.round(clamp(s.pitch + 12 * mod(p, 'Pitch', wire, beat), 24, 96)),
            decay: clamp(s.decay * 2 ** (2 * mod(p, 'Decay', wire, beat)), 0.1, 8),
            pan: clamp(s.pan + mod(p, 'Pan', wire, beat), -1, 1),
            attack: clamp(k.attack + 0.4 * mod(p, 'Attack', pick, beat), 0.001, 0.4) });
        }
      });
    });
    a = b;
  }
  return hits.sort((l, r) => l.beat - r.beat);
}
