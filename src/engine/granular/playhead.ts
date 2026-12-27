import type { PlayMode } from './types';

export interface PlayheadPoint {
  x: number;
  y: number;
}

export interface PlayheadState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  chopCounter: number;
}

export interface PositionedCell {
  id: string;
  x: number;
  y: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export function createInitialPlayhead(x = 0.34, y = 0.48): PlayheadState {
  return { x, y, vx: 0.008, vy: 0.006, chopCounter: 0 };
}

/**
 * Pure step for the 2D sonic-map playhead across Swarm, Walk, Drift, and Chop modes.
 */
export function stepPlayhead(
  state: PlayheadState,
  mode: PlayMode,
  cells: readonly PositionedCell[],
  nowMs: number,
  rng: () => number = Math.random,
): PlayheadState {
  let { x, y, vx, vy, chopCounter } = state;

  if (mode === 'swarm') {
    x = clamp(x + (rng() - 0.5) * 0.04, 0.05, 0.95);
    y = clamp(y + (rng() - 0.5) * 0.04, 0.05, 0.95);
  } else if (mode === 'walk') {
    x += vx;
    y += vy;
    if (x <= 0.05 || x >= 0.95) {
      vx = -vx;
      x = clamp(x, 0.05, 0.95);
    }
    if (y <= 0.05 || y >= 0.95) {
      vy = -vy;
      y = clamp(y, 0.05, 0.95);
    }
  } else if (mode === 'drift') {
    const t = nowMs * 0.0005;
    x = clamp(0.5 + Math.sin(t) * 0.35, 0.05, 0.95);
    y = clamp(0.5 + Math.cos(t * 0.7) * 0.35, 0.05, 0.95);
  } else if (mode === 'chop') {
    chopCounter += 1;
    if (chopCounter % 4 === 0 && cells.length > 0) {
      const pick = cells[Math.floor(rng() * cells.length)];
      x = clamp(pick.x, 0.05, 0.95);
      y = clamp(pick.y, 0.05, 0.95);
    }
  }

  return { x, y, vx, vy, chopCounter };
}

/**
 * Selects the nearest positioned cell to the given cursor coordinates.
 */
export function selectNearestCell<T extends PositionedCell>(
  cells: readonly T[],
  cursor: PlayheadPoint,
): T | null {
  if (cells.length === 0) return null;
  let best = cells[0];
  let bestDist = Infinity;
  for (const s of cells) {
    const dx = s.x - cursor.x;
    const dy = s.y - cursor.y;
    const d = dx * dx + dy * dy;
    if (d < bestDist) {
      bestDist = d;
      best = s;
    }
  }
  return best;
}

/** Equal-power crossfade gains from blend ∈ [0, 1] (0 = 100% Grains, 1 = 100% Synth). */
export function computeEqualPowerBlend(blend: number): { grains: number; synth: number } {
  const b = clamp(blend, 0, 1);
  return {
    grains: Math.cos(b * Math.PI * 0.5),
    synth: Math.sin(b * Math.PI * 0.5),
  };
}

/** Soft-saturation tanh WaveShaper curve for `synth.drive` ∈ [0, 1]. */
export function makeDriveCurve(drive: number, samples = 256): Float32Array<ArrayBuffer> {
  const buf = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(buf);
  const k = 1 + clamp(drive, 0, 1) * 14;
  const norm = Math.tanh(k) || 1;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / Math.max(1, samples - 1) - 1;
    curve[i] = Math.tanh(x * k) / norm;
  }
  return curve;
}
