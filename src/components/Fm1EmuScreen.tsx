import React, { useEffect, useRef, useState } from 'react';
import { EmulatorRecStatus, type EmulatorRecResult } from './EmulatorRecStatus';
import {
  Circle,
  Cpu,
  Power,
  RotateCcw,
  Square,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  FM1_CARTRIDGES,
  FM1_ENCODERS,
  FM1_KEYS,
  FM1_LCD_SIZE,
  FM1_MATRIX_ROWS,
  FM1_OCT_BUTTONS,
  FM1_POT_MAX,
  FM1_POT_REST,
  decodeRgb565ToRgba,
  validateFirmwareBytes,
  type Fm1Cartridge,
  type Fm1EncoderDef,
  isSilentBuffer,
} from '../engine/fm1/fm1Catalog';
import { fm1Host, type Fm1Telemetry } from '../engine/fm1/fm1Host';

export interface Fm1EmuScreenProps {
  targetPadLabel: string;
  ensureAudioReady: () => boolean;
  onNotify: (text: string, tone?: 'info' | 'success' | 'error') => void;
  /** Saves the take to the selected pad; returns the saved (trimmed) duration in seconds, or undefined when nothing was saved. */
  onBounceToPad: (buffer: AudioBuffer, name: string) => number | undefined;
}

const WHITE_KEYS = FM1_KEYS.filter((k) => !k.isBlack);
const BLACK_KEYS = FM1_KEYS.filter((k) => k.isBlack);
const WHITE_COUNT = WHITE_KEYS.length; // 16 white keys (F3..G5)

interface RotaryEncoderProps {
  def: Fm1EncoderDef;
  onTurn: (clicks: number) => void;
}

const RotaryEncoder: React.FC<RotaryEncoderProps> = ({ def, onTurn }) => {
  const [angle, setAngle] = useState(0);
  const dragRef = useRef<{ y: number; accum: number } | null>(null);

  const step = (clicks: number) => {
    setAngle((a) => a + clicks * 18);
    onTurn(clicks);
  };

  return (
    <div className="flex flex-col items-center gap-1 select-none">
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label={`${def.label} down`}
          onClick={() => step(-1)}
          className="h-6 w-5 rounded border border-[#2a3142] bg-[#141824] font-mono text-[11px] font-bold text-[#96a2b8] hover:border-amber-400/70 hover:text-amber-200 cursor-pointer"
        >
          −
        </button>
        <div
          role="slider"
          tabIndex={0}
          aria-label={def.label}
          aria-valuemin={-100}
          aria-valuemax={100}
          aria-valuenow={Math.round(angle / 18)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
              e.preventDefault();
              step(1);
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
              e.preventDefault();
              step(-1);
            }
          }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            dragRef.current = { y: e.clientY, accum: 0 };
          }}
          onPointerMove={(e) => {
            const d = dragRef.current;
            if (!d) return;
            const delta = d.y - e.clientY;
            d.y = e.clientY;
            d.accum += delta;
            const ticks = Math.trunc(d.accum / 10);
            if (ticks !== 0) {
              d.accum -= ticks * 10;
              step(ticks);
            }
          }}
          onPointerUp={() => {
            dragRef.current = null;
          }}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
          onWheel={(e) => {
            e.preventDefault();
            step(e.deltaY < 0 ? 1 : -1);
          }}
          className="relative flex h-11 w-11 cursor-ns-resize items-center justify-center rounded-full border border-[#3a4358] bg-[radial-gradient(circle_at_30%_30%,#2c3448,#10141e)] shadow-inner transition-colors hover:border-amber-400/70"
        >
          <span
            className="absolute inset-0 flex justify-center pt-1.5 pointer-events-none"
            style={{ transform: `rotate(${angle}deg)` }}
          >
            <span className="h-2.5 w-1 rounded-full bg-amber-400" />
          </span>
        </div>
        <button
          type="button"
          aria-label={`${def.label} up`}
          onClick={() => step(1)}
          className="h-6 w-5 rounded border border-[#2a3142] bg-[#141824] font-mono text-[11px] font-bold text-[#96a2b8] hover:border-amber-400/70 hover:text-amber-200 cursor-pointer"
        >
          +
        </button>
      </div>
      <span className="font-mono text-[9px] font-semibold uppercase tracking-wider text-[#8e9ab0]">
        {def.label}
      </span>
    </div>
  );
};

export const Fm1EmuScreen: React.FC<Fm1EmuScreenProps> = ({
  targetPadLabel,
  ensureAudioReady,
  onNotify,
  onBounceToPad,
}) => {
  const [telemetry, setTelemetry] = useState<Fm1Telemetry>(() => fm1Host.getTelemetry());
  const [pot, setPot] = useState(FM1_POT_REST);
  const [muted, setMuted] = useState(false);
  const [leds, setLeds] = useState<number[]>(() => Array(41).fill(0));
  const [pressedBtns, setPressedBtns] = useState<Set<number>>(() => new Set());
  const [dropActive, setDropActive] = useState(false);
  const [recSec, setRecSec] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageDataRef = useRef<ImageData | null>(null);
  const rgbaRef = useRef<Uint32Array | null>(null);

  useEffect(() => fm1Host.subscribeState(setTelemetry), []);

  useEffect(() => {
    return fm1Host.subscribeFrame((frame) => {
      if (frame.lcd && canvasRef.current) {
        const ctx = canvasRef.current.getContext('2d');
        if (ctx) {
          if (!imageDataRef.current) {
            imageDataRef.current = ctx.createImageData(FM1_LCD_SIZE, FM1_LCD_SIZE);
            rgbaRef.current = new Uint32Array(imageDataRef.current.data.buffer);
          }
          if (rgbaRef.current) {
            decodeRgb565ToRgba(frame.lcd, rgbaRef.current);
            ctx.putImageData(imageDataRef.current, 0, 0);
          }
        }
      }
      if (frame.leds.length > 0) {
        setLeds((prev) => {
          let changed = false;
          for (let i = 0; i < frame.leds.length; i++) {
            if (Math.abs((prev[i] ?? 0) - frame.leds[i]) > 0.04) {
              changed = true;
              break;
            }
          }
          return changed ? Array.from(frame.leds) : prev;
        });
      }
    });
  }, []);

  // Leaving this screen mid-take must not strand the recording (its Stop button lives here): finish it into the pad.
  const bounceRef = useRef(onBounceToPad);
  bounceRef.current = onBounceToPad;
  useEffect(
    () => () => {
      if (!fm1Host.getTelemetry().isRecording) return;
      const buf = fm1Host.stopRecording();
      if (buf && buf.length > 0 && !isSilentBuffer(buf)) bounceRef.current(buf, `FM1 ${(fm1Host.getTelemetry().cartridgeName ?? 'FM-1').slice(0, 18)}`);
    },
    []
  );

  useEffect(() => {
    if (!telemetry.isRecording) {
      setRecSec(0);
      return;
    }
    const id = window.setInterval(() => {
      setRecSec(fm1Host.getTelemetry().recordSeconds);
    }, 100);
    return () => window.clearInterval(id);
  }, [telemetry.isRecording]);

  const handleLoadCartridge = async (cart: Fm1Cartridge) => {
    const ok = ensureAudioReady();
    if (!ok) {
      onNotify('Click anywhere or press Play to enable audio first.', 'error');
      return;
    }
    await fm1Host.loadCartridge(cart);
  };

  const handleImportFile = async (file: File) => {
    const check = validateFirmwareBytes(file.name, file.size);
    if (!check.ok) {
      onNotify(check.reason, 'error');
      return;
    }
    const ok = ensureAudioReady();
    if (!ok) {
      onNotify('Audio engine could not initialize.', 'error');
      return;
    }
    const bytes = await file.arrayBuffer();
    await fm1Host.loadLocalFile(file.name, bytes);
    onNotify(`Booting ${file.name}…`, 'info');
  };

  const [recResult, setRecResult] = useState<EmulatorRecResult | null>(null);
  const report = (text: string, tone: EmulatorRecResult['tone']) => {
    setRecResult({ tone, text });
    onNotify(text, tone);
  };

  const handleToggleRecord = () => {
    if (telemetry.isRecording) {
      const buf = fm1Host.stopRecording();
      if (!buf || buf.length === 0) {
        report('No audio captured from FM-1.', 'error');
        return;
      }
      if (isSilentBuffer(buf)) {
        report('The take was silent, so the pad was left unchanged. Play notes (MIDI channel ' + telemetry.midiChannel + ') while recording.', 'error');
        return;
      }
      const label = (telemetry.cartridgeName ?? 'FM-1').slice(0, 18);
      const savedSec = onBounceToPad(buf, `FM1 ${label}`);
      setRecResult(
        savedSec === undefined
          ? { tone: 'error', text: 'The take was not saved to a pad.' }
          : { tone: 'success', text: `Recorded ${savedSec.toFixed(1)}s of FM-1 → pad ${targetPadLabel}` }
      );
      return;
    }
    if (telemetry.status !== 'running') {
      report('Boot a cartridge first before recording to a pad.', 'info');
      return;
    }
    if (!fm1Host.startRecording()) {
      report('FM-1 could not start recording. Make sure a cartridge is running, then try again.', 'error');
      return;
    }
    setRecResult(null);
    onNotify(`Recording FM-1 → Pad ${targetPadLabel}…`, 'info');
  };

  const pressButton = (id: number, down: boolean) => {
    setPressedBtns((prev) => {
      const next = new Set(prev);
      if (down) next.add(id);
      else next.delete(id);
      return next;
    });
    fm1Host.setKey(id, down);
  };

  const leftEncs = FM1_ENCODERS.filter((e) => e.group === 'left');
  const rightEncs = FM1_ENCODERS.filter((e) => e.group === 'right');
  const isRunning = telemetry.status === 'running';
  const isBusy = telemetry.status === 'loading' || telemetry.status === 'booting';

  const statusColor =
    telemetry.status === 'running'
      ? 'bg-emerald-400'
      : telemetry.status === 'error'
        ? 'bg-rose-400'
        : isBusy
          ? 'bg-amber-400 animate-pulse'
          : 'bg-[#475569]';

  return (
    <div
      className="flex flex-col gap-3 pb-4"
      onDragOver={(e) => {
        e.preventDefault();
        setDropActive(true);
      }}
      onDragLeave={() => setDropActive(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDropActive(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void handleImportFile(file);
      }}
    >
      {/* Top Cartridge Control Bar */}
      <section className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#222836] bg-[#0e1118] px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${statusColor}`} />
            <h2 className="font-display text-sm font-bold tracking-tight text-white">
              FM-1 Cartridge Bay
            </h2>
          </div>
          <span className="truncate rounded border border-[#2a3142] bg-[#141824] px-2 py-0.5 font-mono text-[10px] text-[#cbd5e1]">
            {telemetry.cartridgeName ?? 'No cartridge loaded'}
          </span>
          {isRunning && (
            <span className="inline-flex items-center gap-1 rounded border border-[#2a3142] bg-[#10141e] px-2 py-0.5 font-mono text-[10px] text-sky-300 tabular-nums">
              <Cpu className="h-3 w-3" />
              {telemetry.cpuPct}% · {telemetry.mhz}MHz
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <label className="flex items-center gap-1 font-mono text-[10px] text-[#8e9ab0]">
            <span>MIDI</span>
            <select
              aria-label="FM-1 MIDI Channel"
              value={telemetry.midiChannel}
              onChange={(e) => fm1Host.setMidiChannel(Number(e.target.value))}
              className="h-8 rounded border border-[#2a3142] bg-[#141824] px-1.5 font-mono text-[11px] text-[#e2e8f0]"
            >
              {Array.from({ length: 16 }, (_, i) => i + 1).map((ch) => (
                <option key={ch} value={ch}>
                  Ch {ch}
                </option>
              ))}
            </select>
          </label>

          <select
            aria-label="FM-1 Clock Speed"
            value={telemetry.mhz}
            onChange={(e) => void fm1Host.setClockMhz(Number(e.target.value) as 80 | 120 | 160)}
            className="h-8 rounded border border-[#2a3142] bg-[#141824] px-1.5 font-mono text-[11px] text-[#e2e8f0]"
          >
            <option value={80}>80 MHz</option>
            <option value={120}>120 MHz</option>
            <option value={160}>160 MHz</option>
          </select>

          <input
            ref={fileInputRef}
            type="file"
            accept=".fwsc,.bin"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-8 items-center gap-1.5 rounded border border-[#2a3142] bg-[#141824] px-2.5 text-[11px] font-semibold text-[#e2e8f0] hover:border-sky-400 cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5 text-sky-300" />
            <span>Load .fwsc/.bin</span>
          </button>

          <button
            type="button"
            onClick={handleToggleRecord}
            disabled={!isRunning && !telemetry.isRecording}
            className={`inline-flex h-8 items-center gap-1.5 rounded border px-2.5 text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 ${
              telemetry.isRecording
                ? 'border-rose-400 bg-rose-600/30 text-rose-100'
                : 'border-amber-500/50 bg-amber-500/15 text-amber-200 hover:border-amber-400'
            }`}
          >
            {telemetry.isRecording ? (
              <>
                <Square className="h-3 w-3 fill-rose-300 text-rose-300" />
                <span className="font-mono tabular-nums">Stop {recSec.toFixed(1)}s</span>
              </>
            ) : (
              <>
                <Circle className="h-3 w-3 fill-rose-400 text-rose-400" />
                <span>Rec → {targetPadLabel}</span>
              </>
            )}
          </button>

          <EmulatorRecStatus isRecording={telemetry.isRecording} recSec={recSec} targetPadLabel={targetPadLabel} result={recResult} />

          <button
            type="button"
            aria-label={muted ? 'Unmute FM-1' : 'Mute FM-1'}
            onClick={() => {
              const next = !muted;
              setMuted(next);
              fm1Host.setVolume(next ? 0 : pot / FM1_POT_MAX);
            }}
            className="inline-flex h-8 w-8 items-center justify-center rounded border border-[#2a3142] bg-[#141824] text-[#cbd5e1] hover:border-[#4a5775] cursor-pointer"
          >
            {muted ? <VolumeX className="h-3.5 w-3.5 text-rose-300" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>

          {(isRunning || isBusy) && (
            <button
              type="button"
              onClick={() => fm1Host.unload()}
              className="inline-flex h-8 items-center gap-1 rounded border border-[#2a3142] bg-[#141824] px-2 text-[11px] font-semibold text-[#96a2b8] hover:border-rose-400 hover:text-rose-200 cursor-pointer"
              title="Unload emulator to free CPU"
            >
              <Power className="h-3.5 w-3.5" />
              <span>Unload</span>
            </button>
          )}
        </div>
      </section>

      {telemetry.error && (
        <div
          role="alert"
          className="rounded-md border border-rose-500/50 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
        >
          {telemetry.error}
        </div>
      )}

      {/* Hardware Faceplate */}
      <section
        className={`rounded-xl border bg-[linear-gradient(180deg,#151924_0%,#0d1018_100%)] p-3 sm:p-4 shadow-2xl transition-colors ${
          dropActive ? 'border-amber-400 ring-2 ring-amber-400/30' : 'border-[#252c3d]'
        }`}
      >
        <div className="flex flex-col gap-3">
          {/* Top Row: Native 240×240 IPS LCD + Left Control Bank */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[248px_minmax(0,1fr)] sm:items-stretch">
            {/* 240×240 IPS LCD */}
            <div className="flex flex-col items-center justify-center">
              <div className="relative h-[248px] w-[248px] shrink-0 overflow-hidden rounded-xl border-4 border-[#06080c] bg-[#040608] shadow-[inset_0_2px_16px_rgba(0,0,0,0.9)]">
                <canvas
                  ref={canvasRef}
                  width={FM1_LCD_SIZE}
                  height={FM1_LCD_SIZE}
                  data-testid="fm1-lcd-canvas"
                  className="h-full w-full"
                  style={{ imageRendering: 'pixelated' }}
                />

                {telemetry.status === 'idle' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-[#080b12]/95 p-4 text-center">
                    <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-amber-300/90">
                      M-VAVE FM-1
                    </p>
                    <p className="text-xs leading-snug font-medium text-[#cbd5e1]">
                      Insert a cartridge below or drop a{' '}
                      <span className="font-mono text-sky-300">.fwsc</span> /{' '}
                      <span className="font-mono text-sky-300">.bin</span> file here.
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleLoadCartridge(FM1_CARTRIDGES[0])}
                      className="mt-1 rounded-md border border-amber-400 bg-amber-500/20 px-3.5 py-2 text-xs font-bold text-amber-100 hover:bg-amber-500/30 cursor-pointer"
                    >
                      Boot {FM1_CARTRIDGES[0].name}
                    </button>
                  </div>
                )}

                {isBusy && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#080b12]/90 p-4 text-center">
                    <div className="h-5 w-5 animate-spin rounded-full border-2 border-amber-400 border-t-transparent" />
                    <p className="font-mono text-[11px] text-amber-200">
                      {telemetry.status === 'loading' ? 'Downloading cartridge…' : 'Booting pi32v2 firmware…'}
                    </p>
                  </div>
                )}
              </div>
              <p className="mt-1.5 text-center font-mono text-[10px] text-[#7f8ba1]">
                Submix 1 → Perform FX &amp; Master Inserts
              </p>
            </div>

            {/* Left Bank: Master Pot, Encoders, Octave */}
            <div className="flex flex-col justify-between gap-3 rounded-lg border border-[#1f2636] bg-[#0b0e15] p-3">
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between font-mono text-[9px] uppercase tracking-wider text-[#8e9ab0]">
                  <span>Master Pot</span>
                  <span className="tabular-nums text-sky-300">{Math.round((pot / FM1_POT_MAX) * 100)}%</span>
                </div>
                <input
                  type="range"
                  aria-label="FM-1 Master Pot"
                  min={0}
                  max={FM1_POT_MAX}
                  value={pot}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setPot(v);
                    fm1Host.setPot(v);
                    if (!muted) fm1Host.setVolume(Math.max(0.05, v / FM1_POT_MAX));
                  }}
                  className="h-5 w-full accent-amber-400"
                />
              </div>

              <div className="flex flex-wrap items-center justify-around gap-x-2 gap-y-3 py-1">
                {leftEncs.map((enc) => (
                  <RotaryEncoder
                    key={enc.id}
                    def={enc}
                    onTurn={(clicks) => fm1Host.turnEncoder(enc.id, clicks)}
                  />
                ))}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {FM1_OCT_BUTTONS.map((btn) => {
                  const lit = (leds[btn.id] ?? 0) > 0.08;
                  const down = pressedBtns.has(btn.id);
                  return (
                    <button
                      key={btn.id}
                      type="button"
                      onPointerDown={() => pressButton(btn.id, true)}
                      onPointerUp={() => pressButton(btn.id, false)}
                      onPointerLeave={() => {
                        if (pressedBtns.has(btn.id)) pressButton(btn.id, false);
                      }}
                      className={`h-9 rounded border font-mono text-[10px] font-bold tracking-wider transition-all cursor-pointer select-none ${
                        down
                          ? 'translate-y-[1px] border-amber-400 bg-amber-500/30 text-amber-100'
                          : lit
                            ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                            : 'border-[#2a3142] bg-[#141824] text-[#cbd5e1] hover:border-[#4a5775]'
                      }`}
                    >
                      {btn.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Middle Row: KNOB1–4 + 2×6 Button Matrix */}
          <div className="flex flex-col gap-3 rounded-lg border border-[#1f2636] bg-[#0b0e15] p-3">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {rightEncs.map((enc) => (
                <RotaryEncoder
                  key={enc.id}
                  def={enc}
                  onTurn={(clicks) => fm1Host.turnEncoder(enc.id, clicks)}
                />
              ))}
            </div>

            <div className="flex flex-col gap-1.5 pt-1">
              {FM1_MATRIX_ROWS.map((row, rIdx) => (
                <div key={rIdx} className="grid grid-cols-6 gap-1.5">
                  {row.map((btn) => {
                    const lit = (leds[btn.id] ?? 0) > 0.08;
                    const down = pressedBtns.has(btn.id);
                    const isPlay = btn.id === 12;
                    const isRec = btn.id === 13;
                    return (
                      <button
                        key={btn.id}
                        type="button"
                        onPointerDown={() => pressButton(btn.id, true)}
                        onPointerUp={() => pressButton(btn.id, false)}
                        onPointerLeave={() => {
                          if (pressedBtns.has(btn.id)) pressButton(btn.id, false);
                        }}
                        className={`flex h-11 flex-col items-center justify-center rounded border font-mono text-[9px] font-bold transition-all cursor-pointer select-none ${
                          down
                            ? 'translate-y-[1px] border-amber-400 bg-amber-500/35 text-white'
                            : lit
                              ? isRec
                                ? 'border-rose-400 bg-rose-500/30 text-rose-100'
                                : isPlay
                                  ? 'border-emerald-400 bg-emerald-500/30 text-emerald-100'
                                  : 'border-amber-400/80 bg-amber-500/25 text-amber-100'
                              : 'border-[#2a3142] bg-[#141824] text-[#cbd5e1] hover:border-[#4a5775]'
                        }`}
                      >
                        <span
                          className={`mb-1 h-1.5 w-1.5 rounded-full ${
                            lit
                              ? isRec
                                ? 'bg-rose-400'
                                : isPlay
                                  ? 'bg-emerald-400'
                                  : 'bg-amber-400'
                              : 'bg-[#2a3142]'
                          }`}
                        />
                        {btn.label}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* 27-Key FM-1 Keybed (F3–G5) */}
        <div className="mt-4 flex flex-col gap-1.5">
          <div className="flex items-center justify-between px-0.5">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[#7f8ba1]">
              FM-1 Keybed (F3–G5) · Any MIDI keyboard, computer keys (A–K row, Z/X octave) and the MPC keybed play it while this tab is active
            </span>
            <button
              type="button"
              onClick={() => fm1Host.allNotesOff()}
              className="inline-flex items-center gap-1 rounded border border-[#2a3142] bg-[#141824] px-2 py-0.5 font-mono text-[10px] text-[#96a2b8] hover:border-amber-400/60 hover:text-amber-200 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              Panic
            </button>
          </div>
          <div className="overflow-x-auto pb-1">
            <div className="relative h-24 min-w-[600px] select-none rounded-lg border border-[#1f2636] bg-[#080a10] p-1">
              <div className="grid h-full w-full grid-cols-[repeat(16,minmax(0,1fr))] gap-1">
                {WHITE_KEYS.map((k) => {
                  const lit = (leds[k.id] ?? 0) > 0.08 || telemetry.heldNotes.has(k.midi);
                  const down = pressedBtns.has(k.id);
                  return (
                    <button
                      key={k.id}
                      type="button"
                      aria-label={`FM-1 key ${k.label}`}
                      onPointerDown={(e) => {
                        e.currentTarget.setPointerCapture(e.pointerId);
                        pressButton(k.id, true);
                      }}
                      onPointerUp={() => pressButton(k.id, false)}
                      onPointerCancel={() => pressButton(k.id, false)}
                      className={`flex h-full flex-col items-center justify-end rounded-b border pb-1.5 font-mono text-[9px] font-semibold transition-colors cursor-pointer ${
                        down
                          ? 'border-amber-400 bg-amber-200 text-[#0b0d12]'
                          : lit
                            ? 'border-emerald-400 bg-emerald-100 text-[#0b0d12]'
                            : 'border-[#2f3950] bg-[#e2e8f0] text-[#334155] hover:bg-white'
                      }`}
                    >
                      {k.label}
                    </button>
                  );
                })}
              </div>
              {BLACK_KEYS.map((k) => {
                const lit = (leds[k.id] ?? 0) > 0.08 || telemetry.heldNotes.has(k.midi);
                const down = pressedBtns.has(k.id);
                const leftPct = ((k.whiteIndex + 1) / WHITE_COUNT) * 100;
                return (
                  <button
                    key={k.id}
                    type="button"
                    aria-label={`FM-1 key ${k.label}`}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      pressButton(k.id, true);
                    }}
                    onPointerUp={(e) => {
                      e.stopPropagation();
                      pressButton(k.id, false);
                    }}
                    onPointerCancel={() => pressButton(k.id, false)}
                    style={{ left: `${leftPct}%`, width: `${100 / WHITE_COUNT * 0.62}%` }}
                    className={`absolute top-1 h-[56%] -translate-x-1/2 rounded-b border transition-colors cursor-pointer ${
                      down
                        ? 'border-amber-400 bg-amber-500 text-black'
                        : lit
                          ? 'border-emerald-400 bg-emerald-600 text-white'
                          : 'border-[#0f172a] bg-[#111520] text-[#94a3b8] hover:bg-[#1e2638]'
                    }`}
                  />
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Cartridge Shelf */}
      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <h3 className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#96a2b8]">
            Cartridge Shelf
          </h3>
          <span className="font-mono text-[10px] text-[#7f8ba1]">
            Emulator core:{' '}
            <a
              href="https://github.com/joakimeriksson/fm1-emu"
              target="_blank"
              rel="noreferrer"
              className="text-sky-300 underline decoration-sky-300/40 hover:text-sky-200"
            >
              joakimeriksson/fm1-emu
            </a>{' '}
            (MIT) · Firmwares stream on demand
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {FM1_CARTRIDGES.map((cart) => {
            const active = telemetry.cartridgeId === cart.id;
            return (
              <div
                key={cart.id}
                className={`flex flex-col justify-between gap-2 rounded-lg border p-3 transition-colors ${
                  active
                    ? 'border-amber-400/70 bg-[#171b28]'
                    : 'border-[#222836] bg-[#0e1118] hover:border-[#38425a]'
                }`}
              >
                <div className="flex flex-col gap-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-bold text-white">
                      {cart.name}{' '}
                      <span className="font-mono text-[10px] font-normal text-[#7f8ba1]">
                        {cart.version}
                      </span>
                    </span>
                    <span className="shrink-0 rounded bg-[#141824] px-1.5 py-0.5 font-mono text-[9px] text-amber-300">
                      {cart.tag}
                    </span>
                  </div>
                  <p className="text-[11px] leading-snug text-[#96a2b8]">{cart.about}</p>
                  {(cart.webDemoUrl || cart.webEditorUrl || cart.webInstallerUrl) && (
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      {cart.webDemoUrl && (
                        <a
                          href={cart.webDemoUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded border border-[#2a3142] bg-[#141824] px-1.5 py-0.5 font-mono text-[9px] text-amber-200 hover:border-amber-400"
                        >
                          Web Demo ↗
                        </a>
                      )}
                      {cart.webEditorUrl && (
                        <a
                          href={cart.webEditorUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded border border-[#2a3142] bg-[#141824] px-1.5 py-0.5 font-mono text-[9px] text-sky-200 hover:border-sky-400"
                        >
                          Editor ↗
                        </a>
                      )}
                      {cart.webInstallerUrl && (
                        <a
                          href={cart.webInstallerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded border border-[#2a3142] bg-[#141824] px-1.5 py-0.5 font-mono text-[9px] text-emerald-200 hover:border-emerald-400"
                        >
                          Flasher ↗
                        </a>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="truncate font-mono text-[9px] text-[#7f8ba1]">
                    {cart.license} · {cart.midiNote}
                  </span>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleLoadCartridge(cart)}
                    className={`shrink-0 rounded border px-2.5 py-1 text-[10px] font-bold cursor-pointer disabled:opacity-40 ${
                      active && isRunning
                        ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                        : 'border-sky-500/50 bg-sky-500/15 text-sky-200 hover:border-sky-400'
                    }`}
                  >
                    {active && isRunning ? 'Reboot' : 'Load'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};

export default Fm1EmuScreen;
