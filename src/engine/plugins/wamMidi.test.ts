import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeAllNotesOff,
  encodeControlChange,
  encodeNoteOff,
  encodeNoteOn,
  encodePitchBend,
  formatInstrumentPluginValue,
  isInstrumentPluginValue,
  makeNotePairEvents,
  normalizeVelocityToMidi,
  parseInstrumentPluginValue,
} from './wamMidi';
import { WamInstrumentTrack } from './wamInstrumentTrack';
import type { LoadedWam } from '../wam/wamTypes';

function createFakeAudioContext(initialTime = 10) {
  let time = initialTime;
  const makeGain = () => {
    const node = {
      gain: {
        value: 1,
        setTargetAtTime(v: number) { node.gain.value = v; },
      },
      connected: [] as unknown[],
      connect(dest: unknown) { node.connected.push(dest); return dest; },
      disconnect() { node.connected = []; },
    };
    return node;
  };
  return {
    get currentTime() { return time; },
    setTime(t: number) { time = t; },
    createGain: makeGain,
  } as unknown as BaseAudioContext & { setTime(t: number): void };
}

function createFakeWam(initialState: unknown = { params: { cutoff: 2000 } }) {
  const events: Array<{ type: string; time?: number; data?: unknown }> = [];
  let clearCount = 0;
  let disposed = false;
  let state: unknown = initialState;
  const connected: unknown[] = [];
  const wam: LoadedWam = {
    audioNode: {
      connect(dest: unknown) { connected.push(dest); return dest; },
      disconnect() { connected.length = 0; },
    } as unknown as AudioNode,
    module: {} as LoadedWam['module'],
    async getState() { return state; },
    async setState(next) { state = next; },
    async getParameterInfo() {
      return {
        cutoff: { label: 'Cutoff', minValue: 100, maxValue: 8000, defaultValue: 2000 },
      };
    },
    async getParameterValues() {
      const p = (state as { params?: Record<string, number> })?.params ?? {};
      return { cutoff: { value: p.cutoff ?? 2000 } };
    },
    async setParameterValues(vals) {
      const nextParams = { ...((state as { params?: Record<string, number> })?.params ?? {}) };
      for (const [k, v] of Object.entries(vals)) nextParams[k] = v.value;
      state = { params: nextParams };
    },
    scheduleEvents(...ev) {
      events.push(...ev);
    },
    clearEvents() {
      clearCount++;
    },
    async createGui() {
      throw new Error('no gui in node test');
    },
    dispose() {
      disposed = true;
    },
  };
  return {
    wam,
    events,
    connected,
    getClearCount: () => clearCount,
    isDisposed: () => disposed,
  };
}

test('MIDI byte encoding clamps channel, note, velocity, CC, and pitch bend', () => {
  assert.deepEqual(encodeNoteOn(60, 1, 0), [0x90, 60, 127]);
  assert.deepEqual(encodeNoteOn(60, 0, 2), [0x92, 60, 1]); // vel 0 never encodes as Note Off
  assert.deepEqual(encodeNoteOn(999, 0.5, 99), [0x9f, 127, 64]);
  assert.deepEqual(encodeNoteOff(-5, -1, 0.25), [0x80, 0, 32]);
  assert.deepEqual(encodeControlChange(74, 200, 3), [0xb3, 74, 127]);
  assert.deepEqual(encodePitchBend(0, 1), [0xe1, 0x00, 0x40]);
  assert.deepEqual(encodePitchBend(8191, 0), [0xe0, 0x7f, 0x7f]);
  assert.deepEqual(encodeAllNotesOff(4), [
    [0xb4, 120, 0],
    [0xb4, 123, 0],
  ]);
  assert.equal(normalizeVelocityToMidi(Number.NaN), 100);
});

test('makeNotePairEvents clamps start time to now and enforces minimum gate duration', () => {
  const [on, off] = makeNotePairEvents(64, 0.8, 5, 0.001, 1, 10);
  assert.equal(on.type, 'wam-midi');
  assert.equal(off.type, 'wam-midi');
  assert.equal(on.time, 10);
  assert.ok(off.time > on.time);
  assert.deepEqual(on.data.bytes, [0x91, 64, 102]);
  assert.deepEqual(off.data.bytes, [0x81, 64, 0]);
});

test('WamInstrumentTrack loads a fake WAM node, schedules MIDI, silences held notes, and persists state', async () => {
  const ctx = createFakeAudioContext(12.5);
  const dest = ctx.createGain();
  const fake = createFakeWam({ params: { cutoff: 1500 } });
  const track = new WamInstrumentTrack(ctx, dest, {
    loader: async () => fake.wam,
  });

  await track.load('fake.polySynth', { params: { cutoff: 3400 } });
  assert.equal(track.getStatus().status, 'ready');
  assert.equal(fake.connected.length, 1);
  assert.deepEqual(await track.getState(), { params: { cutoff: 3400 } });

  // Live note on + scheduled note pair
  track.noteOn(60, 0.9);
  ctx.setTime(13);
  track.scheduleNote(67, 0.75, 13.5, 0.25, 0);

  assert.equal(fake.events.length, 3);
  assert.deepEqual(fake.events[0], { type: 'wam-midi', time: 12.5, data: { bytes: [0x90, 60, 114] } });
  assert.deepEqual(fake.events[1], { type: 'wam-midi', time: 13.5, data: { bytes: [0x90, 67, 95] } });
  assert.deepEqual(fake.events[2], { type: 'wam-midi', time: 13.75, data: { bytes: [0x80, 67, 0] } });

  // allNotesOff releases held C4 and emits CC120 + CC123 and clears queued events
  track.allNotesOff();
  assert.equal(fake.getClearCount(), 1);
  const tail = fake.events.slice(3).map((e) => e.data);
  assert.deepEqual(tail, [
    { bytes: [0x80, 60, 0] },
    { bytes: [0xb0, 120, 0] },
    { bytes: [0xb0, 123, 0] },
  ]);

  // Param update flows into WAM state
  track.setParamValue('cutoff', 99999);
  assert.deepEqual(await track.getParamValues(), { cutoff: 8000 });

  track.dispose();
  assert.equal(fake.isDisposed(), true);
});

test('WamInstrumentTrack records error state cleanly when loader fails', async () => {
  const ctx = createFakeAudioContext(0);
  const track = new WamInstrumentTrack(ctx, undefined, {
    loader: async () => {
      throw new Error('boom');
    },
  });
  await track.load('broken.synth');
  assert.equal(track.getStatus().status, 'error');
  assert.equal(track.getStatus().error, 'boom');
  // Calling MIDI methods while errored must not throw
  track.noteOn(60, 0.8);
  track.allNotesOff();
  track.dispose();
});

test('instrument selector value helpers avoid collisions with built-in/Harmony ids', () => {
  const encoded = formatInstrumentPluginValue('com.mpcDiy.polySynth');
  assert.equal(isInstrumentPluginValue(encoded), true);
  assert.equal(parseInstrumentPluginValue(encoded), 'com.mpcDiy.polySynth');
  assert.equal(isInstrumentPluginValue('synth'), false);
  assert.equal(parseInstrumentPluginValue('pad'), null);
  assert.equal(isInstrumentPluginValue('wam-inst:'), false);
});
