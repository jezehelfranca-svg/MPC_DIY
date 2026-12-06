import type { PadAccentColor, PadConfig, SampleSlice, SequencePattern, SequenceTrack } from './sequencerLogic';

export type ChopFlipStyle = 'shuffle' | 'boombap' | 'stutter' | 'reverseFlip';

export interface ChopSlot {
  id: string;
  sliceIndex: number; // 0 .. sliceCount-1
  reverse: boolean;
  pitch: number; // -12 .. +12 semitones
  muted: boolean;
  locked: boolean;
}

const SLICE_PALETTE: PadAccentColor[] = ['rose', 'amber', 'sky', 'emerald', 'violet'];

export function getSliceAccentColor(sliceIndex: number): PadAccentColor {
  return SLICE_PALETTE[Math.abs(sliceIndex) % SLICE_PALETTE.length];
}

export function createLinearChopArrangement(
  sliceCount: number,
  slotCount: 8 | 16 = 8
): ChopSlot[] {
  const safeSlices = Math.max(1, Math.min(16, Math.floor(sliceCount)));
  return Array.from({ length: slotCount }, (_, idx) => ({
    id: `chop-slot-${idx}`,
    sliceIndex: idx % safeSlices,
    reverse: false,
    pitch: 0,
    muted: false,
    locked: false,
  }));
}

export function clampChopSlotsToSliceCount(slots: ChopSlot[], sliceCount: number): ChopSlot[] {
  const safeSlices = Math.max(1, Math.min(16, Math.floor(sliceCount)));
  return slots.map((slot) => ({
    ...slot,
    sliceIndex: slot.sliceIndex % safeSlices,
  }));
}

/**
 * Randomly arranges unlocked chop slots according to a musical flip style:
 * - shuffle: clean non-repetitive slice rearrangement for soulful flips
 * - boombap: rhythmic hip-hop chops with downbeat anchors, occasional repeats & pocket rests
 * - stutter: energetic syncopated slice repeats and occasional octave/fifth pitch hops
 * - reverseFlip: dreamy psychedelic flips combining reverse slices and subtle pitch shifts
 */
export function randomizeChopArrangement(
  currentSlots: ChopSlot[],
  sliceCount: number,
  style: ChopFlipStyle = 'shuffle',
  rng: () => number = Math.random
): ChopSlot[] {
  const safeSlices = Math.max(1, Math.min(16, Math.floor(sliceCount)));
  const pickInt = (max: number) => Math.floor(rng() * Math.max(1, max));

  // Build a Fisher-Yates shuffled deck of slice indices for musical variety
  const deck: number[] = [];
  while (deck.length < currentSlots.length + safeSlices) {
    const batch = Array.from({ length: safeSlices }, (_, i) => i);
    for (let i = batch.length - 1; i > 0; i--) {
      const j = pickInt(i + 1);
      [batch[i], batch[j]] = [batch[j], batch[i]];
    }
    deck.push(...batch);
  }

  // Ensure shuffle genuinely changes order when possible
  if (
    style === 'shuffle' &&
    safeSlices > 1 &&
    currentSlots.every((s, idx) => s.locked || deck[idx] === s.sliceIndex)
  ) {
    const firstUnlocked = currentSlots.findIndex((s) => !s.locked);
    if (firstUnlocked >= 0) {
      deck[firstUnlocked] = (deck[firstUnlocked] + 1) % safeSlices;
    }
  }

  let deckCursor = 0;
  let prevSlice = 0;

  return currentSlots.map((slot, idx) => {
    if (slot.locked) return { ...slot };

    const isDownbeat = idx % 4 === 0;
    const isOffbeat = idx % 2 === 1;

    if (style === 'shuffle') {
      const sliceIndex = deck[deckCursor++] % safeSlices;
      prevSlice = sliceIndex;
      return {
        ...slot,
        sliceIndex,
        reverse: false,
        pitch: 0,
        muted: false,
      };
    }

    if (style === 'boombap') {
      // Downbeats hit strong chops; offbeats can rest (~22%) or repeat previous chop (~28%)
      const muted = !isDownbeat && isOffbeat && rng() < 0.24;
      const repeatPrev = !isDownbeat && idx > 0 && rng() < 0.28;
      const sliceIndex = repeatPrev ? prevSlice : deck[deckCursor++] % safeSlices;
      const reverse = !isDownbeat && !muted && rng() < 0.14;
      prevSlice = sliceIndex;
      return {
        ...slot,
        sliceIndex,
        reverse,
        pitch: 0,
        muted,
      };
    }

    if (style === 'stutter') {
      const repeatPrev = idx > 0 && rng() < 0.45;
      const sliceIndex = repeatPrev ? prevSlice : pickInt(safeSlices);
      const pitchChoices = [0, 0, 0, 0, 5, 7, -5, 12];
      const pitch = !isDownbeat && rng() < 0.28 ? pitchChoices[pickInt(pitchChoices.length)] : 0;
      const reverse = !isDownbeat && rng() < 0.18;
      const muted = !isDownbeat && rng() < 0.14;
      prevSlice = sliceIndex;
      return {
        ...slot,
        sliceIndex,
        reverse,
        pitch,
        muted,
      };
    }

    // reverseFlip: melodic/psychedelic reversed chops + musical interval shifts
    const sliceIndex = deck[deckCursor++] % safeSlices;
    const reverse = rng() < 0.48;
    const pitchPalette = [-5, -2, 0, 0, 0, 2, 5, 7];
    const pitch = rng() < 0.35 ? pitchPalette[pickInt(pitchPalette.length)] : 0;
    const muted = !isDownbeat && rng() < 0.12;
    prevSlice = sliceIndex;
    return {
      ...slot,
      sliceIndex,
      reverse,
      pitch,
      muted,
    };
  });
}

/**
 * Gently mutates 2-3 unlocked slots to evolve an existing chop pattern without losing its core pocket.
 */
export function mutateChopArrangement(
  currentSlots: ChopSlot[],
  sliceCount: number,
  rng: () => number = Math.random
): ChopSlot[] {
  const safeSlices = Math.max(1, Math.min(16, Math.floor(sliceCount)));
  const unlockedIndices = currentSlots
    .map((s, idx) => (s.locked ? -1 : idx))
    .filter((idx) => idx >= 0);

  if (unlockedIndices.length === 0) return currentSlots.map((s) => ({ ...s }));

  const next = currentSlots.map((s) => ({ ...s }));
  const mutations = Math.min(unlockedIndices.length, Math.max(1, Math.round(currentSlots.length / 4)));

  for (let m = 0; m < mutations; m++) {
    const pick = unlockedIndices[Math.floor(rng() * unlockedIndices.length)];
    const action = rng();
    if (action < 0.55) {
      // Pick a different slice index
      const offset = 1 + Math.floor(rng() * Math.max(1, safeSlices - 1));
      next[pick].sliceIndex = (next[pick].sliceIndex + offset) % safeSlices;
      next[pick].muted = false;
    } else if (action < 0.78) {
      // Toggle reverse on this chop
      next[pick].reverse = !next[pick].reverse;
    } else if (action < 0.9) {
      // Subtle musical pitch nudge
      const shifts = [-5, -2, 0, 2, 5, 7];
      next[pick].pitch = shifts[Math.floor(rng() * shifts.length)];
    } else {
      // Toggle rhythmic pocket rest
      next[pick].muted = !next[pick].muted;
    }
  }

  return next;
}

export function swapChopSlots(slots: ChopSlot[], indexA: number, indexB: number): ChopSlot[] {
  if (
    indexA < 0 ||
    indexB < 0 ||
    indexA >= slots.length ||
    indexB >= slots.length ||
    indexA === indexB
  ) {
    return slots;
  }
  const next = slots.map((s) => ({ ...s }));
  const tmp = next[indexA];
  next[indexA] = next[indexB];
  next[indexB] = tmp;
  return next;
}

export function shiftChopArrangement(slots: ChopSlot[], delta: -1 | 1): ChopSlot[] {
  if (slots.length <= 1) return slots;
  const next = slots.map((s) => ({ ...s }));
  if (delta === 1) {
    const last = next.pop()!;
    next.unshift(last);
  } else {
    const first = next.shift()!;
    next.push(first);
  }
  return next;
}

/**
 * Stamps the arranged chop slots onto the active sequence using Bank C slice pads (C01..C16).
 * Preserves existing non-Bank-C tracks (like kicks, snares, hats, chords) while replacing any previous Bank C chop rows.
 */
export function applyChopArrangementToSequence(
  seq: SequencePattern,
  slots: ChopSlot[],
  slices: SampleSlice[],
  bankCPads: PadConfig[]
): SequencePattern {
  const totalSteps = Math.max(16, seq.stepsCount || 16);
  const slotStepSpacing = Math.max(1, Math.floor(16 / Math.max(1, slots.length)));
  const bars = Math.max(1, Math.round(totalSteps / 16));

  // Keep existing drum/synth/chord tracks, remove stale Bank C chop tracks so re-sending stays clean
  const preservedTracks = seq.tracks.filter(
    (tr) => !(tr.type === 'pad' && tr.padId && tr.padId.startsWith('C'))
  );

  // Collect used slice indices in ascending order
  const usedSliceIndices = Array.from(
    new Set(
      slots
        .filter((s) => !s.muted && s.sliceIndex < slices.length && s.sliceIndex < bankCPads.length)
        .map((s) => s.sliceIndex)
    )
  ).sort((a, b) => a - b);

  const chopTracks: SequenceTrack[] = usedSliceIndices.map((sliceIdx) => {
    const pad = bankCPads[sliceIdx];
    const steps = Array<number>(totalSteps).fill(0);
    const stepTunes = Array<number | null>(totalSteps).fill(null);
    let hasAnyTune = false;

    for (let bar = 0; bar < bars; bar++) {
      const barBase = bar * 16;
      slots.forEach((slot, slotIdx) => {
        if (slot.muted || slot.sliceIndex !== sliceIdx) return;
        const stepPos = barBase + slotIdx * slotStepSpacing;
        if (stepPos >= totalSteps) return;
        steps[stepPos] = slotIdx % 4 === 0 ? 0.94 : 0.84;
        if (slot.pitch !== 0) {
          stepTunes[stepPos] = pad.tune + slot.pitch;
          hasAnyTune = true;
        }
      });
    }

    return {
      id: `chop-${pad.id}-${sliceIdx}`,
      label: `${pad.id} Slice ${sliceIdx + 1}`,
      type: 'pad',
      padId: pad.id,
      color: getSliceAccentColor(sliceIdx),
      muted: false,
      steps,
      ...(hasAnyTune ? { stepTunes } : {}),
    };
  });

  return {
    ...seq,
    tracks: [...preservedTracks, ...chopTracks],
  };
}
