import React, { useEffect, useMemo, useRef } from 'react';
import { ArrowLeft, ArrowRight, Copy, Layers, Minus, Plus, Trash2 } from 'lucide-react';
import { getPlaylistTotalBars, songBlocksToTimeline, type PlaylistLaneClip } from '../engine/playlist';
import type { SequencePattern, SongBlock } from '../engine/sequencerLogic';

export interface PlaylistTimelineViewProps {
  sequences: SequencePattern[];
  songBlocks: SongBlock[];
  activeSeqIndex: number;
  playbackMode: 'pattern' | 'song';
  isPlaying: boolean;
  playingBlockIndex: number;
  /** 0-based pass of the playing block. */
  playingRepeat?: number;
  /** Step of the whole layer stack; needed when a layer is longer than the block's main pattern. */
  playingStackStep?: number;
  currentStep: number;
  onPlaybackModeChange: (mode: 'pattern' | 'song') => void;
  onSelectSequence: (seqIndex: number) => void;
  onAppendBlock: (seqId: string) => void;
  onDuplicateBlock: (blockId: string) => void;
  onSetBlockRepeats: (blockId: string, repeats: number) => void;
  onMoveBlock: (fromIndex: number, toIndex: number) => void;
  onRemoveBlock: (blockId: string) => void;
}

/** Wide enough that a 1-bar clip fits its controls, so clips never need a min width. */
const BAR_W = 132;
const MIN_RULER_BARS = 8;
const MAX_REPEATS = 8;

const CLIP_COLORS = [
  { dot: 'bg-amber-400', clip: 'bg-amber-950/60 border-amber-500/60', ink: 'text-amber-300' },
  { dot: 'bg-sky-400', clip: 'bg-sky-950/60 border-sky-500/60', ink: 'text-sky-300' },
  { dot: 'bg-emerald-400', clip: 'bg-emerald-950/60 border-emerald-500/60', ink: 'text-emerald-300' },
  { dot: 'bg-violet-400', clip: 'bg-violet-950/60 border-violet-500/60', ink: 'text-violet-300' },
  { dot: 'bg-rose-400', clip: 'bg-rose-950/60 border-rose-500/60', ink: 'text-rose-300' },
];

const colorFor = (seqIndex: number) => CLIP_COLORS[Math.max(0, seqIndex) % CLIP_COLORS.length];

const barsOf = (seq: SequencePattern): number => Math.max(1, Math.round((seq.stepsCount || 16) / 16));

const clipButton =
  'p-1 rounded bg-black/30 hover:bg-black/60 text-[#c3cde0] hover:text-white cursor-pointer disabled:opacity-30 disabled:cursor-default';

/** One loop of a pattern: drum hits as density bars, piano-roll notes placed by pitch. */
const PatternPreview: React.FC<{ seq: SequencePattern }> = React.memo(({ seq }) => {
  const steps = Math.max(16, seq.stepsCount || 16);
  const density = Array.from({ length: steps }, (_, step) =>
    seq.tracks.reduce(
      (count, t) => count + (!t.muted && ((t.steps[step] ?? 0) > 0 || t.stepChords?.[step]) ? 1 : 0),
      0
    )
  );
  const peak = Math.max(1, ...density);
  const notes = (seq.pianoRollNotes ?? []).filter((n) => n.step < steps);
  const low = Math.min(...notes.map((n) => n.midi));
  const span = Math.max(1, Math.max(...notes.map((n) => n.midi)) - low);
  return (
    <svg viewBox={`0 0 ${steps} 24`} preserveAspectRatio="none" className="w-full h-full" aria-hidden="true">
      {density.map((count, step) =>
        count > 0 ? (
          <rect
            key={step}
            x={step + 0.15}
            y={24 - (count / peak) * 12}
            width={0.7}
            height={(count / peak) * 12}
            fill="currentColor"
            opacity={0.55}
          />
        ) : null
      )}
      {notes.map((n) => (
        <rect
          key={n.id}
          x={n.step}
          y={9 - ((n.midi - low) / span) * 9}
          width={Math.max(0.6, Math.min(n.durationSteps, steps - n.step) - 0.2)}
          height={2}
          fill="#e5ebf5"
        />
      ))}
    </svg>
  );
});

export const PlaylistTimelineView: React.FC<PlaylistTimelineViewProps> = ({
  sequences,
  songBlocks,
  activeSeqIndex,
  playbackMode,
  isPlaying,
  playingBlockIndex,
  playingRepeat = 0,
  playingStackStep,
  currentStep,
  onPlaybackModeChange,
  onSelectSequence,
  onAppendBlock,
  onDuplicateBlock,
  onSetBlockRepeats,
  onMoveBlock,
  onRemoveBlock,
}) => {
  const clips = useMemo(() => songBlocksToTimeline(songBlocks, sequences), [songBlocks, sequences]);
  const totalBars = useMemo(() => getPlaylistTotalBars(songBlocks, sequences), [songBlocks, sequences]);
  const rulerBars = Math.max(MIN_RULER_BARS, totalBars + 1);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const songPlaying = playbackMode === 'song' && isPlaying;
  const playingClip = songPlaying ? clips.find((c) => c.blockIndex === playingBlockIndex) : undefined;

  const playheadX = (clip: PlaylistLaneClip): number => {
    const seq = sequences.find((s) => s.id === clip.seqId);
    const mainSteps = Math.max(16, seq?.stepsCount || 16);
    const passSteps = (clip.lengthBars / clip.repeats) * 16;
    // `currentStep` wraps with the main pattern, so a longer pass needs the stack step
    const stepInPass = (passSteps > mainSteps ? playingStackStep ?? currentStep : currentStep) % passSteps;
    const pass = Math.max(0, Math.min(clip.repeats - 1, playingRepeat));
    return ((clip.startBar * 16 + pass * passSteps + stepInPass) / 16) * BAR_W;
  };

  // Keep the playing clip on screen
  const playingStartBar = playingClip?.startBar;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || playingStartBar === undefined) return;
    const left = playingStartBar * BAR_W;
    if (left < el.scrollLeft || left + BAR_W > el.scrollLeft + el.clientWidth) {
      el.scrollLeft = Math.max(0, left - 16);
    }
  }, [playingClip?.id, playingStartBar]);

  return (
    <div className="flex flex-col gap-2" data-testid="playlist-timeline">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Playback mode"
            className="flex items-center bg-[#0c0f16] border border-[#222836] rounded p-0.5 text-[11px]"
          >
            {(['pattern', 'song'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={playbackMode === mode}
                onClick={() => onPlaybackModeChange(mode)}
                title="Toggle Pattern / Song (L)"
                className={`px-2 py-1 rounded font-semibold cursor-pointer ${
                  playbackMode === mode
                    ? mode === 'song'
                      ? 'bg-sky-500 text-slate-950'
                      : 'bg-amber-500 text-slate-950'
                    : 'text-[#9aa5ba] hover:text-white'
                }`}
              >
                {mode === 'pattern' ? 'Pattern' : 'Song'}
              </button>
            ))}
          </div>
          <kbd className="font-mono text-[10px] px-1 rounded border border-[#2a3348] text-[#8a96ad]">L</kbd>
          <span className="font-mono text-[11px] text-[#c3cde0]" data-testid="playlist-total-bars">
            {totalBars} {totalBars === 1 ? 'bar' : 'bars'} · {clips.length} {clips.length === 1 ? 'clip' : 'clips'}
          </span>
        </div>
        <span className="font-mono text-[10px] text-[#55607a]">
          + adds a pattern to the end · click a clip to edit it · −/+ sets repeats
        </span>
      </div>

      <div className="flex flex-col md:flex-row gap-2">
        {/* Pattern palette */}
        <div
          aria-label="Pattern palette"
          className="flex md:flex-col gap-1 overflow-auto md:w-48 md:max-h-[190px] shrink-0 rounded-md border border-[#212736] bg-[#0f131c] p-1.5"
        >
          {sequences.map((seq, index) => (
            <div
              key={seq.id}
              className={`flex items-center gap-1 rounded border shrink-0 ${
                index === activeSeqIndex ? 'border-amber-500/60 bg-[#1c2233]' : 'border-[#252d3e] bg-[#121722]'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectSequence(index)}
                aria-pressed={index === activeSeqIndex}
                className="flex items-center gap-1.5 flex-1 min-w-0 px-1.5 py-1 text-left cursor-pointer"
              >
                <span className={`w-2 h-2 rounded-full shrink-0 ${colorFor(index).dot}`} />
                <span className="text-[11px] text-[#e5ebf5] truncate flex-1">{seq.name}</span>
                <span className="font-mono text-[9px] text-[#7f8ba3]">{barsOf(seq)}B</span>
              </button>
              <button
                type="button"
                aria-label={`Add ${seq.name} to the timeline`}
                title="Add to the timeline"
                onClick={() => onAppendBlock(seq.id)}
                className="p-1 mr-0.5 rounded text-sky-300 hover:bg-sky-600/30 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>

        {/* Ruler + clip track */}
        <div
          ref={scrollRef}
          data-testid="playlist-scroll"
          className="flex-1 min-w-0 overflow-x-auto rounded-md border border-[#212736] bg-[#090c12]"
        >
          <div className="relative" style={{ width: rulerBars * BAR_W }}>
            <div className="relative h-5 bg-[#0f131c] border-b border-[#2a3348]">
              {Array.from({ length: rulerBars }, (_, bar) => (
                <span
                  key={bar}
                  className={`absolute inset-y-0 pl-1 border-l border-[#2f3950] font-mono text-[10px] leading-5 ${
                    bar < totalBars ? 'text-[#9aa5ba]' : 'text-[#4a546a]'
                  }`}
                  style={{ left: bar * BAR_W, width: BAR_W }}
                >
                  {bar + 1}
                </span>
              ))}
            </div>

            <div
              className="relative h-[132px]"
              style={{
                backgroundImage: 'linear-gradient(to right, #1c2332 1px, transparent 1px)',
                backgroundSize: `${BAR_W}px 100%`,
              }}
            >
              {clips.length === 0 && (
                <div className="absolute inset-0 flex items-center pl-4 text-xs text-[#7c88a1]">
                  The song is empty. Press + next to a pattern to add it.
                </div>
              )}
              {clips.map((clip, position) => {
                const seqIndex = sequences.findIndex((s) => s.id === clip.seqId);
                // A block whose main pattern is gone can still play through its layers
                const seq = sequences[seqIndex];
                const name = seq?.name ?? 'Missing pattern';
                const color = colorFor(seqIndex);
                const live = playingClip?.id === clip.id;
                const previewCount = seq ? Math.max(1, Math.round(clip.lengthBars / barsOf(seq))) : 0;
                const previous = clips[position - 1];
                const next = clips[position + 1];
                const label = `clip ${position + 1} (${name})`;
                return (
                  <div
                    key={clip.id}
                    data-testid={`playlist-clip-${clip.blockIndex}`}
                    data-playing={live || undefined}
                    className={`absolute top-1.5 bottom-1.5 flex flex-col overflow-hidden rounded border ${color.clip} ${
                      live ? 'ring-2 ring-sky-400 brightness-125' : ''
                    }`}
                    style={{ left: clip.startBar * BAR_W + 1, width: clip.lengthBars * BAR_W - 2 }}
                  >
                    <button
                      type="button"
                      onClick={() => seqIndex >= 0 && onSelectSequence(seqIndex)}
                      title={`${name} · bar ${clip.startBar + 1}–${clip.startBar + clip.lengthBars}`}
                      aria-label={`Edit ${label}`}
                      className="flex-1 min-h-0 flex flex-col text-left cursor-pointer"
                    >
                      <span className="flex items-center gap-1 px-1.5 pt-1 w-full">
                        <span className="text-[11px] font-semibold text-[#e5ebf5] truncate flex-1">{name}</span>
                        {clip.layerCount > 0 && (
                          <span
                            className="flex items-center gap-0.5 px-1 rounded bg-teal-500/20 border border-teal-500/40 text-teal-300 font-mono text-[9px]"
                            title={`${clip.layerCount} ${clip.layerCount === 1 ? 'layer' : 'layers'}`}
                          >
                            <Layers className="w-2.5 h-2.5" />+{clip.layerCount}
                          </span>
                        )}
                        <span className="font-mono text-[10px] font-bold text-[#e5ebf5]">×{clip.repeats}</span>
                      </span>
                      <span className={`flex flex-1 min-h-0 w-full px-0.5 py-1 ${color.ink}`}>
                        {Array.from({ length: previewCount }, (_, i) => (
                          <span key={i} className="flex-1 min-w-0 h-full border-l border-white/10 first:border-l-0">
                            <PatternPreview seq={seq!} />
                          </span>
                        ))}
                      </span>
                    </button>

                    <div className="flex items-center justify-between gap-0.5 px-1 pb-1">
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          aria-label={`Fewer repeats for ${label}`}
                          title="Fewer repeats"
                          disabled={clip.repeats <= 1}
                          onClick={() => onSetBlockRepeats(clip.id, clip.repeats - 1)}
                          className={clipButton}
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          aria-label={`More repeats for ${label}`}
                          title="More repeats"
                          disabled={clip.repeats >= MAX_REPEATS}
                          onClick={() => onSetBlockRepeats(clip.id, clip.repeats + 1)}
                          className={clipButton}
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          aria-label={`Clone ${label}`}
                          title="Clone"
                          onClick={() => onDuplicateBlock(clip.id)}
                          className={clipButton}
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Move ${label} left`}
                          title="Move left"
                          disabled={!previous}
                          onClick={() => previous && onMoveBlock(clip.blockIndex, previous.blockIndex)}
                          className={clipButton}
                        >
                          <ArrowLeft className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Move ${label} right`}
                          title="Move right"
                          disabled={!next}
                          onClick={() => next && onMoveBlock(clip.blockIndex, next.blockIndex)}
                          className={clipButton}
                        >
                          <ArrowRight className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove ${label}`}
                          title="Remove"
                          onClick={() => onRemoveBlock(clip.id)}
                          className={`${clipButton} hover:text-rose-300`}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
              {playingClip && (
                <div
                  data-testid="playlist-playhead"
                  className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_6px_#38bdf8] pointer-events-none z-10"
                  style={{ left: playheadX(playingClip) }}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
