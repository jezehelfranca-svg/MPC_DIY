import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, FileAudio, FileCode2, FileText, Layers, X } from 'lucide-react';
import {
  audibleTracksFor,
  buildFlStudioManifest,
  buildFullSongMidiExport,
  computeAlignedStemTiming,
  FL_EXPORT_SAMPLE_RATE,
  renderAlignedWavStems,
} from '../engine/export/flStudioExport';
import { mpcAudio } from '../engine/audioEngine';
import { downloadMidi } from '../engine/harmony/midiFile';
import type { TimelineSession } from '../engine/timeline';
import type { AutomationLane } from '../engine/automation';
import type { PerformFxValues } from '../engine/performFx';
import type { SynthPatch } from '../engine/patchDesigner';

export type FlExportSourceChoice = 'plan' | 'take' | 'timeline';

export interface FlStudioExportModalProps {
  open: boolean;
  onClose: () => void;
  projectName: string;
  planSession: TimelineSession | null;
  takeSession: TimelineSession | null;
  editedTimelineSession: TimelineSession | null;
  automationLanes: AutomationLane[];
  performFx: PerformFxValues;
  masterVolume: number;
  patch: SynthPatch;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

function downloadTextFile(text: string, filename: string): void {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadBlobFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export const FlStudioExportModal: React.FC<FlStudioExportModalProps> = ({
  open,
  onClose,
  projectName,
  planSession,
  takeSession,
  editedTimelineSession,
  automationLanes,
  performFx,
  masterVolume,
  patch,
  onNotify,
}) => {
  const defaultSource: FlExportSourceChoice = editedTimelineSession
    ? 'timeline'
    : takeSession
      ? 'take'
      : 'plan';

  const [sourceChoice, setSourceChoice] = useState<FlExportSourceChoice>(defaultSource);
  React.useEffect(() => {
    if (open) {
      setSourceChoice(defaultSource);
    }
  }, [open, defaultSource]);
  const [showManifestPreview, setShowManifestPreview] = useState(false);
  const [renderingStems, setRenderingStems] = useState(false);
  const [stemProgress, setStemProgress] = useState<string | null>(null);
  const [lastRenderedFrameCount, setLastRenderedFrameCount] = useState<number | null>(null);

  const activeSession = useMemo(() => {
    if (sourceChoice === 'timeline' && editedTimelineSession) return editedTimelineSession;
    if (sourceChoice === 'take' && takeSession) return takeSession;
    return planSession ?? editedTimelineSession ?? takeSession ?? null;
  }, [sourceChoice, planSession, takeSession, editedTimelineSession]);

  const sourceLabel: 'Plan' | 'Take' | 'Timeline' =
    sourceChoice === 'timeline' && editedTimelineSession
      ? 'Timeline'
      : sourceChoice === 'take' && takeSession
        ? 'Take'
        : 'Plan';

  const midiPreview = useMemo(() => {
    if (!activeSession) return null;
    return buildFullSongMidiExport({
      session: activeSession,
      projectName,
      sourceLabel,
    });
  }, [activeSession, projectName, sourceLabel]);

  const stemTiming = useMemo(() => {
    if (!activeSession) return null;
    return computeAlignedStemTiming(activeSession.totalTicks, activeSession.bpm);
  }, [activeSession]);

  const manifestText = useMemo(() => {
    if (!activeSession) return '';
    return buildFlStudioManifest({
      session: activeSession,
      projectName,
      sourceLabel,
      automationLanes,
      performFx,
    });
  }, [activeSession, projectName, sourceLabel, automationLanes, performFx]);

  if (!open) return null;

  const handleDownloadMidi = () => {
    if (!midiPreview) return;
    downloadMidi(midiPreview.bytes, midiPreview.filename);
    onNotify(
      `Exported Type 1 MIDI (${midiPreview.musicalTrackCount} tracks + conductor, ${midiPreview.markerCount} markers, ${midiPreview.totalTicks.toLocaleString()} ticks)`,
      'success'
    );
  };

  const handleDownloadManifest = () => {
    if (!activeSession || !manifestText) return;
    const slug = (projectName || 'mpc-session').toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'mpc-session';
    downloadTextFile(manifestText, `${slug}-${sourceLabel.toLowerCase()}-fl-manifest.txt`);
    onNotify('Exported FL Studio session manifest (.txt)', 'success');
  };

  const handleRenderAlignedStems = async () => {
    if (!activeSession || renderingStems) return;
    setRenderingStems(true);
    setStemProgress('Preparing aligned offline stems…');
    try {
      const { stems, timing } = await renderAlignedWavStems({
        session: activeSession,
        projectName,
        sourceLabel,
        automationLanes,
        masterVolume,
        patch,
        getAudioAssetBuffer: id => mpcAudio.getTimelineAudioBuffer(id) ?? mpcAudio.exportTimelineAudioData(id),
        onProgress: (label, done, total) => setStemProgress(`${label} (${done}/${total})`),
      });
      setLastRenderedFrameCount(timing.totalFrames);
      for (const stem of stems) {
        downloadBlobFile(stem.blob, stem.filename);
      }
      onNotify(
        `Exported ${stems.length} sample-aligned WAV stems (${timing.totalFrames.toLocaleString()} frames each @ ${timing.sampleRate} Hz)`,
        'success'
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      onNotify(`Stem export failed: ${message}`, 'error');
    } finally {
      setRenderingStems(false);
      setStemProgress(null);
    }
  };

  return (
    <div
      data-testid="fl-studio-export-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Export Session for FL Studio"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-xl border border-[#283249] bg-[#0d111b] shadow-2xl flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#1f2638] bg-[#111625]">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-emerald-400" />
            <div>
              <h2 className="font-display text-sm font-semibold text-[#f1f5f9]">
                Export Session for FL Studio
              </h2>
              <p className="text-[11px] text-[#8894aa]">
                Type 1 multitrack MIDI (480 PPQ + section markers), sample-aligned WAV stems, and session manifest.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close FL Studio Export"
            onClick={onClose}
            className="p-1.5 rounded bg-[#192033] hover:bg-[#242e47] text-[#a7b3c9] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 flex flex-col gap-3.5">
          {/* Source Selector */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[11px] uppercase tracking-wider text-[#7f8ba3]">
              Export Source
            </span>
            <div className="flex items-center bg-[#090c13] border border-[#22293b] rounded p-0.5 text-xs">
              <button
                type="button"
                data-testid="fl-source-plan"
                disabled={!planSession}
                onClick={() => setSourceChoice('plan')}
                className={`px-2.5 py-1 rounded font-semibold cursor-pointer disabled:opacity-40 ${
                  sourceLabel === 'Plan' ? 'bg-teal-500 text-slate-950' : 'text-[#8e9ab0] hover:text-white'
                }`}
              >
                Flow Plan
              </button>
              <button
                type="button"
                data-testid="fl-source-take"
                disabled={!takeSession}
                onClick={() => setSourceChoice('take')}
                className={`px-2.5 py-1 rounded font-semibold cursor-pointer disabled:opacity-40 ${
                  sourceLabel === 'Take' ? 'bg-violet-500 text-white' : 'text-[#8e9ab0] hover:text-white'
                }`}
              >
                Active Take
              </button>
              <button
                type="button"
                data-testid="fl-source-timeline"
                disabled={!editedTimelineSession}
                onClick={() => setSourceChoice('timeline')}
                className={`px-2.5 py-1 rounded font-semibold cursor-pointer disabled:opacity-40 ${
                  sourceLabel === 'Timeline' ? 'bg-amber-500 text-slate-950' : 'text-[#8e9ab0] hover:text-white'
                }`}
              >
                Edited Timeline
              </button>
            </div>
          </div>

          {!activeSession || !midiPreview || !stemTiming ? (
            <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              Load Night Line or build a Flow Plan / Take first to export an FL Studio session package.
            </div>
          ) : (
            <>
              {/* Verified Session Geometry Card */}
              <div
                data-testid="fl-export-summary"
                className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-md border border-[#1f273a] bg-[#090c14] p-3 font-mono"
              >
                <div>
                  <div className="text-[10px] uppercase text-[#73809b]">MIDI Format</div>
                  <div className="text-xs font-bold text-[#eef3fc] mt-0.5">
                    Type 1 · {midiPreview.ppq} PPQ
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-[#73809b]">Tracks</div>
                  <div className="text-xs font-bold text-teal-300 mt-0.5">
                    {midiPreview.musicalTrackCount} + Conductor
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-[#73809b]">Markers &amp; Ticks</div>
                  <div className="text-xs font-bold text-amber-300 mt-0.5">
                    {midiPreview.markerCount} · {midiPreview.totalTicks.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-[#73809b]">Aligned Frames</div>
                  <div className="text-xs font-bold text-emerald-300 mt-0.5">
                    {stemTiming.totalFrames.toLocaleString()} @ {FL_EXPORT_SAMPLE_RATE / 1000}k
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  data-testid="fl-download-midi-btn"
                  onClick={handleDownloadMidi}
                  className="p-3 rounded-lg border border-teal-500/40 bg-teal-500/10 hover:bg-teal-500/20 text-left flex flex-col gap-1 cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-teal-200">
                    <FileCode2 className="w-4 h-4" />
                    <span>Multitrack MIDI (.mid)</span>
                  </div>
                  <span className="text-[11px] text-[#95a3bd]">
                    {midiPreview.totalNotes.toLocaleString()} notes · {midiPreview.markerCount} markers · shared end tick
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="fl-download-stems-btn"
                  disabled={renderingStems}
                  onClick={handleRenderAlignedStems}
                  className="p-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-50 text-left flex flex-col gap-1 cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-200">
                    <FileAudio className="w-4 h-4" />
                    <span>{renderingStems ? 'Rendering Stems…' : 'Aligned WAV Stems'}</span>
                  </div>
                  <span className="text-[11px] text-[#95a3bd]">
                    {audibleTracksFor(activeSession).length} tracks + Stereo Mix · identical frame length
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="fl-download-manifest-btn"
                  onClick={handleDownloadManifest}
                  className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-left flex flex-col gap-1 cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                    <FileText className="w-4 h-4" />
                    <span>Session Manifest (.txt)</span>
                  </div>
                  <span className="text-[11px] text-[#95a3bd]">
                    BPM, bar map, channels, FX, automation &amp; FL notes
                  </span>
                </button>
              </div>

              {stemProgress && (
                <div className="rounded border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 font-mono text-xs text-emerald-200">
                  {stemProgress}
                </div>
              )}

              {lastRenderedFrameCount !== null && !renderingStems && (
                <div className="rounded border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 flex items-center gap-2 text-xs text-emerald-200">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    All stems rendered with identical frame count: {lastRenderedFrameCount.toLocaleString()} samples.
                  </span>
                </div>
              )}

              {/* Manifest Preview Toggle */}
              <div className="border-t border-[#1d2436] pt-2.5">
                <button
                  type="button"
                  onClick={() => setShowManifestPreview((v) => !v)}
                  className="text-xs font-semibold text-[#9aa7c2] hover:text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{showManifestPreview ? 'Hide Session Manifest Preview' : 'Preview Session Manifest'}</span>
                </button>
                {showManifestPreview && (
                  <pre
                    data-testid="fl-manifest-preview"
                    className="mt-2 p-2.5 rounded bg-[#07090f] border border-[#1a2030] font-mono text-[10px] text-[#b4c0d8] overflow-x-auto max-h-48 leading-relaxed"
                  >
                    {manifestText}
                  </pre>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
