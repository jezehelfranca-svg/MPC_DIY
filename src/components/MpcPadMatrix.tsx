import React from 'react';
import {
  MPC_PAD_VISUAL_ORDER,
  PAD_INDEX_TO_KEY_LABEL,
  type NoteRepeatDivision,
  type PadAccentColor,
  type PadBankId,
  type PadConfig,
} from '../engine/sequencerLogic';
import {
  CHORD_PAD_BANK,
  getSixteenLevelsOverride,
  type SixteenLevelsMode,
} from '../engine/musicTheory';

export type PadPerformMode = 'drums' | '16levels' | 'chords';

interface MpcPadMatrixProps {
  activeBank: PadBankId;
  pads: PadConfig[];
  selectedPadId: string;
  selectedPadConfig: PadConfig;
  flashingPads: Set<string>;
  performMode: PadPerformMode;
  sixteenLevelsMode: SixteenLevelsMode;
  fullLevel: boolean;
  halfLevel: boolean;
  noteRepeatOn: boolean;
  noteRepeatDiv: NoteRepeatDivision;
  keyFocus: 'pads' | 'piano';
  chordStepRec: boolean;
  chordStepCursor: number;
  onBankChange: (bank: PadBankId) => void;
  onPerformModeChange: (mode: PadPerformMode) => void;
  onSixteenLevelsModeChange: (mode: SixteenLevelsMode) => void;
  onToggleFullLevel: () => void;
  onToggleHalfLevel: () => void;
  onToggleNoteRepeat: () => void;
  onNoteRepeatDivChange: (div: NoteRepeatDivision) => void;
  onKeyFocusChange: (focus: 'pads' | 'piano') => void;
  onToggleChordStepRec: () => void;
  onPadDown: (padIndex: number, velocity: number) => void;
  onPadUp: (padIndex: number) => void;
}

const PAD_RIM_STYLES: Record<PadAccentColor, { idle: string; selected: string; active: string }> = {
  rose: {
    idle: 'border-rose-500/45 hover:border-rose-400/80',
    selected: 'border-rose-400 ring-1 ring-rose-400/60',
    active: 'bg-rose-500/35 border-rose-300 shadow-[inset_0_0_20px_rgba(244,63,94,0.55)]',
  },
  amber: {
    idle: 'border-amber-500/45 hover:border-amber-400/80',
    selected: 'border-amber-400 ring-1 ring-amber-400/60',
    active: 'bg-amber-500/35 border-amber-300 shadow-[inset_0_0_20px_rgba(245,158,11,0.55)]',
  },
  sky: {
    idle: 'border-sky-500/45 hover:border-sky-400/80',
    selected: 'border-sky-400 ring-1 ring-sky-400/60',
    active: 'bg-sky-500/35 border-sky-300 shadow-[inset_0_0_20px_rgba(14,165,233,0.55)]',
  },
  emerald: {
    idle: 'border-emerald-500/45 hover:border-emerald-400/80',
    selected: 'border-emerald-400 ring-1 ring-emerald-400/60',
    active: 'bg-emerald-500/35 border-emerald-300 shadow-[inset_0_0_20px_rgba(16,185,129,0.55)]',
  },
  violet: {
    idle: 'border-violet-500/45 hover:border-violet-400/80',
    selected: 'border-violet-400 ring-1 ring-violet-400/60',
    active: 'bg-violet-500/35 border-violet-300 shadow-[inset_0_0_20px_rgba(139,92,246,0.55)]',
  },
};

const REPEAT_DIVS: { value: NoteRepeatDivision; label: string }[] = [
  { value: '4n', label: '1/4' },
  { value: '8n', label: '1/8' },
  { value: '8t', label: '1/8T' },
  { value: '16n', label: '1/16' },
  { value: '16t', label: '1/16T' },
  { value: '32n', label: '1/32' },
];

export const MpcPadMatrix: React.FC<MpcPadMatrixProps> = ({
  activeBank,
  pads,
  selectedPadId,
  selectedPadConfig,
  flashingPads,
  performMode,
  sixteenLevelsMode,
  fullLevel,
  halfLevel,
  noteRepeatOn,
  noteRepeatDiv,
  keyFocus,
  chordStepRec,
  chordStepCursor,
  onBankChange,
  onPerformModeChange,
  onSixteenLevelsModeChange,
  onToggleFullLevel,
  onToggleHalfLevel,
  onToggleNoteRepeat,
  onNoteRepeatDivChange,
  onKeyFocusChange,
  onToggleChordStepRec,
  onPadDown,
  onPadUp,
}) => {
  const computePointerVelocity = (e: React.PointerEvent<HTMLButtonElement>): number => {
    if (fullLevel) return 1.0;
    if (halfLevel) return 0.5;
    const rect = e.currentTarget.getBoundingClientRect();
    const relY = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    // Bottom of pad = firmer hit (1.0), top edge = softer ghost hit (0.45)
    return Number((0.45 + relY * 0.55).toFixed(2));
  };

  return (
    <section
      aria-label="MPC 16-Pad Sampler Matrix"
      className="bg-[#131722] border border-[#232938] rounded-lg p-3 flex flex-col gap-2.5 h-full justify-between"
    >
      {/* Top Row: Pad Bank Selector + Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1" role="group" aria-label="Pad Banks">
          {(['A', 'B', 'C', 'D'] as PadBankId[]).map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => onBankChange(b)}
              aria-pressed={activeBank === b}
              className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeBank === b
                  ? 'bg-rose-600 text-white'
                  : 'bg-[#1b202d] hover:bg-[#252c3d] text-[#a6b1c6] border border-[#2a3142]'
              }`}
            >
              Bank {b}
            </button>
          ))}
        </div>

        <div className="flex items-center bg-[#0c0f16] border border-[#222836] rounded p-0.5">
          {(
            [
              { id: 'drums', label: 'Pads' },
              { id: '16levels', label: '16 Levels' },
              { id: 'chords', label: 'Chords' },
            ] as { id: PadPerformMode; label: string }[]
          ).map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => onPerformModeChange(mode.id)}
              aria-pressed={performMode === mode.id}
              className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                performMode === mode.id
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-[#9aa5ba] hover:text-white'
              }`}
            >
              {mode.label}
            </button>
          ))}
        </div>
      </div>

      {/* Modifier Controls Strip: Full Level, Half Level, Note Repeat, 16-Levels Axis, QWERTY Focus */}
      <div className="flex flex-wrap items-center gap-1 text-[11px]">
        <button
          type="button"
          onClick={onToggleFullLevel}
          aria-pressed={fullLevel}
          className={`px-2 py-1 rounded font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            fullLevel
              ? 'bg-amber-500 text-slate-950 font-semibold'
              : 'bg-[#1a1f2b] hover:bg-[#232a3b] text-[#b4bfd3] border border-[#2a3142]'
          }`}
        >
          Full Lvl
        </button>

        <button
          type="button"
          onClick={onToggleHalfLevel}
          aria-pressed={halfLevel}
          className={`px-2 py-1 rounded font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            halfLevel
              ? 'bg-amber-500/80 text-slate-950 font-semibold'
              : 'bg-[#1a1f2b] hover:bg-[#232a3b] text-[#b4bfd3] border border-[#2a3142]'
          }`}
        >
          Half Lvl
        </button>

        <button
          type="button"
          onClick={onToggleNoteRepeat}
          aria-pressed={noteRepeatOn}
          className={`px-2 py-1 rounded font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            noteRepeatOn
              ? 'bg-rose-600 text-white font-semibold'
              : 'bg-[#1a1f2b] hover:bg-[#232a3b] text-[#b4bfd3] border border-[#2a3142]'
          }`}
        >
          Repeat
        </button>

        <select
          aria-label="Note Repeat Rate"
          value={noteRepeatDiv}
          onChange={(e) => onNoteRepeatDivChange(e.target.value as NoteRepeatDivision)}
          className="bg-[#0d1017] border border-[#2a3142] rounded px-1.5 py-1 font-mono text-[11px] text-amber-300 focus:outline-none focus:border-amber-400 cursor-pointer"
        >
          {REPEAT_DIVS.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </select>

        {performMode === '16levels' && (
          <select
            aria-label="16 Levels Parameter"
            value={sixteenLevelsMode}
            onChange={(e) => onSixteenLevelsModeChange(e.target.value as SixteenLevelsMode)}
            className="bg-[#0d1017] border border-amber-500/60 rounded px-1.5 py-1 text-[11px] text-amber-300 focus:outline-none cursor-pointer"
          >
            <option value="tune">16L: Tune</option>
            <option value="velocity">16L: Vel</option>
            <option value="filter">16L: Filter</option>
          </select>
        )}

        <button
          type="button"
          onClick={() => onKeyFocusChange(keyFocus === 'pads' ? 'piano' : 'pads')}
          title="Choose whether computer keyboard triggers MPC Pads (1-4, Q-R, A-F, Z-V) or Piano Keys"
          className="ml-auto px-2 py-1 rounded bg-[#0d1017] border border-[#2a3142] hover:border-[#3e4861] text-[11px] font-mono text-[#9ba7bd] whitespace-nowrap shrink-0 cursor-pointer"
        >
          Keys: {keyFocus === 'pads' ? 'Pads' : 'Piano'}
        </button>
      </div>

      {/* 4x4 Iconic MPC Tactile Pad Grid (Bottom-Left = Pad 01, Top-Right = Pad 16) */}
      <div
        data-testid="mpc-pad-grid"
        className="touch-surface grid grid-cols-4 gap-2"
      >
        {MPC_PAD_VISUAL_ORDER.map((padIndex) => {
          const pad = pads[padIndex];
          if (!pad) return null;

          const flashKey =
            performMode === 'drums' ? pad.id : `${performMode}-${padIndex}`;
          const isFlashing = flashingPads.has(flashKey);
          const isSelected = performMode === 'drums' && pad.id === selectedPadId;

          const rim = PAD_RIM_STYLES[pad.color];
          const keyHint = PAD_INDEX_TO_KEY_LABEL[padIndex];

          let primaryLabel = pad.shortLabel;
          let secondaryLabel = pad.muted ? 'MUTE' : pad.chokeGroup > 0 ? `C${pad.chokeGroup}` : '';

          if (performMode === '16levels') {
            const ov = getSixteenLevelsOverride(
              padIndex,
              sixteenLevelsMode,
              selectedPadConfig.tune,
              0.9,
              selectedPadConfig.filterCutoff
            );
            primaryLabel = selectedPadConfig.shortLabel;
            secondaryLabel = ov.displayValue;
          } else if (performMode === 'chords') {
            const chord = CHORD_PAD_BANK[padIndex];
            primaryLabel = chord.symbol;
            secondaryLabel = chord.label;
          }

          const accessibleName =
            performMode === 'drums'
              ? `Pad ${pad.id} ${pad.name}`
              : performMode === '16levels'
                ? `16 Levels Pad ${padIndex + 1} ${secondaryLabel}`
                : `Chord Pad ${padIndex + 1} ${primaryLabel}`;

          return (
            <button
              key={`${activeBank}-${padIndex}`}
              type="button"
              aria-label={accessibleName}
              data-pad-id={pad.id}
              data-active={isFlashing ? 'true' : 'false'}
              onPointerDown={(e) => {
                const vel = computePointerVelocity(e);
                onPadDown(padIndex, vel);
              }}
              onPointerUp={() => onPadUp(padIndex)}
              onPointerLeave={() => onPadUp(padIndex)}
              onPointerCancel={() => onPadUp(padIndex)}
              className={`relative h-[68px] sm:h-[74px] rounded-md border-2 p-2 flex flex-col justify-between text-left transition-all duration-75 select-none cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-400 ${
                isFlashing
                  ? `${rim.active} scale-[0.97]`
                  : isSelected
                    ? `bg-[#212737] ${rim.selected}`
                    : `bg-[#1b202c] hover:bg-[#222838] ${rim.idle}`
              } ${pad.muted && performMode === 'drums' ? 'opacity-45' : ''}`}
            >
              <div className="flex items-center justify-between w-full gap-1">
                <span className="font-mono text-[10px] font-semibold text-[#9aa5ba]">
                  {performMode === 'drums' ? pad.id : `P${String(padIndex + 1).padStart(2, '0')}`}
                </span>
                {keyFocus === 'pads' && keyHint && (
                  <span className="font-mono text-[9px] text-[#6d788f] hidden sm:inline">
                    {keyHint}
                  </span>
                )}
              </div>

              <div className="w-full">
                <div className="text-[11px] font-semibold text-[#eef2f9] leading-tight truncate">
                  {primaryLabel}
                </div>
                {secondaryLabel && (
                  <div className="font-mono text-[10px] text-amber-300/90 leading-tight truncate mt-0.5">
                    {secondaryLabel}
                  </div>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Footer helper line */}
      <div className="flex items-center justify-between text-[11px] text-[#7f8ba1] pt-1 border-t border-[#1e2432] gap-2">
        <span className="truncate">
          {performMode === 'chords' ? (
            <>
              Chord Mode ·{' '}
              <strong className="text-violet-300 font-medium">
                {chordStepRec ? `Recording Step ${chordStepCursor + 1}` : 'Tap pads to play'}
              </strong>
            </>
          ) : (
            <>
              Selected:{' '}
              <strong className="text-[#dce2ee] font-medium">
                {selectedPadConfig.id} · {selectedPadConfig.name}
              </strong>
            </>
          )}
        </span>
        {performMode === 'chords' ? (
          <button
            type="button"
            onClick={onToggleChordStepRec}
            aria-pressed={chordStepRec}
            className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold shrink-0 cursor-pointer transition-colors ${
              chordStepRec
                ? 'bg-rose-600 text-white'
                : 'bg-violet-600/25 hover:bg-violet-600/40 text-violet-200 border border-violet-500/40'
            }`}
          >
            {chordStepRec ? `Stop Rec (S${chordStepCursor + 1})` : 'Rec to Seq'}
          </button>
        ) : (
          <span className="font-mono shrink-0 ml-2">
            {performMode === '16levels'
              ? `16 Levels (${sixteenLevelsMode})`
              : 'Velocity Pads'}
          </span>
        )}
      </div>
    </section>
  );
};
