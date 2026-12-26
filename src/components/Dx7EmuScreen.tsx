import React, { useEffect, useRef, useState } from 'react';
import { EmulatorRecStatus, type EmulatorRecResult } from './EmulatorRecStatus';
import {
  ChevronLeft,
  ChevronRight,
  Circle,
  ExternalLink,
  RotateCcw,
  Square,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  DX7_STARTER_BANK,
  getDx7Algorithm,
  parseDx7Sysex,
  type Dx7Patch,
} from '../engine/dx7/dx7Engine';
import {
  DX7_BANK_GROUPS,
  DX7_INSTALLED_BANKS,
  formatDx7BankLabel,
  type Dx7InstalledBank,
} from '../engine/dx7/dx7BankCatalog';
import { dx7Host, type Dx7Telemetry } from '../engine/dx7/dx7Host';
import { FM1_KEYS, isSilentBuffer } from '../engine/fm1/fm1Catalog';

export interface Dx7EmuScreenProps {
  targetPadLabel: string;
  ensureAudioReady: () => boolean;
  onNotify: (text: string, tone?: 'info' | 'success' | 'error') => void;
  /** Saves the take to the selected pad; returns the saved (trimmed) duration in seconds, or undefined when nothing was saved. */
  onBounceToPad: (buffer: AudioBuffer, name: string) => number | undefined;
}

const WHITE_KEYS = FM1_KEYS.filter((k) => !k.isBlack);
const BLACK_KEYS = FM1_KEYS.filter((k) => k.isBlack);
const WHITE_COUNT = WHITE_KEYS.length;

function AlgorithmDiagram({ algorithm }: { algorithm: number }) {
  const spec = getDx7Algorithm(algorithm);
  const carrierSet = new Set(spec.carriers);
  // Simple compact 6-operator horizontal/layered grid inside 168x66 SVG
  const pos: Record<number, { x: number; y: number }> = {
    1: { x: 20, y: 50 },
    2: { x: 46, y: 50 },
    3: { x: 72, y: 50 },
    4: { x: 98, y: 50 },
    5: { x: 124, y: 50 },
    6: { x: 150, y: 50 },
  };
  // Place non-carriers slightly elevated so modulation arrows read clearly
  for (let op = 1; op <= 6; op++) {
    if (!carrierSet.has(op)) {
      const targetEdge = spec.edges.find(([m]) => m === op);
      const isTopMod = targetEdge && !carrierSet.has(targetEdge[1]);
      pos[op] = { x: pos[op].x, y: isTopMod ? 10 : 30 };
    }
  }

  return (
    <svg
      viewBox="0 0 170 66"
      className="h-16 w-40 shrink-0 rounded border border-[#1d3b38] bg-[#061211]"
      aria-label={`DX7 algorithm ${spec.id} routing diagram`}
    >
      {spec.edges.map(([m, d]) => {
        const a = pos[m];
        const b = pos[d];
        return (
          <line
            key={`${m}-${d}`}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke="#2dd4bf"
            strokeWidth={1.3}
            strokeOpacity={0.75}
          />
        );
      })}
      {/* Feedback loop indicator */}
      <circle
        cx={pos[spec.feedbackOp].x + 9}
        cy={pos[spec.feedbackOp].y - 6}
        r={5}
        fill="none"
        stroke="#fbbf24"
        strokeWidth={1.2}
      />
      {[1, 2, 3, 4, 5, 6].map((op) => {
        const isC = carrierSet.has(op);
        const { x, y } = pos[op];
        return (
          <g key={op}>
            <rect
              x={x - 8}
              y={y - 7}
              width={16}
              height={14}
              rx={2}
              fill={isC ? '#0f766e' : '#132028'}
              stroke={isC ? '#5eead4' : '#38bdf8'}
              strokeWidth={1}
            />
            <text
              x={x}
              y={y + 3}
              textAnchor="middle"
              fill={isC ? '#ecfeff' : '#cbd5e1'}
              fontSize={8}
              fontFamily="monospace"
              fontWeight="bold"
            >
              {op}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export const Dx7EmuScreen: React.FC<Dx7EmuScreenProps> = ({
  targetPadLabel,
  ensureAudioReady,
  onNotify,
  onBounceToPad,
}) => {
  const [telemetry, setTelemetry] = useState<Dx7Telemetry>(() => dx7Host.getTelemetry());
  const [patches, setPatches] = useState<readonly Dx7Patch[]>(() => dx7Host.getPatches());
  const [activePatch, setActivePatch] = useState<Dx7Patch>(() => structuredClone(dx7Host.getActivePatch()));
  const [pressedMidi, setPressedMidi] = useState<Set<number>>(() => new Set());
  const [recSec, setRecSec] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [selectedBankId, setSelectedBankId] = useState<string>(DX7_INSTALLED_BANKS[0].id);
  const [loadingBank, setLoadingBank] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bankCacheRef = useRef<Map<string, Dx7Patch[]>>(new Map());

  const loadInstalledBank = async (bank: Dx7InstalledBank, silent = false) => {
    setError(null);
    setSelectedBankId(bank.id);
    const cached = bankCacheRef.current.get(bank.id);
    if (cached) {
      dx7Host.loadBank(formatDx7BankLabel(bank), cached);
      if (!silent) onNotify(`Loaded ${bank.code} (${cached.length} voices).`, 'success');
      return;
    }
    setLoadingBank(true);
    try {
      const bankUrl =
        import.meta.env.MODE === 'single' ? (await import('../engine/dx7/dx7Inline')).inlineDx7Url(bank.url) : bank.url;
      const res = await fetch(bankUrl);
      if (!res.ok) throw new Error(`Could not load ${bank.code} (HTTP ${res.status}).`);
      const buf = await res.arrayBuffer();
      const parsed = parseDx7Sysex(buf);
      if (!parsed.ok) throw new Error(parsed.reason);
      bankCacheRef.current.set(bank.id, parsed.patches);
      dx7Host.loadBank(formatDx7BankLabel(bank), parsed.patches);
      if (!silent) onNotify(`Loaded ${bank.code} — ${bank.title} (${parsed.patches.length} voices).`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      if (!silent) onNotify(msg, 'error');
    } finally {
      setLoadingBank(false);
    }
  };

  useEffect(() => {
    if (dx7Host.getBankName() === 'DX7 Factory Starter') {
      void loadInstalledBank(DX7_INSTALLED_BANKS[0], true);
    }
    void dx7Host.ensureEngine();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stepBank = (delta: number) => {
    const idx = DX7_INSTALLED_BANKS.findIndex((b) => b.id === selectedBankId);
    const nextIdx = (idx + delta + DX7_INSTALLED_BANKS.length) % DX7_INSTALLED_BANKS.length;
    void loadInstalledBank(DX7_INSTALLED_BANKS[nextIdx]);
  };

  useEffect(() => {
    return dx7Host.subscribe((t) => {
      setTelemetry(t);
      setPatches(dx7Host.getPatches());
      setActivePatch(structuredClone(dx7Host.getActivePatch()));
    });
  }, []);

  // Leaving this screen mid-take must not strand the recording (its Stop button lives here): finish it into the pad.
  const bounceRef = useRef(onBounceToPad);
  bounceRef.current = onBounceToPad;
  useEffect(
    () => () => {
      if (!dx7Host.getTelemetry().isRecording) return;
      const buf = dx7Host.stopRecording();
      if (buf && buf.length > 0 && !isSilentBuffer(buf)) bounceRef.current(buf, `DX7 ${dx7Host.getTelemetry().patchName}`.slice(0, 22));
    },
    []
  );

  useEffect(() => {
    if (!telemetry.isRecording) {
      setRecSec(0);
      return;
    }
    const id = window.setInterval(() => {
      setRecSec(dx7Host.getTelemetry().recordSeconds);
    }, 100);
    return () => window.clearInterval(id);
  }, [telemetry.isRecording]);

  const handleLoadSysex = async (file: File) => {
    setError(null);
    const bytes = await file.arrayBuffer();
    const res = parseDx7Sysex(bytes);
    if (!res.ok) {
      setError(res.reason);
      onNotify(res.reason, 'error');
      return;
    }
    const bankName = file.name.replace(/\.(syx|sysex)$/i, '');
    dx7Host.loadBank(bankName, res.patches);
    onNotify(`Loaded ${res.patches.length} DX7 voice(s) from ${file.name}.`, 'success');
  };

  const [recResult, setRecResult] = useState<EmulatorRecResult | null>(null);
  const report = (text: string, tone: EmulatorRecResult['tone']) => {
    setRecResult({ tone, text });
    onNotify(text, tone);
  };

  const handleToggleRecord = async () => {
    if (telemetry.isRecording) {
      const buf = dx7Host.stopRecording();
      if (!buf || buf.length === 0) {
        report('No audio captured from DX7.', 'error');
        return;
      }
      if (isSilentBuffer(buf)) {
        report('The take was silent, so the pad was left unchanged. Play some notes while recording.', 'error');
        return;
      }
      const savedSec = onBounceToPad(buf, `DX7 ${telemetry.patchName}`.slice(0, 22));
      setRecResult(
        savedSec === undefined
          ? { tone: 'error', text: 'The take was not saved to a pad.' }
          : { tone: 'success', text: `Recorded ${savedSec.toFixed(1)}s of DX7 → pad ${targetPadLabel}` }
      );
      return;
    }
    if (!ensureAudioReady()) {
      report('Click anywhere or Enable Audio first.', 'error');
      return;
    }
    await dx7Host.ensureEngine();
    if (!dx7Host.startRecording()) {
      report('DX7 could not start recording. Wait for the engine to load, then try again.', 'error');
      return;
    }
    setRecResult(null);
    onNotify(`Recording DX7 → Pad ${targetPadLabel}…`, 'info');
  };

  const triggerKey = (midi: number, down: boolean) => {
    if (down) {
      if (!ensureAudioReady()) {
        onNotify('Click Enable Audio first.', 'error');
        return;
      }
      setPressedMidi((prev) => {
        const next = new Set(prev);
        next.add(midi);
        return next;
      });
      dx7Host.noteOn(midi, 108);
    } else {
      setPressedMidi((prev) => {
        const next = new Set(prev);
        next.delete(midi);
        return next;
      });
      dx7Host.noteOff(midi);
    }
  };

  const algoSpec = getDx7Algorithm(activePatch.algorithm);

  return (
    <div
      className="flex flex-col gap-3 pb-4"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer.files?.[0];
        if (f) void handleLoadSysex(f);
      }}
    >
      {/* Top Control Bar */}
      <section className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1f3633] bg-[#0b1314] px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span
            className={`h-2.5 w-2.5 rounded-full shrink-0 ${
              telemetry.engineStatus === 'ready'
                ? 'bg-emerald-400'
                : telemetry.engineStatus === 'error'
                  ? 'bg-rose-400'
                  : telemetry.engineStatus === 'loading'
                    ? 'bg-amber-400 animate-pulse'
                    : 'bg-teal-400/70'
            }`}
          />
          <h2 className="font-display text-sm font-bold tracking-tight text-white">
            DX7 6-Op FM
          </h2>
          <span
            data-testid="dx7-engine-badge"
            className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider ${
              telemetry.engineStatus === 'ready'
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                : telemetry.engineStatus === 'error'
                  ? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                  : telemetry.engineStatus === 'loading'
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                    : 'border-teal-500/40 bg-teal-500/10 text-teal-200'
            }`}
          >
            {telemetry.engineStatus === 'ready'
              ? 'MSFA WASM Live'
              : telemetry.engineStatus === 'loading'
                ? 'Booting WASM…'
                : telemetry.engineStatus === 'error'
                  ? 'WASM Error'
                  : 'MSFA WASM'}
          </span>
          <span className="truncate rounded border border-[#23423f] bg-[#0e1c1b] px-2 py-0.5 font-mono text-[10px] text-teal-200">
            {telemetry.bankName}
          </span>
          <span className="font-mono text-[10px] text-[#7ea39e] tabular-nums">
            {telemetry.activeVoices}/16 voices
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".syx,.sysex"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleLoadSysex(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-8 items-center gap-1.5 rounded border border-teal-500/50 bg-teal-500/15 px-2.5 text-[11px] font-semibold text-teal-100 hover:border-teal-400 cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>CART (.syx)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              dx7Host.loadBank('DX7 Factory Starter', DX7_STARTER_BANK);
              setError(null);
            }}
            className="inline-flex h-8 items-center rounded border border-[#23423f] bg-[#101e1d] px-2 text-[11px] font-semibold text-[#9ec4bf] hover:border-teal-400/60 cursor-pointer"
          >
            Starter Bank
          </button>

          <button
            type="button"
            onClick={handleToggleRecord}
            className={`inline-flex h-8 items-center gap-1.5 rounded border px-2.5 text-[11px] font-semibold cursor-pointer ${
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
            aria-label={telemetry.muted ? 'Unmute DX7' : 'Mute DX7'}
            onClick={() => dx7Host.setMuted(!telemetry.muted)}
            className="inline-flex h-8 w-8 items-center justify-center rounded border border-[#23423f] bg-[#101e1d] text-teal-100 hover:border-teal-400/60 cursor-pointer"
          >
            {telemetry.muted ? <VolumeX className="h-3.5 w-3.5 text-rose-300" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </section>

      {(error || telemetry.engineError) && (
        <div role="alert" className="rounded-md border border-rose-500/50 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
          {error ?? telemetry.engineError}
        </div>
      )}

      {/* Retro DX7 LCD + Macros */}
      <section className="rounded-xl border border-[#1f3633] bg-[linear-gradient(180deg,#121c1c_0%,#090f10_100%)] p-3 sm:p-4 shadow-2xl">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-lg border-2 border-[#050a0a] bg-[#071815] p-3">
          <div className="flex flex-col gap-1 min-w-0">
            <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-teal-400/80">
              YAMAHA DX7 · DEXED / MSFA WASM CORE
            </span>
            <div className="flex flex-wrap items-baseline gap-2.5">
              <span className="font-mono text-xl font-bold tracking-widest text-[#b6ff9f]">
                {String(telemetry.patchIndex + 1).padStart(2, '0')} {activePatch.name}
              </span>
              <span className="font-mono text-xs text-teal-300">
                ALG {activePatch.algorithm} · FB {activePatch.feedback}
              </span>
            </div>
            <span className="font-mono text-[10px] text-[#7ea39e]">
              Carriers: OP {algoSpec.carriers.join(', ')} · Feedback OP {algoSpec.feedbackOp}
            </span>
          </div>
          <AlgorithmDiagram algorithm={activePatch.algorithm} />
        </div>

        {/* Installed Bank Browser (35 Yamaha Black Boxes .syx modules = 1,120 voices) */}
        <div className="mt-3 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
              <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-teal-300 whitespace-nowrap">
                Installed Banks (35 · 1,120 Voices)
              </span>
              <div className="flex items-center gap-1 min-w-0 flex-1 sm:max-w-[340px]">
                <button
                  type="button"
                  aria-label="Previous DX7 bank"
                  disabled={loadingBank}
                  onClick={() => stepBank(-1)}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#23423f] bg-[#101e1d] text-teal-200 hover:border-teal-400 cursor-pointer disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <select
                  aria-label="Installed DX7 Bank"
                  value={selectedBankId}
                  onChange={(e) => {
                    const bank = DX7_INSTALLED_BANKS.find((b) => b.id === e.target.value);
                    if (bank) void loadInstalledBank(bank);
                  }}
                  className="h-7 min-w-0 flex-1 rounded border border-teal-500/50 bg-[#0d1c1b] px-2 font-mono text-[11px] font-semibold text-teal-100 hover:border-teal-400 focus:outline-none cursor-pointer"
                >
                  {DX7_BANK_GROUPS.map((group) => (
                    <optgroup key={group} label={group}>
                      {DX7_INSTALLED_BANKS.filter((b) => b.group === group).map((b) => (
                        <option key={b.id} value={b.id}>
                          {formatDx7BankLabel(b)}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <button
                  type="button"
                  aria-label="Next DX7 bank"
                  disabled={loadingBank}
                  onClick={() => stepBank(1)}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#23423f] bg-[#101e1d] text-teal-200 hover:border-teal-400 cursor-pointer disabled:opacity-40"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <a
              href="https://yamahablackboxes.com/collection/yamaha-dx7-synthesizer/patches/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-mono text-[10px] text-teal-300 hover:text-teal-200 underline decoration-teal-400/40"
            >
              <span>Source archive</span>
              <ExternalLink className="h-2.5 w-2.5 shrink-0" />
            </a>
          </div>

          <div className="flex items-center justify-between text-[10px] font-mono text-[#7ea39e]">
            <span>Voices ({patches.length}) — click or drop any custom .syx file</span>
            {loadingBank && <span className="text-amber-300">Loading bank…</span>}
          </div>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 max-h-44 overflow-y-auto pr-0.5">
            {patches.map((p, idx) => {
              const selected = idx === telemetry.patchIndex;
              return (
                <button
                  key={`${p.name}-${idx}`}
                  type="button"
                  onClick={() => dx7Host.selectPatch(idx)}
                  className={`truncate rounded border px-2 py-1.5 text-left font-mono text-[10px] font-semibold transition-colors cursor-pointer ${
                    selected
                      ? 'border-teal-400 bg-teal-500/20 text-teal-100'
                      : 'border-[#1d3130] bg-[#0b1515] text-[#9cb8b5] hover:border-teal-500/50'
                  }`}
                >
                  {String(idx + 1).padStart(2, '0')} {p.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* Global FM Macros */}
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4 rounded-lg border border-[#1d3130] bg-[#0b1314] p-2.5">
          <label className="flex flex-col gap-1 font-mono text-[10px] text-[#8ab0ab]">
            <span className="flex justify-between">
              <span>Algorithm</span>
              <span className="text-teal-200 tabular-nums">{activePatch.algorithm}</span>
            </span>
            <input
              type="range"
              aria-label="DX7 Algorithm"
              min={1}
              max={32}
              value={activePatch.algorithm}
              onChange={(e) => {
                const v = Number(e.target.value);
                dx7Host.updateActivePatch((p) => { p.algorithm = v; });
              }}
              className="accent-teal-400"
            />
          </label>

          <label className="flex flex-col gap-1 font-mono text-[10px] text-[#8ab0ab]">
            <span className="flex justify-between">
              <span>Feedback</span>
              <span className="text-teal-200 tabular-nums">{activePatch.feedback}</span>
            </span>
            <input
              type="range"
              aria-label="DX7 Feedback"
              min={0}
              max={7}
              value={activePatch.feedback}
              onChange={(e) => {
                const v = Number(e.target.value);
                dx7Host.updateActivePatch((p) => { p.feedback = v; });
              }}
              className="accent-amber-400"
            />
          </label>

          <label className="flex flex-col gap-1 font-mono text-[10px] text-[#8ab0ab]">
            <span className="flex justify-between">
              <span>Brightness</span>
              <span className="text-teal-200 tabular-nums">{Math.round(telemetry.brightness * 100)}%</span>
            </span>
            <input
              type="range"
              aria-label="DX7 Brightness"
              min={5}
              max={100}
              value={Math.round(telemetry.brightness * 100)}
              onChange={(e) => dx7Host.setBrightness(Number(e.target.value) / 100)}
              className="accent-teal-400"
            />
          </label>

          <label className="flex flex-col gap-1 font-mono text-[10px] text-[#8ab0ab]">
            <span className="flex justify-between">
              <span>Output</span>
              <span className="text-teal-200 tabular-nums">{Math.round(telemetry.volume * 100)}%</span>
            </span>
            <input
              type="range"
              aria-label="DX7 Output Volume"
              min={0}
              max={100}
              value={Math.round(telemetry.volume * 100)}
              onChange={(e) => dx7Host.setVolume(Number(e.target.value) / 100)}
              className="accent-emerald-400"
            />
          </label>
        </div>

        {/* 6 Operator Strips */}
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {activePatch.ops.map((op) => {
            const isCarrier = algoSpec.carriers.includes(op.op);
            return (
              <div
                key={op.op}
                className={`flex flex-col gap-1.5 rounded-lg border p-2 ${
                  op.enabled
                    ? isCarrier
                      ? 'border-teal-500/50 bg-[#0d1f1d]'
                      : 'border-[#1f3633] bg-[#0b1314]'
                    : 'border-[#1a2222] bg-[#070b0b] opacity-50'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] font-bold text-white">
                    OP {op.op}{' '}
                    <span className={isCarrier ? 'text-teal-300' : 'text-sky-300'}>
                      {isCarrier ? 'CAR' : 'MOD'}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      dx7Host.updateActivePatch((p) => {
                        p.ops[op.op - 1].enabled = !p.ops[op.op - 1].enabled;
                      })
                    }
                    className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold cursor-pointer ${
                      op.enabled ? 'bg-teal-500/25 text-teal-200' : 'bg-[#1f2937] text-[#9ca3af]'
                    }`}
                  >
                    {op.enabled ? 'ON' : 'OFF'}
                  </button>
                </div>

                <label className="flex flex-col gap-0.5 font-mono text-[9px] text-[#7ea39e]">
                  <span className="flex justify-between">
                    <span>LVL</span>
                    <span className="tabular-nums text-teal-100">{op.outputLevel}</span>
                  </span>
                  <input
                    type="range"
                    aria-label={`OP ${op.op} level`}
                    min={0}
                    max={99}
                    value={op.outputLevel}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      dx7Host.updateActivePatch((p) => { p.ops[op.op - 1].outputLevel = v; });
                    }}
                    className="h-3.5 accent-teal-400"
                  />
                </label>

                <label className="flex flex-col gap-0.5 font-mono text-[9px] text-[#7ea39e]">
                  <span className="flex justify-between">
                    <span>RATIO</span>
                    <span className="tabular-nums text-sky-200">
                      {op.oscMode === 1 ? 'FIX' : op.coarse === 0 ? '0.5' : op.coarse}.{String(op.fine).padStart(2, '0')}
                    </span>
                  </span>
                  <input
                    type="range"
                    aria-label={`OP ${op.op} ratio`}
                    min={0}
                    max={15}
                    value={Math.min(15, op.coarse)}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      dx7Host.updateActivePatch((p) => { p.ops[op.op - 1].coarse = v; });
                    }}
                    className="h-3.5 accent-sky-400"
                  />
                </label>
              </div>
            );
          })}
        </div>

        {/* 27-Key Keybed */}
        <div className="mt-4 flex flex-col gap-1.5">
          <div className="flex items-center justify-between px-0.5">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[#7ea39e]">
              DX7 Keybed (F3–G5) · Live MPK MIDI routed when active
            </span>
            <button
              type="button"
              onClick={() => dx7Host.allNotesOff()}
              className="inline-flex items-center gap-1 rounded border border-[#23423f] bg-[#101e1d] px-2 py-0.5 font-mono text-[10px] text-[#9ec4bf] hover:border-teal-400/60 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              Panic
            </button>
          </div>
          <div className="overflow-x-auto pb-1">
            <div className="relative h-24 min-w-[600px] select-none rounded-lg border border-[#1d3130] bg-[#060c0c] p-1">
              <div className="grid h-full w-full grid-cols-[repeat(16,minmax(0,1fr))] gap-1">
                {WHITE_KEYS.map((k) => {
                  const down = pressedMidi.has(k.midi);
                  return (
                    <button
                      key={k.midi}
                      type="button"
                      aria-label={`DX7 key ${k.label}`}
                      onPointerDown={(e) => {
                        e.currentTarget.setPointerCapture(e.pointerId);
                        triggerKey(k.midi, true);
                      }}
                      onPointerUp={() => triggerKey(k.midi, false)}
                      onPointerCancel={() => triggerKey(k.midi, false)}
                      className={`flex h-full flex-col items-center justify-end rounded-b border pb-1.5 font-mono text-[9px] font-semibold transition-colors cursor-pointer ${
                        down
                          ? 'border-teal-400 bg-teal-200 text-[#05100f]'
                          : 'border-[#2b4240] bg-[#e2e8f0] text-[#334155] hover:bg-white'
                      }`}
                    >
                      {k.label}
                    </button>
                  );
                })}
              </div>
              {BLACK_KEYS.map((k) => {
                const down = pressedMidi.has(k.midi);
                const leftPct = ((k.whiteIndex + 1) / WHITE_COUNT) * 100;
                return (
                  <button
                    key={k.midi}
                    type="button"
                    aria-label={`DX7 key ${k.label}`}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      triggerKey(k.midi, true);
                    }}
                    onPointerUp={(e) => {
                      e.stopPropagation();
                      triggerKey(k.midi, false);
                    }}
                    onPointerCancel={() => triggerKey(k.midi, false)}
                    style={{ left: `${leftPct}%`, width: `${(100 / WHITE_COUNT) * 0.62}%` }}
                    className={`absolute top-1 h-[56%] -translate-x-1/2 rounded-b border transition-colors cursor-pointer ${
                      down
                        ? 'border-teal-400 bg-teal-500 text-black'
                        : 'border-[#0f172a] bg-[#0f1717] text-[#94a3b8] hover:bg-[#1a2b2a]'
                    }`}
                  />
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Desktop FL Studio / Dexed Companion Strip */}
      <section className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1f3633] bg-[#0b1314] px-3 py-2 text-[11px] text-[#9ec4bf]">
        <span>
          Want full cycle-accurate DX7 in FL Studio? Use <strong className="text-white">Dexed</strong> (VST3/CLAP, free &amp; open source).
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="https://asb2m10.github.io/dexed/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded border border-teal-500/40 bg-teal-500/10 px-2 py-1 font-mono text-[10px] text-teal-200 hover:border-teal-400"
          >
            Dexed Downloads <ExternalLink className="h-2.5 w-2.5" />
          </a>
          <a
            href="https://github.com/asb2m10/dexed"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded border border-[#23423f] bg-[#101e1d] px-2 py-1 font-mono text-[10px] text-[#cbd5e1] hover:border-teal-400/50"
          >
            asb2m10/dexed <ExternalLink className="h-2.5 w-2.5" />
          </a>
        </div>
      </section>
    </div>
  );
};

export default Dx7EmuScreen;
