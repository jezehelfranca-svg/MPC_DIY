/**
 * AI Arranger — Package 2: turn a mono audio slice into notes.
 *
 * `transcribeLocal` stays on this device. `transcribeCloud` sends the audio to
 * Gemini through this app's server and is only run when the musician asks; it
 * never falls back to the local tracker on its own.
 *
 * Note beats are measured from the first sample, at the `bpm` passed in.
 */
import { extractMidiLocally, sanitizeAudioToMidiResult, type AudioToMidiResult } from '../ai/multimodal';
import { MELODY_MAX_NOTES, MELODY_MAX_SECONDS, type BeatNote } from './source';

export interface TranscribeOutcome {
  notes: BeatNote[];
  source: 'local' | 'gemini';
  summary: string;
  /** The note cap was reached: ask the musician to pick a shorter range. */
  possiblyTruncated: boolean;
}

const CLOUD_URL = '/api/ai/audio-to-midi';
const CLOUD_TIMEOUT_MS = 90_000;
const WAV_HEADER_BYTES = 44;

/** Refuses over-long audio before anything is cut or sent (one sample of rounding slack). */
function assertWithinLimit(samples: Float32Array, sampleRate: number): void {
  if (sampleRate > 0 && samples.length > MELODY_MAX_SECONDS * sampleRate + 1) {
    const sec = (samples.length / sampleRate).toFixed(1);
    throw new Error(`The audio is ${sec} s long; the limit is ${MELODY_MAX_SECONDS} s. Choose a shorter range.`);
  }
}

/** `usedBpm` is the tempo the transcriber counted beats at; restate them at `bpm`. */
function toOutcome(
  result: AudioToMidiResult,
  source: TranscribeOutcome['source'],
  bpm: number,
  usedBpm: number
): TranscribeOutcome {
  const k = bpm > 0 && usedBpm > 0 ? bpm / usedBpm : 1;
  const notes: BeatNote[] = result.notes.map((n) => ({
    pitch: n.pitch,
    startBeat: n.startBeat * k,
    duration: n.duration * k,
    velocity: n.velocity,
  }));
  return { notes, source, summary: result.summary, possiblyTruncated: notes.length >= MELODY_MAX_NOTES };
}

/* ---------------------------------------------------------------- local */

let worker: Worker | null = null;
let workerFailed = false;
let nextId = 1;
const pending = new Map<number, { resolve: (r: AudioToMidiResult) => void; reject: (e: Error) => void }>();

/** The worker itself died (not an analysis error): the main thread takes over. */
class WorkerCrashed extends Error {}

async function getWorker(): Promise<Worker | null> {
  if (workerFailed || typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    // Imported lazily: Node cannot resolve the `?worker&inline` suffix.
    const { default: TranscribeWorker } = await import('./transcribe.worker?worker&inline');
    if (worker) return worker;
    const w = new TranscribeWorker();
    w.onmessage = (ev: MessageEvent) => {
      const { id, result, error } = ev.data ?? {};
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      if (result) p.resolve(result);
      else p.reject(new Error(error || 'Audio analysis failed'));
    };
    w.onerror = () => {
      workerFailed = true;
      w.terminate();
      worker = null;
      for (const p of pending.values()) p.reject(new WorkerCrashed());
      pending.clear();
    };
    worker = w;
    return w;
  } catch {
    workerFailed = true;
    return null;
  }
}

async function analyse(samples: Float32Array, sampleRate: number, bpm: number): Promise<AudioToMidiResult> {
  const w = await getWorker();
  if (w) {
    try {
      return await new Promise<AudioToMidiResult>((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        const copy = samples.slice(); // transferred; the caller's array stays usable
        w.postMessage({ id, samples: copy, sampleRate, bpm }, [copy.buffer]);
      });
    } catch (err) {
      if (!(err instanceof WorkerCrashed)) throw err;
    }
  }
  await new Promise((r) => setTimeout(r, 0)); // let the UI paint first
  return extractMidiLocally(samples, sampleRate, {
    bpm,
    maxNotes: MELODY_MAX_NOTES,
    maxSeconds: MELODY_MAX_SECONDS,
  });
}

/** On-device transcription (monophonic). The audio is not sent anywhere. */
export async function transcribeLocal(
  samples: Float32Array,
  sampleRate: number,
  bpm: number
): Promise<TranscribeOutcome> {
  assertWithinLimit(samples, sampleRate);
  const result = await analyse(samples, sampleRate, bpm);
  return toOutcome(result, 'local', bpm, result.bpm);
}

/* ---------------------------------------------------------------- cloud */

/** 16-bit mono PCM WAV. */
function encodeMonoWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const dataSize = samples.length * 2;
  const bytes = new Uint8Array(WAV_HEADER_BYTES + dataSize);
  const view = new DataView(bytes.buffer);
  const tag = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
  };
  tag(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i] || 0));
    view.setInt16(WAV_HEADER_BYTES + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return bytes;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function isOfflineBuild(): boolean {
  if (typeof location !== 'undefined' && location.protocol === 'file:') return true;
  try {
    return import.meta.env.MODE === 'single';
  } catch {
    return false; // no Vite env (Node)
  }
}

/** Says exactly what `transcribeCloud` will upload, for the confirmation UI. */
export function describeCloudPayload(durationSec: number, sampleRate: number): string {
  const sec = Math.max(0, durationSec);
  const bytes = WAV_HEADER_BYTES + Math.round(sec * sampleRate) * 2;
  const mb = bytes / 1_000_000;
  const size = mb < 0.1 ? '<0.1' : `≈${mb.toFixed(1)}`;
  return `Sends ${sec.toFixed(1)} s of mono WAV audio (${size} MB) and the tempo to Gemini through this app's server. The app does not save a copy; Google's Gemini API terms apply.`;
}

export async function transcribeCloud(
  samples: Float32Array,
  sampleRate: number,
  bpm: number,
  opts: { fetchImpl?: typeof fetch; signal?: AbortSignal; timeoutMs?: number } = {}
): Promise<TranscribeOutcome> {
  assertWithinLimit(samples, sampleRate);
  if (isOfflineBuild()) throw new Error('Cloud analysis is unavailable in the offline build');
  if (!(sampleRate > 0) || samples.length === 0) {
    return { notes: [], source: 'gemini', summary: 'No audio to analyse.', possiblyTruncated: false };
  }

  // The server rounds the tempo to a whole number within 40..240.
  const sentBpm = Math.round(Math.min(240, Math.max(40, Number.isFinite(bpm) ? bpm : 120)));
  const controller = new AbortController();
  const abort = () => controller.abort();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort();
  }, opts.timeoutMs ?? CLOUD_TIMEOUT_MS);
  if (opts.signal?.aborted) abort();
  opts.signal?.addEventListener('abort', abort);

  try {
    controller.signal.throwIfAborted();
    const res = await (opts.fetchImpl ?? fetch)(CLOUD_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mimeType: 'audio/wav',
        data: toBase64(encodeMonoWav(samples, sampleRate)),
        bpm: sentBpm,
      }),
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => null)) as { result?: unknown; error?: unknown } | null;
    if (!res.ok) {
      throw new Error(typeof json?.error === 'string' ? json.error : `the server answered ${res.status}`);
    }
    if (!json?.result) throw new Error('the server sent no transcription');
    return toOutcome(sanitizeAudioToMidiResult(json.result, 'gemini'), 'gemini', bpm, sentBpm);
  } catch (err) {
    const why = timedOut
      ? 'the request timed out'
      : controller.signal.aborted
        ? 'cancelled'
        : err instanceof Error
          ? err.message
          : String(err);
    throw new Error(`Cloud analysis failed: ${why}`);
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', abort);
  }
}
