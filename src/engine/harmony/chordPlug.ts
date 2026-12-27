export type ChordGenre = 'afrobeats' | 'rnb' | 'lofi' | 'house' | 'trap';

export interface GeneratedChord {
  name: string;
  midiNotes: number[];
}

export const CHORD_PLUG_GENRES: readonly ChordGenre[] = [
  'afrobeats',
  'rnb',
  'lofi',
  'house',
  'trap',
];

const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

const GENRE_PROGRESSIONS: Record<ChordGenre, { degree: number; quality: 'min' | 'maj' }[][]> = {
  afrobeats: [
    [
      { degree: 9, quality: 'min' },
      { degree: 5, quality: 'maj' },
      { degree: 7, quality: 'maj' },
      { degree: 2, quality: 'min' },
    ],
    [
      { degree: 5, quality: 'maj' },
      { degree: 7, quality: 'maj' },
      { degree: 9, quality: 'min' },
      { degree: 0, quality: 'maj' },
    ],
  ],
  rnb: [
    [
      { degree: 2, quality: 'min' },
      { degree: 7, quality: 'maj' },
      { degree: 0, quality: 'maj' },
      { degree: 9, quality: 'min' },
    ],
    [
      { degree: 5, quality: 'maj' },
      { degree: 4, quality: 'min' },
      { degree: 2, quality: 'min' },
      { degree: 0, quality: 'maj' },
    ],
  ],
  lofi: [
    [
      { degree: 5, quality: 'maj' },
      { degree: 4, quality: 'min' },
      { degree: 9, quality: 'min' },
      { degree: 2, quality: 'min' },
    ],
  ],
  house: [
    [
      { degree: 9, quality: 'min' },
      { degree: 0, quality: 'maj' },
      { degree: 5, quality: 'maj' },
      { degree: 7, quality: 'maj' },
    ],
  ],
  trap: [
    [
      { degree: 9, quality: 'min' },
      { degree: 5, quality: 'maj' },
      { degree: 9, quality: 'min' },
      { degree: 4, quality: 'min' },
    ],
  ],
};

export function rollFourChords(
  genre: ChordGenre,
  keyOffset = 0, // 0 = C, 2 = D, etc.
  richness: 0 | 1 | 2 = 1, // 0 = triad, 1 = 7th, 2 = 9th
  rng: () => number = Math.random,
): GeneratedChord[] {
  const bank = GENRE_PROGRESSIONS[genre];
  const template = bank[Math.floor(rng() * bank.length)];
  const safeOffset = ((Math.round(keyOffset) % 12) + 12) % 12;

  return template.map(({ degree, quality }) => {
    const pc = (degree + safeOffset) % 12;
    const rootMidi = 48 + pc;
    const rootName = NOTE_NAMES[pc];
    const third = quality === 'min' ? 3 : 4;
    const seventh = quality === 'min' ? 10 : 11;

    const intervals = [0, third, 7];
    let suffix = quality === 'min' ? 'm' : '';
    if (richness >= 1) {
      intervals.push(seventh);
      suffix = quality === 'min' ? 'm7' : 'maj7';
    }
    if (richness >= 2) {
      intervals.push(14);
      suffix = quality === 'min' ? 'm9' : 'maj9';
    }

    return {
      name: `${rootName}${suffix}`,
      midiNotes: intervals.map((i) => rootMidi + i),
    };
  });
}

export function playStrummedChord(
  ctx: AudioContext,
  destination: AudioNode,
  midiNotes: readonly number[],
  strumSec = 0.035,
  echoMix = 0.25,
): void {
  if (ctx.state === 'suspended') void ctx.resume();
  const now = ctx.currentTime;

  const safeEcho = Math.max(0, Math.min(0.6, echoMix));
  const delay = ctx.createDelay();
  delay.delayTime.value = 0.28;
  const fb = ctx.createGain();
  fb.gain.value = safeEcho;
  const wet = ctx.createGain();
  wet.gain.value = safeEcho;

  delay.connect(fb).connect(delay);
  delay.connect(wet).connect(destination);

  midiNotes.forEach((midi, idx) => {
    const t0 = now + idx * Math.max(0, strumSec);
    const freq = 440 * Math.pow(2, (midi - 69) / 12);

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t0);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(0.18, t0 + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.35);

    osc.connect(env);
    env.connect(destination);
    env.connect(delay);

    osc.start(t0);
    osc.stop(t0 + 1.4);
  });

  // Clean up feedback loop after echo tail settles so idle nodes don't accumulate
  window.setTimeout(() => {
    try {
      delay.disconnect();
      fb.disconnect();
      wet.disconnect();
    } catch {
      /* already disconnected */
    }
  }, 4500);
}
