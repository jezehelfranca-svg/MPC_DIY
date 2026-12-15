/**
 * Epic 3 — Video → Kit modal.
 *
 * Takes a video (file drop / picker / live camera+mic capture), decodes its audio track, and slices it
 * into a 16-pad kit. Analysis tries `POST /api/ai/video-to-kit` (Gemini) for files <= 18 MB and falls
 * back to the deterministic local DSP analyser on any failure. A tiny 96×54 JPEG thumbnail is grabbed
 * from the video for every slice so pads can show a faint background image.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Clapperboard, Film, Square, Upload, X } from 'lucide-react';
import type { PadBankId } from '../engine/sequencerLogic';
import {
  MAX_AI_MEDIA_BYTES,
  analyzeVideoAudioLocally,
  isSafeThumbnailDataUrl,
  sanitizeVideoToKitResult,
  type VideoToKitResult,
} from '../engine/ai/multimodal';

export interface VideoToKitApplyOptions {
  bank: PadBankId;
  audioBuffer: AudioBuffer;
  kit: VideoToKitResult;
  loadStarterPattern: boolean;
}

export interface VideoToKitModalProps {
  open: boolean;
  onClose: () => void;
  activeBank: PadBankId;
  bpm: number;
  onApplyKit: (opts: VideoToKitApplyOptions) => void;
}

type Phase = 'idle' | 'recording' | 'decoding' | 'analyzing' | 'thumbnails' | 'ready' | 'error';

const BANKS: PadBankId[] = ['A', 'B', 'C', 'D'];
const VIDEO_MIME_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'] as const;
const EXTENSION_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
};
const MAX_LOCAL_VIDEO_BYTES = 256 * 1024 * 1024;
const MAX_CAPTURE_SECONDS = 30;
const AI_REQUEST_TIMEOUT_MS = 90_000;
const THUMB_W = 96;
const THUMB_H = 54;
const THUMB_STEP_TIMEOUT_MS = 4000;

const PHASE_LABEL: Partial<Record<Phase, string>> = {
  decoding: 'Decoding audio…',
  analyzing: 'Analyzing sounds…',
  thumbnails: 'Grabbing thumbnails…',
};

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function resolveVideoMime(file: { name?: string; type?: string }): string | null {
  const type = (file.type ?? '').split(';')[0].trim().toLowerCase();
  if ((VIDEO_MIME_TYPES as readonly string[]).includes(type)) return type;
  const ext = (file.name ?? '').split('.').pop()?.toLowerCase() ?? '';
  return EXTENSION_MIME[ext] ?? null;
}

function stripExtension(name: string): string {
  return name.replace(/\.[^./\\]+$/, '').trim();
}

function formatSeconds(sec: number): string {
  return `${sec.toFixed(2)}s`;
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

async function decodeVideoAudio(blob: Blob): Promise<AudioBuffer> {
  const Ctor = getAudioContextCtor();
  if (!Ctor) throw new Error('Web Audio is not available in this browser.');
  const bytes = await blob.arrayBuffer();
  const ctx = new Ctor();
  try {
    return await ctx.decodeAudioData(bytes);
  } catch {
    throw new Error('Could not decode audio from this video (does it have an audio track?).');
  } finally {
    void ctx.close().catch(() => undefined);
  }
}

function toMono(buffer: AudioBuffer): Float32Array {
  const { numberOfChannels, length } = buffer;
  if (numberOfChannels <= 1) return buffer.getChannelData(0).slice();
  const out = new Float32Array(length);
  for (let c = 0; c < numberOfChannels; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < length; i++) out[i] += ch[i];
  }
  for (let i = 0; i < length; i++) out[i] /= numberOfChannels;
  return out;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file.'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : '');
    };
    reader.readAsDataURL(blob);
  });
}

/** Gemini analysis; resolves null for any failure so the caller can fall back to Local DSP. */
async function requestGeminiKit(
  blob: Blob,
  mimeType: string,
  fileName: string,
  signal: AbortSignal
): Promise<VideoToKitResult | null> {
  if (blob.size > MAX_AI_MEDIA_BYTES) return null;
  try {
    const data = await blobToBase64(blob);
    const res = await fetch('/api/ai/video-to-kit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mimeType, data, fileName }),
      signal,
    });
    if (!res.ok) return null;
    const json: unknown = await res.json();
    const rawKit = typeof json === 'object' && json !== null ? (json as { kit?: unknown }).kit : null;
    if (!rawKit) return null;
    const kit = sanitizeVideoToKitResult(rawKit, 'gemini');
    return kit.pads.length > 0 ? kit : null;
  } catch {
    return null;
  }
}

function waitForVideoEvent(video: HTMLVideoElement, eventName: 'loadeddata' | 'seeked', timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener(eventName, onDone);
      video.removeEventListener('error', onError);
    };
    const onDone = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('video error'));
    };
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('video timeout'));
    }, timeoutMs);
    video.addEventListener(eventName, onDone);
    video.addEventListener('error', onError);
  });
}

/**
 * Grabs one 96×54 JPEG per requested time from an offscreen <video>. Failures are non-fatal: the
 * corresponding entry is `undefined`. The object URL is always revoked.
 */
async function extractThumbnails(
  blob: Blob,
  times: number[],
  isCancelled: () => boolean
): Promise<(string | undefined)[]> {
  const results: (string | undefined)[] = times.map(() => undefined);
  if (times.length === 0 || typeof document === 'undefined') return results;
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    const loaded = waitForVideoEvent(video, 'loadeddata', 8000);
    video.src = url;
    await loaded;
    if (!video.videoWidth || !video.videoHeight) return results;

    const canvas = document.createElement('canvas');
    canvas.width = THUMB_W;
    canvas.height = THUMB_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return results;

    const scale = Math.max(THUMB_W / video.videoWidth, THUMB_H / video.videoHeight);
    const dw = video.videoWidth * scale;
    const dh = video.videoHeight * scale;
    const dx = (THUMB_W - dw) / 2;
    const dy = (THUMB_H - dh) / 2;

    let consecutiveFailures = 0;
    for (let i = 0; i < times.length; i++) {
      if (isCancelled() || consecutiveFailures >= 2) break;
      try {
        const target = Math.max(0, times[i]);
        if (Math.abs(video.currentTime - target) > 0.001) {
          const seeked = waitForVideoEvent(video, 'seeked', THUMB_STEP_TIMEOUT_MS);
          video.currentTime = target;
          await seeked;
        }
        ctx.drawImage(video, dx, dy, dw, dh);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
        if (isSafeThumbnailDataUrl(dataUrl)) results[i] = dataUrl;
        consecutiveFailures = 0;
      } catch {
        consecutiveFailures += 1;
      }
    }
  } catch {
    /* thumbnails are optional */
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
  return results;
}

/* ------------------------------------------------------------------ */
/* Component                                                           */
/* ------------------------------------------------------------------ */

export const VideoToKitModal: React.FC<VideoToKitModalProps> = ({
  open,
  onClose,
  activeBank,
  bpm,
  onApplyKit,
}) => {
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [fileLabel, setFileLabel] = useState('');
  const [kit, setKit] = useState<VideoToKitResult | null>(null);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [bank, setBank] = useState<PadBankId>(activeBank);
  const [loadStarterPattern, setLoadStarterPattern] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const discardRecordingRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);

  const stopStream = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          /* already stopped */
        }
      }
    }
    if (previewRef.current) previewRef.current.srcObject = null;
  }, []);

  /** Stops any live capture (discarding the take) and cancels in-flight analysis. */
  const teardown = useCallback(() => {
    runIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== 'inactive') {
      discardRecordingRef.current = true;
      try {
        recorder.stop();
      } catch {
        /* ignore */
      }
    }
    stopStream();
  }, [stopStream]);

  const resetState = useCallback(() => {
    setPhase('idle');
    setError(null);
    setNote(null);
    setFileLabel('');
    setKit(null);
    setAudioBuffer(null);
    setDragOver(false);
    setRecordSeconds(0);
  }, []);

  // Reset when (re)opened; tear everything down when closed or unmounted.
  useEffect(() => {
    if (!open) return undefined;
    resetState();
    setBank(activeBank);
    setLoadStarterPattern(true);
    return () => {
      teardown();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-init on open transitions
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handleClose is stable enough per open
  }, [open]);

  // Attach the live camera stream to the preview element once it is rendered.
  useEffect(() => {
    if (phase === 'recording' && previewRef.current && streamRef.current) {
      previewRef.current.srcObject = streamRef.current;
      void previewRef.current.play().catch(() => undefined);
    }
  }, [phase]);

  const handleClose = () => {
    teardown();
    onClose();
  };

  const fail = (message: string) => {
    stopStream();
    setError(message);
    setPhase('error');
  };

  const analyzeBlob = useCallback(
    async (blob: Blob, mimeType: string, name: string) => {
      runIdRef.current += 1;
      const runId = runIdRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const stale = () => runIdRef.current !== runId;
      const timeout = window.setTimeout(() => controller.abort(), AI_REQUEST_TIMEOUT_MS);

      setError(null);
      setNote(null);
      setKit(null);
      setAudioBuffer(null);
      setFileLabel(name);
      try {
        setPhase('decoding');
        const buffer = await decodeVideoAudio(blob);
        if (stale()) return;
        const duration = buffer.duration;
        const title = stripExtension(name) || 'Video Kit';

        setPhase('analyzing');
        let result = await requestGeminiKit(blob, mimeType, name, controller.signal);
        if (stale()) return;
        if (!result) {
          if (blob.size > MAX_AI_MEDIA_BYTES) {
            setNote('File is over 18 MB, so Gemini was skipped and Local DSP was used.');
          } else {
            setNote('Gemini AI unavailable — used Local DSP analysis instead.');
          }
          result = analyzeVideoAudioLocally(toMono(buffer), buffer.sampleRate, { title, maxPads: 16 });
        }
        if (result.pads.length === 0) {
          fail(result.summary || 'No usable sounds found in this clip.');
          return;
        }

        setPhase('thumbnails');
        const times = result.pads.map((p) => {
          const mid = ((p.startNorm + p.endNorm) / 2) * duration;
          const t = typeof p.frameTimeSec === 'number' && Number.isFinite(p.frameTimeSec) ? p.frameTimeSec : mid;
          return Math.min(Math.max(0, t), Math.max(0, duration - 0.05));
        });
        const thumbs = await extractThumbnails(blob, times, stale);
        if (stale()) return;

        const withThumbs: VideoToKitResult = {
          ...result,
          pads: result.pads.map((p, i) => {
            const thumb = thumbs[i];
            return thumb ? { ...p, thumbnailDataUrl: thumb } : p;
          }),
        };
        setAudioBuffer(buffer);
        setKit(withThumbs);
        setLoadStarterPattern((withThumbs.starterPattern?.length ?? 0) > 0);
        setPhase('ready');
      } catch (err) {
        if (stale()) return;
        fail(err instanceof Error ? err.message : 'Video analysis failed.');
      } finally {
        window.clearTimeout(timeout);
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fail/stopStream are stable
    [stopStream]
  );

  const handleFile = useCallback(
    (file: File | undefined | null) => {
      if (!file) return;
      const mime = resolveVideoMime(file);
      if (!mime) {
        fail('Unsupported file. Choose an .mp4, .mov or .webm video.');
        return;
      }
      if (file.size > MAX_LOCAL_VIDEO_BYTES) {
        fail('Video is too large (max 256 MB).');
        return;
      }
      void analyzeBlob(file, mime, file.name);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fail is stable
    [analyzeBlob]
  );

  const stopCapture = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        stopStream();
      }
    } else {
      stopStream();
    }
  }, [stopStream]);

  const startCapture = async () => {
    if (phase === 'recording') return;
    teardown();
    setError(null);
    setNote(null);
    setKit(null);
    setAudioBuffer(null);
    const runId = runIdRef.current;

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      fail('Live capture is not supported in this browser.');
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    } catch (err) {
      fail(err instanceof Error && err.message ? `Camera/mic unavailable: ${err.message}` : 'Camera/mic unavailable.');
      return;
    }
    if (runIdRef.current !== runId) {
      // Closed or superseded while the permission prompt was open.
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    streamRef.current = stream;

    try {
      const preferred = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
      const mimeType = preferred.find((m) => MediaRecorder.isTypeSupported(m));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks: Blob[] = [];
      discardRecordingRef.current = false;
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      recorder.onerror = () => {
        discardRecordingRef.current = true;
        if (recorderRef.current === recorder) recorderRef.current = null;
        fail('Recording failed.');
      };
      recorder.onstop = () => {
        stopStream();
        if (recorderRef.current === recorder) recorderRef.current = null;
        if (discardRecordingRef.current) return;
        const type = (recorder.mimeType || mimeType || 'video/webm').split(';')[0];
        const blob = new Blob(chunks, { type });
        if (blob.size === 0) {
          fail('Nothing was recorded.');
          return;
        }
        const resolved = resolveVideoMime({ type }) ?? 'video/webm';
        void analyzeBlob(blob, resolved, 'Camera capture');
      };
      recorderRef.current = recorder;
      recorder.start(1000);
      setRecordSeconds(0);
      setPhase('recording');
      let elapsed = 0;
      timerRef.current = window.setInterval(() => {
        elapsed += 1;
        setRecordSeconds(elapsed);
        if (elapsed >= MAX_CAPTURE_SECONDS) stopCapture();
      }, 1000);
    } catch (err) {
      stopStream();
      fail(err instanceof Error && err.message ? err.message : 'Could not start recording.');
    }
  };

  const handleApply = () => {
    if (!kit || !audioBuffer) return;
    onApplyKit({ bank, audioBuffer, kit, loadStarterPattern });
    teardown();
    onClose();
  };

  if (!open) return null;

  const busy = phase === 'decoding' || phase === 'analyzing' || phase === 'thumbnails';
  const recording = phase === 'recording';
  const duration = audioBuffer?.duration ?? 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Video to Kit"
      data-testid="video-to-kit-modal"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-lg border border-[#2a3348] bg-[#10141f] text-[#e5ebf5] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#222836] bg-[#131826]">
          <div>
            <h2 className="font-display text-sm font-semibold text-white flex items-center gap-1.5">
              <Clapperboard className="w-4 h-4 text-violet-300" />
              Video → Kit
            </h2>
            <p className="text-[11px] text-[#8d98ae]">
              Slice a video&apos;s audio into up to 16 pads with a thumbnail for each sound. Project tempo: {Math.round(bpm)} BPM.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close Video to Kit"
            data-testid="video-to-kit-close"
            className="p-1.5 rounded bg-[#1c212e] hover:bg-[#262e42] text-[#b8c3d8] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
          {/* Source: drop zone + picker + camera */}
          <div
            data-testid="video-to-kit-dropzone"
            onDragOver={(e) => {
              e.preventDefault();
              if (!busy && !recording) setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (busy || recording) return;
              handleFile(e.dataTransfer.files?.[0]);
            }}
            className={`rounded-md border border-dashed p-4 flex flex-col items-center gap-2 text-center ${
              dragOver ? 'border-violet-400 bg-violet-500/10' : 'border-[#2d3548] bg-[#0c1019]'
            }`}
          >
            <Film className="w-6 h-6 text-[#6d7990]" aria-hidden="true" />
            <p className="text-xs text-[#c8d2e6]">Drop an .mp4, .mov or .webm video here</p>
            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/quicktime,video/webm"
              data-testid="video-to-kit-file-input"
              className="hidden"
              onChange={(e) => {
                handleFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                data-testid="video-to-kit-pick"
                disabled={busy || recording}
                onClick={() => fileInputRef.current?.click()}
                className="px-2.5 py-1.5 rounded bg-[#1b202e] hover:bg-[#252d40] border border-[#2d3548] text-xs font-medium text-[#d4dceb] flex items-center gap-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Upload className="w-3 h-3" />
                <span>Choose Video</span>
              </button>
              {recording ? (
                <button
                  type="button"
                  data-testid="video-to-kit-stop-capture"
                  onClick={stopCapture}
                  className="px-2.5 py-1.5 rounded bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white flex items-center gap-1 cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>
                    Stop &amp; Analyze ({recordSeconds}s / {MAX_CAPTURE_SECONDS}s)
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="video-to-kit-capture"
                  disabled={busy}
                  onClick={() => void startCapture()}
                  className="px-2.5 py-1.5 rounded bg-[#1b202e] hover:bg-[#252d40] border border-[#2d3548] text-xs font-medium text-rose-300 flex items-center gap-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Camera className="w-3 h-3" />
                  <span>Record Camera + Mic</span>
                </button>
              )}
            </div>
            <video
              ref={previewRef}
              muted
              playsInline
              aria-label="Camera preview"
              data-testid="video-to-kit-preview"
              className={recording ? 'mt-1 w-48 rounded border border-[#2d3548] bg-black' : 'hidden'}
            />
          </div>

          {busy && (
            <p role="status" data-testid="video-to-kit-status" className="text-xs text-amber-300">
              {PHASE_LABEL[phase]}
              {fileLabel ? ` (${fileLabel})` : ''}
            </p>
          )}
          {error && (
            <p role="alert" data-testid="video-to-kit-error" className="text-xs text-rose-300">
              {error}
            </p>
          )}

          {kit && audioBuffer && phase === 'ready' && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  data-testid="video-to-kit-source"
                  className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold border ${
                    kit.source === 'gemini'
                      ? 'bg-violet-900/50 border-violet-400/50 text-violet-200'
                      : 'bg-slate-800 border-slate-500/50 text-slate-200'
                  }`}
                >
                  {kit.source === 'gemini' ? 'Gemini AI' : 'Local DSP'}
                </span>
                <span className="text-xs font-semibold text-[#e6edf8] truncate">{kit.title}</span>
                <span className="font-mono text-[10px] text-[#7f8ba3]">
                  {kit.pads.length} slices · {formatSeconds(duration)}
                  {kit.bpm ? ` · ~${Math.round(kit.bpm)} BPM` : ''}
                </span>
              </div>
              {kit.summary && <p className="text-[11px] leading-snug text-[#c8d2e6]">{kit.summary}</p>}
              {note && (
                <p data-testid="video-to-kit-note" className="text-[11px] text-amber-300">
                  {note}
                </p>
              )}

              <ul
                data-testid="video-to-kit-slices"
                aria-label="Slice previews"
                className="grid grid-cols-2 sm:grid-cols-4 gap-2"
              >
                {kit.pads.map((pad) => (
                  <li
                    key={pad.index}
                    data-testid={`video-to-kit-slice-${pad.index}`}
                    className="rounded-md border border-[#222a3c] bg-[#0d1018] p-1.5 flex flex-col gap-1"
                  >
                    {pad.thumbnailDataUrl && isSafeThumbnailDataUrl(pad.thumbnailDataUrl) ? (
                      <img
                        src={pad.thumbnailDataUrl}
                        alt=""
                        width={THUMB_W}
                        height={THUMB_H}
                        className="w-full aspect-video object-cover rounded-sm bg-black"
                      />
                    ) : (
                      <div
                        aria-hidden="true"
                        className="w-full aspect-video rounded-sm bg-[#121726] flex items-center justify-center text-[#4b566d]"
                      >
                        <Film className="w-4 h-4" />
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-semibold text-[#e6edf8] truncate">{pad.name}</span>
                      <span className="font-mono text-[9px] text-amber-300 shrink-0">P{pad.index + 1}</span>
                    </div>
                    <div className="relative h-1.5 rounded-full bg-[#151b29] overflow-hidden" aria-hidden="true">
                      <div
                        className="absolute top-0 bottom-0 bg-violet-400/80"
                        style={{
                          left: `${pad.startNorm * 100}%`,
                          width: `${Math.max(1, (pad.endNorm - pad.startNorm) * 100)}%`,
                        }}
                      />
                    </div>
                    <span className="font-mono text-[9px] text-[#7f8ba3]">
                      {formatSeconds(pad.startNorm * duration)} – {formatSeconds(pad.endNorm * duration)}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <label className="flex items-center gap-1.5 text-[11px] text-[#c8d2e6]">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#7f8ba3]">Target Bank</span>
                  <select
                    data-testid="video-to-kit-bank"
                    aria-label="Target Bank"
                    value={bank}
                    onChange={(e) => setBank(e.target.value as PadBankId)}
                    className="bg-[#0b0e15] border border-[#222836] rounded px-1.5 py-1 text-[11px] text-[#e2e8f0] cursor-pointer"
                  >
                    {BANKS.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-1.5 text-[11px] text-[#c8d2e6] cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="video-to-kit-starter"
                    checked={loadStarterPattern}
                    onChange={(e) => setLoadStarterPattern(e.target.checked)}
                  />
                  Load starter 16-step beat pattern
                </label>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[#222836] bg-[#131826]">
          <button
            type="button"
            onClick={handleClose}
            className="px-3 py-1.5 rounded bg-[#1c2231] hover:bg-[#262e42] border border-[#303a52] text-xs font-semibold text-[#e2e8f0] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="video-to-kit-apply"
            disabled={!kit || !audioBuffer || phase !== 'ready'}
            onClick={handleApply}
            className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Apply Kit to Bank
          </button>
        </div>
      </div>
    </div>
  );
};
