import test from 'node:test';
import assert from 'node:assert/strict';
import { PolySeqDriver } from './driver';
import { createEvolve, evolveInterval } from './evolve';
import { buildPolyMidi } from './midiExport';
import { sanitizePolyPattern } from './persist';
import { collectEvents, createPlayerState } from './player';
import { SEQUENTIVE_PRESETS } from './presets';
import {
  createLane,
  createPattern,
  createStep,
  LANE_DIVISIONS,
  laneStepSec,
  realignSteps,
  stepNotes,
  toggleStepNote,
} from './types';
import { buildScaleChord } from '../../components/polySeqUi';

test('Sequentive divisions span whole notes (1/1) through dotted 1/32 (1/32D) with exact realign math', () => {
  assert.equal(LANE_DIVISIONS[0], '1/1');
  assert.equal(LANE_DIVISIONS[LANE_DIVISIONS.length - 1], '1/32D');
  // At 60 BPM, 1 beat = 1s -> 1/1 = 4s, 1/4D = 1.5s, 1/8D = 0.75s, 1/32D = 0.1875s
  assert.equal(laneStepSec(60, '1/1'), 4);
  assert.equal(laneStepSec(60, '1/4D'), 1.5);
  assert.equal(laneStepSec(60, '1/8D'), 0.75);
  assert.equal(laneStepSec(60, '1/32D'), 0.1875);

  const a = createLane({ length: 4, division: '1/8D' }); // 3 beats
  const b = createLane({ length: 4, division: '1/4' });  // 4 beats
  assert.equal(realignSteps([a, b]), 12);
});

test('polyphonic step chord stacking, toggling, playback emission, and persistence round-trip', () => {
  let s = createStep();
  assert.deepEqual(stepNotes(s), []);

  s = toggleStepNote(s, 60);
  assert.equal(s.on, true);
  assert.deepEqual(stepNotes(s), [60]);

  s = toggleStepNote(s, 67);
  s = toggleStepNote(s, 64);
  assert.deepEqual(stepNotes(s), [60, 64, 67]);
  assert.equal(s.midi, 60);

  // Removing a single voice leaves the remaining chord intact
  s = toggleStepNote(s, 64);
  assert.deepEqual(stepNotes(s), [60, 67]);

  // Playback emits every stacked chord voice simultaneously on the step
  const l = createLane({ length: 2, division: '1/4', steps: [s, createStep()] });
  const pat = createPattern({ bpm: 60, lanes: [l] });
  const ev = collectEvents(createPlayerState(0), pat, 0.5).filter((e) => e.type === 'note');
  assert.deepEqual(ev.map((e) => e.midi), [60, 67]);

  // Persistence round-trips stacked chord notes cleanly
  const back = sanitizePolyPattern(JSON.parse(JSON.stringify(pat)))!;
  assert.deepEqual(stepNotes(back.lanes[0].steps[0]), [60, 67]);

  // MIDI export encodes stacked chord notes without throwing
  const midiBytes = buildPolyMidi(pat, { cycles: 1 });
  assert.ok(midiBytes.length > 20);
});

test('buildScaleChord stacks diatonic triads and 7ths in the pattern key', () => {
  const cMaj = createPattern({ key: { root: 0, scaleId: 'major' } });
  assert.deepEqual(buildScaleChord(cMaj, 60, 3), [60, 64, 67]);
  assert.deepEqual(buildScaleChord(cMaj, 60, 4), [60, 64, 67, 71]);

  const dDorian = createPattern({ key: { root: 2, scaleId: 'dorian' } });
  assert.deepEqual(buildScaleChord(dDorian, 62, 4), [62, 65, 69, 72]);
});

test('evolution everyLoops interval skips intermediate loops and triggers on every Nth loop', () => {
  const evCfg = createEvolve({
    enabled: { pitch: true, octave: false, probability: false, velocity: false, gate: false, ratchets: false, glide: false, cc: false },
    amount: 1,
    everyLoops: 3,
  });
  assert.equal(evolveInterval(evCfg), 3);

  const l = createLane({
    length: 1,
    division: '1/4',
    steps: [createStep({ on: true, midi: 60 })],
    evolve: evCfg,
  });
  const pat = createPattern({ bpm: 60, seed: 9, key: { root: 0, scaleId: 'major' }, lanes: [l] });
  const st = createPlayerState(0);

  // Collect 4 beats (4 loops of a 1-step 1/4 lane):
  // Loop 0 (t=0), Loop 1 (t=1, after 1st wrap: 1%3!=0), Loop 2 (t=2, after 2nd wrap: 2%3!=0) stay at 60.
  // After 3rd wrap (loopCount=3, 3%3===0), pitch mutates for t=3!
  const notes = collectEvents(st, pat, 3.5).filter((e) => e.type === 'note');
  assert.equal(notes.length, 4);
  assert.equal(notes[0].midi, 60);
  assert.equal(notes[1].midi, 60);
  assert.equal(notes[2].midi, 60);
  assert.notEqual(notes[3].midi, 60);

  // Persistence preserves everyLoops
  const back = sanitizePolyPattern(JSON.parse(JSON.stringify(pat)))!;
  assert.equal(back.lanes[0].evolve?.everyLoops, 3);
});

test('PolySeqDriver supports Next-Bar quantized pattern switching, evolveNow, and resetEvolved', () => {
  let t = 0;
  let active = 'A';
  const patA = createPattern({
    name: 'A',
    bpm: 60, // 1 beat = 1s, 1 bar (4 beats) = 4s
    lanes: [
      createLane({
        id: 'lA',
        length: 1,
        division: '1/4',
        steps: [createStep({ on: true, midi: 60 })],
        evolve: createEvolve({
          enabled: { pitch: true, octave: false, probability: false, velocity: false, gate: false, ratchets: false, glide: false, cc: false },
          amount: 1,
          everyLoops: 16,
        }),
      }),
    ],
  });
  const patB = createPattern({
    name: 'B',
    bpm: 60,
    lanes: [createLane({ id: 'lB', length: 1, division: '1/4', steps: [createStep({ on: true, midi: 72 })] })],
  });

  const heard: { laneId: string; midi: number; time: number }[] = [];
  const driver = new PolySeqDriver(() => (active === 'A' ? patA : patB), {
    now: () => t,
    onEvent: (e) => {
      if (e.type === 'note') heard.push({ laneId: e.laneId, midi: e.midi, time: e.time });
    },
    setTimer: () => 0,
    clearTimer: () => {},
  });

  driver.start(); // startTime = 0.06
  // Manual evolveNow mutates immediately, resetEvolved restores base note 60
  driver.evolveNow('lA');
  const evolvedMidi = driver.snapshotLanes()[0].steps[0].midi;
  assert.notEqual(evolvedMidi, 60);
  driver.resetEvolved('lA');
  assert.equal(driver.snapshotLanes()[0].steps[0].midi, 60);

  // Queue switch to B on the next 4-beat bar boundary (t = 4.06)
  t = 1.0;
  const switchAt = driver.queueSwitch(() => {
    active = 'B';
  }, 4);
  assert.ok(Math.abs(switchAt - 4.06) < 1e-6);
  assert.equal(driver.hasQueuedSwitch, true);

  // At t = 2.0, still playing A
  t = 2.0;
  driver.tick();
  assert.equal(active, 'A');
  assert.equal(driver.hasQueuedSwitch, true);

  // At t = 4.0 (lookahead 4.12 > 4.06), switches cleanly at 4.06 to B!
  t = 4.0;
  driver.tick();
  assert.equal(active, 'B');
  assert.equal(driver.hasQueuedSwitch, false);
  const firstB = heard.find((h) => h.laneId === 'lB');
  assert.ok(firstB && Math.abs(firstB.time - 4.06) < 1e-6 && firstB.midi === 72);

  driver.stop();
});

test('SEQUENTIVE_PRESETS all build valid multi-step polyrhythmic patterns', () => {
  assert.equal(SEQUENTIVE_PRESETS.length, 4);
  for (const preset of SEQUENTIVE_PRESETS) {
    const p = preset.build();
    assert.ok(p.lanes.length >= 1);
    assert.ok(realignSteps(p.lanes) > 0);
    const ev = collectEvents(createPlayerState(0), p, 4);
    assert.ok(ev.length > 0, `Preset ${preset.name} produced no events`);
  }
});
