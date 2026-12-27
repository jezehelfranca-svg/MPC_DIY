import { ArrowRight, AudioWaveform, Grid2X2, Maximize2, Piano, Play, Square, Volume2, VolumeX } from 'lucide-react';

interface ProgressionStripProps {
  view: 'harmony' | 'crte';
  chordNames: string[];
  beats: number[];
  bpm: number;
  keyName: string;
  playing: boolean;
  activeSlot: number;
  useCrte: boolean;
  onRoute: (enabled: boolean) => void;
  onTogglePlay: () => void;
  onSwitch: () => void;
  showPads: boolean;
  onTogglePads: () => void;
  chordsOn: boolean;
  onToggleChords: () => void;
}

export function ProgressionStrip({
  view, chordNames, beats, bpm, keyName, playing, activeSlot, useCrte, onRoute,
  onTogglePlay, onSwitch, showPads, onTogglePads, chordsOn, onToggleChords,
}: ProgressionStripProps) {
  const totalBeats = beats.reduce((sum, length) => sum + length, 0);
  const inCrte = view === 'crte';
  return (
    <section className="progression-strip" aria-label="Harmony Lab progression">
      <div className="progression-heading">
        <button type="button" className="progression-play" data-testid="harmony-play"
          aria-label={playing ? 'Stop progression' : 'Play progression'} aria-pressed={playing}
          disabled={!totalBeats} onClick={onTogglePlay}>
          {playing ? <Square size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
          {playing ? 'Stop progression' : 'Play progression'}
        </button>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <strong className="font-display text-base">{keyName}</strong>
          <span className="font-mono text-xs text-slate-300">{bpm} BPM · {totalBeats} beats</span>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button type="button" onClick={onSwitch} className="progression-switch">
            {inCrte ? 'Edit in Harmony Lab' : 'Shape in CRTE'} <ArrowRight size={14} />
          </button>
          <button type="button" onClick={onTogglePads} aria-pressed={showPads} className="progression-width">
            {showPads ? <Maximize2 size={14} /> : <Grid2X2 size={14} />}
            {showPads ? 'Expand' : 'Show pads'}
          </button>
        </div>
      </div>
      {totalBeats ? (
        <ol className="progression-chords" aria-label="Chord order">
          {chordNames.map((chord, index) => (
            <li key={index} aria-current={index === activeSlot ? 'step' : undefined}
              style={{ flexGrow: beats[index] }}>
              <strong>{chord}</strong>
              <span>{beats[index]}{beats[index] === 1 ? ' beat' : ' beats'}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-xs text-slate-300">Add a chord in Harmony Lab to start a loop.</p>
      )}
      <div className="progression-routing">
        <span>Chord sound</span>
        <div role="group" aria-label="Chord sound" className="flex">
          <button type="button" aria-pressed={!useCrte} onClick={() => onRoute(false)}>
            <Piano size={14} /> Lab instrument
          </button>
          <button type="button" aria-pressed={useCrte} onClick={() => onRoute(true)}>
            <AudioWaveform size={15} /> CRTE
          </button>
        </div>
        <button type="button" aria-label={chordsOn ? 'Mute chords' : 'Unmute chords'} onClick={onToggleChords}>
          {chordsOn ? <Volume2 size={15} /> : <><VolumeX size={15} /> Muted</>}
        </button>
      </div>
    </section>
  );
}
