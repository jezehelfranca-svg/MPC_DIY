import { createEvolve } from './evolve';
import { createLane, createPattern, createStep, type PolyPattern } from './types';

export interface SequentivePreset {
  id: string;
  name: string;
  description: string;
  build: () => PolyPattern;
}

export const SEQUENTIVE_PRESETS: readonly SequentivePreset[] = [
  {
    id: 'drift-5-7-12',
    name: 'Drift 5 / 7 / 12',
    description: 'Phasing 5-step melody, 7-step bass, and 12-step stacked pad chords in D Dorian',
    build: () =>
      createPattern({
        name: 'Drift 5 / 7 / 12',
        bpm: 108,
        seed: 42,
        key: { root: 2, scaleId: 'dorian' },
        lanes: [
          createLane({
            name: 'Lead 5',
            length: 5,
            division: '1/16',
            midiChannel: 1,
            steps: [
              createStep({ on: true, midi: 69, velocity: 0.88, gate: 0.75 }),
              createStep({ on: true, midi: 72, velocity: 0.72, gate: 0.6, probability: 0.85 }),
              createStep({ on: true, midi: 74, velocity: 0.9, gate: 0.8, ratchets: 2, probability: 0.8 }),
              createStep({ on: false, midi: 72 }),
              createStep({ on: true, midi: 65, velocity: 0.78, gate: 0.9, glide: true }),
            ],
            evolve: createEvolve({
              enabled: { pitch: true, octave: false, probability: false, velocity: true, gate: false, ratchets: false, glide: false, cc: false },
              bounds: {
                pitch: { min: 60, max: 81 },
                octave: { min: -1, max: 1 },
                probability: { min: 0.5, max: 1 },
                velocity: { min: 0.55, max: 0.95 },
                gate: { min: 0.3, max: 1.2 },
                ratchets: { min: 1, max: 3 },
                cc: { min: 20, max: 110 },
              },
              amount: 0.25,
              everyLoops: 2,
            }),
          }),
          createLane({
            name: 'Bass 7',
            length: 7,
            division: '1/8',
            midiChannel: 2,
            steps: [
              createStep({ on: true, midi: 50, velocity: 0.92, gate: 1.1 }),
              createStep({ on: false, midi: 50 }),
              createStep({ on: true, midi: 53, velocity: 0.78, gate: 0.8 }),
              createStep({ on: false, midi: 55 }),
              createStep({ on: true, midi: 57, velocity: 0.84, gate: 0.9, glide: true }),
              createStep({ on: false, midi: 55 }),
              createStep({ on: true, midi: 48, velocity: 0.75, gate: 0.7, loop: { n: 2, m: 2 } }),
            ],
          }),
          createLane({
            name: 'Chords 12',
            length: 12,
            division: '1/4',
            midiChannel: 3,
            steps: [
              createStep({ on: true, midi: 62, notes: [62, 65, 69, 72], velocity: 0.62, gate: 2.5 }),
              createStep({ on: true, midi: 62, tie: true, gate: 1 }),
              createStep({ on: false, midi: 62 }),
              createStep({ on: false, midi: 62 }),
              createStep({ on: true, midi: 60, notes: [60, 64, 67, 71], velocity: 0.58, gate: 2.5 }),
              createStep({ on: true, midi: 60, tie: true, gate: 1 }),
              createStep({ on: false, midi: 60 }),
              createStep({ on: false, midi: 60 }),
              createStep({ on: true, midi: 57, notes: [57, 60, 64, 67], velocity: 0.6, gate: 2.5 }),
              createStep({ on: true, midi: 57, tie: true, gate: 1 }),
              createStep({ on: false, midi: 57 }),
              createStep({ on: false, midi: 57 }),
            ],
          }),
        ],
      }),
  },
  {
    id: 'evolving-ambient',
    name: 'Evolving Chords',
    description: 'Slow whole/dotted chord blooms with gentle octave & gate drift in F Lydian',
    build: () =>
      createPattern({
        name: 'Evolving Chords',
        bpm: 84,
        seed: 108,
        key: { root: 5, scaleId: 'lydian' },
        lanes: [
          createLane({
            name: 'Bloom 3',
            length: 3,
            division: '1/2D',
            midiChannel: 1,
            steps: [
              createStep({ on: true, midi: 53, notes: [53, 60, 64, 69], velocity: 0.64, gate: 0.95 }),
              createStep({ on: true, midi: 55, notes: [55, 62, 67, 71], velocity: 0.58, gate: 0.95 }),
              createStep({ on: true, midi: 57, notes: [57, 64, 69, 72], velocity: 0.6, gate: 0.95 }),
            ],
            evolve: createEvolve({
              enabled: { pitch: false, octave: true, probability: false, velocity: true, gate: true, ratchets: false, glide: false, cc: false },
              amount: 0.3,
              everyLoops: 2,
            }),
          }),
          createLane({
            name: 'Sparkle 9',
            length: 9,
            division: '1/8D',
            midiChannel: 2,
            steps: [
              createStep({ on: true, midi: 77, velocity: 0.65, gate: 0.7, probability: 0.8 }),
              createStep({ on: false, midi: 76 }),
              createStep({ on: true, midi: 79, velocity: 0.55, gate: 0.6, probability: 0.7 }),
              createStep({ on: false, midi: 74 }),
              createStep({ on: true, midi: 81, velocity: 0.6, gate: 0.8, ratchets: 2, probability: 0.65 }),
              createStep({ on: false, midi: 72 }),
              createStep({ on: true, midi: 76, velocity: 0.52, gate: 0.9 }),
              createStep({ on: false, midi: 72 }),
              createStep({ on: true, midi: 84, velocity: 0.58, gate: 0.7, loop: { n: 2, m: 3 } }),
            ],
            evolve: createEvolve({
              enabled: { pitch: true, octave: true, probability: true, velocity: false, gate: false, ratchets: false, glide: false, cc: false },
              bounds: {
                pitch: { min: 65, max: 88 },
                octave: { min: -1, max: 1 },
                probability: { min: 0.4, max: 0.95 },
                velocity: { min: 0.4, max: 0.85 },
                gate: { min: 0.3, max: 1.4 },
                ratchets: { min: 1, max: 3 },
                cc: { min: 0, max: 127 },
              },
              amount: 0.35,
              everyLoops: 1,
            }),
          }),
        ],
      }),
  },
  {
    id: 'ratchet-poly',
    name: 'Ratchet Polyrhythm',
    description: 'Interlocking 11/16 and 6/16T rhythmic pulses with probability, ratchets, and loop fills',
    build: () =>
      createPattern({
        name: 'Ratchet Polyrhythm',
        bpm: 122,
        seed: 777,
        key: { root: 0, scaleId: 'pentatonic-minor' },
        lanes: [
          createLane({
            name: 'Pulse 11',
            length: 11,
            division: '1/16',
            midiChannel: 1,
            steps: [
              createStep({ on: true, midi: 48, velocity: 0.95, gate: 0.65 }),
              createStep({ on: false, midi: 48 }),
              createStep({ on: true, midi: 55, velocity: 0.75, gate: 0.5, ratchets: 2, probability: 0.75 }),
              createStep({ on: true, midi: 51, velocity: 0.82, gate: 0.7 }),
              createStep({ on: false, midi: 51 }),
              createStep({ on: true, midi: 58, velocity: 0.85, gate: 0.55 }),
              createStep({ on: true, midi: 55, velocity: 0.68, gate: 0.45, probability: 0.65 }),
              createStep({ on: false, midi: 55 }),
              createStep({ on: true, midi: 60, velocity: 0.9, gate: 0.6, ratchets: 3, loop: { n: 2, m: 4 } }),
              createStep({ on: false, midi: 58 }),
              createStep({ on: true, midi: 53, velocity: 0.8, gate: 0.6, glide: true }),
            ],
            evolve: createEvolve({
              enabled: { pitch: false, octave: false, probability: true, velocity: true, gate: false, ratchets: true, glide: false, cc: false },
              amount: 0.25,
              everyLoops: 2,
            }),
          }),
          createLane({
            name: 'Triplet 6',
            length: 6,
            division: '1/16T',
            midiChannel: 2,
            steps: [
              createStep({ on: true, midi: 67, velocity: 0.72, gate: 0.5 }),
              createStep({ on: false, midi: 67 }),
              createStep({ on: true, midi: 70, velocity: 0.66, gate: 0.45, probability: 0.8 }),
              createStep({ on: true, midi: 72, velocity: 0.78, gate: 0.55 }),
              createStep({ on: false, midi: 70 }),
              createStep({ on: true, midi: 75, velocity: 0.7, gate: 0.4, ratchets: 2, probability: 0.6 }),
            ],
          }),
        ],
      }),
  },
  {
    id: 'acid-glide-cc',
    name: 'Acid Glide & CC',
    description: '13-step acid line with glides, ties, filter CC74 sweep, and controlled pitch drift',
    build: () =>
      createPattern({
        name: 'Acid Glide & CC',
        bpm: 128,
        seed: 303,
        key: { root: 9, scaleId: 'minor' },
        lanes: [
          createLane({
            name: 'Acid 13',
            length: 13,
            division: '1/16',
            midiChannel: 1,
            steps: [
              createStep({ on: true, midi: 45, velocity: 0.95, gate: 0.85 }),
              createStep({ on: true, midi: 45, tie: true, gate: 0.7 }),
              createStep({ on: true, midi: 57, velocity: 0.88, gate: 0.65, glide: true }),
              createStep({ on: false, midi: 48 }),
              createStep({ on: true, midi: 48, velocity: 0.82, gate: 0.7 }),
              createStep({ on: true, midi: 52, velocity: 0.92, gate: 0.75, glide: true }),
              createStep({ on: true, midi: 50, velocity: 0.76, gate: 0.6 }),
              createStep({ on: false, midi: 45 }),
              createStep({ on: true, midi: 45, velocity: 0.9, gate: 0.65, ratchets: 2, probability: 0.75 }),
              createStep({ on: true, midi: 55, velocity: 0.86, gate: 0.8, glide: true }),
              createStep({ on: false, midi: 52 }),
              createStep({ on: true, midi: 52, velocity: 0.78, gate: 0.6 }),
              createStep({ on: true, midi: 43, velocity: 0.84, gate: 0.75, glide: true }),
            ],
            ccLanes: [
              { id: 'cc-acid-74', cc: 74, values: [42, 60, 96, 70, 50, 112, 85, 48, 92, 120, 74, 58, 44] },
            ],
            evolve: createEvolve({
              enabled: { pitch: true, octave: true, probability: false, velocity: false, gate: true, ratchets: false, glide: true, cc: true },
              bounds: {
                pitch: { min: 40, max: 64 },
                octave: { min: -1, max: 1 },
                probability: { min: 0.6, max: 1 },
                velocity: { min: 0.6, max: 1 },
                gate: { min: 0.35, max: 1.1 },
                ratchets: { min: 1, max: 2 },
                cc: { min: 30, max: 124 },
              },
              amount: 0.22,
              everyLoops: 4,
            }),
          }),
        ],
      }),
  },
];
