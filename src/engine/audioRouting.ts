/**
 * Pure discrete multi-channel output routing model (no Web Audio dependencies).
 *
 * Channel numbers are 1-based hardware outputs: Main is outputs 1-2; direct track routes
 * start at output 3 (`mono-3`, `stereo-3-4`, ...) up to `MAX_DISCRETE_CHANNELS`.
 */

export const MAX_DISCRETE_CHANNELS = 26;

/** Machine-local output mode: `off` mutes everything, `main` is stereo 1-2 only. */
export type AudioOutputMode = 'off' | 'main' | 'main-and-tracks';

type MonoRoute = `mono-${number}`;
type StereoRoute = `stereo-${number}-${number}`;
export type TrackOutputRoute = 'main' | MonoRoute | StereoRoute;

export interface TrackOutputRouteInfo {
  id: TrackOutputRoute;
  label: string;
  kind: 'main' | 'mono' | 'stereo';
  /** 1-based hardware output channels this route occupies. */
  channels: number[];
}

const AUDIO_OUTPUT_MODES: readonly AudioOutputMode[] = ['off', 'main', 'main-and-tracks'];

function buildRoutes(): TrackOutputRouteInfo[] {
  const routes: TrackOutputRouteInfo[] = [{ id: 'main', label: 'Main 1-2', kind: 'main', channels: [1, 2] }];
  for (let ch = 3; ch <= MAX_DISCRETE_CHANNELS; ch++) {
    routes.push({ id: `mono-${ch}`, label: `Out ${ch} (mono)`, kind: 'mono', channels: [ch] });
  }
  for (let ch = 3; ch + 1 <= MAX_DISCRETE_CHANNELS; ch += 2) {
    routes.push({
      id: `stereo-${ch}-${ch + 1}`,
      label: `Out ${ch}-${ch + 1} (stereo)`,
      kind: 'stereo',
      channels: [ch, ch + 1],
    });
  }
  return routes;
}

/** Ordered list: Main, mono 3..26, then stereo pairs 3-4 .. 25-26. */
export const TRACK_OUTPUT_ROUTES: readonly TrackOutputRouteInfo[] = buildRoutes();

const ROUTE_BY_ID: ReadonlyMap<string, TrackOutputRouteInfo> = new Map(TRACK_OUTPUT_ROUTES.map((r) => [r.id, r]));

export function isValidTrackOutputRoute(route: unknown): route is TrackOutputRoute {
  return typeof route === 'string' && ROUTE_BY_ID.has(route);
}

export function isValidAudioOutputMode(mode: unknown): mode is AudioOutputMode {
  return typeof mode === 'string' && (AUDIO_OUTPUT_MODES as readonly string[]).includes(mode);
}

/** Allowlist: returns the route when valid, otherwise `null`. */
export function sanitizeTrackOutputRoute(route: unknown): TrackOutputRoute | null {
  return isValidTrackOutputRoute(route) ? route : null;
}

/** Lenient parse that falls back to `'main'` for invalid input, including even-starting stereo pairs. */
export function parseTrackOutputRoute(route: unknown): TrackOutputRoute {
  return sanitizeTrackOutputRoute(route) ?? 'main';
}

export function getTrackOutputRouteInfo(route: unknown): TrackOutputRouteInfo {
  return ROUTE_BY_ID.get(parseTrackOutputRoute(route)) ?? TRACK_OUTPUT_ROUTES[0];
}

/** True when every channel of `route` fits inside `maxChannels` hardware outputs. */
export function isRouteAvailableForChannelCount(route: unknown, maxChannels: number): boolean {
  const info = ROUTE_BY_ID.get(typeof route === 'string' ? route : '');
  if (!info) return false;
  const limit = Math.min(MAX_DISCRETE_CHANNELS, Math.floor(Number.isFinite(maxChannels) ? maxChannels : 0));
  return info.channels.every((ch) => ch <= limit);
}

/**
 * Hardware channels (1-based, ascending) that can carry signal for a mode: `off` -> none,
 * `main` -> 1-2, `main-and-tracks` -> 1-2 plus every track route that fits `maxChannels`.
 */
export function computeActiveOutputChannels(
  mode: AudioOutputMode,
  maxChannels: number,
  trackRoutes: Iterable<TrackOutputRoute | null | undefined> = []
): { activeChannels: number[]; totalActive: number } {
  if (mode === 'off') return { activeChannels: [], totalActive: 0 };
  const active = new Set<number>([1, 2]);
  if (mode === 'main-and-tracks') {
    for (const route of trackRoutes) {
      if (!route || route === 'main' || !isRouteAvailableForChannelCount(route, maxChannels)) continue;
      for (const ch of ROUTE_BY_ID.get(route)!.channels) active.add(ch);
    }
  }
  const activeChannels = [...active].sort((a, b) => a - b);
  return { activeChannels, totalActive: activeChannels.length };
}
