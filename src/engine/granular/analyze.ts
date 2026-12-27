import type { SampleCell } from './types';

export interface PeriodicWaveHarmonics {
  real: Float32Array;
  imag: Float32Array;
}

/**
 * Pure DFT extraction of 32 Hann-windowed harmonics from a 256-sample slice.
 * Used by both `extractPeriodicWave` (live Web Audio) and offline unit tests.
 */
export function extractHarmonics(
  data: Float32Array,
  position = 0.35,
  windowSize = 256,
  harmonics = 32,
): PeriodicWaveHarmonics {
  const safeWindow = Math.max(8, Math.min(windowSize, data.length || windowSize));
  const start = Math.max(
    0,
    Math.min(Math.max(0, data.length - safeWindow), Math.floor(data.length * position)),
  );

  const real = new Float32Array(harmonics + 1);
  const imag = new Float32Array(harmonics + 1);
  const denom = Math.max(1, safeWindow - 1);

  for (let k = 1; k <= harmonics; k++) {
    let re = 0;
    let im = 0;
    const freq = (2 * Math.PI * k) / safeWindow;
    for (let n = 0; n < safeWindow; n++) {
      // Hann window reduces harsh edge harmonics
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / denom));
      const sample = (data[start + n] ?? 0) * w;
      re += sample * Math.cos(freq * n);
      im -= sample * Math.sin(freq * n);
    }
    real[k] = re / safeWindow;
    imag[k] = im / safeWindow;
  }

  return { real, imag };
}

/**
 * Extracts a playable PeriodicWave (32 harmonics) from a 256-sample slice
 * of the AudioBuffer so the Synth layer resynthesizes your actual sample.
 */
export function extractPeriodicWave(
  ctx: BaseAudioContext,
  buffer: AudioBuffer,
  position = 0.35,
): PeriodicWave {
  const data = buffer.getChannelData(0);
  const { real, imag } = extractHarmonics(data, position, 256, 32);
  return ctx.createPeriodicWave(
    real as Float32Array<ArrayBuffer>,
    imag as Float32Array<ArrayBuffer>,
    { disableNormalization: false },
  );
}

/**
 * Extracts a PeriodicWave directly from mono Float32 samples.
 */
export function extractPeriodicWaveFromSamples(
  ctx: BaseAudioContext,
  samples: Float32Array,
  position = 0.35,
): PeriodicWave {
  const { real, imag } = extractHarmonics(samples, position, 256, 32);
  return ctx.createPeriodicWave(
    real as Float32Array<ArrayBuffer>,
    imag as Float32Array<ArrayBuffer>,
    { disableNormalization: false },
  );
}

export function analyzeSample(
  ctx: BaseAudioContext,
  id: string,
  name: string,
  buffer: AudioBuffer,
): SampleCell {
  const ch = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(ch.length / 8192));

  let sumSq = 0;
  let crossings = 0;
  let prev = ch[0] ?? 0;
  let count = 0;

  for (let i = step; i < ch.length; i += step) {
    const v = ch[i];
    sumSq += v * v;
    if ((v >= 0 && prev < 0) || (v < 0 && prev >= 0)) crossings++;
    prev = v;
    count++;
  }

  const rms = Math.sqrt(sumSq / Math.max(1, count));
  const zcr = crossings / Math.max(1, count);

  // Normalize into 0.08..0.92 so cells stay comfortably inside the canvas
  const x = Math.min(0.92, Math.max(0.08, zcr * 3.2));
  const y = Math.min(0.92, Math.max(0.08, 1 - Math.min(1, rms * 3.5)));

  const hue = Math.round(180 + x * 140); // teal -> violet -> amber
  const light = Math.round(45 + (1 - y) * 20);

  return {
    id,
    name,
    buffer,
    x,
    y,
    color: `hsl(${hue}, 80%, ${light}%)`,
    wave: extractPeriodicWave(ctx, buffer),
  };
}
