import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeMidiToStyleProject,
  buildYamahaStyleBytes,
  createDemoSongMidi,
  detectChordFromPitches,
  formatChord,
  getSectionNotes,
  transposeNoteForChord,
} from './yamahaStyle';

function readAscii(bytes: Uint8Array, offset: number, len: number): string {
  return String.fromCharCode(...bytes.slice(offset, offset + len));
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

test('demo song analysis detects tracks, chords, key, sections, and excludes lead melody', () => {
  const midi = createDemoSongMidi();
  const project = analyzeMidiToStyleProject(midi, 'Africa Demo');

  assert.equal(project.totalBars, 16);
  assert.equal(project.bpm, 96);
  assert.equal(project.bars.length, 16);
  assert.equal(project.bars[0].chordName, 'Am');
  assert.equal(project.bars[1].chordName, 'F');
  assert.equal(project.bars[2].chordName, 'C');
  assert.equal(project.bars[3].chordName, 'G');

  const roleOf = (name: string) => project.mappings.find((m) => m.trackName === name)?.role;
  assert.equal(roleOf('Drums'), 'rhythm2');
  assert.equal(roleOf('Bass'), 'bass');
  assert.equal(roleOf('Electric Piano'), 'chord1');
  assert.equal(roleOf('Warm Pad'), 'pad');
  assert.equal(roleOf('Brass Phrase'), 'phrase1');
  assert.equal(roleOf('Lead Melody'), 'exclude');

  assert.ok(project.sections.some((s) => s.id === 'Intro A'));
  assert.ok(project.sections.some((s) => s.id === 'Main A'));
  assert.ok(project.sections.some((s) => s.id === 'Ending A'));
});

test('chord detection and live chord transposition handle major/minor qualities accurately', () => {
  assert.equal(formatChord(detectChordFromPitches([60, 64, 67])), 'C');
  assert.equal(formatChord(detectChordFromPitches([57, 60, 64])), 'Am');
  assert.equal(formatChord(detectChordFromPitches([55, 59, 62, 65])), 'G7');

  // Drums never transpose
  assert.equal(
    transposeNoteForChord(36, 'rhythm2', { root: 0, quality: 'maj' }, { root: 5, quality: 'min' }),
    36
  );

  // Bass root transposes C2 (36) -> F2 (41)
  assert.equal(
    transposeNoteForChord(36, 'bass', { root: 0, quality: 'maj' }, { root: 5, quality: 'maj' }),
    41
  );

  // Major 3rd E4 (64) over C major -> Eb4 (63) over C minor
  assert.equal(
    transposeNoteForChord(64, 'chord1', { root: 0, quality: 'maj' }, { root: 0, quality: 'min' }),
    63
  );
});

test('excluded melody notes are omitted from section playback and exported SFF1 .sty has valid MThd/MTrk/CASM chunks', () => {
  const project = analyzeMidiToStyleProject(createDemoSongMidi(), 'Test Style');
  const mainA = getSectionNotes(project, 'Main A');
  assert.ok(mainA.events.length > 0);
  assert.ok(mainA.events.every((e) => e.channel >= 8 && e.channel <= 15));

  const bytes = buildYamahaStyleBytes(project);
  assert.equal(readAscii(bytes, 0, 4), 'MThd');
  const mthdLen = readU32(bytes, 4);
  assert.equal(mthdLen, 6);
  // Format 0
  assert.equal((bytes[8] << 8) | bytes[9], 0);
  // 1 track
  assert.equal((bytes[10] << 8) | bytes[11], 1);

  const mtrkOffset = 8 + mthdLen;
  assert.equal(readAscii(bytes, mtrkOffset, 4), 'MTrk');
  const mtrkLen = readU32(bytes, mtrkOffset + 4);
  const mtrkText = readAscii(bytes, mtrkOffset + 8, mtrkLen);
  assert.ok(mtrkText.includes('SFF1'), 'missing SFF1 marker');
  assert.ok(mtrkText.includes('SInt'), 'missing SInt marker');
  assert.ok(mtrkText.includes('Intro A'), 'missing Intro A marker');
  assert.ok(mtrkText.includes('Main A'), 'missing Main A marker');
  assert.ok(mtrkText.includes('Ending A'), 'missing Ending A marker');

  const casmOffset = mtrkOffset + 8 + mtrkLen;
  assert.equal(readAscii(bytes, casmOffset, 4), 'CASM');
  const casmLen = readU32(bytes, casmOffset + 4);
  assert.equal(casmOffset + 8 + casmLen, bytes.length);
  const casmBody = readAscii(bytes, casmOffset + 8, casmLen);
  assert.ok(casmBody.includes('CSEG'), 'missing CSEG chunk');
  assert.ok(casmBody.includes('Sdec'), 'missing Sdec chunk');
  assert.ok(casmBody.includes('Ctab'), 'missing Ctab chunk');
});
