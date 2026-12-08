/// <reference lib="webworker" />
import { applyDspOp, thresholdSlices, type DspOp } from './dspCore';
import type { AudioSample, ThresholdParams } from './types';

type Req =
  | { id: number; kind: 'op'; sample: AudioSample; op: DspOp }
  | { id: number; kind: 'threshold'; sample: AudioSample; params: ThresholdParams };

self.onmessage = (ev: MessageEvent<Req>) => {
  const msg = ev.data;
  try {
    if (msg.kind === 'op') {
      const result = applyDspOp(msg.sample, msg.op);
      (self as unknown as Worker).postMessage(
        { id: msg.id, ok: true, sample: result },
        Array.from(new Set(result.channels.map((c) => c.buffer as ArrayBuffer)))
      );
    } else {
      (self as unknown as Worker).postMessage({ id: msg.id, ok: true, slices: thresholdSlices(msg.sample, msg.params) });
    }
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
