/**
 * Runs destructive DSP and threshold detection in a Web Worker so audio never drops out.
 * Falls back to the main thread when workers are unavailable. Inputs are copied (never
 * transferred), so the caller's sample — kept for Undo — is never detached or mutated.
 */
import DspWorker from './dsp.worker?worker&inline';
import { applyDspOp, resolveStretchRatio, thresholdSlices, type DspOp } from './dspCore';
import type { AudioSample, SliceMarker, ThresholdParams } from './types';

export type { DspOp };
export { resolveStretchRatio };

let worker: Worker | null = null;
let workerFailed = false;
let nextId = 1;
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();

function getWorker(): Worker | null {
  if (workerFailed || typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    worker = new DspWorker();
    worker.onmessage = (ev: MessageEvent) => {
      const { id, ok, error } = ev.data ?? {};
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      if (ok) p.resolve(ev.data);
      else p.reject(new Error(error || 'Audio processing failed'));
    };
    worker.onerror = () => {
      workerFailed = true;
      worker?.terminate();
      worker = null;
      for (const p of pending.values()) p.reject(new Error('Audio worker crashed'));
      pending.clear();
    };
    return worker;
  } catch {
    workerFailed = true;
    return null;
  }
}

function call<T>(payload: Record<string, unknown>): Promise<T> | null {
  const w = getWorker();
  if (!w) return null;
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ id, ...payload }); // structured clone copies the channel arrays
  });
}

const yieldToUi = () => new Promise((r) => setTimeout(r, 0));

/** Runs a destructive DSP op on the trim region and resolves with a NEW sample (same id). */
export async function runDsp(sample: AudioSample, op: DspOp): Promise<AudioSample> {
  const viaWorker = call<{ sample: AudioSample }>({ kind: 'op', sample, op });
  if (viaWorker) return (await viaWorker).sample;
  await yieldToUi();
  return applyDspOp(sample, op);
}

/** Threshold (onset) chop over the trim region. Always returns >= 1 slice. */
export async function detectThresholdSlices(sample: AudioSample, params: ThresholdParams): Promise<SliceMarker[]> {
  const viaWorker = call<{ slices: SliceMarker[] }>({ kind: 'threshold', sample, params });
  if (viaWorker) return (await viaWorker).slices;
  await yieldToUi();
  return thresholdSlices(sample, params);
}
