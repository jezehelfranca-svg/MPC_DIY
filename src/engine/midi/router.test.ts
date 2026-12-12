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
    onLearnedBinding: (act, binding) => log.push(`learn:${act}:${binding.kind}:${binding.number}`),
  });
  router.setResolvedPorts('perf-1', 'ctrl-1');
  const send = (portId: string, ...data: number[]) => router.handleMessage({ portId, portName: portId, data });
  return { log, profile, router, send };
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
  router.handleMessage({ portId: 'ctrl-1', portName: 'MPK Software Control', data: [0xb0, 118, 0] });

  // Press + release ten times -> exactly 10 play commands, zero releases, zero notes
  for (let i = 0; i < 10; i++) {
    router.handleMessage({ portId: 'ctrl-1', portName: 'MPK Software Control', data: [0xb0, 118, 127] });
    router.handleMessage({ portId: 'ctrl-1', portName: 'MPK Software Control', data: [0xb0, 118, 126] });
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

test('unassigned input remains silent without a resolved performance port', () => {
  const { log, router, send } = createHarness();
  router.setResolvedPorts(null, 'ctrl-1');
  send('daw', 0x90, 60, 100);
  send('plugin', 0x99, 36, 100);
  send('ctrl-1', 0x90, 60, 100);
  assert.deepEqual(log, []);
  assert.equal(router.getHeldVoiceCount(), 0);
});

test('port selection waits for the selected device and resolves a unique reconnect by name', () => {
  const profile = createDefaultControllerProfile();
  const ports = [
    { id: 'other', name: 'Other Keyboard', state: 'connected' },
    { id: 'mpk-old', name: 'MPK MIDI Port', state: 'disconnected' },
    { id: 'mpk-new', name: 'MPK MIDI Port', state: 'connected' },
    { id: 'daw', name: 'MPK DAW Software Control', state: 'connected' },
    { id: 'ctrl', name: 'MPK Software Control', state: 'connected' },
  ];
  assert.deepEqual(autoPickPorts(ports, profile), { performancePortId: 'mpk-new', controlPortId: 'ctrl' });
  const selected = {
    ...profile,
    performancePortId: 'mpk-old',
    performancePortName: 'MPK MIDI Port',
    controlPortId: 'missing-ctrl',
  };
  assert.deepEqual(autoPickPorts(ports, selected), { performancePortId: 'mpk-new', controlPortId: null });
  assert.deepEqual(autoPickPorts(ports.slice(0, 2), selected), { performancePortId: null, controlPortId: null });

  const shared = { ...profile, performancePortId: 'other', controlPortId: 'other' };
  assert.deepEqual(autoPickPorts(ports, shared), { performancePortId: null, controlPortId: 'other' });
  assert.deepEqual(autoPickPorts(ports, { ...profile, controlPortId: 'mpk-new' }), {
    performancePortId: 'other', controlPortId: 'mpk-new',
  });
});

test('shared key and pad channels preserve channel filtering and FX follow the key channel', () => {
  const { log, profile, router, send } = createHarness();
  router.setProfile({ ...profile, keyChannel: 10 });
  send('perf-1', 0x90, 60, 100);
  send('perf-1', 0xb0, 20, 127);
  send('perf-1', 0x99, 60, 100);
  send('perf-1', 0xb9, 20, 127);
  send('perf-1', 0x99, 36, 90);
  assert.deepEqual(log, ['noteOn:C4(60)', 'fx:lpf:1.00', 'padDown:0']);
});

test('Learn and transport stay on the Software Control Port through rebinding and reconnect', () => {
  const { log, router, send } = createHarness();
  router.startLearn('play');
  send('perf-1', 0x90, 60, 100);
  send('daw', 0x90, 60, 100);
  assert.equal(router.getLearnTarget(), 'play');
  send('ctrl-1', 0x90, 60, 100);
  send('perf-1', 0x80, 60, 40);
  send('ctrl-1', 0x90, 60, 0);
  send('ctrl-1', 0x90, 60, 110);
  send('ctrl-1', 0x90, 60, 110);
  send('ctrl-1', 0x80, 60, 40);
  router.startLearn('stop');
  send('ctrl-1', 0x90, 60, 100);
  send('ctrl-1', 0x80, 60, 40);
  send('ctrl-1', 0x90, 60, 100);
  router.releasePort('ctrl-1');
  send('ctrl-1', 0x90, 60, 100);
  router.setResolvedPorts('perf-1', 'other-controller');
  send('other-controller', 0x90, 60, 100);
  assert.deepEqual(log, [
    'noteOn:C4(60)', 'learn:play:note:60', 'noteOff:C4(60)', 'transport:play', 'transport:play',
    'learn:stop:note:60', 'transport:stop', 'transport:stop',
  ]);
});

test('reassigning a performance port releases held notes, sustain, pads and pitch bend', () => {
  const { log, router, send } = createHarness();
  send('perf-1', 0xb0, 64, 127);
  send('perf-1', 0x90, 60, 100);
  send('perf-1', 0x80, 60, 40);
  send('perf-1', 0x99, 36, 100);
  send('perf-1', 0xe0, 0, 0);
  router.setResolvedPorts('perf-2', 'ctrl-1');
  send('perf-2', 0x90, 60, 100);
  send('perf-2', 0x80, 60, 40);
  assert.deepEqual(log, [
    'noteOn:C4(60)', 'padDown:0', 'bend:-2.00', 'noteOff:C4(60)',
    'padUp:0', 'bend:0.00', 'noteOn:C4(60)', 'noteOff:C4(60)',
  ]);
  assert.equal(router.getHeldVoiceCount(), 0);
});

test('overlapping Bank A and Bank B triggers release their shared pad after the final note-off', () => {
  const { log, profile, router, send } = createHarness('mpk-stock-a');
  router.setProfile({ ...profile, bankBMode: 'kit' });
  send('perf-1', 0x99, 42, 100);
  send('perf-1', 0x99, 44, 100);
  send('perf-1', 0x89, 42, 0);
  assert.deepEqual(log, ['padDown:8', 'padDown:8']);
  send('perf-1', 0x89, 44, 0);
  assert.deepEqual(log, ['padDown:8', 'padDown:8', 'padUp:8']);
});

test('sustain on a new keyboard channel affects only notes pressed on that channel', () => {
  const { log, profile, router, send } = createHarness();
  send('perf-1', 0x90, 60, 100);
  send('perf-1', 0xb0, 64, 127);
  send('perf-1', 0x90, 64, 100);
  send('perf-1', 0x80, 64, 0);
  router.setProfile({ ...profile, keyChannel: 2 });
  send('perf-1', 0xb1, 64, 127);
  send('perf-1', 0x91, 67, 100);
  send('perf-1', 0x81, 67, 0);
  send('perf-1', 0x80, 60, 0);
  assert.deepEqual(log, ['noteOn:C4(60)', 'noteOn:E4(64)', 'noteOff:E4(64)', 'noteOn:G4(67)', 'noteOff:C4(60)']);
  send('perf-1', 0xb1, 64, 0);
  assert.equal(log.at(-1), 'noteOff:G4(67)');
  assert.equal(router.getHeldVoiceCount(), 0);
});
