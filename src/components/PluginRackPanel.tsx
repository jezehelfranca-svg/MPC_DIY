import React, { useEffect, useRef, useState } from 'react';
import { Disc, Play, Shuffle, Square, Upload, Zap } from 'lucide-react';
import { mpcAudio } from '../engine/audioEngine';
import { ChoppedEngine } from '../engine/chop/choppedEngine';
import { GritCompressor } from '../engine/fx/gritCompressor';
import {
  DEFAULT_MAD_FILTER_PARAMS,
  MadFilterNode,
  type FilterCharacter,
  type MadFilterParams,
} from '../engine/fx/madFilter';
import {
  CHORD_PLUG_GENRES,
  playStrummedChord,
  rollFourChords,
  type ChordGenre,
  type GeneratedChord,
} from '../engine/harmony/chordPlug';
import { AnalogPolyPanel } from './AnalogPolyPanel';

export interface PluginRackPadSource {
  id: string;
  name: string;
}

export interface PluginRackPanelProps {
  bpm: number;
  samplerPads: PluginRackPadSource[];
  ensureAudioReady: () => boolean | void;
  onNotify: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

type RackTab = 'chopped' | 'filter' | 'grit' | 'chords' | 'poly';

const INITIAL_FILTER_PARAMS: MadFilterParams = {
  ...DEFAULT_MAD_FILTER_PARAMS,
  cutoff: 2600,
  reso: 3.5,
  drive: 0.3,
  mix: 0.5,
  character: 'warm',
  modMode: 'step',
  rateHz: 1.5,
  steps: [0.9, 0.3, 0.7, 0.2, 1.0, 0.4, 0.8, 0.25, 0.9, 0.35, 0.65, 0.2, 0.95, 0.5, 0.75, 0.3],
};

export const PluginRackPanel: React.FC<PluginRackPanelProps> = ({
  bpm: initialBpm,
  samplerPads,
  ensureAudioReady,
  onNotify,
}) => {
  const [tab, setTab] = useState<RackTab>('chopped');

  // CHOPPED state
  const [sampleName, setSampleName] = useState('No sample loaded');
  const [hasSlices, setHasSlices] = useState(false);
  const [activePad, setActivePad] = useState<number | null>(null);
  const [isLooping, setIsLooping] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);
  const [bpm, setBpm] = useState(Math.round(initialBpm) || 96);

  // MAD FILTER state
  const [filterParams, setFilterParams] = useState<MadFilterParams>(INITIAL_FILTER_PARAMS);

  // GRIT state
  const [gritDepth, setGritDepth] = useState(0.35);
  const [gritMode, setGritMode] = useState(false);
  const [meters, setMeters] = useState({ low: 0, mid: 0, high: 0 });

  // CHORDPLUG state
  const [genre, setGenre] = useState<ChordGenre>('afrobeats');
  const [richness, setRichness] = useState<0 | 1 | 2>(1);
  const [strum, setStrum] = useState(0.035);
  const [echo, setEcho] = useState(0.28);
  const [chords, setChords] = useState<GeneratedChord[]>(() => rollFourChords('afrobeats', 0, 1));

  const ctxRef = useRef<AudioContext | null>(null);
  const choppedRef = useRef<ChoppedEngine | null>(null);
  const filterRef = useRef<MadFilterNode | null>(null);
  const gritRef = useRef<GritCompressor | null>(null);
  const meterTimerRef = useRef<number | null>(null);
  const [filterInputNode, setFilterInputNode] = useState<AudioNode | null>(null);

  const ensureChain = () => {
    ensureAudioReady();
    const ctx = mpcAudio.ctx;
    if (!ctx) return null;
    if (ctxRef.current === ctx && choppedRef.current && filterRef.current && gritRef.current) {
      return {
        ctx,
        chopped: choppedRef.current,
        filter: filterRef.current,
        grit: gritRef.current,
      };
    }

    // Tear down any previous context chain cleanly
    if (meterTimerRef.current !== null) window.clearInterval(meterTimerRef.current);
    choppedRef.current?.dispose();
    filterRef.current?.dispose();
    gritRef.current?.dispose();

    const dest = mpcAudio.getSubmixBus('sub1') ?? ctx.destination;
    const grit = new GritCompressor(ctx);
    grit.setDepth(gritDepth, gritMode);
    grit.output.connect(dest);

    const madFilter = new MadFilterNode(ctx, filterParams);
    madFilter.output.connect(grit.input);

    const chopped = new ChoppedEngine(ctx, madFilter.input);
    chopped.speedMultiplier = speed;

    ctxRef.current = ctx;
    gritRef.current = grit;
    filterRef.current = madFilter;
    choppedRef.current = chopped;
    setFilterInputNode(madFilter.input);

    meterTimerRef.current = window.setInterval(() => {
      setMeters(grit.getMeters());
    }, 80);

    return { ctx, chopped, filter: madFilter, grit };
  };

  useEffect(() => {
    filterRef.current?.update(filterParams);
  }, [filterParams]);

  useEffect(() => {
    gritRef.current?.setDepth(gritDepth, gritMode);
  }, [gritDepth, gritMode]);

  useEffect(() => {
    if (choppedRef.current) choppedRef.current.speedMultiplier = speed;
  }, [speed]);

  useEffect(() => {
    return () => {
      if (meterTimerRef.current !== null) window.clearInterval(meterTimerRef.current);
      choppedRef.current?.dispose();
      filterRef.current?.dispose();
      gritRef.current?.dispose();
    };
  }, []);

  const handleLoadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const chain = ensureChain();
    if (!chain) {
      onNotify('Click Enable Audio first to decode samples.', 'info');
      return;
    }
    try {
      const arr = await file.arrayBuffer();
      const buf = await chain.ctx.decodeAudioData(arr.slice(0));
      const slices = chain.chopped.loadBuffer(buf, 16);
      setSampleName(file.name);
      setHasSlices(slices.length > 0);
      onNotify(`Auto-chopped "${file.name}" into ${slices.length} slices.`, 'success');
    } catch {
      onNotify('Could not decode audio file.', 'error');
    }
  };

  const handleLoadFromPad = (padId: string) => {
    const chain = ensureChain();
    if (!chain) {
      onNotify('Click Enable Audio first to load a Sampler pad.', 'info');
      return;
    }
    const buf = mpcAudio.getPadBuffer(padId);
    const meta = samplerPads.find((p) => p.id === padId);
    if (!buf) {
      onNotify(`No audio buffer loaded on pad ${padId}.`, 'info');
      return;
    }
    const slices = chain.chopped.loadBuffer(buf, 16);
    setSampleName(`${padId} · ${meta?.name ?? 'Pad'}`);
    setHasSlices(slices.length > 0);
    onNotify(`Auto-chopped ${padId} into ${slices.length} slices.`, 'success');
  };

  const toggleLoop = () => {
    const chain = ensureChain();
    if (!chain) return;
    if (!hasSlices) {
      onNotify('Load a sample file or Sampler pad first to flip chops.', 'info');
      return;
    }
    if (isLooping) {
      chain.chopped.stopLoop();
      setIsLooping(false);
      setActivePad(null);
    } else {
      chain.chopped.startLoop(bpm, (pad) => setActivePad(pad));
      setIsLooping(true);
    }
  };

  const handleTriggerPad = (idx: number) => {
    const chain = ensureChain();
    if (!chain) return;
    if (!hasSlices) {
      onNotify('Load a sample file or pick a Sampler pad to trigger chops.', 'info');
      return;
    }
    setActivePad(idx);
    chain.chopped.triggerPad(idx);
  };

  const handlePlayChord = (midiNotes: number[]) => {
    const chain = ensureChain();
    if (!chain) return;
    playStrummedChord(chain.ctx, chain.filter.input, midiNotes, strum, echo);
  };

  const TAB_META: { id: RackTab; label: string }[] = [
    { id: 'chopped', label: 'Chopped' },
    { id: 'filter', label: 'Mad Filter' },
    { id: 'grit', label: 'Kolo Grit' },
    { id: 'chords', label: 'ChordPlug' },
    { id: 'poly', label: 'OB-6 Poly' },
  ];

  return (
    <div
      className="rounded-lg border border-[#222836] bg-[#0e1118] p-3 flex flex-col gap-3 text-[#e8ecf4]"
      data-testid="plugin-rack-panel"
    >
      {/* Signal Flow Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold tracking-wide text-[#e8ecf4]">
          Studio Plugin Rack
          <span className="ml-2 font-mono text-[10px] font-normal text-[#7b879e]">
            Chopped / Chords / OB-6 → Mad Filter → Kolo Grit → Submix 1
          </span>
        </div>
      </div>

      {/* Rack Tab Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5" role="tablist" aria-label="Plugin Rack modules">
        {TAB_META.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            data-testid={`rack-tab-${t.id}`}
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`py-1.5 px-2 rounded text-[11px] font-semibold uppercase tracking-wider border transition-colors cursor-pointer whitespace-nowrap ${
              tab === t.id
                ? 'bg-amber-500 border-amber-400 text-slate-950'
                : 'bg-[#141824] border-[#222836] text-[#9aa7bf] hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: CHOPPED */}
      {tab === 'chopped' && (
        <div className="flex flex-col gap-3" data-testid="rack-panel-chopped">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-[#222836] bg-[#141824] hover:border-amber-400/70 text-[11px] cursor-pointer">
                <Upload size={12} />
                <span>Load Sample ({sampleName.slice(0, 20)})</span>
                <input type="file" accept="audio/*" onChange={(e) => void handleLoadFile(e)} className="hidden" />
              </label>
              <select
                aria-label="Load Sampler pad into Chopped"
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) handleLoadFromPad(e.target.value);
                  e.target.value = '';
                }}
                className="rounded border border-[#222836] bg-[#141824] px-2 py-1.5 text-[11px] text-[#cbd5e1] cursor-pointer"
              >
                <option value="">From Sampler Pad…</option>
                {samplerPads.slice(0, 32).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.id} · {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="chopped-scramble-btn"
                onClick={() => {
                  const chain = ensureChain();
                  if (!chain) return;
                  chain.chopped.scramble(8);
                  onNotify('Scrambled 8-step chop pattern.', 'info');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold cursor-pointer"
              >
                <Shuffle size={12} /> SCRAMBLE
              </button>
              <button
                type="button"
                data-testid="chopped-scratch-btn"
                onClick={() => choppedRef.current?.triggerScratch()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#222836] bg-[#141824] hover:border-amber-400 text-[11px] font-semibold cursor-pointer"
              >
                <Disc size={12} /> SCRATCH
              </button>
              <button
                type="button"
                data-testid="chopped-loop-btn"
                aria-pressed={isLooping}
                onClick={toggleLoop}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-[11px] font-bold cursor-pointer ${
                  isLooping
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-[#141824] border border-[#222836] text-[#e8ecf4] hover:border-emerald-400'
                }`}
              >
                {isLooping ? <Square size={11} /> : <Play size={11} />}
                {isLooping ? 'STOP' : 'FLIP'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9aa7bf]">
            <div className="flex items-center gap-1">
              {([0.5, 1, 2] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={speed === s}
                  onClick={() => setSpeed(s)}
                  className={`px-2 py-1 rounded border text-[10px] font-mono cursor-pointer ${
                    speed === s
                      ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                      : 'bg-[#141824] border-[#222836] text-[#8e9ab0]'
                  }`}
                >
                  {s === 0.5 ? 'HALF' : s === 1 ? '1X' : '2X'}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 font-mono text-[11px]">
              <span>BPM {bpm}</span>
              <input
                type="range"
                min={65}
                max={160}
                value={bpm}
                onChange={(e) => setBpm(Number(e.target.value))}
                className="w-28 accent-amber-500"
              />
            </label>
          </div>

          <div className="grid grid-cols-4 gap-2">
            {Array.from({ length: 16 }, (_, i) => (
              <button
                key={i}
                type="button"
                onPointerDown={() => handleTriggerPad(i)}
                onPointerUp={() => !isLooping && setActivePad(null)}
                className={`h-12 rounded-md border font-mono font-bold text-[11px] transition-colors cursor-pointer ${
                  activePad === i
                    ? 'bg-amber-500 text-slate-950 border-amber-300'
                    : 'bg-[#141824] hover:bg-[#1c2333] border-[#222836] text-[#cbd5e1]'
                }`}
              >
                CHOP {i + 1}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: MAD FILTER */}
      {tab === 'filter' && (
        <div className="flex flex-col gap-3" data-testid="rack-panel-filter">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap gap-1">
              {(['clean', 'warm', 'scream', 'vowel'] as FilterCharacter[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={filterParams.character === c}
                  onClick={() => setFilterParams((p) => ({ ...p, character: c }))}
                  className={`px-2.5 py-1 rounded uppercase border text-[10px] font-semibold cursor-pointer ${
                    filterParams.character === c
                      ? 'bg-amber-500 border-amber-400 text-slate-950'
                      : 'bg-[#141824] border-[#222836] text-[#8e9ab0]'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              <select
                aria-label="Filter type"
                value={filterParams.type}
                onChange={(e) => setFilterParams((p) => ({ ...p, type: e.target.value as BiquadFilterType }))}
                className="rounded border border-[#222836] bg-[#141824] px-2 py-1 text-[10px] font-mono text-[#e8ecf4] cursor-pointer"
              >
                <option value="lowpass">LPF</option>
                <option value="bandpass">BPF</option>
                <option value="highpass">HPF</option>
              </select>
              {(['flow', 'step'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={filterParams.modMode === m}
                  onClick={() => setFilterParams((p) => ({ ...p, modMode: m }))}
                  className={`px-2.5 py-1 rounded uppercase border text-[10px] font-semibold cursor-pointer ${
                    filterParams.modMode === m
                      ? 'bg-[#e8ecf4] border-[#e8ecf4] text-[#0b0d12]'
                      : 'bg-[#141824] border-[#222836] text-[#8e9ab0]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-[11px] text-[#9aa7bf]">
            <label className="flex flex-col gap-1">
              <span className="font-mono text-[10px]">Cutoff {Math.round(filterParams.cutoff)} Hz</span>
              <input
                type="range"
                min={120}
                max={14000}
                value={filterParams.cutoff}
                onChange={(e) => setFilterParams((p) => ({ ...p, cutoff: Number(e.target.value) }))}
                className="w-full accent-amber-500"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-[10px]">Reso {filterParams.reso.toFixed(1)}</span>
              <input
                type="range"
                min={0.5}
                max={16}
                step={0.1}
                value={filterParams.reso}
                onChange={(e) => setFilterParams((p) => ({ ...p, reso: Number(e.target.value) }))}
                className="w-full accent-amber-500"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-[10px]">Drive {Math.round(filterParams.drive * 100)}%</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={filterParams.drive}
                onChange={(e) => setFilterParams((p) => ({ ...p, drive: Number(e.target.value) }))}
                className="w-full accent-amber-500"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-[10px]">Mix {Math.round(filterParams.mix * 100)}%</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={filterParams.mix}
                onChange={(e) => setFilterParams((p) => ({ ...p, mix: Number(e.target.value) }))}
                className="w-full accent-amber-500"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-[10px]">Rate {filterParams.rateHz.toFixed(1)} Hz</span>
              <input
                type="range"
                min={0.2}
                max={12}
                step={0.1}
                value={filterParams.rateHz}
                onChange={(e) => setFilterParams((p) => ({ ...p, rateHz: Number(e.target.value) }))}
                className="w-full accent-amber-500"
              />
            </label>
          </div>

          {/* 16-Step Sequencer Bars */}
          <div className="grid grid-cols-16 gap-1 h-24 items-end bg-[#070a10] p-2 rounded-md border border-[#1e2636]">
            {filterParams.steps.map((val, idx) => (
              <button
                key={idx}
                type="button"
                aria-label={`Filter step ${idx + 1} (${Math.round(val * 100)}%)`}
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const nextVal = Math.min(1, Math.max(0.05, 1 - (e.clientY - rect.top) / rect.height));
                  setFilterParams((p) => {
                    const steps = [...p.steps];
                    steps[idx] = nextVal;
                    return { ...p, steps };
                  });
                }}
                className="h-full flex items-end cursor-pointer rounded-t bg-[#111722] hover:bg-[#192233]"
              >
                <div
                  className="w-full bg-amber-500/85 rounded-t pointer-events-none"
                  style={{ height: `${Math.round(val * 100)}%` }}
                />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: KOLO GRIT */}
      {tab === 'grit' && (
        <div className="flex flex-col gap-3" data-testid="rack-panel-grit">
          <div className="grid grid-cols-3 gap-2 text-center">
            {(['low', 'mid', 'high'] as const).map((band) => {
              const db = meters[band];
              const pct = Math.min(100, Math.max(0, Math.abs(db) * 5));
              return (
                <div key={band} className="bg-[#0b0e15] border border-amber-500/30 p-3 rounded-md flex flex-col gap-1.5">
                  <div className="uppercase text-amber-300 font-semibold text-[10px] tracking-wider">
                    {band} band
                  </div>
                  <div className="text-base font-mono text-[#e8ecf4]">{db.toFixed(1)} dB</div>
                  <div className="h-1.5 rounded bg-[#141824] overflow-hidden">
                    <div className="h-full bg-amber-400 transition-all" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="bg-[#0b0e15] p-3 rounded-md border border-[#1e2636] flex flex-col gap-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-mono font-semibold text-[#e8ecf4]">
                DEPTH ({Math.round(gritDepth * 100)}%)
              </span>
              <button
                type="button"
                data-testid="grit-mode-toggle"
                aria-pressed={gritMode}
                onClick={() => setGritMode((g) => !g)}
                className={`px-3 py-1 rounded text-[11px] font-bold border cursor-pointer ${
                  gritMode
                    ? 'bg-fuchsia-500 border-fuchsia-400 text-slate-950'
                    : 'bg-[#141824] border-[#222836] text-[#9aa7bf]'
                }`}
              >
                {gritMode ? 'GRIT MODE: ON' : 'GRIT MODE: OFF'}
              </button>
            </div>
            <input
              type="range"
              aria-label="Kolo Grit Depth"
              min={0}
              max={1}
              step={0.01}
              value={gritDepth}
              onChange={(e) => setGritDepth(Number(e.target.value))}
              className="w-full accent-fuchsia-500 cursor-pointer"
            />
          </div>
        </div>
      )}

      {/* TAB 4: CHORDPLUG */}
      {tab === 'chords' && (
        <div className="flex flex-col gap-3" data-testid="rack-panel-chords">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap gap-1">
              {CHORD_PLUG_GENRES.map((g) => (
                <button
                  key={g}
                  type="button"
                  aria-pressed={genre === g}
                  onClick={() => {
                    setGenre(g);
                    setChords(rollFourChords(g, 0, richness));
                  }}
                  className={`px-2.5 py-1 rounded uppercase border text-[10px] font-semibold cursor-pointer ${
                    genre === g
                      ? 'bg-amber-400 border-amber-300 text-slate-950'
                      : 'bg-[#141824] border-[#222836] text-[#8e9ab0]'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
            <button
              type="button"
              data-testid="chordplug-roll-btn"
              onClick={() => setChords(rollFourChords(genre, Math.floor(Math.random() * 12), richness))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-[11px] cursor-pointer"
            >
              <Zap size={12} /> NEW 4 CHORDS
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {chords.map((c, idx) => (
              <button
                key={`${c.name}-${idx}`}
                type="button"
                data-testid={`chordplug-pad-${idx}`}
                onPointerDown={() => handlePlayChord(c.midiNotes)}
                className="py-5 rounded-md bg-[#141824] hover:bg-[#1c2333] active:bg-amber-400/25 border border-[#222836] font-mono font-bold text-sm text-[#e8ecf4] cursor-pointer"
              >
                {c.name}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[11px] text-[#9aa7bf]">
            <label className="flex flex-col gap-1">
              <span className="font-mono text-[10px]">
                Richness ({richness === 0 ? 'Triad' : richness === 1 ? '7th' : '9th'})
              </span>
              <input
                type="range"
                min={0}
                max={2}
                step={1}
                value={richness}
                onChange={(e) => {
                  const r = Number(e.target.value) as 0 | 1 | 2;
                  setRichness(r);
                  setChords(rollFourChords(genre, 0, r));
                }}
                className="w-full accent-amber-400"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-[10px]">Strum ({Math.round(strum * 1000)} ms)</span>
              <input
                type="range"
                min={0}
                max={0.1}
                step={0.005}
                value={strum}
                onChange={(e) => setStrum(Number(e.target.value))}
                className="w-full accent-amber-400"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-[10px]">Echo ({Math.round(echo * 100)}%)</span>
              <input
                type="range"
                min={0}
                max={0.6}
                step={0.02}
                value={echo}
                onChange={(e) => setEcho(Number(e.target.value))}
                className="w-full accent-amber-400"
              />
            </label>
          </div>
        </div>
      )}

      {/* TAB 5: OB-6 ANALOG POLY */}
      {tab === 'poly' && (
        <AnalogPolyPanel destination={filterInputNode} ensureAudioReady={ensureAudioReady} />
      )}
    </div>
  );
};
