import React, { useEffect, useRef, useState } from 'react';
import {
  ANALOG_PRESETS,
  AnalogPolySynth,
  type AnalogPolyPatch,
  type AnalogWave,
} from '../engine/synth/analogPoly';
import { mpcAudio } from '../engine/audioEngine';

export interface AnalogPolyPanelProps {
  /** Optional external destination (e.g. MadFilterNode.input). Falls back to Submix 1 / speakers. */
  destination?: AudioNode | null;
  ensureAudioReady: () => boolean | void;
}

const DEMO_CHORDS = [
  { label: 'Dm9', notes: [50, 53, 57, 60, 64] },
  { label: 'G13', notes: [55, 59, 62, 65, 69] },
  { label: 'Cmaj9', notes: [48, 52, 55, 59, 62] },
  { label: 'Am11', notes: [45, 52, 55, 60, 62] },
];

export const AnalogPolyPanel: React.FC<AnalogPolyPanelProps> = ({
  destination,
  ensureAudioReady,
}) => {
  const [patch, setPatch] = useState<AnalogPolyPatch>(ANALOG_PRESETS[0]);
  const [tab, setTab] = useState<'osc' | 'filter' | 'fx'>('osc');
  const [activeChord, setActiveChord] = useState<string | null>(null);
  const engineRef = useRef<AnalogPolySynth | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);

  const ensureEngine = (): AnalogPolySynth | null => {
    ensureAudioReady();
    const ctx = mpcAudio.ctx;
    if (!ctx) return null;
    if (engineRef.current && ctxRef.current === ctx) return engineRef.current;
    engineRef.current?.dispose();
    const dest = destination ?? mpcAudio.getSubmixBus('sub1') ?? ctx.destination;
    const engine = new AnalogPolySynth(ctx, patch, dest);
    engineRef.current = engine;
    ctxRef.current = ctx;
    return engine;
  };

  useEffect(() => {
    engineRef.current?.setPatch(patch);
  }, [patch]);

  useEffect(() => {
    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [destination]);

  const update = <K extends keyof AnalogPolyPatch>(key: K, value: AnalogPolyPatch[K]) => {
    setPatch((p) => ({ ...p, [key]: value }));
  };

  const renderSlider = (
    label: string,
    key: keyof AnalogPolyPatch,
    min: number,
    max: number,
    step: number,
    unit = '',
  ) => {
    const val = patch[key] as number;
    return (
      <label key={String(key)} className="block text-[11px] text-[#cbd5e1]">
        <div className="flex justify-between mb-0.5">
          <span className="uppercase tracking-wider text-[#9aa7bf] text-[10px]">{label}</span>
          <span className="font-mono text-sky-300 text-[10px]">
            {step < 0.1 ? val.toFixed(2) : Math.round(val)}
            {unit}
          </span>
        </div>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={val}
          onChange={(e) => update(key, Number(e.target.value) as never)}
          className="w-full accent-sky-400 cursor-pointer"
        />
      </label>
    );
  };

  return (
    <div className="flex flex-col gap-3" data-testid="analog-poly-panel">
      {/* Header + Presets */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold tracking-wider text-sky-400 flex items-center gap-2">
          <span>OB-6 ANALOG POLY</span>
          <span className="font-mono text-[10px] font-normal text-[#7b879e]">8-VOICE</span>
        </div>
        <div className="flex flex-wrap gap-1">
          {ANALOG_PRESETS.map((preset) => (
            <button
              key={preset.name}
              type="button"
              aria-pressed={patch.name === preset.name}
              onClick={() => setPatch(preset)}
              className={`px-2 py-1 rounded text-[10px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                patch.name === preset.name
                  ? 'bg-sky-500 border-sky-400 text-slate-950 font-bold'
                  : 'bg-[#141824] border-[#222836] text-[#9aa7bf] hover:text-white'
              }`}
            >
              {preset.name}
            </button>
          ))}
        </div>
      </div>

      {/* Section Tabs */}
      <div className="grid grid-cols-3 gap-1.5">
        {(['osc', 'filter', 'fx'] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={tab === t}
            onClick={() => setTab(t)}
            className={`py-1.5 rounded text-[11px] font-semibold uppercase tracking-wide border transition-colors cursor-pointer ${
              tab === t
                ? 'bg-[#e8ecf4] border-[#e8ecf4] text-[#0b0d12]'
                : 'bg-[#141824] border-[#222836] text-[#8e9ab0] hover:text-white'
            }`}
          >
            {t === 'osc' ? 'Dual Osc & Slop' : t === 'filter' ? 'Filter & Env' : 'Chorus & Spread'}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="bg-[#0b0e15] p-3 rounded-md border border-[#1f2636]">
        {tab === 'osc' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-2.5">
              <div className="text-[10px] font-mono uppercase text-[#7b879e]">Osc 1 Wave</div>
              <div className="flex gap-1">
                {(['sawtooth', 'square', 'triangle'] as AnalogWave[]).map((w) => (
                  <button
                    key={w}
                    type="button"
                    aria-pressed={patch.osc1Wave === w}
                    onClick={() => update('osc1Wave', w)}
                    className={`flex-1 py-1 rounded text-[10px] font-mono uppercase border cursor-pointer ${
                      patch.osc1Wave === w
                        ? 'bg-sky-500/20 text-sky-300 border-sky-500/60'
                        : 'bg-[#141824] text-[#7b879e] border-[#222836]'
                    }`}
                  >
                    {w.slice(0, 3)}
                  </button>
                ))}
              </div>
              {renderSlider('Osc 2 Semi', 'osc2Semi', -12, 12, 1, ' st')}
              {renderSlider('Osc Mix', 'oscMix', 0, 1, 0.01)}
              {renderSlider('Sub Level', 'subLevel', 0, 1, 0.01)}
            </div>

            <div className="space-y-2.5">
              <div className="text-[10px] font-mono uppercase text-[#7b879e]">Osc 2 Wave</div>
              <div className="flex gap-1">
                {(['sawtooth', 'square', 'triangle'] as AnalogWave[]).map((w) => (
                  <button
                    key={w}
                    type="button"
                    aria-pressed={patch.osc2Wave === w}
                    onClick={() => update('osc2Wave', w)}
                    className={`flex-1 py-1 rounded text-[10px] font-mono uppercase border cursor-pointer ${
                      patch.osc2Wave === w
                        ? 'bg-sky-500/20 text-sky-300 border-sky-500/60'
                        : 'bg-[#141824] text-[#7b879e] border-[#222836]'
                    }`}
                  >
                    {w.slice(0, 3)}
                  </button>
                ))}
              </div>
              {renderSlider('Osc 2 Detune', 'osc2Detune', 0, 40, 1, ' ct')}
              {renderSlider('Analog Slop', 'slop', 0, 1, 0.01)}
            </div>
          </div>
        )}

        {tab === 'filter' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-2">
              {renderSlider('Cutoff', 'cutoff', 120, 10000, 10, ' Hz')}
              {renderSlider('Resonance', 'reso', 0.5, 14, 0.1)}
              {renderSlider('Filter Env Amt', 'filterEnvAmt', 0, 7500, 20, ' Hz')}
              {renderSlider('Filter Attack', 'fAttack', 0.004, 1.5, 0.01, 's')}
              {renderSlider('Filter Decay', 'fDecay', 0.05, 2.0, 0.02, 's')}
            </div>
            <div className="space-y-2">
              {renderSlider('Amp Attack', 'aAttack', 0.004, 1.5, 0.01, 's')}
              {renderSlider('Amp Decay', 'aDecay', 0.05, 2.0, 0.02, 's')}
              {renderSlider('Amp Sustain', 'aSustain', 0.05, 1, 0.01)}
              {renderSlider('Amp Release', 'aRelease', 0.05, 2.5, 0.02, 's')}
              {renderSlider('Filter Sustain', 'fSustain', 0, 1, 0.01)}
            </div>
          </div>
        )}

        {tab === 'fx' && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {renderSlider('Chorus Mix', 'chorusMix', 0, 1, 0.01)}
            {renderSlider('Chorus Rate', 'chorusRate', 0.2, 3.5, 0.05, ' Hz')}
            {renderSlider('Voice Spread', 'voiceSpread', 0, 1, 0.01)}
          </div>
        )}
      </div>

      {/* Playable Chord Pads */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {DEMO_CHORDS.map((c) => {
          const isHeld = activeChord === c.label;
          return (
            <button
              key={c.label}
              type="button"
              onPointerDown={() => {
                const engine = ensureEngine();
                if (!engine) return;
                setActiveChord(c.label);
                c.notes.forEach((n) => engine.noteOn(n, 0.85));
              }}
              onPointerUp={() => {
                setActiveChord(null);
                c.notes.forEach((n) => engineRef.current?.noteOff(n));
              }}
              onPointerLeave={() => {
                if (isHeld) {
                  setActiveChord(null);
                  c.notes.forEach((n) => engineRef.current?.noteOff(n));
                }
              }}
              className={`py-3 rounded-md border font-mono font-bold text-xs transition-colors cursor-pointer ${
                isHeld
                  ? 'bg-sky-500/30 border-sky-400 text-white'
                  : 'bg-[#141824] hover:bg-[#1c2333] border-[#222836] text-[#e8ecf4]'
              }`}
            >
              {c.label}
            </button>
          );
        })}
      </div>
    </div>
  );
};
