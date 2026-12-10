import test from 'node:test';
import assert from 'node:assert/strict';
import {
  noteNameToMidi,
  midiNumberToNoteName,
  noteNameToFreq,
  mirrorNoteDAFlat,
  resolveMirroredNotes,
  semitonesToPlaybackRate,
  pickArpNote,
  getSixteenLevelsOverride,
} from './musicTheory';
import {
  DEFAULT_PATCH,
  PRESET_PATCHES,
  sanitizePatch,
  runOfflineSoundDesigner,
  type SynthPatch,
} from './patchDesigner';
import {
  getStepDurationMs,
  getSwingOffsetMs,
  getNoteRepeatIntervalMs,
  computeSampleSlices,
  quantizeTimeToStep,
  toggleTrackStep,
  createDefaultPadConfigs,
  DEMO_SEQUENCES,
} from './sequencerLogic';

test('MIDI note name conversion and frequency math', () => {
  assert.equal(noteNameToMidi('A4'), 69);
  assert.equal(noteNameToMidi('C4'), 60);
  assert.equal(midiNumberToNoteName(60), 'C4');
  assert.equal(midiNumberToNoteName(69), 'A4');
  assert.ok(Math.abs(noteNameToFreq('A4') - 440) < 0.001);
  assert.ok(Math.abs(noteNameToFreq('A3') - 220) < 0.001);
});

test('D-Ab mirror reflection preserves pivot D4 and inverts intervals', () => {
  assert.equal(mirrorNoteDAFlat('D4'), 'D4');
  // E4 (+2 from D4) mirrors to C4 (-2 from D4)
  assert.equal(mirrorNoteDAFlat('E4'), 'C4');
  // G4 (+5 from D4) mirrors to A3 (-5 from D4)
  assert.equal(mirrorNoteDAFlat('G4'), 'A3');
  assert.deepEqual(resolveMirroredNotes('E4', 'dual'), ['E4', 'C4']);
  assert.deepEqual(resolveMirroredNotes('D4', 'dual'), ['D4']);
});

test('16 Levels mapping calculates tune, velocity, and filter sweeps accurately', () => {
  const centerTune = getSixteenLevelsOverride(7, 'tune', 0, 0.9, 12000);
  assert.equal(centerTune.tuneSemitones, 0);
  assert.equal(centerTune.displayValue, '+0 st');

  const topTune = getSixteenLevelsOverride(15, 'tune', 0, 0.9, 12000);
  assert.equal(topTune.tuneSemitones, 8);

  const lowVel = getSixteenLevelsOverride(0, 'velocity', 0, 0.9, 12000);
  const highVel = getSixteenLevelsOverride(15, 'velocity', 0, 0.9, 12000);
  assert.equal(lowVel.velocity, 0.15);
  assert.equal(highVel.velocity, 1);

  const lowFilter = getSixteenLevelsOverride(0, 'filter', 0, 0.9, 12000);
  const highFilter = getSixteenLevelsOverride(15, 'filter', 0, 0.9, 12000);
  assert.equal(lowFilter.filterCutoff, 280);
  assert.equal(highFilter.filterCutoff, 14000);
});

test('Semitones to playback rate matches chromatic octave scaling', () => {
  assert.ok(Math.abs(semitonesToPlaybackRate(12) - 2) < 0.0001);
  assert.ok(Math.abs(semitonesToPlaybackRate(-12) - 0.5) < 0.0001);
  assert.ok(Math.abs(semitonesToPlaybackRate(0, 0) - 1) < 0.0001);
});

test('Arpeggiator picks up, down, up-down, and expanded patterns deterministically', () => {
  const pool = ['C3', 'E3', 'G3'];
  assert.equal(pickArpNote(pool, 0, 'up'), 'C3');
  assert.equal(pickArpNote(pool, 2, 'up'), 'G3');
  assert.equal(pickArpNote(pool, 0, 'down'), 'G3');
  assert.equal(pickArpNote(pool, 2, 'down'), 'C3');
  // updown cycle for 3 notes: 0, 1, 2, 1, 0, ...
  assert.equal(pickArpNote(pool, 3, 'updown'), 'E3');
  // downup cycle for 3 notes: 2, 1, 0, 1, ...
  assert.deepEqual([0, 1, 2, 3].map((i) => pickArpNote(pool, i, 'downup')), ['G3', 'E3', 'C3', 'E3']);
  // updownRepeat (Juno inclusive): 0, 1, 2, 2, 1, 0
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => pickArpNote(pool, i, 'updownRepeat')), ['C3', 'E3', 'G3', 'G3', 'E3', 'C3']);
  // converge & diverge over 4 notes
  const pool4 = ['C3', 'E3', 'G3', 'B3'];
  assert.deepEqual([0, 1, 2, 3].map((i) => pickArpNote(pool4, i, 'converge')), ['C3', 'B3', 'E3', 'G3']);
  assert.deepEqual([0, 1, 2, 3].map((i) => pickArpNote(pool4, i, 'diverge')), ['G3', 'E3', 'B3', 'C3']);
  // thumb & pinky pedals
  assert.deepEqual([0, 1, 2, 3].map((i) => pickArpNote(pool, i, 'thumb')), ['C3', 'E3', 'C3', 'G3']);
  assert.deepEqual([0, 1, 2, 3].map((i) => pickArpNote(pool, i, 'pinky')), ['C3', 'G3', 'E3', 'G3']);
  // brokenThirds, stepBack, doubleTap
  assert.deepEqual([0, 1, 2, 3].map((i) => pickArpNote(pool4, i, 'brokenThirds')), ['C3', 'G3', 'E3', 'B3']);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => pickArpNote(pool4, i, 'stepBack')), ['C3', 'E3', 'G3', 'E3', 'G3', 'B3']);
  assert.deepEqual([0, 1, 2, 3].map((i) => pickArpNote(pool, i, 'doubleTap')), ['C3', 'C3', 'E3', 'E3']);
});

test('Offline sound designer generates structured clamped patches from prompts', () => {
  const acidBass = runOfflineSoundDesigner('Punchy dark acid synth bass with resonance', DEFAULT_PATCH);
  assert.ok(acidBass.filter.Q >= 7.5);
  assert.ok(acidBass.filter.frequency < 500);
  assert.equal(acidBass.envelope.attack, 0.008);

  const sanitized = sanitizePatch({
    name: 'Extreme',
    oscillator: { type: 'invalid', spread: 999 },
    filter: { frequency: 999999, Q: -5 },
    effects: { reverb: 5 },
  });
  assert.equal(sanitized.oscillator.type, 'fatsawtooth');
  assert.equal(sanitized.oscillator.spread, 60);
  assert.equal(sanitized.filter.frequency, 14000);
  assert.equal(sanitized.filter.Q, 0.5);
  assert.equal(sanitized.effects.reverb, 0.95);
});

test('EDM presets survive sanitizing and are selected by name or signature genre', () => {
  const prompts: Record<string, string[]> = {
    electronight: ['Electronight', 'retrowave', 'dark synthwave', 'cyber trance'],
    acidParty: ['Acid Party', 'future rave', 'electro house', 'acid big room', 'acid big-room'],
    aliveMau5: ['Alive Mau5', 'deadmau5', 'progressive house'],
    angryMan: ['Angry Man', 'dubstep', 'neuro bass', 'dark electro'],
    asperasHelix: ['Asperas Helix', 'melodic techno', 'cinematic electronica'],
    blackAshes: ['Black Ashes', 'darkwave', 'industrial edm'],
    brassCarnival: ['Brass Carnival', 'funk house', 'electro swing'],
    brazilianFlow: ['Brazilian Flow', 'bass house', 'funk carioca', 'tribal groove'],
    brokenBits: ['Broken Bits', 'glitch hop', 'idm', 'experimental bass'],
    catchMe: ['Catch Me', 'future bass', 'chill edm', 'popwave'],
    chasingCar: ['Chasing Car', 'melodic house', 'festival anthem'],
    coinSweeper: ['Coin Sweeper', '8-bit edm'],
  };
  // Fields that tone words such as "dark" or "acid" never modify, so they identify the base preset.
  const fingerprint = (patch: SynthPatch) => ({
    oscillator: patch.oscillator,
    decay: patch.envelope.decay,
    sustain: patch.envelope.sustain,
    filterType: patch.filter.type,
    envOctaves: patch.filter.envOctaves,
    distortion: patch.effects.distortion,
  });

  assert.equal(Object.keys(prompts).length, 12);
  for (const [key, phrases] of Object.entries(prompts)) {
    const preset = PRESET_PATCHES[key];
    assert.ok(preset, `missing preset ${key}`);
    assert.deepEqual(sanitizePatch(preset), preset, `${key} was altered by sanitizePatch`);
    for (const phrase of phrases) {
      const designed = runOfflineSoundDesigner(phrase, DEFAULT_PATCH);
      assert.deepEqual(fingerprint(designed), fingerprint(preset), `"${phrase}" should select ${key}`);
    }
  }

  // An explicit patch name beats another preset's genre phrase.
  const named = runOfflineSoundDesigner('Chasing Car progressive house', DEFAULT_PATCH);
  assert.deepEqual(fingerprint(named), fingerprint(PRESET_PATCHES.chasingCar));

  // Generic prompts still resolve to the original base presets.
  const genericBass = runOfflineSoundDesigner('Punchy dark acid synth bass with resonance', DEFAULT_PATCH);
  assert.deepEqual(fingerprint(genericBass), fingerprint(PRESET_PATCHES.bass));
  const genericLead = runOfflineSoundDesigner('Retro 8-bit square arcade lead', DEFAULT_PATCH);
  assert.equal(genericLead.envelope.sustain, PRESET_PATCHES.lead.envelope.sustain);
});

test('MPC sequencer swing, note repeat, sample slicing, and quantize math', () => {
  assert.equal(getStepDurationMs(120, 4), 125);
  // Even steps never receive swing delay; 50% swing yields 0ms delay
  assert.equal(getSwingOffsetMs(0, 120, 62), 0);
  assert.equal(getSwingOffsetMs(1, 120, 50), 0);
  assert.ok(getSwingOffsetMs(1, 120, 62) > 15);

  assert.equal(getNoteRepeatIntervalMs(120, '16n'), 125);
  assert.equal(getNoteRepeatIntervalMs(120, '8n'), 250);
  assert.equal(getNoteRepeatIntervalMs(120, '32n'), 62.5);

  const slices = computeSampleSlices(0.1, 0.9, 8);
  assert.equal(slices.length, 8);
  assert.equal(slices[0].startNorm, 0.1);
  assert.equal(slices[7].endNorm, 0.9);

  assert.equal(quantizeTimeToStep(252, 120, 16), 2);

  const banks = createDefaultPadConfigs();
  assert.equal(banks.A.length, 16);
  assert.equal(banks.B.length, 16);
  assert.equal(banks.C.length, 16);
  assert.equal(banks.D.length, 16);

  const track = DEMO_SEQUENCES[0].tracks[0];
  const toggled = toggleTrackStep(track, 1, 0.85);
  assert.equal(toggled.steps[1], 0.85);
  const toggledBack = toggleTrackStep(toggled, 1, 0.85);
  assert.equal(toggledBack.steps[1], 0);
});

test('PCM to WAV Data URI encoder produces valid RIFF/WAVE header', async () => {
  const { encodePcmToWavDataUri } = await import('./audioEngine');
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
  const uri = encodePcmToWavDataUri(samples, 22050);
  assert.ok(uri.startsWith('data:audio/wav;base64,'));
  const raw = Buffer.from(uri.slice('data:audio/wav;base64,'.length), 'base64');
  assert.equal(raw.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(raw.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(raw.length, 44 + samples.length * 2);
});

test('Chord progression recording creates Chord Prog track, stores per-step chords, and calculates gate', async () => {
  const {
    recordChordToSequence,
    toggleChordProgStep,
    getNextChordStepCursor,
    getChordGateSteps,
  } = await import('./sequencerLogic');

  const baseSeq = JSON.parse(JSON.stringify(DEMO_SEQUENCES[0]));
  const cMaj9 = { symbol: 'Cmaj9', notes: ['C3', 'E3', 'G3', 'B3', 'D4'], padIndex: 0 };
  const aMin11 = { symbol: 'Am11', notes: ['A2', 'C3', 'E3', 'G3', 'D4'], padIndex: 5 };

  let next = recordChordToSequence(baseSeq, 0, cMaj9, 0.9);
  next = recordChordToSequence(next, 4, aMin11, 0.85);

  const chordTracks = next.tracks.filter((t) => t.type === 'chordProg');
  assert.equal(chordTracks.length, 1);
  const track = chordTracks[0];
  assert.equal(track.steps[0], 0.9);
  assert.equal(track.stepChords?.[0]?.symbol, 'Cmaj9');
  assert.equal(track.steps[4], 0.85);
  assert.equal(track.stepChords?.[4]?.symbol, 'Am11');
  assert.equal(getChordGateSteps(track, 0), 4);
  assert.equal(getChordGateSteps(track, 4), 12);
  assert.equal(getNextChordStepCursor(0, 4, 16), 4);
  assert.equal(getNextChordStepCursor(12, 4, 16), 0);

  const cleared = toggleChordProgStep(track, 4, cMaj9, 0.85);
  assert.equal(cleared.steps[4], 0);
  assert.equal(cleared.stepChords?.[4], null);
});

test('Stereo WAV encoder and sequence schedule produce valid 16-bit stereo RIFF/WAVE binary', async () => {
  const { encodeStereoPcmToWav, computeSequenceSchedule, buildWavFilename } = await import('./wavExporter');
  const left = new Float32Array([0, 0.5, -0.5, 1]);
  const right = new Float32Array([0, -0.25, 0.25, -1]);
  const wav = encodeStereoPcmToWav(left, right, 44100);

  // Header checks: RIFF, WAVE, 2 channels, 44100 Hz, 16-bit PCM, 4 frames * 4 bytes = 16 data bytes
  const buf = Buffer.from(wav);
  assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(buf.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(buf.readUInt16LE(22), 2);
  assert.equal(buf.readUInt32LE(24), 44100);
  assert.equal(buf.readUInt16LE(34), 16);
  assert.equal(buf.readUInt32LE(40), 16);
  assert.equal(buf.length, 60);

  const sched = computeSequenceSchedule(DEMO_SEQUENCES[0], 120, 60, 2);
  assert.equal(sched.events.length, 32);
  assert.equal(sched.loopDurationSec, 2);
  assert.equal(sched.totalDurationSec, 4);
  assert.ok(sched.events[1].timeSec > sched.events[0].timeSec + 0.125); // swing delays odd step

  assert.equal(buildWavFilename('Boom Bap 92', 92, 2), 'mpc-boom-bap-92-92bpm-2bar.wav');
});

test('Multi-bar sequence doubling and 16-Levels pitch recording preserve groove and per-step tune', async () => {
  const {
    createDefaultPadConfigs,
    doubleSequenceLength,
    setSequenceBarLength,
    recordPadStepToSequence,
  } = await import('./sequencerLogic');

  const pad = createDefaultPadConfigs().A[15]; // A16 Sub Bass Drop
  let seq = JSON.parse(JSON.stringify(DEMO_SEQUENCES[0]));
  assert.equal(seq.stepsCount, 16);

  // Record a pitched 16-Levels bassline note at step 0 (+5 st) and step 6 (-2 st)
  seq = recordPadStepToSequence(seq, pad, 0, 0.92, { tuneSemitones: 5 });
  seq = recordPadStepToSequence(seq, pad, 6, 0.85, { tuneSemitones: -2 });
  const subTrack = seq.tracks.find((t: any) => t.padId === 'A16');
  assert.ok(subTrack);
  assert.equal(subTrack.stepTunes[0], 5);
  assert.equal(subTrack.stepTunes[6], -2);

  // Double sequence length 1 -> 2 bars (32 steps) and verify groove + pitch duplicated to Bar 2
  const twoBar = doubleSequenceLength(seq);
  assert.equal(twoBar.stepsCount, 32);
  const subTwoBar = twoBar.tracks.find((t: any) => t.padId === 'A16');
  assert.equal(subTwoBar?.steps.length, 32);
  assert.equal(subTwoBar?.stepTunes?.[16], 5);
  assert.equal(subTwoBar?.stepTunes?.[22], -2);

  // Expand to 4 bars (64 steps) and shrink back to 1 bar
  const fourBar = setSequenceBarLength(twoBar, 4);
  assert.equal(fourBar.stepsCount, 64);
  assert.equal(fourBar.tracks[0].steps.length, 64);
  const oneBar = setSequenceBarLength(fourBar, 1);
  assert.equal(oneBar.stepsCount, 16);
});

test('Transient Auto-Chop detects sharp drum attacks and Song Mode schedules multi-sequence chains', async () => {
  const {
    computeTransientSlices,
    computeSongTotalBars,
    createDefaultSongBlocks,
  } = await import('./sequencerLogic');
  const { computeSongSchedule } = await import('./wavExporter');

  // Synthesize a peak array with 4 distinct sharp drum hits at bins 10, 45, 85, 130
  const peaks = Array<number>(160).fill(0.05);
  for (const hit of [10, 45, 85, 130]) {
    peaks[hit] = 0.95;
    peaks[hit + 1] = 0.65;
    peaks[hit + 2] = 0.35;
  }

  const slices = computeTransientSlices(peaks, 0, 1, 0.6, 8);
  assert.ok(slices.length >= 3 && slices.length <= 8);
  assert.equal(slices[0].startNorm, 0);
  assert.equal(slices[slices.length - 1].endNorm, 1);
  for (let i = 1; i < slices.length; i++) {
    assert.ok(slices[i].startNorm >= slices[i - 1].endNorm - 0.001);
  }

  const blocks = createDefaultSongBlocks(); // 2 + 1 + 1 = 4 bars
  assert.equal(computeSongTotalBars(blocks, DEMO_SEQUENCES), 4);
  const songSched = computeSongSchedule(blocks, DEMO_SEQUENCES, 120, 50);
  assert.equal(songSched.totalBars, 4);
  assert.equal(songSched.events.length, 64);
  assert.equal(songSched.totalDurationSec, 8);
});

test('Chop Arranger randomizes, locks, swaps, mutates, and stamps rearranged chops into Sequencer', async () => {
  const {
    createLinearChopArrangement,
    randomizeChopArrangement,
    mutateChopArrangement,
    swapChopSlots,
    shiftChopArrangement,
    applyChopArrangementToSequence,
  } = await import('./chopArranger');
  const { computeSampleSlices, createDefaultPadConfigs } = await import('./sequencerLogic');

  // Deterministic PRNG for repeatable unit assertions
  let seed = 42;
  const rng = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const linear = createLinearChopArrangement(8, 8);
  assert.deepEqual(
    linear.map((s) => s.sliceIndex),
    [0, 1, 2, 3, 4, 5, 6, 7]
  );

  // Lock slot 0 at slice 0, then randomize — slot 0 must stay locked
  linear[0].locked = true;
  const shuffled = randomizeChopArrangement(linear, 8, 'shuffle', rng);
  assert.equal(shuffled[0].sliceIndex, 0);
  assert.equal(shuffled[0].locked, true);
  assert.notDeepEqual(
    shuffled.map((s) => s.sliceIndex),
    [0, 1, 2, 3, 4, 5, 6, 7]
  );

  // Swap slot 1 and slot 2
  const swapped = swapChopSlots(shuffled, 1, 2);
  assert.equal(swapped[1].sliceIndex, shuffled[2].sliceIndex);
  assert.equal(swapped[2].sliceIndex, shuffled[1].sliceIndex);

  // Rotate right by 1
  const shifted = shiftChopArrangement(swapped, 1);
  assert.equal(shifted[0].sliceIndex, swapped[7].sliceIndex);

  // Mutate respects locked slots
  const mutated = mutateChopArrangement(shuffled, 8, rng);
  assert.equal(mutated[0].sliceIndex, 0);

  // Reverse flip style generates reversed or pitched chops
  const revFlip = randomizeChopArrangement(createLinearChopArrangement(8, 8), 8, 'reverseFlip', rng);
  assert.ok(revFlip.some((s) => s.reverse || s.pitch !== 0));

  // Stamp rearranged chops into SequencePattern using Bank C slice pads
  const bankC = createDefaultPadConfigs().C;
  const slices = computeSampleSlices(0, 1, 8);
  const customSlots = createLinearChopArrangement(8, 8);
  customSlots[0].sliceIndex = 3;
  customSlots[0].pitch = 2;
  customSlots[1].muted = true;
  const stamped = applyChopArrangementToSequence(DEMO_SEQUENCES[0], customSlots, slices, bankC);
  const c04Track = stamped.tracks.find((t) => t.padId === 'C04');
  assert.ok(c04Track);
  assert.ok(c04Track.steps[0] > 0);
  assert.equal(c04Track.stepTunes?.[0], 2);
});




test('Layer stacks play sequences together, loop shorter layers, and merge down', async () => {
  const {
    resolveLayerStack,
    getStackLengthSteps,
    getLayerStepIndex,
    toggleLayerSlot,
    updateLayerSlot,
    mergeLayerStack,
    setSequenceBarLength,
    computeSongTotalBars,
  } = await import('./sequencerLogic');
  const { computeSequenceSchedule, computeSongSchedule } = await import('./wavExporter');

  const drums = DEMO_SEQUENCES[0]; // 1 bar, uses A01
  const chords = setSequenceBarLength(DEMO_SEQUENCES[1], 4); // 4 bars
  const trap = DEMO_SEQUENCES[2]; // 1 bar, also uses A01
  const seqs = [drums, chords, trap];

  // Toggle on/off and per-layer controls
  let layers = toggleLayerSlot([], chords.id);
  layers = toggleLayerSlot(layers, trap.id);
  assert.deepEqual(layers.map((l) => l.seqId), [chords.id, trap.id]);
  layers = updateLayerSlot(layers, trap.id, { volume: 5 });
  assert.equal(layers[1].volume, 1.2); // clamped
  assert.deepEqual(toggleLayerSlot(layers, chords.id).map((l) => l.seqId), [trap.id]);

  // Main first, duplicates of main and muted layers dropped, missing ids ignored
  const stack = resolveLayerStack(drums.id, [
    { seqId: drums.id, muted: false, volume: 1 },
    { seqId: chords.id, muted: false, volume: 0.5 },
    { seqId: trap.id, muted: true, volume: 1 },
    { seqId: 'gone', muted: false, volume: 1 },
  ], seqs);
  assert.deepEqual(stack.map((l) => l.seq.id), [drums.id, chords.id]);
  assert.equal(stack[0].isMain, true);
  assert.equal(stack[1].volume, 0.5);

  // Longest layer sets the loop; the 1-bar layer repeats underneath
  assert.equal(getStackLengthSteps(stack), 64);
  assert.equal(getLayerStepIndex(37, drums), 5);
  assert.equal(getLayerStepIndex(37, chords), 37);

  // Sequence WAV schedule renders one event per layer per step
  const sched = computeSequenceSchedule(drums, 120, 50, 4, stack.slice(1));
  assert.equal(sched.events.length, 64 * 2);
  assert.equal(sched.loopDurationSec, 8);
  const chordEv = sched.events.find((e) => e.sequence === chords && e.stepIdx === 20);
  assert.equal(chordEv?.velocityScale, 0.5);

  // Song scenes: block length = longest layer
  const blocks = [
    { id: 'b1', seqId: drums.id, repeats: 1, layers: [{ seqId: chords.id, muted: false, volume: 1 }] },
    { id: 'b2', seqId: trap.id, repeats: 2 },
  ];
  assert.equal(computeSongTotalBars(blocks, seqs), 4 + 2);
  const song = computeSongSchedule(blocks, seqs, 120, 50);
  assert.equal(song.totalBars, 6);
  assert.equal(song.events.length, 64 * 2 + 32);
  assert.equal(song.totalDurationSec, 12);

  // Merge down: tiled to the longest layer, shared pads combined, volume baked in
  const both = resolveLayerStack(drums.id, [{ seqId: trap.id, muted: false, volume: 0.5 }], seqs);
  const merged = mergeLayerStack(both, { id: 'm', name: 'Merged' })!;
  assert.equal(merged.stepsCount, 16);
  const kickTracks = merged.tracks.filter((t) => t.padId === 'A01');
  assert.equal(kickTracks.length, 1);
  // drums kick hits step 0 at 1.0; trap kick adds step 6 at 0.9 * 0.5
  assert.equal(kickTracks[0].steps[0], 1);
  assert.equal(kickTracks[0].steps[6], 0.45);
  assert.equal(kickTracks[0].steps[7], 0.82);
  // Originals are untouched
  assert.equal(drums.tracks[0].steps[6], 0);

  const mergedLong = mergeLayerStack(stack)!;
  assert.equal(mergedLong.stepsCount, 64);
  const hat = mergedLong.tracks.find((t) => t.padId === 'A05')!;
  assert.equal(hat.steps[16], hat.steps[0]); // 1-bar hat pattern tiled across 4 bars

  // Merge Down keeps a short chord track's gate instead of letting tiling stretch it
  const { getChordGateSteps } = await import('./sequencerLogic');
  const oneChord = {
    ...drums,
    id: 'one-chord',
    tracks: [{
      id: 'cp', label: 'Chord Prog', type: 'chordProg' as const, color: 'violet' as const, muted: false,
      steps: [0.8, ...Array(15).fill(0)],
      stepChords: [{ symbol: 'C', notes: ['C3', 'E3', 'G3'], padIndex: 0 }, ...Array(15).fill(null)],
    }],
  };
  assert.equal(getChordGateSteps(oneChord.tracks[0], 0), 8);
  const withChord = mergeLayerStack([
    { seq: chords, volume: 1, isMain: true },
    { seq: oneChord, volume: 1, isMain: false },
  ])!;
  const mergedChord = withChord.tracks.find((t) => t.type === 'chordProg')!;
  assert.equal(getChordGateSteps(mergedChord, 0), 16); // tiling alone would double it
  assert.equal(mergedChord.stepGates?.[0], 8);
  assert.equal(mergedChord.stepGates?.[48], 8);
  assert.equal(mergedChord.stepGates?.[1], null);
});

test('Song flow graph chains blocks in play order, shows layers and loops back', async () => {
  const {
    computeSongFlow,
    computeLiveFlow,
    getFlowNodeProgress,
    reorderSongBlocks,
    getDropIndexForPoint,
    getFlowNodesPerRow,
    fitFlowToViewport,
    panToShowNode,
    FLOW_NODE_WIDTH,
    FLOW_NODE_GAP,
    FLOW_PADDING,
  } = await import('./flowLayout');
  const { setSequenceBarLength } = await import('./sequencerLogic');

  const drums = DEMO_SEQUENCES[0];
  const keys = setSequenceBarLength(DEMO_SEQUENCES[1], 2);
  const seqs = [drums, keys, DEMO_SEQUENCES[2]];
  const blocks = [
    { id: 'intro', seqId: drums.id, repeats: 2 },
    { id: 'verse', seqId: drums.id, repeats: 1, layers: [{ seqId: keys.id, muted: false, volume: 0.8 }] },
    { id: 'gone', seqId: 'deleted-seq', repeats: 1 },
  ];

  const g = computeSongFlow(blocks, seqs);
  assert.deepEqual(g.nodes.map((n) => n.id), ['intro', 'verse', 'gone']);
  assert.deepEqual(g.nodes.map((n) => n.index), [0, 1, 2]);
  // left to right with a fixed pitch
  assert.equal(g.nodes[1].x - g.nodes[0].x, FLOW_NODE_WIDTH + FLOW_NODE_GAP);
  // bars: intro 1 bar x2, verse stack is 2 bars (keys layer), missing block plays nothing
  assert.deepEqual(g.nodes.map((n) => [n.bars, n.repeats, n.totalBars, n.startBar]), [
    [1, 2, 2, 0],
    [2, 1, 2, 2],
    [1, 1, 0, 4],
  ]);
  assert.equal(g.totalBars, 4);
  assert.equal(g.nodes[1].layers.length, 1);
  assert.equal(g.nodes[1].layers[0].name, keys.name);
  assert.equal(g.nodes[1].height > g.nodes[0].height, true);
  assert.equal(g.nodes[2].missing, true);
  // arrows: two "next" arrows plus one loop back from last to first
  assert.deepEqual(g.edges.map((e) => [e.kind, e.from, e.to]), [
    ['next', 'intro', 'verse'],
    ['next', 'verse', 'gone'],
    ['loop', 'gone', 'intro'],
  ]);
  assert.ok(g.edges[0].path.startsWith(`M ${g.nodes[0].x + FLOW_NODE_WIDTH} `));
  assert.ok(g.height > g.nodes[1].y + g.nodes[1].height);

  // Empty song: no nodes or arrows
  const empty = computeSongFlow([], seqs);
  assert.equal(empty.nodes.length, 0);
  assert.equal(empty.edges.length, 0);

  // Live mode: one node, layers attached, no song loop arrow
  const live = computeLiveFlow(drums, [{ seqId: keys.id, muted: true, volume: 1 }], seqs);
  assert.equal(live.nodes.length, 1);
  assert.equal(live.nodes[0].bars, 1); // muted layer doesn't lengthen the loop
  assert.equal(live.nodes[0].layers[0].muted, true);
  assert.equal(live.edges.length, 0);

  // Progress counts every repeat
  assert.equal(getFlowNodeProgress(g.nodes[0], 0, 15), 0.5);
  assert.equal(getFlowNodeProgress(g.nodes[0], 1, 15), 1);
  assert.equal(getFlowNodeProgress(g.nodes[1], 0, 0), 1 / 32);

  // Drag-to-reorder helpers
  assert.deepEqual(reorderSongBlocks(blocks, 0, 2).map((b) => b.id), ['verse', 'gone', 'intro']);
  assert.equal(reorderSongBlocks(blocks, 1, 1), blocks);
  const pitch = FLOW_NODE_WIDTH + FLOW_NODE_GAP;
  const n0 = g.nodes[0];
  const cy = n0.y + n0.height / 2;
  assert.equal(getDropIndexForPoint(g, n0.x + 100, cy), 0);
  assert.equal(getDropIndexForPoint(g, n0.x + 100 + pitch * 1.4, cy), 1);
  assert.equal(getDropIndexForPoint(g, n0.x + pitch * 9, cy), 2);
  assert.equal(getDropIndexForPoint(g, -500, cy), 0);

  // Wrapping: 5 blocks, 2 per row -> 3 rows, arrows wrap between rows
  const many = Array.from({ length: 5 }, (_, i) => ({ id: `b${i}`, seqId: drums.id, repeats: 1 }));
  assert.equal(getFlowNodesPerRow(FLOW_PADDING * 2 + 60 + FLOW_NODE_WIDTH * 2 + FLOW_NODE_GAP), 2);
  assert.equal(getFlowNodesPerRow(10), 1);
  const wrapped = computeSongFlow(many, seqs, 2);
  assert.equal(wrapped.perRow, 2);
  assert.deepEqual(wrapped.nodes.map((n) => n.x === wrapped.nodes[0].x), [true, false, true, false, true]);
  assert.ok(wrapped.nodes[2].y > wrapped.nodes[0].y);
  assert.ok(wrapped.nodes[4].y > wrapped.nodes[2].y);
  assert.equal(wrapped.edges.filter((e) => e.kind === 'next').length, 4);
  assert.equal(wrapped.edges.filter((e) => e.kind === 'loop').length, 1);
  assert.ok(wrapped.width < g.width + pitch); // narrower than the unwrapped chain
  // dropping onto the second row picks a second-row slot
  const r1 = wrapped.nodes[3];
  assert.equal(getDropIndexForPoint(wrapped, r1.x + 100, r1.y + r1.height / 2), 3);

  const fit = fitFlowToViewport({ width: 2000, height: 400 }, 1000, 400);
  assert.equal(fit.zoom, 0.5);
  assert.equal(fit.panX, 0);
  assert.equal(fit.panY, 100);
  // Auto-fit keeps nodes readable: a long chain starts at the left instead of shrinking
  const readable = fitFlowToViewport({ width: 2000, height: 400 }, 1000, 400, 0.75);
  assert.equal(readable.zoom, 0.75);
  assert.equal(readable.panX, 16);
  const v0 = { zoom: 1, panX: 0, panY: 0 };
  assert.equal(panToShowNode({ x: 100, y: 50, width: 200, height: 100 }, v0, 900, 400), null);
  assert.deepEqual(panToShowNode({ x: 1500, y: 50, width: 200, height: 100 }, v0, 900, 400), { panX: 300 - 1500, panY: 0 });
  assert.deepEqual(panToShowNode({ x: 100, y: 600, width: 200, height: 100 }, v0, 900, 400), { panX: 0, panY: 200 - 650 });
});

test('Live recording filename uses bpm and local timestamp', async () => {
  const { buildLiveRecordingFilename } = await import('./wavExporter');
  assert.equal(
    buildLiveRecordingFilename(92.4, new Date(2026, 0, 5, 7, 8, 9)),
    'mpc-live-92bpm-20260105-070809.wav'
  );
});

test('Sound Design Library contains all deduplicated catalog entries with valid sanitized DSP patches', async () => {
  const {
    SOUND_DESIGN_CATALOG,
    SOUND_DESIGN_CATEGORIES,
    HARMONY_SOUND_DESIGNS,
    buildSoundDesignPatch,
    filterSoundDesigns,
    findSoundDesignByName,
    getSoundDesignPatchById,
  } = await import('./soundDesignCatalog');

  assert.ok(SOUND_DESIGN_CATALOG.length > 1520, `expected >1520 sounds, got ${SOUND_DESIGN_CATALOG.length}`);
  assert.equal(
    new Set(SOUND_DESIGN_CATALOG.map((e) => e.id)).size,
    SOUND_DESIGN_CATALOG.length,
    'every sound design id must be unique'
  );
  assert.equal(
    new Set(SOUND_DESIGN_CATALOG.map((e) => e.name.toLowerCase())).size,
    SOUND_DESIGN_CATALOG.length,
    'every sound design name must be deduplicated'
  );
  assert.equal(HARMONY_SOUND_DESIGNS.length, SOUND_DESIGN_CATALOG.length - 12);

  // Every category is populated
  for (const cat of SOUND_DESIGN_CATEGORIES) {
    const inCat = filterSoundDesigns(SOUND_DESIGN_CATALOG, cat.id, '');
    assert.ok(inCat.length > 20, `expected >20 sounds in ${cat.id}, got ${inCat.length}`);
  }

  // Every single catalog entry synthesizes into an idempotently valid SynthPatch
  for (const entry of SOUND_DESIGN_CATALOG) {
    assert.ok(entry.name.length > 0);
    assert.ok(entry.description.length > 0);
    const built = buildSoundDesignPatch(entry);
    assert.deepEqual(sanitizePatch(built), built, `${entry.name} failed sanitizePatch idempotence`);
  }

  // Handcrafted matches preserve authored DSP parameters
  const acidParty = findSoundDesignByName('Acid Party');
  assert.ok(acidParty);
  const acidPatch = getSoundDesignPatchById(acidParty.id)!;
  assert.equal(acidPatch.filter.Q, PRESET_PATCHES.acidParty.filter.Q);
  assert.equal(acidPatch.effects.distortion, PRESET_PATCHES.acidParty.effects.distortion);

  // Distinct musical profiles across sound categories
  const bassEntry = findSoundDesignByName('Bass Box');
  const padEntry = findSoundDesignByName('PAD Grumbo');
  const chiptuneEntry = findSoundDesignByName('8Bit Runner');
  const punkEntry = findSoundDesignByName('Aggressive Punk');
  assert.ok(bassEntry && padEntry && chiptuneEntry && punkEntry);

  const bassPatch = buildSoundDesignPatch(bassEntry);
  const padPatch = buildSoundDesignPatch(padEntry);
  const chipPatch = buildSoundDesignPatch(chiptuneEntry);
  const punkPatch = buildSoundDesignPatch(punkEntry);

  assert.ok(bassPatch.filter.frequency < 700, 'bass should have low filter cutoff');
  assert.ok(padPatch.envelope.attack > 0.25 && padPatch.envelope.release > 1.2, 'pad should bloom slowly with long release');
  assert.equal(chipPatch.oscillator.type, 'square', '8-bit chiptune should use square wave');
  assert.ok(punkPatch.effects.distortion >= 0.45, 'fuzz punk guitar should have high distortion');

  // Filtering works by category and text search
  const filtered = filterSoundDesigns(SOUND_DESIGN_CATALOG, 'keys', 'rhodes');
  assert.ok(filtered.length >= 2);
  assert.ok(filtered.every((e) => e.category === 'keys'));
});

