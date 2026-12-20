import test from 'node:test';
import assert from 'node:assert/strict';
import { appendMaster, readMaster } from './nexus';
import { collectTimelineEventsInWindow } from './playback';
import { localRequest, options, readRun } from '../../../scripts/nexusBridge';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

function master(count = 2) {
  function track(name: string, notes: number[], channel = 0) {
    const data = [255, 3, name.length, ...Buffer.from(name)];
    const body = [0, ...data];
    for (const pitch of notes) body.push(0, 144 + channel, pitch, 100, 131, 96, 128 + channel, pitch, 0);
    body.push(0, 255, 47, 0);
    const head = Buffer.alloc(8);
    head.write('MTrk');
    head.writeUInt32BE(body.length, 4);
    return Buffer.concat([head, Buffer.from(body)]);
  }
  return Buffer.concat([
    Buffer.from('4d546864000000060001000301e0', 'hex'),
    track('Bass', [37]), track('Piano', Array(count).fill(61)), track('Drums', [40, 49], 9),
  ]);
}

test('NEXUS keeps long arrangements, pitch, drum routing, duration and timing', () => {
  const file = readMaster(master(993));
  const session = appendMaster(null, file, 120);
  assert.deepEqual(session.tracks.map(t => t.instrument), ['subBass', 'keys', 'kitAcoustic']);
  assert.deepEqual(session.tracks.map(t => t.midiChannel), [0, 1, 9]);
  const last = session.clips[1].notes.at(-1)!;
  assert.equal(last.rawStartTick, 992 * 480);
  assert.equal(last.durationTicks, 480);
  assert.equal(last.midi, 61);
  const events = collectTimelineEventsInWindow(session, 0, session.totalTicks);
  assert.equal(events.length, 996);
  assert.deepEqual(events.filter(e => e.isDrum).map(e => e.midi), [40, 49]);
});

test('NEXUS appends muted review clips atomically without changing previous tracks', () => {
  const file = readMaster(master());
  const base = appendMaster(null, file, 130);
  const next = appendMaster(base, file, 130, true);
  assert.equal(base.tracks.length, 3);
  assert.equal(next.bpm, 130);
  assert.deepEqual(next.tracks.slice(3).map(t => t.midiChannel), [2, 3, 9]);
  assert.ok(next.tracks.slice(3).every(t => t.muted && !t.armed));
  assert.equal(collectTimelineEventsInWindow(next, 0, next.totalTicks).length, 5);
  const full = { ...base, tracks: Array.from({ length: 16 }, (_, midiChannel) => ({ ...base.tracks[0], midiChannel })) };
  assert.throws(() => appendMaster(full, file, 130), /free melodic/);
  assert.equal(full.clips.length, 3);
});

test('NEXUS rejects truncated, wrong-resolution and non-MIDI inputs', () => {
  assert.throws(() => readMaster(master().subarray(0, -1)), /Incomplete|Unexpected end/);
  const other = master();
  other.writeUInt16BE(96, 12);
  assert.throws(() => readMaster(other), /480 PPQ/);
  assert.throws(() => readMaster(new Uint8Array(4)), /MThd/);
});

test('NEXUS bridge accepts only same-origin loopback requests and typed options', () => {
  const headers = { host: 'localhost:3000', origin: 'http://localhost:3000', 'x-mpc-nexus': '1' };
  const req = { headers, socket: { remoteAddress: '127.0.0.1' } };
  assert.equal(localRequest(req), true);
  assert.equal(localRequest({ ...req, headers: { ...headers, origin: 'http://example.org' } }), false);
  assert.equal(localRequest({ ...req, headers: { ...headers, host: 'example.org', origin: 'http://example.org' } }), false);
  assert.equal(localRequest({ ...req, headers: {} }), false);
  const valid = { bpm: 130, key: 'Db major', preset: 'balanced', buildFlp: true };
  assert.ok(options(valid)?.includes('--build-flp'));
  assert.equal(options({ ...valid, key: '--output-dir' }), null);
  assert.equal(options({ ...valid, bpm: 0 }), null);
  assert.equal(options({ ...valid, buildFlp: 'false' }), null);
  assert.ok(!options({ ...valid, folder: 'untrusted' })?.includes('untrusted'));
});

test('NEXUS bridge requires a complete run and checks master bytes before delivery', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'mpc-nexus-'));
  try {
    const id = path.basename(folder);
    const hashes = { 'Piano.wav': 'a'.repeat(64) };
    const artifacts: Record<string, unknown> = {};
    for (const name of ['raw', 'quantized']) await mkdir(path.join(folder, name));
    const report = { run_id: id, ppq: 480, input_integrity_verified: true, source_hashes_before: hashes, source_hashes_after: hashes };
    for (const [key, data] of Object.entries({
      'extraction_report.json': Buffer.from(JSON.stringify(report)),
      'raw/Test_All_Instrumental.mid': master(), 'quantized/Test_All_Instrumental.mid': master(),
    })) {
      await writeFile(path.join(folder, key), data);
      artifacts[key] = { bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') };
    }
    await writeFile(path.join(folder, 'manifest.json'), JSON.stringify({ run_id: id, source_wav_sha256: hashes, artifacts }));
    await assert.rejects(readRun(folder, false));
    await writeFile(path.join(folder, 'COMPLETE.json'), JSON.stringify({ status: 'COMPLETE', run_id: id, artifact_count: 3 }));
    assert.equal((await readRun(folder, false)).masters.raw, master().toString('base64'));
    await assert.rejects(readRun(folder, true), /Missing output/);
    await writeFile(path.join(folder, 'raw/Test_All_Instrumental.mid'), 'bad');
    await assert.rejects(readRun(folder, false), /Invalid artifact/);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
