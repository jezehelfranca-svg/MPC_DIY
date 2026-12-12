import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createKnobPickupState,
  evaluateAllAutomationAtTick,
  evaluateAutomationAtTick,
  processKnobPickup,
  recordAutomationPoint,
  switchKnobPage,
  type AutomationLane,
} from './automation';

test('PR 09: Touch automation records tick-stamped points and restores exact interpolated value on seek', () => {
  let lanes: AutomationLane[] = [];
  lanes = recordAutomationPoint(lanes, {
    target: 'fx:lpf',
    label: 'LPF Sweep',
    tick: 0,
    value: 0,
  });
  lanes = recordAutomationPoint(lanes, {
    target: 'fx:lpf',
    label: 'LPF Sweep',
    tick: 1920,
    value: 1,
  });
  lanes = recordAutomationPoint(lanes, {
    target: 'track:trk-drums:mute',
    label: 'Drums Mute',
    kind: 'step',
    tick: 0,
    value: 0,
  });
  lanes = recordAutomationPoint(lanes, {
    target: 'track:trk-drums:mute',
    label: 'Drums Mute',
    kind: 'step',
    tick: 1920,
    value: 1,
  });

  // Midpoint linear interpolation for continuous LPF sweep
  assert.equal(evaluateAutomationAtTick(lanes[0], 960, 0), 0.5);
  assert.equal(evaluateAutomationAtTick(lanes[0], 480, 0), 0.25);

  // Step hold for mute lane (stays 0 until tick 1920, then jumps to 1)
  assert.equal(evaluateAutomationAtTick(lanes[1], 1919, 0), 0);
  assert.equal(evaluateAutomationAtTick(lanes[1], 1920, 0), 1);

  // Seek restoration across all lanes at once
  const atMid = evaluateAllAutomationAtTick(lanes, 960);
  assert.equal(atMid['fx:lpf'], 0.5);
  assert.equal(atMid['track:trk-drums:mute'], 0);
});

test('PR 09: Knob pickup prevents sudden value jumps after page switch and reports pickup direction', () => {
  const initial = createKnobPickupState('perform');
  // Switch to Mixer page where track gain is stored at 0.70
  let pickup = switchKnobPage(initial, 'mixer', { 'trk-chords:gain': 0.7 });

  // Physical knob starts at 0.20 (below 0.70): must NOT jump, direction = 'up'
  const r1 = processKnobPickup({
    state: pickup,
    paramId: 'trk-chords:gain',
    physicalNorm: 0.2,
    storedNorm: 0.7,
    mode: 'pickup',
  });
  assert.equal(r1.applied, false);
  assert.equal(r1.valueNorm, 0.7);
  assert.equal(r1.direction, 'up');
  pickup = r1.nextState;

  // Turn knob upward to 0.50 (still below 0.70): still waiting
  const r2 = processKnobPickup({
    state: pickup,
    paramId: 'trk-chords:gain',
    physicalNorm: 0.5,
    storedNorm: 0.7,
    mode: 'pickup',
  });
  assert.equal(r2.applied, false);
  assert.equal(r2.direction, 'up');
  pickup = r2.nextState;

  // Cross 0.70 -> 0.75: now picked up and applied smoothly!
  const r3 = processKnobPickup({
    state: pickup,
    paramId: 'trk-chords:gain',
    physicalNorm: 0.75,
    storedNorm: 0.7,
    mode: 'pickup',
  });
  assert.equal(r3.applied, true);
  assert.equal(r3.valueNorm, 0.75);
  assert.equal(r3.direction, 'matched');
  pickup = r3.nextState;

  // Subsequent movement applies continuously
  const r4 = processKnobPickup({
    state: pickup,
    paramId: 'trk-chords:gain',
    physicalNorm: 0.4,
    storedNorm: 0.75,
    mode: 'pickup',
  });
  assert.equal(r4.applied, true);
  assert.equal(r4.valueNorm, 0.4);
});
