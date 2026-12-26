import React from 'react';

export type EmulatorRecResult = { tone: 'success' | 'error' | 'info'; text: string };

interface Props {
  isRecording: boolean;
  recSec: number;
  targetPadLabel: string;
  result: EmulatorRecResult | null;
}

/** Persistent status beside an emulator's "Rec → pad" button: live while recording, then the take's outcome. */
export const EmulatorRecStatus: React.FC<Props> = ({ isRecording, recSec, targetPadLabel, result }) => {
  if (!isRecording && !result) return null;
  const tone = isRecording ? 'rec' : result!.tone;
  const style =
    tone === 'rec'
      ? 'border-rose-400/60 bg-rose-600/15 text-rose-100'
      : tone === 'success'
        ? 'border-emerald-400/50 bg-emerald-500/10 text-emerald-100'
        : tone === 'error'
          ? 'border-rose-400/50 bg-rose-500/10 text-rose-100'
          : 'border-[#2f3a52] bg-[#141a27] text-[#b9c4da]';
  return (
    <span
      role="status"
      aria-live="polite"
      data-testid="emu-rec-status"
      className={`inline-flex min-h-8 items-center gap-1.5 rounded border px-2.5 py-1 font-mono text-[11px] ${style}`}
    >
      {isRecording ? (
        <>
          <span className="h-2 w-2 animate-pulse rounded-full bg-rose-400" aria-hidden />
          <span>
            Recording to pad {targetPadLabel} · {recSec.toFixed(1)}s · play notes, then press Stop
          </span>
        </>
      ) : (
        <span>{result!.text}</span>
      )}
    </span>
  );
};
