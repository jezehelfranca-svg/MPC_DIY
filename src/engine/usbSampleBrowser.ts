/**
 * Local / USB drive sample browser engine.
 *
 * Pure, bounded helpers that turn a File System Access directory handle (Chromium) or an
 * `<input webkitdirectory>` FileList (fallback) into a flat, filterable list of audio files.
 * Nothing is decoded here: the UI decodes only the single file the user chooses to load.
 */

export const MAX_USB_BROWSER_FILES = 500;
export const MAX_USB_BROWSER_DEPTH = 4;
export const MAX_USB_FILE_BYTES = 50 * 1024 * 1024;

const SUPPORTED_AUDIO_EXTENSIONS = [
  '.wav',
  '.mp3',
  '.ogg',
  '.flac',
  '.m4a',
  '.aac',
  '.aiff',
  '.aif',
  '.webm',
] as const;

export function isSupportedAudioFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return SUPPORTED_AUDIO_EXTENSIONS.some((ext) => lower.endsWith(ext) && lower.length > ext.length);
}

export interface UsbSampleEntry {
  id: string;
  name: string;
  /** Path relative to the picked folder, using `/` separators. */
  relativePath: string;
  /** Parent folder relative to the picked folder ('' for files directly inside it). */
  folder: string;
  sizeBytes: number;
  getFile: () => Promise<File>;
}

export interface UsbScanResult {
  entries: UsbSampleEntry[];
  /** True when more than the file cap of supported audio files exist. */
  truncated: boolean;
  /** Supported audio files skipped because they exceed the size limit. */
  skippedTooLarge: number;
}

export interface UsbScanOptions {
  maxFiles?: number;
  maxDepth?: number;
  maxFileBytes?: number;
}

/** Minimal structural subset of the File System Access API used by the scanner. */
export interface UsbFileHandleLike {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
}
export interface UsbDirectoryHandleLike {
  kind: 'directory';
  name: string;
  values: () => AsyncIterable<UsbFileHandleLike | UsbDirectoryHandleLike>;
}

function compareEntries(a: UsbSampleEntry, b: UsbSampleEntry): number {
  return a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true, sensitivity: 'base' });
}

function isHiddenName(name: string): boolean {
  // Skips dotfiles such as macOS "._kick.wav" resource forks and ".Trashes".
  return name.startsWith('.');
}

function dirname(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx < 0 ? '' : path.slice(0, idx);
}

export async function scanDirectoryHandle(
  dirHandle: UsbDirectoryHandleLike,
  options: UsbScanOptions = {}
): Promise<UsbScanResult> {
  const maxFiles = options.maxFiles ?? MAX_USB_BROWSER_FILES;
  const maxDepth = options.maxDepth ?? MAX_USB_BROWSER_DEPTH;
  const maxFileBytes = options.maxFileBytes ?? MAX_USB_FILE_BYTES;
  const entries: UsbSampleEntry[] = [];
  let truncated = false;
  let skippedTooLarge = 0;

  const walk = async (dir: UsbDirectoryHandleLike, prefix: string, depth: number): Promise<void> => {
    const children: (UsbFileHandleLike | UsbDirectoryHandleLike)[] = [];
    for await (const child of dir.values()) children.push(child);
    // Deterministic traversal regardless of the platform's iteration order
    children.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

    for (const child of children) {
      if (truncated) return;
      if (isHiddenName(child.name)) continue;
      if (child.kind === 'directory') {
        if (depth < maxDepth) await walk(child, `${prefix}${child.name}/`, depth + 1);
        continue;
      }
      if (!isSupportedAudioFileName(child.name)) continue;

      let file: File;
      try {
        file = await child.getFile();
      } catch {
        continue; // unreadable / removed mid-scan
      }
      if (file.size > maxFileBytes) {
        skippedTooLarge += 1;
        continue;
      }
      if (entries.length >= maxFiles) {
        truncated = true;
        return;
      }
      const relativePath = `${prefix}${child.name}`;
      entries.push({
        id: `dir:${relativePath}`,
        name: child.name,
        relativePath,
        folder: dirname(relativePath),
        sizeBytes: file.size,
        getFile: () => Promise.resolve(file),
      });
    }
  };

  await walk(dirHandle, '', 0);
  entries.sort(compareEntries);
  return { entries, truncated, skippedTooLarge };
}

/** Fallback for `<input type="file" webkitdirectory multiple />` (non-Chromium browsers). */
export function buildEntriesFromFileList(
  files: FileList | File[],
  options: UsbScanOptions = {}
): UsbScanResult {
  const maxFiles = options.maxFiles ?? MAX_USB_BROWSER_FILES;
  const maxFileBytes = options.maxFileBytes ?? MAX_USB_FILE_BYTES;
  const entries: UsbSampleEntry[] = [];
  let truncated = false;
  let skippedTooLarge = 0;

  for (const file of Array.from(files)) {
    if (!isSupportedAudioFileName(file.name)) continue;
    const rawPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const segments = rawPath.split('/').filter(Boolean);
    if (segments.some(isHiddenName)) continue;
    if (file.size > maxFileBytes) {
      skippedTooLarge += 1;
      continue;
    }
    if (entries.length >= maxFiles) {
      truncated = true;
      break;
    }
    // Drop the picked folder's own name so paths match scanDirectoryHandle output
    const relativePath = (segments.length > 1 ? segments.slice(1) : segments).join('/');
    entries.push({
      id: `list:${entries.length}:${relativePath}`,
      name: file.name,
      relativePath,
      folder: dirname(relativePath),
      sizeBytes: file.size,
      getFile: () => Promise.resolve(file),
    });
  }

  entries.sort(compareEntries);
  return { entries, truncated, skippedTooLarge };
}

export function listUsbSampleFolders(entries: readonly UsbSampleEntry[]): string[] {
  return Array.from(new Set(entries.map((e) => e.folder))).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  );
}

/** `folder` of '' (or 'all') matches every folder; `query` matches the relative path, case-insensitively. */
export function filterUsbSampleEntries(
  entries: readonly UsbSampleEntry[],
  query: string,
  folder: string
): UsbSampleEntry[] {
  const needle = query.trim().toLowerCase();
  const anyFolder = folder === '' || folder === 'all';
  return entries.filter(
    (entry) =>
      (anyFolder || entry.folder === folder) &&
      (needle === '' || entry.relativePath.toLowerCase().includes(needle))
  );
}

export function formatUsbFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
