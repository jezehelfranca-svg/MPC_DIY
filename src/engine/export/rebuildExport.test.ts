import test from 'node:test';
import assert from 'node:assert/strict';
import { OfflineAudioContext as NodeContext } from 'node-web-audio-api';
import { arrangeSong, createSongTimeline, SONG_RATE, type SongAnalysis } from '../harmony/rebuild';
import { DEFAULT_PATCH } from '../patchDesigner';
import { buildFlStudioManifest, buildFullSongMidiExport, renderAlignedWavStems } from './flStudioExport';

const analysis: SongAnalysis = {
  frames: SONG_RATE * 2, bpm: 120, confident: true, weakVoice: false, hits: [],
  chords: [{ time: .5, end: 1.5, name: 'C', notes: [60, 64, 67], bass: 36, strength: .7 }],
  transcription: {
    bass: [{ time: .75, end: 1.25, midi: 40, velocity: .6, confidence: .9 }],
    lead: [{ time: 1, end: 1.5, midi: 72, velocity: .7, confidence: .95 }],
  },
};

function fixture(mode: 'faithful' | 'enhanced') {
  const parts = arrangeSong(analysis, mode);
  const session = createSongTimeline('Rebuilt', analysis, parts, { voice: [.5], crte: [.25] }, 'drift', 1);
  session.tracks.find(t => t.id === 'crte')!.muted = true;
  return { projectName: 'Rebuilt', sourceLabel: 'Timeline' as const, session, masterVolume: 1, patch: DEFAULT_PATCH };
}

test('Rebuilt MIDI preserves detected parts and excludes audio and muted pad program changes', () => {
  for (const mode of ['faithful', 'enhanced'] as const) {
    const opts = fixture(mode);
    const midi = buildFullSongMidiExport(opts);
    assert.equal(midi.ppq, 480);
    assert.equal(midi.totalTicks, 1920);
    assert.deepEqual(midi.spec.tracks.map(t => t.channel), [0, 1, 2]);
    assert.equal(new DataView(midi.bytes.buffer).getUint16(10), 4); // 3 parts + conductor
    assert.equal(midi.totalNotes, 5);
    assert.equal(midi.spec.tracks[2].notes[0].midi, 40);
    assert.equal(midi.spec.tracks[2].notes[0].time, 1.5);
    assert.equal(midi.spec.tracks[1].notes[0].midi, 72);
    assert.equal(midi.spec.tracks[1].notes[0].time, 2);
    assert.match(buildFlStudioManifest(opts), /Original vocal\s+\| Audio only/);
    opts.session.tracks.find(t => t.id === 'voice')!.solo = true;
    assert.equal(buildFullSongMidiExport(opts).musicalTrackCount, 0);
  }
});

test('Rebuilt stereo vocal and reference WAVs retain the same vocal onset and aligned frame count', async t => {
  const previous = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = NodeContext;
  t.after(() => { globalThis.OfflineAudioContext = previous; });
  const opts = fixture('enhanced');
  const left = new Float32Array(analysis.frames);
  const right = new Float32Array(analysis.frames);
  const frame = SONG_RATE / 4;
  left[frame] = .5;
  right[frame] = -.25;
  const { stems, timing } = await renderAlignedWavStems({
    ...opts,
    getAudioAssetBuffer: id => {
      assert.equal(id, 'voice'); // Muted CRTE must never request an asset.
      return { channels: [left, right], sampleRate: SONG_RATE };
    },
  });
  assert.deepEqual(stems.map(s => s.id), ['voice', 'keys', 'guitar', 'bass', 'reference-mix']);
  assert.equal(timing.totalFrames, SONG_RATE * 3.25);
  for (const stem of stems) {
    const wav = new DataView(await stem.blob.arrayBuffer());
    assert.equal(stem.frameCount, timing.totalFrames);
    assert.equal(wav.byteLength, 44 + 4 * timing.totalFrames);
    assert.equal(wav.getUint32(24, true), SONG_RATE);
    const onset = 44 + 4 * frame;
    assert.equal(wav.getInt16(onset - 4, true), 0);
    if (stem.id === 'voice' || stem.id === 'reference-mix') {
      assert.ok(Math.abs(wav.getInt16(onset, true) - 16383) <= 1);
      assert.ok(Math.abs(wav.getInt16(onset + 2, true) + 8192) <= 1);
    } else {
      assert.equal(wav.getInt16(onset, true), 0);
      assert.ok(new Int16Array(wav.buffer, 44).some(sample => sample !== 0));
    }
  }
});

test('Solo vocal respects edited clip offset, start and gain. Missing assets fail explicitly', async t => {
  const previous = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = NodeContext;
  t.after(() => { globalThis.OfflineAudioContext = previous; });
  const opts = fixture('faithful');
  const track = opts.session.tracks.find(tr => tr.id === 'voice')!;
  track.solo = true;
  track.gain = .5;
  const clip = opts.session.clips.find(c => c.trackId === track.id)!;
  clip.startTick = 480;
  clip.lengthTicks = 960;
  clip.audioOffsetSec = .25;
  clip.gain = .5;
  await assert.rejects(renderAlignedWavStems(opts), /Missing audio for Original vocal/);

  const buffer = new NodeContext(2, 128, SONG_RATE).createBuffer(2, analysis.frames, SONG_RATE);
  buffer.getChannelData(0)[SONG_RATE / 2] = .5;
  const { stems } = await renderAlignedWavStems({ ...opts, getAudioAssetBuffer: () => buffer });
  assert.deepEqual(stems.map(s => s.id), ['voice', 'reference-mix']);
  const view = new DataView(await stems[0].blob.arrayBuffer());
  assert.equal(view.getInt16(44 + 4 * SONG_RATE / 2, true), 0);
  assert.ok(Math.abs(view.getInt16(44 + 4 * SONG_RATE * .75, true) - 4095) <= 1);
});
