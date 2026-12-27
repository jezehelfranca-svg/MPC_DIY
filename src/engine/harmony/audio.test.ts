import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PROGRAMS, encodeVlq, writeMidiFile } from './midiFile';
import { collectDueNotes, LoopScheduler, type SchedulerPart } from './scheduler';
import { INSTRUMENTS, playNote } from './instruments';
import { DRUM_MIDI } from './drums';
import { PRESET_PATCHES, sanitizePatch } from '../patchDesigner';
import type { NoteEvent } from './types';

test('encodeVlq known values', () => {
  assert.deepEqual(encodeVlq(0), [0x00]);
  assert.deepEqual(encodeVlq(127), [0x7f]);
  assert.deepEqual(encodeVlq(128), [0x81, 0x00]);
  assert.deepEqual(encodeVlq(0x3fff), [0xff, 0x7f]);
  assert.deepEqual(encodeVlq(0x200000), [0x81, 0x80, 0x80, 0x00]);
});

test('writeMidiFile structure', () => {
  const notes: NoteEvent[] = [{ midi: 60, time: 1, duration: 0.5, velocity: 1 }];
  const bytes = writeMidiFile({
    bpm: 120,
    tracks: [{ name: 'Chords', channel: 0, program: 4, notes }],
  });
  const str = (o: number, n: number) => String.fromCharCode(...bytes.slice(o, o + n));
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(str(0, 4), 'MThd');
  assert.equal(dv.getUint32(4), 6);
  assert.equal(dv.getUint16(8), 1);
  assert.equal(dv.getUint16(10), 2);
  assert.equal(dv.getUint16(12), 480);
  let off = 14;
  let chunks = 0;
  while (off < bytes.length) {
    assert.equal(str(off, 4), 'MTrk');
    off += 8 + dv.getUint32(off + 4);
    chunks++;
  }
  assert.equal(off, bytes.length);
  assert.equal(chunks, 2);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  assert.ok(hex.includes('ff510307a120'));
  // delta 480 (0x83 0x60) note on, then delta 240 (0x81 0x70) note off
  assert.ok(hex.includes('836090' + '3c7f' + '817080' + '3c00'));
});

test('collectDueNotes across loop boundary', () => {
  const notes: NoteEvent[] = [
    { midi: 60, time: 0, duration: 1, velocity: 1 },
    { midi: 62, time: 3.95, duration: 0.05, velocity: 1 },
  ];
  const due = collectDueNotes(notes, 4, 3.9, 4.2);
  assert.deepEqual(
    due.map((d) => [d.note.midi, +d.absBeat.toFixed(3)]),
    [[62, 3.95], [60, 4]],
  );
});

test('collectDueNotes has no duplicates across consecutive windows', () => {
  const notes: NoteEvent[] = [
    { midi: 60, time: 0, duration: 1, velocity: 1 },
    { midi: 64, time: 1.5, duration: 1, velocity: 1 },
    { midi: 67, time: 3.95, duration: 1, velocity: 1 },
  ];
  const seen: number[] = [];
  let from = 0;
  for (let i = 0; i < 200; i++) {
    const to = from + 0.17;
    for (const d of collectDueNotes(notes, 4, from, to)) seen.push(d.absBeat);
    from = to;
  }
  assert.equal(new Set(seen.map((x) => x.toFixed(6))).size, seen.length);
  assert.equal(seen.length, 3 * Math.floor((200 * 0.17) / 4) + seen.filter((x) => x >= Math.floor((200 * 0.17) / 4) * 4).length);
});

const CLASSIC_IDS = ['bell', 'keys', 'pad', 'pluck', 'stab', 'subBass'];
const EDM_IDS = [
  'acidParty',
  'aliveMau5',
  'angryMan',
  'asperasHelix',
  'blackAshes',
  'brassCarnival',
  'brazilianFlow',
  'brokenBits',
  'catchMe',
  'chasingCar',
  'coinSweeper',
  'electronight',
];

const DRUM_IDS = [
  'kitAcoustic',
  'kitAfroPerc',
  'kitBoomBap',
  'kitDnbBreak',
  'kitElectro',
  'kitHouse',
  'kitJazzBrush',
  'kitLofi',
  'kitMpc808',
  'kitSynthwave',
  'kitTechno',
  'kitTrapSub',
];

test('INSTRUMENTS includes 6 classic + 12 EDM + 12 drum kits + Sound Design Library with unique ids', () => {
  const ids = INSTRUMENTS.map((i) => i.id);
  assert.ok(ids.length > 1500, `expected >1500 instruments, got ${ids.length}`);
  assert.equal(new Set(ids).size, ids.length);
  const inGroup = (group: string) => INSTRUMENTS.filter((i) => i.group === group).map((i) => i.id).sort();
  assert.deepEqual(inGroup('classic'), CLASSIC_IDS);
  assert.deepEqual(inGroup('edm'), EDM_IDS);
  assert.deepEqual(inGroup('drums'), DRUM_IDS);
  const catalogEntries = INSTRUMENTS.filter(
    (i) => i.group !== 'classic' && i.group !== 'edm' && i.group !== 'drums',
  );
  assert.ok(catalogEntries.length > 1500);
  assert.ok(catalogEntries.every((i) => i.id.startsWith('sd:')));
});

test('every EDM instrument matches a PRESET_PATCHES entry', () => {
  for (const ins of INSTRUMENTS.filter((i) => i.group === 'edm')) {
    const patch = PRESET_PATCHES[ins.id];
    assert.ok(patch, `missing patch for ${ins.id}`);
    assert.equal(ins.name, patch.name);
    assert.equal(ins.description, patch.description);
    // Playback sanitizes patches; a preset must not be altered by that.
    assert.deepEqual(sanitizePatch(patch), patch);
  }
});

/** Minimal Web Audio stand-in that records the nodes playNote creates. */
function fakeContext() {
  const param = () => ({
    value: 0,
    setValueAtTime(v: number, t: number) {
      assert.ok(Number.isFinite(v) && Number.isFinite(t));
    },
    linearRampToValueAtTime(v: number, t: number) {
      assert.ok(Number.isFinite(v) && Number.isFinite(t));
    },
    exponentialRampToValueAtTime(v: number, t: number) {
      assert.ok(v > 0 && Number.isFinite(t));
    },
    setTargetAtTime() {},
    cancelScheduledValues() {},
  });
  let disconnected = 0;
  let created = 0;
  const node = () => {
    created++;
    return {
      connect: <T>(to: T) => to,
      disconnect() {
        disconnected++;
      },
    };
  };
  const oscillators: { type: string; detune: { value: number } }[] = [];
  const sources: { started: number | null; stopped: number | null; onended: (() => void) | null }[] = [];
  const source = () => {
    const s = {
      ...node(),
      started: null as number | null,
      stopped: null as number | null,
      onended: null as (() => void) | null,
      start(t: number) {
        s.started = t;
      },
      stop(t: number) {
        s.stopped = t;
      },
    };
    sources.push(s);
    return s;
  };
  let shapers = 0;
  let buffers = 0;
  const ctx = {
    currentTime: 0,
    sampleRate: 8000,
    createBuffer: (_channels: number, length: number) => {
      buffers++;
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    },
    createBufferSource: () => Object.assign(source(), { buffer: null, loop: false }),
    createGain: () => ({ ...node(), gain: param() }),
    createBiquadFilter: () => ({ ...node(), type: '', frequency: param(), Q: param() }),
    createWaveShaper: () => {
      shapers++;
      return { ...node(), curve: null, oversample: 'none' };
    },
    createOscillator: () => {
      const o = Object.assign(source(), { type: '', frequency: param(), detune: param() });
      oscillators.push(o);
      return o;
    },
  };
  return {
    ctx: ctx as unknown as BaseAudioContext,
    oscillators,
    sources,
    shaperCount: () => shapers,
    bufferCount: () => buffers,
    nodeCounts: () => ({ created, disconnected }),
  };
}

test('playNote renders every pitched instrument', () => {
  for (const ins of INSTRUMENTS.filter((i) => i.group !== 'drums')) {
    const { ctx } = fakeContext();
    const voice = playNote(ctx, ctx.createGain(), ins.id, 60, 1, 0.5, 0.8);
    assert.ok(voice.endTime > 1.5, ins.id);
    voice.stop(1.1);
    assert.ok(voice.endTime < 1.2, ins.id);
  }
});

test('playNote maps EDM patch oscillators, distortion and release', () => {
  for (const ins of INSTRUMENTS.filter((i) => i.group === 'edm')) {
    const patch = PRESET_PATCHES[ins.id];
    const { ctx, oscillators, shaperCount } = fakeContext();
    const voice = playNote(ctx, ctx.createGain(), ins.id, 60, 0, 3, 1);
    const fat = patch.oscillator.type.startsWith('fat');
    const { spread } = patch.oscillator;
    assert.deepEqual(oscillators.map((o) => o.detune.value), fat ? [-spread, 0, spread] : [0], ins.id);
    assert.ok(oscillators.every((o) => o.type === patch.oscillator.type.replace('fat', '')), ins.id);
    assert.equal(shaperCount(), patch.effects.distortion > 0.01 ? 1 : 0, ins.id);
    assert.ok(Math.abs(voice.endTime - (3 + patch.envelope.release + 0.02)) < 1e-9, ins.id);
  }
});

test('playNote renders every drum hit on every kit and frees its nodes', () => {
  for (const ins of INSTRUMENTS.filter((i) => i.group === 'drums')) {
    for (const [hit, midi] of Object.entries(DRUM_MIDI)) {
      const label = `${ins.id}/${hit}`;
      const { ctx, sources, nodeCounts } = fakeContext();
      const destination = ctx.createGain();
      const voice = playNote(ctx, destination, ins.id, midi, 1, 0.125, 0.8);
      assert.ok(sources.length > 0, label);
      assert.ok(sources.every((s) => s.started === 1 && s.stopped === voice.endTime), label);
      assert.ok(voice.endTime > 1 && voice.endTime < 2, label);
      sources[0].onended?.();
      // Everything except the caller's destination node is disconnected.
      const { created, disconnected } = nodeCounts();
      assert.equal(disconnected, created - 1, label);
      voice.stop(1.005);
      assert.ok(voice.endTime <= 1.035 + 1e-9, label);
      assert.ok(sources.every((s) => s.stopped !== null && s.stopped <= 1.035 + 1e-9), label);
    }
  }
});

test('drum voices differ by hit: tonal kick and perc, noise hats', () => {
  const render = (midi: number) => {
    const fake = fakeContext();
    const voice = playNote(fake.ctx, fake.ctx.createGain(), 'kitMpc808', midi, 0, 1, 1);
    return { oscillators: fake.oscillators.map((o) => o.type), sources: fake.sources.length, end: voice.endTime };
  };
  assert.deepEqual(render(DRUM_MIDI.kick).oscillators, ['sine']);
  assert.deepEqual(render(DRUM_MIDI.snare).oscillators, ['triangle']);
  assert.equal(render(DRUM_MIDI.snare).sources, 2);
  assert.deepEqual(render(DRUM_MIDI.rim).oscillators, ['square']);
  assert.deepEqual(render(40).oscillators, ['triangle']);
  for (const tom of [41, 43, 45, 47, 48, 50]) assert.deepEqual(render(tom).oscillators, ['sine']);
  assert.deepEqual(render(49).oscillators, []);
  assert.deepEqual(render(51).oscillators, ['sine']);
  assert.deepEqual(render(DRUM_MIDI.closedHat).oscillators, []);
  assert.ok(render(DRUM_MIDI.openHat).end > render(DRUM_MIDI.closedHat).end);
});

test('drum noise buffer is created once per context', () => {
  const a = fakeContext();
  const b = fakeContext();
  for (let i = 0; i < 16; i++) playNote(a.ctx, a.ctx.createGain(), 'kitHouse', DRUM_MIDI.closedHat, i * 0.1, 0.1, 1);
  playNote(a.ctx, a.ctx.createGain(), 'kitLofi', DRUM_MIDI.snare, 2, 0.1, 1);
  playNote(b.ctx, b.ctx.createGain(), 'kitHouse', DRUM_MIDI.clap, 0, 0.1, 1);
  assert.equal(a.bufferCount(), 1);
  assert.equal(b.bufferCount(), 1);
});

test('LoopScheduler routes the drum part to the drum bus, falling back to the main destination', () => {
  const hit: NoteEvent[] = [{ midi: DRUM_MIDI.kick, time: 0, duration: 0.125, velocity: 1 }];
  const parts: SchedulerPart[] = [
    { part: 'chords', notes: hit, instrument: 'keys', volume: 1, muted: false },
    { part: 'drums', notes: hit, instrument: 'kitMpc808', volume: 1, muted: false },
  ];
  const main = { name: 'main' } as unknown as AudioNode;
  const drumBus = { name: 'drumBus' } as unknown as AudioNode;

  const routes = (getDrumDestination?: () => AudioNode | null) => {
    const { ctx } = fakeContext();
    const targets: unknown[] = [];
    const createGain = ctx.createGain.bind(ctx);
    ctx.createGain = () => {
      const g = createGain();
      g.connect = (<T>(to: T) => {
        if (to === main || to === drumBus) targets.push(to);
        return to;
      }) as GainNode['connect'];
      return g;
    };
    const scheduler = new LoopScheduler(() => ctx as AudioContext, () => main, getDrumDestination);
    scheduler.setParts(parts, 4);
    scheduler.start();
    scheduler.stop();
    return targets;
  };

  assert.deepEqual(routes(() => drumBus), [main, drumBus]);
  assert.deepEqual(routes(() => null), [main, main]);
  assert.deepEqual(routes(), [main, main]);
});

test('live chord routing follows note gates, rests, loop wrap, mute and stop without layering the built-in voice', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { ctx, oscillators } = fakeContext();
  const scheduler = new LoopScheduler(() => ctx as AudioContext, () => ctx.createGain());
  const frames: { pitches: number[]; volume: number; cycle: number }[] = [];
  const part: SchedulerPart = {
    part: 'chords', instrument: 'keys', volume: 0.6, muted: false,
    notes: [
      { time: 0, duration: 1, midi: 60, velocity: 0.9 },
      { time: 0, duration: 0.5, midi: 64, velocity: 0.7 },
      { time: 2, duration: 2, midi: 67, velocity: 0.8 },
    ],
    followNotes: (notes, volume, cycle) => frames.push({ pitches: notes.map((note) => note.midi), volume, cycle }),
  };
  const advance = (seconds: number) => {
    Object.assign(ctx, { currentTime: seconds });
    t.mock.timers.tick(25);
    return frames.at(-1);
  };
  scheduler.setBpm(60);
  scheduler.setParts([part], 4);
  scheduler.start();
  assert.equal(frames.length, 0);
  assert.deepEqual(advance(0.1), { pitches: [60, 64], volume: 0.6, cycle: 0 });
  assert.deepEqual(advance(0.6)?.pitches, [60]);
  assert.deepEqual(advance(1.2)?.pitches, []);
  assert.deepEqual(advance(2.2)?.pitches, [67]);
  assert.deepEqual(advance(4.1), { pitches: [60, 64], volume: 0.6, cycle: 1 });
  scheduler.setParts([{ ...part, muted: true }], 4);
  assert.deepEqual(advance(4.2), { pitches: [], volume: 0, cycle: 1 });
  scheduler.setParts([part], 4);
  assert.deepEqual(advance(4.3)?.pitches, [60, 64]);
  scheduler.stop();
  assert.deepEqual(frames.at(-1)?.pitches, []);
  assert.equal(oscillators.length, 0);
});

test('drum tracks export with a default program', () => {
  assert.equal(DEFAULT_PROGRAMS.drums, 0);
});
