import React, { useEffect, useRef, useState } from 'react';
import { Zap, Play, Copy, Check, Sparkles } from 'lucide-react';
import {
  PRESET_PATCHES,
  sanitizePatch,
  type OscWaveType,
  type SynthPatch,
} from '../engine/patchDesigner';
import type { ArpPattern, ArpRate, MirrorMode } from '../engine/musicTheory';
import { mpcAudio } from '../engine/audioEngine';
import type { PadBankId } from '../engine/sequencerLogic';
import {
  buildPadScaleNotes,
  PITCH_CLASSES,
  SYNTH_PAD_SCALES,
  type SynthPadScaleId,
} from '../engine/synthToPads';

interface SynthAiScreenProps {
  selectedPadId?: string;
  isBouncingToPads?: boolean;
  onBounceSynthToPads?: (opts: {
    mode: 'single' | 'scale8' | 'scale16';
    bank: PadBankId;
    rootPitchClass: string;
    startOctave: number;
    scale: SynthPadScaleId;
    holdSec: number;
  }) => Promise<void> | void;
  patch: SynthPatch;
  aiEngineMode: 'builtin' | 'gemini';
  isDesigning: boolean;
  mirrorMode: MirrorMode;
  isLydianLatched: boolean;
  isLydianArpOn: boolean;
  lydianChordName: string;
  arpPattern: ArpPattern;
  arpRate: ArpRate;
  arpOctaves: 1 | 2;
  onAiEngineModeChange: (mode: 'builtin' | 'gemini') => void;
  onPromptDesign: (prompt: string) => Promise<void>;
  onLoadPreset: (presetKey: string) => void;
  onUpdatePatch: (next: SynthPatch) => void;
  onCycleMirror: () => void;
  onToggleLydianLatch: () => void;
  onToggleLydianArp: () => void;
  onArpPatternChange: (p: ArpPattern) => void;
  onArpRateChange: (r: ArpRate) => void;
  onArpOctavesChange: (o: 1 | 2) => void;
  onAuditionChord: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const STARTER_PROMPTS = [
  { label: '80s Analog Pad', prompt: 'Warm 80s analog pad with dreamy chorus and reverb' },
  { label: 'Acid Bass', prompt: 'Punchy dark acid synth bass with resonance' },
  { label: 'Glass Pluck', prompt: 'Crystal glass bell pluck with echo' },
  { label: '8-Bit Lead', prompt: 'Retro 8-bit square arcade lead' },
  { label: '+ Darker & Reverb', prompt: 'Make it darker and softer with more reverb' },
  { label: '+ Brighter & Punchy', prompt: 'Make it brighter and punchier' },
];

const KEYS_PRESETS = [
  { key: 'grandPianoLite', label: 'Grand Piano Lite' },
  { key: 'pianomix', label: 'Pianomix' },
  { key: 'pianopad', label: 'Pianopad' },
  { key: 'rhodesBasic', label: 'Rhodes Basic' },
  { key: 'rhodesMk1', label: 'Rhodes MK1' },
  { key: 'torusAum', label: 'Torus AUM Drone' },
];

const EDM_PRESETS = [
  { key: 'electronight', label: 'Electronight', genres: 'Retrowave · Dark Synthwave · Cyber Trance' },
  { key: 'acidParty', label: 'Acid Party', genres: 'Future Rave · Electro House · Techno · Acid Big Room' },
  { key: 'aliveMau5', label: 'Alive Mau5', genres: 'Progressive House · Electro Pop · Deadmau5-style' },
  { key: 'angryMan', label: 'Angry Man', genres: 'Dubstep · Neuro Bass · Dark Electro' },
  { key: 'asperasHelix', label: 'Asperas Helix', genres: 'Melodic Techno · Progressive EDM · Cinematic Electronica' },
  { key: 'blackAshes', label: 'Black Ashes', genres: 'Darkwave Bass · Techno · Industrial EDM' },
  { key: 'brassCarnival', label: 'Brass Carnival', genres: 'Funk House · Electro Swing · Brass EDM' },
  { key: 'brazilianFlow', label: 'Brazilian Flow', genres: 'Bass House · Funk Carioca · Tribal Groove' },
  { key: 'brokenBits', label: 'Broken Bits', genres: 'Glitch Hop · IDM · Experimental Bass' },
  { key: 'catchMe', label: 'Catch Me', genres: 'Future Bass · Chill EDM · Popwave' },
  { key: 'chasingCar', label: 'Chasing Car', genres: 'Progressive EDM · Melodic House · Festival Anthem' },
  { key: 'coinSweeper', label: 'Coin Sweeper', genres: '8-Bit EDM · Chiptune · Electro Pop' },
];

const BOUNCE_OCTAVES = [2, 3, 4];
const BOUNCE_LENGTHS_SEC = [0.5, 0.9, 1.6];
const BOUNCE_BANKS: PadBankId[] = ['A', 'B', 'C', 'D'];
const BOUNCE_SELECT_CLASS =
  'bg-[#141924] border border-[#293145] rounded px-1.5 py-1 text-xs text-[#e2e8f0] cursor-pointer';
const BOUNCE_BUTTON_CLASS =
  'px-2.5 py-1.5 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer';

export const SynthAiScreen: React.FC<SynthAiScreenProps> = ({
  selectedPadId,
  isBouncingToPads,
  onBounceSynthToPads,
  patch,
  aiEngineMode,
  isDesigning,
  mirrorMode,
  isLydianLatched,
  isLydianArpOn,
  lydianChordName,
  arpPattern,
  arpRate,
  arpOctaves,
  onAiEngineModeChange,
  onPromptDesign,
  onLoadPreset,
  onUpdatePatch,
  onCycleMirror,
  onToggleLydianLatch,
  onToggleLydianArp,
  onArpPatternChange,
  onArpRateChange,
  onArpOctavesChange,
  onAuditionChord,
  onNotify,
}) => {
  const [promptInput, setPromptInput] = useState('');
  const [jsonDraft, setJsonDraft] = useState(() => JSON.stringify(patch, null, 2));
  const [showJson, setShowJson] = useState(false);
  const [copied, setCopied] = useState(false);
  const scopeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rootPitchClass, setRootPitchClass] = useState('C');
  const [startOctave, setStartOctave] = useState(3);
  const [scale, setScale] = useState<SynthPadScaleId>('major');
  const [holdSec, setHoldSec] = useState(0.9);
  const [targetBank, setTargetBank] = useState<PadBankId>('D');
  const previewNotes = buildPadScaleNotes({ rootPitchClass, startOctave, scale, count: 8 });
  const bounceDisabled = isBouncingToPads || !onBounceSynthToPads;

  const handleBounce = (mode: 'single' | 'scale8' | 'scale16') => {
    onBounceSynthToPads?.({ mode, bank: targetBank, rootPitchClass, startOctave, scale, holdSec });
  };

  useEffect(() => {
    setJsonDraft(JSON.stringify(patch, null, 2));
  }, [patch]);

  // Live Oscilloscope loop
  useEffect(() => {
    let rafId = 0;
    const renderScope = () => {
      const canvas = scopeCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        const rect = canvas.getBoundingClientRect();
        if (ctx && rect.width > 10 && rect.height > 10) {
          const dpr = window.devicePixelRatio || 1;
          const w = Math.floor(rect.width);
          const h = Math.floor(rect.height);
          if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
            canvas.width = w * dpr;
            canvas.height = h * dpr;
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.fillStyle = '#090c12';
          ctx.fillRect(0, 0, w, h);

          ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, h / 2);
          ctx.lineTo(w, h / 2);
          ctx.stroke();

          if (mpcAudio.analyser && mpcAudio.waveformData && mpcAudio.ctx?.state === 'running') {
            mpcAudio.analyser.getFloatTimeDomainData(mpcAudio.waveformData);
            ctx.strokeStyle = '#f59e0b';
            ctx.lineWidth = 2;
            ctx.beginPath();
            const len = mpcAudio.waveformData.length;
            const stepX = w / len;
            for (let i = 0; i < len; i++) {
              const x = i * stepX;
              const y = (0.5 - mpcAudio.waveformData[i] * 0.44) * h;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.stroke();
          }
        }
      }
      rafId = requestAnimationFrame(renderScope);
    };
    rafId = requestAnimationFrame(renderScope);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = promptInput.trim();
    if (!cleaned) return;
    await onPromptDesign(cleaned);
  };

  const handleApplyJson = () => {
    try {
      const parsed = JSON.parse(jsonDraft);
      onUpdatePatch(sanitizePatch(parsed));
      onNotify('Custom JSON patch applied to synthesizer.', 'success');
    } catch {
      onNotify('Invalid JSON syntax. Check brackets and quotes.', 'error');
    }
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(jsonDraft);
      setCopied(true);
      onNotify('Patch JSON copied to clipboard.', 'success');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Copy failed. Select text manually.', 'error');
    }
  };

  return (
    <div className="flex flex-col gap-3.5 h-full">
      {/* Header: Active Patch + Engine Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-sm font-semibold text-[#f1f5f9] truncate">
            AI Synth Engine · <span data-testid="active-patch-name">{patch.name}</span>
          </h2>
          <p className="text-xs text-[#8894aa] truncate mt-0.5">{patch.description}</p>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex items-center bg-[#0c0f16] border border-[#222836] rounded p-0.5">
            <button
              type="button"
              onClick={() => onAiEngineModeChange('builtin')}
              aria-pressed={aiEngineMode === 'builtin'}
              className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                aiEngineMode === 'builtin'
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-[#8c97ad] hover:text-white'
              }`}
            >
              Instant AI
            </button>
            <button
              type="button"
              onClick={() => onAiEngineModeChange('gemini')}
              aria-pressed={aiEngineMode === 'gemini'}
              className={`px-2.5 py-1 rounded text-[11px] font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
                aiEngineMode === 'gemini'
                  ? 'bg-rose-600 text-white font-semibold'
                  : 'text-[#8c97ad] hover:text-white'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              <span>Gemini AI</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowJson((v) => !v)}
            className={`px-2.5 py-1.5 rounded text-xs font-mono border whitespace-nowrap shrink-0 cursor-pointer ${
              showJson
                ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                : 'bg-[#1a202d] border-[#2a3142] text-[#a7b3c9] hover:text-white'
            }`}
          >
            {showJson ? 'Controls' : 'JSON Patch'}
          </button>
        </div>
      </div>

      {/* Prompt Console */}
      <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2">
        <label htmlFor="synth-prompt-input" className="sr-only">
          Describe instrument sound or refinement
        </label>
        <input
          id="synth-prompt-input"
          type="text"
          value={promptInput}
          onChange={(e) => setPromptInput(e.target.value)}
          placeholder='Describe a patch ("Warm 80s analog pad", "Punchy acid bass", "make it darker")'
          className="flex-1 bg-[#0a0d14] border border-[#283044] rounded-md px-3 py-2 text-xs sm:text-sm text-[#f1f5f9] placeholder-[#606c82] focus:outline-none focus:border-amber-400"
        />
        <button
          type="submit"
          disabled={isDesigning}
          className="px-4 py-2 rounded-md bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Zap className="w-3.5 h-3.5" />
          <span>{isDesigning ? 'Designing...' : 'Design Patch'}</span>
        </button>
      </form>

      {/* Starter Chips & Piano/Rhodes Presets */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-1.5">
          {STARTER_PROMPTS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={() => {
                setPromptInput(chip.prompt);
                onPromptDesign(chip.prompt);
              }}
              className="px-2.5 py-1 rounded bg-[#181d2a] hover:bg-[#232b3e] border border-[#272f42] text-[11px] font-medium text-[#cbd4e6] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {chip.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#1e2432]">
          <span className="text-[11px] font-medium text-[#8b96ac] mr-1">Keys &amp; Rhodes:</span>
          {KEYS_PRESETS.map((pr) => {
            const isActive = PRESET_PATCHES[pr.key]?.name === patch.name;
            return (
              <button
                key={pr.key}
                type="button"
                onClick={() => onLoadPreset(pr.key)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'bg-[#191d28] hover:bg-[#242a3a] border border-amber-500/25 text-amber-200'
                }`}
              >
                {pr.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#1e2432]">
          <span className="text-[11px] font-medium text-[#8b96ac] mr-1">EDM &amp; Electronic:</span>
          {EDM_PRESETS.map((pr) => {
            const isActive = PRESET_PATCHES[pr.key]?.name === patch.name;
            return (
              <button
                key={pr.key}
                type="button"
                title={pr.genres}
                onClick={() => onLoadPreset(pr.key)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-sky-500 text-slate-950 font-semibold'
                    : 'bg-[#191d28] hover:bg-[#242a3a] border border-sky-500/25 text-sky-200'
                }`}
              >
                {pr.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Performance Strip: Mirror, Lydian Latch, Lydian Arp, Audition + Oscilloscope */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-2.5 items-stretch">
        <div className="xl:col-span-8 bg-[#0d1018] border border-[#1f2533] rounded-md p-2.5 flex flex-col justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onCycleMirror}
              aria-pressed={mirrorMode !== 'off'}
              className={`px-2.5 py-1.5 rounded text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                mirrorMode === 'off'
                  ? 'bg-[#1a202e] text-[#b9c3d6] border border-[#2a3245]'
                  : mirrorMode === 'mirror'
                    ? 'bg-fuchsia-600 text-white'
                    : 'bg-fuchsia-500 text-white'
              }`}
            >
              Mirror: {mirrorMode === 'off' ? 'OFF' : mirrorMode === 'mirror' ? 'D–A♭' : 'Dual'}
            </button>

            <button
              type="button"
              onClick={onToggleLydianLatch}
              aria-pressed={isLydianLatched}
              className={`px-2.5 py-1.5 rounded text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                isLydianLatched
                  ? 'bg-violet-600 text-white'
                  : 'bg-[#1a202e] text-[#c7d0e2] border border-[#2a3245]'
              }`}
            >
              {isLydianLatched ? `Lydian: ${lydianChordName}` : 'Lydian Latch'}
            </button>

            <button
              type="button"
              onClick={onToggleLydianArp}
              aria-pressed={isLydianArpOn}
              className={`px-2.5 py-1.5 rounded text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                isLydianArpOn
                  ? 'bg-sky-500 text-slate-950'
                  : 'bg-[#1a202e] text-[#c7d0e2] border border-[#2a3245]'
              }`}
            >
              {isLydianArpOn ? 'Arp: ON' : 'Lydian Arp'}
            </button>

            <button
              type="button"
              onClick={onAuditionChord}
              className="ml-auto px-2.5 py-1.5 rounded bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-500/40 text-emerald-200 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3 h-3 fill-current" />
              <span>Audition</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <label className="flex items-center gap-1.5 text-[#8c97ad]">
              <span>Pattern</span>
              <select
                value={arpPattern}
                onChange={(e) => onArpPatternChange(e.target.value as ArpPattern)}
                className="bg-[#141924] border border-[#293145] rounded px-1.5 py-1 text-xs text-[#e2e8f0] cursor-pointer"
              >
                <option value="up">Up</option>
                <option value="down">Down</option>
                <option value="updown">Up-Down</option>
                <option value="random">Random</option>
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-[#8c97ad]">
              <span>Rate</span>
              <select
                value={arpRate}
                onChange={(e) => onArpRateChange(e.target.value as ArpRate)}
                className="bg-[#141924] border border-[#293145] rounded px-1.5 py-1 text-xs text-[#e2e8f0] cursor-pointer"
              >
                <option value="4n">1/4</option>
                <option value="8n">1/8</option>
                <option value="16n">1/16</option>
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-[#8c97ad]">
              <span>Oct</span>
              <select
                value={arpOctaves}
                onChange={(e) => onArpOctavesChange(Number(e.target.value) as 1 | 2)}
                className="bg-[#141924] border border-[#293145] rounded px-1.5 py-1 text-xs text-[#e2e8f0] cursor-pointer"
              >
                <option value={1}>1 Oct</option>
                <option value={2}>2 Oct</option>
              </select>
            </label>
          </div>
        </div>

        <div className="xl:col-span-4 rounded-md border border-[#1f2533] bg-[#090c12] overflow-hidden min-h-[76px] relative">
          <canvas ref={scopeCanvasRef} data-testid="synth-oscilloscope" className="block w-full h-full" />
          <span className="absolute bottom-1 right-2 font-mono text-[10px] text-[#667289] pointer-events-none">
            Live Scope
          </span>
        </div>
      </div>

      {/* Send Synth to Pads: render the current patch onto MPC pads */}
      <section
        aria-labelledby="send-synth-heading"
        aria-busy={isBouncingToPads}
        className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2.5 flex flex-col gap-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="send-synth-heading" className="text-xs font-semibold text-[#f1f5f9]">
            Send Synth to Pads
          </h3>
          <span
            data-testid="bounce-synth-preview"
            className="rounded-full border border-amber-500/30 bg-[#090c12] px-2.5 py-0.5 font-mono text-[11px] text-amber-200"
          >
            {previewNotes.join(' · ')}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <label className="flex items-center gap-1.5 text-[#8c97ad]">
            <span>Key</span>
            <select
              value={rootPitchClass}
              onChange={(e) => setRootPitchClass(e.target.value)}
              className={BOUNCE_SELECT_CLASS}
            >
              {PITCH_CLASSES.map((pc) => (
                <option key={pc} value={pc}>
                  {pc}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-1.5 text-[#8c97ad]">
            <span>Octave</span>
            <select
              value={startOctave}
              onChange={(e) => setStartOctave(Number(e.target.value))}
              className={BOUNCE_SELECT_CLASS}
            >
              {BOUNCE_OCTAVES.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-1.5 text-[#8c97ad]">
            <span>Scale</span>
            <select
              value={scale}
              onChange={(e) => setScale(e.target.value as SynthPadScaleId)}
              className={BOUNCE_SELECT_CLASS}
            >
              {SYNTH_PAD_SCALES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-1.5 text-[#8c97ad]">
            <span>Length</span>
            <select value={holdSec} onChange={(e) => setHoldSec(Number(e.target.value))} className={BOUNCE_SELECT_CLASS}>
              {BOUNCE_LENGTHS_SEC.map((len) => (
                <option key={len} value={len}>
                  {len}s
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-1.5 text-[#8c97ad]">
            <span>Target Bank</span>
            <select
              value={targetBank}
              onChange={(e) => setTargetBank(e.target.value as PadBankId)}
              className={BOUNCE_SELECT_CLASS}
            >
              {BOUNCE_BANKS.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="bounce-synth-single"
            disabled={bounceDisabled}
            onClick={() => handleBounce('single')}
            className={BOUNCE_BUTTON_CLASS}
          >
            1 Pad ({selectedPadId ?? 'A01'})
          </button>
          <button
            type="button"
            data-testid="bounce-synth-8"
            disabled={bounceDisabled}
            onClick={() => handleBounce('scale8')}
            className={BOUNCE_BUTTON_CLASS}
          >
            8 Pads ({previewNotes[0]}–{previewNotes[7]})
          </button>
          <button
            type="button"
            data-testid="bounce-synth-16"
            disabled={bounceDisabled}
            onClick={() => handleBounce('scale16')}
            className={BOUNCE_BUTTON_CLASS}
          >
            16 Pads (Bank {targetBank})
          </button>
          {isBouncingToPads && (
            <span role="status" className="text-[11px] text-[#8c97ad]">
              Rendering...
            </span>
          )}
        </div>
      </section>

      {/* Bottom Area: Synth Engine Sliders OR Editable JSON Patch Schema */}
      {showJson ? (
        <div className="flex flex-col gap-2 flex-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#9aa5ba]">Structured JSON Patch Schema</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleApplyJson}
                className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold cursor-pointer"
              >
                Apply JSON
              </button>
              <button
                type="button"
                onClick={handleCopyJson}
                className="px-2.5 py-1 rounded bg-[#1b202e] hover:bg-[#252d40] border border-[#2d3548] text-xs text-[#d4dceb] flex items-center gap-1 cursor-pointer"
              >
                {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>
          <textarea
            aria-label="JSON Patch Editor"
            value={jsonDraft}
            onChange={(e) => setJsonDraft(e.target.value)}
            spellCheck={false}
            className="flex-1 min-h-[150px] w-full rounded-md bg-[#090c12] border border-[#242b3c] p-2.5 font-mono text-xs text-emerald-300 leading-relaxed focus:outline-none focus:border-amber-400 resize-none"
          />
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2 flex flex-col justify-between">
            <label htmlFor="synth-osc" className="text-[11px] text-[#96a2b8] mb-1">Oscillator</label>
            <select
              id="synth-osc"
              value={patch.oscillator.type}
              onChange={(e) =>
                onUpdatePatch({
                  ...patch,
                  oscillator: { ...patch.oscillator, type: e.target.value as OscWaveType },
                })
              }
              className="bg-[#141824] border border-[#2a3142] rounded px-1.5 py-1 text-xs text-[#e2e8f0] cursor-pointer"
            >
              <option value="fatsawtooth">Fat Sawtooth</option>
              <option value="sawtooth">Sawtooth</option>
              <option value="fattriangle">Fat Triangle</option>
              <option value="triangle">Triangle</option>
              <option value="fatsquare">Fat Square</option>
              <option value="square">Square</option>
              <option value="sine">Sine</option>
            </select>
          </div>

          <div className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2">
            <div className="flex justify-between text-[11px] mb-1">
              <label htmlFor="synth-cutoff" className="text-[#96a2b8]">Cutoff</label>
              <span className="font-mono text-amber-300 tabular-nums">{Math.round(patch.filter.frequency)}Hz</span>
            </div>
            <input
              id="synth-cutoff"
              type="range"
              min={100}
              max={12000}
              step={10}
              value={patch.filter.frequency}
              onChange={(e) =>
                onUpdatePatch({
                  ...patch,
                  filter: { ...patch.filter, frequency: Number(e.target.value) },
                })
              }
              className="studio-slider w-full"
            />
          </div>

          <div className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2">
            <div className="flex justify-between text-[11px] mb-1">
              <label htmlFor="synth-res" className="text-[#96a2b8]">Resonance</label>
              <span className="font-mono text-amber-300 tabular-nums">{patch.filter.Q.toFixed(1)}</span>
            </div>
            <input
              id="synth-res"
              type="range"
              min={0.5}
              max={14}
              step={0.1}
              value={patch.filter.Q}
              onChange={(e) =>
                onUpdatePatch({
                  ...patch,
                  filter: { ...patch.filter, Q: Number(e.target.value) },
                })
              }
              className="studio-slider w-full"
            />
          </div>

          <div className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2">
            <div className="flex justify-between text-[11px] mb-1">
              <label htmlFor="synth-attack" className="text-[#96a2b8]">Attack</label>
              <span className="font-mono text-amber-300 tabular-nums">{patch.envelope.attack.toFixed(2)}s</span>
            </div>
            <input
              id="synth-attack"
              type="range"
              min={0.005}
              max={2.0}
              step={0.005}
              value={patch.envelope.attack}
              onChange={(e) =>
                onUpdatePatch({
                  ...patch,
                  envelope: { ...patch.envelope, attack: Number(e.target.value) },
                })
              }
              className="studio-slider w-full"
            />
          </div>

          <div className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2">
            <div className="flex justify-between text-[11px] mb-1">
              <label htmlFor="synth-release" className="text-[#96a2b8]">Release</label>
              <span className="font-mono text-amber-300 tabular-nums">{patch.envelope.release.toFixed(2)}s</span>
            </div>
            <input
              id="synth-release"
              type="range"
              min={0.05}
              max={4.0}
              step={0.05}
              value={patch.envelope.release}
              onChange={(e) =>
                onUpdatePatch({
                  ...patch,
                  envelope: { ...patch.envelope, release: Number(e.target.value) },
                })
              }
              className="studio-slider w-full"
            />
          </div>

          <div className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2">
            <div className="flex justify-between text-[11px] mb-1">
              <label htmlFor="synth-chorus" className="text-[#96a2b8]">Chorus</label>
              <span className="font-mono text-amber-300 tabular-nums">{Math.round(patch.effects.chorus * 100)}%</span>
            </div>
            <input
              id="synth-chorus"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={patch.effects.chorus}
              onChange={(e) =>
                onUpdatePatch({
                  ...patch,
                  effects: { ...patch.effects, chorus: Number(e.target.value) },
                })
              }
              className="studio-slider w-full"
            />
          </div>

          <div className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2">
            <div className="flex justify-between text-[11px] mb-1">
              <label htmlFor="synth-delay" className="text-[#96a2b8]">Delay</label>
              <span className="font-mono text-amber-300 tabular-nums">{Math.round(patch.effects.delay * 100)}%</span>
            </div>
            <input
              id="synth-delay"
              type="range"
              min={0}
              max={0.8}
              step={0.01}
              value={patch.effects.delay}
              onChange={(e) =>
                onUpdatePatch({
                  ...patch,
                  effects: { ...patch.effects, delay: Number(e.target.value) },
                })
              }
              className="studio-slider w-full"
            />
          </div>

          <div className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2">
            <div className="flex justify-between text-[11px] mb-1">
              <label htmlFor="synth-reverb" className="text-[#96a2b8]">Reverb</label>
              <span className="font-mono text-amber-300 tabular-nums">{Math.round(patch.effects.reverb * 100)}%</span>
            </div>
            <input
              id="synth-reverb"
              type="range"
              min={0}
              max={0.95}
              step={0.01}
              value={patch.effects.reverb}
              onChange={(e) =>
                onUpdatePatch({
                  ...patch,
                  effects: { ...patch.effects, reverb: Number(e.target.value) },
                })
              }
              className="studio-slider w-full"
            />
          </div>
        </div>
      )}
    </div>
  );
};
