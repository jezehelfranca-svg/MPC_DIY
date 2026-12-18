import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { SoundDesignDropdown } from './SoundDesignDropdown';
import { QuickPatchBar } from './QuickPatchBar';
import type { QuickPatchSlot } from '../engine/quickPatches';
import {
  PointerNoteTracker,
  resolveKeybedOctaveSpan,
  type KeybedOctaveMode,
} from '../engine/mobileLayout';

export type KeybedTarget = 'synth' | 'keygroup';

interface MpcKeybedProps {
  baseOctave: number;
  activeNotes: Set<string>;
  keybedTarget: KeybedTarget;
  selectedPadName: string;
  activePatchName: string;
  pitchBend: number;
  modWheel: number;
  keyFocus: 'pads' | 'piano';
  onOctaveChange: (delta: number) => void;
  onKeybedTargetChange: (target: KeybedTarget) => void;
  onSelectSoundDesign: (soundId: string) => void;
  onPitchBendChange: (semitones: number) => void;
  onModWheelChange: (normalized: number) => void;
  onNoteOn: (noteName: string, velocity?: number) => void;
  onNoteOff: (noteName: string) => void;
  /** 1-tap Quick Patch Bar (slots 1-8); rendered only when `quickPatchSlots` and `onSelectQuickPatch` are given. */
  quickPatchSlots?: QuickPatchSlot[];
  activeCatalogId?: string;
  onSelectQuickPatch?: (slot: QuickPatchSlot) => void;
  onAssignQuickPatch?: (slotIndex: number) => void;
  onResetQuickPatches?: () => void;
}

const WHITE_KEYS_2OCT = [
  { note: 'C', keyHint: 'A', octaveAdd: 0 },
  { note: 'D', keyHint: 'S', octaveAdd: 0 },
  { note: 'E', keyHint: 'D', octaveAdd: 0 },
  { note: 'F', keyHint: 'F', octaveAdd: 0 },
  { note: 'G', keyHint: 'G', octaveAdd: 0 },
  { note: 'A', keyHint: 'H', octaveAdd: 0 },
  { note: 'B', keyHint: 'J', octaveAdd: 0 },
  { note: 'C', keyHint: 'K', octaveAdd: 1 },
  { note: 'D', keyHint: 'L', octaveAdd: 1 },
  { note: 'E', keyHint: ';', octaveAdd: 1 },
  { note: 'F', keyHint: '', octaveAdd: 1 },
  { note: 'G', keyHint: '', octaveAdd: 1 },
  { note: 'A', keyHint: '', octaveAdd: 1 },
  { note: 'B', keyHint: '', octaveAdd: 1 },
  { note: 'C', keyHint: '', octaveAdd: 2 },
];

const BLACK_KEYS_2OCT = [
  { note: 'C#', posIndex: 1, keyHint: 'W', octaveAdd: 0 },
  { note: 'D#', posIndex: 2, keyHint: 'E', octaveAdd: 0 },
  { note: 'F#', posIndex: 4, keyHint: 'T', octaveAdd: 0 },
  { note: 'G#', posIndex: 5, keyHint: 'Y', octaveAdd: 0 },
  { note: 'A#', posIndex: 6, keyHint: 'U', octaveAdd: 0 },
  { note: 'C#', posIndex: 8, keyHint: 'O', octaveAdd: 1 },
  { note: 'D#', posIndex: 9, keyHint: 'P', octaveAdd: 1 },
  { note: 'F#', posIndex: 11, keyHint: '', octaveAdd: 1 },
  { note: 'G#', posIndex: 12, keyHint: '', octaveAdd: 1 },
  { note: 'A#', posIndex: 13, keyHint: '', octaveAdd: 1 },
];

const WHITE_KEYS_1OCT = WHITE_KEYS_2OCT.slice(0, 8);
const BLACK_KEYS_1OCT = BLACK_KEYS_2OCT.slice(0, 5);

export const MpcKeybed: React.FC<MpcKeybedProps> = ({
  baseOctave,
  activeNotes,
  keybedTarget,
  selectedPadName,
  activePatchName,
  pitchBend,
  modWheel,
  keyFocus,
  onOctaveChange,
  onKeybedTargetChange,
  onSelectSoundDesign,
  onPitchBendChange,
  onModWheelChange,
  onNoteOn,
  onNoteOff,
  quickPatchSlots,
  activeCatalogId,
  onSelectQuickPatch,
  onAssignQuickPatch,
  onResetQuickPatches,
}) => {
  const trackerRef = useRef(new PointerNoteTracker());
  const onNoteOffRef = useRef(onNoteOff);
  onNoteOffRef.current = onNoteOff;

  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280,
  );
  const [octaveMode, setOctaveMode] = useState<KeybedOctaveMode>('auto');

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    const onBlur = () => {
      const held = trackerRef.current.releaseAll();
      held.forEach((n) => onNoteOffRef.current(n));
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Release any pointer-held notes cleanly if octave changes mid-touch
  useEffect(() => {
    const held = trackerRef.current.releaseAll();
    held.forEach((n) => onNoteOffRef.current(n));
  }, [baseOctave, octaveMode]);

  const octaveSpan = resolveKeybedOctaveSpan(viewportWidth, octaveMode);
  const whiteKeys = octaveSpan === 1 ? WHITE_KEYS_1OCT : WHITE_KEYS_2OCT;
  const blackKeys = octaveSpan === 1 ? BLACK_KEYS_1OCT : BLACK_KEYS_2OCT;

  const findNoteAtPoint = (clientX: number, clientY: number): string | null => {
    if (typeof document === 'undefined') return null;
    const el = document.elementFromPoint(clientX, clientY);
    const keyBtn = el?.closest<HTMLElement>('[data-note]');
    return keyBtn?.dataset.note ?? null;
  };

  const handleKeyPointerDown = (e: React.PointerEvent<HTMLButtonElement>, noteName: string) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without an active pointer ID
    }
    const { noteOff, noteOn } = trackerRef.current.press(e.pointerId, noteName);
    if (noteOff) onNoteOff(noteOff);
    if (noteOn) onNoteOn(noteOn, 0.85);
  };

  const handleKeyPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (trackerRef.current.size() === 0) return;
    if (e.pointerType === 'mouse' && e.buttons !== 1) return;
    const targetNote = findNoteAtPoint(e.clientX, e.clientY);
    const { noteOff, noteOn } = trackerRef.current.move(e.pointerId, targetNote);
    if (noteOff) onNoteOff(noteOff);
    if (noteOn) onNoteOn(noteOn, 0.78);
  };

  const handleKeyPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic events
    }
    const released = trackerRef.current.release(e.pointerId);
    if (released) onNoteOff(released);
  };

  const activeNotesList = Array.from(activeNotes);

  return (
    <section
      aria-label="MPC Keybed MIDI Controller"
      className="bg-[#131722] border border-[#232938] rounded-lg p-2.5 sm:p-3 flex flex-col gap-2.5"
    >
      {/* Keybed Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <h2 className="font-display text-xs sm:text-sm font-semibold text-[#eef2f9]">
            MPC Keybed Controller
          </h2>

          {/* Keybed Engine Routing: AI Synth vs. Chromatic Keygroup Sampler */}
          <div className="flex items-center bg-[#0b0e15] border border-[#222836] rounded p-0.5">
            <button
              type="button"
              onClick={() => onKeybedTargetChange('synth')}
              aria-pressed={keybedTarget === 'synth'}
              className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                keybedTarget === 'synth'
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-[#8c97ad] hover:text-white'
              }`}
            >
              Synth Engine
            </button>
            <button
              type="button"
              onClick={() => onKeybedTargetChange('keygroup')}
              aria-pressed={keybedTarget === 'keygroup'}
              className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                keybedTarget === 'keygroup'
                  ? 'bg-rose-600 text-white font-semibold'
                  : 'text-[#8c97ad] hover:text-white'
              }`}
            >
              Keygroup: {selectedPadName}
            </button>
          </div>

          <SoundDesignDropdown
            variant="compact"
            activePatchName={activePatchName}
            onSelectSoundDesign={onSelectSoundDesign}
            selectLabel="Global Sound Design Preset"
          />

          {quickPatchSlots && onSelectQuickPatch && (
            <QuickPatchBar
              slots={quickPatchSlots}
              activeCatalogId={activeCatalogId}
              activePatchName={activePatchName}
              onSelect={onSelectQuickPatch}
              onAssign={onAssignQuickPatch}
              onReset={onResetQuickPatches}
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="active-notes-readout"
            className="font-mono text-xs text-[#9aa5ba] hidden sm:inline"
          >
            {activeNotesList.length > 0 ? `Notes: ${activeNotesList.join(', ')}` : 'Notes: —'}
          </span>

          {/* 1-Octave / 2-Octave Span Toggle (especially helpful on iPhone) */}
          <div
            role="group"
            aria-label="Keybed Octave Span"
            className="flex items-center bg-[#0b0e15] border border-[#222836] rounded p-0.5"
          >
            <button
              type="button"
              data-testid="keybed-span-1oct"
              aria-pressed={octaveSpan === 1}
              onClick={() => setOctaveMode('1oct')}
              className={`px-2 py-1 rounded text-[11px] font-mono font-semibold cursor-pointer ${
                octaveSpan === 1
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-[#8c97ad] hover:text-white'
              }`}
            >
              1 Oct
            </button>
            <button
              type="button"
              data-testid="keybed-span-2oct"
              aria-pressed={octaveSpan === 2}
              onClick={() => setOctaveMode('2oct')}
              className={`px-2 py-1 rounded text-[11px] font-mono font-semibold cursor-pointer ${
                octaveSpan === 2
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-[#8c97ad] hover:text-white'
              }`}
            >
              2 Oct
            </button>
          </div>

          {/* Octave Shift */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onOctaveChange(-1)}
              aria-label="Octave Down"
              className="min-h-[34px] sm:min-h-0 px-2 py-1 rounded bg-[#1b202e] hover:bg-[#252d40] border border-[#2d3548] text-xs font-medium text-[#d4dceb] flex items-center cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Oct</span>
            </button>
            <span
              data-testid="octave-range-readout"
              className="font-mono text-xs text-amber-300 bg-[#0b0e15] border border-[#222836] rounded px-2 py-1 min-w-[66px] text-center tabular-nums"
            >
              C{baseOctave}–C{baseOctave + octaveSpan}
            </span>
            <button
              type="button"
              onClick={() => onOctaveChange(1)}
              aria-label="Octave Up"
              className="min-h-[34px] sm:min-h-0 px-2 py-1 rounded bg-[#1b202e] hover:bg-[#252d40] border border-[#2d3548] text-xs font-medium text-[#d4dceb] flex items-center cursor-pointer"
            >
              <span>Oct</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Compact iPhone Horizontal Pitch & Mod Touch Strip (< sm) */}
      <div
        data-testid="mobile-pitch-mod-strip"
        className="grid sm:hidden grid-cols-2 gap-2 bg-[#0b0e15] border border-[#212736] rounded-md px-2.5 py-2"
      >
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-[10px] font-mono">
            <label htmlFor="mobile-pitch-wheel" className="text-[#7f8ba1]">
              Pitch
            </label>
            <span className="text-amber-300 tabular-nums">
              {pitchBend === 0 ? '0' : `${pitchBend > 0 ? '+' : ''}${pitchBend.toFixed(1)}`}
            </span>
          </div>
          <input
            id="mobile-pitch-wheel"
            type="range"
            min={-2}
            max={2}
            step={0.1}
            value={pitchBend}
            onChange={(e) => onPitchBendChange(Number(e.target.value))}
            onPointerUp={() => onPitchBendChange(0)}
            onTouchEnd={() => onPitchBendChange(0)}
            className="studio-slider w-full"
          />
        </div>

        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-[10px] font-mono">
            <label htmlFor="mobile-mod-wheel" className="text-[#7f8ba1]">
              Mod
            </label>
            <span className="text-sky-300 tabular-nums">
              {Math.round(modWheel * 100)}
            </span>
          </div>
          <input
            id="mobile-mod-wheel"
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={modWheel}
            onChange={(e) => onModWheelChange(Number(e.target.value))}
            className="studio-slider w-full"
          />
        </div>
      </div>

      {/* Wheels + Multi-Touch Playable Keyboard */}
      <div className="flex items-stretch gap-2.5">
        {/* Left Pitch Bend & Mod Wheel Strip (Tablet & Desktop >= sm) */}
        <div className="hidden sm:flex items-stretch gap-2 bg-[#0b0e15] border border-[#212736] rounded-md px-2 py-1.5 shrink-0">
          <div className="flex flex-col items-center justify-between w-9">
            <label htmlFor="pitch-wheel" className="text-[10px] font-mono text-[#7f8ba1]">
              Pitch
            </label>
            <input
              id="pitch-wheel"
              type="range"
              min={-2}
              max={2}
              step={0.1}
              value={pitchBend}
              onChange={(e) => onPitchBendChange(Number(e.target.value))}
              onPointerUp={() => onPitchBendChange(0)}
              className="studio-slider w-16 -rotate-90 my-5"
            />
            <span className="font-mono text-[10px] text-amber-300 tabular-nums">
              {pitchBend === 0 ? '0' : `${pitchBend > 0 ? '+' : ''}${pitchBend.toFixed(1)}`}
            </span>
          </div>

          <div className="w-px bg-[#212736]" aria-hidden="true" />

          <div className="flex flex-col items-center justify-between w-9">
            <label htmlFor="mod-wheel" className="text-[10px] font-mono text-[#7f8ba1]">
              Mod
            </label>
            <input
              id="mod-wheel"
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={modWheel}
              onChange={(e) => onModWheelChange(Number(e.target.value))}
              className="studio-slider w-16 -rotate-90 my-5"
            />
            <span className="font-mono text-[10px] text-sky-300 tabular-nums">
              {Math.round(modWheel * 100)}
            </span>
          </div>
        </div>

        {/* Multi-Touch Keybed (1 Octave wide keys on iPhone, 2 Octaves on desktop) */}
        <div
          data-testid="mpc-piano-keyboard"
          data-octave-span={octaveSpan}
          className="touch-surface relative flex-1 h-44 sm:h-32 rounded-md overflow-hidden bg-[#090b10] border border-[#293042]"
        >
          <div className="flex w-full h-full">
            {whiteKeys.map((item, idx) => {
              const oct = baseOctave + item.octaveAdd;
              const fullNote = `${item.note}${oct}`;
              const isActive = activeNotes.has(fullNote);

              return (
                <button
                  key={`${fullNote}-${idx}`}
                  type="button"
                  aria-label={`Piano Key ${fullNote}`}
                  data-note={fullNote}
                  onPointerDown={(e) => handleKeyPointerDown(e, fullNote)}
                  onPointerMove={handleKeyPointerMove}
                  onPointerUp={handleKeyPointerUp}
                  onPointerCancel={handleKeyPointerUp}
                  className={`mpc-white-key relative flex-1 h-full bg-gradient-to-b from-[#edf1f7] to-[#ffffff] border-r border-[#cbd5e1] last:border-r-0 rounded-b-[4px] flex flex-col justify-end items-center pb-2.5 sm:pb-2 text-slate-600 transition-transform duration-75 focus-visible:outline-2 focus-visible:outline-amber-400 cursor-pointer ${
                    isActive ? 'active' : ''
                  }`}
                >
                  {keyFocus === 'piano' && item.keyHint && (
                    <span className="hidden md:block font-mono text-[9px] text-slate-400 mb-0.5">
                      {item.keyHint}
                    </span>
                  )}
                  <span
                    className={`text-[11px] sm:text-[10px] font-semibold ${
                      item.note === 'C' ? 'text-rose-600' : 'text-slate-500'
                    }`}
                  >
                    {item.note === 'C' ? fullNote : item.note}
                  </span>
                </button>
              );
            })}
          </div>

          {blackKeys.map((item) => {
            const oct = baseOctave + item.octaveAdd;
            const fullNote = `${item.note}${oct}`;
            const isActive = activeNotes.has(fullNote);
            const leftPercent = (item.posIndex / whiteKeys.length) * 100;
            const widthPercent = ((octaveSpan === 1 ? 0.66 : 0.64) / whiteKeys.length) * 100;

            return (
              <button
                key={fullNote}
                type="button"
                aria-label={`Piano Key ${fullNote}`}
                data-note={fullNote}
                style={{
                  left: `${leftPercent}%`,
                  width: `${widthPercent}%`,
                  transform: 'translateX(-50%)',
                }}
                onPointerDown={(e) => handleKeyPointerDown(e, fullNote)}
                onPointerMove={handleKeyPointerMove}
                onPointerUp={handleKeyPointerUp}
                onPointerCancel={handleKeyPointerUp}
                className={`mpc-black-key absolute top-0 h-[58%] sm:h-[60%] z-20 bg-gradient-to-b from-[#262d3d] via-[#141822] to-[#0a0c12] border border-[#3a4358] rounded-b-[4px] shadow-md flex flex-col justify-end items-center pb-1.5 text-slate-300 transition-transform duration-75 focus-visible:outline-2 focus-visible:outline-amber-400 cursor-pointer ${
                  isActive ? 'active' : ''
                }`}
              >
                {keyFocus === 'piano' && item.keyHint && (
                  <span className="hidden md:block font-mono text-[9px] text-slate-400">
                    {item.keyHint}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
};
