import test from 'node:test';
import assert from 'node:assert/strict';
import {
  autoPickPorts,
  createDefaultControllerProfile,
  isLoopbackMidiPortName,
  loadSavedControllerProfile,
  resolvePadIndexForNote,
  type ControllerProfile,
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
  // Changing the key channel releases every held / sustained voice so none can stick
  router.setProfile({ ...profile, keyChannel: 2 });
  assert.deepEqual(log, ['noteOn:C4(60)', 'noteOn:E4(64)', 'noteOff:C4(60)', 'noteOff:E4(64)']);
  assert.equal(router.getHeldVoiceCount(), 0);
  send('perf-1', 0xb1, 64, 127);
  send('perf-1', 0x91, 67, 100);
  send('perf-1', 0x81, 67, 0);
  send('perf-1', 0x80, 60, 0);
  assert.equal(log.at(-1), 'noteOn:G4(67)');
  send('perf-1', 0xb1, 64, 0);
  assert.equal(log.at(-1), 'noteOff:G4(67)');
  assert.equal(router.getHeldVoiceCount(), 0);
});

function createFilterHarness(overrides: Partial<ControllerProfile> = {}) {
  const log: string[] = [];
  const monitor: string[] = [];
  const profile = { ...createDefaultControllerProfile('mpk-custom'), ...overrides };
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
    onProgramChange: (program, channel) => log.push(`pc:${program}@${channel}`),
    onMonitor: (entry) => monitor.push(`${entry.channel}|${entry.summary}|${entry.action}`),
  });
  router.setResolvedPorts('perf-1', 'ctrl-1');
  const send = (portId: string, portName: string, ...data: number[]) =>
    router.handleMessage({ portId, portName, data });
  return { log, monitor, profile, router, send };
}

test('isLoopbackMidiPortName matches common virtual / loopback ports only', () => {
  assert.equal(isLoopbackMidiPortName('loopMIDI Port'), true);
  assert.equal(isLoopbackMidiPortName('IAC Driver Bus 1'), true);
  assert.equal(isLoopbackMidiPortName('Midi Through Port-0'), true);
  assert.equal(isLoopbackMidiPortName('Virtual MIDI Bus'), true);
  assert.equal(isLoopbackMidiPortName('MPK mini IV MIDI Port'), false);
});

test('loadSavedControllerProfile validates the Task 1.4 MIDI input fields', () => {
  const store = new Map<string, string>();
  const g = globalThis as unknown as { localStorage?: unknown };
  const prior = g.localStorage;
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
  try {
    const load = (patch: Record<string, unknown>) => {
      store.set('mpc_diy_midi_profile_v1', JSON.stringify(patch));
      return loadSavedControllerProfile();
    };
    const bad = load({ midiInPortMode: 'bogus', midiInChannelFilter: 17, programChangeEnabled: 'yes' });
    assert.equal(bad.midiInPortMode, 'specific');
    assert.equal(bad.midiInChannelFilter, 'all');
    assert.equal(bad.programChangeEnabled, true);
    assert.equal(load({ midiInChannelFilter: 1.5 }).midiInChannelFilter, 'all');
    assert.equal(load({ midiInChannelFilter: 0 }).midiInChannelFilter, 'all');
    const good = load({ midiInPortMode: 'all', midiInChannelFilter: 16, programChangeEnabled: false });
    assert.equal(good.midiInPortMode, 'all');
    assert.equal(good.midiInChannelFilter, 16);
    assert.equal(good.programChangeEnabled, false);
  } finally {
    g.localStorage = prior;
  }
});

test("midiInPortMode 'all' accepts any port except control, excluded and loopback ports", () => {
  const { log, router, send } = createFilterHarness({ midiInPortMode: 'all' });
  router.setExcludedPortIds(['clock-in']);
  send('other-usb', 'Keystation', 0x90, 60, 100);
  send('other-usb', 'Keystation', 0x80, 60, 0);
  send('ctrl-1', 'MPK Software Control', 0x90, 61, 100); // control port: transport only, never notes
  send('clock-in', 'Clock Device', 0x90, 62, 100);
  send('loop-1', 'loopMIDI Port', 0x90, 63, 100);
  send('perf-1', 'MPK mini IV MIDI Port', 0x99, 36, 100);
  assert.deepEqual(log, ['noteOn:C4(60)', 'noteOff:C4(60)', 'padDown:0']);
});

test("'specific' port mode (default) still ignores other ports", () => {
  const { log, send } = createFilterHarness();
  send('other-usb', 'Keystation', 0x90, 60, 100);
  assert.deepEqual(log, []);
});

test('excluding a port releases its held notes and switching port mode releases everything', () => {
  const { log, profile, router, send } = createFilterHarness({ midiInPortMode: 'all' });
  send('usb-2', 'Keystation', 0x90, 60, 100);
  router.setExcludedPortIds(['usb-2']);
  assert.deepEqual(log, ['noteOn:C4(60)', 'noteOff:C4(60)']);
  send('perf-1', 'MPK', 0x90, 64, 100);
  router.setProfile({ ...profile, midiInPortMode: 'specific' });
  assert.equal(log.at(-1), 'noteOff:E4(64)');
  assert.equal(router.getHeldVoiceCount(), 0);
});

test("'all' mode tracks sustain per port: disconnecting port A never drops or sticks port B's sustained notes", () => {
  const { log, router, send } = createFilterHarness({ midiInPortMode: 'all' });
  // Port A: pedal down, strike + release C4 -> sustained
  send('usb-a', 'Keyboard A', 0xb0, 64, 127);
  send('usb-a', 'Keyboard A', 0x90, 60, 100);
  send('usb-a', 'Keyboard A', 0x80, 60, 0);
  // Port B: pedal down, strike + release D4 -> sustained
  send('usb-b', 'Keyboard B', 0xb0, 64, 127);
  send('usb-b', 'Keyboard B', 0x90, 62, 100);
  send('usb-b', 'Keyboard B', 0x80, 62, 0);
  assert.deepEqual(log, ['noteOn:C4(60)', 'noteOn:D4(62)']);
  assert.equal(router.getHeldVoiceCount(), 2);

  // Disconnect A: only A's sustained C4 is released; B's D4 stays sustained.
  router.releasePort('usb-a');
  assert.deepEqual(log, ['noteOn:C4(60)', 'noteOn:D4(62)', 'noteOff:C4(60)']);
  assert.equal(router.getHeldVoiceCount(), 1);

  // B's pedal is still down: a new B note is sustained too (not released immediately).
  send('usb-b', 'Keyboard B', 0x90, 64, 100);
  send('usb-b', 'Keyboard B', 0x80, 64, 0);
  assert.equal(log.at(-1), 'noteOn:E4(64)');

  // Releasing B's pedal frees exactly B's sustained notes.
  send('usb-b', 'Keyboard B', 0xb0, 64, 0);
  assert.deepEqual(log.slice(-2).sort(), ['noteOff:D4(62)', 'noteOff:E4(64)']);
  assert.equal(router.getHeldVoiceCount(), 0);
});

test("releasing port A's pedal in 'all' mode leaves port B's sustained notes held", () => {
  const { log, router, send } = createFilterHarness({ midiInPortMode: 'all' });
  send('usb-b', 'Keyboard B', 0xb0, 64, 127);
  send('usb-b', 'Keyboard B', 0x90, 62, 100);
  send('usb-b', 'Keyboard B', 0x80, 62, 0);
  send('usb-a', 'Keyboard A', 0xb0, 64, 127);
  send('usb-a', 'Keyboard A', 0xb0, 64, 0); // A's pedal up must not flush B
  assert.deepEqual(log, ['noteOn:D4(62)']);
  assert.equal(router.getHeldVoiceCount(), 1);
  router.panic();
  assert.ok(log.includes('noteOff:D4(62)'));
  assert.equal(router.getHeldVoiceCount(), 0);
});

test('midiInChannelFilter drops other channels but still releases held notes after the filter changes', () => {
  const { log, monitor, profile, router, send } = createFilterHarness({ keyChannel: 1, padChannel: 10 });
  send('perf-1', 'MPK', 0x90, 60, 100);
  router.setProfile({ ...profile, midiInChannelFilter: 2 });
  // setProfile released the held key already; a further Note-Off is harmless
  send('perf-1', 'MPK', 0x80, 60, 0);
  assert.deepEqual(log, ['noteOn:C4(60)', 'noteOff:C4(60)']);
  assert.equal(router.getHeldVoiceCount(), 0);

  // Filter 1: Ch 1 plays, Ch 10 pad / Ch 1 CC on other channel are filtered
  router.setProfile({ ...profile, midiInChannelFilter: 1 });
  send('perf-1', 'MPK', 0x90, 62, 100);
  send('perf-1', 'MPK', 0x99, 36, 100);
  send('perf-1', 'MPK', 0xb9, 1, 100);
  send('perf-1', 'MPK', 0xb0, 1, 127);
  assert.deepEqual(log.slice(2), ['noteOn:D4(62)', 'mod:1.00']);
  assert.ok(monitor.some((m) => m.endsWith('Filtered (Ch 10)')));
  assert.ok(!log.some((l) => l.startsWith('padDown')));
});

test('a held Note-Off is never filtered even if the channel filter excludes it', () => {
  const { log, router, send } = createFilterHarness();
  send('perf-1', 'MPK', 0x90, 60, 100);
  // Bypass setProfile's release to model a filter that changed while the key was physically held
  (router as unknown as { profile: ControllerProfile }).profile = {
    ...(router as unknown as { profile: ControllerProfile }).profile,
    midiInChannelFilter: 5,
  };
  send('perf-1', 'MPK', 0x80, 60, 0);
  assert.deepEqual(log, ['noteOn:C4(60)', 'noteOff:C4(60)']);
  assert.equal(router.getHeldVoiceCount(), 0);
});

test('2-byte Program Change routes on drum and synth channels, 0xD0 is dropped', () => {
  const { log, send } = createFilterHarness();
  send('perf-1', 'MPK', 0xc9, 5); // Ch 10 (drum)
  send('perf-1', 'MPK', 0xc0, 127); // Ch 1 (synth)
  send('perf-1', 'MPK', 0xd0, 64); // Channel Pressure ignored
  send('perf-1', 'MPK', 0xd9, 64);
  send('other', 'Other', 0xc0, 9); // not the performance port
  send('ctrl-1', 'MPK Software Control', 0xc0, 9); // ignored on control port
  assert.deepEqual(log, ['pc:5@10', 'pc:127@1']);
});

test('Program Change respects the disabled toggle and the channel filter', () => {
  const { log, monitor, profile, router, send } = createFilterHarness({ programChangeEnabled: false });
  send('perf-1', 'MPK', 0xc0, 3);
  assert.deepEqual(log, []);
  assert.ok(monitor.some((m) => m.endsWith('PC ignored (disabled)')));

  router.setProfile({ ...profile, programChangeEnabled: true, midiInChannelFilter: 10 });
  send('perf-1', 'MPK', 0xc0, 3); // Ch 1 filtered
  send('perf-1', 'MPK', 0xc9, 4);
  assert.deepEqual(log, ['pc:4@10']);
  assert.ok(monitor.some((m) => m.endsWith('Filtered (Ch 1)')));
});

function createPadFxRouter(target: 'perform' | 'padfx', withCallback = true) {
  const log: string[] = [];
  const profile: ControllerProfile = { ...createDefaultControllerProfile('mpk-custom'), fxKnobTarget: target };
  const router = new MidiRouter(profile, {
    onNoteOn: () => {},
    onNoteOff: () => {},
    onPadDown: () => {},
    onPadUp: () => {},
    onSceneLaunch: () => {},
    onToggleHold: () => {},
    onPerformFx: (id) => log.push(`fx:${id}`),
    ...(withCallback ? { onPadFxKnob: (knob: number, norm: number) => log.push(`padfx:${knob}:${norm.toFixed(2)}`) } : {}),
    onModWheel: () => {},
    onPitchBend: () => {},
    onTransportAction: () => {},
  });
  router.setResolvedPorts('perf-1', 'ctrl-1');
  const cc = (num: number, val: number) =>
    router.handleMessage({ portId: 'perf-1', portName: 'perf-1', data: [0xb0, num, val] });
  return { log, cc };
}

test('Pad FX: fxKnobTarget padfx routes CC20..27 to onPadFxKnob instead of onPerformFx', () => {
  const { log, cc } = createPadFxRouter('padfx');
  for (let num = 20; num <= 27; num++) cc(num, 127);
  cc(28, 127); // outside K1..K8: ignored
  assert.deepEqual(log, [0, 1, 2, 3, 4, 5, 6, 7].map((i) => `padfx:${i}:1.00`));
});

test('Pad FX: default fxKnobTarget perform keeps CC20 on onPerformFx', () => {
  const { log, cc } = createPadFxRouter('perform');
  cc(20, 64);
  assert.equal(log.length, 1);
  assert.ok(log[0].startsWith('fx:'));
});

test('Pad FX: padfx target without onPadFxKnob swallows knobs without throwing', () => {
  const { log, cc } = createPadFxRouter('padfx', false);
  cc(21, 90);
  assert.deepEqual(log, []);
});

test('Pad FX: loadSavedControllerProfile validates fxKnobTarget', () => {
  const store = new Map<string, string>();
  const g = globalThis as unknown as { localStorage?: unknown };
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
  try {
    const key = 'mpc_diy_midi_profile_v1';
    store.set(key, JSON.stringify({ padMapPreset: 'mpk-custom', fxKnobTarget: 'padfx' }));
    assert.equal(loadSavedControllerProfile().fxKnobTarget, 'padfx');
    store.set(key, JSON.stringify({ padMapPreset: 'mpk-custom', fxKnobTarget: 'bogus' }));
    assert.equal(loadSavedControllerProfile().fxKnobTarget, 'perform');
    store.set(key, JSON.stringify({ padMapPreset: 'mpk-custom' }));
    assert.equal(loadSavedControllerProfile().fxKnobTarget, 'perform');
  } finally {
    delete g.localStorage;
  }
});

test('Akai MPK K1..K8: fxCcStart 1 maps CC1..8 to Perform FX without Mod Wheel hijacking K1', () => {
  const { log, profile, router, send } = createFilterHarness({ fxCcStart: 1 });
  router.setProfile({ ...profile, fxCcStart: 1 });
  for (let cc = 1; cc <= 8; cc++) send('perf-1', 'MPK mini IV MIDI Port', 0xb0, cc, 127);
  assert.deepEqual(log, [
    'fx:lpf:1.00',
    'fx:hpf:1.00',
    'fx:stutter:1.00',
    'fx:cutter:1.00',
    'fx:reverb:1.00',
    'fx:delay:1.00',
    'fx:tapestop:1.00',
    'fx:lofi:1.00',
  ]);
});

test('Akai MPK K1..K8: fxCcStart 70 maps CC70..77 to Perform FX and logs unmapped CCs', () => {
  const { log, monitor, router, send } = createFilterHarness({ fxCcStart: 70 });
  for (let cc = 70; cc <= 77; cc++) send('perf-1', 'MPK mini IV MIDI Port', 0xb0, cc, 64);
  send('perf-1', 'MPK mini IV MIDI Port', 0xb0, 14, 90);
  send('perf-1', 'MPK mini IV MIDI Port', 0xb9, 70, 90);
  assert.equal(log.filter((l) => l.startsWith('fx:')).length, 8);
  assert.ok(monitor.some((m) => m.includes('Unmapped CC (expected 70–77)')));
  assert.ok(monitor.some((m) => m.includes('Ignored CC (Ch 10 ≠ Key Ch 1)')));
});

test('Akai MPK K1..K8: Learn maps knobs on any channel including CC1 and clears duplicates', () => {
  const log: string[] = [];
  const learned: Array<{ knob: number; channel: number; cc: number }> = [];
  const profile = createDefaultControllerProfile('mpk-custom');
  const router = new MidiRouter(profile, {
    onNoteOn: () => {},
    onNoteOff: () => {},
    onPadDown: () => {},
    onPadUp: () => {},
    onSceneLaunch: () => {},
    onToggleHold: () => {},
    onPerformFx: (id, val) => log.push(`fx:${id}:${val.toFixed(2)}`),
    onModWheel: (norm) => log.push(`mod:${norm.toFixed(2)}`),
    onPitchBend: () => {},
    onTransportAction: () => {},
    onLearnedFxKnob: (knob, b) => learned.push({ knob, channel: b.channel, cc: b.cc }),
  });
  router.setResolvedPorts('perf-1', 'ctrl-1');

  // Learn K1 on Ch 10 CC 1 (overrides Mod Wheel on Ch 10 without affecting Ch 1 Mod Wheel)
  router.startLearnKnob(0);
  router.handleMessage({ portId: 'perf-1', portName: 'MPK', data: [0xb9, 1, 80] });
  assert.equal(router.getLearnKnobIndex(), null);
  assert.deepEqual(learned, [{ knob: 0, channel: 10, cc: 1 }]);
  assert.deepEqual(log, []); // learning consumes the CC

  router.handleMessage({ portId: 'perf-1', portName: 'MPK', data: [0xb9, 1, 127] });
  router.handleMessage({ portId: 'perf-1', portName: 'MPK', data: [0xb0, 1, 64] });
  assert.deepEqual(log, ['fx:lpf:1.00', 'mod:0.50']);

  // Re-learn the same Ch 10 CC 1 onto K2 -> K1 binding is cleared, K2 owns it
  router.startLearnKnob(1);
  router.handleMessage({ portId: 'perf-1', portName: 'MPK', data: [0xb9, 1, 40] });
  log.length = 0;
  router.handleMessage({ portId: 'perf-1', portName: 'MPK', data: [0xb9, 1, 127] });
  assert.deepEqual(log, ['fx:hpf:1.00']);
});

test('loadSavedControllerProfile sanitizes fxCcStart and fxKnobBindings', () => {
  const store = new Map<string, string>();
  const g = globalThis as unknown as { localStorage?: unknown };
  const prior = g.localStorage;
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
  try {
    store.set(
      'mpc_diy_midi_profile_v1',
      JSON.stringify({
        padMapPreset: 'mpk-custom',
        fxCcStart: 999,
        fxKnobBindings: {
          0: { channel: 10, cc: 70, portName: 'MPK' },
          1: { channel: 19, cc: 71 }, // invalid channel
          2: { channel: 1, cc: 200 }, // invalid cc
          8: { channel: 1, cc: 22 }, // invalid knob index
        },
      })
    );
    const loaded = loadSavedControllerProfile();
    assert.equal(loaded.fxCcStart, 120);
    assert.deepEqual(loaded.fxKnobBindings, { 0: { channel: 10, cc: 70, portName: 'MPK' } });
  } finally {
    g.localStorage = prior;
  }
});

test('Epic 7.6: a CC taken by Poly Seq never reaches mod wheel or Perform FX; others pass through', () => {
  const log: string[] = [];
  const profile = createDefaultControllerProfile('mpk-custom');
  const router = new MidiRouter(profile, {
    onNoteOn: () => {}, onNoteOff: () => {}, onPadDown: () => {}, onPadUp: () => {}, onSceneLaunch: () => {},
    onToggleHold: () => {}, onPerformFx: (id, v) => log.push(`fx:${id}`), onModWheel: (n) => log.push(`mod:${n.toFixed(2)}`),
    onPitchBend: () => {}, onTransportAction: () => {},
    onPolyCc: (ch, cc, val) => { log.push(`poly:${ch}:${cc}:${val}`); return cc === 1; },
  });
  router.setResolvedPorts('perf-1', 'ctrl-1');
  router.handleMessage({ portId: 'perf-1', portName: 'p', data: [0xb0, 1, 127] }); // mod wheel CC taken by Poly Seq
  router.handleMessage({ portId: 'perf-1', portName: 'p', data: [0xb0, 2, 64] }); // not taken
  assert.deepEqual(log.filter((l) => l.startsWith('mod')), []);
  assert.deepEqual(log.filter((l) => l.startsWith('poly')), ['poly:1:1:127', 'poly:1:2:64']);
});
