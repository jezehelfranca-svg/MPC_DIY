import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Music2,
  Play,
  Sparkles,
  Square,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  analyzeMidiToStyleProject,
  buildYamahaStyleBytes,
  CHORD_PRESETS,
  createDemoSongMidi,
  downloadYamahaStyle,
  formatChord,
  getSectionNotes,
  parseStyleMidiUpload,
  transposeNoteForChord,
  YAMAHA_ACTIVE_ROLES,
  YAMAHA_ROLE_META,
  YAMAHA_SECTIONS,
  type LiveChord,
  type StyleProject,
  type YamahaRole,
  type YamahaSectionId,
} from '../engine/stylemaker/yamahaStyle';
import { midiToHz, NOTE_LABELS } from '../engine/hyperriff/audioToMidi';
import type { ParsedMidiFile } from '../engine/harmony/midiImporter';

export interface StyleMakerScreenProps {
  resolveAudioTarget: () => { ctx: AudioContext | null; destination: AudioNode | null };
  /** Incoming MIDI transferred from HyperRiff Audio-to-MIDI. */
  incomingMidi?: { parsed: ParsedMidiFile; name: string; token: number } | null;
  /** Optional live chord pushed from the MPC keybed. */
  externalChord?: LiveChord | null;
  onNotify?: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

const panelCls = 'bg-[#0e1118] border border-[#222836] rounded-lg p-3 flex flex-col gap-2.5 min-w-0';
const btnCls =
  'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-[#222836] bg-[#141824] text-xs font-medium text-[#e8ecf4] hover:border-rose-500/60 hover:bg-[#1a2030] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const selectCls =
  'bg-[#0b0d12] border border-[#222836] rounded px-1.5 py-1 text-xs text-[#e8ecf4] focus:outline-none focus:border-rose-500';

/** Quick Web Audio drum/instrument voices for live arranger chord-following preview. */
function triggerStyleVoice(
  ctx: AudioContext,
  dest: AudioNode,
  role: Exclude<YamahaRole, 'exclude'>,
  midi: number,
  t0: number,
  durSec: number,
  vel: number
): void {
  const safeDur = Math.max(0.05, Math.min(3.5, durSec));
  if (role === 'rhythm1' || role === 'rhythm2') {
    if (midi === 35 || midi === 36) {
      // Kick
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(145, t0);
      osc.frequency.exponentialRampToValueAtTime(42, t0 + 0.12);
      g.gain.setValueAtTime(Math.max(0.05, vel * 0.52), t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
      osc.connect(g);
      g.connect(dest);
      osc.start(t0);
      osc.stop(t0 + 0.22);
    } else if (midi === 38 || midi === 40 || midi === 39 || midi === 37) {
      // Snare / Clap / Rim
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(midi === 37 ? 520 : 210, t0);
      osc.frequency.exponentialRampToValueAtTime(95, t0 + 0.09);
      g.gain.setValueAtTime(vel * 0.26, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.13);
      osc.connect(g);
      g.connect(dest);
      osc.start(t0);
      osc.stop(t0 + 0.14);
    } else {
      // Hi-hat / cymbal / perc
      const len = Math.max(256, Math.round(ctx.sampleRate * (midi === 49 ? 0.28 : 0.055)));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.35));
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = midi === 45 ? 600 : 5200;
      const g = ctx.createGain();
      g.gain.value = vel * (midi === 49 ? 0.2 : 0.12);
      src.connect(hp);
      hp.connect(g);
      g.connect(dest);
      src.start(t0);
    }
    return;
  }

  const osc = ctx.createOscillator();
  const filt = ctx.createBiquadFilter();
  const env = ctx.createGain();
  filt.type = 'lowpass';

  if (role === 'bass') {
    osc.type = 'sawtooth';
    filt.frequency.value = 520;
  } else if (role === 'pad') {
    osc.type = 'triangle';
    filt.frequency.value = 1400;
  } else if (role === 'phrase1' || role === 'phrase2') {
    osc.type = 'sawtooth';
    filt.frequency.value = 2600;
  } else {
    osc.type = 'triangle';
    filt.frequency.value = 2800;
  }

  const peak = role === 'pad' ? vel * 0.1 : role === 'bass' ? vel * 0.24 : vel * 0.16;
  const atk = role === 'pad' ? 0.08 : 0.01;
  osc.frequency.setValueAtTime(midiToHz(midi), t0);
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.linearRampToValueAtTime(peak, t0 + atk);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + safeDur + 0.05);

  osc.connect(filt);
  filt.connect(env);
  env.connect(dest);
  osc.start(t0);
  osc.stop(t0 + safeDur + 0.07);
}

export const StyleMakerScreen: React.FC<StyleMakerScreenProps> = ({
  resolveAudioTarget,
  incomingMidi,
  externalChord,
  onNotify,
}) => {
  const [project, setProject] = useState<StyleProject>(() =>
    analyzeMidiToStyleProject(createDemoSongMidi(), 'Demo Groove Style')
  );
  const [activeSection, setActiveSection] = useState<YamahaSectionId>('Main A');
  const [liveChord, setLiveChord] = useState<LiveChord>({ root: 9, quality: 'min' }); // Am
  const [followChords, setFollowChords] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playBar, setPlayBar] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const chordRef = useRef<LiveChord>(liveChord);
  const followRef = useRef(followChords);
  const projectRef = useRef(project);
  const sectionRef = useRef(activeSection);

  useEffect(() => { chordRef.current = liveChord; }, [liveChord]);
  useEffect(() => { followRef.current = followChords; }, [followChords]);
  useEffect(() => { projectRef.current = project; }, [project]);
  useEffect(() => { sectionRef.current = activeSection; }, [activeSection]);

  // Accept incoming live chord from MPC keybed
  useEffect(() => {
    if (externalChord) setLiveChord(externalChord);
  }, [externalChord]);

  // Accept transferred MIDI from HyperRiff Audio-to-MIDI
  useEffect(() => {
    if (!incomingMidi) return;
    const next = analyzeMidiToStyleProject(incomingMidi.parsed, incomingMidi.name || 'HyperRiff Style');
    setProject(next);
    setActiveSection(next.sections[0]?.id ?? 'Main A');
    onNotify?.(`Loaded "${next.name}" into Style Maker.`, 'success');
  }, [incomingMidi, onNotify]);

  const stopStyle = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setIsPlaying(false);
    setPlayBar(null);
  }, []);

  useEffect(() => () => stopStyle(), [stopStyle]);

  const scheduleSectionLoop = useCallback(() => {
    const { ctx, destination } = resolveAudioTarget();
    if (!ctx || !destination) return;
    if (ctx.state === 'suspended') void ctx.resume();

    const proj = projectRef.current;
    const secId = sectionRef.current;
    const { events, lengthBeats } = getSectionNotes(proj, secId);
    const region = proj.sections.find((s) => s.id === secId) ?? proj.sections[0];
    const secPerBeat = 60 / Math.max(40, proj.bpm);
    const loopMs = Math.max(400, lengthBeats * secPerBeat * 1000);
    const now = ctx.currentTime + 0.03;

    if (region) setPlayBar(region.startBar);

    for (const ev of events) {
      const pitch = followRef.current
        ? transposeNoteForChord(ev.midi, ev.role, ev.sourceChord, chordRef.current)
        : ev.midi;
      triggerStyleVoice(
        ctx,
        destination,
        ev.role,
        pitch,
        now + ev.timeBeats * secPerBeat,
        ev.durationBeats * secPerBeat,
        ev.velocity
      );
    }

    timerRef.current = window.setTimeout(() => {
      scheduleSectionLoop();
    }, loopMs);
  }, [resolveAudioTarget]);

  const togglePlay = useCallback(() => {
    if (isPlaying) {
      stopStyle();
    } else {
      setIsPlaying(true);
      scheduleSectionLoop();
    }
  }, [isPlaying, scheduleSectionLoop, stopStyle]);

  const handleUploadMidi = async (file: File) => {
    stopStyle();
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const parsed = parseStyleMidiUpload(buf);
      const cleanName = file.name.replace(/\.(mid|midi|kar)$/i, '') || 'Imported Style';
      const next = analyzeMidiToStyleProject(parsed, cleanName);
      setProject(next);
      setActiveSection(next.sections.some((s) => s.id === 'Main A') ? 'Main A' : next.sections[0].id);
      onNotify?.(`Analysed ${file.name}: ${next.totalBars} bars, ${next.mappings.length} tracks.`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Could not parse MIDI file.', 'error');
    }
  };

  const handleLoadDemo = () => {
    stopStyle();
    setProject(analyzeMidiToStyleProject(createDemoSongMidi(), 'Demo Groove Style'));
    setActiveSection('Main A');
    onNotify?.('Loaded 16-bar Demo Groove song.', 'info');
  };

  const handleExportSty = () => {
    const bytes = buildYamahaStyleBytes(project);
    downloadYamahaStyle(bytes, `${project.name.replace(/[^a-zA-Z0-9-_]+/g, '_') || 'mpc_style'}.sty`);
    onNotify?.(`Exported Yamaha SFF1 style (${bytes.length.toLocaleString()} bytes).`, 'success');
  };

  const updateSection = (id: YamahaSectionId, startBar: number, lengthBars: number) => {
    setProject((prev) => ({
      ...prev,
      sections: prev.sections.map((s) =>
        s.id === id
          ? {
              ...s,
              startBar: Math.max(1, Math.min(prev.totalBars, startBar)),
              lengthBars: Math.max(1, Math.min(prev.totalBars - Math.max(1, startBar) + 1, lengthBars)),
            }
          : s
      ),
    }));
  };

  const updateTrackMapping = (trackIndex: number, patch: Partial<{ role: YamahaRole; muted: boolean }>) => {
    setProject((prev) => ({
      ...prev,
      mappings: prev.mappings.map((m) => (m.trackIndex === trackIndex ? { ...m, ...patch } : m)),
    }));
  };

  const selectedRegion = project.sections.find((s) => s.id === activeSection) ?? project.sections[0];
  const excludedCount = useMemo(
    () => project.mappings.filter((m) => m.role === 'exclude').length,
    [project.mappings]
  );

  return (
    <div className="flex flex-col gap-3 h-full min-h-0 overflow-y-auto p-1" data-testid="stylemaker-screen">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0e1118] border border-[#222836] rounded-lg p-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="flex items-center gap-2 md:pr-2 md:border-r md:border-[#222836]">
            <Music2 className="w-4 h-4 text-amber-400 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-white leading-tight">Yamaha Style Maker (.sty)</h2>
              <p className="text-[11px] text-[#8e9ab0] truncate max-w-[240px]" data-testid="stylemaker-summary">
                {project.bpm} BPM · {NOTE_LABELS[project.keyRoot]} {project.keyScaleId === 'minor' ? 'Min' : 'Maj'} · {project.totalBars} bars · {project.timeSignature[0]}/{project.timeSignature[1]}
              </p>
            </div>
          </div>

          <input
            type="text"
            value={project.name}
            aria-label="Style name"
            onChange={(e) => setProject((p) => ({ ...p, name: e.target.value }))}
            className={`${selectCls} w-36 font-medium`}
          />

          <button
            type="button"
            data-testid="stylemaker-play"
            onClick={togglePlay}
            aria-pressed={isPlaying}
            className={`${btnCls} ${isPlaying ? 'border-rose-500 bg-rose-500/20 text-rose-100' : 'border-emerald-500/60 bg-emerald-500/15 text-emerald-100'}`}
          >
            {isPlaying ? <Square size={13} /> : <Play size={13} />}
            {isPlaying ? 'Stop Style' : 'Play Style'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".mid,.midi,.kar"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleUploadMidi(f);
              e.target.value = '';
            }}
          />
          <button type="button" className={btnCls} onClick={() => fileInputRef.current?.click()}>
            <Upload size={13} /> Import .mid / .kar
          </button>
          <button type="button" className={btnCls} onClick={handleLoadDemo}>
            <Sparkles size={13} /> Demo Song
          </button>
          <button
            type="button"
            data-testid="stylemaker-export-sty"
            onClick={handleExportSty}
            className={`${btnCls} border-amber-500/60 bg-amber-500/15 text-amber-100 font-semibold`}
          >
            <Download size={13} /> Export .sty
          </button>
        </div>
      </div>

      {/* Live Section Trigger + Chord-Following Strip */}
      <section className={panelCls} aria-label="Style sections and live chord trigger">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Yamaha style sections">
            {project.sections.map((sec) => {
              const meta = YAMAHA_SECTIONS.find((x) => x.id === sec.id);
              const active = activeSection === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  data-testid={`style-section-btn-${sec.id.replace(/\s+/g, '-').toLowerCase()}`}
                  aria-pressed={active}
                  onClick={() => setActiveSection(sec.id)}
                  className={`px-2.5 py-1.5 rounded border text-xs font-semibold cursor-pointer transition-colors ${
                    active
                      ? 'bg-white/10 text-white border-white/70'
                      : 'bg-[#141824] text-[#9aa5ba] border-[#222836] hover:text-white'
                  }`}
                  style={active && meta ? { borderColor: meta.color, color: meta.color } : undefined}
                >
                  {meta?.short ?? sec.id}
                  <span className="ml-1 text-[10px] opacity-70 font-mono">
                    {sec.startBar}–{sec.startBar + sec.lengthBars - 1}
                  </span>
                </button>
              );
            })}
          </div>

          <label className="inline-flex items-center gap-1.5 text-[11px] text-[#8e9ab0] cursor-pointer">
            <input
              type="checkbox"
              checked={followChords}
              aria-label="Transpose style live to chord"
              onChange={(e) => setFollowChords(e.target.checked)}
            />
            Chord Follow: <strong className="text-amber-300 font-mono">{formatChord(liveChord)}</strong>
          </label>
        </div>

        {/* Clickable Chord Audition Strip */}
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Live accompaniment chord">
          <span className="text-[11px] text-[#8e9ab0] mr-1">Chord:</span>
          {CHORD_PRESETS.map((cp) => {
            const selected = liveChord.root === cp.chord.root && liveChord.quality === cp.chord.quality;
            return (
              <button
                key={cp.label}
                type="button"
                aria-pressed={selected}
                onClick={() => setLiveChord(cp.chord)}
                className={`px-2 py-1 rounded border text-[11px] font-mono font-semibold cursor-pointer transition-colors ${
                  selected
                    ? 'border-amber-400 bg-amber-500/20 text-amber-100'
                    : 'border-[#222836] bg-[#10141f] text-[#8e9ab0] hover:text-white'
                }`}
              >
                {cp.label}
              </button>
            );
          })}
          <span className="ml-auto text-[11px] text-[#8e9ab0]">
            Or play chords on the keybed below
          </span>
        </div>
      </section>

      {/* Interactive Bar Timeline + Section Boundary Editor */}
      <section className={panelCls} aria-label="Song bar timeline and section boundaries">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] uppercase tracking-wider text-[#8e9ab0] font-semibold">
            Timeline &amp; Detected Chords · Edit {selectedRegion?.id}
          </span>
          {selectedRegion && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="text-[11px] text-[#8e9ab0] flex items-center gap-1">
                Start Bar
                <input
                  type="number"
                  min={1}
                  max={project.totalBars}
                  value={selectedRegion.startBar}
                  aria-label={`${selectedRegion.id} start bar`}
                  onChange={(e) => updateSection(selectedRegion.id, Number(e.target.value) || 1, selectedRegion.lengthBars)}
                  className={`${selectCls} w-14`}
                />
              </label>
              <label className="text-[11px] text-[#8e9ab0] flex items-center gap-1">
                Length
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, project.totalBars - selectedRegion.startBar + 1)}
                  value={selectedRegion.lengthBars}
                  aria-label={`${selectedRegion.id} length in bars`}
                  onChange={(e) => updateSection(selectedRegion.id, selectedRegion.startBar, Number(e.target.value) || 1)}
                  className={`${selectCls} w-14`}
                />
              </label>
            </div>
          )}
        </div>

        <div className="overflow-x-auto pb-1">
          <div className="flex gap-1 min-w-full" data-testid="stylemaker-bar-timeline">
            {project.bars.map((b) => {
              const inActive =
                selectedRegion &&
                b.bar >= selectedRegion.startBar &&
                b.bar < selectedRegion.startBar + selectedRegion.lengthBars;
              const activeMeta = YAMAHA_SECTIONS.find((s) => s.id === activeSection);
              const isPlayBar = playBar === b.bar;
              return (
                <button
                  key={b.bar}
                  type="button"
                  onClick={() => {
                    if (selectedRegion) updateSection(selectedRegion.id, b.bar, selectedRegion.lengthBars);
                  }}
                  title={`Bar ${b.bar} · ${b.chordName} · Click to start ${selectedRegion?.id ?? 'section'} here`}
                  className={`flex flex-col items-center justify-end flex-1 min-w-[30px] h-16 rounded border px-0.5 py-1 cursor-pointer transition-colors ${
                    inActive
                      ? 'bg-[#1a2234] text-white'
                      : 'bg-[#0b0e15] border-[#1f2637] text-[#6d7890] hover:border-[#3b4764]'
                  } ${isPlayBar ? 'ring-1 ring-emerald-400' : ''}`}
                  style={inActive && activeMeta ? { borderColor: activeMeta.color } : undefined}
                >
                  <div className="w-full flex-1 flex items-end justify-center pb-0.5">
                    <div
                      className="w-3.5 rounded-sm"
                      style={{
                        height: `${Math.max(12, Math.round(b.density * 100))}%`,
                        backgroundColor: inActive && activeMeta ? activeMeta.color : '#334155',
                      }}
                    />
                  </div>
                  <span className="text-[9px] font-mono leading-none">{b.chordName}</span>
                  <span className="text-[8px] font-mono opacity-60 leading-tight">{b.bar}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Track-to-Yamaha 8-Channel Mapper */}
      <section className={panelCls} aria-label="Yamaha style channel mapping">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] uppercase tracking-wider text-[#8e9ab0] font-semibold">
            Track → Yamaha Style Parts (SFF1 Channels 9–16)
          </span>
          <span className="text-[11px] text-[#8e9ab0]">
            {excludedCount > 0
              ? `${excludedCount} melody track${excludedCount === 1 ? '' : 's'} excluded for live playing`
              : 'All tracks included'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2" role="list" aria-label="MIDI track mappings">
          {project.mappings.map((m) => {
            const meta = YAMAHA_ROLE_META[m.role];
            return (
              <div
                key={m.trackIndex}
                role="listitem"
                className={`flex flex-col gap-1.5 rounded border px-2.5 py-2 ${
                  m.role === 'exclude'
                    ? 'bg-[#0b0d12] border-[#1f2637] opacity-75'
                    : 'bg-[#121622] border-[#252d40]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="min-w-0 flex items-center gap-2">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: meta.color }}
                      aria-hidden="true"
                    />
                    <span className="text-xs font-semibold text-[#e8ecf4] truncate">{m.trackName}</span>
                  </div>
                  <span className="text-[10px] font-mono text-[#8e9ab0] whitespace-nowrap shrink-0">
                    {m.noteCount}n · Ch {m.originalChannel + 1} · {NOTE_LABELS[m.avgPitch % 12]}{Math.floor(m.avgPitch / 12) - 1}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <select
                    aria-label={`Yamaha part for ${m.trackName}`}
                    value={m.role}
                    onChange={(e) => updateTrackMapping(m.trackIndex, { role: e.target.value as YamahaRole })}
                    className={`${selectCls} flex-1 min-w-0`}
                  >
                    {YAMAHA_ACTIVE_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {YAMAHA_ROLE_META[r].label} · Ch {YAMAHA_ROLE_META[r].channel + 1}
                      </option>
                    ))}
                    <option value="exclude">{YAMAHA_ROLE_META.exclude.label}</option>
                  </select>
                  <button
                    type="button"
                    aria-label={`${m.muted ? 'Unmute' : 'Mute'} ${m.trackName}`}
                    aria-pressed={m.muted}
                    disabled={m.role === 'exclude'}
                    onClick={() => updateTrackMapping(m.trackIndex, { muted: !m.muted })}
                    className={`${btnCls} !px-1.5 !py-1 shrink-0 ${m.muted ? 'border-amber-500/70 text-amber-200' : ''}`}
                  >
                    {m.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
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
