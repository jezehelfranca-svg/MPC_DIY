/** Deterministic 0..1 roll for (seed, lane, absolute step), so probability repeats per take. */
export function rollChance(seed: number, laneIndex: number, absStep: number): number {
  let t = (seed ^ Math.imul(laneIndex + 1, 0x9e3779b1) ^ Math.imul(absStep + 1, 0x85ebca6b)) >>> 0;
  t = (t + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
