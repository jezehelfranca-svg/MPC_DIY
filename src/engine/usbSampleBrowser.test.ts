import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_USB_BROWSER_DEPTH,
  MAX_USB_BROWSER_FILES,
  MAX_USB_FILE_BYTES,
  buildEntriesFromFileList,
  filterUsbSampleEntries,
  isSupportedAudioFileName,
  listUsbSampleFolders,
  scanDirectoryHandle,
  type UsbDirectoryHandleLike,
  type UsbFileHandleLike,
} from './usbSampleBrowser';

function makeFile(name: string, size = 10, relativePath?: string): File {
  const file = new File([new Uint8Array(Math.min(size, 16))], name);
  Object.defineProperty(file, 'size', { value: size });
  if (relativePath) Object.defineProperty(file, 'webkitRelativePath', { value: relativePath });
  return file;
}

type TreeNode = File | { [name: string]: TreeNode };

function makeDir(name: string, tree: { [name: string]: TreeNode }): UsbDirectoryHandleLike {
  return {
    kind: 'directory',
    name,
    values: async function* () {
      for (const [childName, node] of Object.entries(tree)) {
        if (node instanceof File) {
          yield { kind: 'file', name: childName, getFile: async () => node } satisfies UsbFileHandleLike;
        } else {
          yield makeDir(childName, node);
        }
      }
    },
  };
}

test('isSupportedAudioFileName accepts known audio extensions case-insensitively', () => {
  for (const name of ['a.wav', 'A.WAV', 'b.mp3', 'c.ogg', 'd.flac', 'e.m4a', 'f.aac', 'g.aiff', 'h.aif', 'i.webm']) {
    assert.equal(isSupportedAudioFileName(name), true, name);
  }
  for (const name of ['notes.txt', 'song.mid', 'wav', '.wav', 'kick.wav.bak', 'folder']) {
    assert.equal(isSupportedAudioFileName(name), false, name);
  }
});

test('filterUsbSampleEntries filters by query and folder', () => {
  const { entries } = buildEntriesFromFileList([
    makeFile('kick.wav', 5, 'Drive/Drums/kick.wav'),
    makeFile('snare.wav', 5, 'Drive/Drums/snare.wav'),
    makeFile('pad.mp3', 5, 'Drive/Keys/pad.mp3'),
    makeFile('top.ogg', 5, 'Drive/top.ogg'),
  ]);
  assert.deepEqual(listUsbSampleFolders(entries), ['', 'Drums', 'Keys']);
  assert.equal(filterUsbSampleEntries(entries, '', '').length, 4);
  assert.deepEqual(filterUsbSampleEntries(entries, 'KICK', '').map((e) => e.name), ['kick.wav']);
  assert.deepEqual(filterUsbSampleEntries(entries, '', 'Keys').map((e) => e.name), ['pad.mp3']);
  assert.deepEqual(filterUsbSampleEntries(entries, 'wav', 'Keys'), []);
  assert.deepEqual(filterUsbSampleEntries(entries, '  snare ', 'all').map((e) => e.name), ['snare.wav']);
});

test('buildEntriesFromFileList applies extension filter, 500-file cap and 50 MB guard', () => {
  const files: File[] = [
    makeFile('notes.txt'),
    makeFile('._kick.wav'), // dotfile resource fork
    makeFile('huge.wav', MAX_USB_FILE_BYTES + 1),
    makeFile('exact.wav', MAX_USB_FILE_BYTES),
  ];
  for (let i = 0; i < MAX_USB_BROWSER_FILES + 20; i++) files.push(makeFile(`s${i}.wav`));

  const result = buildEntriesFromFileList(files);
  assert.equal(result.entries.length, MAX_USB_BROWSER_FILES);
  assert.equal(result.truncated, true);
  assert.equal(result.skippedTooLarge, 1);
  assert.ok(result.entries.some((e) => e.name === 'exact.wav'));
  assert.ok(!result.entries.some((e) => e.name === 'huge.wav' || e.name === 'notes.txt'));

  const small = buildEntriesFromFileList([makeFile('a.wav'), makeFile('b.flac')]);
  assert.equal(small.truncated, false);
  assert.equal(small.entries.length, 2);
});

test('scanDirectoryHandle walks a mock tree, skips junk and oversized files, and sorts results', async () => {
  const root = makeDir('USB', {
    'readme.txt': makeFile('readme.txt'),
    '.Trashes': { 'deleted.wav': makeFile('deleted.wav') },
    'z-last.wav': makeFile('z-last.wav', 100),
    Drums: {
      'kick.wav': makeFile('kick.wav', 2048),
      'big.wav': makeFile('big.wav', MAX_USB_FILE_BYTES + 1),
      Hats: { 'closed.mp3': makeFile('closed.mp3', 1) },
    },
  });

  const result = await scanDirectoryHandle(root);
  assert.deepEqual(
    result.entries.map((e) => e.relativePath),
    ['Drums/Hats/closed.mp3', 'Drums/kick.wav', 'z-last.wav']
  );
  assert.deepEqual(result.entries.map((e) => e.folder), ['Drums/Hats', 'Drums', '']);
  assert.equal(result.skippedTooLarge, 1);
  assert.equal(result.truncated, false);
  assert.equal(result.entries[1].sizeBytes, 2048);
  assert.equal((await result.entries[1].getFile()).name, 'kick.wav');
});

test('scanDirectoryHandle bounds depth and file count', async () => {
  // Folders up to depth 4 below the root are scanned; d5 is one level too deep.
  assert.equal(MAX_USB_BROWSER_DEPTH, 4);
  const tree = {
    d1: { d2: { d3: { d4: { 'ok.wav': makeFile('ok.wav'), d5: { 'too-deep.wav': makeFile('too-deep.wav') } } } } },
  };
  const depthResult = await scanDirectoryHandle(makeDir('root', tree));
  assert.deepEqual(depthResult.entries.map((e) => e.relativePath), ['d1/d2/d3/d4/ok.wav']);

  const many: { [name: string]: TreeNode } = {};
  for (let i = 0; i < MAX_USB_BROWSER_FILES + 5; i++) many[`f${i}.wav`] = makeFile(`f${i}.wav`);
  const capped = await scanDirectoryHandle(makeDir('root', many));
  assert.equal(capped.entries.length, MAX_USB_BROWSER_FILES);
  assert.equal(capped.truncated, true);

  const custom = await scanDirectoryHandle(makeDir('root', many), { maxFiles: 3 });
  assert.equal(custom.entries.length, 3);
  assert.equal(custom.truncated, true);
});
