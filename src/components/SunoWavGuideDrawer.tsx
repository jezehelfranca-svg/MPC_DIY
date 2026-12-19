import React, { useMemo, useState } from 'react';
import { Check, ChevronDown, Copy } from 'lucide-react';
import {
  SUNO_STEM_OPTIONS,
  SUNO_TEMPLATES,
  buildBankCSliceSnippet,
  calcLoopDurationSec,
  estimatePcm16Size,
  formatBytes,
  formatSunoStemFilename,
} from '../engine/harmony/sunoTemplate';
import { getGenrePreset, type GenrePreset } from '../engine/harmony/genrePresets';

export interface SunoWavGuideDrawerProps {
  currentBpm: number;
  currentKey: string;
  activePresetId: string | null;
  onApplyPreset: (preset: GenrePreset) => void;
}

const CHECKLIST_ITEMS = [
  {
    id: 'steady-bpm',
    title: 'Verify steady BPM before trimming',
    sub: 'Skip rubato intros, outros, and slowdowns; a 1% drift pushes bar 4 off-grid.',
  },
  {
    id: 'hpf-mono',
    title: 'High-pass upper stems & keep bass mono',
    sub: 'Strip melodic notes below C3 (MIDI 48) and apply a ~38 Hz HPF so the kick sub stays clean.',
  },
  {
    id: 'timing',
    title: 'Check Bass ↔ Kick timing after stem swaps',
    sub: 'Real Suno kicks often sit laid-back compared to quantized MIDI (e.g. −54.3 ms lead in Burrow).',
  },
  {
    id: 'test-counts',
    title: 'Keep genrePresets.test.ts counts synced',
    sub: 'Lines 25–26 assert exact GENRE_PRESETS length and unique ID count (currently 17).',
  },
] as const;

export const SunoWavGuideDrawer: React.FC<SunoWavGuideDrawerProps> = ({
  currentBpm,
  currentKey,
  activePresetId,
  onApplyPreset,
}) => {
  const [name, setName] = useState('burrow');
  const [bpm, setBpm] = useState<number>(currentBpm);
  const [key, setKey] = useState<string>(currentKey.toLowerCase());
  const [bars, setBars] = useState<1 | 2 | 4>(2);
  const [stem, setStem] = useState<string>('drums');
  const [channels, setChannels] = useState<1 | 2>(2);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [openPitfall, setOpenPitfall] = useState<'full' | 'keylock' | null>(null);

  const durationSec = useMemo(() => calcLoopDurationSec(bars, bpm, 4), [bars, bpm]);
  const size = useMemo(
    () => estimatePcm16Size({ durationSec, sampleRate: 44100, channels }),
    [durationSec, channels],
  );
  const filename = useMemo(
    () => formatSunoStemFilename({ name, bpm, key, bars, stem }),
    [name, bpm, key, bars, stem],
  );
  const audioId = useMemo(() => {
    const base = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 16) || 'loop';
    return `aud_${base}_${bars}b`;
  }, [name, bars]);
  const snippet = useMemo(
    () => buildBankCSliceSnippet({ audioId, sampleRate: 44100, channels, durationSec, sliceCount: 4 }),
    [audioId, channels, durationSec],
  );

  const copyText = (id: string, text: string) => {
    try {
      void navigator.clipboard?.writeText(text);
    } catch {
      /* clipboard may be blocked in restricted frames */
    }
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1400);
  };

  const sizeTone = size.exceedsDriveCap
    ? 'text-rose-300 border-rose-500/40 bg-rose-500/10'
    : size.exceedsTarget
      ? 'text-amber-300 border-amber-500/40 bg-amber-500/10'
      : 'text-emerald-300 border-emerald-500/35 bg-emerald-500/10';

  const inputCls =
    'w-full min-w-0 rounded border border-[#222836] bg-[#141824] px-2 py-1 text-[11px] font-mono text-[#e8ecf4] focus:border-sky-500 focus:outline-none';

  return (
    <div
      data-testid="suno-wav-guide-drawer"
      className="mt-1 rounded border border-[#222836] bg-[#0b0d12] p-3 flex flex-col gap-3 text-[11px] text-[#cbd5e1]"
    >
      {/* Header + key rules */}
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#1c2230] pb-2">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
            Suno Reusable WAV Template + Harmony Lab Guide
          </div>
          <p className="text-[11px] text-[#8e9ab0] mt-0.5">
            Pair bar-locked 1–4 bar Suno WAV loops (groove &amp; grit) with editable Harmony Lab MIDI presets (schemaVersion 2 · 960 PPQ).
          </p>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px] font-mono shrink-0">
          <div className="rounded border border-[#222836] bg-[#141824] px-2 py-1">
            <span className="text-[#e8ecf4] font-semibold">1–4</span> <span className="text-[#7b879e]">bars</span>
          </div>
          <div className="rounded border border-[#222836] bg-[#141824] px-2 py-1">
            <span className="text-[#e8ecf4] font-semibold">&lt;2.5MB</span> <span className="text-[#7b879e]">b64</span>
          </div>
          <div className="rounded border border-[#222836] bg-[#141824] px-2 py-1">
            <span className="text-[#e8ecf4] font-semibold">~7MB</span> <span className="text-[#7b879e]">cap</span>
          </div>
          <div className="rounded border border-[#222836] bg-[#141824] px-2 py-1">
            <span className="text-[#e8ecf4] font-semibold">960</span> <span className="text-[#7b879e]">PPQ</span>
          </div>
        </div>
      </div>

      {/* Audio vs MIDI split */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        <div className="rounded border border-[#222836] bg-[#111520] p-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-rose-300 mb-1">
            Suno WAV Templates · Keep Groove &amp; Grit
          </div>
          <ul className="space-y-0.5 text-[#9aa7bf] list-disc list-inside">
            <li>Drum pockets, brushed snares, and breakbeat bounce</li>
            <li>Percussion loops, vinyl crackle, and room air</li>
            <li>Vocal chops, hums, and short one-shot phrases</li>
          </ul>
        </div>
        <div className="rounded border border-[#222836] bg-[#111520] p-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-300 mb-1">
            Harmony Lab MIDI · Keep Harmony Editable
          </div>
          <ul className="space-y-0.5 text-[#9aa7bf] list-disc list-inside">
            <li>Rootless/spread voicings and extensions</li>
            <li>Monophonic basslines locked to the kick grid</li>
            <li>Zero-artifact key transpose &amp; instant <code className="text-sky-200">sd:*</code> swaps</li>
          </ul>
        </div>
      </div>

      {/* Tier 3: CRTE Granular Tonal Pool */}
      <div className="rounded border border-sky-500/35 bg-sky-500/5 p-2.5 flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-sky-300">
            Tier 3 · CRTE Granular Tonal Pool (Library-as-Instrument)
          </span>
          <span className="text-[10px] font-mono text-[#9aa7bf]">
            Open the <strong className="text-[#e8ecf4]">CRTE Granular</strong> tab
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[10px]">
          <div className="rounded border border-[#222836] bg-[#0e121b] p-2">
            <div className="font-semibold text-amber-200 mb-0.5">Tier 1 · Harmony Lab MIDI</div>
            <p className="text-[#9aa7bf]">Chords, bass, keys, transposition, and <code>sd:*</code> presets.</p>
          </div>
          <div className="rounded border border-[#222836] bg-[#0e121b] p-2">
            <div className="font-semibold text-rose-200 mb-0.5">Tier 2 · 1–4 Bar WAV Loops</div>
            <p className="text-[#9aa7bf]">Drum pockets, grit, and Bank C vocal chops (<code>chokeGroup: 3</code>).</p>
          </div>
          <div className="rounded border border-[#222836] bg-[#0e121b] p-2">
            <div className="font-semibold text-sky-200 mb-0.5">Tier 3 · CRTE Tonal Pool</div>
            <p className="text-[#9aa7bf]">Pitch-mapped 2D sonic map with Circle A/B morphing; bounce 2–4B back to pads.</p>
          </div>
        </div>
        <p className="text-[10px] text-[#9aa7bf]">
          <strong className="text-[#e8ecf4]">Folder prep:</strong> Split exports into <code>drums_noise/</code> (grooves, percussion, foley) and <code>tonal_pool/</code> (dry pitched stems &amp; one-shots for clean YIN pitch detection).
        </p>
      </div>

      {/* Interactive Loop Length & Sizing Calculator */}
      <div className="rounded border border-[#222836] bg-[#111520] p-2.5 flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#cbd5e1]">
            Loop Length, Filename &amp; PCM16 Size Calculator
          </span>
          <div className="inline-flex items-center gap-1">
            {([1, 2, 4] as const).map((b) => (
              <button
                key={b}
                type="button"
                aria-pressed={bars === b}
                onClick={() => setBars(b)}
                className={`px-2 py-0.5 rounded border text-[10px] font-mono cursor-pointer ${
                  bars === b
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-[#222836] bg-[#141824] text-[#8e9ab0] hover:text-white'
                }`}
              >
                {b}B
              </button>
            ))}
            <button
              type="button"
              onClick={() => setChannels((c) => (c === 2 ? 1 : 2))}
              className="ml-1 px-2 py-0.5 rounded border border-[#222836] bg-[#141824] text-[10px] font-mono text-sky-300 hover:border-sky-400 cursor-pointer"
            >
              {channels === 2 ? 'Stereo' : 'Mono'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <label className="flex flex-col gap-0.5 text-[10px] text-[#7b879e]">
            Template Name
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
          </label>
          <label className="flex flex-col gap-0.5 text-[10px] text-[#7b879e]">
            BPM
            <input
              type="number"
              min={20}
              max={300}
              step={0.1}
              value={bpm}
              onChange={(e) => setBpm(Number(e.target.value) || 120)}
              className={inputCls}
            />
          </label>
          <label className="flex flex-col gap-0.5 text-[10px] text-[#7b879e]">
            Key
            <input type="text" value={key} onChange={(e) => setKey(e.target.value)} className={inputCls} />
          </label>
          <label className="flex flex-col gap-0.5 text-[10px] text-[#7b879e]">
            Stem
            <select value={stem} onChange={(e) => setStem(e.target.value)} className={inputCls}>
              {SUNO_STEM_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
            <span className="rounded border border-[#222836] bg-[#141824] px-2 py-0.5 text-amber-200">
              {durationSec.toFixed(3)} s
            </span>
            <span className={`rounded border px-2 py-0.5 ${sizeTone}`}>
              {formatBytes(size.rawBytes)} raw · {formatBytes(size.base64Bytes)} b64
            </span>
          </div>
          <div className="flex items-center gap-1.5 min-w-0 max-w-full">
            <code
              data-testid="suno-filename-output"
              className="truncate rounded border border-[#222836] bg-[#0b0d12] px-2 py-0.5 text-[10px] font-mono text-sky-200"
            >
              {filename}
            </code>
            <button
              type="button"
              onClick={() => copyText('filename', filename)}
              className="inline-flex shrink-0 items-center gap-1 rounded border border-[#222836] bg-[#141824] px-2 py-0.5 text-[10px] text-[#cbd5e1] hover:border-sky-400 cursor-pointer"
            >
              {copiedId === 'filename' ? <Check size={11} className="text-emerald-300" /> : <Copy size={11} />}
              {copiedId === 'filename' ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      </div>

      {/* Paired project templates */}
      <div className="rounded border border-[#222836] overflow-hidden">
        <div className="bg-[#141824] px-2.5 py-1.5 text-[10px] uppercase tracking-wider text-[#7b879e] font-medium">
          Paired Project Templates
        </div>
        <div className="divide-y divide-[#1c2230]">
          {SUNO_TEMPLATES.map((tpl) => {
            const preset = tpl.pairedPresetId ? getGenrePreset(tpl.pairedPresetId) : undefined;
            const isActive = Boolean(preset && activePresetId === preset.id);
            return (
              <div key={tpl.id} className="bg-[#0e121b] px-2.5 py-2 flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
                    <span className="font-medium text-[#e8ecf4]">{tpl.name}</span>
                    <span className="font-mono text-[10px] text-[#9aa7bf]">{tpl.bpmLabel}</span>
                    <span className="font-mono text-[10px] text-[#7b879e]">{tpl.loopSummary}</span>
                  </div>
                  {preset && (
                    <button
                      type="button"
                      data-testid={`suno-load-preset-${preset.id}`}
                      onClick={() => {
                        if (tpl.bpm) setBpm(tpl.bpm);
                        setKey(tpl.keyLabel);
                        setName(tpl.name.split(' ')[0].toLowerCase());
                        onApplyPreset(preset);
                      }}
                      className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-mono cursor-pointer whitespace-nowrap ${
                        isActive
                          ? 'border-rose-500 bg-rose-500/20 text-rose-200'
                          : 'border-[#2f3950] bg-[#161c2b] text-amber-200 hover:border-amber-400'
                      }`}
                    >
                      {isActive ? 'Loaded' : `Load ${preset.name}`}
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-[#9aa7bf] leading-snug">{tpl.note}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Bank C slice JSON snippet */}
      <div className="rounded border border-[#222836] bg-[#111520] p-2.5 flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#cbd5e1]">
            Bank C Slice Reference (MpcProjectV1 · schemaVersion 2)
          </span>
          <button
            type="button"
            onClick={() => copyText('snippet', snippet)}
            className="inline-flex items-center gap-1 rounded border border-[#222836] bg-[#141824] px-2 py-0.5 text-[10px] text-[#cbd5e1] hover:border-sky-400 cursor-pointer"
          >
            {copiedId === 'snippet' ? <Check size={11} className="text-emerald-300" /> : <Copy size={11} />}
            {copiedId === 'snippet' ? 'Copied JSON' : 'Copy JSON'}
          </button>
        </div>
        <pre className="max-h-44 overflow-auto rounded bg-[#080a0f] border border-[#1c2230] p-2 text-[10px] leading-4 font-mono text-[#a5b4cf]">
          <code>{snippet}</code>
        </pre>
      </div>

      {/* Checklist + Pitfalls */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        <div className="rounded border border-[#222836] bg-[#111520] p-2.5 flex flex-col gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#cbd5e1]">
            Quick Checklist
          </span>
          {CHECKLIST_ITEMS.map((item) => {
            const done = Boolean(checked[item.id]);
            return (
              <label key={item.id} className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={done}
                  onChange={() => setChecked((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                  className="mt-0.5 accent-amber-400"
                />
                <span className={done ? 'line-through text-[#66728a]' : 'text-[#cbd5e1]'}>
                  <span className="font-medium">{item.title}</span>
                  <span className="block text-[10px] text-[#7b879e]">{item.sub}</span>
                </span>
              </label>
            );
          })}
        </div>

        <div className="rounded border border-[#222836] bg-[#111520] p-2.5 flex flex-col gap-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#cbd5e1] mb-0.5">
            Common Pitfalls
          </span>
          <button
            type="button"
            aria-expanded={openPitfall === 'full'}
            onClick={() => setOpenPitfall((p) => (p === 'full' ? null : 'full'))}
            className="flex items-center justify-between gap-2 rounded border border-[#1c2230] bg-[#141824] px-2 py-1.5 text-left text-[11px] font-medium text-[#e8ecf4] cursor-pointer"
          >
            <span>Why not embed full-length Suno WAV stems?</span>
            <ChevronDown size={12} className={openPitfall === 'full' ? 'rotate-180 transition-transform' : 'transition-transform'} />
          </button>
          {openPitfall === 'full' && (
            <p className="px-2 py-1 text-[10px] text-[#9aa7bf]">
              A 3-minute 48 kHz stereo stem is ~35 MB raw (~47 MB base64), exceeding Drive&apos;s ~7 MB upload gateway cap. Keep full stems external via an audio lane and embed only 1–4 bar loops.
            </p>
          )}
          <button
            type="button"
            aria-expanded={openPitfall === 'keylock'}
            onClick={() => setOpenPitfall((p) => (p === 'keylock' ? null : 'keylock'))}
            className="flex items-center justify-between gap-2 rounded border border-[#1c2230] bg-[#141824] px-2 py-1.5 text-left text-[11px] font-medium text-[#e8ecf4] cursor-pointer"
          >
            <span>Avoiding key-lock clashes with melodic WAVs</span>
            <ChevronDown size={12} className={openPitfall === 'keylock' ? 'rotate-180 transition-transform' : 'transition-transform'} />
          </button>
          {openPitfall === 'keylock' && (
            <p className="px-2 py-1 text-[10px] text-[#9aa7bf]">
              Full melodic stems lock you to the original key. Prefer drum, percussion, and texture WAV loops when transposing Harmony Lab freely; reserve pitched vocals or horns for key-matched Bank C one-shots.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
