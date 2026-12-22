/** Runs the local pitch tracker off the main thread. See `transcribeLocal` in ./transcribe. */
import { extractMidiLocally } from '../ai/multimodal';
import { MELODY_MAX_NOTES, MELODY_MAX_SECONDS } from './source';

const scope = self as unknown as {
  onmessage: ((ev: MessageEvent) => void) | null;
  postMessage: (message: unknown) => void;
};

scope.onmessage = (ev) => {
  const { id, samples, sampleRate, bpm } = ev.data ?? {};
  try {
    const result = extractMidiLocally(samples, sampleRate, {
      bpm,
      maxNotes: MELODY_MAX_NOTES,
      maxSeconds: MELODY_MAX_SECONDS,
    });
    scope.postMessage({ id, result });
  } catch (err) {
    scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
