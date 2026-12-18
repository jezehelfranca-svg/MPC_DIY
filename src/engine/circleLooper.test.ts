import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CIRCLE_LOOP_COUNT,
  WAVEFORM_RING_BINS,
  computeRingArcDashOffset,
  createInitialCircleLoops,
  extractRadialWaveformPeaks,
  findAudioInputOnsetIndex,
  getCircleStatusLabel,
  resolveCircleEffectiveGain,
  resolveCircleTapAction,
} from './circleLooper';

describe('circleLooper', () => {
  it('initializes exactly 16 empty loop circles L01..L16 with default all-sound capture', () => {
    const circles = createInitialCircleLoops();
    assert.equal(circles.length, CIRCLE_LOOP_COUNT);
    assert.equal(CIRCLE_LOOP_COUNT, 16);
    assert.equal(circles[0].id, 'L01');
    assert.equal(circles[15].id, 'L16');
    assert.equal(circles[0].captureSource, 'all');
    assert.equal(circles[0].status, 'empty');
    assert.equal(circles[0].hasAudio, false);
    assert.equal(circles[0].volume, 0.9);
  });

  it('resolves mute and global solo precedence cleanly', () => {
    assert.equal(resolveCircleEffectiveGain({ volume: 0.8, muted: false, solo: false }, false), 0.8);
    assert.equal(resolveCircleEffectiveGain({ volume: 0.8, muted: true, solo: false }, false), 0);
    assert.equal(resolveCircleEffectiveGain({ volume: 0.8, muted: false, solo: false }, true), 0);
    assert.equal(resolveCircleEffectiveGain({ volume: 0.8, muted: false, solo: true }, true), 0.8);
    assert.equal(resolveCircleEffectiveGain({ volume: 0.8, muted: true, solo: true }, true), 0);
    assert.equal(resolveCircleEffectiveGain({ volume: 1.5, muted: false, solo: false }, false), 1);
  });

  it('computes circular progress ring stroke-dashoffset accurately', () => {
    const c = 200;
    assert.equal(computeRingArcDashOffset(0, c), 200);
    assert.equal(computeRingArcDashOffset(0.25, c), 150);
    assert.equal(computeRingArcDashOffset(0.5, c), 100);
    assert.equal(computeRingArcDashOffset(1, c), 0);
    assert.equal(computeRingArcDashOffset(-0.2, c), 200);
    assert.equal(computeRingArcDashOffset(1.8, c), 0);
  });

  it('extracts normalized radial waveform peaks from PCM buffers', () => {
    const pcm = new Float32Array(4800);
    // First half loud (0.5), second half quiet (0.1)
    for (let i = 0; i < 2400; i++) pcm[i] = 0.5 * Math.sin(i * 0.1);
    for (let i = 2400; i < 4800; i++) pcm[i] = 0.1 * Math.sin(i * 0.1);

    const peaks = extractRadialWaveformPeaks(pcm, WAVEFORM_RING_BINS);
    assert.equal(peaks.length, WAVEFORM_RING_BINS);
    assert.ok(peaks[4] > 0.9, 'loud section normalizes near 1.0');
    assert.ok(peaks[40] < 0.3 && peaks[40] > 0.1, 'quiet section preserves relative dynamics');
    assert.deepEqual(extractRadialWaveformPeaks(new Float32Array(0), 16), []);
  });

  it('resolves tap actions and accessible status labels for all loop states', () => {
    assert.equal(resolveCircleTapAction('empty', false, 'replace'), 'arm-record');
    assert.equal(resolveCircleTapAction('armed', false, 'replace'), 'cancel-arm');
    assert.equal(resolveCircleTapAction('recording', false, 'replace'), 'finish-record');
    assert.equal(resolveCircleTapAction('playing', true, 'replace'), 'toggle-stop');
    assert.equal(resolveCircleTapAction('playing', true, 'overdub'), 'arm-overdub');
    assert.equal(resolveCircleTapAction('stopped', true, 'replace'), 'toggle-start');
    assert.equal(resolveCircleTapAction('queued-start', true, 'replace'), 'cancel-queue');
    assert.equal(resolveCircleTapAction('queued-stop', true, 'replace'), 'cancel-queue');

    assert.equal(getCircleStatusLabel('armed', true, true), 'OVD ARM');
    assert.equal(getCircleStatusLabel('armed', false, false, true), 'WAIT INPUT');
    assert.equal(getCircleStatusLabel('armed', true, true, true), 'OVD WAIT');
    assert.equal(getCircleStatusLabel('recording', false, false), 'REC');
    assert.equal(getCircleStatusLabel('recording', true, true), 'OVERDUB');
    assert.equal(getCircleStatusLabel('playing', false, true), 'PLAY');
    assert.equal(getCircleStatusLabel('empty', false, false), 'TAP REC');
  });

  it('detects stereo audio onset index for wait-for-input recording and ignores silence', () => {
    const silentL = new Float32Array(256);
    const silentR = new Float32Array(256);
    silentL.fill(0.001);
    assert.equal(findAudioInputOnsetIndex(silentL, silentR), -1);

    const hitL = new Float32Array(256);
    const hitR = new Float32Array(256);
    hitR[137] = -0.045;
    assert.equal(findAudioInputOnsetIndex(hitL, hitR), 137);

    const leftHitL = new Float32Array(128);
    const leftHitR = new Float32Array(128);
    leftHitL[12] = 0.02;
    assert.equal(findAudioInputOnsetIndex(leftHitL, leftHitR, 0.01), 12);
  });
});
