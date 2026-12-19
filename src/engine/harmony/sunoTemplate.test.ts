import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DRIVE_UPLOAD_CAP_BYTES,
  SUNO_TARGET_BASE64_BYTES,
  SUNO_TEMPLATES,
  buildBankCSliceSnippet,
  calcLoopDurationSec,
  estimatePcm16Size,
  formatBytes,
  formatSunoStemFilename,
} from './sunoTemplate';
import { getGenrePreset } from './genrePresets';

test('calcLoopDurationSec computes exact bar-locked durations', () => {
  assert.ok(Math.abs(calcLoopDurationSec(2, 84.1) - 5.7075) < 0.001);
  assert.ok(Math.abs(calcLoopDurationSec(4, 97.9) - 9.8059) < 0.001);
  assert.ok(Math.abs(calcLoopDurationSec(2, 132) - 3.6364) < 0.001);
  assert.equal(calcLoopDurationSec(1, 120, 3), 1.5);
});

test('estimatePcm16Size calculates stereo/mono sizes and threshold flags', () => {
  const burrow2Bar = estimatePcm16Size({ durationSec: 5.7075, sampleRate: 44100, channels: 2 });
  assert.equal(burrow2Bar.frames, Math.round(5.7075 * 44100));
  assert.equal(burrow2Bar.rawBytes, burrow2Bar.frames * 4);
  assert.ok(burrow2Bar.base64Bytes < SUNO_TARGET_BASE64_BYTES);
  assert.equal(burrow2Bar.exceedsTarget, false);
  assert.equal(burrow2Bar.exceedsDriveCap, false);

  const mono = estimatePcm16Size({ durationSec: 5.7075, sampleRate: 44100, channels: 1 });
  assert.equal(mono.rawBytes, burrow2Bar.rawBytes / 2);

  const longLoop = estimatePcm16Size({ durationSec: 40, sampleRate: 44100, channels: 2 });
  assert.equal(longLoop.exceedsTarget, true);
  assert.equal(longLoop.exceedsDriveCap, longLoop.base64Bytes > DRIVE_UPLOAD_CAP_BYTES);
});

test('formatBytes and formatSunoStemFilename produce predictable outputs', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2 KB');
  assert.equal(formatBytes(2 * 1024 * 1024), '2.00 MB');

  assert.equal(
    formatSunoStemFilename({ name: 'Safe Inside Burrow!', bpm: 84.1, key: 'Em', bars: 2, stem: 'drums' }),
    'safeinsideburrow_84.1bpm_em_2bar_drums.wav',
  );
  assert.equal(
    formatSunoStemFilename({ name: 'Jaco Garage', bpm: 132.0, key: 'C#', bars: 4, stem: 'perc' }),
    'jacogarage_132bpm_cs_4bar_perc.wav',
  );
});

test('SUNO_TEMPLATES paired preset IDs all exist in GENRE_PRESETS', () => {
  assert.equal(SUNO_TEMPLATES.length, 4);
  for (const tpl of SUNO_TEMPLATES) {
    assert.ok(tpl.pairedPresetId !== null, `${tpl.id}: expected a paired preset`);
    assert.ok(getGenrePreset(tpl.pairedPresetId), `${tpl.id}: missing preset ${tpl.pairedPresetId}`);
  }
});

test('buildBankCSliceSnippet matches MpcProjectV1 schemaVersion 2 SerializedPcmAudio shape', () => {
  const raw = buildBankCSliceSnippet({
    audioId: 'aud_burrow_dr2',
    sampleRate: 44100,
    channels: 2,
    durationSec: 5.7075,
    sliceCount: 4,
  });
  const parsed = JSON.parse(raw);
  assert.equal(parsed.schemaVersion, 2);
  const asset = parsed.audioAssets.aud_burrow_dr2;
  assert.equal(asset.sampleRate, 44100);
  assert.equal(asset.channels, 2);
  assert.equal(asset.length, Math.round(5.7075 * 44100));
  assert.equal(asset.scale, 1);
  assert.equal(typeof asset.pcm16Base64, 'string');
  assert.deepEqual(Object.keys(parsed.padAudioRefs), ['C1', 'C2', 'C3', 'C4']);
  assert.equal(parsed.padBanks.C.length, 4);
  assert.equal(parsed.padBanks.C[0].startNorm, 0);
  assert.equal(parsed.padBanks.C[3].endNorm, 1);
  assert.equal(parsed.padBanks.C[0].chokeGroup, 3);
  assert.equal(parsed.padBanks.C[0].playMode, 'oneshot');
});
