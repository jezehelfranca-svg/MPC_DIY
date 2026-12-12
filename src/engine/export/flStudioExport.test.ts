import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFlStudioManifest,
  buildFullSongMidiExport,
  computeAlignedStemTiming,
} from './flStudioExport';
import { compileFlowPlan } from '../flow/compile';
import { createNightLineFlowArrangement, createNightLineSequences } from '../flow/fixtures/nightLine';
import { createTimelineFromSpans } from '../timeline';
import { recordAutomationPoint, type AutomationLane } from '../automation';

/** Minimal SMF parser for verifying header PPQ, track count, conductor markers, and End-of-Track ticks. */
function parseSmfSummary(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  assert.equal(tag, 'MThd');
  const format = view.getUint16(8, false);
  const trackCount = view.getUint16(10, false);
  const ppq = view.getUint16(12, false);

  let pos = 14;
  const trackEndTicks: number[] = [];
  const markers: { tick: number; text: string }[] = [];

  for (let t = 0; t < trackCount; t++) {
    const chunkTag = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
    assert.equal(chunkTag, 'MTrk');
    const len = view.getUint32(pos + 4, false);
    const start = pos + 8;
    const end = start + len;
    let p = start;
    let tick = 0;

    while (p < end) {
      // Read VLQ delta
      let delta = 0;
      let b = 0;
      do {
        b = bytes[p++];
        delta = (delta << 7) | (b & 0x7f);
      } while (b & 0x80);
      tick += delta;

      const status = bytes[p++];
      if (status === 0xff) {
        const metaType = bytes[p++];
        let mlen = 0;
        let mb = 0;
        do {
          mb = bytes[p++];
          mlen = (mlen << 7) | (mb & 0x7f);
        } while (mb & 0x80);
        const payload = bytes.subarray(p, p + mlen);
        if (metaType === 0x06) {
          markers.push({ tick, text: new TextDecoder().decode(payload) });
        }
        p += mlen;
      } else if ((status & 0xf0) === 0xc0 || (status & 0xf0) === 0xd0) {
        p += 1;
      } else {
        p += 2;
      }
    }

    trackEndTicks.push(tick);
    pos = end;
  }

  return { format, trackCount, ppq, markers, trackEndTicks };
}

test('PR 10 Release 2 Gate: Night Line Type 1 MIDI has 480 PPQ, 4 musical tracks + conductor, 10 section markers, and 122,880 total ticks', () => {
  const sequences = createNightLineSequences();
  const flow = createNightLineFlowArrangement();
  const compiled = compileFlowPlan(flow, sequences);
  assert.equal(compiled.ok, true);
  if (!compiled.ok) return;

  const session = createTimelineFromSpans({
    name: 'Night Line Plan',
    sourceType: 'plan',
    bpm: 96,
    swing: 54,
    spans: compiled.spans,
    scenes: flow.scenes,
    sequences,
  });

  const exported = buildFullSongMidiExport({
    session,
    projectName: 'Night Line',
    sourceLabel: 'Plan',
  });

  assert.equal(exported.ppq, 480);
  assert.equal(exported.musicalTrackCount, 4);
  assert.equal(exported.totalTrackCount, 5);
  assert.equal(exported.markerCount, 10);
  assert.equal(exported.totalTicks, 122_880);
  assert.equal(exported.totalBars, 64);

  // Parse raw SMF binary to verify bytes on disk match the Release 2 Gate specification exactly
  const parsed = parseSmfSummary(exported.bytes);
  assert.equal(parsed.format, 1); // Type 1 MIDI
  assert.equal(parsed.ppq, 480);
  assert.equal(parsed.trackCount, 5); // 1 conductor + 4 musical tracks
  assert.equal(parsed.markers.length, 10);
  assert.equal(parsed.markers[0].text, 'Intro');
  assert.equal(parsed.markers[0].tick, 0);
  assert.equal(parsed.markers[9].text, 'Outro');
  assert.equal(parsed.markers[9].tick, 60 * 1920);
  // Every single track (conductor + all 4 musical tracks) ends at exact tick 122,880
  for (const endTick of parsed.trackEndTicks) {
    assert.equal(endTick, 122_880);
  }
});

test('PR 10: Aligned stem timing guarantees identical frame count and manifest includes required metadata', () => {
  const sequences = createNightLineSequences();
  const flow = createNightLineFlowArrangement();
  const compiled = compileFlowPlan(flow, sequences);
  assert.equal(compiled.ok, true);
  if (!compiled.ok) return;

  const session = createTimelineFromSpans({
    name: 'Night Line Plan',
    sourceType: 'plan',
    bpm: 96,
    swing: 54,
    spans: compiled.spans,
    scenes: flow.scenes,
    sequences,
  });

  const timing = computeAlignedStemTiming(session.totalTicks, 96, 44100, 1.25);
  assert.equal(timing.startFrame, 0);
  assert.equal(timing.musicalDurationSec, 160);
  assert.equal(timing.totalDurationSec, 161.25);
  assert.equal(timing.totalFrames, Math.ceil(161.25 * 44100));

  let lanes: AutomationLane[] = [];
  lanes = recordAutomationPoint(lanes, { target: 'fx:lpf', label: 'LPF Sweep', tick: 0, value: 0 });
  lanes = recordAutomationPoint(lanes, { target: 'fx:lpf', label: 'LPF Sweep', tick: 7680, value: 0.8 });

  const manifest = buildFlStudioManifest({
    session,
    projectName: 'Night Line',
    sourceLabel: 'Plan',
    automationLanes: lanes,
  });

  assert.ok(manifest.includes('96 BPM'));
  assert.ok(manifest.includes('44100 Hz'));
  assert.ok(manifest.includes('480 PPQ'));
  assert.ok(manifest.includes('122880 ticks'));
  assert.ok(manifest.includes('SECTION MARKERS (10)'));
  assert.ok(manifest.includes('Chords'));
  assert.ok(manifest.includes('Drums'));
  assert.ok(manifest.includes('LPF Sweep'));
  assert.ok(manifest.includes('FL STUDIO IMPORT & RECREATION NOTES'));
});
