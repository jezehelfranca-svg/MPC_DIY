import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIDI_CLOCK_BYTE,
  MIDI_CLOCK_PPQN,
  MIDI_CONTINUE_BYTE,
  MIDI_SPP_BYTE,
  MIDI_START_BYTE,
  MIDI_STOP_BYTE,
  MidiClockReceiver,
  MidiClockSender,
  TICKS_PER_SPP_BEAT,
  buildSongPositionPointer,
  clockPulseIntervalMs,
  createDefaultMidiSyncConfig,
  detectClockFeedbackRisk,
  isSystemRealtimeMessage,
  parseSongPositionPointer,
  resolveSyncPort,
  sanitizeMidiSyncConfig,
} from './sync';

test('PR 13 · Send: 24 PPQN clock sender tracks 4 bars at 96 BPM with zero cumulative drift and exact Start/Continue/Stop', () => {
  const sent: { bytes: number[]; ts: number }[] = [];
  const sender = new MidiClockSender(
    {
      send: (bytes, ts = 0) => sent.push({ bytes: [...bytes], ts }),
    },
    { lookaheadMs: 50, sendTransport: true, sendIdleClock: false, sendOffsetMs: 0 }
  );

  const bpm = 96;
  const intervalMs = clockPulseIntervalMs(bpm); // 60000 / (96 * 24) = 26.041666... ms
  const fourBarsMs = 16 * (60000 / bpm); // 10,000 ms exactly

  sender.configure({ enabled: true, bpm });
  sender.notifyTransportStart(1000, false);

  // Advance scheduler in 20 ms ticks across 4 full bars
  for (let now = 1020; now <= 1000 + fourBarsMs; now += 20) {
    sender.tick(now);
  }
  sender.notifyTransportStop(1000 + fourBarsMs);

  // First message is Start (0xFA) at 1000 ms
  assert.deepEqual(sent[0].bytes, [MIDI_START_BYTE]);
  assert.equal(sent[0].ts, 1000);

  // Extract all 0xF8 clock pulses within [1000, 1000 + fourBarsMs)
  const clocks = sent.filter((m) => m.bytes[0] === MIDI_CLOCK_BYTE && m.ts < 1000 + fourBarsMs - 0.01);
  // 4 bars = 16 beats * 24 PPQN = 384 exact pulses
  assert.equal(clocks.length, 4 * 4 * MIDI_CLOCK_PPQN);

  // Last pulse in 4 bars (index 383) must sit at exact floating-point target with < 0.01 ms drift
  const expectedLastTs = 1000 + 383 * intervalMs;
  assert.ok(
    Math.abs(clocks[383].ts - expectedLastTs) < 0.01,
    `Expected drift < 0.01 ms, got ${Math.abs(clocks[383].ts - expectedLastTs)} ms`
  );

  // Last message must be Stop (0xFC)
  assert.deepEqual(sent[sent.length - 1].bytes, [MIDI_STOP_BYTE]);

  // Verify Continue sends SPP + 0xFB (not 0xFA)
  const beforeContinue = sent.length;
  sender.notifyTransportStart(15000, true, 16); // bar 2 downbeat (16 sixteenth-note MIDI beats)
  const afterContinue = sent.slice(beforeContinue);
  assert.deepEqual(afterContinue[0].bytes, buildSongPositionPointer(16));
  assert.deepEqual(afterContinue[1].bytes, [MIDI_CONTINUE_BYTE]);
  assert.equal(parseSongPositionPointer(afterContinue[0].bytes), 16);
});

test('PR 13 · Send: idle clock keeps hardware arp / Note Repeat locked while stopped only when enabled', () => {
  const sent: number[][] = [];
  const sender = new MidiClockSender(
    { send: (bytes) => sent.push([...bytes]) },
    { lookaheadMs: 50, sendTransport: true, sendIdleClock: true }
  );

  sender.configure({ enabled: true, bpm: 120 });
  const countIdleOn = sender.tick(500);
  assert.ok(countIdleOn > 0, 'Idle clock should emit 0xF8 pulses while stopped');
  assert.ok(sent.every((m) => m[0] === MIDI_CLOCK_BYTE));

  // Turn idle clock off -> no more pulses while stopped
  sent.length = 0;
  sender.configure({ sendIdleClock: false });
  assert.equal(sender.tick(600), 0);
  assert.equal(sent.length, 0);
});

test('PR 13 · Receive: locks accurately to external master BPM with USB jitter, follows tempo shifts, and handles Start/Continue/Stop/SPP', () => {
  const events: string[] = [];
  let latestBpm = 0;
  let lastSppTick = -1;

  const receiver = new MidiClockReceiver(
    {
      onExternalBpm: (bpm) => {
        latestBpm = bpm;
      },
      onExternalStart: () => events.push('start'),
      onExternalContinue: () => events.push('continue'),
      onExternalStop: () => events.push('stop'),
      onSongPosition: (_beats, tick) => {
        lastSppTick = tick;
        events.push(`spp:${tick}`);
      },
      onClockLost: (reason) => events.push(`lost:${reason}`),
    },
    { receiveTransport: true, clockLossTimeoutMs: 600 }
  );

  receiver.configure({ enabled: true });
  assert.equal(receiver.getStatus().lockState, 'waiting');

  // External master sends Start + 36 pulses at 118 BPM with deterministic +/-0.8 ms USB jitter
  receiver.handleMessage([MIDI_START_BYTE], 1000);
  const dt118 = clockPulseIntervalMs(118);
  let t = 1000;
  for (let i = 0; i < 36; i++) {
    const jitter = ((i % 3) - 1) * 0.8;
    receiver.handleMessage([MIDI_CLOCK_BYTE], t + jitter);
    t += dt118;
  }

  assert.equal(receiver.getStatus().lockState, 'locked');
  assert.ok(Math.abs(latestBpm - 118) < 0.5, `Expected ~118 BPM, got ${latestBpm}`);

  // External master speeds up to 134 BPM over 48 pulses
  const dt134 = clockPulseIntervalMs(134);
  for (let i = 0; i < 48; i++) {
    receiver.handleMessage([MIDI_CLOCK_BYTE], t);
    t += dt134;
  }
  assert.ok(Math.abs(latestBpm - 134) < 0.8, `Expected ~134 BPM after ramp, got ${latestBpm}`);

  // Stop, SPP to bar 3 (32 sixteenth-note MIDI beats = 3840 ticks), and Continue
  receiver.handleMessage([MIDI_STOP_BYTE], t + 10);
  receiver.handleMessage(buildSongPositionPointer(32), t + 20);
  receiver.handleMessage([MIDI_CONTINUE_BYTE], t + 25);

  assert.equal(lastSppTick, 32 * TICKS_PER_SPP_BEAT);
  assert.deepEqual(events, ['start', 'stop', 'spp:3840', 'continue']);
});

test('PR 13 · Clock-loss: timeout and sudden disconnect trigger clear warning, clean stop, and clean recovery', () => {
  const lostReasons: string[] = [];
  const receiver = new MidiClockReceiver(
    {
      onExternalBpm: () => {},
      onExternalStart: () => {},
      onExternalContinue: () => {},
      onExternalStop: () => {},
      onClockLost: (reason) => lostReasons.push(reason),
    },
    { receiveTransport: true, clockLossTimeoutMs: 500 }
  );

  receiver.configure({ enabled: true });
  const dt = clockPulseIntervalMs(120);
  let t = 2000;
  receiver.handleMessage([MIDI_START_BYTE], t);
  for (let i = 0; i < 20; i++) {
    receiver.handleMessage([MIDI_CLOCK_BYTE], t);
    t += dt;
  }
  assert.equal(receiver.getStatus().lockState, 'locked');

  // Within timeout -> still locked
  assert.equal(receiver.checkClockLoss(t + 250), false);
  assert.equal(lostReasons.length, 0);

  // Past 500 ms timeout -> clock lost warning fires once
  assert.equal(receiver.checkClockLoss(t + 650), true);
  assert.equal(lostReasons.length, 1);
  assert.match(lostReasons[0], /timed out/i);
  assert.equal(receiver.getStatus().lockState, 'lost');
  assert.ok(receiver.getStatus().warning);

  // Subsequent watchdog ticks do not spam duplicate clock-loss callbacks
  assert.equal(receiver.checkClockLoss(t + 1200), false);
  assert.equal(lostReasons.length, 1);

  // Fresh pulses recover cleanly to locked
  let t2 = t + 2000;
  for (let i = 0; i < 20; i++) {
    receiver.handleMessage([MIDI_CLOCK_BYTE], t2);
    t2 += dt;
  }
  assert.equal(receiver.getStatus().lockState, 'locked');
  assert.equal(receiver.getStatus().warning, null);

  // Sudden hardware disconnect triggers immediate clock-loss stop
  assert.equal(receiver.handlePortDisconnected('Elektron Digitakt', t2 + 15), true);
  assert.equal(lostReasons.length, 2);
  assert.match(lostReasons[1], /Elektron Digitakt.*disconnected/i);
  assert.equal(receiver.getStatus().lockState, 'lost');
});

test('PR 13 · Feedback prevention: loopback detection, mutual exclusion, port resolution, and config sanitization', () => {
  // Loopback port triggers explicit warning
  const iacWarning = detectClockFeedbackRisk({
    role: 'send',
    clockOutPort: { id: 'out-iac', name: 'IAC Driver Bus 1' },
    clockInPort: null,
    performanceInPort: null,
  });
  assert.ok(iacWarning);
  assert.equal(iacWarning.severity, 'warning');
  assert.equal(iacWarning.code, 'loopback-port');

  // Sending clock to MPK while playing notes from MPK surfaces safe informational notice
  const pairNotice = detectClockFeedbackRisk({
    role: 'send',
    clockOutPort: { id: 'out-mpk', name: 'MPK mini IV MIDI Port' },
    clockInPort: null,
    performanceInPort: { id: 'in-mpk', name: 'MPK mini IV MIDI Port' },
  });
  assert.ok(pairNotice);
  assert.equal(pairNotice.severity, 'info');
  assert.equal(pairNotice.code, 'same-device-pair');

  // Auto-pick avoids IAC loopback & Software Control ports when a real MIDI port exists
  const picked = resolveSyncPort(
    [
      { id: '1', name: 'IAC Driver Bus 1', state: 'connected' },
      { id: '2', name: 'MPK mini IV Software Control', state: 'connected' },
      { id: '3', name: 'MPK mini IV MIDI Port', state: 'connected' },
    ],
    '',
    ''
  );
  assert.equal(picked, '3');

  // Disabled sender never transmits when role is receive
  const emitted: number[][] = [];
  const sender = new MidiClockSender({ send: (b) => emitted.push(b) });
  sender.configure({ enabled: false, bpm: 120 });
  sender.notifyTransportStart(0, false);
  sender.tick(100);
  assert.equal(emitted.length, 0);

  // Disabled receiver ignores incoming clock when role is send
  let started = false;
  const receiver = new MidiClockReceiver({
    onExternalBpm: () => {},
    onExternalStart: () => {
      started = true;
    },
    onExternalContinue: () => {},
    onExternalStop: () => {},
    onClockLost: () => {},
  });
  receiver.configure({ enabled: false });
  assert.equal(receiver.handleMessage([MIDI_START_BYTE], 100), false);
  assert.equal(started, false);
  assert.equal(isSystemRealtimeMessage([MIDI_CLOCK_BYTE]), true);
  assert.equal(isSystemRealtimeMessage([MIDI_SPP_BYTE, 0, 0]), true);
  assert.equal(isSystemRealtimeMessage([0x90, 60, 100]), false);

  // Sanitization clamps out-of-range settings safely
  const sanitized = sanitizeMidiSyncConfig({
    ...createDefaultMidiSyncConfig(),
    role: 'send',
    sendOffsetMs: 999,
    clockLossTimeoutMs: 50,
  });
  assert.equal(sanitized.sendOffsetMs, 50);
  assert.equal(sanitized.clockLossTimeoutMs, 300);
});
