/** Arrange stays hidden unless the build sets VITE_ARRANGER=1 (packages 1–4 must pass first). */
export function isArrangerEnabled(env: Record<string, unknown> = (import.meta as { env?: Record<string, unknown> }).env ?? {}): boolean {
  return env.VITE_ARRANGER === '1' || env.VITE_ARRANGER === 'true';
}
