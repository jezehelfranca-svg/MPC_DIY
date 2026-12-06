/**
 * Procedural MPC Sample Bank Factory
 * Synthesizes authentic AudioBuffers for all built-in MPC drum, vinyl chop,
 * Rhodes, brass, bass, and breakbeat loop pads so every pad has a real playable
 * waveform ready for trimming, reversing, slicing, and chromatic keygroups.
 */

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function softClip(x: number, drive = 1.4): number {
  return Math.tanh(x * drive) / Math.tanh(drive);
}

function createBuffer(ctx: BaseAudioContext, durationSec: number, fill: (ch: Float32Array, sr: number) => void): AudioBuffer {
  const sr = ctx.sampleRate;
  const length = Math.max(128, Math.floor(sr * durationSec));
  const buffer = ctx.createBuffer(1, length, sr);
  const data = buffer.getChannelData(0);
  fill(data, sr);
  return buffer;
}

function renderChordBuffer(
  ctx: BaseAudioContext,
  freqs: number[],
  durationSec: number,
  style: 'rhodes' | 'brass' | 'pad' | 'bell' | 'vox'
): AudioBuffer {
  return createBuffer(ctx, durationSec, (data, sr) => {
    const rand = seededRandom(Math.round(freqs[0] * 100));
    for (let i = 0; i < data.length; i++) {
      const t = i / sr;
      const envAttack =
        style === 'pad'
          ? Math.min(1, t / 0.14)
          : style === 'brass'
            ? Math.min(1, t / 0.025)
            : Math.min(1, t / 0.006);
      const decayRate =
        style === 'bell' ? 3.8 : style === 'brass' ? 3.2 : style === 'pad' ? 1.1 : 2.1;
      const envDecay = Math.exp(-t * decayRate);
      const fadeOut = i > data.length - sr * 0.04 ? (data.length - i) / (sr * 0.04) : 1;

      let sum = 0;
      for (let fIdx = 0; fIdx < freqs.length; fIdx++) {
        const f = freqs[fIdx];
        if (style === 'rhodes') {
          const tine = Math.sin(2 * Math.PI * f * 3 * t) * Math.exp(-t * 14) * 0.35;
          const body = Math.sin(2 * Math.PI * f * t + 0.12 * Math.sin(2 * Math.PI * 4.5 * t));
          const warm2 = 0.22 * Math.sin(2 * Math.PI * f * 2 * t);
          sum += body + warm2 + tine;
        } else if (style === 'brass') {
          const detune = 1 + (fIdx % 2 === 0 ? 0.004 : -0.004);
          const p1 = (t * f * detune) % 1;
          const saw = 2 * p1 - 1;
          const bright = Math.exp(-t * 4.2) * 0.55 + 0.35;
          sum += saw * bright + 0.35 * Math.sin(2 * Math.PI * f * t);
        } else if (style === 'bell') {
          sum +=
            Math.sin(2 * Math.PI * f * t) +
            0.45 * Math.sin(2 * Math.PI * f * 2.756 * t) * Math.exp(-t * 6) +
            0.25 * Math.sin(2 * Math.PI * f * 5.404 * t) * Math.exp(-t * 11);
        } else if (style === 'vox') {
          const vibrato = 1 + 0.006 * Math.sin(2 * Math.PI * 5.4 * t);
          const f1 = Math.sin(2 * Math.PI * f * vibrato * t);
          const formant = 0.5 * Math.sin(2 * Math.PI * f * 2 * vibrato * t) + 0.35 * Math.sin(2 * Math.PI * f * 3 * t);
          sum += f1 + formant;
        } else {
          // warm tape pad
          const d1 = Math.sin(2 * Math.PI * f * 1.003 * t);
          const d2 = Math.sin(2 * Math.PI * f * 0.997 * t);
          const d3 = 0.3 * Math.sin(2 * Math.PI * f * 2 * t);
          sum += (d1 + d2) * 0.55 + d3;
        }
      }
      const vinylDust = (rand() * 2 - 1) * 0.008;
      data[i] = softClip((sum / freqs.length) * envAttack * envDecay * fadeOut * 0.82 + vinylDust, 1.3);
    }
  });
}

export function synthesizePadBuffer(ctx: BaseAudioContext, recipeId: string): AudioBuffer | null {
  if (recipeId === 'empty') return null;

  switch (recipeId) {
    case 'kick808':
      return createBuffer(ctx, 0.72, (data, sr) => {
        let phase = 0;
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          const freq = 46 + 115 * Math.exp(-t * 28);
          phase += (2 * Math.PI * freq) / sr;
          const env = Math.exp(-t * 4.2) * Math.min(1, t / 0.002);
          const click = Math.sin(2 * Math.PI * 1200 * t) * Math.exp(-t * 160) * 0.25;
          data[i] = softClip(Math.sin(phase) * env * 1.15 + click, 1.5);
        }
      });

    case 'kickPunch':
      return createBuffer(ctx, 0.38, (data, sr) => {
        const rand = seededRandom(101);
        let phase = 0;
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          const freq = 54 + 190 * Math.exp(-t * 42);
          phase += (2 * Math.PI * freq) / sr;
          const env = Math.exp(-t * 9.5) * Math.min(1, t / 0.0015);
          const transient = (rand() * 2 - 1) * Math.exp(-t * 120) * 0.35;
          data[i] = softClip(Math.sin(phase) * env * 1.2 + transient, 1.7);
        }
      });

    case 'kickDusty':
      return createBuffer(ctx, 0.44, (data, sr) => {
        const rand = seededRandom(102);
        let phase = 0;
        let lp = 0;
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          const freq = 50 + 130 * Math.exp(-t * 32);
          phase += (2 * Math.PI * freq) / sr;
          const env = Math.exp(-t * 7.5);
          const raw = Math.sin(phase) * env + (rand() * 2 - 1) * Math.exp(-t * 50) * 0.2;
          lp = lp * 0.72 + raw * 0.28;
          data[i] = softClip(lp * 1.4, 1.8);
        }
      });

    case 'snareCrisp':
      return createBuffer(ctx, 0.32, (data, sr) => {
        const rand = seededRandom(201);
        let hp = 0;
        let prev = 0;
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          const body = Math.sin(2 * Math.PI * (185 + 90 * Math.exp(-t * 35)) * t) * Math.exp(-t * 16) * 0.65;
          const n = rand() * 2 - 1;
          hp = 0.75 * (hp + n - prev);
          prev = n;
          const wires = hp * Math.exp(-t * 13) * 0.78;
          data[i] = softClip((body + wires) * 1.1, 1.5);
        }
      });

    case 'snareBrush':
      return createBuffer(ctx, 0.36, (data, sr) => {
        const rand = seededRandom(202);
        let lp = 0;
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          const body = Math.sin(2 * Math.PI * 165 * t) * Math.exp(-t * 18) * 0.42;
          const n = (rand() * 2 - 1) * Math.exp(-t * 9.5) * Math.min(1, t / 0.008);
          lp = lp * 0.55 + n * 0.45;
          data[i] = softClip(body + lp * 0.85, 1.3);
        }
      });

    case 'clapVintage':
      return createBuffer(ctx, 0.34, (data, sr) => {
        const rand = seededRandom(301);
        let bp = 0;
        let prev = 0;
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          // 4 staggered handclap bursts
          const burst =
            (t < 0.01 ? 1 : 0) +
            (t >= 0.011 && t < 0.021 ? 0.9 : 0) +
            (t >= 0.022 && t < 0.033 ? 0.85 : 0) +
            (t >= 0.033 ? Math.exp(-(t - 0.033) * 13.5) : 0);
          const n = rand() * 2 - 1;
          bp = 0.62 * (bp + n - prev);
          prev = n;
          data[i] = softClip(bp * burst * 0.9, 1.4);
        }
      });

    case 'hatClosed':
      return createBuffer(ctx, 0.095, (data, sr) => {
        const rand = seededRandom(401);
        const ratios = [1, 1.342, 1.612, 1.931, 2.536];
        let hp = 0;
        let prev = 0;
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          let metal = 0;
          for (const r of ratios) {
            metal += Math.sin(2 * Math.PI * 3400 * r * t) > 0 ? 0.14 : -0.14;
          }
          const n = (rand() * 2 - 1) * 0.65 + metal * 0.45;
          hp = 0.86 * (hp + n - prev);
          prev = n;
          data[i] = hp * Math.exp(-t * 48) * 0.72;
        }
      });

    case 'hatOpen':
      return createBuffer(ctx, 0.56, (data, sr) => {
        const rand = seededRandom(402);
        const ratios = [1, 1.342, 1.612, 1.931, 2.536];
        let hp = 0;
        let prev = 0;
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          let metal = 0;
          for (const r of ratios) {
            metal += Math.sin(2 * Math.PI * 3300 * r * t) > 0 ? 0.14 : -0.14;
          }
          const n = (rand() * 2 - 1) * 0.65 + metal * 0.45;
          hp = 0.88 * (hp + n - prev);
          prev = n;
          data[i] = hp * Math.exp(-t * 6.8) * 0.68;
        }
      });

    case 'rimshot':
      return createBuffer(ctx, 0.11, (data, sr) => {
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          const s1 = Math.sin(2 * Math.PI * 460 * t) * Math.exp(-t * 42);
          const s2 = Math.sin(2 * Math.PI * 1680 * t) * Math.exp(-t * 70) * 0.8;
          data[i] = softClip((s1 + s2) * 0.9, 1.6);
        }
      });

    case 'shaker':
      return createBuffer(ctx, 0.13, (data, sr) => {
        const rand = seededRandom(501);
        let hp = 0;
        let prev = 0;
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          const n = rand() * 2 - 1;
          hp = 0.82 * (hp + n - prev);
          prev = n;
          const env = Math.sin(Math.min(1, t / 0.03) * (Math.PI / 2)) * Math.exp(-t * 28);
          data[i] = hp * env * 0.6;
        }
      });

    case 'tomLow':
      return createBuffer(ctx, 0.42, (data, sr) => {
        let phase = 0;
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          const freq = 84 + 62 * Math.exp(-t * 14);
          phase += (2 * Math.PI * freq) / sr;
          data[i] = softClip(Math.sin(phase) * Math.exp(-t * 7.2) * 1.05, 1.3);
        }
      });

    case 'tomMid':
      return createBuffer(ctx, 0.36, (data, sr) => {
        let phase = 0;
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          const freq = 132 + 78 * Math.exp(-t * 16);
          phase += (2 * Math.PI * freq) / sr;
          data[i] = softClip(Math.sin(phase) * Math.exp(-t * 8.5) * 1.0, 1.3);
        }
      });

    case 'cowbell':
      return createBuffer(ctx, 0.28, (data, sr) => {
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          const sq1 = Math.sin(2 * Math.PI * 540 * t) > 0 ? 1 : -1;
          const sq2 = Math.sin(2 * Math.PI * 800 * t) > 0 ? 1 : -1;
          const env = Math.exp(-t * 11) * (0.4 + 0.6 * Math.exp(-t * 45));
          data[i] = (sq1 + sq2) * 0.35 * env;
        }
      });

    case 'crash':
      return createBuffer(ctx, 1.25, (data, sr) => {
        const rand = seededRandom(601);
        let hp = 0;
        let prev = 0;
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          const shimmer =
            Math.sin(2 * Math.PI * 2410 * t) * 0.15 +
            Math.sin(2 * Math.PI * 3890 * t) * 0.12 +
            (rand() * 2 - 1) * 0.7;
          hp = 0.85 * (hp + shimmer - prev);
          prev = shimmer;
          data[i] = hp * Math.exp(-t * 2.6) * 0.62;
        }
      });

    case 'woodblock':
      return createBuffer(ctx, 0.12, (data, sr) => {
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          const s = Math.sin(2 * Math.PI * 760 * t) + 0.45 * Math.sin(2 * Math.PI * 1950 * t);
          data[i] = s * Math.exp(-t * 36) * 0.68;
        }
      });

    case 'vinylCrackle':
      return createBuffer(ctx, 1.4, (data, sr) => {
        const rand = seededRandom(701);
        let lp = 0;
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          const hiss = (rand() * 2 - 1) * 0.05;
          const pop = rand() > 0.9991 ? (rand() * 2 - 1) * 0.72 : 0;
          lp = lp * 0.75 + (hiss + pop) * 0.25;
          const fade = Math.min(1, t / 0.05) * Math.min(1, (1.4 - t) / 0.08);
          data[i] = (lp + pop * 0.5) * fade;
        }
      });

    case 'subDrop':
      return createBuffer(ctx, 1.1, (data, sr) => {
        let phase = 0;
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          const freq = 55 * Math.pow(0.55, t);
          phase += (2 * Math.PI * freq) / sr;
          const env = Math.min(1, t / 0.008) * Math.exp(-t * 2.2);
          data[i] = softClip(Math.sin(phase) * env * 1.1, 1.4);
        }
      });

    case 'bassPluck':
      return createBuffer(ctx, 0.55, (data, sr) => {
        for (let i = 0; i < data.length; i++) {
          const t = i / sr;
          const f = 110;
          const s =
            Math.sin(2 * Math.PI * f * t) +
            0.55 * Math.sin(2 * Math.PI * f * 2 * t) * Math.exp(-t * 9) +
            0.3 * Math.sin(2 * Math.PI * f * 3 * t) * Math.exp(-t * 16);
          data[i] = softClip(s * Math.exp(-t * 4.5) * 0.68, 1.5);
        }
      });

    case 'chopRhodes1':
      return renderChordBuffer(ctx, [261.63, 329.63, 392.0, 493.88, 587.33], 1.15, 'rhodes');
    case 'chopRhodes2':
      return renderChordBuffer(ctx, [220.0, 261.63, 329.63, 392.0, 493.88], 1.15, 'rhodes');
    case 'chopBrass':
      return renderChordBuffer(ctx, [293.66, 369.99, 440.0, 523.25], 0.72, 'brass');
    case 'bellChop1':
      return renderChordBuffer(ctx, [523.25, 659.25, 783.99], 1.0, 'bell');
    case 'bellChop2':
      return renderChordBuffer(ctx, [369.99, 554.37, 739.99], 1.0, 'bell');
    case 'padChop1':
      return renderChordBuffer(ctx, [196.0, 293.66, 369.99, 493.88], 1.45, 'pad');
    case 'voxChop1':
      return renderChordBuffer(ctx, [261.63, 392.0, 523.25], 0.95, 'vox');
    case 'voxChop2':
      return renderChordBuffer(ctx, [220.0, 329.63, 440.0], 0.95, 'vox');

    case 'chordLoop': {
      // 2-second 4-chord progression phrase designed for MPC Slicing into 4, 8, or 16 chops!
      const chords = [
        [261.63, 329.63, 392.0, 493.88], // Cmaj7
        [293.66, 369.99, 440.0, 587.33], // Dadd9
        [246.94, 293.66, 369.99, 440.0], // Bm7
        [220.0, 261.63, 329.63, 392.0],  // Am7
      ];
      return createBuffer(ctx, 2.0, (data, sr) => {
        const segLen = Math.floor(data.length / 4);
        for (let seg = 0; seg < 4; seg++) {
          const freqs = chords[seg];
          for (let i = 0; i < segLen; i++) {
            const idx = seg * segLen + i;
            if (idx >= data.length) break;
            const t = i / sr;
            const env = Math.min(1, t / 0.008) * Math.exp(-t * 3.4);
            let sum = 0;
            for (const f of freqs) {
              sum +=
                Math.sin(2 * Math.PI * f * t) +
                0.35 * Math.sin(2 * Math.PI * f * 2 * t) * Math.exp(-t * 8) +
                0.2 * Math.sin(2 * Math.PI * f * 3 * t) * Math.exp(-t * 14);
            }
            data[idx] = softClip((sum / freqs.length) * env * 0.85, 1.35);
          }
        }
      });
    }

    case 'breakLoop': {
      // 1-bar procedural breakbeat loop ideal for MPC Chop / Slicer
      return createBuffer(ctx, 2.0, (data, sr) => {
        const rand = seededRandom(808);
        const stepSamples = Math.floor(data.length / 8);
        const pattern = ['K', 'H', 'S', 'H', 'K', 'K', 'S', 'H'];
        for (let step = 0; step < 8; step++) {
          const hit = pattern[step];
          let phase = 0;
          for (let i = 0; i < stepSamples; i++) {
            const idx = step * stepSamples + i;
            if (idx >= data.length) break;
            const t = i / sr;
            let s = 0;
            if (hit === 'K') {
              const f = 52 + 130 * Math.exp(-t * 34);
              phase += (2 * Math.PI * f) / sr;
              s = Math.sin(phase) * Math.exp(-t * 9.5);
            } else if (hit === 'S') {
              s =
                Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 18) * 0.55 +
                (rand() * 2 - 1) * Math.exp(-t * 14) * 0.65;
            } else {
              s = (rand() * 2 - 1) * Math.exp(-t * 35) * 0.42;
            }
            data[idx] = softClip(s * 0.95, 1.5);
          }
        }
      });
    }

    default:
      return null;
  }
}

export function extractWaveformPeaks(buffer: AudioBuffer | null, buckets = 160): Float32Array {
  const peaks = new Float32Array(buckets);
  if (!buffer || buffer.length === 0) return peaks;
  const channel = buffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(channel.length / buckets));
  for (let i = 0; i < buckets; i++) {
    const start = i * blockSize;
    const end = Math.min(channel.length, start + blockSize);
    let maxVal = 0;
    for (let j = start; j < end; j++) {
      const abs = Math.abs(channel[j]);
      if (abs > maxVal) maxVal = abs;
    }
    peaks[i] = maxVal;
  }
  return peaks;
}

let offlinePreviewCtx: OfflineAudioContext | null = null;
const previewBufferCache = new Map<string, AudioBuffer>();

/**
 * Generates an AudioBuffer for immediate waveform preview without requiring
 * a user-gesture-unlocked AudioContext.
 */
export function getPreviewPadBuffer(recipeId: string): AudioBuffer | null {
  if (!recipeId || recipeId === 'empty' || recipeId === 'custom') return null;
  if (previewBufferCache.has(recipeId)) {
    return previewBufferCache.get(recipeId) || null;
  }
  if (typeof window === 'undefined' || typeof OfflineAudioContext === 'undefined') {
    return null;
  }
  try {
    if (!offlinePreviewCtx) {
      offlinePreviewCtx = new OfflineAudioContext(1, 128, 44100);
    }
    const buf = synthesizePadBuffer(offlinePreviewCtx, recipeId);
    if (buf) {
      previewBufferCache.set(recipeId, buf);
    }
    return buf;
  } catch {
    return null;
  }
}

