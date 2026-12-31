import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  AudioLines,
  Download,
  Music,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  Upload,
} from 'lucide-react';
import {
  buildRiffMidiBytes,
  computeWaveformPeaks,
  DEFAULT_RIFF_PARAMS,
  detectKeyFromNotes,
  extractRawRiffNotes,
  generateDemoRiffAudio,
  midiLabel,
  midiToHz,
  NOTE_LABELS,
  postProcessRiffNotes,
  riffToParsedMidi,
  riffToPolyPattern,
  toggleNoteAt,
  type QuantizeGrid,
  type RiffExtractParams,
  type RiffNote,
} from '../engine/hyperriff/audioToMidi';
import { downloadMidi } from '../engine/harmony/midiFile';
import type { ParsedMidiFile } from '../engine/harmony/midiImporter';
import type { PolyPattern } from '../engine/polyseq/types';
import type { NoteEvent } from '../engine/harmony/types';

export type RiffMonitorMode = 'audio' | 'midi' | 'both';

export interface HyperRiffScreenProps {
  resolveAudioTarget: () => { ctx: AudioContext | null; destination: AudioNode | null };
  onSendToPolySeq?: (pattern: PolyPattern) => void;
  onSendToPianoRoll?: (notes: NoteEvent[], bpm: number) => void;
  onSendToStyleMaker?: (parsed: ParsedMidiFile, name: string) => void;
  onNotify?: (text: string, tone?: 'info' | 'success' | 'error') => void;
  /** Optional currently-selected pad audio sample loader. */
  selectedPadLabel?: string;
  onLoadSelectedPad?: () => Promise<{ samples: Float32Array; sampleRate: number; name: string } | null>;
}

const panelCls = 'bg-[#0e1118] border border-[#222836] rounded-lg p-3 flex flex-col gap-2.5 min-w-0';
const btnCls =
  'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-[#222836] bg-[#141824] text-xs font-medium text-[#e8ecf4] hover:border-rose-500/60 hover:bg-[#1a2030] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const selectCls =
  'bg-[#0b0d12] border border-[#222836] rounded px-2 py-1 text-xs text-[#e8ecf4] focus:outline-none focus:border-rose-500';
const labelCls = 'text-[11px] text-[#8e9ab0] flex items-center gap-1.5';

const QUANTIZE_OPTIONS: QuantizeGrid[] = ['off', '1/4', '1/8', '1/8T', '1/16', '1/32'];

export const HyperRiffScreen: React.FC<HyperRiffScreenProps> = ({
  resolveAudioTarget,
  onSendToPolySeq,
  onSendToPianoRoll,
  onSendToStyleMaker,
  onNotify,
  selectedPadLabel,
  onLoadSelectedPad,
}) => {
  const [sourceName, setSourceName] = useState('Demo Synth Pluck (Am · 112 BPM)');
  const [params, setParams] = useState<RiffExtractParams>(DEFAULT_RIFF_PARAMS);
  const [rawAudio, setRawAudio] = useState<{ samples: Float32Array; sampleRate: number }>(() => {
    const demo = generateDemoRiffAudio(22050, DEFAULT_RIFF_PARAMS.bpm);
    return { samples: demo.samples, sampleRate: demo.sampleRate };
  });
  const [rawNotes, setRawNotes] = useState<RiffNote[]>(() => {
    const demo = generateDemoRiffAudio(22050, DEFAULT_RIFF_PARAMS.bpm);
    return extractRawRiffNotes(demo.samples, demo.sampleRate, DEFAULT_RIFF_PARAMS.bpm, DEFAULT_RIFF_PARAMS.sensitivity);
  });
  const [userEditedNotes, setUserEditedNotes] = useState<RiffNote[] | null>(null);
  const [monitorMode, setMonitorMode] = useState<RiffMonitorMode>('both');
  const [synthTone, setSynthTone] = useState<'pluck' | 'saw' | 'ep'>('pluck');
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadBeat, setPlayheadBeat] = useState<number | null>(null);
  const [isDecoding, setIsDecoding] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const rafRef = useRef<number | null>(null);

  const waveform = useMemo(
    () => computeWaveformPeaks(rawAudio.samples, rawAudio.sampleRate, params.bpm, 180),
    [rawAudio, params.bpm]
  );

  const notes = useMemo(
    () => userEditedNotes ?? postProcessRiffNotes(rawNotes, params),
    [userEditedNotes, rawNotes, params]
  );

  const detectedKey = useMemo(() => detectKeyFromNotes(notes), [notes]);
  const totalBeats = Math.max(4, Math.ceil(waveform.totalBeats));

  // Re-run DSP extraction when audio, BPM, or sensitivity changes
  const runExtraction = useCallback(
    (samples: Float32Array, sampleRate: number, bpm: number, sensitivity: number) => {
      const extracted = extractRawRiffNotes(samples, sampleRate, bpm, sensitivity);
      setRawNotes(extracted);
      setUserEditedNotes(null);
      return extracted;
    },
    []
  );

  const stopPlayback = useCallback(() => {
    stopRef.current?.();
    stopRef.current = null;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setIsPlaying(false);
    setPlayheadBeat(null);
  }, []);

  useEffect(() => () => stopPlayback(), [stopPlayback]);

  const startPlayback = useCallback(() => {
    stopPlayback();
    const { ctx, destination } = resolveAudioTarget();
    if (!ctx || !destination) return;
    if (ctx.state === 'suspended') void ctx.resume();

    const now = ctx.currentTime + 0.03;
    const secPerBeat = 60 / Math.max(30, params.bpm);
    const loopSec = Math.max(0.5, totalBeats * secPerBeat);
    const cleanupNodes: AudioNode[] = [];
    const activeSources: AudioScheduledSourceNode[] = [];

    // 1. Original Audio Loop
    if (monitorMode === 'audio' || monitorMode === 'both') {
      const buf = ctx.createBuffer(1, rawAudio.samples.length, rawAudio.sampleRate);
      buf.getChannelData(0).set(rawAudio.samples);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = monitorMode === 'both' ? 0.45 : 0.85;
      src.connect(gain);
      gain.connect(destination);
      src.start(now);
      activeSources.push(src);
      cleanupNodes.push(gain);
    }

    // 2. Extracted MIDI Synth Voice Flip
    if (monitorMode === 'midi' || monitorMode === 'both') {
      const synthGain = ctx.createGain();
      synthGain.gain.value = monitorMode === 'both' ? 0.65 : 0.88;
      synthGain.connect(destination);
      cleanupNodes.push(synthGain);

      for (const n of notes) {
        const t0 = now + n.startBeat * secPerBeat;
        const dur = Math.max(0.08, n.durationBeats * secPerBeat * 0.92);
        const osc = ctx.createOscillator();
        const sub = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const env = ctx.createGain();

        osc.type = synthTone === 'saw' ? 'sawtooth' : synthTone === 'ep' ? 'triangle' : 'sawtooth';
        sub.type = 'sine';
        osc.frequency.setValueAtTime(midiToHz(n.midi), t0);
        sub.frequency.setValueAtTime(midiToHz(n.midi - 12), t0);

        filter.type = 'lowpass';
        filter.Q.value = synthTone === 'saw' ? 4 : 1.5;
        filter.frequency.setValueAtTime(synthTone === 'ep' ? 2200 : 4800, t0);
        filter.frequency.exponentialRampToValueAtTime(synthTone === 'pluck' ? 420 : 1200, t0 + dur);

        const peak = Math.max(0.05, Math.min(0.45, n.velocity * 0.38));
        env.gain.setValueAtTime(0.0001, t0);
        env.gain.linearRampToValueAtTime(peak, t0 + 0.008);
        env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.04);

        const subGain = ctx.createGain();
        subGain.gain.value = synthTone === 'ep' ? 0.25 : 0.14;

        osc.connect(filter);
        sub.connect(subGain);
        subGain.connect(filter);
        filter.connect(env);
        env.connect(synthGain);

        osc.start(t0);
        sub.start(t0);
        osc.stop(t0 + dur + 0.06);
        sub.stop(t0 + dur + 0.06);
        activeSources.push(osc, sub);
      }
    }

    const endTimer = window.setTimeout(() => stopPlayback(), loopSec * 1000 + 80);
    setIsPlaying(true);

    const tick = () => {
      const elapsed = ctx.currentTime - now;
      if (elapsed >= 0 && elapsed <= loopSec) {
        setPlayheadBeat(elapsed / secPerBeat);
      }
      if (elapsed < loopSec) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };
    rafRef.current = requestAnimationFrame(tick);

    stopRef.current = () => {
      window.clearTimeout(endTimer);
      for (const s of activeSources) {
        try {
          s.stop();
        } catch {
          // already stopped
        }
      }
      for (const node of cleanupNodes) {
        try {
          node.disconnect();
        } catch {
          // already disconnected
        }
      }
    };
  }, [monitorMode, notes, params.bpm, rawAudio, resolveAudioTarget, stopPlayback, synthTone, totalBeats]);

  const handleLoadDemo = () => {
    stopPlayback();
    const demo = generateDemoRiffAudio(22050, 112);
    setSourceName(demo.name);
    setRawAudio({ samples: demo.samples, sampleRate: demo.sampleRate });
    const nextParams = { ...params, bpm: demo.bpm };
    setParams(nextParams);
    runExtraction(demo.samples, demo.sampleRate, demo.bpm, nextParams.sensitivity);
    onNotify?.('Loaded HyperRiff demo riff.', 'info');
  };

  const handleFileUpload = async (file: File) => {
    stopPlayback();
    setIsDecoding(true);
    try {
      const { ctx } = resolveAudioTarget();
      const audioCtx = ctx ?? new AudioContext();
      const arr = await file.arrayBuffer();
      const decoded = await audioCtx.decodeAudioData(arr);
      // Mix down to mono and cap at 20s for fast responsive transcription
      const maxSamples = Math.min(decoded.length, Math.round(decoded.sampleRate * 20));
      const mono = new Float32Array(maxSamples);
      const chCount = decoded.numberOfChannels;
      for (let c = 0; c < chCount; c++) {
        const ch = decoded.getChannelData(c);
        for (let i = 0; i < maxSamples; i++) mono[i] += ch[i] / chCount;
      }
      setSourceName(file.name);
      setRawAudio({ samples: mono, sampleRate: decoded.sampleRate });
      const extracted = runExtraction(mono, decoded.sampleRate, params.bpm, params.sensitivity);
      onNotify?.(`Extracted ${extracted.length} notes from ${file.name}.`, 'success');
    } catch {
      onNotify?.('Could not decode that audio file. Try WAV, MP3, or M4A.', 'error');
    } finally {
      setIsDecoding(false);
    }
  };

  const handleLoadPad = async () => {
    if (!onLoadSelectedPad) return;
    stopPlayback();
    const loaded = await onLoadSelectedPad();
    if (!loaded) {
      onNotify?.('No audio buffer found on the selected pad.', 'info');
      return;
    }
    setSourceName(`Pad ${selectedPadLabel ?? ''} · ${loaded.name}`);
    setRawAudio({ samples: loaded.samples, sampleRate: loaded.sampleRate });
    const extracted = runExtraction(loaded.samples, loaded.sampleRate, params.bpm, params.sensitivity);
    onNotify?.(`Extracted ${extracted.length} notes from pad ${selectedPadLabel ?? ''}.`, 'success');
  };

  // Piano roll bounds
  const [minMidi, maxMidi] = useMemo(() => {
    if (notes.length === 0) return [52, 76];
    const lo = Math.min(...notes.map((n) => n.midi));
    const hi = Math.max(...notes.map((n) => n.midi));
    return [Math.max(24, lo - 2), Math.min(96, hi + 2)];
  }, [notes]);

  const rows = useMemo(() => {
    const out: number[] = [];
    for (let m = maxMidi; m >= minMidi; m--) out.push(m);
    return out;
  }, [minMidi, maxMidi]);

  const ROW_H = 14;
  const GRID_H = Math.max(168, rows.length * ROW_H);
  const BEAT_W = 72;
  const ROLL_W = Math.max(540, totalBeats * BEAT_W);

  const handleRollClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const beat = (x / rect.width) * totalBeats;
    const rowIdx = Math.floor((y / rect.height) * rows.length);
    const midi = rows[Math.max(0, Math.min(rows.length - 1, rowIdx))];
    const grid =
      params.quantize === '1/4' ? 1 :
      params.quantize === '1/8' ? 0.5 :
      params.quantize === '1/8T' ? 1 / 3 :
      params.quantize === '1/16' ? 0.25 :
      params.quantize === '1/32' ? 0.125 : 0.25;
    setUserEditedNotes(toggleNoteAt(notes, midi, beat, grid));
  };

  const handleExportMidi = () => {
    const bytes = buildRiffMidiBytes(notes, params.bpm, sourceName.replace(/\.[^.]+$/, ''));
    downloadMidi(bytes, `${sourceName.replace(/[^a-zA-Z0-9-_]+/g, '_') || 'hyperriff'}.mid`);
    onNotify?.(`Exported ${notes.length} notes to .mid`, 'success');
  };

  return (
    <div className="flex flex-col gap-3 h-full min-h-0 overflow-y-auto p-1" data-testid="hyperriff-screen">
      {/* Header & Source Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0e1118] border border-[#222836] rounded-lg p-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="flex items-center gap-2 md:pr-2 md:border-r md:border-[#222836]">
            <AudioLines className="w-4 h-4 text-sky-400 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-white leading-tight">HyperRiff · Audio to MIDI</h2>
              <p className="text-[11px] text-[#8e9ab0] truncate max-w-[260px]" data-testid="hyperriff-source-name">
                {sourceName}
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="hyperriff-play"
            onClick={isPlaying ? stopPlayback : startPlayback}
            aria-pressed={isPlaying}
            className={`${btnCls} ${isPlaying ? 'border-rose-500 bg-rose-500/20 text-rose-100' : 'border-emerald-500/60 bg-emerald-500/15 text-emerald-100'}`}
          >
            {isPlaying ? <Square size={13} /> : <Play size={13} />}
            {isPlaying ? 'Stop' : 'Play'}
          </button>

          <div className="inline-flex items-center rounded border border-[#222836] overflow-hidden" role="group" aria-label="Audition monitor mode">
            {(['audio', 'midi', 'both'] as RiffMonitorMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={monitorMode === mode}
                onClick={() => setMonitorMode(mode)}
                className={`px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide cursor-pointer transition-colors ${
                  monitorMode === mode
                    ? 'bg-sky-500/25 text-sky-100'
                    : 'bg-[#141824] text-[#8e9ab0] hover:text-white'
                }`}
              >
                {mode === 'both' ? 'Mix' : mode === 'audio' ? 'Audio' : 'MIDI'}
              </button>
            ))}
          </div>

          <select
            aria-label="Preview synth voice"
            value={synthTone}
            onChange={(e) => setSynthTone(e.target.value as 'pluck' | 'saw' | 'ep')}
            className={selectCls}
          >
            <option value="pluck">Synth: Pluck</option>
            <option value="saw">Synth: Saw Lead</option>
            <option value="ep">Synth: E.Piano</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFileUpload(f);
              e.target.value = '';
            }}
          />
          <button type="button" className={btnCls} onClick={() => fileInputRef.current?.click()} disabled={isDecoding}>
            <Upload size={13} /> {isDecoding ? 'Analyzing…' : 'Load Audio'}
          </button>
          {onLoadSelectedPad && (
            <button type="button" className={btnCls} onClick={() => void handleLoadPad()}>
              <Music size={13} /> From Pad {selectedPadLabel ?? ''}
            </button>
          )}
          <button type="button" className={btnCls} onClick={handleLoadDemo}>
            <Sparkles size={13} /> Demo Riff
          </button>
        </div>
      </div>

      {/* Extraction Parameters */}
      <section className={panelCls} aria-label="Audio to MIDI extraction controls">
        <div className="flex flex-wrap items-center gap-3">
          <label className={labelCls}>
            BPM
            <input
              type="number"
              min={40}
              max={240}
              value={params.bpm}
              aria-label="Riff BPM"
              onChange={(e) => {
                const bpm = Math.max(40, Math.min(240, Number(e.target.value) || 112));
                setParams((p) => ({ ...p, bpm }));
                runExtraction(rawAudio.samples, rawAudio.sampleRate, bpm, params.sensitivity);
              }}
              className={`${selectCls} w-16`}
            />
          </label>

          <label className={labelCls}>
            Sensitivity
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.02}
              value={params.sensitivity}
              aria-label="Detection sensitivity"
              onChange={(e) => {
                const sens = Number(e.target.value);
                setParams((p) => ({ ...p, sensitivity: sens }));
                runExtraction(rawAudio.samples, rawAudio.sampleRate, params.bpm, sens);
              }}
              className="w-24 accent-sky-400"
            />
            <span className="font-mono text-[#e8ecf4] w-8">{Math.round(params.sensitivity * 100)}%</span>
          </label>

          <label className={labelCls}>
            Min Note
            <input
              type="range"
              min={0.0625}
              max={1}
              step={0.0625}
              value={params.minDurationBeats}
              aria-label="Minimum note duration"
              onChange={(e) => {
                setUserEditedNotes(null);
                setParams((p) => ({ ...p, minDurationBeats: Number(e.target.value) }));
              }}
              className="w-20 accent-rose-500"
            />
            <span className="font-mono text-[#e8ecf4] w-10">{params.minDurationBeats.toFixed(2)}b</span>
          </label>

          <label className={labelCls}>
            Quantize
            <select
              aria-label="Quantize grid"
              value={params.quantize}
              onChange={(e) => {
                setUserEditedNotes(null);
                setParams((p) => ({ ...p, quantize: e.target.value as QuantizeGrid }));
              }}
              className={selectCls}
            >
              {QUANTIZE_OPTIONS.map((q) => (
                <option key={q} value={q}>
                  {q === 'off' ? 'Off' : q}
                </option>
              ))}
            </select>
          </label>

          <label className={labelCls}>
            <input
              type="checkbox"
              checked={params.scaleSnap}
              aria-label="Snap notes to scale"
              onChange={(e) => {
                setUserEditedNotes(null);
                setParams((p) => ({ ...p, scaleSnap: e.target.checked, key: detectedKey }));
              }}
            />
            Scale Snap ({NOTE_LABELS[detectedKey.root]} {detectedKey.scaleId === 'minor' ? 'Min' : 'Maj'})
          </label>

          {userEditedNotes && (
            <button
              type="button"
              className={`${btnCls} !py-1 text-amber-200 border-amber-500/40`}
              onClick={() => setUserEditedNotes(null)}
            >
              <RotateCcw size={12} /> Revert Edits
            </button>
          )}

          <div className="ml-auto flex items-center gap-2 text-[11px] font-mono text-[#8e9ab0]">
            <span data-testid="hyperriff-note-count" className="text-sky-300 font-semibold">
              {notes.length} notes
            </span>
            <span>·</span>
            <span>{waveform.durationSec.toFixed(1)}s</span>
          </div>
        </div>
      </section>

      {/* Synced Waveform + Interactive Piano Roll */}
      <section className={panelCls} aria-label="Synced waveform and MIDI piano roll">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] uppercase tracking-wider text-[#8e9ab0] font-semibold">
            Synced Waveform &amp; Piano Roll · Click grid to add or remove notes
          </span>
          <span className="text-[11px] font-mono text-[#8e9ab0]">
            {midiLabel(minMidi)} – {midiLabel(maxMidi)}
          </span>
        </div>

        <div className="overflow-x-auto border border-[#222836] rounded bg-[#080a0f]">
          <div className="flex" style={{ width: 44 + ROLL_W }}>
            {/* Piano key labels */}
            <div className="sticky left-0 z-10 w-[44px] shrink-0 bg-[#0d111a] border-r border-[#222836]" style={{ height: GRID_H }}>
              {rows.map((m) => {
                const black = [1, 3, 6, 8, 10].includes(m % 12);
                return (
                  <div
                    key={m}
                    style={{ height: GRID_H / rows.length }}
                    className={`flex items-center justify-end pr-1 text-[9px] font-mono border-b border-[#181e2c] ${
                      black ? 'bg-[#10141f] text-[#6d7890]' : 'bg-[#181e2d] text-[#cbd5e1]'
                    }`}
                  >
                    {midiLabel(m)}
                  </div>
                );
              })}
            </div>

            {/* Waveform underlay + Note overlay */}
            <div
              role="application"
              aria-label="Extracted MIDI piano roll editor"
              data-testid="hyperriff-piano-roll"
              onClick={handleRollClick}
              className="relative cursor-crosshair select-none"
              style={{ width: ROLL_W, height: GRID_H }}
            >
              {/* Waveform peaks background */}
              <svg
                className="absolute inset-0 pointer-events-none opacity-45"
                width={ROLL_W}
                height={GRID_H}
                viewBox={`0 0 ${waveform.peaks.length} 100`}
                preserveAspectRatio="none"
              >
                {waveform.peaks.map((p, i) => {
                  const h = Math.max(1, p * 92);
                  return (
                    <rect
                      key={i}
                      x={i}
                      y={50 - h / 2}
                      width={0.75}
                      height={h}
                      fill="#38bdf8"
                    />
                  );
                })}
              </svg>

              {/* Beat & bar gridlines */}
              {Array.from({ length: totalBeats + 1 }, (_, b) => (
                <div
                  key={b}
                  className={`absolute top-0 bottom-0 pointer-events-none ${
                    b % 4 === 0 ? 'border-l border-[#334155]' : 'border-l border-[#1a2234]'
                  }`}
                  style={{ left: (b / totalBeats) * ROLL_W }}
                >
                  {b < totalBeats && b % 4 === 0 && (
                    <span className="absolute top-0.5 left-1 text-[9px] font-mono text-[#64748b]">
                      {Math.floor(b / 4) + 1}
                    </span>
                  )}
                </div>
              ))}

              {/* Row stripes */}
              {rows.map((m, rIdx) => (
                <div
                  key={m}
                  className="absolute left-0 right-0 pointer-events-none border-b border-[#141a28]/70"
                  style={{ top: (rIdx / rows.length) * GRID_H, height: GRID_H / rows.length }}
                />
              ))}

              {/* Detected MIDI note blocks */}
              {notes.map((n) => {
                const rIdx = rows.indexOf(n.midi);
                if (rIdx < 0) return null;
                const left = (n.startBeat / totalBeats) * ROLL_W;
                const width = Math.max(6, (n.durationBeats / totalBeats) * ROLL_W - 1);
                const top = (rIdx / rows.length) * GRID_H + 1;
                const height = Math.max(6, GRID_H / rows.length - 2);
                const active =
                  playheadBeat !== null &&
                  playheadBeat >= n.startBeat &&
                  playheadBeat <= n.startBeat + n.durationBeats;
                return (
                  <div
                    key={n.id}
                    data-testid="hyperriff-note-block"
                    title={`${midiLabel(n.midi)} · Beat ${n.startBeat.toFixed(2)} · Vel ${Math.round(n.velocity * 127)}`}
                    style={{ left, width, top, height }}
                    className={`absolute rounded-sm border pointer-events-none flex items-center px-1 text-[8px] font-mono overflow-hidden ${
                      active
                        ? 'bg-white border-white text-black font-bold'
                        : 'bg-rose-500/80 border-rose-300/80 text-white'
                    }`}
                  >
                    {width >= 26 ? midiLabel(n.midi) : ''}
                  </div>
                );
              })}

              {/* Playhead */}
              {playheadBeat !== null && (
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-emerald-400 pointer-events-none"
                  style={{ left: Math.min(ROLL_W, (playheadBeat / totalBeats) * ROLL_W) }}
                />
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Export & Send Actions */}
      <section className={panelCls} aria-label="Export and send extracted MIDI">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="hyperriff-export-mid"
              disabled={notes.length === 0}
              onClick={handleExportMidi}
              className={`${btnCls} border-emerald-500/50 bg-emerald-500/15 text-emerald-100`}
            >
              <Download size={13} /> Export .mid
            </button>
            {onSendToPianoRoll && (
              <button
                type="button"
                disabled={notes.length === 0}
                onClick={() => {
                  onSendToPianoRoll(
                    notes.map((n) => ({
                      midi: n.midi,
                      time: n.startBeat,
                      duration: n.durationBeats,
                      velocity: n.velocity,
                    })),
                    params.bpm
                  );
                }}
                className={btnCls}
              >
                <ArrowRight size={13} /> Send to Piano Roll
              </button>
            )}
            {onSendToPolySeq && (
              <button
                type="button"
                disabled={notes.length === 0}
                onClick={() => onSendToPolySeq(riffToPolyPattern(notes, params.bpm, sourceName.slice(0, 24)))}
                className={btnCls}
              >
                <ArrowRight size={13} /> Send to Poly Seq
              </button>
            )}
            {onSendToStyleMaker && (
              <button
                type="button"
                data-testid="hyperriff-send-stylemaker"
                disabled={notes.length === 0}
                onClick={() => onSendToStyleMaker(riffToParsedMidi(notes, params.bpm, sourceName.slice(0, 24)), sourceName.slice(0, 24))}
                className={`${btnCls} border-fuchsia-500/50 bg-fuchsia-500/15 text-fuchsia-100`}
              >
                <ArrowRight size={13} /> Send to Style Maker
              </button>
            )}
          </div>
          <span className="text-[11px] text-[#8e9ab0]">
            Flip any audio riff into editable MIDI — 100% local in your browser.
          </span>
        </div>
      </section>
    </div>
  );
};
