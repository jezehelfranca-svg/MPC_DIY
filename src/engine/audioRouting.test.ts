import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_DISCRETE_CHANNELS,
  TRACK_OUTPUT_ROUTES,
  computeActiveOutputChannels,
  isRouteAvailableForChannelCount,
  isValidAudioOutputMode,
  isValidTrackOutputRoute,
  parseTrackOutputRoute,
  sanitizeTrackOutputRoute,
} from './audioRouting';

test('TRACK_OUTPUT_ROUTES lists main, mono 3..26, then odd-starting stereo pairs', () => {
  assert.equal(MAX_DISCRETE_CHANNELS, 26);
  const ids = TRACK_OUTPUT_ROUTES.map((r) => r.id);
  assert.equal(ids[0], 'main');
  assert.deepEqual(TRACK_OUTPUT_ROUTES[0].channels, [1, 2]);
  assert.equal(TRACK_OUTPUT_ROUTES.filter((r) => r.kind === 'mono').length, 24);
  assert.equal(TRACK_OUTPUT_ROUTES.filter((r) => r.kind === 'stereo').length, 12);
  assert.equal(ids.length, 1 + 24 + 12);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids[1], 'mono-3');
  assert.equal(ids[24], 'mono-26');
  assert.equal(ids[25], 'stereo-3-4');
  assert.equal(ids[ids.length - 1], 'stereo-25-26');
  for (const r of TRACK_OUTPUT_ROUTES.filter((x) => x.kind === 'stereo')) {
    assert.equal(r.channels[0] % 2, 1);
    assert.equal(r.channels[1], r.channels[0] + 1);
  }
  assert.deepEqual(TRACK_OUTPUT_ROUTES.find((r) => r.id === 'mono-26')?.channels, [26]);
});

test('parseTrackOutputRoute accepts valid routes and falls back to main otherwise', () => {
  assert.equal(parseTrackOutputRoute('main'), 'main');
  assert.equal(parseTrackOutputRoute('mono-3'), 'mono-3');
  assert.equal(parseTrackOutputRoute('mono-26'), 'mono-26');
  assert.equal(parseTrackOutputRoute('stereo-3-4'), 'stereo-3-4');
  assert.equal(parseTrackOutputRoute('stereo-25-26'), 'stereo-25-26');
  // even-starting / non-adjacent / out-of-range / junk
  for (const bad of ['stereo-4-5', 'stereo-2-3', 'stereo-3-5', 'stereo-26-27', 'mono-1', 'mono-2', 'mono-27', 'mono-03', 'x', '', null, undefined, 7, {}]) {
    assert.equal(parseTrackOutputRoute(bad), 'main', String(bad));
  }
});

test('sanitizeTrackOutputRoute and validators use the allowlist', () => {
  assert.equal(sanitizeTrackOutputRoute('mono-10'), 'mono-10');
  assert.equal(sanitizeTrackOutputRoute('stereo-4-5'), null);
  assert.equal(sanitizeTrackOutputRoute(undefined), null);
  assert.equal(isValidTrackOutputRoute('stereo-5-6'), true);
  assert.equal(isValidTrackOutputRoute('stereo-6-7'), false);
  assert.equal(isValidTrackOutputRoute('__proto__'), false);
  assert.equal(isValidAudioOutputMode('off'), true);
  assert.equal(isValidAudioOutputMode('main'), true);
  assert.equal(isValidAudioOutputMode('main-and-tracks'), true);
  assert.equal(isValidAudioOutputMode('tracks'), false);
  assert.equal(isValidAudioOutputMode(undefined), false);
});

test('isRouteAvailableForChannelCount checks every channel of the route', () => {
  assert.equal(isRouteAvailableForChannelCount('main', 2), true);
  assert.equal(isRouteAvailableForChannelCount('mono-3', 2), false);
  assert.equal(isRouteAvailableForChannelCount('mono-3', 3), true);
  assert.equal(isRouteAvailableForChannelCount('stereo-3-4', 3), false);
  assert.equal(isRouteAvailableForChannelCount('stereo-3-4', 4), true);
  assert.equal(isRouteAvailableForChannelCount('mono-26', 26), true);
  assert.equal(isRouteAvailableForChannelCount('mono-26', 64), true);
  assert.equal(isRouteAvailableForChannelCount('nope', 26), false);
  assert.equal(isRouteAvailableForChannelCount('mono-3', Number.NaN), false);
});

test('computeActiveOutputChannels covers off, main, and main-and-tracks', () => {
  assert.deepEqual(computeActiveOutputChannels('off', 26, ['mono-5']), { activeChannels: [], totalActive: 0 });
  assert.deepEqual(computeActiveOutputChannels('main', 26, ['mono-5']), { activeChannels: [1, 2], totalActive: 2 });
  assert.deepEqual(computeActiveOutputChannels('main-and-tracks', 26, []), { activeChannels: [1, 2], totalActive: 2 });
  assert.deepEqual(computeActiveOutputChannels('main-and-tracks', 8, ['mono-5', 'stereo-3-4', 'main', undefined, 'mono-5']), {
    activeChannels: [1, 2, 3, 4, 5],
    totalActive: 5,
  });
  // routes that exceed the hardware are ignored
  assert.deepEqual(computeActiveOutputChannels('main-and-tracks', 4, ['mono-5', 'stereo-3-4', 'stereo-5-6']), {
    activeChannels: [1, 2, 3, 4],
    totalActive: 4,
  });
  assert.deepEqual(computeActiveOutputChannels('main-and-tracks', 2, ['mono-3']), { activeChannels: [1, 2], totalActive: 2 });
});
