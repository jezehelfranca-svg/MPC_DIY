import React, { useMemo, useState } from 'react';
import {
  Circle,
  Copy,
  Download,
  Headphones,
  Layers,
  Link2,
  Link2Off,
  Music,
  Plus,
  Repeat,
  Scissors,
  Sliders,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  TICKS_PER_BAR,
  TICKS_PER_QUARTER,
  TICKS_PER_SIXTEENTH,
  ticksToSeconds,
} from '../engine/flow/model';
import {
  addTimelineTrack,
  deleteTimelineClip,
  duplicateTimelineClip,
  editClipNotes,
  moveTimelineClip,
  quantizeTimelineClip,
  splitTimelineClipAtTick,
  toggleTimelineClipLoop,
  trimTimelineClip,
  updateTimelineTrack,
  type ClipEditScope,
  type TimelineClip,
  type TimelineSession,
  type TimelineTrack,
} from '../engine/timeline';
import { midiNumberToNoteName } from '../engine/musicTheory';
import { createUniqueId, type PadAccentColor } from '../engine/sequencerLogic';

const CLIP_STYLE: Record<PadAccentColor, string> = {
  rose: 'bg-rose-500/20 border-rose-400/70 text-rose-100',
  amber: 'bg-amber-500/20 border-amber-400/70 text-amber-100',
  sky: 'bg-sky-500/20 border-sky-400/70 text-sky-100',
  emerald: 'bg-emerald-500/20 border-emerald-400/70 text-emerald-100',
  violet: 'bg-violet-500/20 border-violet-400/70 text-violet-100',
};

const MARKER_DOT: Record<PadAccentColor, string> = {
  rose: 'bg-rose-400',
  amber: 'bg-amber-400',
  sky: 'bg-sky-400',
  emerald: 'bg-emerald-400',
  violet: 'bg-violet-400',
};

export interface ArrangementTimelineProps {
  session: TimelineSession | null;
  playheadTick: number;
  isPlaying: boolean;
  isOverdubRecording: boolean;
  onUpdateSession: (next: TimelineSession) => void;
  onBuildFromPlan: () => void;
  onBuildFromActiveTake: () => void;
  hasActiveTake: boolean;
  onSeekTick: (tick: number) => void;
  onToggleOverdubRecord: () => void;
  onOpenFlStudioExport: () => void;
}

export const ArrangementTimeline: React.FC<ArrangementTimelineProps> = ({
  session,
  playheadTick,
  isPlaying,
  isOverdubRecording,
  onUpdateSession,
  onBuildFromPlan,
  onBuildFromActiveTake,
  hasActiveTake,
  onSeekTick,
  onToggleOverdubRecord,
  onOpenFlStudioExport,
}) => {
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [editScope, setEditScope] = useState<ClipEditScope>('copy');
  const [snapGridTicks, setSnapGridTicks] = useState<number>(TICKS_PER_QUARTER);
  const [pxPerBar, setPxPerBar] = useState<number>(28);

  const selectedClip: TimelineClip | null = useMemo(() => {
    if (!session) return null;
    if (selectedClipId) {
      const found = session.clips.find((c) => c.id === selectedClipId);
      if (found) return found;
    }
    return session.clips[0] ?? null;
  }, [session, selectedClipId]);

  const selectedTrack: TimelineTrack | null = useMemo(() => {
    if (!session || !selectedClip) return null;
    return session.tracks.find((t) => t.id === selectedClip.trackId) ?? null;
  }, [session, selectedClip]);

  if (!session) {
    return (
      <div
        data-testid="arrangement-timeline-empty"
        className="rounded-lg border border-[#22293b] bg-[#0b0e16] p-6 flex flex-col items-center text-center gap-3"
      >
        <Layers className="w-7 h-7 text-amber-400" />
        <div>
          <h3 className="text-sm font-semibold text-[#edf2fa]">Multitrack Arrangement Timeline</h3>
          <p className="text-xs text-[#8894aa] mt-1 max-w-md">
            Expand your Flow Plan or a captured Take into editable multitrack MIDI clips (Chords, Arp, Bass, Drums) and
            record simultaneous keyboard &amp; pad overdubs.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            data-testid="build-timeline-from-plan-btn"
            onClick={onBuildFromPlan}
            className="px-3 py-1.5 rounded bg-teal-500 hover:bg-teal-400 text-slate-950 text-xs font-semibold cursor-pointer"
          >
            Build from Flow Plan
          </button>
          {hasActiveTake && (
            <button
              type="button"
              data-testid="build-timeline-from-take-btn"
              onClick={onBuildFromActiveTake}
              className="px-3 py-1.5 rounded bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer"
            >
              Build from Active Take
            </button>
          )}
        </div>
      </div>
    );
  }

  const totalBars = Math.max(4, Math.ceil(session.totalTicks / TICKS_PER_BAR));
  const laneWidthPx = Math.max(640, totalBars * pxPerBar);
  const tickToPx = (tick: number) => (tick / Math.max(1, totalBars * TICKS_PER_BAR)) * laneWidthPx;
  const playheadX = tickToPx(playheadTick);
  const totalSec = ticksToSeconds(session.totalTicks, session.bpm);

  const handleTransposeSelected = (semitones: number) => {
    if (!selectedClip) return;
    onUpdateSession(
      editClipNotes(
        session,
        selectedClip.id,
        (notes) =>
          notes.map((n) => ({
            ...n,
            midi: Math.max(12, Math.min(115, n.midi + semitones)),
          })),
        editScope
      )
    );
  };

  const handleAddAccentNote = () => {
    if (!selectedClip || !selectedTrack) return;
    const baseMidi = selectedTrack.kind === 'drums' ? 36 : selectedTrack.kind === 'bass' ? 45 : 72;
    onUpdateSession(
      editClipNotes(
        session,
        selectedClip.id,
        (notes) => [
          ...notes,
          {
            id: createUniqueId('ed-nt'),
            midi: baseMidi,
            rawStartTick: 0,
            startTick: 0,
            durationTicks: TICKS_PER_QUARTER,
            velocity: 0.9,
            channel: selectedTrack.midiChannel,
          },
        ],
        editScope
      )
    );
  };

  const handleDeleteNote = (noteId: string) => {
    if (!selectedClip) return;
    onUpdateSession(
      editClipNotes(
        session,
        selectedClip.id,
        (notes) => notes.filter((n) => n.id !== noteId),
        editScope
      )
    );
  };

  const handleSplitSelected = () => {
    if (!selectedClip) return;
    const midTick =
      playheadTick > selectedClip.startTick + TICKS_PER_SIXTEENTH &&
      playheadTick < selectedClip.startTick + selectedClip.lengthTicks - TICKS_PER_SIXTEENTH
        ? playheadTick
        : selectedClip.startTick + Math.floor(selectedClip.lengthTicks / 2);
    const res = splitTimelineClipAtTick(session, selectedClip.id, midTick);
    onUpdateSession(res.session);
    if (res.rightClipId) setSelectedClipId(res.rightClipId);
  };

  return (
    <div data-testid="arrangement-timeline" className="flex flex-col gap-2.5">
      {/* Top Arrangement Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0c1019] border border-[#1d2333] rounded-md px-2.5 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="overdub-midi-record-btn"
            aria-pressed={isOverdubRecording}
            onClick={onToggleOverdubRecord}
            className={`px-2.5 py-1 rounded text-xs font-semibold flex items-center gap-1.5 border cursor-pointer ${
              isOverdubRecording
                ? 'bg-rose-600 text-white border-rose-400 animate-pulse'
                : 'bg-[#171d2b] hover:bg-[#222a3d] border-rose-500/40 text-rose-200'
            }`}
          >
            <Circle className={`w-3 h-3 ${isOverdubRecording ? 'fill-white' : 'fill-rose-400 text-rose-400'}`} />
            <span>{isOverdubRecording ? 'Recording Overdub…' : 'Record MIDI Overdub'}</span>
          </button>

          <button
            type="button"
            data-testid="add-timeline-track-btn"
            onClick={() =>
              onUpdateSession(
                addTimelineTrack(session, {
                  name: `Keys Overdub ${session.tracks.length - 3}`,
                  kind: 'keys',
                  inputSource: 'keys',
                })
              )
            }
            className="px-2 py-1 rounded bg-[#161c2a] hover:bg-[#21293d] border border-[#2a3348] text-[11px] font-semibold text-[#dce4f2] flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>Add Track</span>
          </button>

          <button
            type="button"
            onClick={onBuildFromPlan}
            title="Rebuild multitrack timeline from current Flow Plan"
            className="px-2 py-1 rounded bg-[#161c2a] hover:bg-[#21293d] border border-[#2a3348] text-[11px] font-medium text-[#a9b5cc] cursor-pointer"
          >
            Sync Plan
          </button>

          {hasActiveTake && (
            <button
              type="button"
              onClick={onBuildFromActiveTake}
              title="Load active captured Take into multitrack timeline"
              className="px-2 py-1 rounded bg-[#161c2a] hover:bg-[#21293d] border border-[#2a3348] text-[11px] font-medium text-violet-300 cursor-pointer"
            >
              Load Take
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Edit Scope: Copy (Default) vs Linked */}
          <div
            role="group"
            aria-label="Clip Edit Scope"
            className="flex items-center bg-[#090c13] border border-[#242c40] rounded p-0.5 text-[10px]"
          >
            <button
              type="button"
              data-testid="clip-scope-copy"
              aria-pressed={editScope === 'copy'}
              onClick={() => setEditScope('copy')}
              className={`px-2 py-0.5 rounded font-semibold flex items-center gap-1 cursor-pointer ${
                editScope === 'copy' ? 'bg-amber-500 text-slate-950' : 'text-[#8e9ab0] hover:text-white'
              }`}
            >
              <Link2Off className="w-3 h-3" />
              <span>This Copy</span>
            </button>
            <button
              type="button"
              data-testid="clip-scope-linked"
              aria-pressed={editScope === 'linked'}
              onClick={() => setEditScope('linked')}
              className={`px-2 py-0.5 rounded font-semibold flex items-center gap-1 cursor-pointer ${
                editScope === 'linked' ? 'bg-sky-500 text-slate-950' : 'text-[#8e9ab0] hover:text-white'
              }`}
            >
              <Link2 className="w-3 h-3" />
              <span>Linked Source</span>
            </button>
          </div>

          <select
            aria-label="Timeline Snap Grid"
            value={snapGridTicks}
            onChange={(e) => setSnapGridTicks(Number(e.target.value))}
            className="bg-[#121623] border border-[#263046] rounded px-1.5 py-1 text-[11px] font-mono text-[#d0daf0]"
          >
            <option value={TICKS_PER_SIXTEENTH}>Snap 1/16</option>
            <option value={TICKS_PER_QUARTER}>Snap Beat</option>
            <option value={TICKS_PER_BAR}>Snap Bar</option>
            <option value={0}>Snap Off</option>
          </select>

          <select
            aria-label="Timeline Zoom"
            value={pxPerBar}
            onChange={(e) => setPxPerBar(Number(e.target.value))}
            className="bg-[#121623] border border-[#263046] rounded px-1.5 py-1 text-[11px] font-mono text-[#d0daf0]"
          >
            <option value={18}>Zoom Out</option>
            <option value={28}>Zoom Med</option>
            <option value={48}>Zoom In</option>
          </select>

          <button
            type="button"
            data-testid="fl-studio-export-btn"
            onClick={onOpenFlStudioExport}
            className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>FL Studio Export</span>
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      <div
        data-testid="arrangement-summary"
        className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1 rounded bg-[#0a0d15] border border-[#1a2030] font-mono text-[11px] text-[#9aa6be]"
      >
        <span>
          <strong className="text-[#e6ecf8]">{session.name}</strong> · {session.tracks.length} tracks ·{' '}
          {session.clips.length} clips · {session.sectionMarkers.length} markers
        </span>
        <span>
          {totalBars} bars · {session.totalTicks.toLocaleString()} ticks ({totalSec.toFixed(1)}s @ {session.bpm} BPM)
        </span>
      </div>

      {/* Multitrack Grid: Fixed Track Headers + Scrollable Clip Lanes */}
      <div className="rounded-md border border-[#1f2636] bg-[#07090f] flex overflow-hidden">
        {/* Left Track Header Column */}
        <div className="w-[184px] shrink-0 border-r border-[#1f2636] bg-[#0b0e17] flex flex-col">
          {/* Header Spacer matching Marker + Bar Ruler */}
          <div className="h-[46px] border-b border-[#1f2636] px-2.5 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-[#73809b]">
            <span>Tracks</span>
            <span>Arm · M · S</span>
          </div>

          {session.tracks.map((track) => (
            <div
              key={track.id}
              data-testid={`timeline-track-header-${track.id}`}
              className="h-[58px] border-b border-[#171d2c] px-2 py-1.5 flex flex-col justify-between"
            >
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${MARKER_DOT[track.color]}`} />
                  <span className="text-[11px] font-semibold text-[#e6ecf8] truncate">{track.name}</span>
                </div>
                <span className="font-mono text-[9px] text-[#7c88a3] shrink-0">Ch {track.midiChannel + 1}</span>
              </div>

              <div className="flex items-center justify-between gap-1">
                <select
                  aria-label={`${track.name} Input Source`}
                  value={track.inputSource}
                  onChange={(e) =>
                    onUpdateSession(
                      updateTimelineTrack(session, track.id, {
                        inputSource: e.target.value as TimelineTrack['inputSource'],
                      })
                    )
                  }
                  className="bg-[#121726] border border-[#252e44] rounded px-1 py-0.5 text-[9px] font-mono text-[#b5c2db] max-w-[60px]"
                >
                  <option value="keys">Keys</option>
                  <option value="pads">Pads</option>
                  <option value="both">Both</option>
                  <option value="none">Off</option>
                </select>

                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    aria-label={`Arm ${track.name}`}
                    aria-pressed={track.armed}
                    onClick={() =>
                      onUpdateSession(updateTimelineTrack(session, track.id, { armed: !track.armed }))
                    }
                    className={`w-5 h-5 rounded text-[10px] font-bold cursor-pointer ${
                      track.armed
                        ? 'bg-rose-600 text-white'
                        : 'bg-[#161c2a] text-[#7c88a3] hover:text-white'
                    }`}
                  >
                    R
                  </button>
                  <button
                    type="button"
                    aria-label={`Monitor ${track.name}`}
                    aria-pressed={track.monitor}
                    onClick={() =>
                      onUpdateSession(updateTimelineTrack(session, track.id, { monitor: !track.monitor }))
                    }
                    className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer ${
                      track.monitor
                        ? 'bg-amber-500/25 text-amber-300 border border-amber-400/50'
                        : 'bg-[#161c2a] text-[#6d7990] hover:text-white'
                    }`}
                  >
                    <Headphones className="w-2.5 h-2.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Mute ${track.name}`}
                    aria-pressed={track.muted}
                    onClick={() =>
                      onUpdateSession(updateTimelineTrack(session, track.id, { muted: !track.muted }))
                    }
                    className={`w-5 h-5 rounded text-[10px] font-bold cursor-pointer ${
                      track.muted
                        ? 'bg-rose-500/80 text-white'
                        : 'bg-[#161c2a] text-[#7c88a3] hover:text-white'
                    }`}
                  >
                    M
                  </button>
                  <button
                    type="button"
                    aria-label={`Solo ${track.name}`}
                    aria-pressed={track.solo}
                    onClick={() =>
                      onUpdateSession(updateTimelineTrack(session, track.id, { solo: !track.solo }))
                    }
                    className={`w-5 h-5 rounded text-[10px] font-bold cursor-pointer ${
                      track.solo
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-[#161c2a] text-[#7c88a3] hover:text-white'
                    }`}
                  >
                    S
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Right Scrollable Ruler + Clip Lanes */}
        <div className="flex-1 overflow-x-auto relative">
          <div className="relative" style={{ width: `${laneWidthPx}px` }}>
            {/* Section Markers Row */}
            <div
              data-testid="timeline-markers-row"
              className="relative h-[22px] border-b border-[#181f30] bg-[#0a0e18]"
            >
              {session.sectionMarkers.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onSeekTick(m.tick)}
                  title={`Jump to ${m.name} (Bar ${Math.round(m.tick / TICKS_PER_BAR) + 1})`}
                  style={{ left: `${tickToPx(m.tick)}px` }}
                  className="absolute top-0.5 bottom-0.5 px-1.5 rounded bg-[#171f33] hover:bg-[#232f4b] border border-[#2a3652] flex items-center gap-1 text-[9px] font-semibold text-[#d7e0f4] whitespace-nowrap cursor-pointer"
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${MARKER_DOT[m.color]}`} />
                  <span>{m.name}</span>
                </button>
              ))}
            </div>

            {/* Bar Ruler Row (Click to Seek) */}
            <div
              className="relative h-[24px] border-b border-[#1f2636] bg-[#080b12] cursor-pointer"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / laneWidthPx));
                const tick = Math.round(ratio * totalBars * TICKS_PER_BAR);
                onSeekTick(tick);
              }}
            >
              {Array.from({ length: totalBars }, (_, barIdx) => {
                const showLabel = pxPerBar >= 24 || barIdx % 4 === 0;
                return (
                  <div
                    key={barIdx}
                    style={{ left: `${barIdx * pxPerBar}px` }}
                    className={`absolute top-0 bottom-0 border-l ${
                      barIdx % 4 === 0 ? 'border-[#2c3854]' : 'border-[#182032]'
                    } pl-1 font-mono text-[9px] text-[#73809b] select-none`}
                  >
                    {showLabel ? barIdx + 1 : ''}
                  </div>
                );
              })}
            </div>

            {/* Track Lanes */}
            {session.tracks.map((track) => {
              const trackClips = session.clips.filter((c) => c.trackId === track.id);
              return (
                <div
                  key={track.id}
                  data-testid={`timeline-lane-${track.id}`}
                  className="relative h-[58px] border-b border-[#171d2c]"
                >
                  {/* Subtle 4-bar gridlines */}
                  {Array.from({ length: Math.ceil(totalBars / 4) }, (_, idx) => (
                    <div
                      key={idx}
                      style={{ left: `${idx * 4 * pxPerBar}px` }}
                      className="absolute top-0 bottom-0 border-l border-[#141a28] pointer-events-none"
                    />
                  ))}

                  {trackClips.map((clip) => {
                    const left = tickToPx(clip.startTick);
                    const width = Math.max(18, tickToPx(clip.lengthTicks) - 2);
                    const isSelected = selectedClip?.id === clip.id;
                    return (
                      <button
                        key={clip.id}
                        type="button"
                        data-testid={`timeline-clip-${clip.id}`}
                        onClick={() => setSelectedClipId(clip.id)}
                        style={{ left: `${left}px`, width: `${width}px` }}
                        className={`absolute top-1 bottom-1 rounded border px-1.5 py-0.5 text-left flex flex-col justify-between overflow-hidden transition-shadow cursor-pointer ${
                          CLIP_STYLE[track.color]
                        } ${isSelected ? 'ring-2 ring-white/90 z-10' : 'opacity-90 hover:opacity-100'} ${
                          clip.muted ? 'opacity-40 line-through' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 text-[10px] font-semibold leading-tight truncate">
                          <span className="truncate">{clip.name}</span>
                          {clip.loop && <Repeat className="w-2.5 h-2.5 shrink-0 opacity-80" />}
                        </div>
                        {/* Mini MIDI note density strip */}
                        <div className="relative h-3.5 w-full overflow-hidden opacity-80">
                          {clip.notes.slice(0, 28).map((n) => {
                            const nLeft = (n.startTick / Math.max(1, clip.lengthTicks)) * 100;
                            const nWidth = Math.max(2, (n.durationTicks / Math.max(1, clip.lengthTicks)) * 100);
                            const yPct = 100 - Math.max(0, Math.min(100, ((n.midi - 30) / 60) * 100));
                            return (
                              <span
                                key={n.id}
                                style={{ left: `${nLeft}%`, width: `${nWidth}%`, top: `${yPct * 0.7}%` }}
                                className="absolute h-[2px] rounded-full bg-current"
                              />
                            );
                          })}
                        </div>
                      </button>
                    );
                  })}
                </div>
              );
            })}

            {/* Playhead / Seek Cursor */}
            <div
              data-testid="arrangement-playhead"
              style={{ left: `${playheadX}px` }}
              className={`absolute top-0 bottom-0 w-0.5 pointer-events-none z-20 ${
                isPlaying ? 'bg-teal-300 shadow-[0_0_8px_rgba(94,234,212,0.85)]' : 'bg-amber-400/80'
              }`}
            />
          </div>
        </div>
      </div>

      {/* Selected Clip Inspector & Inline Note Editor */}
      {selectedClip && selectedTrack && (
        <div
          data-testid="clip-inspector"
          className="rounded-md border border-[#222a3d] bg-[#0c1019] p-2.5 flex flex-col gap-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Music className="w-3.5 h-3.5 text-amber-300" />
              <span className="text-xs font-semibold text-[#eef3fc]" data-testid="selected-clip-name">
                {selectedClip.name}
              </span>
              <span className="font-mono text-[10px] text-[#8d9ab2]">
                Bar {Number((selectedClip.startTick / TICKS_PER_BAR + 1).toFixed(2))} ·{' '}
                {Number((selectedClip.lengthTicks / TICKS_PER_BAR).toFixed(2))} bars ·{' '}
                <strong data-testid="selected-clip-note-count">{selectedClip.notes.length}</strong> notes
              </span>
              <span className="px-1.5 py-0.5 rounded bg-[#141a29] border border-[#25304a] font-mono text-[10px] text-amber-200">
                {editScope === 'copy'
                  ? 'Editing this copy only'
                  : selectedClip.linkedSourceId
                    ? 'Editing linked occurrences'
                    : 'Unlinked copy'}
              </span>
            </div>

            {/* Clip Arrangement Actions */}
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  onUpdateSession(
                    moveTimelineClip(session, selectedClip.id, selectedClip.startTick - snapGridTicks, snapGridTicks)
                  )
                }
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-mono text-[#c5d0e6] cursor-pointer"
              >
                Move −
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateSession(
                    moveTimelineClip(session, selectedClip.id, selectedClip.startTick + snapGridTicks, snapGridTicks)
                  )
                }
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-mono text-[#c5d0e6] cursor-pointer"
              >
                Move +
              </button>
              <button
                type="button"
                data-testid="clip-split-btn"
                onClick={handleSplitSelected}
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-semibold text-[#d3ddf0] flex items-center gap-1 cursor-pointer"
              >
                <Scissors className="w-3 h-3" />
                <span>Split</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateSession(
                    trimTimelineClip(session, selectedClip.id, 'end', -TICKS_PER_BAR, TICKS_PER_QUARTER)
                  )
                }
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-mono text-[#c5d0e6] cursor-pointer"
              >
                Trim −1b
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateSession(
                    trimTimelineClip(session, selectedClip.id, 'end', TICKS_PER_BAR, TICKS_PER_QUARTER)
                  )
                }
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-mono text-[#c5d0e6] cursor-pointer"
              >
                Trim +1b
              </button>
              <button
                type="button"
                onClick={() => {
                  const res = duplicateTimelineClip(session, selectedClip.id);
                  onUpdateSession(res.session);
                  if (res.newClipId) setSelectedClipId(res.newClipId);
                }}
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-semibold text-[#d3ddf0] flex items-center gap-1 cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                <span>Dup</span>
              </button>
              <button
                type="button"
                aria-pressed={selectedClip.loop}
                onClick={() => onUpdateSession(toggleTimelineClipLoop(session, selectedClip.id))}
                className={`px-2 py-0.5 rounded border text-[10px] font-semibold flex items-center gap-1 cursor-pointer ${
                  selectedClip.loop
                    ? 'bg-teal-500/20 border-teal-400 text-teal-200'
                    : 'bg-[#151b29] border-[#283248] text-[#9aa6be]'
                }`}
              >
                <Repeat className="w-3 h-3" />
                <span>Loop</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateSession(
                    quantizeTimelineClip(
                      session,
                      selectedClip.id,
                      selectedClip.quantizeGridTicks > 0 ? 0 : TICKS_PER_SIXTEENTH
                    )
                  )
                }
                className={`px-2 py-0.5 rounded border text-[10px] font-semibold flex items-center gap-1 cursor-pointer ${
                  selectedClip.quantizeGridTicks > 0
                    ? 'bg-violet-500/20 border-violet-400 text-violet-200'
                    : 'bg-[#151b29] border-[#283248] text-[#9aa6be]'
                }`}
              >
                <Wand2 className="w-3 h-3" />
                <span>{selectedClip.quantizeGridTicks > 0 ? 'Q: 1/16' : 'Raw'}</span>
              </button>
              <button
                type="button"
                aria-label="Delete selected clip"
                onClick={() => {
                  onUpdateSession(deleteTimelineClip(session, selectedClip.id));
                  setSelectedClipId(null);
                }}
                className="p-1 rounded bg-[#151b29] hover:bg-rose-600/30 border border-[#283248] text-rose-300 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Note Edit Quick Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#182032]">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[10px] text-[#7f8ca4] flex items-center gap-1">
                <Sliders className="w-3 h-3" /> Notes:
              </span>
              <button
                type="button"
                data-testid="clip-transpose-down-btn"
                onClick={() => handleTransposeSelected(-2)}
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-mono text-[#d0daf0] cursor-pointer"
              >
                −2 st
              </button>
              <button
                type="button"
                data-testid="clip-transpose-up-btn"
                onClick={() => handleTransposeSelected(2)}
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-mono text-[#d0daf0] cursor-pointer"
              >
                +2 st
              </button>
              <button
                type="button"
                onClick={() => handleTransposeSelected(12)}
                className="px-2 py-0.5 rounded bg-[#151b29] hover:bg-[#20283d] border border-[#283248] text-[10px] font-mono text-[#d0daf0] cursor-pointer"
              >
                +1 Oct
              </button>
              <button
                type="button"
                data-testid="clip-add-note-btn"
                onClick={handleAddAccentNote}
                className="px-2 py-0.5 rounded bg-teal-500/20 hover:bg-teal-500/30 border border-teal-400/50 text-[10px] font-semibold text-teal-200 cursor-pointer"
              >
                + Add Note
              </button>
            </div>

            {/* First 8 note pills for quick inspection/delete */}
            <div className="flex flex-wrap items-center gap-1" data-testid="selected-clip-notes-preview">
              {selectedClip.notes.slice(0, 8).map((n) => (
                <button
                  key={n.id}
                  type="button"
                  title="Click to remove this note from clip"
                  onClick={() => handleDeleteNote(n.id)}
                  className="px-1.5 py-0.5 rounded bg-[#141a29] hover:bg-rose-600/30 border border-[#263046] font-mono text-[10px] text-[#c7d3ea] cursor-pointer"
                >
                  {midiNumberToNoteName(n.midi)}
                </button>
              ))}
              {selectedClip.notes.length > 8 && (
                <span className="font-mono text-[10px] text-[#73809b]">
                  +{selectedClip.notes.length - 8} more
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
