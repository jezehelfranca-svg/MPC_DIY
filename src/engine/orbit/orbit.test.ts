import test from 'node:test';
import assert from 'node:assert/strict';
import { makeOrbit, randomize, readOrbit, strikes, effects, presets, bodies } from './pattern.ts';
import { orbitMidi } from './midi.ts';
import { OrbitRenderer, renderLoop } from './sound.ts';
import { playOrbit } from './player.ts';

test('half-open crossings, reverse rotation and coincident strikes', () => {
  const p = makeOrbit('First string');
  assert.deepEqual(strikes(p, 0, 8).map(e => e.beat), [0, 4]);
  p.strings[0].position = .25;
  p.picks[1] = {...p.picks[0], speed: -1};
  assert.deepEqual(strikes(p, 0, 4).map(e => e.beat), [1, 3]);
  p.picks[1].phase = .5;
  assert.equal(strikes(p, 1, 2).length, 2);
  assert.equal(strikes(p, 0, 1).length, 0);
});

test('eight pickers can hit all eight strings in one turn', () => {
  const p = makeOrbit();
  p.curves.forEach(c => c.target = 'Off');
  p.picks.forEach(k => { k.enabled = true; k.speed = 1; });
  p.strings.forEach(s => s.enabled = true);
  assert.equal(strikes(p, 0, 4).length, 64);
});

test('curve modulation moves a collision and samples pitch at impact', () => {
  const p = makeOrbit('First string');
  p.strings[0].position = .25;
  Object.assign(p.curves[0], { target: 'String position', index: 0, depth: .5, points: Array(8).fill(1) });
  Object.assign(p.curves[1], { target: 'Pitch', index: 0, depth: 1, points: Array(8).fill(.5) });
  const [hit] = strikes(p, 0, 4);
  assert.equal(hit.beat, 1.5);
  assert.equal(hit.pitch, 56);
  p.picks[0].enabled = false;
  assert.deepEqual(strikes(p, 0, 4), []);
  assert.equal(orbitMidi(p, 120), null);
});

test('fractional boundaries do not change events or audio', () => {
  const p = makeOrbit('Skin & steel');
  const split = 2.037;
  const all = strikes(p, 0, 8);
  const parts = [...strikes(p, 0, split), ...strikes(p, split, 8)];
  assert.deepEqual(parts.map(h => h.beat.toFixed(9)), all.map(h => h.beat.toFixed(9)));
  const a = new OrbitRenderer(12000, 131), b = new OrbitRenderer(12000, 131);
  const full = a.block(p, 0, 32000);
  const first = b.block(p, 0, 16001), second = b.block(p, 16001, 15999);
  for (const i of [0, 1]) {
    assert.deepEqual(full[i].slice(0, 16001), first[i]);
    assert.deepEqual(full[i].slice(16001), second[i]);
  }
});

test('loaded patches preserve presets and constrain malformed input', () => {
  for (const preset of presets) {
    const p = makeOrbit(preset);
    assert.deepEqual(readOrbit(JSON.parse(JSON.stringify(p))), p);
    for (const wild of [true, false]) {
      const next = randomize(p, wild, () => .35);
      assert.deepEqual(readOrbit(next), next);
      if (!wild) assert.deepEqual(next.strings.map(s => s.pitch), p.strings.map(s => s.pitch));
    }
  }
  const p = readOrbit({strings:[{pitch: 200, body: 'x'}], picks:[{speed: Infinity}], curves:[{index: -4}], rack: Array(14).fill(null), bars: -1});
  assert.equal(p.strings[0].pitch, 96);
  assert.equal(p.strings[0].body, 'String');
  assert.equal(p.picks[0].speed, 1);
  assert.equal(p.curves[0].index, 0);
  assert.equal(p.rack.length, 10);
  assert.equal(p.bars, 4);
});

test('all five resonators produce distinct bounded tones with controllable pan', () => {
  const p = makeOrbit('First string');
  p.strings[0].pan = -1;
  const levels = bodies.map(body => {
    p.strings[0].body = body;
    const [l, r] = new OrbitRenderer(44100, 120).block(p, 0, 4096);
    assert.ok(l.every(v => Number.isFinite(v) && Math.abs(v) <= 1));
    assert.ok(r.every(v => v === 0));
    return l.reduce((sum, x) => sum + x * x, 0);
  });
  assert.ok(levels.every(v => v > 0));
  assert.equal(new Set(levels).size, 5);
});

test('every insert processes audio and mix zero is transparent', () => {
  const p = makeOrbit('First string');
  p.strings[0].pan = -.4;
  const dry = new OrbitRenderer(12000, 120).block(p, 0, 9600);
  for (const kind of effects) {
    p.rack = [{kind, mix: 0}];
    assert.deepEqual(new OrbitRenderer(12000, 120).block(p, 0, 9600), dry);
    p.rack[0].mix = .5;
    const wet = new OrbitRenderer(12000, 120).block(p, 0, 9600);
    assert.ok(wet.every(c => c.every(Number.isFinite)));
    assert.notDeepEqual(wet, dry);
  }
});

test('bounce has exactly the requested duration, silent edges, and cancellation', async () => {
  const p = makeOrbit();
  p.bars = 1;
  const pcm = await renderLoop(p, 125, 16000, () => false);
  assert.ok(pcm);
  for (const channel of pcm) {
    assert.equal(channel.length, 30720);
    assert.ok(channel[0] === 0 && channel.at(-1) === 0);
    assert.ok(channel.some(v => Math.abs(v) > .01));
  }
  assert.equal(await renderLoop(p, 125, 16000, () => true), null);
  p.strings.forEach(s => s.enabled = false);
  assert.equal(await renderLoop(p, 125, 16000, () => false), null);
});

test('MIDI type 1 has a conductor and one track per sounding wire at 480 PPQ', () => {
  const bytes = orbitMidi(makeOrbit(), 120);
  assert.ok(bytes);
  assert.equal(Buffer.from(bytes.slice(0, 4)).toString(), 'MThd');
  assert.deepEqual([...bytes.slice(8, 14)], [0, 1, 0, 7, 1, 224]);
  assert.equal(Buffer.from(bytes).toString('latin1').split('MTrk').length - 1, 7);
});

test('live player schedules contiguous buffers and stop disconnects queued playback', () => {
  const starts: number[] = [];
  let stops = 0, disconnected = false;
  const bus = { context: { currentTime: 1, sampleRate: 44100,
    createGain: () => ({ connect() {}, disconnect() { disconnected = true; } }),
    createBuffer: () => ({ getChannelData: () => new Float32Array(2048) }),
    createBufferSource: () => ({ connect() {}, disconnect() {}, start(t: number) { starts.push(t); }, stop() { stops++; } }),
  } };
  const player = playOrbit(bus as unknown as AudioNode, () => makeOrbit(), 120, () => assert.fail());
  player.stop();
  assert.ok(starts.length >= 2);
  assert.ok(Math.abs(starts[1] - starts[0] - 2048 / 44100) < 1e-9);
  assert.ok(disconnected);
  assert.equal(stops, starts.length);
});
