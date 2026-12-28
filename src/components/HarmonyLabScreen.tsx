import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Download, Dices, FileAudio, Info, Layers, Lock, Piano, Play, Plus, Sparkles, Square, Trash2, Unlock, Upload, X } from 'lucide-react';
import { mpcAudio } from '../engine/audioEngine';
import {
  ARP_PATTERNS,
  BASS_CATEGORIES,
  BASS_STYLES,
  BUNDLED_MIDI_PATTERNS,
  CHORD_RHYTHMS,
  CHORD_RHYTHM_CATEGORIES,
  COLOR_TOKENS,
  DATASET_CREDITS,
  DRUM_CATEGORIES,
  DRUM_MIDI,
  DRUM_STYLES,
  EXTENSIONS,
  GENRE_PRESETS,
  HARMONY_PATTERN_MANIFEST,
  PITCH_NAMES_FLAT,
  PITCH_NAMES_SHARP,
  SCALES,
  SCALE_LIST,
  STYLES,
  VOICING_STYLES,
  applyGenrePreset,
  colorChords,
  diatonicChords,
  extractAllMidiNotes,
  extractChordRhythmFromMidi,
  extractDrumPatternFromMidi,
  generateArp,
  generateBass,
  generateChordEvents,
  generateChordEventsFromPattern,
  generateDrums,
  generateProgression,
  getArpPattern,
  deriveImportLoopBeats,
  getBassStyle,
  getChordRhythm,
  getDrumStyle,
  getGenrePreset,
  getPresetOverriddenParts,
  getStyle,
  importBundledMidiBytes,
  isMagentaDrumStyle,
  keyPrefersFlats,
  parseMidiFile,
  pitchName,
  renderImportedDrumPattern,
  resolveToken,
  suggestNext,
  voiceProgression,
  type BassStyle,
  type BundledMidiPattern,
  type Chord,
  type ChordExtension,
  type ChordRhythmId,
  type DrumInstrumentId,
  type DrumStyleId,
  type GenrePreset,
  type ImportedPattern,
  type InstrumentId,
  type PatternProvenance,
  type NoteEvent,
  type PartId,
  type PartLocks,
  type VoicingStyle,
} from '../engine/harmony';
import {
  INSTRUMENTS,
  MELODIC_INSTRUMENT_GROUPS,
  type InstrumentGroup,
  type InstrumentInfo,
} from '../engine/harmony/instruments';
import { LoopScheduler, previewChord, type SchedulerPart } from '../engine/harmony/scheduler';
import { BUNDLED_INSTRUMENT_WAMS } from '../engine/wam/bundled/manifest';
import {
  formatInstrumentPluginValue,
  parseInstrumentPluginValue,
} from '../engine/plugins/wamMidi';
import { DEFAULT_PROGRAMS, downloadMidi, writeMidiFile } from '../engine/harmony/midiFile';
import type { HarmonySendMode, SendHarmonyToSceneRequest } from '../engine/harmony/sceneBridge';
import type { FullSongTemplateOptions } from '../engine/harmony/fullSongTemplate';
import { SunoWavGuideDrawer } from './SunoWavGuideDrawer';
import { CrteGranularScreen, type CrteControls, type CrtePadControls } from './CrteGranularScreen';
import { crteSynth } from '../engine/granular/crteSynth';
import { ProgressionStrip } from './ProgressionStrip';

import { OrbitScreen, type LayerHost } from './OrbitScreen';
import { defaultLayers, type LabSetup } from '../engine/orbit/layers';

interface HarmonyLabScreenProps {
  layers: LayerHost;
  view: 'harmony' | 'crte' | null;
  onViewChange: (view: 'harmony' | 'crte') => void;
  stopRef: React.Ref<() => void>;
  showPads: boolean;
  onTogglePads: () => void;
  crte: CrtePadControls;
  onNotify: (text: string, tone?: 'info' | 'success' | 'error') => void;
  ensureAudioReady: () => boolean | void;
  onSendToPianoRoll?: (
    events: (NoteEvent & { harmonyInstrument?: InstrumentId })[],
    label: string,
    instrument: InstrumentId
  ) => void;
  /** PR 07: Existing Flow scenes available for Replace / Duplicate targets. */
  flowScenes?: { id: string; name: string }[];
  /** PR 07: Commit selected Harmony Lab parts into a scene with native tick-precision notes. */
  onSendToScene?: (request: SendHarmonyToSceneRequest) => void;
  /** Generate a complete 9-section song template in the user's current key, genre, and BPM. */
  onGenerateFullSongTemplate?: (options: FullSongTemplateOptions) => void;
  /** Load the hand-tuned 9-section full song demo ("Midnight Skyline"). */
  onLoadFullSongDemo?: () => void;
  /** PR 07: True when the main project clock is playing (stops isolated preview). */
  projectTransportPlaying?: boolean;
  /** PR 3: Open the native GUI / knobs modal for a Harmony Lab part's WAM instrument plugin. */
  onOpenWamGui?: (part: PartId, pluginId: string) => void;
}

interface ProgItem {
  id: number;
  token: string;
  beats: number;
}

interface PartState {
  on: boolean;
  instrument: InstrumentId;
  wamPluginId?: string;
  volume: number;
}

const BEAT_CYCLE = [1, 2, 4, 8];
const MAX_CHORDS = 16;
const PART_LABEL: Record<PartId, string> = { chords: 'Chords', arp: 'Arp', bass: 'Bass', drums: 'Drums' };
const PART_COLOR: Record<PartId, string> = { chords: '#f43f5e', arp: '#f59e0b', bass: '#38bdf8', drums: '#34d399' };
/** Zero-based MIDI channels; 9 is the General MIDI drum channel (channel 10). */
const PART_CHANNEL: Record<PartId, number> = { chords: 0, arp: 1, bass: 2, drums: 9 };
const PART_IDS: PartId[] = ['chords', 'arp', 'bass', 'drums'];
const MELODIC_PART_IDS: PartId[] = ['chords', 'arp', 'bass'];
const DRUM_KIT_OPTIONS = INSTRUMENTS.filter((ins) => ins.group === 'drums');
const MELODIC_INSTRUMENTS = INSTRUMENTS.filter((ins) => ins.group !== 'drums');
const INSTRUMENT_BY_ID = new Map<InstrumentId, InstrumentInfo>(
  INSTRUMENTS.map((ins) => [ins.id, ins]),
);
const GROUP_COUNTS = (() => {
  const map: Record<string, number> = {};
  for (const ins of MELODIC_INSTRUMENTS) {
    map[ins.group] = (map[ins.group] ?? 0) + 1;
  }
  return map;
})();
/** Piano roll drum lanes, top to bottom. */
const DRUM_LANES = [
  { label: 'OH', midi: DRUM_MIDI.openHat },
  { label: 'CH', midi: DRUM_MIDI.closedHat },
  { label: 'PRC', midi: DRUM_MIDI.rim },
  { label: 'CLP', midi: DRUM_MIDI.clap },
  { label: 'SNR', midi: DRUM_MIDI.snare },
  { label: 'KCK', midi: DRUM_MIDI.kick },
];

const selectCls =
  'bg-[#0b0d12] border border-[#222836] rounded px-1.5 py-1 text-xs text-[#e8ecf4] focus:outline-none focus:border-rose-500 min-w-0';
const btnCls =
  'inline-flex items-center gap-1 px-2 py-1 rounded border border-[#222836] bg-[#141824] text-xs text-[#e8ecf4] hover:border-rose-500/60 hover:bg-[#1a2030] transition-colors';
const panelCls = 'bg-[#0e1118] border border-[#222836] rounded-lg p-3 flex flex-col gap-2 min-w-0';
const labelCls = 'text-[11px] text-[#8e9ab0] flex items-center gap-1.5';
const headCls = 'text-[11px] uppercase tracking-wider text-[#8e9ab0] font-semibold';

function pressedCls(on: boolean): string {
  return on ? 'border-rose-500 bg-rose-500/15 text-rose-200' : '';
}

const EXT_LABEL: Record<string, string> = Object.fromEntries(EXTENSIONS.map((e) => [e.id, e.label]));

/** Select values for imported MIDI patterns; the `imported:` prefix never collides with built-in ids. */
const CORE_DRUM_MIDIS = new Set<number>(Object.values(DRUM_MIDI));
const IMPORTED_DRUMS_VALUE = 'imported:drums';
const IMPORTED_CHORDS_VALUE = 'imported:chords';
const MAX_IMPORT_BYTES = 8 * 1024 * 1024;
const MAX_IMPORT_MIDI_NOTES = 25000;

interface ImportedMidiState {
  fileName: string;
  drums: ImportedPattern | null;
  chords: ImportedPattern | null;
  /** Verbatim note events preserved from the imported MIDI for one-click Piano Roll loading. */
  fullNotes?: NoteEvent[];
  /** True when the source MIDI combined drums/pads on a non-GM channel (e.g., MPC Beats ch 1). */
  drumChannelFallback?: boolean;
}

/** Provenance for a user-supplied local file (not a shipped dataset, so no external URL or CC BY attribution). */
function userImportSource(fileName: string): PatternProvenance {
  return {
    dataset: 'User MIDI import',
    url: 'local-file',
    version: 'n/a',
    item: fileName,
    license: 'User Import',
    attribution: `User-imported file ${fileName}`,
    changes: 'Rhythm extracted locally in the browser; original pitches discarded for chords.',
  };
}

function patternBars(pattern: ImportedPattern): number {
  const [num, den] = pattern.meter;
  const beatsPerBar = num > 0 && den > 0 ? (num * 4) / den : 4;
  return Math.round((pattern.loopBeats / beatsPerBar) * 100) / 100;
}

function initialProgression(): { items: ProgItem[]; nextId: number } {
  const style = getStyle('neoSoul');
  const gen = generateProgression({
    styleId: 'neoSoul',
    length: 4,
    seed: 1234,
    keyRootPc: 0,
    scaleId: 'minor',
    extension: style.extension,
  });
  return {
    items: gen.tokens.map((token, i) => ({ id: i + 1, token, beats: gen.beats[i] })),
    nextId: gen.tokens.length + 1,
  };
}

export const HarmonyLabScreen: React.FC<HarmonyLabScreenProps> = ({
  view,
  onViewChange,
  stopRef,
  showPads,
  onTogglePads,
  crte,
  layers,
  onNotify,
  ensureAudioReady,
  onSendToPianoRoll,
  flowScenes = [],
  onSendToScene,
  onGenerateFullSongTemplate,
  onLoadFullSongDemo,
  projectTransportPlaying = false,
  onOpenWamGui,
}) => {
  const saved = useRef(layers.saved).current;
  const [showLayers, setShowLayers] = useState(!!layers.openRebuild);
  const [slots, setSlots] = useState(() => saved?.slots ?? defaultLayers());
  const [saveLayers, setSaveLayers] = useState(!!saved || !!layers.openRebuild);
  const layerPlay = useRef<HTMLButtonElement>(null);
  const inLayers = view === 'harmony' && showLayers;
  const initial = useMemo(() => saved ? {
    items: saved.progression.map((item, i) => ({...item, id: i + 1})),
    nextId: saved.progression.length + 1,
  } : initialProgression(), [saved]);
  const nextIdRef = useRef(initial.nextId);
  const [progression, setProgression] = useState<ProgItem[]>(initial.items);
  const [keyRootPc, setKeyRootPc] = useState(saved?.keyRootPc ?? 0);
  const [scaleId, setScaleId] = useState(saved?.scaleId ?? 'minor');
  const [styleId, setStyleId] = useState('neoSoul');
  const [fusionStyleId, setFusionStyleId] = useState('');
  const [fusionMix, setFusionMix] = useState(0.5);
  const [extension, setExtension] = useState<ChordExtension>(saved?.extension ?? getStyle('neoSoul').extension);
  const [bpm, setBpm] = useState(saved?.bpm ?? 90);
  const [seed, setSeed] = useState(saved?.seed ?? 1234);
  const [genLength, setGenLength] = useState<4 | 8>(4);
  const [followStyleKey, setFollowStyleKey] = useState(false);
  const [voicingStyle, setVoicingStyle] = useState<VoicingStyle>(saved?.voicingStyle ?? 'close');
  const [chordRhythmId, setChordRhythmId] = useState<ChordRhythmId>('sustain');
  const [centerMidi, setCenterMidi] = useState(saved?.centerMidi ?? 60);
  const [voiceLeading, setVoiceLeading] = useState(saved?.voiceLeading ?? true);
  const [arpPatternId, setArpPatternId] = useState(saved?.arpPatternId ?? ARP_PATTERNS[0].id);
  const [arpSearch, setArpSearch] = useState('');
  const [arpRate, setArpRate] = useState<number | null>(saved?.arpRate ?? null);
  const [arpGate, setArpGate] = useState<number | null>(saved?.arpGate ?? null);
  const [arpOctaves, setArpOctaves] = useState<number | null>(saved?.arpOctaves ?? null);
  const [arpDensity, setArpDensity] = useState(saved?.arpDensity ?? 1);
  const [arpRotate, setArpRotate] = useState(saved?.arpRotate ?? 0);
  const [swing, setSwing] = useState(saved?.swing ?? 0);
  const [humanize, setHumanize] = useState(saved?.humanize ?? 0);
  const [bassStyle, setBassStyle] = useState<BassStyle>('sustain');
  const [drumStyle, setDrumStyle] = useState<DrumStyleId>('boomBap');
  const [drumPerc, setDrumPerc] = useState(true);
  const [drumFills, setDrumFills] = useState(true);
  const [activeGenrePresetId, setActiveGenrePresetId] = useState<string | null>(null);
  const [partLocks, setPartLocks] = useState<PartLocks>({
    chords: false,
    arp: false,
    bass: false,
    drums: false,
  });
  const [showCredits, setShowCredits] = useState(false);
  const [showSunoGuide, setShowSunoGuide] = useState(false);
  // Imported MIDI patterns live beside (never inside) drumStyle / chordRhythmId so Clear restores the prior built-in pick.
  const [importedMidi, setImportedMidi] = useState<ImportedMidiState | null>(null);
  const [useImportedDrums, setUseImportedDrums] = useState(false);
  const [useImportedChords, setUseImportedChords] = useState(false);
  const [importMessage, setImportMessage] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const midiInputRef = useRef<HTMLInputElement | null>(null);
  const importRequestIdRef = useRef(0);
  const selectDrumStyle = useCallback((nextStyle: DrumStyleId) => {
    setUseImportedDrums(false);
    setDrumStyle(nextStyle);
    setDrumFills(!isMagentaDrumStyle(nextStyle));
  }, []);
  const selectChordRhythm = useCallback((nextId: ChordRhythmId) => {
    setUseImportedChords(false);
    setChordRhythmId(nextId);
  }, []);
  const handleDrumSelect = (value: string) => {
    if (value === IMPORTED_DRUMS_VALUE) setUseImportedDrums(true);
    else selectDrumStyle(value as DrumStyleId);
  };
  const handleChordRhythmSelect = (value: string) => {
    if (value === IMPORTED_CHORDS_VALUE) setUseImportedChords(true);
    else selectChordRhythm(value as ChordRhythmId);
  };
  const [parts, setParts] = useState<Record<PartId, PartState>>({
    chords: { on: true, instrument: 'pad', volume: 0.7 },
    arp: { on: true, instrument: 'pluck', volume: 0.6 },
    bass: { on: true, instrument: 'subBass', volume: 0.8 },
    drums: { on: true, instrument: 'kitMpc808', volume: 0.78 },
  });
  const [soundGroupFilter, setSoundGroupFilter] = useState<'all' | Exclude<InstrumentGroup, 'drums'>>('all');
  const [soundSearch, setSoundSearch] = useState('');
  const [playing, setPlaying] = useState(false);
  const [useCrte, setUseCrte] = useState(view === 'crte');
  const crteControls = useRef<CrteControls>(null);
  const previewId = useRef(0);
  const auditionTimer = useRef<number | null>(null);
  const [activeSlot, setActiveSlot] = useState(-1);
  // PR 07: Send to Scene controls
  const [sendMode, setSendMode] = useState<HarmonySendMode>('new');
  const [sendTargetSceneId, setSendTargetSceneId] = useState<string>('');
  const [sendSceneName, setSendSceneName] = useState<string>('');
  const [sendPartsMask, setSendPartsMask] = useState<Record<PartId, boolean>>({
    chords: true,
    arp: true,
    bass: true,
    drums: true,
  });

  const resolvedTargetSceneId =
    sendTargetSceneId && flowScenes.some((s) => s.id === sendTargetSceneId)
      ? sendTargetSceneId
      : (flowScenes[0]?.id ?? '');

  const filteredMelodicInstruments = useMemo(() => {
    const q = soundSearch.trim().toLowerCase();
    return MELODIC_INSTRUMENTS.filter((ins) => {
      if (soundGroupFilter !== 'all' && ins.group !== soundGroupFilter) return false;
      if (!q) return true;
      return ins.name.toLowerCase().includes(q) || ins.description.toLowerCase().includes(q);
    });
  }, [soundGroupFilter, soundSearch]);

  const filteredMelodicIdSet = useMemo(
    () => new Set<InstrumentId>(filteredMelodicInstruments.map((i) => i.id)),
    [filteredMelodicInstruments],
  );

  const melodicOptGroups = useMemo(() => {
    const byGroup = new Map<string, InstrumentInfo[]>();
    for (const ins of filteredMelodicInstruments) {
      let arr = byGroup.get(ins.group);
      if (!arr) {
        arr = [];
        byGroup.set(ins.group, arr);
      }
      arr.push(ins);
    }
    return MELODIC_INSTRUMENT_GROUPS.map(({ group, label }) => ({
      group,
      label,
      items: byGroup.get(group) ?? [],
    }))
      .filter((g) => g.items.length > 0)
      .map((g) => (
        <optgroup key={g.group} label={`${g.label} (${g.items.length})`}>
          {g.items.map((ins) => (
            <option key={ins.id} value={ins.id} title={ins.description}>
              {ins.name}
            </option>
          ))}
        </optgroup>
      ));
  }, [filteredMelodicInstruments]);

  const schedulerRef = useRef<LoopScheduler | null>(null);
  if (!schedulerRef.current) {
    schedulerRef.current = new LoopScheduler(
      () => mpcAudio.ctx,
      () => mpcAudio.getSynthInput(),
      () => mpcAudio.getDrumInput(),
      (part, pluginId, midi, velocity, when, durationSec) => {
        mpcAudio.scheduleWamInstrumentNote(
          `harmony:${part}`,
          pluginId,
          midi,
          velocity,
          when,
          durationSec,
          'synth',
          0,
        );
      },
      () => {
        mpcAudio.allNotesOffWamInstruments();
      },
    );
  }
  const scheduler = schedulerRef.current;
  const playheadRef = useRef<SVGLineElement | null>(null);

  const style = getStyle(styleId);
  const flats = keyPrefersFlats(keyRootPc, scaleId);
  const keyName = pitchName(keyRootPc, flats);

  // ---- Derived data -------------------------------------------------------
  const chords: Chord[] = useMemo(
    () => progression.map((p) => resolveToken(p.token, keyRootPc, scaleId, extension)),
    [progression, keyRootPc, scaleId, extension]
  );
  const beats = useMemo(() => progression.map((p) => p.beats), [progression]);
  const loopBeats = useMemo(() => beats.reduce((a, b) => a + b, 0), [beats]);
  const starts = useMemo(() => {
    let acc = 0;
    return beats.map((b) => {
      const s = acc;
      acc += b;
      return s;
    });
  }, [beats]);
  const voiced = useMemo(
    () => voiceProgression(chords, voicingStyle, centerMidi, voiceLeading),
    [chords, voicingStyle, centerMidi, voiceLeading]
  );
  const setup = useMemo<LabSetup>(() => ({
    slots, progression: progression.map(({token, beats}) => ({token, beats})),
    keyRootPc, scaleId, extension, bpm, seed, voicingStyle, centerMidi, voiceLeading,
    arpPatternId, arpRate, arpGate, arpOctaves, arpDensity, arpRotate, swing, humanize,
  }), [slots, progression, keyRootPc, scaleId, extension, bpm, seed, voicingStyle, centerMidi,
    voiceLeading, arpPatternId, arpRate, arpGate, arpOctaves, arpDensity, arpRotate, swing, humanize]);
  useEffect(() => {
    if (saveLayers) layers.onSave(setup);
  }, [setup, saveLayers, layers.onSave]);
  const activeChordRhythm = useMemo(() => getChordRhythm(chordRhythmId), [chordRhythmId]);
  const activeBassStyle = useMemo(() => getBassStyle(bassStyle), [bassStyle]);
  const activeDrumStyle = useMemo(() => getDrumStyle(drumStyle), [drumStyle]);
  const activeGenrePreset = useMemo(
    () => (activeGenrePresetId ? getGenrePreset(activeGenrePresetId) : undefined),
    [activeGenrePresetId],
  );
  const importedDrums = importedMidi?.drums ?? null;
  const importedChords = importedMidi?.chords ?? null;
  const activeImportedDrums = useImportedDrums ? importedDrums : null;
  const activeImportedChords = useImportedChords ? importedChords : null;
  const hasImportedDrums = activeImportedDrums !== null;
  const hasImportedChords = activeImportedChords !== null;
  const overriddenPresetParts = useMemo(() => {
    if (!activeGenrePreset) return [] as PartId[];
    const overridden = getPresetOverriddenParts(
      {
        voicingStyle,
        chordRhythmId,
        arpPatternId,
        bassStyle,
        drumStyle,
        drumFills,
        drumKit: parts.drums.instrument as DrumInstrumentId,
        swing,
      },
      activeGenrePreset,
    );
    // An active imported groove/rhythm replaces the preset's own drums/chords even if the built-in picks still match.
    if (hasImportedDrums && !overridden.includes('drums')) overridden.push('drums');
    if (hasImportedChords && !overridden.includes('chords')) overridden.push('chords');
    return overridden;
  }, [activeGenrePreset, voicingStyle, chordRhythmId, arpPatternId, bassStyle, drumStyle, drumFills, parts.drums.instrument, swing, hasImportedDrums, hasImportedChords]);
  const drumSelectValue = activeImportedDrums ? IMPORTED_DRUMS_VALUE : drumStyle;
  const chordRhythmSelectValue = activeImportedChords ? IMPORTED_CHORDS_VALUE : chordRhythmId;
  const importedDrumOptgroup = importedDrums ? (
    <optgroup label="Imported MIDI">
      <option value={IMPORTED_DRUMS_VALUE} title={`Drum groove from ${importedMidi?.fileName ?? 'imported file'}`}>
        {importedDrums.name}
      </option>
    </optgroup>
  ) : null;
  const importedChordOptgroup = importedChords ? (
    <optgroup label="Imported MIDI">
      <option value={IMPORTED_CHORDS_VALUE} title={`Chord rhythm from ${importedMidi?.fileName ?? 'imported file'}`}>
        {importedChords.name}
      </option>
    </optgroup>
  ) : null;
  const chordNotes: NoteEvent[] = useMemo(
    () =>
      activeImportedChords
        ? generateChordEventsFromPattern(voiced, beats, activeImportedChords, { swing })
        : generateChordEvents(voiced, beats, chordRhythmId, { swing }),
    [voiced, beats, chordRhythmId, swing, activeImportedChords]
  );
  const arpNotes: NoteEvent[] = useMemo(
    () =>
      generateArp(voiced, beats, getArpPattern(arpPatternId), {
        rateOverride: arpRate ?? undefined,
        gate: arpGate ?? undefined,
        octavesOverride: arpOctaves ?? undefined,
        density: arpDensity,
        rotate: arpRotate,
        swing,
        humanize,
        seed,
      }),
    [voiced, beats, arpPatternId, arpRate, arpGate, arpOctaves, arpDensity, arpRotate, swing, humanize, seed]
  );
  const bassNotes: NoteEvent[] = useMemo(
    () => generateBass(chords, beats, bassStyle, { seed, swing }),
    [chords, beats, bassStyle, seed, swing]
  );
  const drumNotes: NoteEvent[] = useMemo(
    () =>
      activeImportedDrums
        ? renderImportedDrumPattern(activeImportedDrums, loopBeats, { swing, perc: drumPerc })
        : generateDrums(loopBeats, drumStyle, { swing, perc: drumPerc, fills: drumFills, seed }),
    [loopBeats, drumStyle, swing, drumPerc, drumFills, seed, activeImportedDrums]
  );
  const notesByPart: Record<PartId, NoteEvent[]> = useMemo(
    () => ({ chords: chordNotes, arp: arpNotes, bass: bassNotes, drums: drumNotes }),
    [chordNotes, arpNotes, bassNotes, drumNotes]
  );

  const diatonic = useMemo(() => diatonicChords(keyRootPc, scaleId, extension), [keyRootPc, scaleId, extension]);
  const color = useMemo(() => colorChords(keyRootPc, scaleId, extension), [keyRootPc, scaleId, extension]);
  const suggestions = useMemo(
    () =>
      suggestNext(
        progression.map((p) => p.token),
        styleId,
        { fusionStyleId: fusionStyleId || undefined, fusionMix }
      ).map((s) => ({ ...s, chord: resolveToken(s.token, keyRootPc, scaleId, extension) })),
    [progression, styleId, fusionStyleId, fusionMix, keyRootPc, scaleId, extension]
  );

  // ---- Scheduler sync -----------------------------------------------------
  const syncParts = useCallback((routeCrte: boolean) => {
    if (loopBeats <= 0) {
      // Empty progression: silence the loop instead of replaying stale notes.
      scheduler.setParts([], 4);
      if (scheduler.isPlaying()) {
        scheduler.stop();
        setPlaying(false);
        setActiveSlot(-1);
      }
      return;
    }
    const sp: SchedulerPart[] = PART_IDS.map((id) => ({
      part: id,
      notes: notesByPart[id],
      followNotes: id === 'chords' && routeCrte ? crteSynth.followHarmony : undefined,
      instrument: parts[id].instrument,
      ...(parts[id].wamPluginId ? { wamPluginId: parts[id].wamPluginId } : {}),
      volume: parts[id].volume,
      muted: !parts[id].on,
    }));
    scheduler.setParts(sp, loopBeats);
  }, [scheduler, notesByPart, parts, loopBeats]);

  useEffect(() => syncParts(useCrte), [syncParts, useCrte]);

  useEffect(() => {
    scheduler.setBpm(bpm);
  }, [scheduler, bpm]);

  // ---- Playback -----------------------------------------------------------
  const cancelAudition = useCallback(() => {
    if (auditionTimer.current !== null) {
      window.clearTimeout(auditionTimer.current);
      auditionTimer.current = null;
      crteSynth.stopAll();
    }
  }, []);

  const startPlayback = useCallback(async (routeCrte: boolean) => {
    if (projectTransportPlaying) {
      onNotify('Stop the main transport to preview the progression.', 'info');
      return;
    }
    if (loopBeats <= 0) {
      onNotify('Add a chord to the progression first', 'info');
      return;
    }
    const request = ++previewId.current;
    cancelAudition();
    ensureAudioReady();
    const ctx = mpcAudio.ctx;
    if (!ctx) {
      onNotify('Audio is not available yet', 'error');
      return;
    }
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        /* ignore */
      }
    }
    if (request !== previewId.current) return;
    if (routeCrte) crteControls.current?.prepare();
    else crteControls.current?.stop();
    syncParts(routeCrte);
    scheduler.setBpm(bpm);
    scheduler.start();
    setPlaying(scheduler.isPlaying());
  }, [ensureAudioReady, onNotify, scheduler, bpm, loopBeats, projectTransportPlaying, syncParts, cancelAudition]);

  const stopPlayback = useCallback(() => {
    previewId.current++;
    cancelAudition();
    scheduler.stop();
    setPlaying(false);
    setActiveSlot(-1);
    if (playheadRef.current) playheadRef.current.setAttribute('x1', '0%');
    if (playheadRef.current) playheadRef.current.setAttribute('x2', '0%');
  }, [scheduler, cancelAudition]);

  const stopStudio = useCallback(() => {
    stopPlayback();
    crteControls.current?.stop();
  }, [stopPlayback]);
  React.useImperativeHandle(stopRef, () => stopStudio, [stopStudio]);

  useEffect(() => {
    if (!view || inLayers || projectTransportPlaying) stopStudio();
    else if (!scheduler.isPlaying()) {
      cancelAudition();
      crteControls.current?.stop();
    }
  }, [view, inLayers, projectTransportPlaying, scheduler, stopStudio, cancelAudition]);

  useEffect(() => () => {
    previewId.current++;
    cancelAudition();
    scheduler.stop();
  }, [scheduler, cancelAudition]);

  const routeChords = (enabled: boolean) => {
    if (enabled === useCrte) return;
    const resume = scheduler.isPlaying();
    stopStudio();
    setUseCrte(enabled);
    if (resume) void startPlayback(enabled);
  };

  const togglePlayback = useCallback(() => {
    if (scheduler.isPlaying()) stopPlayback();
    else void startPlayback(useCrte);
  }, [scheduler, startPlayback, stopPlayback, useCrte]);

  const switchPanel = (enabled: boolean) => {
    if (enabled) setSaveLayers(true);
    stopStudio();
    setShowLayers(enabled);
  };
  const toggleRef = useRef(togglePlayback);
  toggleRef.current = inLayers ? () => layerPlay.current?.click() : togglePlayback;
  useEffect(() => {
    if (!view) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' && e.key !== ' ') return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON' || t?.isContentEditable) return;
      e.preventDefault();
      // Capture phase + stopPropagation keeps the app's own Space handler (main sequencer) from also firing.
      e.stopPropagation();
      if (e.repeat) return;
      toggleRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [view]);

  // Playhead + active-slot polling.
  const startsRef = useRef(starts);
  startsRef.current = starts;
  const loopRef = useRef(loopBeats);
  loopRef.current = loopBeats;
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = -2;
    const tick = () => {
      if (!scheduler.isPlaying()) {
        setPlaying(false);
        setActiveSlot(-1);
        return;
      }
      const pos = scheduler.getPositionBeats();
      const pct = `${(pos / Math.max(1, loopRef.current)) * 100}%`;
      const ph = playheadRef.current;
      if (ph) {
        ph.setAttribute('x1', pct);
        ph.setAttribute('x2', pct);
      }
      const st = startsRef.current;
      let idx = 0;
      for (let i = 0; i < st.length; i++) if (pos >= st[i]) idx = i;
      if (idx !== last) {
        last = idx;
        setActiveSlot(idx);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, scheduler]);

  // ---- Audition -----------------------------------------------------------
  const auditionMidis = useCallback(
    async (midis: number[]) => {
      if (useCrte && !scheduler.isPlaying()) {
        cancelAudition();
        crteControls.current?.prepare();
        crteSynth.setHeldNotes(midis);
        auditionTimer.current = window.setTimeout(() => {
          crteSynth.setHeldNotes([]);
          auditionTimer.current = null;
        }, 1200);
        return;
      }
      ensureAudioReady();
      const ctx = mpcAudio.ctx;
      const dest = mpcAudio.getSynthInput();
      if (!ctx || !dest || midis.length === 0) return;
      if (ctx.state === 'suspended') {
        try {
          await ctx.resume();
        } catch {
          /* ignore */
        }
      }
      if (parts.chords.wamPluginId) {
        const when = ctx.currentTime + 0.02;
        for (const m of midis) {
          mpcAudio.scheduleWamInstrumentNote(
            'harmony:chords',
            parts.chords.wamPluginId,
            m,
            0.7,
            when,
            1.2,
            'synth',
            0,
          );
        }
        return;
      }
      previewChord(ctx, dest, parts.chords.instrument, midis, 1.2, 0.7);
    },
    [ensureAudioReady, parts.chords.instrument, parts.chords.wamPluginId, useCrte, scheduler, cancelAudition]
  );

  const auditionChord = useCallback(
    (chord: Chord) => {
      void auditionMidis(voiceProgression([chord], voicingStyle, centerMidi, false)[0]);
    },
    [auditionMidis, voicingStyle, centerMidi]
  );

  // ---- Progression editing ------------------------------------------------
  const addToken = useCallback(
    (token: string) => {
      setProgression((prev) => {
        if (prev.length >= MAX_CHORDS) {
          onNotify(`Progression is limited to ${MAX_CHORDS} chords`, 'info');
          return prev;
        }
        return [...prev, { id: nextIdRef.current++, token, beats: style.beatsPerChord }];
      });
    },
    [onNotify, style.beatsPerChord]
  );

  const cycleBeats = (id: number) =>
    setProgression((prev) =>
      prev.map((p) => (p.id === id ? { ...p, beats: BEAT_CYCLE[(BEAT_CYCLE.indexOf(p.beats) + 1) % BEAT_CYCLE.length] } : p))
    );
  const moveSlot = (idx: number, dir: -1 | 1) =>
    setProgression((prev) => {
      const j = idx + dir;
      if (j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[j]] = [next[j], next[idx]];
      return next;
    });
  const removeSlot = (id: number) => setProgression((prev) => prev.filter((p) => p.id !== id));

  const generate = () => {
    const newSeed = Math.floor(Math.random() * 1_000_000_000);
    const scale = followStyleKey ? style.preferredScale : scaleId;
    if (followStyleKey) setScaleId(scale);
    const gen = generateProgression({
      styleId,
      length: genLength,
      seed: newSeed,
      keyRootPc,
      scaleId: scale,
      extension,
      fusionStyleId: fusionStyleId || undefined,
      fusionMix,
    });
    setSeed(newSeed);
    setProgression(gen.tokens.map((token, i) => ({ id: nextIdRef.current++, token, beats: gen.beats[i] })));
  };

  const changeStyle = (id: string) => {
    setStyleId(id);
    const s = getStyle(id);
    setBpm((b) => Math.min(180, Math.max(60, b < s.bpmRange[0] || b > s.bpmRange[1] ? Math.round((s.bpmRange[0] + s.bpmRange[1]) / 2) : b)));
  };

  // ---- Export -------------------------------------------------------------
  const exportMidi = (only?: PartId) => {
    const ids = (only ? [only] : PART_IDS).filter((id) => only || parts[id].on);
    if (ids.length === 0) {
      onNotify('Turn on at least one part to export', 'error');
      return;
    }
    const bytes = writeMidiFile({
      bpm,
      tracks: ids.map((id) => ({
        name: PART_LABEL[id],
        channel: PART_CHANNEL[id],
        program: DEFAULT_PROGRAMS[id],
        notes: notesByPart[id],
      })),
    });
    const suffix = only ? `-${only}` : '';
    const filename = `harmony-lab-${keyName}-${scaleId}-${styleId}-${bpm}bpm${suffix}.mid`;
    downloadMidi(bytes, filename);
    onNotify(`Exported ${filename}`, 'success');
  };

  /** Sends the arpeggio when its part is on, otherwise the voiced chords. */
  const sendToPianoRoll = () => {
    if (!onSendToPianoRoll) return;
    const useArp = parts.arp.on && arpNotes.length > 0;
    const events = useArp ? arpNotes : chordNotes;
    if (events.length === 0) {
      onNotify('Add a chord to the progression first', 'info');
      return;
    }
    stopPlayback();
    const part = useArp ? 'arp' : 'chords';
    onSendToPianoRoll(events, `${keyName} ${SCALES[scaleId]?.name ?? scaleId} ${part}`, parts[part].instrument);
  };

  /** PR 07: Send selected Harmony Lab parts directly into a Scene preserving exact timing & metadata. */
  const handleSendToScene = () => {
    if (!onSendToScene) return;
    if (loopBeats <= 0) {
      onNotify('Add at least one chord to the progression first', 'info');
      return;
    }
    const selectedParts = PART_IDS.filter((id) => sendPartsMask[id] && parts[id].on && notesByPart[id].length > 0);
    if (selectedParts.length === 0) {
      onNotify('Enable and check at least one part with notes to send to a Scene', 'error');
      return;
    }
    if ((sendMode === 'replace' || sendMode === 'duplicate') && !resolvedTargetSceneId) {
      onNotify('Create a scene first or switch mode to New', 'info');
      return;
    }
    stopPlayback();
    onSendToScene({
      mode: sendMode,
      sceneName: sendSceneName.trim() || `${keyName} ${style.name}`,
      targetSceneId: sendMode === 'new' ? undefined : resolvedTargetSceneId,
      selectedParts,
      parts: {
        chords: {
          part: 'chords',
          enabled: parts.chords.on,
          instrument: parts.chords.instrument,
          volume: parts.chords.volume,
          notes: chordNotes,
        },
        arp: {
          part: 'arp',
          enabled: parts.arp.on,
          instrument: parts.arp.instrument,
          volume: parts.arp.volume,
          notes: arpNotes,
        },
        bass: {
          part: 'bass',
          enabled: parts.bass.on,
          instrument: parts.bass.instrument,
          volume: parts.bass.volume,
          notes: bassNotes,
        },
        drums: {
          part: 'drums',
          enabled: parts.drums.on,
          instrument: parts.drums.instrument,
          volume: parts.drums.volume,
          notes: drumNotes,
        },
      },
      loopBeats,
      metadata: {
        keyName,
        keyRootPc,
        scaleId,
        styleId,
        bpm,
        seed,
        swing,
        humanize,
        voicingStyle,
        chordRhythmId: chordRhythmSelectValue,
        bassStyle,
        drumStyle: drumSelectValue,
        progression: progression.map((p) => ({ token: p.token, beats: p.beats })),
      },
    });
  };

  /** Parses a user-chosen .mid/.midi file and extracts a drum groove and/or chord rhythm mask from it. */
  const handleImportMidiFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = ''; // allow re-importing the same file
    if (!file) return;
    const reqId = ++importRequestIdRef.current;
    if (!/\.midi?$/i.test(file.name)) {
      setImportMessage({ tone: 'error', text: `"${file.name}" is not a .mid or .midi file.` });
      return;
    }
    if (file.size > MAX_IMPORT_BYTES) {
      setImportMessage({ tone: 'error', text: `"${file.name}" is too large to import (max 8 MB).` });
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (reqId !== importRequestIdRef.current) return; // superseded or cleared while reading
      const parsed = parseMidiFile(bytes, { maxNotes: MAX_IMPORT_MIDI_NOTES });
      const importLoopBeats = deriveImportLoopBeats(parsed);
      const baseName = file.name.replace(/\.midi?$/i, '');
      const source = userImportSource(file.name);
      const drumResult = extractDrumPatternFromMidi(parsed, {
        id: IMPORTED_DRUMS_VALUE,
        name: `${baseName} (drums)`,
        genre: 'Imported',
        loopBeats: importLoopBeats,
        allowNonGmChannelFallback: true,
        source,
      });
      const chordResult = extractChordRhythmFromMidi(parsed, {
        id: IMPORTED_CHORDS_VALUE,
        name: `${baseName} (chords)`,
        genre: 'Imported',
        loopBeats: importLoopBeats,
        excludeDrumMapped: drumResult.usedFallbackChannel === true,
        source,
      });
      const fullNotes = extractAllMidiNotes(parsed, { loopBeats: importLoopBeats });
      const drums = drumResult.pattern.events.length > 0 ? drumResult.pattern : null;
      const chords = chordResult.pattern.events.length > 0 ? chordResult.pattern : null;
      if (!drums && !chords && fullNotes.length === 0) {
        setImportMessage({
          tone: 'error',
          text: `No drum (channel 10) or melodic note events found in "${file.name}".`,
        });
        return;
      }
      setImportedMidi({
        fileName: file.name,
        drums,
        chords,
        fullNotes,
        drumChannelFallback: drumResult.usedFallbackChannel === true,
      });
      setUseImportedDrums(drums !== null);
      setUseImportedChords(chords !== null);
      const found = [
        drums ? `${drums.events.length} drum hits` : null,
        chords ? `${chords.events.length} chord hits` : null,
      ].filter(Boolean);
      const dropped = drums && drumResult.droppedCount > 0 ? ` (${drumResult.droppedCount} unmapped drum notes skipped)` : '';
      const chNote = drumResult.usedFallbackChannel ? ' · ch 1 kit fallback' : '';
      setImportMessage({
        tone: 'info',
        text: `Imported ${file.name}: ${found.join(' + ')}, ${patternBars(drums ?? chords!)} bars${chNote}${dropped}`,
      });
      onNotify(`Imported ${file.name}: ${found.join(' + ')}`, 'success');
    } catch (err) {
      if (reqId !== importRequestIdRef.current) return;
      const reason = err instanceof Error ? err.message : 'Unknown error';
      setImportMessage({ tone: 'error', text: `Could not import "${file.name}": ${reason}` });
    }
  };

  /** Fetches and loads a bundled reference MIDI asset (e.g. Track 01.mid) from /public/assets/aistudio/. */
  const handleLoadBundledMidi = async (entry: BundledMidiPattern) => {
    const reqId = ++importRequestIdRef.current;
    try {
      const res = await fetch(entry.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (reqId !== importRequestIdRef.current) return;
      const result = importBundledMidiBytes(bytes, entry);
      setImportedMidi({
        fileName: entry.fileName,
        drums: result.drums,
        chords: result.chords,
        fullNotes: result.fullNotes,
        drumChannelFallback: result.usedFallbackDrumChannel,
      });
      setUseImportedDrums(result.drums !== null);
      setUseImportedChords(result.chords !== null);
      const found = [
        result.drums ? `${result.drums.events.length} drum hits` : null,
        result.chords ? `${result.chords.events.length} chord hits` : null,
      ].filter(Boolean);
      setImportMessage({
        tone: 'info',
        text: `Loaded ${result.trackName} (${entry.fileName}, ${result.ppq} PPQ): ${found.join(' + ')}, ${entry.bars} bars · ${result.fullNotes.length} notes ready for Piano Roll`,
      });
      onNotify(`Loaded ${entry.name} (${result.fullNotes.length} notes)`, 'success');
    } catch (err) {
      if (reqId !== importRequestIdRef.current) return;
      const reason = err instanceof Error ? err.message : 'Unknown error';
      setImportMessage({ tone: 'error', text: `Could not load "${entry.fileName}": ${reason}` });
    }
  };

  /** Sends all verbatim notes from the active imported MIDI into the sequence Piano Roll. */
  const sendImportedToPianoRoll = () => {
    if (!onSendToPianoRoll || !importedMidi?.fullNotes?.length) return;
    if (importedMidi.drumChannelFallback) {
      const tagged = importedMidi.fullNotes.map((n) => ({
        ...n,
        harmonyInstrument: CORE_DRUM_MIDIS.has(n.midi)
          ? parts.drums.instrument
          : parts.chords.instrument,
      }));
      onSendToPianoRoll(tagged, importedMidi.fileName, parts.chords.instrument);
      return;
    }
    onSendToPianoRoll(importedMidi.fullNotes, importedMidi.fileName, parts.chords.instrument);
  };

  /** Drops imported patterns; the previous built-in drum style / chord rhythm picks are still held in state. */
  const clearImportedMidi = () => {
    importRequestIdRef.current += 1; // invalidate any in-flight import
    setImportedMidi(null);
    setUseImportedDrums(false);
    setUseImportedChords(false);
    setImportMessage(null);
  };

  /** One-click 9-section Full Song Template using the current Key, Scale, Style/Genre, and BPM. */
  const handleBuildFullSongTemplate = () => {
    if (!onGenerateFullSongTemplate) return;
    stopPlayback();
    onGenerateFullSongTemplate({
      keyRootPc,
      scaleId,
      styleId,
      genrePresetId: activeGenrePresetId,
      bpm,
      extension,
      seed,
      swing,
      verseTokens: progression.length >= 4 ? progression.slice(0, 4).map((p) => p.token) : undefined,
      instruments: {
        chords: parts.chords.instrument,
        arp: parts.arp.instrument,
        bass: parts.bass.instrument,
        drums: parts.drums.instrument,
      },
    });
  };

  const handleTriggerFullSongDemo = () => {
    if (!onLoadFullSongDemo) return;
    stopPlayback();
    onLoadFullSongDemo();
  };

  const setPart = (id: PartId, patch: Partial<PartState>) =>
    setParts((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));

  const togglePartLock = (id: PartId) =>
    setPartLocks((prev) => ({ ...prev, [id]: !prev[id] }));

  /** Applies a coordinated genre preset without changing user tempo or chord progression. */
  const handleSelectGenrePreset = (preset: GenrePreset) => {
    const next = applyGenrePreset(
      {
        voicingStyle,
        chordRhythmId,
        arpPatternId,
        bassStyle,
        drumStyle,
        drumFills,
        drumKit: parts.drums.instrument as DrumInstrumentId,
        swing,
      },
      preset,
      partLocks,
    );
    setActiveGenrePresetId(preset.id);
    setVoicingStyle(next.voicingStyle);
    setChordRhythmId(next.chordRhythmId);
    setArpPatternId(next.arpPatternId);
    setArpGate(null);
    setArpOctaves(null);
    setBassStyle(next.bassStyle);
    setDrumStyle(next.drumStyle);
    setDrumFills(next.drumFills);
    setSwing(next.swing);
    // A preset's unlocked drum / chord picks replace any imported MIDI selection.
    if (!partLocks.chords) setUseImportedChords(false);
    if (!partLocks.drums) setUseImportedDrums(false);
    if (!partLocks.drums) {
      setPart('drums', { instrument: next.drumKit });
    }
    const lockedList = PART_IDS.filter((id) => partLocks[id]).map((id) => PART_LABEL[id]);
    onNotify(
      lockedList.length > 0
        ? `Applied ${preset.name} (kept ${lockedList.join(', ')} locked; tempo & chords preserved)`
        : `Applied ${preset.name} arrangement (tempo & chords preserved)`,
      'success',
    );
  };

  const arpPattern = getArpPattern(arpPatternId);
  const filteredArpPatterns = useMemo(() => {
    const q = arpSearch.trim().toLowerCase();
    if (!q) return ARP_PATTERNS;
    return ARP_PATTERNS.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.order.toLowerCase().includes(q)
    );
  }, [arpSearch]);
  const arpCategories = useMemo(() => {
    const map = new Map<string, typeof ARP_PATTERNS>();
    for (const p of filteredArpPatterns) {
      const list = map.get(p.category) ?? [];
      list.push(p);
      map.set(p.category, list);
    }
    return [...map.entries()];
  }, [filteredArpPatterns]);
  const noteNames = flats ? PITCH_NAMES_FLAT : PITCH_NAMES_SHARP;

  return (
    <>
      {view === 'harmony' && (
        <div className="flex flex-wrap gap-2 mb-3 items-center" role="group" aria-label="Harmony Lab editor">
          <button type="button" className={btnCls + ' ' + pressedCls(!showLayers)}
            aria-pressed={!showLayers} onClick={() => switchPanel(false)}>Chords & patterns</button>
          <button type="button" className={btnCls + ' ' + pressedCls(showLayers)} data-testid="harmony-layers"
            aria-pressed={showLayers} onClick={() => switchPanel(true)}><Layers size={14}/> Instrument layers</button>
          {inLayers && <button type="button" className={btnCls + ' ml-auto'} onClick={onTogglePads}>
            {showPads ? 'Expand' : 'Show pads'}</button>}
        </div>
      )}
      {inLayers && <OrbitScreen {...layers} setup={setup} setSlots={setSlots}
        phrase={{voiced, beats, bpm}} chordNames={chords.map(c => c.symbol)}
        getBus={() => { ensureAudioReady(); return mpcAudio.getSynthInput(); }}
        playRef={layerPlay} projectPlaying={projectTransportPlaying}
        selectedPad={crte.targetPadLabel} pads={crte.samplerPads} notify={onNotify} />}
      {view && !inLayers && (
        <ProgressionStrip
          view={view}
          chordNames={chords.map((chord) => chord.symbol)}
          beats={beats}
          bpm={bpm}
          keyName={`${keyName} ${SCALES[scaleId].name}`}
          playing={playing}
          activeSlot={activeSlot}
          useCrte={useCrte}
          onRoute={routeChords}
          onTogglePlay={togglePlayback}
          onSwitch={() => {
            if (view === 'harmony' && !useCrte) routeChords(true);
            setShowLayers(false);
            onViewChange(view === 'harmony' ? 'crte' : 'harmony');
          }}
          showPads={showPads}
          onTogglePads={onTogglePads}
          chordsOn={parts.chords.on}
          onToggleChords={() => setPart('chords', { on: !parts.chords.on })}
        />
      )}
      <CrteGranularScreen
        {...crte}
        visible={view === 'crte'}
        controlsRef={crteControls}
        harmony={{ notes: chordNotes, beats: loopBeats, bpm, playing }}
        onStopHarmony={stopPlayback}
        onNotify={onNotify}
        ensureAudioReady={ensureAudioReady}
      />
      {view === 'harmony' && !inLayers && (
    <div className="flex flex-col gap-3 text-[#e8ecf4]" data-testid="harmony-lab">
      {/* 1. Header bar */}
      <div className={`${panelCls} gap-3`}>
        <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
          <h2 className="text-sm font-semibold tracking-wide mr-1 self-center">Harmony Lab</h2>
          <label className={`${labelCls} flex-col !items-start`}>
            Key
            <select
              className={selectCls}
              value={keyRootPc}
              onChange={(e) => setKeyRootPc(Number(e.target.value))}
              aria-label="Key"
            >
              {Array.from({ length: 12 }, (_, pc) => (
                <option key={pc} value={pc}>
                  {pitchName(pc, keyPrefersFlats(pc, scaleId))}
                </option>
              ))}
            </select>
          </label>
          <label className={`${labelCls} flex-col !items-start`}>
            Scale
            <select
              className={selectCls}
              value={scaleId}
              onChange={(e) => setScaleId(e.target.value)}
              aria-label="Scale"
              title={SCALES[scaleId]?.mood}
            >
              {SCALE_LIST.map((s) => (
                <option key={s.id} value={s.id} title={s.mood}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className={`${labelCls} flex-col !items-start`}>
            Style
            <select
              className={selectCls}
              value={styleId}
              onChange={(e) => changeStyle(e.target.value)}
              aria-label="Style"
              title={style.description}
            >
              {STYLES.map((s) => (
                <option key={s.id} value={s.id} title={s.description}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className={`${labelCls} flex-col !items-start`}>
            Fuse with
            <select
              className={selectCls}
              value={fusionStyleId}
              onChange={(e) => setFusionStyleId(e.target.value)}
              aria-label="Fuse with"
            >
              <option value="">None</option>
              {STYLES.filter((s) => s.id !== styleId).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          {fusionStyleId && (
            <label className={`${labelCls} flex-col !items-start`}>
              Mix {Math.round(fusionMix * 100)}%
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={fusionMix}
                onChange={(e) => setFusionMix(Number(e.target.value))}
                aria-label="Fusion mix"
                className="w-24 accent-rose-500"
              />
            </label>
          )}
          <label className={`${labelCls} flex-col !items-start`}>
            BPM
            <span className="flex items-center gap-1.5">
              <input
                type="range"
                min={60}
                max={180}
                value={bpm}
                onChange={(e) => setBpm(Number(e.target.value))}
                aria-label="BPM slider"
                className="w-24 accent-rose-500"
              />
              <input
                type="number"
                min={60}
                max={180}
                value={bpm}
                onChange={(e) => setBpm(Math.min(180, Math.max(60, Number(e.target.value) || 90)))}
                aria-label="BPM"
                className={`${selectCls} w-14`}
              />
            </span>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" data-testid="harmony-generate" onClick={generate} className={btnCls}>
            <Dices size={13} /> Generate
          </button>
          <div className="inline-flex" role="group" aria-label="Generated length">
            {([4, 8] as const).map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={genLength === n}
                onClick={() => setGenLength(n)}
                className={`${btnCls} ${n === 4 ? 'rounded-r-none' : 'rounded-l-none -ml-px'} ${pressedCls(genLength === n)}`}
              >
                {n}
              </button>
            ))}
          </div>
          <label className={labelCls}>
            <input
              type="checkbox"
              checked={followStyleKey}
              onChange={(e) => setFollowStyleKey(e.target.checked)}
              className="accent-rose-500"
            />
            Follow style key
          </label>
          <button
            type="button"
            data-testid="harmony-to-piano-roll"
            onClick={sendToPianoRoll}
            disabled={!onSendToPianoRoll}
            title="Replace the active sequence's Piano Roll notes with this arpeggio (or the chords when Arp is off)"
            className={`${btnCls} ml-auto disabled:opacity-40`}
          >
            <Piano size={13} /> → Piano Roll
          </button>
          <button type="button" data-testid="harmony-export" onClick={() => exportMidi()} className={btnCls}>
            <Download size={13} /> Export MIDI
          </button>
          <button
            type="button"
            data-testid="harmony-import-midi"
            onClick={() => midiInputRef.current?.click()}
            title="Import a .mid file to extract its drum groove (channel 10) and chord rhythm"
            className={btnCls}
          >
            <Upload size={13} /> Import MIDI
          </button>
          <input
            ref={midiInputRef}
            type="file"
            accept=".mid,.midi,audio/midi,audio/x-midi"
            aria-label="Import MIDI pattern"
            data-testid="harmony-import-midi-input"
            className="hidden"
            onChange={handleImportMidiFile}
          />
          {BUNDLED_MIDI_PATTERNS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              data-testid={entry.id === 'track-01-trap-kit-default' ? 'harmony-load-track-01' : `harmony-load-${entry.id}`}
              onClick={() => void handleLoadBundledMidi(entry)}
              title={entry.description}
              className={`${btnCls} ${importedMidi?.fileName === entry.fileName ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200' : ''}`}
            >
              <FileAudio size={13} /> {entry.fileName}
            </button>
          ))}
          {importedMidi && (
            <span
              data-testid="harmony-imported-badge"
              className="inline-flex items-center gap-1.5 max-w-[24rem] px-1.5 py-0.5 rounded border border-emerald-500/50 bg-emerald-500/10 text-[11px] text-emerald-200"
              title={`Imported MIDI: ${importedMidi.fileName}`}
            >
              <span className="truncate">{importedMidi.fileName}</span>
              {importedMidi.fullNotes && importedMidi.fullNotes.length > 0 && onSendToPianoRoll && (
                <button
                  type="button"
                  data-testid="harmony-imported-to-piano-roll"
                  onClick={sendImportedToPianoRoll}
                  title={`Send all ${importedMidi.fullNotes.length} verbatim notes from ${importedMidi.fileName} to the active sequence's Piano Roll`}
                  className="shrink-0 text-amber-200 hover:text-white underline cursor-pointer"
                >
                  → Roll ({importedMidi.fullNotes.length})
                </button>
              )}
              <button
                type="button"
                data-testid="harmony-import-clear"
                onClick={clearImportedMidi}
                aria-label="Clear imported MIDI"
                title="Clear imported MIDI and return to the built-in drum style and chord rhythm"
                className="shrink-0 text-emerald-300 hover:text-white cursor-pointer"
              >
                Clear
              </button>
            </span>
          )}
        </div>
        {importMessage && (
          <p
            role={importMessage.tone === 'error' ? 'alert' : 'status'}
            data-testid="harmony-import-message"
            className={`text-[11px] ${importMessage.tone === 'error' ? 'text-rose-300' : 'text-emerald-300'}`}
          >
            {importMessage.text}
          </p>
        )}
        {onSendToScene && (
          <div
            data-testid="harmony-send-to-scene-bar"
            className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#1e2433]"
          >
            <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300 flex items-center gap-1">
              <Layers size={12} /> Send to Scene
            </span>
            <div className="inline-flex" role="group" aria-label="Send to Scene mode">
              {(
                [
                  { id: 'new', label: 'New' },
                  { id: 'replace', label: 'Replace' },
                  { id: 'duplicate', label: 'Duplicate' },
                ] as { id: HarmonySendMode; label: string }[]
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  data-testid={`harmony-send-mode-${m.id}`}
                  aria-pressed={sendMode === m.id}
                  disabled={m.id !== 'new' && flowScenes.length === 0}
                  onClick={() => setSendMode(m.id)}
                  className={`${btnCls} rounded-none first:rounded-l last:rounded-r -ml-px first:ml-0 disabled:opacity-40 ${
                    sendMode === m.id ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200' : ''
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            {sendMode !== 'new' && flowScenes.length > 0 && (
              <select
                aria-label="Target scene"
                data-testid="harmony-send-target-scene"
                value={resolvedTargetSceneId}
                onChange={(e) => setSendTargetSceneId(e.target.value)}
                className={selectCls}
              >
                {flowScenes.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.name}
                  </option>
                ))}
              </select>
            )}
            {sendMode !== 'replace' && (
              <input
                type="text"
                aria-label="New scene name"
                data-testid="harmony-send-scene-name"
                value={sendSceneName}
                onChange={(e) => setSendSceneName(e.target.value)}
                placeholder={`${keyName} ${style.name}`}
                className={`${selectCls} w-36`}
              />
            )}
            <div className="inline-flex items-center gap-1" role="group" aria-label="Parts to send">
              {PART_IDS.map((pid) => {
                const active = sendPartsMask[pid] && parts[pid].on;
                return (
                  <button
                    key={pid}
                    type="button"
                    data-testid={`harmony-send-part-${pid}`}
                    aria-pressed={active}
                    onClick={() =>
                      setSendPartsMask((prev) => ({ ...prev, [pid]: !prev[pid] }))
                    }
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold cursor-pointer transition-colors ${
                      active
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                        : 'border-[#222836] bg-[#141824] text-[#7c88a1]'
                    }`}
                  >
                    {PART_LABEL[pid]}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              data-testid="harmony-send-to-scene-btn"
              onClick={handleSendToScene}
              className="ml-auto inline-flex items-center gap-1 px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              <Layers size={13} />
              <span>
                {sendMode === 'replace'
                  ? 'Replace Parts in Scene'
                  : sendMode === 'duplicate'
                    ? 'Duplicate & Send'
                    : 'Send to Scene'}
              </span>
            </button>
          </div>
        )}
        {(onGenerateFullSongTemplate || onLoadFullSongDemo) && (
          <div
            data-testid="harmony-full-song-bar"
            className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1e2433]"
          >
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-300 flex items-center gap-1 shrink-0">
                <Sparkles size={12} /> Full Song
              </span>
              <span className="text-[11px] text-[#8e9ab0] truncate">
                Intro → Verse 1 → Pre-Chorus → Chorus → Verse 2 → Bridge → Pre-Chorus → Chorus → Outro · 56 Bars
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {onGenerateFullSongTemplate && (
                <button
                  type="button"
                  data-testid="harmony-full-song-template-btn"
                  onClick={handleBuildFullSongTemplate}
                  title={`Generate 9-section 56-bar song in ${keyName} ${SCALES[scaleId]?.name ?? scaleId} (${activeGenrePreset?.name ?? style.name}) @ ${bpm} BPM`}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer transition-colors"
                >
                  <Sparkles size={13} />
                  <span>
                    Full Song Template ({keyName} {activeGenrePreset?.name ?? style.name} · {bpm} BPM)
                  </span>
                </button>
              )}
              {onLoadFullSongDemo && (
                <button
                  type="button"
                  data-testid="harmony-load-full-demo-btn"
                  onClick={handleTriggerFullSongDemo}
                  title="Load Midnight Skyline — a complete 9-section, 56-bar showcase song in F Minor @ 102 BPM"
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-violet-600/25 hover:bg-violet-600/40 border border-violet-400/50 text-violet-100 text-xs font-semibold cursor-pointer transition-colors"
                >
                  <Play size={12} />
                  <span>Load Full Demo</span>
                </button>
              )}
            </div>
          </div>
        )}
        <p className="text-[11px] text-[#8e9ab0]">
          {style.description} <span className="text-[#5d687e]">· {SCALES[scaleId]?.mood}</span>
        </p>
      </div>

      {/* 2. Chord palette */}
      <div className={panelCls}>
        <div className="flex flex-wrap items-center gap-2">
          <span className={headCls}>Chord palette</span>
          <div className="inline-flex flex-wrap" role="group" aria-label="Chord extension">
            {EXTENSIONS.map((ext) => (
              <button
                key={ext.id}
                type="button"
                aria-pressed={extension === ext.id}
                onClick={() => setExtension(ext.id)}
                className={`${btnCls} rounded-none first:rounded-l last:rounded-r -ml-px first:ml-0 ${pressedCls(extension === ext.id)}`}
              >
                {ext.label}
              </button>
            ))}
          </div>
        </div>
        <PaletteRow
          label={`Diatonic (${EXT_LABEL[extension]})`}
          chords={diatonic}
          tokens={diatonic.map((_, i) => String(i + 1))}
          onAudition={auditionChord}
          onAdd={addToken}
        />
        <PaletteRow
          label="Color"
          chords={color}
          tokens={[...COLOR_TOKENS]}
          onAudition={auditionChord}
          onAdd={addToken}
          accent
        />
      </div>

      {/* 3. Suggestions */}
      <div className={panelCls}>
        <span className={headCls}>Next chord ideas</span>
        <div className="flex flex-wrap gap-1.5">
          {suggestions.map((s) => (
            <button
              key={s.token}
              type="button"
              onClick={() => addToken(s.token)}
              aria-label={`Add ${s.chord.symbol}, ${Math.round(s.weight * 100)} percent`}
              className={`${btnCls} gap-1.5`}
            >
              <span className="font-semibold">{s.chord.symbol}</span>
              <span className="text-[#8e9ab0]">{s.chord.roman}</span>
              <span className="text-amber-400">{Math.round(s.weight * 100)}%</span>
            </button>
          ))}
        </div>
      </div>

      {/* 4. Timeline */}
      <div className={panelCls}>
        <div className="flex items-center gap-2">
          <span className={headCls}>
            Progression · {progression.length} chords · {loopBeats} beats
          </span>
          <button
            type="button"
            onClick={() => {
              setProgression([]);
              stopPlayback();
            }}
            className={`${btnCls} ml-auto`}
          >
            <Trash2 size={12} /> Clear
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5" data-testid="harmony-timeline">
          {progression.length === 0 && (
            <p className="text-xs text-[#8e9ab0]">Empty. Add chords from the palette or press Generate.</p>
          )}
          {progression.map((item, i) => {
            const chord = chords[i];
            const active = playing && activeSlot === i;
            return (
              <div
                key={item.id}
                data-testid="harmony-slot"
                style={{ flex: `${item.beats} 1 ${item.beats * 28 + 70}px` }}
                className={`min-w-[88px] rounded-lg border p-1.5 flex flex-col gap-1 transition-colors ${
                  active ? 'border-rose-500 bg-rose-500/15' : 'border-[#222836] bg-[#141824]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => auditionChord(chord)}
                  aria-label={`Audition ${chord.symbol}`}
                  className="text-left rounded hover:bg-white/5 px-1"
                >
                  <div className="text-sm font-semibold leading-tight truncate">{chord.symbol}</div>
                  <div className="text-[11px] text-[#8e9ab0]">{chord.roman}</div>
                </button>
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => cycleBeats(item.id)}
                    aria-label={`Length ${item.beats} beats, click to change`}
                    className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[11px] border border-amber-500/30"
                  >
                    {item.beats}b
                  </button>
                  <span className="flex-1" />
                  <button
                    type="button"
                    onClick={() => moveSlot(i, -1)}
                    disabled={i === 0}
                    aria-label={`Move ${chord.symbol} left`}
                    className="p-0.5 rounded text-[#8e9ab0] hover:text-white disabled:opacity-30"
                  >
                    <ArrowLeft size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveSlot(i, 1)}
                    disabled={i === progression.length - 1}
                    aria-label={`Move ${chord.symbol} right`}
                    className="p-0.5 rounded text-[#8e9ab0] hover:text-white disabled:opacity-30"
                  >
                    <ArrowRight size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeSlot(item.id)}
                    aria-label={`Remove ${chord.symbol}`}
                    className="p-0.5 rounded text-[#8e9ab0] hover:text-rose-400"
                  >
                    <X size={12} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 4b. Coordinated Genre Presets & Attribution */}
      <div className={panelCls} data-testid="genre-presets-panel">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className={headCls}>Genre Presets ({GENRE_PRESETS.length})</span>
            <span className="text-[11px] text-[#7b879e]">
              Coordinates parts without changing your tempo or progression
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex items-center gap-1" role="group" aria-label="Lock individual parts when changing presets">
              <span className="text-[10px] text-[#6d7a94] mr-0.5">Lock:</span>
              {PART_IDS.map((id) => {
                const locked = partLocks[id];
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={locked}
                    aria-label={`Lock ${PART_LABEL[id]} part`}
                    onClick={() => togglePartLock(id)}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] transition-colors ${
                      locked
                        ? 'border-amber-500/70 bg-amber-500/15 text-amber-200'
                        : 'border-[#222836] bg-[#141824] text-[#8e9ab0] hover:text-white'
                    }`}
                  >
                    {locked ? <Lock size={10} /> : <Unlock size={10} />}
                    {PART_LABEL[id]}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              data-testid="suno-wav-guide-toggle"
              aria-expanded={showSunoGuide}
              onClick={() => {
                setShowSunoGuide((v) => !v);
                setShowCredits(false);
              }}
              className={`${btnCls} !py-0.5 !text-[11px] ${pressedCls(showSunoGuide)}`}
            >
              <FileAudio size={12} /> WAV Template Guide
            </button>
            <button
              type="button"
              data-testid="pattern-credits-toggle"
              aria-expanded={showCredits}
              onClick={() => {
                setShowCredits((v) => !v);
                setShowSunoGuide(false);
              }}
              className={`${btnCls} !py-0.5 !text-[11px] ${pressedCls(showCredits)}`}
            >
              <Info size={12} /> Credits ({HARMONY_PATTERN_MANIFEST.length} CC BY)
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {GENRE_PRESETS.map((preset) => {
            const active = activeGenrePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                data-testid="genre-preset-btn"
                aria-pressed={active}
                title={`${preset.description} (Suggested: ${preset.suggestedBpm} BPM)`}
                onClick={() => handleSelectGenrePreset(preset)}
                className={`px-2 py-1 rounded border text-xs transition-colors cursor-pointer ${
                  active
                    ? 'border-rose-500 bg-rose-500/15 text-rose-200'
                    : 'border-[#222836] bg-[#141824] text-[#cbd5e1] hover:border-rose-500/50 hover:text-white'
                }`}
              >
                {preset.name}
              </button>
            );
          })}
        </div>
        {activeGenrePreset && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#8e9ab0]">
            <span>{activeGenrePreset.description}</span>
            {overriddenPresetParts.length > 0 && (
              <span className="text-amber-300" data-testid="preset-overrides">
                Overridden: {overriddenPresetParts.map((p) => PART_LABEL[p]).join(', ')}
              </span>
            )}
            {bpm !== activeGenrePreset.suggestedBpm && (
              <button
                type="button"
                data-testid="apply-suggested-bpm"
                onClick={() => setBpm(activeGenrePreset.suggestedBpm)}
                className="text-rose-300 hover:text-rose-200 underline underline-offset-2 cursor-pointer"
              >
                Set tempo to {activeGenrePreset.suggestedBpm} BPM
              </button>
            )}
          </div>
        )}
        {showSunoGuide && (
          <SunoWavGuideDrawer
            currentBpm={bpm}
            currentKey={keyName}
            activePresetId={activeGenrePresetId}
            onApplyPreset={handleSelectGenrePreset}
          />
        )}
        {showCredits && (
          <div
            data-testid="pattern-credits-drawer"
            className="mt-1 rounded border border-[#222836] bg-[#0b0d12] p-2.5 flex flex-col gap-2 text-[11px]"
          >
            <div className="text-[10px] uppercase tracking-wider text-[#7b879e] font-semibold">
              Attributed External Pattern Packs ({HARMONY_PATTERN_MANIFEST.length} CC BY 4.0 Patterns)
            </div>
            {DATASET_CREDITS.map((credit) => (
              <div key={credit.id} className="flex flex-col gap-0.5 border-l-2 border-rose-500/40 pl-2">
                <div className="flex flex-wrap items-center gap-2 text-[#e8ecf4] font-medium">
                  <span>{credit.dataset}</span>
                  <span className="text-[10px] text-emerald-300 font-mono">{credit.license}</span>
                  <span className="text-[10px] text-[#7b879e]">
                    {credit.patternCount} {credit.part} patterns
                  </span>
                </div>
                <p className="text-[#8e9ab0]">{credit.attribution}</p>
                <p className="text-[10px] text-[#6d7a94]">Changes: {credit.changes}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 5. Panels */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className={panelCls}>
          <div className="flex items-center justify-between gap-2">
            <span className={headCls}>Voicing &amp; Comping</span>
            <span className="font-mono text-[10px] text-[#7b879e] tabular-nums">
              {CHORD_RHYTHMS.length} rhythms
            </span>
          </div>
          <label className={labelCls}>
            Style
            <select
              className={`${selectCls} flex-1`}
              value={voicingStyle}
              onChange={(e) => setVoicingStyle(e.target.value as VoicingStyle)}
              aria-label="Voicing style"
            >
              {VOICING_STYLES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-center gap-1 min-w-0">
            <label className={`${labelCls} flex-1 min-w-0`}>
              <span>Rhythm</span>
              <select
                className={`${selectCls} flex-1 w-full`}
                value={chordRhythmSelectValue}
                onChange={(e) => handleChordRhythmSelect(e.target.value)}
                aria-label="Chord comping rhythm"
              >
                {importedChordOptgroup}
                {CHORD_RHYTHM_CATEGORIES.map((category) => (
                  <optgroup key={category} label={category}>
                    {CHORD_RHYTHMS.filter((r) => r.category === category).map((r) => (
                      <option key={r.id} value={r.id} title={r.description}>
                        {r.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => {
                const others = CHORD_RHYTHMS.filter((r) => r.id !== chordRhythmId || activeImportedChords);
                const pick = others[Math.floor(Math.random() * others.length)];
                if (pick) selectChordRhythm(pick.id);
              }}
              aria-label="Random chord rhythm"
              title="Random chord rhythm"
              className={`${btnCls} !px-1.5 !py-1 shrink-0`}
            >
              <Dices className="w-3 h-3" />
            </button>
          </div>
          <div className={labelCls}>
            Octave
            <button
              type="button"
              className={btnCls}
              aria-label="Octave down"
              onClick={() => setCenterMidi((c) => Math.max(36, c - 12))}
            >
              -
            </button>
            <span className="text-[#e8ecf4] w-14 text-center">
              {noteNames[centerMidi % 12]}
              {Math.floor(centerMidi / 12) - 1}
            </span>
            <button
              type="button"
              className={btnCls}
              aria-label="Octave up"
              onClick={() => setCenterMidi((c) => Math.min(84, c + 12))}
            >
              +
            </button>
          </div>
          <button
            type="button"
            aria-pressed={voiceLeading}
            onClick={() => setVoiceLeading((v) => !v)}
            className={`${btnCls} self-start ${pressedCls(voiceLeading)}`}
          >
            Voice leading {voiceLeading ? 'on' : 'off'}
          </button>
          {activeImportedChords ? (
            <p className="text-[11px] text-[#8e9ab0]" data-testid="chord-rhythm-imported-note">
              Imported chord rhythm from {importedMidi?.fileName} · {activeImportedChords.events.length} hits over{' '}
              {patternBars(activeImportedChords)} bars · applied to your progression.
            </p>
          ) : (
            <p className="text-[11px] text-[#8e9ab0]">{activeChordRhythm.description}</p>
          )}
          {!activeImportedChords && activeChordRhythm.source && (
            <p className="text-[10px] text-[#6d7a94]" data-testid="chord-rhythm-credit">
              {activeChordRhythm.source.attribution} · {activeChordRhythm.source.license}
            </p>
          )}
        </div>

        <div className={`${panelCls} md:col-span-3 order-first`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={`${headCls} whitespace-nowrap`}>Arpeggiator ({ARP_PATTERNS.length})</span>
            <button
              type="button"
              onClick={() => {
                const pool = filteredArpPatterns.length > 0 ? filteredArpPatterns : ARP_PATTERNS;
                const candidates = pool.filter((p) => p.id !== arpPatternId);
                const pick =
                  candidates.length > 0
                    ? candidates[Math.floor(Math.random() * candidates.length)]
                    : pool[0];
                if (pick) {
                  setArpPatternId(pick.id);
                  setArpGate(null);
                  setArpOctaves(null);
                }
              }}
              className="px-2 py-0.5 rounded border border-[#2a3245] bg-[#181e2c] hover:border-amber-500/60 text-[11px] text-[#cbd5e1] whitespace-nowrap shrink-0 cursor-pointer"
              title="Pick a random arpeggiator pattern"
            >
              Random Arp
            </button>
          </div>
          <input
            type="search"
            value={arpSearch}
            onChange={(e) => setArpSearch(e.target.value)}
            placeholder="Filter patterns (e.g. house, travis, trap, waltz...)"
            aria-label="Filter arpeggiator patterns"
            className="w-full rounded border border-[#222836] bg-[#0f131d] px-2 py-1 text-[11px] text-[#e8ecf4] placeholder-[#5d687e] focus:outline-none focus:border-amber-500/60"
          />
          <div className="flex flex-col gap-1.5 max-h-64 overflow-y-auto pr-1" aria-label="Arp pattern">
            {arpCategories.length === 0 ? (
              <span className="text-[11px] text-[#6b768d] py-2">No matching arpeggiator patterns.</span>
            ) : (
              arpCategories.map(([cat, list]) => (
                <div key={cat} className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] text-[#5d687e] w-16 shrink-0">{cat}</span>
                  {list.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={arpPatternId === p.id}
                      onClick={() => {
                        setArpPatternId(p.id);
                        setArpGate(null);
                        setArpOctaves(null);
                      }}
                      className={`px-1.5 py-0.5 rounded border border-[#222836] bg-[#141824] text-[11px] hover:border-amber-500/60 cursor-pointer ${
                        arpPatternId === p.id ? 'border-amber-500 bg-amber-500/15 text-amber-200' : ''
                      }`}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-3 gap-y-2 pt-1 border-t border-[#1e2433]">
            <label className={labelCls}>
              Rate
              <select
                className={selectCls}
                value={arpRate ?? ''}
                onChange={(e) => setArpRate(e.target.value ? Number(e.target.value) : null)}
                aria-label="Arp rate"
              >
                <option value="">Pattern ({arpPattern.division}/beat)</option>
                {[2, 3, 4, 6].map((r) => (
                  <option key={r} value={r}>
                    {r}/beat
                  </option>
                ))}
              </select>
            </label>
            <label className={labelCls}>
              Octaves
              <select
                className={selectCls}
                value={arpOctaves ?? ''}
                onChange={(e) => setArpOctaves(e.target.value ? Number(e.target.value) : null)}
                aria-label="Arp octaves"
              >
                <option value="">{`Pattern (${arpPattern.octaves} oct)`}</option>
                {[1, 2, 3].map((o) => (
                  <option key={o} value={o}>
                    {o} oct
                  </option>
                ))}
              </select>
            </label>
            <Slider
              label={`Gate ${Math.round((arpGate ?? arpPattern.gate) * 100)}%${arpGate === null ? ' (auto)' : ''}`}
              value={arpGate ?? arpPattern.gate}
              min={0.05}
              max={1}
              step={0.05}
              onChange={setArpGate}
            />
            <Slider
              label={`Density ${Math.round(arpDensity * 100)}%`}
              value={arpDensity}
              min={0.25}
              max={1}
              step={0.05}
              onChange={setArpDensity}
            />
            <Slider label={`Rotate ${arpRotate} steps`} value={arpRotate} min={0} max={7} step={1} onChange={setArpRotate} />
            <Slider label={`Swing ${Math.round(swing * 100)}%`} value={swing} min={0} max={0.5} step={0.01} onChange={setSwing} />
            <Slider
              label={`Humanize ${Math.round(humanize * 100)}%`}
              value={humanize}
              min={0}
              max={1}
              step={0.05}
              onChange={setHumanize}
            />
          </div>
        </div>

        <div className={panelCls}>
          <div className="flex items-center justify-between gap-2">
            <span className={headCls}>Bass</span>
            <span className="font-mono text-[10px] text-[#7b879e] tabular-nums">
              {BASS_STYLES.length} styles
            </span>
          </div>
          <div className="flex items-center gap-1 min-w-0">
            <label className={`${labelCls} flex-1 min-w-0`}>
              <span>Style</span>
              <select
                className={`${selectCls} flex-1 w-full`}
                value={bassStyle}
                onChange={(e) => setBassStyle(e.target.value as BassStyle)}
                aria-label="Bass style"
              >
                {BASS_CATEGORIES.map((category) => (
                  <optgroup key={category} label={category}>
                    {BASS_STYLES.filter((b) => b.category === category).map((b) => (
                      <option key={b.id} value={b.id} title={b.description}>
                        {b.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => {
                const others = BASS_STYLES.filter((b) => b.id !== bassStyle);
                const pick = others[Math.floor(Math.random() * others.length)];
                if (pick) setBassStyle(pick.id);
              }}
              aria-label="Random bass style"
              title="Random bass style"
              className={`${btnCls} !px-1.5 !py-1 shrink-0`}
            >
              <Dices className="w-3 h-3" />
            </button>
          </div>
          <p className="text-[11px] text-[#8e9ab0]">{activeBassStyle.description}</p>
          <p className="text-[10px] text-[#5d687e]">
            {activeBassStyle.loopBeats === 8
              ? '2-bar chord-aware template preserving phase across chord changes.'
              : activeBassStyle.declarative
                ? 'Chord-aware template resolving root, 3rd, 5th, 7th, octave & approaches.'
                : 'Classic chord-root bass generator.'}
          </p>
        </div>

        <div className={panelCls}>
          <div className="flex items-center justify-between gap-2">
            <span className={headCls}>Drums &amp; Perc</span>
            <span className="font-mono text-[10px] text-[#7b879e] tabular-nums">
              {DRUM_STYLES.length} beats
            </span>
          </div>
          <div className="flex items-center gap-1 min-w-0">
            <label className={`${labelCls} flex-1 min-w-0`}>
              <span>Beat</span>
              <select
                className={`${selectCls} flex-1 w-full`}
                value={drumSelectValue}
                onChange={(e) => handleDrumSelect(e.target.value)}
                aria-label="Drum beat style"
              >
                {importedDrumOptgroup}
                {DRUM_CATEGORIES.map((category) => (
                  <optgroup key={category} label={category}>
                    {DRUM_STYLES.filter((d) => d.category === category).map((d) => (
                      <option key={d.id} value={d.id} title={d.description}>
                        {d.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => {
                const others = DRUM_STYLES.filter((d) => d.id !== drumStyle || activeImportedDrums);
                const pick = others[Math.floor(Math.random() * others.length)];
                if (pick) selectDrumStyle(pick.id);
              }}
              aria-label="Random drum beat"
              title="Random drum beat"
              className={`${btnCls} !px-1.5 !py-1 shrink-0`}
            >
              <Dices className="w-3 h-3" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              aria-pressed={drumPerc}
              onClick={() => setDrumPerc((v) => !v)}
              className={`${btnCls} ${pressedCls(drumPerc)}`}
            >
              Perc
            </button>
            <button
              type="button"
              aria-pressed={drumFills}
              onClick={() => setDrumFills((v) => !v)}
              aria-label={`Drum fills ${drumFills ? 'on' : 'off'}`}
              className={`${btnCls} ${pressedCls(drumFills)}`}
            >
              Fills {drumFills ? 'on' : 'off'}
            </button>
          </div>
          {activeImportedDrums ? (
            <>
              <p className="text-[11px] text-[#8e9ab0]" data-testid="drum-imported-note">
                Imported drum groove from {importedMidi?.fileName} · {activeImportedDrums.events.length} hits over{' '}
                {patternBars(activeImportedDrums)} bars.
              </p>
              <p className="text-[10px] text-[#6d7a94]">Native timing preserved · Hi-hat choke active · Fills not applied.</p>
            </>
          ) : (
            <p className="text-[11px] text-[#8e9ab0]">{activeDrumStyle.description}</p>
          )}
          {activeImportedDrums ? null : activeDrumStyle.source ? (
            <p className="text-[10px] text-[#6d7a94]" data-testid="drum-groove-credit">
              {activeDrumStyle.source.attribution} · {activeDrumStyle.source.license} · Native human timing
            </p>
          ) : activeDrumStyle.stepsPerBeat === 3 ? (
            <p className="text-[10px] text-[#6d7a94]">12/8 triplet subdivision · Hi-hat choke active.</p>
          ) : activeDrumStyle.bars === 2 ? (
            <p className="text-[10px] text-[#6d7a94]">2-bar groove · Follows Swing slider · Hi-hat choke active.</p>
          ) : (
            <p className="text-[10px] text-[#5d687e]">Drums follow the Swing slider in the Arpeggiator.</p>
          )}
        </div>
      </div>

      {/* 6. Mixer */}
      <div className={panelCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className={headCls}>Parts</span>
            <span className="font-mono text-[10px] text-[#7b879e] tabular-nums">
              {filteredMelodicInstruments.length === MELODIC_INSTRUMENTS.length
                ? `${MELODIC_INSTRUMENTS.length.toLocaleString()} sounds`
                : `${filteredMelodicInstruments.length.toLocaleString()} / ${MELODIC_INSTRUMENTS.length.toLocaleString()}`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              aria-label="Filter part sounds by category"
              data-testid="harmony-sound-category"
              value={soundGroupFilter}
              onChange={(e) =>
                setSoundGroupFilter(e.target.value as 'all' | Exclude<InstrumentGroup, 'drums'>)
              }
              className={selectCls}
            >
              <option value="all">All Categories ({MELODIC_INSTRUMENTS.length})</option>
              {MELODIC_INSTRUMENT_GROUPS.map(({ group, label }) => (
                <option key={group} value={group}>
                  {label} ({GROUP_COUNTS[group] ?? 0})
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label="Search part sounds"
              data-testid="harmony-sound-search"
              value={soundSearch}
              onChange={(e) => setSoundSearch(e.target.value)}
              placeholder="Filter sounds..."
              className="bg-[#0b0d12] border border-[#222836] rounded px-2 py-1 text-xs text-[#e8ecf4] placeholder-[#606c82] focus:outline-none focus:border-rose-500 w-36 sm:w-44"
            />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {PART_IDS.map((id) => {
            const currentIns = INSTRUMENT_BY_ID.get(parts[id].instrument);
            const showFallbackCurrent =
              id !== 'drums' && currentIns && !filteredMelodicIdSet.has(currentIns.id);
            return (
              <div key={id} className="rounded border border-[#222836] bg-[#141824] p-2 flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-pressed={parts[id].on}
                    aria-label={`${PART_LABEL[id]} ${parts[id].on ? 'on' : 'off'}`}
                    onClick={() => setPart(id, { on: !parts[id].on })}
                    className={`px-2 py-0.5 rounded text-xs border ${parts[id].on ? 'text-black' : 'text-[#8e9ab0] border-[#222836]'}`}
                    style={parts[id].on ? { background: PART_COLOR[id], borderColor: PART_COLOR[id] } : undefined}
                  >
                    {PART_LABEL[id]}
                  </button>
                  <button
                    type="button"
                    onClick={() => exportMidi(id)}
                    aria-label={`Export ${PART_LABEL[id]} as MIDI`}
                    className={`${btnCls} ml-auto !py-0.5`}
                  >
                    MIDI
                  </button>
                </div>
                <div className="flex items-center gap-1 min-w-0">
                  <label className={`${labelCls} flex-1 min-w-0`}>
                    <span>Sound</span>
                    <select
                      className={`${selectCls} flex-1 w-full`}
                      value={
                        id === 'chords' && useCrte ? 'crte' : id !== 'drums' && parts[id].wamPluginId
                          ? formatInstrumentPluginValue(parts[id].wamPluginId!)
                          : parts[id].instrument
                      }
                      onChange={(e) => {
                        if (id === 'chords') {
                          routeChords(e.target.value === 'crte');
                          if (e.target.value === 'crte') return;
                        }
                        const wamId = parseInstrumentPluginValue(e.target.value);
                        if (wamId) {
                          ensureAudioReady();
                          void mpcAudio.ensureWamInstrument(`harmony:${id}`, wamId, 'synth');
                          setPart(id, { wamPluginId: wamId });
                        } else {
                          setPart(id, { instrument: e.target.value as InstrumentId, wamPluginId: undefined });
                        }
                      }}
                      aria-label={`${PART_LABEL[id]} instrument`}
                      data-testid={`harmony-part-instrument-${id}`}
                    >
                      {id === 'drums' ? (
                        DRUM_KIT_OPTIONS.map((ins) => (
                          <option key={ins.id} value={ins.id} title={ins.description}>
                            {ins.name}
                          </option>
                        ))
                      ) : (
                        <>
                          {id === 'chords' && <option value="crte">CRTE · Dual Engine</option>}
                          <optgroup label="WAM Instruments">
                            {BUNDLED_INSTRUMENT_WAMS.map((w) => (
                              <option key={w.id} value={formatInstrumentPluginValue(w.id)}>
                                {w.name}
                              </option>
                            ))}
                          </optgroup>
                          {showFallbackCurrent && currentIns && (
                            <option value={currentIns.id} title={currentIns.description}>
                              {currentIns.name} (Active)
                            </option>
                          )}
                          {melodicOptGroups}
                        </>
                      )}
                    </select>
                  </label>
                  {id !== 'drums' && !(id === 'chords' && useCrte) && parts[id].wamPluginId && onOpenWamGui && (
                    <button
                      type="button"
                      data-testid={`harmony-part-gui-${id}`}
                      aria-label={`Open ${PART_LABEL[id]} WAM GUI`}
                      onClick={() => onOpenWamGui(id, parts[id].wamPluginId!)}
                      className={`${btnCls} !px-1.5 !py-1 shrink-0 font-mono text-[10px] text-amber-200 border-amber-500/40`}
                    >
                      GUI
                    </button>
                  )}
                  {id === 'drums' ? (
                    <button
                      type="button"
                      onClick={() => {
                        const others = DRUM_KIT_OPTIONS.filter((k) => k.id !== parts.drums.instrument);
                        const pick = others[Math.floor(Math.random() * others.length)];
                        if (pick) setPart('drums', { instrument: pick.id });
                      }}
                      aria-label="Random Drums kit"
                      title="Random Drums kit"
                      className={`${btnCls} !px-1.5 !py-1 shrink-0`}
                    >
                      <Dices className="w-3 h-3" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={filteredMelodicInstruments.length === 0}
                      onClick={() => {
                        if (filteredMelodicInstruments.length === 0) return;
                        if (id === 'chords') routeChords(false);
                        const pick =
                          filteredMelodicInstruments[
                            Math.floor(Math.random() * filteredMelodicInstruments.length)
                          ];
                        setPart(id, { instrument: pick.id });
                      }}
                      aria-label={`Random ${PART_LABEL[id]} sound`}
                      title={`Random ${PART_LABEL[id]} sound`}
                      className={`${btnCls} !px-1.5 !py-1 shrink-0 disabled:opacity-40`}
                    >
                      <Dices className="w-3 h-3" />
                    </button>
                  )}
                </div>
                {id === 'chords' && (
                  <div className="flex items-center gap-1 min-w-0">
                    <label className={`${labelCls} flex-1 min-w-0`}>
                      <span>Rhythm</span>
                      <select
                        className={`${selectCls} flex-1 w-full`}
                        value={chordRhythmSelectValue}
                        onChange={(e) => handleChordRhythmSelect(e.target.value)}
                        aria-label="Chords rhythm pattern"
                      >
                        {importedChordOptgroup}
                        {CHORD_RHYTHM_CATEGORIES.map((category) => (
                          <optgroup key={category} label={category}>
                            {CHORD_RHYTHMS.filter((r) => r.category === category).map((r) => (
                              <option key={r.id} value={r.id} title={r.description}>
                                {r.name}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const others = CHORD_RHYTHMS.filter((r) => r.id !== chordRhythmId || activeImportedChords);
                        const pick = others[Math.floor(Math.random() * others.length)];
                        if (pick) selectChordRhythm(pick.id);
                      }}
                      aria-label="Random Chords rhythm"
                      title="Random Chords rhythm"
                      className={`${btnCls} !px-1.5 !py-1 shrink-0`}
                    >
                      <Dices className="w-3 h-3" />
                    </button>
                  </div>
                )}
                {id === 'bass' && (
                  <div className="flex items-center gap-1 min-w-0">
                    <label className={`${labelCls} flex-1 min-w-0`}>
                      <span>Groove</span>
                      <select
                        className={`${selectCls} flex-1 w-full`}
                        value={bassStyle}
                        onChange={(e) => setBassStyle(e.target.value as BassStyle)}
                        aria-label="Bass groove pattern"
                      >
                        {BASS_CATEGORIES.map((category) => (
                          <optgroup key={category} label={category}>
                            {BASS_STYLES.filter((b) => b.category === category).map((b) => (
                              <option key={b.id} value={b.id} title={b.description}>
                                {b.name}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const others = BASS_STYLES.filter((b) => b.id !== bassStyle);
                        const pick = others[Math.floor(Math.random() * others.length)];
                        if (pick) setBassStyle(pick.id);
                      }}
                      aria-label="Random Bass groove"
                      title="Random Bass groove"
                      className={`${btnCls} !px-1.5 !py-1 shrink-0`}
                    >
                      <Dices className="w-3 h-3" />
                    </button>
                  </div>
                )}
                {id === 'drums' && (
                  <div className="flex items-center gap-1 min-w-0">
                    <label className={`${labelCls} flex-1 min-w-0`}>
                      <span>Beat</span>
                      <select
                        className={`${selectCls} flex-1 w-full`}
                        value={drumSelectValue}
                        onChange={(e) => handleDrumSelect(e.target.value)}
                        aria-label="Drums beat pattern"
                      >
                        {importedDrumOptgroup}
                        {DRUM_CATEGORIES.map((category) => (
                          <optgroup key={category} label={category}>
                            {DRUM_STYLES.filter((d) => d.category === category).map((d) => (
                              <option key={d.id} value={d.id} title={d.description}>
                                {d.name}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const others = DRUM_STYLES.filter((d) => d.id !== drumStyle || activeImportedDrums);
                        const pick = others[Math.floor(Math.random() * others.length)];
                        if (pick) selectDrumStyle(pick.id);
                      }}
                      aria-label="Random Drums beat"
                      title="Random Drums beat"
                      className={`${btnCls} !px-1.5 !py-1 shrink-0`}
                    >
                      <Dices className="w-3 h-3" />
                    </button>
                  </div>
                )}
                <Slider
                  label={`Volume ${Math.round(parts[id].volume * 100)}%`}
                  value={parts[id].volume}
                  min={0}
                  max={1}
                  step={0.01}
                  onChange={(v) => setPart(id, { volume: v })}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* 7. Piano roll */}
      <div className={panelCls}>
        <span className={headCls}>Piano roll</span>
        <PianoRoll
          notesByPart={notesByPart}
          parts={parts}
          loopBeats={loopBeats}
          chords={chords}
          starts={starts}
          playheadRef={playheadRef}
        />
      </div>
    </div>
      )}
    </>
  );
};

// ---------------------------------------------------------------------------

const Slider: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}> = ({ label, value, min, max, step, onChange }) => (
  <label className={`${labelCls} flex-col !items-stretch gap-0.5`}>
    <span>{label}</span>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      aria-label={label}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full accent-rose-500"
    />
  </label>
);

const PaletteRow: React.FC<{
  label: string;
  chords: Chord[];
  tokens: string[];
  accent?: boolean;
  onAudition: (c: Chord) => void;
  onAdd: (token: string) => void;
}> = ({ label, chords, tokens, accent, onAudition, onAdd }) => (
  <div className="flex flex-col gap-1">
    <span className="text-[10px] text-[#5d687e]">{label}</span>
    <div className="grid grid-cols-[repeat(auto-fill,minmax(88px,1fr))] gap-1.5">
      {chords.map((c, i) => (
        <div
          key={tokens[i]}
          data-testid="harmony-palette-card"
          className={`flex rounded-lg border bg-[#141824] overflow-hidden ${accent ? 'border-amber-500/30' : 'border-[#222836]'}`}
        >
          <button
            type="button"
            onClick={() => onAudition(c)}
            title={c.symbol}
            aria-label={`Audition ${c.symbol}`}
            className="flex-1 min-w-0 text-left px-2 py-1 hover:bg-white/5"
          >
            <div className="text-[13px] font-semibold leading-tight truncate">{c.symbol}</div>
            <div className={`text-[11px] ${accent ? 'text-amber-400' : 'text-[#8e9ab0]'}`}>{c.roman}</div>
          </button>
          <button
            type="button"
            onClick={() => onAdd(tokens[i])}
            aria-label={`Add ${c.symbol} to progression`}
            className="px-1.5 border-l border-[#222836] text-[#8e9ab0] hover:text-rose-300 hover:bg-rose-500/10"
          >
            <Plus size={12} />
          </button>
        </div>
      ))}
    </div>
  </div>
);

const PianoRoll: React.FC<{
  notesByPart: Record<PartId, NoteEvent[]>;
  parts: Record<PartId, PartState>;
  loopBeats: number;
  chords: Chord[];
  starts: number[];
  playheadRef: React.MutableRefObject<SVGLineElement | null>;
}> = ({ notesByPart, parts, loopBeats, chords, starts, playheadRef }) => {
  const MELODIC_H = 180;
  const TOP = 14;
  const LANE_H = 11;
  const showDrums = parts.drums.on;
  const H = MELODIC_H + (showDrums ? DRUM_LANES.length * LANE_H + 4 : 0);
  const drumTop = MELODIC_H + 4;
  // Drum note numbers are kit pieces, not pitches, so they stay out of the melodic range.
  const enabled = MELODIC_PART_IDS.filter((id) => parts[id].on);
  const all = enabled.flatMap((id) => notesByPart[id]);
  let lo = all.length ? Math.min(...all.map((n) => n.midi)) : 48;
  let hi = all.length ? Math.max(...all.map((n) => n.midi)) : 72;
  lo -= 1;
  hi += 1;
  if (hi - lo < 12) {
    const mid = (hi + lo) / 2;
    lo = Math.floor(mid - 6);
    hi = lo + 12;
  }
  const rows = hi - lo + 1;
  const rowH = (MELODIC_H - TOP) / rows;
  const L = Math.max(1, loopBeats);
  const pct = (b: number) => `${(b / L) * 100}%`;
  const y = (midi: number) => TOP + (hi - midi) * rowH;

  return (
    <svg
      data-testid="harmony-piano-roll"
      role="img"
      aria-label="Piano roll of all enabled parts"
      width="100%"
      height={H}
      className="block w-full rounded bg-[#0b0d12] border border-[#222836]"
    >
      {Array.from({ length: Math.floor(L) + 1 }, (_, b) => (
        <line
          key={b}
          x1={pct(b)}
          x2={pct(b)}
          y1={TOP}
          y2={H}
          stroke={b % 4 === 0 ? '#3a4358' : '#1a2030'}
          strokeWidth={b % 4 === 0 ? 1.5 : 1}
        />
      ))}
      {chords.map((c, i) => (
        <g key={i}>
          <line x1={pct(starts[i])} x2={pct(starts[i])} y1={0} y2={H} stroke="#f43f5e" strokeOpacity={0.35} strokeWidth={1} />
          <text x={pct(starts[i])} dx={3} y={10} fontSize={9} fill="#8e9ab0">
            {c.symbol}
          </text>
        </g>
      ))}
      {enabled.map((id) =>
        notesByPart[id].map((n, i) => (
          <rect
            key={`${id}-${i}`}
            x={pct(n.time)}
            width={pct(Math.max(0.05, n.duration))}
            y={y(n.midi)}
            height={Math.max(1.5, rowH - 1)}
            rx={1.5}
            fill={PART_COLOR[id]}
            fillOpacity={0.35 + 0.6 * n.velocity}
          />
        ))
      )}
      {showDrums && (
        <g data-testid="harmony-piano-roll-drums" aria-label="Drums and percussion lanes">
          <line x1="0%" x2="100%" y1={MELODIC_H + 2} y2={MELODIC_H + 2} stroke={PART_COLOR.drums} strokeOpacity={0.5} />
          {DRUM_LANES.map((lane, row) => {
            const laneY = drumTop + row * LANE_H;
            return (
              <g key={lane.label}>
                <rect
                  x="0%"
                  width="100%"
                  y={laneY}
                  height={LANE_H}
                  fill={PART_COLOR.drums}
                  fillOpacity={row % 2 === 0 ? 0.07 : 0.025}
                />
                {notesByPart.drums
                  .filter((n) => n.midi === lane.midi)
                  .map((n, i) => (
                    <rect
                      key={i}
                      x={pct(n.time)}
                      width={pct(Math.max(0.05, n.duration))}
                      y={laneY + 1.5}
                      height={LANE_H - 3}
                      rx={1.5}
                      fill={PART_COLOR.drums}
                      fillOpacity={0.35 + 0.6 * n.velocity}
                    />
                  ))}
                {/* Drawn over the hits with a dark halo so it stays readable on beat 1. */}
                <text
                  x={3}
                  y={laneY + LANE_H - 2.5}
                  fontSize={8}
                  fontWeight={600}
                  fill="#e8ecf4"
                  stroke="#0b0d12"
                  strokeWidth={2.5}
                  paintOrder="stroke"
                >
                  {lane.label}
                </text>
              </g>
            );
          })}
        </g>
      )}
      <line ref={playheadRef} x1="0%" x2="0%" y1={0} y2={H} stroke="#ffffff" strokeWidth={1.5} />
    </svg>
  );
};
