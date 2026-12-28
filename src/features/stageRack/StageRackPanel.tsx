import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { StageRackEngine } from './StageRackEngine';
import {
  cloneStageProgram,
  DRAWBAR_LABELS,
  FxTarget,
  PianoModel,
  RotarySpeed,
  STAGE_PROGRAMS,
  StageProgram,
  SynthModel,
} from './types';

export interface StageRackAudioTarget {
  ctx: AudioContext | null;
  destination?: AudioNode | null;
}

export interface StageRackPanelProps {
  audioCtx?: AudioContext;
  destination?: AudioNode;
  /** Optional lazy AudioContext provider (e.g. MPC Key Studio's ensureAudioReady + submix bus) */
  resolveAudioTarget?: () => StageRackAudioTarget;
}

export interface StageRackHandle {
  noteOn: (midi: number, velocity?: number) => void;
  noteOff: (midi: number) => void;
  stopAll: () => void;
  setRotarySpeed: (speed: RotarySpeed) => void;
  toggleRotarySpeed: () => void;
}

const STAGE_CHORDS = [
  { label: 'Cmaj9', notes: [48, 52, 55, 59, 62] },
  { label: 'Am11', notes: [45, 52, 55, 60, 62] },
  { label: 'Fmaj7#11', notes: [41, 48, 52, 57, 59] },
  { label: 'G13sus4', notes: [43, 50, 53, 57, 64] },
] as const;

const PIANO_MODELS: readonly { id: PianoModel; label: string }[] = [
  { id: 'grand', label: 'Grand' },
  { id: 'upright', label: 'Upright' },
  { id: 'rhodes', label: 'Rhodes' },
  { id: 'wurli', label: 'Wurli' },
  { id: 'clav', label: 'Clav' },
];

const SYNTH_MODELS: readonly { id: SynthModel; label: string }[] = [
  { id: 'warmPad', label: 'Warm Pad' },
  { id: 'strings', label: 'Strings' },
  { id: 'pluck', label: 'Pluck' },
  { id: 'brass', label: 'Brass' },
];

const OCTAVE_STEPS = [-2, -1, 0, 1, 2] as const;

export const StageRackPanel = forwardRef<StageRackHandle, StageRackPanelProps>(
  function StageRackPanel({ audioCtx, destination, resolveAudioTarget }, ref) {
    const [prog, setProg] = useState<StageProgram>(() => cloneStageProgram(STAGE_PROGRAMS[0]));
    const [tab, setTab] = useState<'piano' | 'synth' | 'organ' | 'fx'>('piano');
    const [heldChords, setHeldChords] = useState<Record<string, boolean>>({});

    const progRef = useRef<StageProgram>(prog);
    progRef.current = prog;

    const engineRef = useRef<StageRackEngine | null>(null);
    const ownedCtxRef = useRef<AudioContext | null>(null);
    const engineCtxRef = useRef<AudioContext | null>(null);
    const resolveAudioTargetRef = useRef(resolveAudioTarget);
    resolveAudioTargetRef.current = resolveAudioTarget;

    const ensureEngine = useCallback((): StageRackEngine | null => {
      let ctx: AudioContext | null = audioCtx ?? null;
      let dest: AudioNode | undefined = destination;

      if (!ctx && resolveAudioTargetRef.current) {
        const resolved = resolveAudioTargetRef.current();
        ctx = resolved.ctx;
        if (resolved.destination) dest = resolved.destination;
      }

      if (!ctx) {
        if (!ownedCtxRef.current) {
          ownedCtxRef.current = new AudioContext();
        }
        ctx = ownedCtxRef.current;
      }

      if (engineRef.current && engineCtxRef.current === ctx) {
        return engineRef.current;
      }

      if (engineRef.current) {
        engineRef.current.dispose();
        engineRef.current = null;
      }

      const engine = new StageRackEngine(ctx, progRef.current, dest);
      engineRef.current = engine;
      engineCtxRef.current = ctx;
      return engine;
    }, [audioCtx, destination]);

    // If an explicit audioCtx prop is passed, wire immediately and clean up on change/unmount
    useEffect(() => {
      if (audioCtx) {
        ensureEngine();
      }
      return () => {
        engineRef.current?.dispose();
        engineRef.current = null;
        engineCtxRef.current = null;
        if (ownedCtxRef.current) {
          void ownedCtxRef.current.close();
          ownedCtxRef.current = null;
        }
      };
    }, [audioCtx, destination, ensureEngine]);

    // Push program updates live to the active Web Audio engine
    useEffect(() => {
      engineRef.current?.updateProgram(prog);
    }, [prog]);

    useImperativeHandle(
      ref,
      () => ({
        noteOn: (midi: number, velocity = 0.85) => {
          const eng = ensureEngine();
          eng?.noteOn(midi, velocity);
        },
        noteOff: (midi: number) => {
          engineRef.current?.noteOff(midi);
        },
        stopAll: () => {
          engineRef.current?.stopAll();
        },
        setRotarySpeed: (speed: RotarySpeed) => {
          setProg((p) =>
            p.organ.rotarySpeed === speed
              ? p
              : { ...p, organ: { ...p.organ, rotarySpeed: speed } }
          );
        },
        toggleRotarySpeed: () => {
          setProg((p) => ({
            ...p,
            organ: {
              ...p.organ,
              rotarySpeed: p.organ.rotarySpeed === 'fast' ? 'slow' : 'fast',
            },
          }));
        },
      }),
      [ensureEngine]
    );

    const pressChord = (label: string, notes: readonly number[]) => {
      const eng = ensureEngine();
      if (!eng) return;
      notes.forEach((n) => eng.noteOn(n, 0.85));
      setHeldChords((prev) => (prev[label] ? prev : { ...prev, [label]: true }));
    };

    const releaseChord = (label: string, notes: readonly number[]) => {
      if (!heldChords[label]) return;
      notes.forEach((n) => engineRef.current?.noteOff(n));
      setHeldChords((prev) => {
        if (!prev[label]) return prev;
        const next = { ...prev };
        delete next[label];
        return next;
      });
    };

    const handleStopAll = () => {
      engineRef.current?.stopAll();
      setHeldChords({});
    };

    const sectionTabs = [
      { id: 'piano', label: 'PIANO A/B', on: prog.pianoA.enabled || prog.pianoB.enabled },
      { id: 'synth', label: 'SYNTH', on: prog.synth.enabled },
      { id: 'organ', label: 'ORGAN', on: prog.organ.enabled },
      {
        id: 'fx',
        label: 'FX ROUTING',
        on: prog.fx.reverbEnabled || prog.fx.delayEnabled || prog.fx.compEnabled,
      },
    ] as const;

    return (
      <section
        aria-label="Stage 4 3-Section Live Rack"
        data-testid="stage-rack-panel"
        className="bg-zinc-950 text-zinc-100 p-3.5 sm:p-4 rounded-xl border-2 border-red-700/70 w-full select-none shadow-2xl"
      >
        {/* Nord-Style Header & Program Bank */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 mb-3 border-b border-zinc-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="px-2 py-0.5 rounded bg-red-600 text-white font-black text-xs tracking-widest whitespace-nowrap shrink-0">
              STAGE 4
            </span>
            <div>
              <h2 className="text-xs font-bold tracking-wider text-zinc-200 uppercase">
                3-Section Live Rack
              </h2>
              <p className="text-[11px] text-zinc-400">
                Dual Piano/EP · Synth · 9-Drawbar Organ &amp; Leslie · Per-Layer FX
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {STAGE_PROGRAMS.map((p) => {
              const selected = prog.name === p.name;
              return (
                <button
                  key={p.name}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setProg(cloneStageProgram(p))}
                  className={`px-2.5 py-1.5 rounded text-xs transition-colors cursor-pointer ${
                    selected
                      ? 'bg-red-600 text-white font-bold shadow-sm'
                      : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800 border border-zinc-800'
                  }`}
                >
                  {p.name}
                </button>
              );
            })}
            <button
              type="button"
              onClick={handleStopAll}
              className="px-2.5 py-1.5 rounded text-xs font-semibold bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white border border-zinc-700 cursor-pointer"
            >
              Panic
            </button>
          </div>
        </div>

        {/* Section Tabs with Active LED Indicators */}
        <div
          role="tablist"
          aria-label="Stage Rack Sections"
          className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 mb-3"
        >
          {sectionTabs.map((t) => {
            const selected = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setTab(t.id)}
                className={`py-2 px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  selected
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800 border border-zinc-800/80'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full ${t.on ? 'bg-red-500' : 'bg-zinc-600'}`}
                />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* TAB 1: DUAL-LAYER PIANO / EP */}
        {tab === 'piano' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
            {(['pianoA', 'pianoB'] as const).map((layerKey, idx) => {
              const layer = prog[layerKey];
              const letter = idx === 0 ? 'A' : 'B';
              return (
                <div
                  key={layerKey}
                  className="bg-zinc-900/70 p-3 rounded-lg border border-zinc-800 space-y-2.5"
                >
                  <div className="flex justify-between items-center gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={`w-2 h-2 rounded-full ${layer.enabled ? 'bg-red-500' : 'bg-zinc-700'}`}
                      />
                      <span className="text-xs font-bold text-red-400 tracking-wide">
                        LAYER {letter}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="flex items-center gap-1 text-[11px] text-zinc-400">
                        <span>Oct</span>
                        <select
                          aria-label={`Layer ${letter} Octave`}
                          value={layer.octave}
                          onChange={(e) =>
                            setProg((p) => ({
                              ...p,
                              [layerKey]: { ...p[layerKey], octave: Number(e.target.value) },
                            }))
                          }
                          className="bg-zinc-950 border border-zinc-700 rounded px-1.5 py-0.5 text-[11px] text-zinc-200"
                        >
                          {OCTAVE_STEPS.map((oct) => (
                            <option key={oct} value={oct}>
                              {oct > 0 ? `+${oct}` : oct}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        aria-label={`Layer ${letter} Power`}
                        aria-pressed={layer.enabled}
                        onClick={() =>
                          setProg((p) => ({
                            ...p,
                            [layerKey]: { ...p[layerKey], enabled: !p[layerKey].enabled },
                          }))
                        }
                        className={`px-2.5 py-0.5 rounded text-xs font-bold cursor-pointer ${
                          layer.enabled
                            ? 'bg-red-600 text-white'
                            : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {layer.enabled ? 'ON' : 'OFF'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-5 gap-1">
                    {PIANO_MODELS.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        aria-label={`Layer ${letter} ${m.label}`}
                        aria-pressed={layer.model === m.id}
                        onClick={() =>
                          setProg((p) => ({
                            ...p,
                            [layerKey]: { ...p[layerKey], model: m.id },
                          }))
                        }
                        className={`py-1.5 px-1 rounded text-[11px] uppercase font-medium cursor-pointer transition-colors truncate ${
                          layer.model === m.id
                            ? 'bg-red-500/20 text-red-200 border border-red-500/60 font-semibold'
                            : 'bg-zinc-950 text-zinc-400 hover:text-zinc-200 border border-zinc-800'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  <label className="block text-xs text-zinc-300">
                    <span className="flex justify-between mb-0.5">
                      <span>Volume</span>
                      <span className="font-mono text-zinc-400">{Math.round(layer.volume * 100)}%</span>
                    </span>
                    <input
                      type="range"
                      aria-label={`Layer ${letter} Volume`}
                      min={0}
                      max={1}
                      step={0.01}
                      value={layer.volume}
                      onChange={(e) =>
                        setProg((p) => ({
                          ...p,
                          [layerKey]: { ...p[layerKey], volume: Number(e.target.value) },
                        }))
                      }
                      className="w-full accent-red-500 cursor-pointer"
                    />
                  </label>

                  <label className="block text-xs text-zinc-300">
                    <span className="flex justify-between mb-0.5">
                      <span>Brightness</span>
                      <span className="font-mono text-zinc-400">{Math.round(layer.brightness * 100)}%</span>
                    </span>
                    <input
                      type="range"
                      aria-label={`Layer ${letter} Brightness`}
                      min={0}
                      max={1}
                      step={0.01}
                      value={layer.brightness}
                      onChange={(e) =>
                        setProg((p) => ({
                          ...p,
                          [layerKey]: { ...p[layerKey], brightness: Number(e.target.value) },
                        }))
                      }
                      className="w-full accent-red-500 cursor-pointer"
                    />
                  </label>
                </div>
              );
            })}
          </div>
        )}

        {/* TAB 2: SYNTH LAYER */}
        {tab === 'synth' && (
          <div className="bg-zinc-900/70 p-3 rounded-lg border border-zinc-800 space-y-3 mb-3">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div className="flex flex-wrap gap-1.5">
                {SYNTH_MODELS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={prog.synth.model === m.id}
                    onClick={() => setProg((p) => ({ ...p, synth: { ...p.synth, model: m.id } }))}
                    className={`px-2.5 py-1 rounded text-xs uppercase cursor-pointer transition-colors ${
                      prog.synth.model === m.id
                        ? 'bg-red-600 text-white font-bold'
                        : 'bg-zinc-950 text-zinc-300 hover:bg-zinc-800 border border-zinc-800'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 text-xs text-zinc-400">
                  <span>Oct</span>
                  <select
                    aria-label="Synth Octave"
                    value={prog.synth.octave}
                    onChange={(e) =>
                      setProg((p) => ({ ...p, synth: { ...p.synth, octave: Number(e.target.value) } }))
                    }
                    className="bg-zinc-950 border border-zinc-700 rounded px-1.5 py-1 text-xs text-zinc-200"
                  >
                    {OCTAVE_STEPS.map((oct) => (
                      <option key={oct} value={oct}>
                        {oct > 0 ? `+${oct}` : oct}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  aria-pressed={prog.synth.enabled}
                  onClick={() => setProg((p) => ({ ...p, synth: { ...p.synth, enabled: !p.synth.enabled } }))}
                  className={`px-3 py-1 rounded text-xs font-bold cursor-pointer ${
                    prog.synth.enabled ? 'bg-red-600 text-white' : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {prog.synth.enabled ? 'SYNTH ON' : 'SYNTH OFF'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-zinc-300">
              <label className="block">
                <span className="flex justify-between mb-0.5">
                  <span>Volume</span>
                  <span className="font-mono text-zinc-400">{Math.round(prog.synth.volume * 100)}%</span>
                </span>
                <input
                  type="range"
                  aria-label="Synth Volume"
                  min={0}
                  max={1}
                  step={0.01}
                  value={prog.synth.volume}
                  onChange={(e) =>
                    setProg((p) => ({ ...p, synth: { ...p.synth, volume: Number(e.target.value) } }))
                  }
                  className="w-full accent-red-500 cursor-pointer"
                />
              </label>
              <label className="block">
                <span className="flex justify-between mb-0.5">
                  <span>Cutoff</span>
                  <span className="font-mono text-zinc-400">{Math.round(prog.synth.cutoff)} Hz</span>
                </span>
                <input
                  type="range"
                  aria-label="Synth Cutoff"
                  min={250}
                  max={10000}
                  step={20}
                  value={prog.synth.cutoff}
                  onChange={(e) =>
                    setProg((p) => ({ ...p, synth: { ...p.synth, cutoff: Number(e.target.value) } }))
                  }
                  className="w-full accent-red-500 cursor-pointer"
                />
              </label>
              <label className="block">
                <span className="flex justify-between mb-0.5">
                  <span>Attack</span>
                  <span className="font-mono text-zinc-400">{prog.synth.attack.toFixed(2)}s</span>
                </span>
                <input
                  type="range"
                  aria-label="Synth Attack"
                  min={0.005}
                  max={2}
                  step={0.01}
                  value={prog.synth.attack}
                  onChange={(e) =>
                    setProg((p) => ({ ...p, synth: { ...p.synth, attack: Number(e.target.value) } }))
                  }
                  className="w-full accent-red-500 cursor-pointer"
                />
              </label>
              <label className="block">
                <span className="flex justify-between mb-0.5">
                  <span>Release</span>
                  <span className="font-mono text-zinc-400">{prog.synth.release.toFixed(2)}s</span>
                </span>
                <input
                  type="range"
                  aria-label="Synth Release"
                  min={0.05}
                  max={3}
                  step={0.02}
                  value={prog.synth.release}
                  onChange={(e) =>
                    setProg((p) => ({ ...p, synth: { ...p.synth, release: Number(e.target.value) } }))
                  }
                  className="w-full accent-red-500 cursor-pointer"
                />
              </label>
            </div>
          </div>
        )}

        {/* TAB 3: TONEWHEEL ORGAN + ROTARY SPEAKER */}
        {tab === 'organ' && (
          <div className="bg-zinc-900/70 p-3 rounded-lg border border-zinc-800 space-y-3 mb-3">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-zinc-400 font-semibold">ROTARY:</span>
                {(['slow', 'fast', 'stop'] as RotarySpeed[]).map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    aria-label={`Rotary ${spd}`}
                    aria-pressed={prog.organ.rotarySpeed === spd}
                    onClick={() => setProg((p) => ({ ...p, organ: { ...p.organ, rotarySpeed: spd } }))}
                    className={`px-2.5 py-1 rounded uppercase cursor-pointer transition-colors ${
                      prog.organ.rotarySpeed === spd
                        ? 'bg-amber-500 text-zinc-950 font-bold'
                        : 'bg-zinc-950 text-zinc-300 hover:bg-zinc-800 border border-zinc-800'
                    }`}
                  >
                    {spd}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 text-xs text-zinc-400">
                  <span>Oct</span>
                  <select
                    aria-label="Organ Octave"
                    value={prog.organ.octave}
                    onChange={(e) =>
                      setProg((p) => ({ ...p, organ: { ...p.organ, octave: Number(e.target.value) } }))
                    }
                    className="bg-zinc-950 border border-zinc-700 rounded px-1.5 py-1 text-xs text-zinc-200"
                  >
                    {OCTAVE_STEPS.map((oct) => (
                      <option key={oct} value={oct}>
                        {oct > 0 ? `+${oct}` : oct}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  aria-pressed={prog.organ.enabled}
                  onClick={() => setProg((p) => ({ ...p, organ: { ...p.organ, enabled: !p.organ.enabled } }))}
                  className={`px-3 py-1 rounded text-xs font-bold cursor-pointer ${
                    prog.organ.enabled ? 'bg-red-600 text-white' : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {prog.organ.enabled ? 'ORGAN ON' : 'ORGAN OFF'}
                </button>
              </div>
            </div>

            {/* 9 Digital Drawbars */}
            <div className="grid grid-cols-3 sm:grid-cols-9 gap-1.5" data-testid="organ-drawbars">
              {prog.organ.drawbars.map((val, idx) => (
                <div
                  key={DRAWBAR_LABELS[idx]}
                  className="flex flex-col items-center bg-zinc-950 p-2 rounded border border-zinc-800 gap-1"
                >
                  <span className="text-[10px] text-zinc-400 font-mono">{DRAWBAR_LABELS[idx]}</span>
                  {/* LED drawbar ladder */}
                  <div className="flex flex-col-reverse gap-0.5 w-full px-1 py-0.5" aria-hidden="true">
                    {Array.from({ length: 8 }, (_, seg) => (
                      <div
                        key={seg}
                        className={`h-1 rounded-xs transition-colors ${
                          seg < val ? 'bg-red-500' : 'bg-zinc-800'
                        }`}
                      />
                    ))}
                  </div>
                  <span className="text-[11px] text-amber-400 font-mono font-bold">{val}</span>
                  <input
                    type="range"
                    aria-label={`Drawbar ${DRAWBAR_LABELS[idx]}`}
                    min={0}
                    max={8}
                    step={1}
                    value={val}
                    onChange={(e) => {
                      const next = [...prog.organ.drawbars];
                      next[idx] = Number(e.target.value);
                      setProg((p) => ({ ...p, organ: { ...p.organ, drawbars: next } }));
                    }}
                    className="w-full accent-amber-400 cursor-pointer"
                  />
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-zinc-300">
              <label className="block">
                <span className="flex justify-between mb-0.5">
                  <span>Organ Level</span>
                  <span className="font-mono text-zinc-400">{Math.round(prog.organ.volume * 100)}%</span>
                </span>
                <input
                  type="range"
                  aria-label="Organ Level"
                  min={0}
                  max={1}
                  step={0.01}
                  value={prog.organ.volume}
                  onChange={(e) =>
                    setProg((p) => ({ ...p, organ: { ...p.organ, volume: Number(e.target.value) } }))
                  }
                  className="w-full accent-amber-400 cursor-pointer"
                />
              </label>
              <label className="block">
                <span className="flex justify-between mb-0.5">
                  <span>Rotary Drive</span>
                  <span className="font-mono text-zinc-400">{Math.round(prog.organ.rotaryDrive * 100)}%</span>
                </span>
                <input
                  type="range"
                  aria-label="Rotary Drive"
                  min={0}
                  max={1}
                  step={0.01}
                  value={prog.organ.rotaryDrive}
                  onChange={(e) =>
                    setProg((p) => ({ ...p, organ: { ...p.organ, rotaryDrive: Number(e.target.value) } }))
                  }
                  className="w-full accent-amber-400 cursor-pointer"
                />
              </label>
            </div>
          </div>
        )}

        {/* TAB 4: PER-LAYER FX ROUTING */}
        {tab === 'fx' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3 text-xs">
            {/* Delay */}
            <div className="bg-zinc-900/70 p-3 rounded-lg border border-zinc-800 space-y-2.5">
              <div className="flex justify-between items-center">
                <span className="font-bold text-red-400 tracking-wide">DELAY</span>
                <button
                  type="button"
                  aria-label="Delay Power"
                  aria-pressed={prog.fx.delayEnabled}
                  onClick={() =>
                    setProg((p) => ({ ...p, fx: { ...p.fx, delayEnabled: !p.fx.delayEnabled } }))
                  }
                  className={`px-2.5 py-0.5 rounded font-bold cursor-pointer ${
                    prog.fx.delayEnabled ? 'bg-red-600 text-white' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {prog.fx.delayEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
              <select
                aria-label="Delay Route"
                value={prog.fx.delayTarget}
                onChange={(e) =>
                  setProg((p) => ({ ...p, fx: { ...p.fx, delayTarget: e.target.value as FxTarget } }))
                }
                className="w-full bg-zinc-950 border border-zinc-700 rounded p-1.5 text-xs uppercase text-zinc-200"
              >
                <option value="master">Route: Master</option>
                <option value="piano">Route: Piano Only</option>
                <option value="synth">Route: Synth Only</option>
                <option value="organ">Route: Organ Only</option>
              </select>
              <label className="block text-zinc-300">
                <span className="flex justify-between mb-0.5">
                  <span>Mix</span>
                  <span className="font-mono text-zinc-400">{Math.round(prog.fx.delayMix * 100)}%</span>
                </span>
                <input
                  type="range"
                  aria-label="Delay Mix"
                  min={0}
                  max={0.8}
                  step={0.01}
                  value={prog.fx.delayMix}
                  onChange={(e) =>
                    setProg((p) => ({ ...p, fx: { ...p.fx, delayMix: Number(e.target.value) } }))
                  }
                  className="w-full accent-red-500 cursor-pointer"
                />
              </label>
              <label className="block text-zinc-300">
                <span className="flex justify-between mb-0.5">
                  <span>Time</span>
                  <span className="font-mono text-zinc-400">{Math.round(prog.fx.delayTime * 1000)} ms</span>
                </span>
                <input
                  type="range"
                  aria-label="Delay Time"
                  min={0.08}
                  max={0.75}
                  step={0.01}
                  value={prog.fx.delayTime}
                  onChange={(e) =>
                    setProg((p) => ({ ...p, fx: { ...p.fx, delayTime: Number(e.target.value) } }))
                  }
                  className="w-full accent-red-500 cursor-pointer"
                />
              </label>
              <label className="block text-zinc-300">
                <span className="flex justify-between mb-0.5">
                  <span>Feedback</span>
                  <span className="font-mono text-zinc-400">{Math.round(prog.fx.delayFeedback * 100)}%</span>
                </span>
                <input
                  type="range"
                  aria-label="Delay Feedback"
                  min={0}
                  max={0.7}
                  step={0.01}
                  value={prog.fx.delayFeedback}
                  onChange={(e) =>
                    setProg((p) => ({ ...p, fx: { ...p.fx, delayFeedback: Number(e.target.value) } }))
                  }
                  className="w-full accent-red-500 cursor-pointer"
                />
              </label>
            </div>

            {/* Reverb */}
            <div className="bg-zinc-900/70 p-3 rounded-lg border border-zinc-800 space-y-2.5">
              <div className="flex justify-between items-center">
                <span className="font-bold text-red-400 tracking-wide">REVERB</span>
                <button
                  type="button"
                  aria-label="Reverb Power"
                  aria-pressed={prog.fx.reverbEnabled}
                  onClick={() =>
                    setProg((p) => ({ ...p, fx: { ...p.fx, reverbEnabled: !p.fx.reverbEnabled } }))
                  }
                  className={`px-2.5 py-0.5 rounded font-bold cursor-pointer ${
                    prog.fx.reverbEnabled ? 'bg-red-600 text-white' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {prog.fx.reverbEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
              <select
                aria-label="Reverb Route"
                value={prog.fx.reverbTarget}
                onChange={(e) =>
                  setProg((p) => ({ ...p, fx: { ...p.fx, reverbTarget: e.target.value as FxTarget } }))
                }
                className="w-full bg-zinc-950 border border-zinc-700 rounded p-1.5 text-xs uppercase text-zinc-200"
              >
                <option value="master">Route: Master</option>
                <option value="piano">Route: Piano Only</option>
                <option value="synth">Route: Synth Only</option>
                <option value="organ">Route: Organ Only</option>
              </select>
              <label className="block text-zinc-300">
                <span className="flex justify-between mb-0.5">
                  <span>Mix</span>
                  <span className="font-mono text-zinc-400">{Math.round(prog.fx.reverbMix * 100)}%</span>
                </span>
                <input
                  type="range"
                  aria-label="Reverb Mix"
                  min={0}
                  max={0.85}
                  step={0.01}
                  value={prog.fx.reverbMix}
                  onChange={(e) =>
                    setProg((p) => ({ ...p, fx: { ...p.fx, reverbMix: Number(e.target.value) } }))
                  }
                  className="w-full accent-red-500 cursor-pointer"
                />
              </label>
              <label className="block text-zinc-300">
                <span className="flex justify-between mb-0.5">
                  <span>Hall Size</span>
                  <span className="font-mono text-zinc-400">{prog.fx.reverbSize.toFixed(1)}s</span>
                </span>
                <input
                  type="range"
                  aria-label="Reverb Size"
                  min={0.5}
                  max={4.5}
                  step={0.1}
                  value={prog.fx.reverbSize}
                  onChange={(e) =>
                    setProg((p) => ({ ...p, fx: { ...p.fx, reverbSize: Number(e.target.value) } }))
                  }
                  className="w-full accent-red-500 cursor-pointer"
                />
              </label>
            </div>

            {/* Compressor */}
            <div className="bg-zinc-900/70 p-3 rounded-lg border border-zinc-800 space-y-2.5">
              <div className="flex justify-between items-center">
                <span className="font-bold text-red-400 tracking-wide">COMP</span>
                <button
                  type="button"
                  aria-label="Compressor Power"
                  aria-pressed={prog.fx.compEnabled}
                  onClick={() =>
                    setProg((p) => ({ ...p, fx: { ...p.fx, compEnabled: !p.fx.compEnabled } }))
                  }
                  className={`px-2.5 py-0.5 rounded font-bold cursor-pointer ${
                    prog.fx.compEnabled ? 'bg-red-600 text-white' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {prog.fx.compEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
              <select
                aria-label="Compressor Route"
                value={prog.fx.compTarget}
                onChange={(e) =>
                  setProg((p) => ({ ...p, fx: { ...p.fx, compTarget: e.target.value as FxTarget } }))
                }
                className="w-full bg-zinc-950 border border-zinc-700 rounded p-1.5 text-xs uppercase text-zinc-200"
              >
                <option value="master">Route: Master</option>
                <option value="piano">Route: Piano Only</option>
                <option value="synth">Route: Synth Only</option>
                <option value="organ">Route: Organ Only</option>
              </select>
              <label className="block text-zinc-300">
                <span className="flex justify-between mb-0.5">
                  <span>Amount</span>
                  <span className="font-mono text-zinc-400">{Math.round(prog.fx.compAmount * 100)}%</span>
                </span>
                <input
                  type="range"
                  aria-label="Compressor Amount"
                  min={0}
                  max={1}
                  step={0.01}
                  value={prog.fx.compAmount}
                  onChange={(e) =>
                    setProg((p) => ({ ...p, fx: { ...p.fx, compAmount: Number(e.target.value) } }))
                  }
                  className="w-full accent-red-500 cursor-pointer"
                />
              </label>
            </div>
          </div>
        )}

        {/* Playable Stage Chord Pads */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-zinc-400">
            <span className="font-semibold uppercase tracking-wider text-zinc-300">
              Stage Chord Pads
            </span>
            <span>Hold pads or play MIDI / Keybed · Mod Wheel switches Leslie Slow/Fast</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {STAGE_CHORDS.map((c) => {
              const active = !!heldChords[c.label];
              return (
                <button
                  key={c.label}
                  type="button"
                  aria-pressed={active}
                  onPointerDown={() => pressChord(c.label, c.notes)}
                  onPointerUp={() => releaseChord(c.label, c.notes)}
                  onPointerLeave={() => releaseChord(c.label, c.notes)}
                  onPointerCancel={() => releaseChord(c.label, c.notes)}
                  className={`py-3.5 rounded-lg border font-bold text-sm transition-colors cursor-pointer touch-none ${
                    active
                      ? 'bg-red-600/30 border-red-500 text-white shadow-inner'
                      : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-700 text-zinc-100'
                  }`}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>
    );
  }
);
