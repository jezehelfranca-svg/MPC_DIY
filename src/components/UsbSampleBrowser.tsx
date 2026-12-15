/**
 * Local / USB drive sample browser modal.
 *
 * Picks a folder (File System Access API on Chromium, `<input webkitdirectory>` elsewhere),
 * lists bounded audio files, previews one at a time, and hands ONLY the chosen file to
 * `onLoadFile` (which decodes it onto the selected pad). Nothing else is decoded.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen, Play, Square, Upload, X } from 'lucide-react';
import {
  MAX_USB_BROWSER_FILES,
  MAX_USB_FILE_BYTES,
  buildEntriesFromFileList,
  filterUsbSampleEntries,
  formatUsbFileSize,
  listUsbSampleFolders,
  scanDirectoryHandle,
  type UsbDirectoryHandleLike,
  type UsbSampleEntry,
  type UsbScanResult,
} from '../engine/usbSampleBrowser';

interface UsbSampleBrowserProps {
  open: boolean;
  onClose: () => void;
  /** Decodes the chosen file onto the selected pad (e.g. App's decodeAudioFileToPad flow). */
  onLoadFile: (file: File) => void | Promise<void>;
  selectedPadLabel?: string;
}

type PickerWindow = Window & {
  showDirectoryPicker?: (options?: { mode?: 'read' }) => Promise<UsbDirectoryHandleLike>;
};

export const UsbSampleBrowser: React.FC<UsbSampleBrowserProps> = ({
  open,
  onClose,
  onLoadFile,
  selectedPadLabel,
}) => {
  const [result, setResult] = useState<UsbScanResult | null>(null);
  const [query, setQuery] = useState('');
  const [folder, setFolder] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const previewSeqRef = useRef(0);

  const stopPreview = useCallback(() => {
    previewSeqRef.current += 1;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.onended = null;
      audio.onerror = null;
      audio.removeAttribute('src');
      audioRef.current = null;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setPreviewId(null);
  }, []);

  // Release audio + object URL when the modal closes or unmounts
  useEffect(() => {
    if (!open) stopPreview();
  }, [open, stopPreview]);
  useEffect(() => stopPreview, [stopPreview]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const applyResult = useCallback(
    (next: UsbScanResult) => {
      stopPreview();
      setResult(next);
      setFolder('');
      setQuery('');
      setSelectedId(null);
      setError(next.entries.length === 0 ? 'No supported audio files found in that folder.' : null);
    },
    [stopPreview]
  );

  const handlePickFolder = async () => {
    const picker = (window as PickerWindow).showDirectoryPicker;
    if (typeof picker !== 'function') {
      fallbackInputRef.current?.click();
      return;
    }
    try {
      // Must be invoked synchronously inside the click gesture
      const handle = await picker.call(window, { mode: 'read' });
      setBusy(true);
      applyResult(await scanDirectoryHandle(handle));
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setError('Could not read that folder. Check drive permissions and try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleFallbackFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    applyResult(buildEntriesFromFileList(files));
  };

  const entries = result?.entries ?? [];
  const folders = useMemo(() => listUsbSampleFolders(entries), [entries]);
  const visible = useMemo(() => filterUsbSampleEntries(entries, query, folder), [entries, query, folder]);
  const selected: UsbSampleEntry | null = entries.find((e) => e.id === selectedId) ?? null;

  const handlePreview = async (entry: UsbSampleEntry) => {
    if (previewId === entry.id) {
      stopPreview();
      return;
    }
    stopPreview();
    const seq = previewSeqRef.current;
    try {
      const file = await entry.getFile();
      if (seq !== previewSeqRef.current) return; // superseded by a newer preview / stop / close
      const url = URL.createObjectURL(file);
      objectUrlRef.current = url;
      const audio = new Audio(url);
      audio.onended = () => stopPreview();
      audio.onerror = () => {
        setError(`Cannot preview "${entry.name}" in this browser.`);
        stopPreview();
      };
      audioRef.current = audio;
      setPreviewId(entry.id);
      await audio.play();
    } catch {
      if (seq === previewSeqRef.current) {
        setError(`Cannot preview "${entry.name}" in this browser.`);
        stopPreview();
      }
    }
  };

  const handleLoad = async (entry: UsbSampleEntry) => {
    stopPreview();
    setBusy(true);
    try {
      const file = await entry.getFile(); // only the chosen file is read
      await onLoadFile(file);
      onClose();
    } catch {
      setError(`Could not load "${entry.name}".`);
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="USB / Folder Sample Browser"
      data-testid="usb-sample-browser-modal"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-lg border border-[#2a3348] bg-[#10141f] text-[#e5ebf5] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#222836] bg-[#131826]">
          <div>
            <h2 className="font-display text-sm font-semibold text-white">USB / Folder Sample Browser</h2>
            <p className="text-[11px] text-[#8d98ae]">
              Up to {MAX_USB_BROWSER_FILES} audio files, max {Math.round(MAX_USB_FILE_BYTES / (1024 * 1024))} MB each.
              Only the file you load is decoded{selectedPadLabel ? ` onto ${selectedPadLabel}` : ''}.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sample browser"
            className="p-1.5 rounded bg-[#1c212e] hover:bg-[#262e42] text-[#b8c3d8] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 flex flex-col gap-2 text-xs min-h-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="usb-choose-folder-btn"
              onClick={handlePickFolder}
              disabled={busy}
              className="px-2.5 py-1.5 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold flex items-center gap-1 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>{result ? 'Choose another folder' : 'Choose folder'}</span>
            </button>
            <input
              ref={fallbackInputRef}
              type="file"
              multiple
              className="hidden"
              data-testid="usb-folder-fallback-input"
              {...({ webkitdirectory: '' } as Record<string, string>)}
              onChange={(e) => {
                handleFallbackFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              type="search"
              aria-label="Search samples"
              placeholder="Search samples…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              disabled={!result}
              className="flex-1 min-w-[140px] bg-[#121723] border border-[#2a3348] rounded px-2 py-1.5 text-white"
            />
            <select
              aria-label="Filter by folder"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              disabled={!result}
              className="max-w-[200px] bg-[#121723] border border-[#2a3348] rounded px-2 py-1.5 text-white cursor-pointer"
            >
              <option value="">All folders</option>
              {folders.map((f) => (
                <option key={f || '/'} value={f}>
                  {f || '(top level)'}
                </option>
              ))}
            </select>
          </div>

          {error && (
            <div role="alert" className="px-2.5 py-1.5 rounded border border-amber-500/40 bg-amber-950/30 text-amber-200">
              {error}
            </div>
          )}
          {result?.truncated && (
            <div className="px-2.5 py-1.5 rounded border border-amber-500/40 bg-amber-950/30 text-amber-200">
              Showing the first {MAX_USB_BROWSER_FILES} files. Pick a subfolder to see more.
            </div>
          )}
          {result && result.skippedTooLarge > 0 && (
            <div className="px-2.5 py-1.5 rounded border border-[#2a3348] bg-[#0c1019] text-[#9aa5ba]">
              {result.skippedTooLarge} file(s) hidden: larger than {Math.round(MAX_USB_FILE_BYTES / (1024 * 1024))} MB.
            </div>
          )}

          <div
            data-testid="usb-sample-list"
            className="overflow-y-auto min-h-[160px] max-h-[48vh] rounded border border-[#1a202e] bg-[#080a10]"
          >
            {!result ? (
              <div className="p-4 text-[#5e6a82]">
                Choose a USB drive or folder to browse its WAV / MP3 / OGG / FLAC / M4A / AAC / AIFF / WebM files.
              </div>
            ) : visible.length === 0 ? (
              <div className="p-4 text-[#5e6a82]">No samples match.</div>
            ) : (
              <ul>
                {visible.map((entry) => {
                  const isSelected = entry.id === selectedId;
                  const isPreviewing = entry.id === previewId;
                  return (
                    <li
                      key={entry.id}
                      onClick={() => setSelectedId(entry.id)}
                      aria-selected={isSelected}
                      className={`flex items-center gap-2 px-2.5 py-1.5 border-b border-[#141a27] cursor-pointer ${
                        isSelected ? 'bg-amber-950/30' : 'hover:bg-[#121826]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[#e5ebf5]">{entry.name}</div>
                        {entry.folder && (
                          <div className="truncate font-mono text-[10px] text-[#6e7b93]">{entry.folder}</div>
                        )}
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-[#8d98ae] tabular-nums">
                        {formatUsbFileSize(entry.sizeBytes)}
                      </span>
                      <button
                        type="button"
                        data-testid="usb-preview-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedId(entry.id);
                          void handlePreview(entry);
                        }}
                        className="px-2 py-1 rounded bg-[#1b2233] hover:bg-[#263047] border border-[#2d374f] text-[#d4dceb] flex items-center gap-1 cursor-pointer"
                      >
                        {isPreviewing ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
                        <span>{isPreviewing ? 'Stop' : 'Preview'}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] text-[#7f8ba3]">
              {result ? `${visible.length} / ${entries.length} files` : 'No folder selected'}
            </span>
            <button
              type="button"
              data-testid="usb-load-to-pad-btn"
              onClick={() => selected && void handleLoad(selected)}
              disabled={!selected || busy}
              className="px-3 py-1.5 rounded bg-teal-500 hover:bg-teal-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Load to Pad</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
