import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Dices,
  Download,
  FolderOpen,
  Layers,
  Lock,
  Music,
  Play,
  Plus,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Unlock,
  Upload,
  Volume2,
} from 'lucide-react';
import { mpcAudio } from '../engine/audioEngine';
import {
  CRTE_FAMILY_META,
  DEFAULT_CIRCLE_A,
  DEFAULT_CIRCLE_B,
  analyzeGranularSample,
  buildStarterGranularPool,
  computeCircleWeights,
  encodePcm16Wav,
  layoutSonicMap,
  summarizePool,
  type CrteCircle,
  type CrtePoolBucket,
  type CrteSampleNode,
} from '../engine/granular/crteEngine';
import { crteSynth } from '../engine/granular/crteSynth';
import type { NoteEvent } from '../engine/harmony/types';
import { createDefaultPatch, rollCrtePatch } from '../engine/granular/dice';
import {
  GRAINS_BOUNDS,
  PLAY_MODE_META,
  SYNTH_BOUNDS,
  type CrtePatch,
  type EngineLocks,
  type GrainsParams,
  type PlayMode,
  type SynthParams,
} from '../engine/granular/types';
import { CrteParamSlider } from './CrteParamSlider';
import { PluginRackPanel } from './PluginRackPanel';

export interface CrtePadSource {
  id: string;
  name: string;
}

export interface CrtePadControls {
  bpm: number;
  targetPadLabel: string;
  samplerPads: CrtePadSource[];
  onBounceToPad: (buffer: AudioBuffer, bars: number, label: string, padId: string, sourceBpm: number) => void;
}

export interface CrteControls {
  prepare: () => void;
  stop: () => void;
}

interface CrteGranularScreenProps extends CrtePadControls {
  visible: boolean;
  controlsRef: React.Ref<CrteControls>;
  harmony: { notes: NoteEvent[]; beats: number; bpm: number; playing: boolean };
  onStopHarmony: () => void;
  ensureAudioReady: () => boolean | void;
  onNotify: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

const WHITE_KEYS = [
  { midi: 48, label: 'C3' },
  { midi: 50, label: 'D3' },
  { midi: 52, label: 'E3' },
  { midi: 53, label: 'F3' },
  { midi: 55, label: 'G3' },
  { midi: 57, label: 'A3' },
  { midi: 59, label: 'B3' },
  { midi: 60, label: 'C4' },
];

const BLACK_KEYS = [
  { midi: 49, label: 'C#', leftPct: 9.2 },
  { midi: 51, label: 'D#', leftPct: 21.7 },
  { midi: 54, label: 'F#', leftPct: 46.7 },
  { midi: 56, label: 'G#', leftPct: 59.2 },
  { midi: 58, label: 'A#', leftPct: 71.7 },
];

const QUICK_CHORDS: { id: string; label: string; midis: number[] }[] = [
  { id: 'am9', label: 'Am9', midis: [57, 60, 64, 67, 71] },
  { id: 'fmaj7', label: 'Fmaj7', midis: [53, 57, 60, 64] },
  { id: 'cmaj9', label: 'Cmaj9', midis: [48, 52, 55, 59, 62] },
  { id: 'g7sus4', label: 'G7sus4', midis: [55, 60, 62, 65] },
];

const PLAY_MODES: readonly PlayMode[] = ['swarm', 'walk', 'chop', 'drift'];

const GRAIN_FIELDS: { key: keyof GrainsParams; label: string; integer?: boolean }[] = [
  { key: 'size', label: 'Grain Size' },
  { key: 'density', label: 'Density' },
  { key: 'position', label: 'Position' },
  { key: 'spread', label: 'Spread' },
  { key: 'pitch', label: 'Pitch', integer: true },
  { key: 'cutoff', label: 'Cutoff' },
];

const SYNTH_FIELDS: { key: keyof SynthParams; label: string }[] = [
  { key: 'detune', label: 'Detune' },
  { key: 'subLevel', label: 'Sub Level' },
  { key: 'attack', label: 'Attack' },
  { key: 'release', label: 'Release' },
  { key: 'cutoff', label: 'Cutoff' },
  { key: 'drive', label: 'Drive' },
];

const AUDIO_FILE_RE = /\.(wav|mp3|ogg|flac|m4a|aif|aiff)$/i;
const MAX_IMPORT_FILES = 64;

function mixToMono(buffer: AudioBuffer): Float32Array {
  if (buffer.numberOfChannels === 1) {
    return buffer.getChannelData(0).slice();
  }
  const len = buffer.length;
  const out = new Float32Array(len);
  const chCount = buffer.numberOfChannels;
  for (let ch = 0; ch < chCount; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < len; i++) out[i] += data[i];
  }
  const inv = 1 / chCount;
  for (let i = 0; i < len; i++) out[i] *= inv;
  return out;
}

function clamp01(v: number): number {
  return Math.min(0.95, Math.max(0.05, v));
}

export const CrteGranularScreen: React.FC<CrteGranularScreenProps> = ({
  visible,
  controlsRef,
  harmony,
  onStopHarmony,
  bpm,
  targetPadLabel,
  samplerPads,
  ensureAudioReady,
  onNotify,
  onBounceToPad,
}) => {
  const [workspaceView, setWorkspaceView] = useState<'crte' | 'rack'>('crte');
  const [nodes, setNodes] = useState<CrteSampleNode[]>([]);
  const [circleA, setCircleA] = useState<CrteCircle>(DEFAULT_CIRCLE_A);
  const [circleB, setCircleB] = useState<CrteCircle>(DEFAULT_CIRCLE_B);
  const [patch, setPatch] = useState<CrtePatch>(createDefaultPatch);
  const [locks, setLocks] = useState<EngineLocks>({ grains: false, synth: false, map: false });
  const [engineTab, setEngineTab] = useState<'grains' | 'synth'>('grains');
  const [cursor, setCursor] = useState<{ x: number; y: number }>({
    x: DEFAULT_CIRCLE_A.x,
    y: DEFAULT_CIRCLE_A.y,
  });
  const [activeCellId, setActiveCellId] = useState<string | null>(null);
  const [heldMidis, setHeldMidis] = useState<number[]>([]);
  const [holdLatch, setHoldLatch] = useState(true);
  const [bounceBars, setBounceBars] = useState<2 | 4 | 'progression'>('progression');
  const mounted = useRef(false);
  const [isBouncing, setIsBouncing] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [poolTab, setPoolTab] = useState<CrtePoolBucket>('tonal');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [flashedIds, setFlashedIds] = useState<Record<string, 'A' | 'B'>>({});
  const [dragState, setDragState] = useState<
    null | { kind: 'circle'; circle: 'A' | 'B'; mode: 'move' | 'resize' } | { kind: 'cursor' }
  >(null);

  const mapRef = useRef<HTMLDivElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const flashTimersRef = useRef<Map<string, number>>(new Map());
  const autoLoadedRef = useRef(false);

  const summary = useMemo(() => summarizePool(nodes), [nodes]);
  const weightResult = useMemo(
    () => computeCircleWeights(nodes, circleA, circleB),
    [nodes, circleA, circleB],
  );
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const tonalNodes = useMemo(() => nodes.filter((n) => n.bucket === 'tonal'), [nodes]);
  const activeCell = activeCellId ? nodeById.get(activeCellId) ?? null : null;

  const attachSynth = useCallback(() => {
    ensureAudioReady();
    const ctx = mpcAudio.ctx;
    if (!ctx) return null;
    const dest = mpcAudio.getSubmixBus('sub1') ?? ctx.destination;
    crteSynth.attach(ctx, dest);
    return ctx;
  }, [ensureAudioReady]);

  // Keep dual-engine synth runtime parameters synchronized
  useEffect(() => {
    crteSynth.updateState({ nodes, circleA, circleB, patch });
    setActiveCellId(crteSynth.getActiveCellId());
  }, [nodes, circleA, circleB, patch]);

  // Grain flash + 2D playhead movement callbacks
  useEffect(() => {
    crteSynth.setOnGrainSpawn((sampleId, circle) => {
      setFlashedIds((prev) => ({ ...prev, [sampleId]: circle }));
      const prevTimer = flashTimersRef.current.get(sampleId);
      if (prevTimer) window.clearTimeout(prevTimer);
      const tid = window.setTimeout(() => {
        flashTimersRef.current.delete(sampleId);
        setFlashedIds((prev) => {
          if (!(sampleId in prev)) return prev;
          const next = { ...prev };
          delete next[sampleId];
          return next;
        });
      }, 150);
      flashTimersRef.current.set(sampleId, tid);
    });
    crteSynth.setOnPlayheadMove((x, y, cellId) => {
      setCursor({ x, y });
      setActiveCellId(cellId);
    });
    mounted.current = true;
    return () => {
      mounted.current = false;
      crteSynth.setOnGrainSpawn(undefined);
      crteSynth.setOnPlayheadMove(undefined);
      for (const tid of flashTimersRef.current.values()) window.clearTimeout(tid);
      flashTimersRef.current.clear();
      crteSynth.stopAll();
      crteSynth.clearBuffers();
    };
  }, []);

  const loadStarterPool = useCallback(
    (quiet = false) => {
      const ctx = mpcAudio.ctx;
      const sampleRate = ctx?.sampleRate ?? 44100;
      const starter = buildStarterGranularPool(sampleRate);
      const nextNodes: CrteSampleNode[] = [];
      for (const item of starter) {
        const analysis = analyzeGranularSample(item.samples, item.sampleRate, item.id, item.name);
        nextNodes.push(analysis);
        if (ctx) {
          const buf = ctx.createBuffer(1, item.samples.length, item.sampleRate);
          buf.copyToChannel(new Float32Array(item.samples), 0);
          crteSynth.setBuffer(item.id, buf);
        }
      }
      const mapped = layoutSonicMap(nextNodes);
      setNodes(mapped);
      const firstTonal = mapped.find((n) => n.bucket === 'tonal');
      if (firstTonal) {
        crteSynth.setCursor(firstTonal.x, firstTonal.y);
      }
      if (!quiet) {
        const sum = summarizePool(mapped);
        onNotify(
          `Loaded Starter Pool: ${sum.tonalCount} tonal_pool + ${sum.drumsNoiseCount} drums_noise.`,
          'success',
        );
      }
    },
    [onNotify],
  );

  // Hydrate AudioBuffers + PeriodicWaves for starter pool when AudioContext becomes ready
  const ensureStarterBuffers = useCallback(() => {
    const ctx = attachSynth();
    if (!ctx) return;
    const starter = buildStarterGranularPool(ctx.sampleRate);
    for (const item of starter) {
      if (nodes.some((n) => n.id === item.id) && !crteSynth.getBuffer(item.id)) {
        const buf = ctx.createBuffer(1, item.samples.length, item.sampleRate);
        buf.copyToChannel(new Float32Array(item.samples), 0);
        crteSynth.setBuffer(item.id, buf);
      }
    }
  }, [attachSynth, nodes]);

  useEffect(() => {
    if (autoLoadedRef.current) return;
    autoLoadedRef.current = true;
    loadStarterPool(true);
  }, [loadStarterPool]);

  const handleLoadSamplerPads = useCallback(() => {
    const ctx = attachSynth();
    if (!ctx) {
      onNotify('Click Enable Audio first to analyze Sampler pads.', 'info');
      return;
    }
    const added: CrteSampleNode[] = [];
    for (const pad of samplerPads) {
      const buf = mpcAudio.getPadBuffer(pad.id);
      if (!buf || buf.length < 256) continue;
      const mono = mixToMono(buf);
      const id = `pad:${pad.id}:${Date.now()}`;
      crteSynth.setBuffer(id, buf);
      added.push(analyzeGranularSample(mono, buf.sampleRate, id, `${pad.id} · ${pad.name}`));
    }
    if (added.length === 0) {
      onNotify('No loaded Sampler pad buffers found to analyze.', 'info');
      return;
    }
    setNodes((prev) => layoutSonicMap([...prev, ...added]));
    const sum = summarizePool(added);
    onNotify(
      `Analyzed ${added.length} Sampler pads: ${sum.tonalCount} tonal + ${sum.drumsNoiseCount} drums/noise.`,
      'success',
    );
  }, [attachSynth, onNotify, samplerPads]);

  const handleImportFiles = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      const ctx = attachSynth();
      if (!ctx) {
        onNotify('Enable audio first before importing audio files.', 'info');
        return;
      }
      const files = Array.from(fileList)
        .filter((f) => AUDIO_FILE_RE.test(f.name) || f.type.startsWith('audio/'))
        .slice(0, MAX_IMPORT_FILES);
      if (files.length === 0) {
        onNotify('No supported audio files (.wav, .mp3, .ogg, .flac, .m4a) found.', 'error');
        return;
      }
      setIsImporting(true);
      try {
        const imported: CrteSampleNode[] = [];
        for (const file of files) {
          try {
            const arr = await file.arrayBuffer();
            const decoded = await ctx.decodeAudioData(arr.slice(0));
            const mono = mixToMono(decoded);
            const id = `file:${file.name}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`;
            crteSynth.setBuffer(id, decoded);
            const cleanName = file.name.replace(AUDIO_FILE_RE, '');
            imported.push(analyzeGranularSample(mono, decoded.sampleRate, id, cleanName));
          } catch {
            /* skip undecodable files silently while preserving the rest of the folder */
          }
        }
        if (imported.length === 0) {
          onNotify('Could not decode any audio files from the selection.', 'error');
          return;
        }
        setNodes((prev) => layoutSonicMap([...prev, ...imported]));
        const sum = summarizePool(imported);
        onNotify(
          `Imported ${imported.length} file${imported.length === 1 ? '' : 's'}: ${sum.tonalCount} tonal_pool, ${sum.drumsNoiseCount} drums_noise.`,
          'success',
        );
      } finally {
        setIsImporting(false);
      }
    },
    [attachSynth, onNotify],
  );

  const handleDice = () => {
    const next = rollCrtePatch(patch, locks);
    setPatch(next);
    if (!locks.map && tonalNodes.length > 0) {
      const pick = tonalNodes[Math.floor(Math.random() * tonalNodes.length)];
      crteSynth.setCursor(pick.x, pick.y);
      setCircleA((prev) => ({ ...prev, x: pick.x, y: pick.y }));
    }
    const lockedLabels = (['grains', 'synth', 'map'] as const).filter((k) => locks[k]);
    onNotify(
      lockedLabels.length > 0
        ? `Rolled CRTE patch (locked: ${lockedLabels.join(', ')}).`
        : `Rolled CRTE ${PLAY_MODE_META[next.mode].label} patch.`,
      'info',
    );
  };

  const toggleBucket = (id: string) => {
    setNodes((prev) =>
      layoutSonicMap(
        prev.map((n) => {
          if (n.id !== id) return n;
          const nextBucket: CrtePoolBucket = n.bucket === 'tonal' ? 'drums_noise' : 'tonal';
          return { ...n, bucket: nextBucket, manualOverride: true };
        }),
      ),
    );
  };

  const removeSample = (id: string) => {
    crteSynth.removeBuffer(id);
    setNodes((prev) => layoutSonicMap(prev.filter((n) => n.id !== id)));
  };

  const clearPool = () => {
    onStopHarmony();
    crteSynth.stopAll();
    crteSynth.clearBuffers();
    setHeldMidis([]);
    setNodes([]);
    setActiveCellId(null);
  };

  const audition = (id: string) => {
    ensureStarterBuffers();
    crteSynth.auditionSample(id);
    const node = nodeById.get(id);
    if (node && node.bucket === 'tonal') {
      crteSynth.setCursor(node.x, node.y);
    }
  };

  const toggleKey = (midi: number) => {
    if (harmony.playing) onStopHarmony();
    if (bounceBars === 'progression') setBounceBars(2);
    ensureStarterBuffers();
    if (holdLatch) {
      setHeldMidis((prev) => {
        const next = prev.includes(midi) ? prev.filter((m) => m !== midi) : [...prev, midi];
        crteSynth.setHeldNotes(next);
        return next;
      });
    } else {
      crteSynth.noteOn(midi);
      setHeldMidis([midi]);
    }
  };

  const releaseKey = (midi: number) => {
    if (holdLatch) return;
    crteSynth.noteOff(midi);
    setHeldMidis((prev) => prev.filter((m) => m !== midi));
  };

  const applyQuickChord = (midis: number[]) => {
    if (harmony.playing) onStopHarmony();
    if (bounceBars === 'progression') setBounceBars(2);
    ensureStarterBuffers();
    const same =
      heldMidis.length === midis.length && midis.every((m) => heldMidis.includes(m));
    if (same) {
      crteSynth.stopAll();
      setHeldMidis([]);
      return;
    }
    setHoldLatch(true);
    setHeldMidis(midis);
    crteSynth.setHeldNotes(midis);
  };

  const stopAll = useCallback(() => {
    crteSynth.stopAll();
    setHeldMidis((previous) => previous.length ? [] : previous);
  }, []);

  React.useImperativeHandle(controlsRef, () => ({
    prepare() {
      stopAll();
      ensureStarterBuffers();
      setBounceBars('progression');
    },
    stop: stopAll,
  }), [ensureStarterBuffers, stopAll]);

  const renderSource = heldMidis.length === 0 ? 'progression' : bounceBars;
  const renderProgression = renderSource === 'progression';
  const renderBars = renderProgression ? harmony.beats / 4 : renderSource;
  const renderBpm = renderProgression ? harmony.bpm : bpm;
  const canRender = !isBouncing && tonalNodes.length > 0 &&
    (renderProgression ? harmony.notes.length > 0 : heldMidis.length > 0);
  const renderOptions = {
    bpm: renderBpm,
    bars: renderBars,
    heldMidis,
    progression: renderProgression ? harmony.notes : undefined,
  };

  const handleBounceToPad = async () => {
    ensureStarterBuffers();
    const ctx = mpcAudio.ctx;
    if (!ctx) {
      onNotify('Click Enable Audio before bouncing a texture.', 'info');
      return;
    }
    setIsBouncing(true);
    try {
      const rendered = await crteSynth.renderOfflineTexture({
        ...renderOptions,
        sampleRate: ctx.sampleRate,
      });
      if (!rendered) {
        onNotify('No tonal samples loaded to bounce.', 'error');
        return;
      }
      if (mounted.current) onBounceToPad(rendered, renderBars, `CRTE ${renderBars}B`, targetPadLabel, renderBpm);
    } catch {
      onNotify('Could not render the CRTE audio. Try a shorter progression.', 'error');
    } finally {
      setIsBouncing(false);
    }
  };

  const handleDownloadWav = async () => {
    ensureStarterBuffers();
    setIsBouncing(true);
    try {
      const rendered = await crteSynth.renderOfflineTexture({
        ...renderOptions,
        sampleRate: 44100,
      });
      if (!rendered) {
        onNotify('No tonal samples loaded to export.', 'error');
        return;
      }
      const ch0 = rendered.getChannelData(0);
      const ch1 = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : ch0;
      const wavBytes = encodePcm16Wav([ch0, ch1], rendered.sampleRate);
      const url = URL.createObjectURL(new Blob([wavBytes as BlobPart], { type: 'audio/wav' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `crte_${patch.mode}_${Math.round(renderBpm)}bpm_${renderBars}bar.wav`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      onNotify(`Exported ${renderBars}-bar CRTE dual-engine WAV.`, 'success');
    } catch {
      onNotify('Could not export the CRTE WAV. Try a shorter progression.', 'error');
    } finally {
      setIsBouncing(false);
    }
  };

  const updatePointerOnMap = (clientX: number, clientY: number) => {
    if (!mapRef.current) return null;
    const rect = mapRef.current.getBoundingClientRect();
    return {
      x: clamp01((clientX - rect.left) / Math.max(1, rect.width)),
      y: clamp01((clientY - rect.top) / Math.max(1, rect.height)),
    };
  };

  const handleMapPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const pt = updatePointerOnMap(e.clientX, e.clientY);
    if (!pt) return;
    crteSynth.setCursor(pt.x, pt.y);
    setDragState({ kind: 'cursor' });
  };

  const handleMapPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragState) return;
    const pt = updatePointerOnMap(e.clientX, e.clientY);
    if (!pt) return;
    if (dragState.kind === 'cursor') {
      crteSynth.setCursor(pt.x, pt.y);
      return;
    }
    const setter = dragState.circle === 'A' ? setCircleA : setCircleB;
    if (dragState.mode === 'move') {
      setter((prev) => ({ ...prev, x: pt.x, y: pt.y }));
    } else {
      setter((prev) => ({
        ...prev,
        radius: Math.min(0.55, Math.max(0.06, Math.hypot(pt.x - prev.x, pt.y - prev.y))),
      }));
    }
  };

  const endDrag = () => setDragState(null);

  const hoveredNode = hoveredId ? nodeById.get(hoveredId) ?? null : null;
  const displayedPool = useMemo(
    () => nodes.filter((n) => n.bucket === poolTab),
    [nodes, poolTab],
  );

  const btnCls =
    'inline-flex items-center gap-1.5 rounded border border-[#222836] bg-[#141824] px-2.5 py-1 text-[11px] font-medium text-[#e8ecf4] hover:border-sky-400/70 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-45';
  const panelCls = 'rounded-lg border border-[#222836] bg-[#0e1118] p-3 flex flex-col gap-2.5 min-w-0';

  const grainsPct = Math.round((1 - patch.blend) * 100);
  const synthPct = Math.round(patch.blend * 100);

  if (!visible) return null;

  return (
    <div className="crte-workspace flex flex-col gap-3 text-[#e8ecf4]" data-testid="crte-granular-screen">
      {/* Header & Workspace Switcher */}
      <div className={panelCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-base font-semibold tracking-wide flex items-center gap-2">
              <Sparkles size={14} className="text-emerald-400" />
              <span>CRTE Granular + Wave-Field Synth</span>
            </h2>
            <p className="text-[11px] text-[#8e9ab0] mt-0.5">
              Drop audio on the map. Drag circles A and B to blend sources.
            </p>
          </div>
          <div className="inline-flex rounded-md border border-[#222836] bg-[#141824] p-0.5 shrink-0">
            <button
              type="button"
              data-testid="crte-view-dual"
              aria-pressed={workspaceView === 'crte'}
              onClick={() => setWorkspaceView('crte')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                workspaceView === 'crte'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-[#8e9ab0] hover:text-white'
              }`}
            >
              <Sparkles size={12} /> CRTE Dual-Engine
            </button>
            <button
              type="button"
              data-testid="crte-view-rack"
              aria-pressed={workspaceView === 'rack'}
              onClick={() => setWorkspaceView('rack')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                workspaceView === 'rack'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-[#8e9ab0] hover:text-white'
              }`}
            >
              <Sliders size={12} /> Plugin Rack
            </button>
          </div>
        </div>

        {workspaceView === 'crte' && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1b2230]">
            {/* Dice + Play Mode + Map Lock */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="crte-dice-btn"
                onClick={handleDice}
                className="inline-flex items-center gap-1.5 rounded bg-emerald-500 hover:bg-emerald-400 px-3 py-1 text-[11px] font-bold text-slate-950 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Dices size={13} /> Roll Dice
              </button>
              <div
                className="inline-flex rounded border border-[#222836] bg-[#141824] p-0.5"
                role="group"
                aria-label="CRTE Play Mode"
              >
                {PLAY_MODES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    data-testid={`crte-mode-${m}`}
                    aria-pressed={patch.mode === m}
                    title={PLAY_MODE_META[m].description}
                    onClick={() => setPatch((p) => ({ ...p, mode: m }))}
                    className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase cursor-pointer whitespace-nowrap ${
                      patch.mode === m
                        ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-500/50'
                        : 'text-[#8e9ab0] border border-transparent hover:text-white'
                    }`}
                  >
                    {PLAY_MODE_META[m].label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                data-testid="crte-lock-map"
                aria-pressed={locks.map}
                title="Lock Map Mode and playhead sample when rolling Dice"
                onClick={() => setLocks((l) => ({ ...l, map: !l.map }))}
                className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-mono cursor-pointer whitespace-nowrap ${
                  locks.map
                    ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                    : 'border-[#222836] bg-[#141824] text-[#8e9ab0] hover:text-white'
                }`}
              >
                {locks.map ? <Lock size={11} /> : <Unlock size={11} />}
                Map
              </button>
            </div>

            {/* Pool Import Actions */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="crte-load-folder-btn"
                onClick={() => folderInputRef.current?.click()}
                disabled={isImporting}
                className={btnCls}
              >
                <FolderOpen size={13} /> Load Folder
              </button>
              <input
                ref={folderInputRef}
                type="file"
                multiple
                webkitdirectory=""
                accept="audio/*"
                className="hidden"
                onChange={(e) => {
                  void handleImportFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                data-testid="crte-add-files-btn"
                onClick={() => fileInputRef.current?.click()}
                disabled={isImporting}
                className={btnCls}
              >
                <Upload size={13} /> Add Files
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a"
                className="hidden"
                onChange={(e) => {
                  void handleImportFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                data-testid="crte-load-pads-btn"
                onClick={handleLoadSamplerPads}
                className={btnCls}
              >
                <Layers size={13} /> Sampler Pads
              </button>
              <button
                type="button"
                data-testid="crte-load-starter-btn"
                onClick={() => {
                  attachSynth();
                  loadStarterPool(false);
                }}
                className={btnCls}
              >
                <Music size={13} /> Starter Pool
              </button>
              {nodes.length > 0 && (
                <button
                  type="button"
                  onClick={clearPool}
                  aria-label="Clear loaded pool"
                  title="Clear loaded pool"
                  className="inline-flex items-center rounded border border-[#222836] bg-[#141824] px-2 py-1 text-[11px] text-[#8e9ab0] hover:text-rose-300 hover:border-rose-500/50 cursor-pointer"
                >
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {workspaceView === 'rack' ? (
        <PluginRackPanel
          bpm={bpm}
          samplerPads={samplerPads}
          ensureAudioReady={ensureAudioReady}
          onNotify={onNotify}
        />
      ) : (
        /* Main Split: 2D Sonic Similarity Map + Dual-Engine Rack */
        <div className="crte-layout grid gap-3">
          {/* Left 7 cols: 2D Sonic Similarity Map + Blend + Chords + Keys */}
          <div className={panelCls}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-3 font-mono text-[10px]">
                <span className="text-emerald-300">
                  ● Playhead · {activeCell ? activeCell.name : '—'}
                </span>
                <span className="text-sky-300">
                  A · {weightResult.activeAIds.length}
                </span>
                <span className={circleB.enabled ? 'text-amber-300' : 'text-[#5b667c]'}>
                  B · {circleB.enabled ? weightResult.activeBIds.length : 'Off'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[10px] text-[#a7b3c9]">
                {Object.entries(CRTE_FAMILY_META)
                  .filter(([k]) => k !== 'perc')
                  .map(([key, meta]) => (
                    <span key={key} className="inline-flex items-center gap-1">
                      <span
                        className="inline-block w-2 h-2 rounded-full"
                        style={{ backgroundColor: meta.color }}
                      />
                      {meta.label}
                    </span>
                  ))}
              </div>
            </div>

            <div
              ref={mapRef}
              data-testid="crte-sonic-map"
              onPointerDown={handleMapPointerDown}
              onPointerMove={handleMapPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void handleImportFiles(e.dataTransfer.files);
              }}
              className="relative w-full aspect-[16/10] min-h-[260px] max-h-[440px] rounded-md border border-[#1e2636] bg-[#070a10] overflow-hidden select-none touch-none cursor-crosshair"
            >
              <div
                className="pointer-events-none absolute inset-0 opacity-30"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, #1b2434 1px, transparent 1px), linear-gradient(to bottom, #1b2434 1px, transparent 1px)',
                  backgroundSize: '12.5% 12.5%',
                }}
              />
              <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[9px] font-mono uppercase tracking-wider text-[#4b566b]">
                Dark / Low
              </span>
              <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[9px] font-mono uppercase tracking-wider text-[#4b566b]">
                Bright / Air
              </span>

              {/* Circle A Overlay */}
              {circleA.enabled && (
                <div
                  data-testid="crte-circle-a"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDragState({ kind: 'circle', circle: 'A', mode: 'move' });
                  }}
                  className="absolute rounded-full border-2 border-sky-400/80 bg-sky-400/10 cursor-grab active:cursor-grabbing"
                  style={{
                    left: `${circleA.x * 100}%`,
                    top: `${circleA.y * 100}%`,
                    width: `${circleA.radius * 2 * 100}%`,
                    height: `${circleA.radius * 2 * 100}%`,
                    transform: 'translate(-50%, -50%)',
                    boxShadow: '0 0 28px rgba(56,189,248,0.16) inset',
                  }}
                >
                  <span className="absolute -top-4 left-1/2 -translate-x-1/2 text-[9px] font-mono font-semibold text-sky-300 pointer-events-none">
                    A
                  </span>
                  <button
                    type="button"
                    aria-label="Resize Circle A"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setDragState({ kind: 'circle', circle: 'A', mode: 'resize' });
                    }}
                    className="absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 w-3.5 h-3.5 rounded-full bg-sky-400 border border-[#070a10] cursor-ew-resize"
                  />
                </div>
              )}

              {/* Circle B Overlay */}
              {circleB.enabled && (
                <div
                  data-testid="crte-circle-b"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDragState({ kind: 'circle', circle: 'B', mode: 'move' });
                  }}
                  className="absolute rounded-full border-2 border-amber-400/80 bg-amber-400/10 cursor-grab active:cursor-grabbing"
                  style={{
                    left: `${circleB.x * 100}%`,
                    top: `${circleB.y * 100}%`,
                    width: `${circleB.radius * 2 * 100}%`,
                    height: `${circleB.radius * 2 * 100}%`,
                    transform: 'translate(-50%, -50%)',
                    boxShadow: '0 0 28px rgba(245,158,11,0.16) inset',
                  }}
                >
                  <span className="absolute -top-4 left-1/2 -translate-x-1/2 text-[9px] font-mono font-semibold text-amber-300 pointer-events-none">
                    B
                  </span>
                  <button
                    type="button"
                    aria-label="Resize Circle B"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setDragState({ kind: 'circle', circle: 'B', mode: 'resize' });
                    }}
                    className="absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 w-3.5 h-3.5 rounded-full bg-amber-400 border border-[#070a10] cursor-ew-resize"
                  />
                </div>
              )}

              {/* Live 2D Playhead Halo (Swarm / Walk / Chop / Drift) */}
              <div
                data-testid="crte-playhead"
                className="pointer-events-none absolute w-10 h-10 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-emerald-400/90"
                style={{
                  left: `${cursor.x * 100}%`,
                  top: `${cursor.y * 100}%`,
                  boxShadow: '0 0 18px rgba(52,211,153,0.45)',
                }}
              >
                <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-emerald-300" />
              </div>

              {/* Tonal Sample Nodes */}
              {tonalNodes.map((node) => {
                const wEntry = weightResult.combined.find((c) => c.id === node.id);
                const activeWeight = wEntry?.total ?? 0;
                const isActive = activeWeight > 0.02;
                const isWaveSource = activeCellId === node.id;
                const flash = flashedIds[node.id];
                const color = CRTE_FAMILY_META[node.family].color;
                const size = isWaveSource ? 16 : isActive ? 14 + Math.min(8, activeWeight * 8) : 11;
                return (
                  <button
                    key={node.id}
                    type="button"
                    data-testid={`crte-node-${node.id}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onPointerEnter={() => setHoveredId(node.id)}
                    onPointerLeave={() => setHoveredId((prev) => (prev === node.id ? null : prev))}
                    onClick={(e) => {
                      e.stopPropagation();
                      audition(node.id);
                    }}
                    aria-label={`Audition ${node.name} (${node.noteName})`}
                    title={`${node.name} · ${node.noteName} (${Math.round(node.pitchConfidence * 100)}%)`}
                    className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 transition-transform cursor-pointer focus:outline-none"
                    style={{
                      left: `${node.x * 100}%`,
                      top: `${node.y * 100}%`,
                      width: `${size}px`,
                      height: `${size}px`,
                      backgroundColor: flash ? '#ffffff' : color,
                      borderColor: isWaveSource
                        ? '#ffffff'
                        : flash
                          ? flash === 'B'
                            ? '#f59e0b'
                            : '#38bdf8'
                          : isActive
                            ? '#e2e8f0'
                            : '#0b0d12',
                      opacity: isActive || isWaveSource ? 1 : 0.7,
                      boxShadow: isActive || isWaveSource ? `0 0 ${flash ? 18 : 10}px ${color}` : 'none',
                    }}
                  />
                );
              })}

              {/* Node Labels */}
              {tonalNodes.length <= 24 &&
                tonalNodes.map((node) => {
                  const alignCls =
                    node.x < 0.2 ? 'translate-x-0' : node.x > 0.8 ? '-translate-x-full' : '-translate-x-1/2';
                  return (
                    <span
                      key={`${node.id}-lbl`}
                      className={`pointer-events-none absolute ${alignCls} text-[9px] font-mono text-[#cbd5e1]/90 whitespace-nowrap drop-shadow`}
                      style={{
                        left: `${node.x * 100}%`,
                        top: `calc(${node.y * 100}% + ${node.y > 0.84 ? -18 : 10}px)`,
                      }}
                    >
                      {node.name.length > 16 ? `${node.name.slice(0, 15)}…` : node.name}
                      <span className="text-[#6d7a94] ml-1">{node.noteName}</span>
                    </span>
                  );
                })}

              {tonalNodes.length === 0 && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs text-[#6d7a94]">
                  <Music size={22} className="opacity-50" />
                  <span>Drop audio files or click Load Folder / Starter Pool</span>
                </div>
              )}

              {hoveredNode && (
                <div className="pointer-events-none absolute bottom-2 left-2 rounded border border-[#2a3448] bg-[#0b0e15]/95 px-2.5 py-1 text-[10px] font-mono flex items-center gap-2">
                  <span className="text-[#e8ecf4] font-semibold">{hoveredNode.name}</span>
                  <span className="text-sky-300">{hoveredNode.noteName}</span>
                  <span className="text-[#8e9ab0]">
                    {Math.round(hoveredNode.pitchConfidence * 100)}% pitch ·{' '}
                    {hoveredNode.durationSec.toFixed(2)}s
                  </span>
                </div>
              )}
            </div>

            {/* Equal-Power GRAINS <-> SYNTH Crossfader */}
            <div className="rounded-md border border-[#1f2636] bg-[#0b0e15] px-3 py-2 flex flex-col gap-1">
              <div className="flex items-center justify-between text-[10px] font-mono">
                <span className="text-sky-300 font-semibold">GRAINS ({grainsPct}%)</span>
                <span className="text-[#7b879e] uppercase tracking-wider">Equal-Power Blend</span>
                <span className="text-emerald-300 font-semibold">SYNTH ({synthPct}%)</span>
              </div>
              <input
                type="range"
                aria-label="Grains to Synth blend"
                data-testid="crte-blend-slider"
                min={0}
                max={1}
                step={0.01}
                value={patch.blend}
                onChange={(e) => setPatch((p) => ({ ...p, blend: Number(e.target.value) }))}
                className="w-full accent-emerald-400 cursor-pointer"
              />
            </div>

            {/* Chords + Hold + Bounce */}
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="crte-hold-toggle"
                    aria-pressed={holdLatch}
                    onClick={() => {
                      setHoldLatch((h) => {
                        if (h) stopAll();
                        return !h;
                      });
                    }}
                    className={`rounded border px-2 py-0.5 text-[10px] font-mono cursor-pointer ${
                      holdLatch
                        ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                        : 'border-[#222836] bg-[#141824] text-[#8e9ab0]'
                    }`}
                  >
                    Hold: {holdLatch ? 'ON' : 'OFF'}
                  </button>
                  {QUICK_CHORDS.map((ch) => {
                    const active =
                      heldMidis.length === ch.midis.length &&
                      ch.midis.every((m) => heldMidis.includes(m));
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        data-testid={`crte-chord-${ch.id}`}
                        aria-pressed={active}
                        onClick={() => applyQuickChord(ch.midis)}
                        className={`rounded border px-2.5 py-0.5 text-[10px] font-mono cursor-pointer ${
                          active
                            ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                            : 'border-[#222836] bg-[#141824] text-[#cbd5e1] hover:border-emerald-400'
                        }`}
                      >
                        {active ? (
                          <Square size={9} className="inline mr-1" />
                        ) : (
                          <Play size={9} className="inline mr-1" />
                        )}
                        {ch.label}
                      </button>
                    );
                  })}
                  {heldMidis.length > 0 && (
                    <button
                      type="button"
                      onClick={stopAll}
                      className="rounded border border-rose-500/50 bg-rose-500/15 px-2 py-0.5 text-[10px] font-mono text-rose-200 cursor-pointer"
                    >
                      Stop
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-[#263247] w-full pt-2">
                  <span className="text-[11px] text-slate-300">CRTE only · {renderBars} bars · {renderBpm} BPM</span>
                  <div className="inline-flex rounded overflow-hidden border border-[#334155]" role="group" aria-label="Render source">
                    {(['progression', 2, 4] as const).map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setBounceBars(b)}
                        aria-pressed={renderSource === b}
                        disabled={b !== 'progression' && heldMidis.length === 0}
                        className={`px-1.5 py-0.5 text-[10px] font-mono cursor-pointer ${
                          renderSource === b
                            ? 'bg-amber-500/25 text-amber-200'
                            : 'bg-[#141824] text-[#7b879e]'
                        }`}
                      >
                        {b === 'progression' ? 'Progression' : `Held · ${b} bars`}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    data-testid="crte-bounce-pad-btn"
                    disabled={!canRender}
                    onClick={() => void handleBounceToPad()}
                    className={btnCls}
                    title={`Replace ${targetPadLabel} with ${renderBars} bars of CRTE chords at ${renderBpm} BPM`}
                  >
                    <Plus size={12} /> Bounce → {targetPadLabel}
                  </button>
                  <button
                    type="button"
                    disabled={!canRender}
                    onClick={() => void handleDownloadWav()}
                    className={btnCls}
                    title="Download rendered dual-engine texture as PCM16 WAV"
                  >
                    <Download size={12} /> {isBouncing ? 'Rendering…' : 'WAV'}
                  </button>
                </div>
              </div>

              {/* 1-Octave Keybed */}
              <div className="relative h-14 flex rounded overflow-hidden border border-[#222836]">
                {WHITE_KEYS.map((k) => {
                  const pressed = heldMidis.includes(k.midi);
                  return (
                    <button
                      key={k.midi}
                      type="button"
                      aria-label={`Play ${k.label}`}
                      aria-pressed={pressed}
                      onPointerDown={() => toggleKey(k.midi)}
                      onPointerUp={() => releaseKey(k.midi)}
                      onPointerLeave={() => {
                        if (!holdLatch) releaseKey(k.midi);
                      }}
                      className={`flex-1 border-r last:border-r-0 border-[#1b2230] flex items-end justify-center pb-1 text-[9px] font-mono cursor-pointer transition-colors ${
                        pressed
                          ? 'bg-emerald-400 text-[#070a10] font-bold'
                          : 'bg-[#d8dee9] text-[#1e2433] hover:bg-white'
                      }`}
                    >
                      {k.label}
                    </button>
                  );
                })}
                {BLACK_KEYS.map((k) => {
                  const pressed = heldMidis.includes(k.midi);
                  return (
                    <button
                      key={k.midi}
                      type="button"
                      aria-label={`Play ${k.label}`}
                      aria-pressed={pressed}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        toggleKey(k.midi);
                      }}
                      onPointerUp={(e) => {
                        e.stopPropagation();
                        releaseKey(k.midi);
                      }}
                      style={{ left: `${k.leftPct}%`, width: '6.5%' }}
                      className={`absolute top-0 h-8 rounded-b border border-[#070a10] text-[8px] font-mono cursor-pointer z-10 ${
                        pressed
                          ? 'bg-amber-400 text-[#070a10] font-bold'
                          : 'bg-[#111520] text-[#7b879e] hover:bg-[#1e2638]'
                      }`}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right 5 cols: Dual-Engine Tabs (Grains / Synth) + Morph Circles + Pool Split */}
          <div className="flex flex-col gap-3 min-w-0">
            {/* GRAINS / SYNTH Parameter Rack with Independent Locks & Green Safe Ranges */}
            <div className={panelCls}>
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex rounded border border-[#222836] bg-[#141824] p-0.5">
                  <button
                    type="button"
                    data-testid="crte-engine-tab-grains"
                    aria-pressed={engineTab === 'grains'}
                    onClick={() => setEngineTab('grains')}
                    className={`px-3 py-1 rounded text-[11px] font-semibold uppercase tracking-wide cursor-pointer ${
                      engineTab === 'grains'
                        ? 'bg-sky-400 text-slate-950'
                        : 'text-[#8e9ab0] hover:text-white'
                    }`}
                  >
                    Grains
                  </button>
                  <button
                    type="button"
                    data-testid="crte-engine-tab-synth"
                    aria-pressed={engineTab === 'synth'}
                    onClick={() => setEngineTab('synth')}
                    className={`px-3 py-1 rounded text-[11px] font-semibold uppercase tracking-wide cursor-pointer ${
                      engineTab === 'synth'
                        ? 'bg-emerald-400 text-slate-950'
                        : 'text-[#8e9ab0] hover:text-white'
                    }`}
                  >
                    Synth
                  </button>
                </div>

                <button
                  type="button"
                  data-testid={`crte-lock-${engineTab}`}
                  aria-pressed={locks[engineTab]}
                  onClick={() => setLocks((l) => ({ ...l, [engineTab]: !l[engineTab] }))}
                  className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-[10px] font-mono cursor-pointer whitespace-nowrap ${
                    locks[engineTab]
                      ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                      : 'border-[#222836] bg-[#141824] text-[#8e9ab0] hover:text-white'
                  }`}
                >
                  {locks[engineTab] ? <Lock size={11} /> : <Unlock size={11} />}
                  {locks[engineTab]
                    ? `${engineTab.toUpperCase()} LOCKED`
                    : `Lock ${engineTab === 'grains' ? 'Grains' : 'Synth'}`}
                </button>
              </div>

              {engineTab === 'synth' && (
                <div className="text-[10px] font-mono text-emerald-300/90 flex items-center justify-between gap-2 border-b border-[#1b2230] pb-1.5 whitespace-nowrap">
                  <span>PeriodicWave (32h)</span>
                  <span className="truncate max-w-[190px] text-[#cbd5e1]">
                    {activeCell ? activeCell.name : 'Saw/Tri fallback'}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-2">
                {engineTab === 'grains'
                  ? GRAIN_FIELDS.map((f) => (
                      <CrteParamSlider
                        key={f.key}
                        label={f.label}
                        value={patch.grains[f.key]}
                        bound={GRAINS_BOUNDS[f.key]}
                        integer={f.integer}
                        accent="sky"
                        testId={`crte-grains-${f.key}`}
                        onChange={(v) =>
                          setPatch((p) => ({ ...p, grains: { ...p.grains, [f.key]: v } }))
                        }
                      />
                    ))
                  : SYNTH_FIELDS.map((f) => (
                      <CrteParamSlider
                        key={f.key}
                        label={f.label}
                        value={patch.synth[f.key]}
                        bound={SYNTH_BOUNDS[f.key]}
                        accent="emerald"
                        testId={`crte-synth-${f.key}`}
                        onChange={(v) =>
                          setPatch((p) => ({ ...p, synth: { ...p.synth, [f.key]: v } }))
                        }
                      />
                    ))}
              </div>
              <div className="text-[9px] font-mono text-[#6d7a94]">
                Green bar marks the Dice musical sweet-spot range.
              </div>
            </div>

            {/* Circles A & B Controls */}
            <div className={panelCls}>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8e9ab0]">
                Morph Circles
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="rounded border border-sky-500/35 bg-sky-500/5 p-2 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-sky-300">
                    <span>Circle A</span>
                    <span className="font-mono text-[9px] text-sky-200/80">PRIMARY</span>
                  </div>
                  <label className="text-[10px] text-[#8e9ab0] flex flex-col gap-0.5">
                    Radius {Math.round(circleA.radius * 100)}%
                    <input
                      type="range"
                      min={0.06}
                      max={0.55}
                      step={0.01}
                      value={circleA.radius}
                      onChange={(e) => setCircleA((c) => ({ ...c, radius: Number(e.target.value) }))}
                      className="accent-sky-400"
                    />
                  </label>
                  <label className="text-[10px] text-[#8e9ab0] flex flex-col gap-0.5">
                    Gain {Math.round(circleA.gain * 100)}%
                    <input
                      type="range"
                      min={0}
                      max={1.25}
                      step={0.05}
                      value={circleA.gain}
                      onChange={(e) => setCircleA((c) => ({ ...c, gain: Number(e.target.value) }))}
                      className="accent-sky-400"
                    />
                  </label>
                </div>

                <div className="rounded border border-amber-500/35 bg-amber-500/5 p-2 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-amber-300">
                    <span className="whitespace-nowrap">Circle B</span>
                    <button
                      type="button"
                      data-testid="crte-toggle-circle-b"
                      aria-pressed={circleB.enabled}
                      onClick={() => setCircleB((c) => ({ ...c, enabled: !c.enabled }))}
                      className={`rounded border px-1.5 py-0.5 text-[9px] font-mono cursor-pointer ${
                        circleB.enabled
                          ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                          : 'border-[#222836] bg-[#141824] text-[#7b879e]'
                      }`}
                    >
                      {circleB.enabled ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  <label className="text-[10px] text-[#8e9ab0] flex flex-col gap-0.5">
                    Radius {Math.round(circleB.radius * 100)}%
                    <input
                      type="range"
                      min={0.06}
                      max={0.55}
                      step={0.01}
                      value={circleB.radius}
                      onChange={(e) => setCircleB((c) => ({ ...c, radius: Number(e.target.value) }))}
                      disabled={!circleB.enabled}
                      className="accent-amber-400 disabled:opacity-40"
                    />
                  </label>
                  <label className="text-[10px] text-[#8e9ab0] flex flex-col gap-0.5">
                    Gain {Math.round(circleB.gain * 100)}%
                    <input
                      type="range"
                      min={0}
                      max={1.25}
                      step={0.05}
                      value={circleB.gain}
                      onChange={(e) => setCircleB((c) => ({ ...c, gain: Number(e.target.value) }))}
                      disabled={!circleB.enabled}
                      className="accent-amber-400 disabled:opacity-40"
                    />
                  </label>
                </div>
              </div>
            </div>

            {/* Folder Split: tonal_pool/ vs drums_noise/ */}
            <div className={panelCls}>
              <div className="flex items-center justify-between gap-2 text-[10px]">
                <span className="font-semibold uppercase tracking-wider text-[#8e9ab0]">Pool Split</span>
                <span className="text-[#6d7a94]">Auto-classified</span>
              </div>
              <div className="grid grid-cols-2 rounded overflow-hidden border border-[#222836]">
                <button
                  type="button"
                  data-testid="crte-tab-tonal"
                  onClick={() => setPoolTab('tonal')}
                  className={`px-2 py-1 text-[10px] font-mono whitespace-nowrap cursor-pointer ${
                    poolTab === 'tonal'
                      ? 'bg-emerald-500/20 text-emerald-200'
                      : 'bg-[#141824] text-[#7b879e]'
                  }`}
                >
                  tonal_pool/ ({summary.tonalCount})
                </button>
                <button
                  type="button"
                  data-testid="crte-tab-drums"
                  onClick={() => setPoolTab('drums_noise')}
                  className={`px-2 py-1 text-[10px] font-mono whitespace-nowrap cursor-pointer ${
                    poolTab === 'drums_noise'
                      ? 'bg-rose-500/20 text-rose-200'
                      : 'bg-[#141824] text-[#7b879e]'
                  }`}
                >
                  drums_noise/ ({summary.drumsNoiseCount})
                </button>
              </div>

              <div className="max-h-40 overflow-y-auto divide-y divide-[#1a2130] pr-1">
                {displayedPool.length === 0 ? (
                  <p className="py-3 text-[11px] text-[#6d7a94] text-center">
                    No files in {poolTab === 'tonal' ? 'tonal_pool/' : 'drums_noise/'}.
                  </p>
                ) : (
                  displayedPool.map((node) => (
                    <div key={node.id} className="py-1.5 flex items-center justify-between gap-2 text-[11px]">
                      <div className="min-w-0 flex items-center gap-2">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: CRTE_FAMILY_META[node.family].color }}
                        />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-[#e8ecf4]">{node.name}</div>
                          <div className="font-mono text-[9px] text-[#7b879e] truncate">
                            {node.noteName} · {node.durationSec.toFixed(2)}s · {node.reason}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => audition(node.id)}
                          aria-label={`Audition ${node.name}`}
                          title="Audition sample"
                          className="p-1 rounded border border-[#222836] bg-[#141824] text-[#9aa7bf] hover:text-white cursor-pointer"
                        >
                          <Volume2 size={11} />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleBucket(node.id)}
                          title={
                            node.bucket === 'tonal'
                              ? 'Move to drums_noise/'
                              : 'Move to tonal_pool/'
                          }
                          className="px-1.5 py-0.5 rounded border border-[#222836] bg-[#141824] text-[9px] font-mono text-[#cbd5e1] hover:border-sky-400 cursor-pointer"
                        >
                          {node.bucket === 'tonal' ? '→Noise' : '→Tonal'}
                        </button>
                        <button
                          type="button"
                          onClick={() => removeSample(node.id)}
                          aria-label={`Remove ${node.name}`}
                          title="Remove from pool"
                          className="p-1 text-[#6d7a94] hover:text-rose-300 cursor-pointer"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
