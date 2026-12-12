import test from 'node:test';
import assert from 'node:assert/strict';
import {
  autoPickPorts,
  createDefaultControllerProfile,
  resolvePadIndexForNote,
  type TransportActionId,
} from './profiles';
import { MidiRouter } from './router';

function createHarness(preset: 'mpk-custom' | 'mpk-stock-a' | 'legacy-16' = 'mpk-custom') {
  const log: string[] = [];
  const profile = createDefaultControllerProfile(preset);
  const router = new MidiRouter(profile, {
    onNoteOn: (note, _vel, midi) => log.push(`noteOn:${note}(${midi})`),
    onNoteOff: (note, midi) => log.push(`noteOff:${note}(${midi})`),
    onPadDown: (padIdx) => log.push(`padDown:${padIdx}`),
    onPadUp: (padIdx) => log.push(`padUp:${padIdx}`),
    onSceneLaunch: (slot) => log.push(`scene:${slot}`),
    onToggleHold: () => log.push('hold:toggle'),
    onPerformFx: (id, val) => log.push(`fx:${id}:${val.toFixed(2)}`),
    onModWheel: (norm) => log.push(`mod:${norm.toFixed(2)}`),
    onPitchBend: (st) => log.push(`bend:${st.toFixed(2)}`),
    onTransportAction: (act) => log.push(`transport:${act}`),
  });
  router.setResolvedPorts('perf-1', 'ctrl-1');
  return { log, profile, router };
}

test('PR 02: simultaneous channel 1 and channel 10 note 36 produce pitched note and drum independently', () => {
  const { log, router } = createHarness('mpk-custom');

  // Ch 1 Note 36 (C2) -> keyboard note, NOT pad!
  router.handleMessage({ portId: 'perf-1', portName: 'MPK mini IV MIDI', data: [0x90, 36, 100] });
  // Ch 10 Note 36 -> Pad 1 (Kick = index 0)
  router.handleMessage({ portId: 'perf-1', portName: 'MPK mini IV MIDI', data: [0x99, 36, 110] });

  assert.deepEqual(log, ['noteOn:C2(36)', 'padDown:0']);

  // Releasing Ch 10 pad 36 leaves Ch 1 key sounding!
  router.handleMessage({ portId: 'perf-1', portName: 'MPK mini IV MIDI', data: [0x89, 36, 0] });
  assert.deepEqual(log, ['noteOn:C2(36)', 'padDown:0', 'padUp:0']);
  assert.equal(router.getHeldVoiceCount(), 1);

  // Note-on velocity 0 on Ch 1 releases the key
  router.handleMessage({ portId: 'perf-1', portName: 'MPK mini IV MIDI', data: [0x90, 36, 0] });
  assert.deepEqual(log, ['noteOn:C2(36)', 'padDown:0', 'padUp:0', 'noteOff:C2(36)']);
  assert.equal(router.getHeldVoiceCount(), 0);
});

test('PR 02: switching Bank B mode or preset while a pad is held still releases the original pad', () => {
  const { log, profile, router } = createHarness('legacy-16');

  // Hold note 44 (pad index 8 in legacy Kit mode)
  router.handleMessage({ portId: 'perf-1', portName: 'MPK mini IV MIDI', data: [0x99, 44, 100] });
  assert.deepEqual(log, ['padDown:8']);

  // Switch Bank B to Perform mode BEFORE releasing note 44
  router.setProfile({ ...profile, padMapPreset: 'mpk-custom', bankBMode: 'perform' });

  // Release note 44 -> must release pad 8, NOT get stuck
  router.handleMessage({ portId: 'perf-1', portName: 'MPK mini IV MIDI', data: [0x89, 44, 0] });
  assert.deepEqual(log, ['padDown:8', 'padUp:8']);
  assert.equal(router.getHeldVoiceCount(), 0);
});

test('PR 02: Bank B in Perform mode launches scenes 1..7 and toggles Hold on pad 8', () => {
  const { log, router } = createHarness('mpk-custom');
  // Note 44 = Bank B pad 1 (Intro slot 0), Note 47 = Bank B pad 4 (Chorus slot 3), Note 51 = Hold
  router.handleMessage({ portId: 'perf-1', portName: 'MPK', data: [0x99, 44, 100] });
  router.handleMessage({ portId: 'perf-1', portName: 'MPK', data: [0x99, 47, 100] });
  router.handleMessage({ portId: 'perf-1', portName: 'MPK', data: [0x99, 51, 100] });
  assert.deepEqual(log, ['scene:0', 'scene:3', 'hold:toggle']);
});

test('PR 02: Stock A Kit map maps Bank A pads 1..8 to A02, A03, A05, A06, A04, A07, A09, A12', () => {
  const indices = [36, 37, 38, 39, 40, 41, 42, 43].map((n) => resolvePadIndexForNote('mpk-stock-a', n));
  // 0-based indices for A02..A12:
  assert.deepEqual(indices, [1, 2, 4, 5, 3, 6, 8, 11]);
});

test('PR 02: Software Control Port Learn dispatches 1 action per press, ignores release, never plays sound', () => {
  const { log, profile, router } = createHarness('mpk-custom');
  let learned: { action: TransportActionId; channel: number; number: number } | null = null;
  router.setCallbacks({
    onNoteOn: (n) => log.push(`noteOn:${n}`),
    onNoteOff: (n) => log.push(`noteOff:${n}`),
    onPadDown: (i) => log.push(`padDown:${i}`),
    onPadUp: (i) => log.push(`padUp:${i}`),
    onSceneLaunch: (s) => log.push(`scene:${s}`),
    onToggleHold: () => log.push('hold'),
    onPerformFx: () => {},
    onModWheel: () => {},
    onPitchBend: () => {},
    onTransportAction: (act) => log.push(`transport:${act}`),
    onLearnedBinding: (action, binding) => {
      learned = { action, channel: binding.channel, number: binding.number };
      router.setProfile({
        ...profile,
        transportBindings: { ...profile.transportBindings, [action]: binding },
      });
    },
  });

  // Learn Play on Software Control Port CC 118
  router.startLearn('play');
  router.handleMessage({ portId: 'ctrl-1', portName: 'MPK Software Control', data: [0xb0, 118, 127] });
  assert.deepEqual(learned, { action: 'play', channel: 1, number: 118 });

  // Press + release ten times -> exactly 10 play commands, zero releases, zero notes
  for (let i = 0; i < 10; i++) {
    router.handleMessage({ portId: 'ctrl-1', portName: 'MPK Software Control', data: [0xb0, 118, 127] });
    router.handleMessage({ portId: 'ctrl-1', portName: 'MPK Software Control', data: [0xb0, 118, 0] });
  }
  assert.equal(log.length, 10);
  assert.ok(log.every((x) => x === 'transport:play'));

  // Unmapped note on Software Control Port never plays synth or pads
  router.handleMessage({ portId: 'ctrl-1', portName: 'MPK Software Control', data: [0x90, 60, 100] });
  assert.equal(log.length, 10);
});

test('PR 02: sustain pedal, 14-bit pitch bend, Perform FX CC20..27, and hot-plug disconnect cleanup', () => {
  const { log, router } = createHarness('mpk-custom');

  // Press sustain (CC64=127), strike & release C3 -> note stays held until CC64=0
  router.handleMessage({ portId: 'perf-1', portName: 'MPK', data: [0xb0, 64, 127] });
  router.handleMessage({ portId: 'perf-1', portName: 'MPK', data: [0x90, 48, 100] });
  router.handleMessage({ portId: 'perf-1', portName: 'MPK', data: [0x80, 48, 0] });
  assert.deepEqual(log, ['noteOn:C3(48)']); // held by sustain!

  // Pitch bend max up (+2st) then center (0st)
  router.handleMessage({ portId: 'perf-1', portName: 'MPK', data: [0xe0, 0x7f, 0x7f] });
  assert.ok(log[log.length - 1].startsWith('bend:2.0'));

  // Release sustain -> C3 releases
  router.handleMessage({ portId: 'perf-1', portName: 'MPK', data: [0xb0, 64, 0] });
  assert.equal(log[log.length - 1], 'noteOff:C3(48)');

  // CC20 -> lowpass Perform FX
  router.handleMessage({ portId: 'perf-1', portName: 'MPK', data: [0xb0, 20, 127] });
  assert.equal(log[log.length - 1], 'fx:lpf:1.00');

  // Hot-plug disconnect while a key and pad are held -> releases both cleanly
  router.handleMessage({ portId: 'perf-1', portName: 'MPK', data: [0x90, 60, 90] });
  router.handleMessage({ portId: 'perf-1', portName: 'MPK', data: [0x99, 36, 90] });
  assert.equal(router.getHeldVoiceCount(), 2);
  router.releasePort('perf-1');
  assert.equal(router.getHeldVoiceCount(), 0);
  assert.ok(log.includes('noteOff:C4(60)'));
  assert.ok(log.includes('padUp:0'));
});

test('PR 02: autoPickPorts ignores DAW/Plugin/DIN ports and separates MIDI Port from Software Control Port', () => {
  const profile = createDefaultControllerProfile('mpk-custom');
  const ports = [
    { id: 'p-daw', name: 'MPK mini IV DAW Port' },
    { id: 'p-plug', name: 'MPK mini IV Plugin Port' },
    { id: 'p-din', name: 'MPK mini IV DIN Port' },
    { id: 'p-midi', name: 'MPK mini IV MIDI Port' },
    { id: 'p-ctrl', name: 'MPK mini IV Software Control' },
  ];
  const picked = autoPickPorts(ports, profile);
  assert.equal(picked.performancePortId, 'p-midi');
  assert.equal(picked.controlPortId, 'p-ctrl');
});
