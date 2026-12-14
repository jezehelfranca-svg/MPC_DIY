import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  Copy,
  Crop,
  FileAudio,
  Loader2,
  Minus,
  Play,
  Plus,
  Scissors,
  Square,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import type { AudioSample, FadeCurve, SliceMarker, StretchRequest } from '../engine/chop/types';
import { MAX_PROGRAM_PADS } from '../engine/chop/types';
import {
  chopBpmGrid,
  chopRegions,
  insertMarkerAt,
  makeId,
  removeBoundary,
  snapAllToZeroCrossings,
  snapToZeroCrossing,
} from '../engine/chop/markers';
import { cloneSample, regionPeak } from '../engine/chop/regionDsp';
import { detectThresholdSlices, runDsp, type DspOp } from '../engine/chop/dspService';
import {
  decodeFileToSample,
  playArrangement,
  playSampleRegion,
  renderArrangementWav,
  stopChopPlayback,
  type ArrangementPlayback,
  type RegionPlayback,
} from '../engine/chop/chopPlayer';
import { resizeArrangement, type ArrangeLength, type ArrangeSlot } from '../engine/chop/arrangement';
import {
  addSamples,
  getChopState,
  commitSampleEdit,
  removeSample,
  selectSample,
  setSlices,
  setTrim,
  undoSampleEdit,
  updateEntry,
  useChopStore,
  type PoolEntry,
} from '../engine/chop/chopStore';
import { bankForSliceCount } from '../engine/chop/programBridge';
import { ChopWaveform } from './ChopWaveform';
import { ChopArrangeStrip } from './ChopArrangeStrip';

export interface ProgramRequest {
  sample: AudioSample;
  slices: SliceMarker[];
  name: string;
  startBank: 'A' | 'B' | 'C' | 'D';
  attackMs: number;
  releaseMs: number;
  assignToTrack: boolean;
  /** Pad choke group, 0 = off, 1..4 (default 3). */
  chokeGroup?: number;
  /** Crop the sample to its trim region before building the program. */
  autoCrop?: boolean;
}

export interface ChopStudioScreenProps {
  projectBpm: number;
  ensureAudioReady: () => void;
  notify: (text: string, tone?: 'info' | 'success' | 'error') => void;
  onCreateProgram: (req: ProgramRequest) => void;
  onSendArrangement: (req: ProgramRequest & { slots: ArrangeSlot[]; stepsPerSlot: 1 | 2 | 4 }) => void;
  /** Register a handler the app calls instead of playing pads when a pad key / MIDI pad / note is hit (real-time chopping). Pass null to unregister. */
  registerChopTap: (handler: (() => void) | null) => void;
}

type ChopMode = 'manual' | 'threshold' | 'regions' | 'bpm';
type StretchMode = 'bpm' | 'beats' | 'ratio';
const BANKS: ('A' | 'B' | 'C' | 'D')[] = ['A', 'B', 'C', 'D'];

const btn =
  'px-2.5 py-1.5 rounded text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors border border-[#2a3348] bg-[#141926] hover:bg-[#1c2335] text-[#e2e8f4] disabled:opacity-40 disabled:cursor-not-allowed';
const inputCls =
  'bg-[#0d1018] border border-[#202636] rounded px-2 py-1 text-xs text-[#e2e8f4] w-20 focus:outline-none focus:border-sky-500';
const panel = 'bg-[#0d1018] border border-[#202636] rounded-md p-2.5';
const labelCls = 'text-[11px] text-[#9aa5ba] flex items-center gap-1';

function fmtTime(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}

function padLabel(idx: number): string {
  return `${String.fromCharCode(65 + Math.floor(idx / 16))}${String((idx % 16) + 1).padStart(2, '0')}`;
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const NumField: React.FC<{
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  width?: string;
}> = ({ label, value, onChange, min, max, step, width }) => (
  <label className={labelCls}>
    <span>{label}</span>
    <input
      type="number"
      className={`${inputCls} ${width ?? ''}`}
      value={Number.isFinite(value) ? value : ''}
      min={min}
      max={max}
      step={step}
      onChange={(e) => onChange(parseFloat(e.target.value))}
    />
  </label>
);

/** Seconds input that commits on blur / Enter. */
const TimeField: React.FC<{ label: string; seconds: number; onCommit: (sec: number) => void }> = ({
  label,
  seconds,
  onCommit,
}) => {
  const [draft, setDraft] = useState(seconds.toFixed(3));
  useEffect(() => setDraft(seconds.toFixed(3)), [seconds]);
  const commit = () => {
    const v = parseFloat(draft);
    if (Number.isFinite(v)) onCommit(v);
    else setDraft(seconds.toFixed(3));
  };
  return (
    <label className={labelCls}>
      <span>{label}</span>
      <input
        type="number"
        step={0.001}
        min={0}
        className={`${inputCls} w-24`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
    </label>
  );
};

export const ChopStudioScreen: React.FC<ChopStudioScreenProps> = ({
  projectBpm,
  ensureAudioReady,
  notify,
  onCreateProgram,
  onSendArrangement,
  registerChopTap,
}) => {
  const store = useChopStore();
  const entry: PoolEntry | undefined = store.pool.find((e) => e.sample.id === store.selectedId);
  const sample = entry?.sample;
  const selId = sample?.id ?? null;

  const registerRef = useRef(registerChopTap);
  registerRef.current = registerChopTap;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  const [mode, setMode] = useState<'trim' | 'chop'>('trim');
  const [chopMode, setChopMode] = useState<ChopMode>('manual');
  const [view, setView] = useState<{ start: number; end: number }>({ start: 0, end: 1 });
  const [selectedSlice, setSelectedSlice] = useState(0);
  const [snap, setSnap] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const fileRef = useRef<HTMLInputElement>(null);

  // playback
  const playRef = useRef<RegionPlayback | null>(null);
  const playTokenRef = useRef(0);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState<number | null>(null);
  const [armed, setArmed] = useState(false);
  const armedRef = useRef(false);

  // arrangement playback
  const arrRef = useRef<ArrangementPlayback | null>(null);
  const [arrPlaying, setArrPlaying] = useState(false);
  const [arrIndex, setArrIndex] = useState(-1);
  const [arrSel, setArrSel] = useState(0);

  // trim tool state
  const [fadeCurve, setFadeCurve] = useState<FadeCurve>('linear');
  const [stretchMode, setStretchMode] = useState<StretchMode>('bpm');
  const [origBpm, setOrigBpm] = useState(120);
  const [newBpm, setNewBpm] = useState(projectBpm);
  const [beats, setBeats] = useState(4);
  const [ratio, setRatio] = useState(1);

  // chop tool state
  const [threshold, setThreshold] = useState(0.5);
  const [minTimeMs, setMinTimeMs] = useState(80);
  const [regionCount, setRegionCount] = useState(8);
  const [bars, setBars] = useState(1);
  const [beatsPerBar, setBeatsPerBar] = useState(4);
  const [division, setDivision] = useState<4 | 8 | 16 | 32>(16);

  // program modal
  const [modalOpen, setModalOpen] = useState(false);
  const [progName, setProgName] = useState('');
  const [startBank, setStartBank] = useState<'A' | 'B' | 'C' | 'D'>('C');
  const [attackMs, setAttackMs] = useState(2);
  const [releaseMs, setReleaseMs] = useState(3);
  const [assign, setAssign] = useState(true);
  const [chokeGroup, setChokeGroup] = useState(3);
  const [autoCrop, setAutoCrop] = useState(true);

  const safe = useCallback(<T,>(fn: () => T): T | null => {
    try {
      return fn();
    } catch (e) {
      notifyRef.current(errMsg(e), 'error');
      return null;
    }
  }, []);

  const stopAll = useCallback(() => {
    playTokenRef.current++;
    try {
      playRef.current?.stop();
    } catch {
      /* ignore */
    }
    playRef.current = null;
    try {
      arrRef.current?.stop();
    } catch {
      /* ignore */
    }
    arrRef.current = null;
    try {
      stopChopPlayback();
    } catch {
      /* ignore */
    }
    if (armedRef.current) {
      armedRef.current = false;
      registerRef.current(null);
    }
    setArmed(false);
    setPlayingKey(null);
    setPlayhead(null);
    setArrPlaying(false);
    setArrIndex(-1);
  }, []);

  const play = useCallback(
    (key: string, s: AudioSample, start: number, end: number, onEnded?: () => void): boolean => {
      stopAll();
      ensureAudioReady();
      const token = ++playTokenRef.current;
      const pb = safe(() =>
        playSampleRegion(s, start, end, {
          onEnded: () => {
            if (playTokenRef.current !== token) return;
            playRef.current = null;
            setPlayingKey(null);
            setPlayhead(null);
            onEnded?.();
          },
        }),
      );
      if (!pb) return false;
      playRef.current = pb;
      setPlayingKey(key);
      return true;
    },
    [stopAll, ensureAudioReady, safe],
  );

  // unmount cleanup
  useEffect(
    () => () => {
      try {
        stopChopPlayback();
      } catch {
        /* ignore */
      }
      registerRef.current(null);
    },
    [],
  );

  // reset on sample switch / length change
  const totalFrames = sample?.totalFrames ?? 0;
  useEffect(() => {
    stopAll();
    setView({ start: 0, end: Math.max(1, totalFrames) });
    setSelectedSlice(0);
    setArrSel(0);
    if (sample) {
      setProgName(sample.name);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selId, totalFrames]);

  // playhead animation
  useEffect(() => {
    if (playingKey === null) return;
    let raf = 0;
    const tick = () => {
      const pb = playRef.current;
      if (pb) {
        try {
          setPlayhead(pb.getPlayheadFrame());
        } catch {
          /* ignore */
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playingKey]);

  // ---- import ----
  const importFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      ensureAudioReady();
      setBusy('Importing...');
      const ok: AudioSample[] = [];
      for (const f of files) {
        try {
          ok.push(await decodeFileToSample(f));
        } catch {
          notifyRef.current(`Couldn't read ${f.name}: this browser can't decode that format`, 'error');
        }
      }
      setBusy(null);
      if (ok.length > 0) {
        addSamples(ok);
        notifyRef.current(`Imported ${ok.length} sample${ok.length === 1 ? '' : 's'}`, 'success');
      }
    },
    [ensureAudioReady],
  );

  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');

  // ---- destructive ops ----
  const runOp = async (label: string, op: DspOp) => {
    if (!entry) return;
    stopAll();
    setBusy(label);
    try {
      const next = await runDsp(entry.sample, op);
      commitSampleEdit(entry.sample.id, next);
    } catch (e) {
      notify(`${label} failed: ${errMsg(e)}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const stretchRequest = (): StretchRequest => {
    if (stretchMode === 'bpm') return { mode: 'bpm', originalBpm: origBpm, newBpm };
    if (stretchMode === 'beats') return { mode: 'beats', beats, projectBpm };
    return { mode: 'ratio', ratio };
  };

  const peakDb = useMemo(() => {
    if (!sample) return null;
    try {
      const p = regionPeak(sample);
      return p > 0 ? 20 * Math.log10(p) : -Infinity;
    } catch {
      return null;
    }
  }, [sample]);

  // ---- chop actions ----
  const slices = entry?.slices ?? [];
  const sel = Math.min(selectedSlice, Math.max(0, slices.length - 1));

  const auditionSlice = (i: number) => {
    if (!sample) return;
    const s = slices[i];
    if (!s) return;
    play(`slice:${i}`, sample, s.startFrame, s.endFrame);
  };

  const tapChopHandler = useCallback(() => {
    const st = currentEntry();
    if (!st) return;
    const pb = playRef.current;
    if (!pb) return;
    let f: number;
    try {
      f = pb.getPlayheadFrame();
    } catch {
      return;
    }
    if (snapRef.current) f = snapToZeroCrossing(st.sample.channels, f);
    setSlices(
      st.sample.id,
      insertMarkerAt(st.slices, f, st.sample.trimStartFrame, st.sample.trimEndFrame),
    );
  }, []);
  const snapRef = useRef(snap);
  snapRef.current = snap;

  const toggleArm = () => {
    if (!sample) return;
    if (armedRef.current) {
      stopAll();
      return;
    }
    const ok = play('tap', sample, sample.trimStartFrame, sample.trimEndFrame, () => {
      if (armedRef.current) {
        armedRef.current = false;
        registerRef.current(null);
        setArmed(false);
      }
    });
    if (!ok) return;
    armedRef.current = true;
    setArmed(true);
    registerChopTap(tapChopHandler);
  };

  const doChop = async () => {
    if (!entry) return;
    const s = entry.sample;
    stopAll();
    try {
      if (chopMode === 'threshold') {
        setBusy('Detecting...');
        setSlices(s.id, await detectThresholdSlices(s, { threshold, minTimeMs }));
      } else if (chopMode === 'regions') {
        setSlices(s.id, chopRegions(s.trimStartFrame, s.trimEndFrame, regionCount));
      } else if (chopMode === 'bpm') {
        setSlices(
          s.id,
          chopBpmGrid(s.trimStartFrame, s.trimEndFrame, { bars, beatsPerBar, timeDivision: division }),
        );
      }
      setSelectedSlice(0);
    } catch (e) {
      notify(`Chop failed: ${errMsg(e)}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const bpmSliceCount = Math.max(1, Math.min(64, Math.round(bars * beatsPerBar * (division / 4)) || 1));

  const clearSlices = () => {
    if (!entry) return;
    const s = entry.sample;
    setSlices(s.id, [{ id: makeId('slice'), startFrame: s.trimStartFrame, endFrame: s.trimEndFrame }]);
    setSelectedSlice(0);
  };

  // ---- zoom ----
  const zoom = (factor: number) => {
    if (!sample) return;
    const total = sample.totalFrames;
    const cur = view.end - view.start;
    const nw = Math.max(Math.min(256, total), Math.min(total, Math.round(cur * factor)));
    const center = (view.start + view.end) / 2;
    const s = Math.max(0, Math.min(total - nw, Math.round(center - nw / 2)));
    setView({ start: s, end: s + nw });
  };

  // ---- program ----
  const makeRequest = (over?: Partial<ProgramRequest>): ProgramRequest | null => {
    if (!entry) return null;
    return {
      sample: entry.sample,
      slices: entry.slices,
      name: entry.sample.name,
      startBank,
      attackMs: 2,
      releaseMs: 3,
      assignToTrack: true,
      chokeGroup,
      autoCrop,
      ...over,
    };
  };

  const openModal = () => {
    if (!sample) return;
    stopAll();
    setProgName(sample.name);
    setModalOpen(true);
  };

  const doIt = () => {
    const req = makeRequest({
      name: progName.trim() || sample?.name || 'Chops',
      startBank,
      attackMs,
      releaseMs,
      assignToTrack: assign,
      chokeGroup,
      autoCrop,
    });
    if (!req) return;
    setModalOpen(false);
    onCreateProgram(req);
  };

  const effectiveBank = bankForSliceCount(slices.length, startBank);
  const bankIdx = BANKS.indexOf(startBank);
  const padCount = Math.min(slices.length, MAX_PROGRAM_PADS - bankIdx * 16);
  const lastPad = bankIdx * 16 + Math.max(0, padCount) - 1;
  const lastBank = Math.floor(lastPad / 16);

  // ---- arrangement ----
  const toggleArrPlay = () => {
    if (!entry) return;
    if (arrPlaying) {
      stopAll();
      return;
    }
    stopAll();
    ensureAudioReady();
    const pb = safe(() =>
      playArrangement(entry.sample, entry.slices, entry.arrangement, entry.stepsPerSlot, projectBpm, {
        loop: true,
        onStep: (k) => setArrIndex(k),
      }),
    );
    if (!pb) {
      return;
    }
    arrRef.current = pb;
    setArrPlaying(true);
  };

  const exportWav = async () => {
    if (!entry) return;
    setBusy('Rendering...');
    try {
      const { blob, filename } = await renderArrangementWav(
        entry.sample,
        entry.slices,
        entry.arrangement,
        entry.stepsPerSlot,
        projectBpm,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      notify('Arrangement exported', 'success');
    } catch (e) {
      notify(`Export failed: ${errMsg(e)}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const sendArrangement = () => {
    if (!entry) return;
    const req = makeRequest({ startBank, chokeGroup, autoCrop });
    if (!req) return;
    onSendArrangement({ ...req, slots: entry.arrangement, stepsPerSlot: entry.stepsPerSlot });
  };

  const sr = sample?.sampleRate ?? 44100;
  const disabled = busy !== null;

  return (
    <div
      className="relative flex flex-col gap-3 p-2 text-[#e2e8f4]"
      onDragEnter={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        dragDepth.current++;
        setDragging(true);
      }}
      onDragOver={(e) => {
        if (hasFiles(e)) e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (!hasFiles(e)) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        void importFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {dragging && (
        <div className="absolute inset-0 z-30 flex items-center justify-center rounded-md border-2 border-dashed border-sky-400 bg-sky-500/15 pointer-events-none">
          <span className="text-sm font-bold text-sky-200">Drop audio files to add them to the pool</span>
        </div>
      )}

      {/* Sample pool */}
      <aside className="shrink-0 flex flex-col sm:flex-row gap-2" aria-label="Sample pool">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="w-full sm:w-44 shrink-0 py-3 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
        >
          <Upload className="w-4 h-4" />
          Import Audio
        </button>
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          aria-label="Import audio files"
          accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a,.aac,.aif,.aiff"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            void importFiles(files);
          }}
        />
        <div className={`${panel} flex-1 min-w-0 flex flex-col gap-1 max-h-44 overflow-y-auto`}>
          <span className="text-xs font-bold uppercase tracking-wider">Sample Pool</span>
          {store.pool.length === 0 && (
            <p className="text-xs text-[#7d889e] py-4 text-center">
              No samples yet. Import audio or drop a file anywhere on this screen.
            </p>
          )}
          {store.pool.map((p) => {
            const active = p.sample.id === store.selectedId;
            const isPlaying = playingKey === `pool:${p.sample.id}`;
            const dur = (p.sample.trimEndFrame - p.sample.trimStartFrame) / p.sample.sampleRate;
            return (
              <div
                key={p.sample.id}
                className={`flex items-center gap-1 rounded border px-1.5 py-1 ${
                  active ? 'border-sky-500 bg-sky-500/10' : 'border-[#202636] bg-[#141926]'
                }`}
              >
                <button
                  type="button"
                  aria-label={isPlaying ? `Stop ${p.sample.name}` : `Audition ${p.sample.name}`}
                  onClick={() => {
                    if (isPlaying) stopAll();
                    else play(`pool:${p.sample.id}`, p.sample, p.sample.trimStartFrame, p.sample.trimEndFrame);
                  }}
                  className="p-1.5 rounded bg-[#1c2335] hover:bg-[#252f47] cursor-pointer text-emerald-300"
                >
                  {isPlaying ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
                </button>
                <button
                  type="button"
                  onClick={() => selectSample(p.sample.id)}
                  className="flex-1 min-w-0 text-left cursor-pointer"
                >
                  <div className="text-xs font-semibold truncate">{p.sample.name}</div>
                  <div className="text-[10px] text-[#7d889e]">
                    {fmtTime(dur)} · {p.sample.channels.length === 1 ? 'mono' : 'stereo'} ·{' '}
                    {(p.sample.sampleRate / 1000).toFixed(1)}k
                  </div>
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${p.sample.name}`}
                  onClick={() => {
                    if (playingKey?.includes(p.sample.id)) stopAll();
                    removeSample(p.sample.id);
                  }}
                  className="p-1.5 rounded hover:bg-rose-500/20 text-[#9aa5ba] hover:text-rose-300 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            );
          })}
          <p className="mt-auto pt-1 text-[10px] text-[#7d889e]">
            Pool samples &amp; slice markers are kept in memory only until you convert (Do It / Send to Sequencer) and
            Save .mpc.json.
          </p>
        </div>
      </aside>

      {/* Editor */}
      <section className="flex-1 min-w-0 flex flex-col gap-2" aria-label="Sample editor">
        {!entry || !sample ? (
          <div className={`${panel} py-16 flex flex-col items-center gap-2 text-[#7d889e]`}>
            <FileAudio className="w-8 h-8" />
            <p className="text-sm">Import or drop an audio file to start chopping.</p>
          </div>
        ) : (
          <>
            {sample.totalFrames / sample.sampleRate > 60 && (
              <div
                className="flex flex-wrap items-center gap-2 rounded border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
                role="status"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span className="flex-1 min-w-[12rem]">
                  Large sample ({fmtTime(sample.totalFrames / sample.sampleRate)}). Long audio uses a lot of RAM and
                  makes project saves heavy — consider cropping to the part you need.
                </span>
                <button
                  type="button"
                  className={btn}
                  disabled={disabled || (sample.trimStartFrame === 0 && sample.trimEndFrame === sample.totalFrames)}
                  title={
                    sample.trimStartFrame === 0 && sample.trimEndFrame === sample.totalFrames
                      ? 'Select a trim region first, then crop to it'
                      : 'Crop the sample to the current trim selection'
                  }
                  onClick={() => runOp('Crop', { type: 'crop' })}
                >
                  <Crop className="w-3 h-3" />
                  Crop to Selection
                </button>
              </div>
            )}
            <div className={`${panel} flex flex-wrap items-center gap-2`}>
              <span className="text-sm font-bold truncate max-w-[14rem]">{sample.name}</span>
              <div className="flex rounded overflow-hidden border border-[#2a3348]" role="tablist" aria-label="Edit mode">
                {(['trim', 'chop'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="tab"
                    aria-selected={mode === m}
                    onClick={() => {
                      if (armedRef.current) stopAll();
                      setMode(m);
                    }}
                    className={`px-3 py-1.5 text-xs font-bold uppercase cursor-pointer ${
                      mode === m ? 'bg-amber-500/25 text-amber-200' : 'bg-[#141926] text-[#9aa5ba] hover:bg-[#1c2335]'
                    }`}
                  >
                    {m === 'trim' ? 'Trim' : 'Chop'}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1">
                <button type="button" aria-label="Zoom in" className={btn} onClick={() => zoom(0.5)}>
                  <Plus className="w-3 h-3" />
                </button>
                <button type="button" aria-label="Zoom out" className={btn} onClick={() => zoom(2)}>
                  <Minus className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  className={btn}
                  onClick={() => setView({ start: 0, end: sample.totalFrames })}
                >
                  Fit
                </button>
              </div>
              <button
                type="button"
                className={`${btn} ${playingKey === 'region' ? '!bg-rose-600 !border-rose-500' : ''}`}
                onClick={() => {
                  if (playingKey === 'region') stopAll();
                  else play('region', sample, sample.trimStartFrame, sample.trimEndFrame);
                }}
              >
                {playingKey === 'region' ? (
                  <Square className="w-3 h-3 fill-current" />
                ) : (
                  <Play className="w-3 h-3 fill-current" />
                )}
                {playingKey === 'region' ? 'Stop' : 'Play region'}
              </button>
              {playingKey !== null && playingKey !== 'region' && (
                <button type="button" className={btn} onClick={stopAll}>
                  <Square className="w-3 h-3 fill-current" />
                  Stop
                </button>
              )}
              <span className="ml-auto text-xs tabular-nums text-[#9aa5ba]">
                {playhead !== null ? `${(playhead / sr).toFixed(3)}s` : `${(sample.trimStartFrame / sr).toFixed(3)}s`} /{' '}
                {(sample.trimEndFrame / sr).toFixed(3)}s
              </span>
              {busy && (
                <span className="flex items-center gap-1 text-xs text-amber-300" role="status">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  {busy}
                </span>
              )}
            </div>

            <ChopWaveform
              sample={sample}
              slices={slices}
              mode={mode}
              viewStart={view.start}
              viewEnd={view.end}
              playheadFrame={playhead}
              selectedSlice={sel}
              snap={snap}
              onTrimChange={(s, e) => setTrim(sample.id, s, e)}
              onSlicesChange={(s) => setSlices(sample.id, s)}
              onSelectSlice={setSelectedSlice}
              onAuditionSlice={auditionSlice}
              onViewChange={(s, e) => setView({ start: s, end: e })}
            />

            {mode === 'trim' ? (
              <div className={`${panel} flex flex-col gap-2`}>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={btn}
                    onClick={() => {
                      addSamples([cloneSample(sample, makeId('smp'))]);
                      selectSample(sample.id);
                      notify('Backup copy added to pool', 'info');
                    }}
                  >
                    <Copy className="w-3 h-3" />
                    Copy
                  </button>
                  <TimeField
                    label="Start (s)"
                    seconds={sample.trimStartFrame / sr}
                    onCommit={(v) => setTrim(sample.id, Math.round(v * sr), sample.trimEndFrame)}
                  />
                  <TimeField
                    label="End (s)"
                    seconds={sample.trimEndFrame / sr}
                    onCommit={(v) => setTrim(sample.id, sample.trimStartFrame, Math.round(v * sr))}
                  />
                  <button type="button" className={btn} disabled={disabled} onClick={() => runOp('Crop', { type: 'crop' })}>
                    <Crop className="w-3 h-3" />
                    Crop
                  </button>
                  <button
                    type="button"
                    className={btn}
                    disabled={disabled || undo(entry) === 0}
                    onClick={() => {
                      stopAll();
                      undoSampleEdit(sample.id);
                    }}
                  >
                    <Undo2 className="w-3 h-3" />
                    Undo{undo(entry) > 0 ? ` (${undo(entry)})` : ''}
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={btn}
                    disabled={disabled}
                    onClick={() => runOp('Normalize', { type: 'normalize' })}
                  >
                    Normalize
                  </button>
                  <span className="text-[11px] text-[#7d889e]">
                    Peak: {peakDb === null ? '--' : peakDb === -Infinity ? 'silent' : `${peakDb.toFixed(1)} dBFS`}
                  </span>
                  <button
                    type="button"
                    className={btn}
                    disabled={disabled}
                    onClick={() => runOp('Reverse', { type: 'reverse' })}
                  >
                    Reverse
                  </button>
                  <label className={labelCls}>
                    <span>Fade curve</span>
                    <select
                      className={inputCls}
                      value={fadeCurve}
                      onChange={(e) => setFadeCurve(e.target.value as FadeCurve)}
                    >
                      <option value="linear">Linear</option>
                      <option value="exponential">Exponential</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    className={btn}
                    disabled={disabled}
                    onClick={() => runOp('Fade In', { type: 'fade', direction: 'in', curve: fadeCurve })}
                  >
                    Fade In
                  </button>
                  <button
                    type="button"
                    className={btn}
                    disabled={disabled}
                    onClick={() => runOp('Fade Out', { type: 'fade', direction: 'out', curve: fadeCurve })}
                  >
                    Fade Out
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2 border-t border-[#202636] pt-2">
                  <span className="text-xs font-bold uppercase tracking-wider">Time Stretch</span>
                  <label className={labelCls}>
                    <span>Mode</span>
                    <select
                      className={inputCls}
                      value={stretchMode}
                      onChange={(e) => setStretchMode(e.target.value as StretchMode)}
                    >
                      <option value="bpm">BPM</option>
                      <option value="beats">Beats</option>
                      <option value="ratio">Ratio</option>
                    </select>
                  </label>
                  {stretchMode === 'bpm' && (
                    <>
                      <NumField label="Original BPM" value={origBpm} onChange={setOrigBpm} min={20} max={400} step={0.1} />
                      <NumField label="New BPM" value={newBpm} onChange={setNewBpm} min={20} max={400} step={0.1} />
                    </>
                  )}
                  {stretchMode === 'beats' && (
                    <NumField
                      label={`Beats at ${projectBpm} BPM`}
                      value={beats}
                      onChange={setBeats}
                      min={0.25}
                      step={0.25}
                    />
                  )}
                  {stretchMode === 'ratio' && (
                    <NumField label="Ratio" value={ratio} onChange={setRatio} min={0.1} max={10} step={0.01} />
                  )}
                  <button
                    type="button"
                    className={btn}
                    disabled={disabled}
                    onClick={() => runOp('Stretch', { type: 'stretch', request: stretchRequest() })}
                  >
                    <ArrowDownToLine className="w-3 h-3" />
                    Apply Stretch
                  </button>
                </div>
                <p className="text-[11px] text-[#7d889e]">Recommended order: Trim → Stretch → Normalize → Reverse → Fade</p>
              </div>
            ) : (
              <div className={`${panel} flex flex-col gap-2`}>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex rounded overflow-hidden border border-[#2a3348]" role="group" aria-label="Chop mode">
                    {(
                      [
                        ['manual', 'Manual'],
                        ['threshold', 'Threshold'],
                        ['regions', 'Regions'],
                        ['bpm', 'BPM'],
                      ] as [ChopMode, string][]
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        aria-pressed={chopMode === m}
                        onClick={() => {
                          if (armedRef.current) stopAll();
                          setChopMode(m);
                        }}
                        className={`px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                          chopMode === m ? 'bg-sky-500/25 text-sky-200' : 'bg-[#141926] text-[#9aa5ba] hover:bg-[#1c2335]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={openModal}
                    className="ml-auto px-4 py-2 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer flex items-center gap-1"
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    New Program
                  </button>
                </div>

                {chopMode === 'manual' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      aria-pressed={armed}
                      className={`${btn} ${armed ? '!bg-rose-600 !border-rose-500' : ''}`}
                      onClick={toggleArm}
                    >
                      {armed ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
                      Tap chop {armed ? '(armed)' : ''}
                    </button>
                    <button
                      type="button"
                      disabled={!armed}
                      onClick={tapChopHandler}
                      className="px-8 py-3 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-30 disabled:cursor-not-allowed text-black text-sm font-extrabold cursor-pointer"
                    >
                      TAP
                    </button>
                    <button type="button" className={btn} onClick={clearSlices}>
                      Clear
                    </button>
                    <span className="text-[11px] text-[#7d889e]">
                      Arm, then tap TAP or a pad key during playback to drop markers.
                    </span>
                  </div>
                )}

                {chopMode === 'threshold' && (
                  <div className="flex flex-wrap items-center gap-3">
                    <label className={labelCls}>
                      <span>Threshold {threshold.toFixed(2)}</span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={threshold}
                        onChange={(e) => setThreshold(parseFloat(e.target.value))}
                      />
                    </label>
                    <label className={labelCls}>
                      <span>Min time {minTimeMs} ms</span>
                      <input
                        type="range"
                        min={10}
                        max={500}
                        step={5}
                        value={minTimeMs}
                        onChange={(e) => setMinTimeMs(parseInt(e.target.value, 10))}
                      />
                    </label>
                    <button type="button" className={btn} disabled={disabled} onClick={doChop}>
                      Chop
                    </button>
                  </div>
                )}

                {chopMode === 'regions' && (
                  <div className="flex flex-wrap items-center gap-2">
                    {[4, 8, 16, 32].map((n) => (
                      <button
                        key={n}
                        type="button"
                        aria-pressed={regionCount === n}
                        className={`${btn} ${regionCount === n ? '!border-sky-400 !text-sky-200' : ''}`}
                        onClick={() => setRegionCount(n)}
                      >
                        {n}
                      </button>
                    ))}
                    <NumField
                      label="Regions"
                      value={regionCount}
                      onChange={(v) => setRegionCount(Number.isFinite(v) ? Math.max(1, Math.min(64, Math.round(v))) : 1)}
                      min={1}
                      max={64}
                    />
                    <button type="button" className={btn} disabled={disabled} onClick={doChop}>
                      Chop
                    </button>
                  </div>
                )}

                {chopMode === 'bpm' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <NumField
                      label="Bars"
                      value={bars}
                      onChange={(v) => setBars(Number.isFinite(v) ? Math.max(1, Math.min(16, Math.round(v))) : 1)}
                      min={1}
                      max={16}
                    />
                    <NumField
                      label="Beats/bar"
                      value={beatsPerBar}
                      onChange={(v) => setBeatsPerBar(Number.isFinite(v) ? Math.max(1, Math.min(16, Math.round(v))) : 4)}
                      min={1}
                      max={16}
                    />
                    <label className={labelCls}>
                      <span>Division</span>
                      <select
                        className={inputCls}
                        value={division}
                        onChange={(e) => setDivision(parseInt(e.target.value, 10) as 4 | 8 | 16 | 32)}
                      >
                        <option value={4}>1/4</option>
                        <option value={8}>1/8</option>
                        <option value={16}>1/16</option>
                        <option value={32}>1/32</option>
                      </select>
                    </label>
                    <span className="text-[11px] text-[#9aa5ba]">= {bpmSliceCount} slices</span>
                    <button type="button" className={btn} disabled={disabled} onClick={doChop}>
                      Chop
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 border-t border-[#202636] pt-2">
                  <label className={labelCls}>
                    <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} />
                    <span>Zero-cross snap</span>
                  </label>
                  {snap && (
                    <button
                      type="button"
                      className={btn}
                      onClick={() =>
                        setSlices(sample.id, snapAllToZeroCrossings(sample.channels, slices))
                      }
                    >
                      Snap all
                    </button>
                  )}
                  <span className="text-xs text-[#9aa5ba]">{slices.length} slices</span>
                  {slices[sel] && (
                    <span className="text-[11px] text-[#9aa5ba] tabular-nums">
                      #{sel + 1}: {(slices[sel].startFrame / sr).toFixed(3)}s – {(slices[sel].endFrame / sr).toFixed(3)}s
                    </span>
                  )}
                  <button
                    type="button"
                    className={btn}
                    disabled={sel < 1}
                    onClick={() => {
                      setSlices(sample.id, removeBoundary(slices, sel));
                      setSelectedSlice(Math.max(0, sel - 1));
                    }}
                  >
                    <X className="w-3 h-3" />
                    Delete marker
                  </button>
                </div>
                <div className="flex flex-wrap gap-1" role="list" aria-label="Slices">
                  {slices.map((s, i) => (
                    <button
                      key={s.id}
                      type="button"
                      role="listitem"
                      onClick={() => {
                        setSelectedSlice(i);
                        auditionSlice(i);
                      }}
                      className={`w-8 h-7 rounded border text-xs font-bold cursor-pointer ${
                        i === sel
                          ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                          : 'border-[#2a3348] bg-[#141926] text-[#cbd5e1] hover:bg-[#1c2335]'
                      }`}
                    >
                      {i + 1}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 text-xs text-[#9aa5ba]">
              <label className="flex items-center gap-1">
                <span>Target bank</span>
                <select
                  aria-label="Target bank"
                  className={inputCls}
                  value={startBank}
                  onChange={(e) => setStartBank(e.target.value as 'A' | 'B' | 'C' | 'D')}
                >
                  {BANKS.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </label>
              {effectiveBank !== startBank && (
                <span className="text-amber-400" role="status">
                  → writes {effectiveBank} ({slices.length} slices need {Math.ceil(slices.length / 16)} banks)
                </span>
              )}
            </div>

            <ChopArrangeStrip
              sliceCount={slices.length}
              slots={entry.arrangement}
              length={entry.arrangeLength}
              selectedIndex={arrSel}
              playingIndex={arrIndex}
              isPlaying={arrPlaying}
              onChange={(slots) => updateEntry(sample.id, { arrangement: slots })}
              onLengthChange={(l: ArrangeLength) => {
                updateEntry(sample.id, { arrangeLength: l, arrangement: resizeArrangement(entry.arrangement, l) });
              }}
              onSelect={setArrSel}
              onAuditionSlice={auditionSlice}
              onTogglePlay={toggleArrPlay}
              onSendToSequencer={sendArrangement}
              onExportWav={exportWav}
              stepsPerSlot={entry.stepsPerSlot}
              onStepsPerSlotChange={(v) => updateEntry(sample.id, { stepsPerSlot: v })}
            />
          </>
        )}
      </section>

      {modalOpen && sample && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="chop-modal-title"
        >
          <div className="w-full max-w-md bg-[#0d1018] border border-[#202636] rounded-lg p-4 flex flex-col gap-3">
            <h2 id="chop-modal-title" className="text-sm font-bold">
              Convert or Assign Slices
            </h2>
            <label className={`${labelCls} flex-col !items-start`}>
              <span>Program name</span>
              <input
                className={`${inputCls} w-full`}
                value={progName}
                onChange={(e) => setProgName(e.target.value)}
              />
            </label>
            <label className={labelCls}>
              <span>Start bank</span>
              <select
                className={inputCls}
                value={startBank}
                onChange={(e) => setStartBank(e.target.value as 'A' | 'B' | 'C' | 'D')}
              >
                {BANKS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-xs text-[#9aa5ba]">
              {padCount} slice{padCount === 1 ? '' : 's'} → pads {padLabel(bankIdx * 16)}–{padLabel(Math.max(bankIdx * 16, lastPad))}
              {slices.length > padCount && ` (${slices.length - padCount} extra slices won't fit)`}
            </p>
            <p className="text-xs text-amber-300 flex items-start gap-1">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
              This replaces existing pads in bank{lastBank > bankIdx ? 's' : ''} {startBank}
              {lastBank > bankIdx ? `–${BANKS[lastBank]}` : ''}.
            </p>
            <div className="flex gap-3">
              <NumField label="Attack (ms)" value={attackMs} onChange={setAttackMs} min={0} max={1000} step={1} />
              <NumField label="Release (ms)" value={releaseMs} onChange={setReleaseMs} min={0} max={5000} step={1} />
            </div>
            <label className={labelCls}>
              <span>Choke group</span>
              <select
                className={inputCls}
                aria-label="Choke group"
                value={chokeGroup}
                onChange={(e) => setChokeGroup(Number(e.target.value))}
              >
                <option value={0}>Off</option>
                <option value={1}>CHK1</option>
                <option value={2}>CHK2</option>
                <option value={3}>CHK3</option>
                <option value={4}>CHK4</option>
              </select>
            </label>
            {(sample.trimStartFrame > 0 || sample.trimEndFrame < sample.totalFrames) && (
              <label className={labelCls}>
                <input type="checkbox" checked={autoCrop} onChange={(e) => setAutoCrop(e.target.checked)} />
                <span>Auto-crop to trim region</span>
              </label>
            )}
            <label className={labelCls}>
              <input type="checkbox" checked={assign} onChange={(e) => setAssign(e.target.checked)} />
              <span>Assign to a sequencer track</span>
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" className={btn} onClick={() => setModalOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                onClick={doIt}
                className="px-4 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
              >
                Do It
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

function undo(e: PoolEntry): number {
  return e.undo.length;
}

function currentEntry(): PoolEntry | undefined {
  const st = getChopState();
  return st.pool.find((e) => e.sample.id === st.selectedId);
}
