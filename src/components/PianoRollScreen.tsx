import { instrumentName } from '../engine/harmony/instruments';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CopyPlus, Eraser, Magnet, MousePointer2, Pencil, Trash2 } from 'lucide-react';
import {
  addPianoNote,
  duplicateSelectionNextBar,
  isMidiInScale,
  movePianoNotes,
  PIANO_ROLL_MAX_MIDI,
  PIANO_ROLL_MIN_MIDI,
  PIANO_ROLL_SCALES,
  quantizePianoNotes,
  removePianoNotes,
  resizePianoNote,
  setPianoNoteVelocity,
  transposePianoNotes,
  type PianoRollNote,
  type PianoRollScaleId,
} from '../engine/pianoRoll';
import { BUNDLED_INSTRUMENT_WAMS } from '../engine/wam/bundled/manifest';
import { midiNumberToNoteName } from '../engine/musicTheory';
import { createUniqueId, type PadConfig, type SequencePattern } from '../engine/sequencerLogic';

export interface PianoRollScreenProps {
  sequence: SequencePattern;
  currentStep: number;
  isPlaying: boolean;
  patchName: string;
  pads: PadConfig[]; // all pads across banks A–D
  selectedPadId: string;
  /** Controlled selection (for app-level keyboard shortcuts); internal state is used when omitted. */
  selectedNoteIds?: Set<string>;
  onSelectedNoteIdsChange?: (ids: Set<string>) => void;
  /**
   * `coalesce === true` is a live update in the middle of a drag; every drag ends
   * with one `coalesce === false` call, which is the point to record an undo step.
   */
  onUpdateNotes: (notes: PianoRollNote[], coalesce?: boolean) => void;
  onUpdateTarget: (target: 'synth' | 'keygroup' | 'wam', padId?: string, instrumentId?: string) => void;
  onOpenWamGui?: (pluginId: string) => void;
  onAuditionNoteDown: (midi: number, velocity: number) => void;
  onAuditionNoteUp: (midi: number) => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

type Tool = 'draw' | 'select' | 'erase';
type Snap = 1 | 2 | 4;

const ROW_H = 18;
const STEP_W = 24;
const GUTTER_W = 60;
const RULER_H = 20;
const VEL_H = 76;
const VEL_PAD = 7;
const KEY_AUDITION_VELOCITY = 0.85;
const NEW_NOTE_VELOCITY = 0.8;
const ROW_COUNT = PIANO_ROLL_MAX_MIDI - PIANO_ROLL_MIN_MIDI + 1;
const GRID_H = ROW_COUNT * ROW_H;
/** Top row first. */
const MIDI_ROWS: readonly number[] = Array.from({ length: ROW_COUNT }, (_, i) => PIANO_ROLL_MAX_MIDI - i);
const KEY_NAMES = Array.from({ length: 12 }, (_, pc) => midiNumberToNoteName(60 + pc).replace(/-?\d+$/, ''));
const BLACK_PCS: ReadonlySet<number> = new Set([1, 3, 6, 8, 10]);

const TOOLS: { id: Tool; label: string; Icon: typeof Pencil }[] = [
  { id: 'draw', label: 'Draw', Icon: Pencil },
  { id: 'select', label: 'Select', Icon: MousePointer2 },
  { id: 'erase', label: 'Erase', Icon: Eraser },
];

interface GestureBase {
  pointerId: number;
  /** Grid-relative start point, so scrolling mid-drag does not skew the delta. */
  startX: number;
  startY: number;
  /** The notes this gesture last read or wrote; any other value is an outside edit. */
  latest: PianoRollNote[];
}

type Gesture = GestureBase &
  (
    | {
        kind: 'move';
        origin: PianoRollNote[];
        ids: string[];
        clickedId: string;
        collapseOnClick: boolean;
        moved: boolean;
        deltaKey: string;
        dirty: boolean;
      }
    | {
        kind: 'resize';
        origin: PianoRollNote[];
        id: string;
        duration: number;
        dirty: boolean;
      }
    | { kind: 'velocity'; id: string; dirty: boolean }
    | { kind: 'marquee'; base: Set<string> }
    | { kind: 'hold' } // a freshly drawn note that is still being auditioned
  );

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const rowTop = (midi: number): number => (PIANO_ROLL_MAX_MIDI - midi) * ROW_H;

const velocityY = (velocity: number): number => VEL_PAD + (1 - velocity) * (VEL_H - VEL_PAD * 2);

const velocityFromY = (y: number): number =>
  Math.max(0.01, Math.min(1, 1 - (y - VEL_PAD) / (VEL_H - VEL_PAD * 2)));

const noteColor = (velocity: number): string =>
  `hsl(38 ${Math.round(55 + velocity * 40)}% ${Math.round(28 + velocity * 34)}%)`;

const pointIn = (el: HTMLElement | null, e: React.PointerEvent): { x: number; y: number } => {
  const rect = el?.getBoundingClientRect();
  return { x: e.clientX - (rect?.left ?? 0), y: e.clientY - (rect?.top ?? 0) };
};

const toolbarButton =
  'px-2 py-1 rounded bg-[#1a2030] hover:bg-[#252e44] text-[#c3cde0] text-[11px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default flex items-center gap-1';
const toolbarSelect =
  'bg-[#0b0e15] border border-[#2a3348] rounded px-1.5 py-1 text-[11px] text-[#e5ebf5] cursor-pointer';
const segmentGroup = 'flex items-center bg-[#0c0f16] border border-[#222836] rounded p-0.5 text-[11px]';
const segment = (active: boolean): string =>
  `px-2 py-1 rounded font-semibold cursor-pointer flex items-center gap-1 ${
    active ? 'bg-amber-500 text-slate-950' : 'text-[#9aa5ba] hover:text-white'
  }`;

export const PianoRollScreen: React.FC<PianoRollScreenProps> = ({
  sequence,
  currentStep,
  isPlaying,
  patchName,
  pads,
  selectedPadId,
  selectedNoteIds,
  onSelectedNoteIdsChange,
  onUpdateNotes,
  onUpdateTarget,
  onOpenWamGui,
  onAuditionNoteDown,
  onAuditionNoteUp,
  onNotify,
}) => {
  const [tool, setTool] = useState<Tool>('draw');
  const [snap, setSnap] = useState<Snap>(1);
  const [scaleId, setScaleId] = useState<PianoRollScaleId>('off');
  const [rootPc, setRootPc] = useState(0);
  const [internalSelection, setInternalSelection] = useState<Set<string>>(() => new Set());
  const [confirmClear, setConfirmClear] = useState(false);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [heldKeys, setHeldKeys] = useState<ReadonlySet<number>>(() => new Set());

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const velocityRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const auditionsRef = useRef(new Map<string, number>()); // source -> midi

  const notes = useMemo(() => sequence.pianoRollNotes ?? [], [sequence.pianoRollNotes]);
  const stepsCount = Math.max(16, sequence.stepsCount || 16);
  const bars = stepsCount / 16;
  const gridW = stepsCount * STEP_W;
  const harmonyNames = useMemo(() => [...new Set(notes.flatMap(note =>
    note.harmonyInstrument ? [instrumentName(note.harmonyInstrument)] : []
  ))].join(' · '), [notes]);
  const target = sequence.pianoRollTarget ?? 'synth';
  const targetPadId = sequence.pianoRollPadId ?? selectedPadId;
  const targetWamId =
    sequence.pianoRollInstrumentId ?? BUNDLED_INSTRUMENT_WAMS[0]?.id ?? '';

  // Latest callbacks, for handlers that can run after the render that created them
  const callbacksRef = useRef({ onUpdateNotes, onAuditionNoteDown, onAuditionNoteUp });
  callbacksRef.current = { onUpdateNotes, onAuditionNoteDown, onAuditionNoteUp };

  // ---- Selection ----
  const selection = selectedNoteIds ?? internalSelection;
  const setSelection = (ids: Set<string>) => {
    if (selectedNoteIds === undefined) setInternalSelection(ids);
    onSelectedNoteIdsChange?.(ids);
  };
  // Ids that still exist (an undo or delete can leave stale ones behind)
  const selectedIds = useMemo(() => notes.filter((n) => selection.has(n.id)).map((n) => n.id), [notes, selection]);
  const actionIds = selectedIds.length > 0 ? selectedIds : notes.map((n) => n.id);
  const actionScope = selectedIds.length > 0 ? `${selectedIds.length} selected` : 'all notes';

  // ---- Audition (every note-down is paired with a note-up) ----
  const syncHeldKeys = () => setHeldKeys(new Set(auditionsRef.current.values()));
  const releaseAudition = (source: string) => {
    const midi = auditionsRef.current.get(source);
    if (midi === undefined) return;
    auditionsRef.current.delete(source);
    callbacksRef.current.onAuditionNoteUp(midi);
    syncHeldKeys();
  };
  const pressAudition = (source: string, midi: number, velocity: number) => {
    releaseAudition(source);
    auditionsRef.current.set(source, midi);
    callbacksRef.current.onAuditionNoteDown(midi, velocity);
    syncHeldKeys();
  };
  const releaseAllAuditions = () => {
    for (const source of Array.from(auditionsRef.current.keys())) releaseAudition(source);
  };

  const releaseAllRef = useRef(releaseAllAuditions);
  releaseAllRef.current = releaseAllAuditions;

  useEffect(() => {
    const onBlur = () => releaseAllRef.current();
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      // Leaving the screen mid-drag still records the edit and silences held notes
      const g = gestureRef.current;
      gestureRef.current = null;
      if (g && 'dirty' in g && g.dirty) callbacksRef.current.onUpdateNotes(g.latest, false);
      releaseAllRef.current();
    };
  }, []);

  // Delete, undo, etc. during a drag: abandon it, so pointer-up cannot write old notes back.
  // Layout effects run before the next pointer event can be handled.
  useLayoutEffect(() => {
    const g = gestureRef.current;
    if (!g || g.latest === notes) return;
    gestureRef.current = null;
    releaseAudition(`grid:${g.pointerId}`);
    setMarquee(null);
    // Only an edit to the notes should end a gesture
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes]);

  // A sequence switch (e.g. song playback moving on) drops anything tied to the old one
  const shownSeqIdRef = useRef(sequence.id);
  useLayoutEffect(() => {
    if (shownSeqIdRef.current === sequence.id) return;
    shownSeqIdRef.current = sequence.id;
    gestureRef.current = null;
    releaseAllRef.current();
    setMarquee(null);
    setConfirmClear(false);
    setSelection(new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sequence.id]);

  // Centre on the median pitch of the notes, or on C4 (middle of C3–C5)
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const pitches = notes.map((n) => n.midi).sort((a, b) => a - b);
    const center = pitches.length > 0 ? pitches[Math.floor(pitches.length / 2)] : 60;
    const visibleH = Math.max(0, el.clientHeight - RULER_H - VEL_H);
    el.scrollTop = Math.max(0, rowTop(center) + ROW_H / 2 - visibleH / 2);
    el.scrollLeft = 0;
    // Only on mount / sequence switch: editing must not move the view
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sequence.id]);

  // ---- Grid pointer handling ----
  const handleGridPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (gestureRef.current || (e.button !== 0 && e.button !== 2)) return;
    e.preventDefault();
    // A focused toolbar <select> would otherwise keep swallowing keyboard shortcuts
    (document.activeElement as HTMLElement | null)?.blur?.();
    const { x, y } = pointIn(gridRef.current, e);
    const targetEl = e.target as HTMLElement;
    const noteId = targetEl.closest<HTMLElement>('[data-note-id]')?.dataset.noteId;
    const note = noteId ? notes.find((n) => n.id === noteId) : undefined;

    if (e.button === 2 || tool === 'erase') {
      if (!note) return;
      onUpdateNotes(removePianoNotes(notes, [note.id]), false);
      if (selection.has(note.id)) setSelection(new Set(selectedIds.filter((id) => id !== note.id)));
      return;
    }

    const base = { pointerId: e.pointerId, startX: x, startY: y, latest: notes };
    const capture = () => e.currentTarget.setPointerCapture(e.pointerId);

    if (note) {
      if (targetEl.closest('[data-resize]')) {
        if (!selection.has(note.id)) setSelection(new Set([note.id]));
        capture();
        gestureRef.current = {
          ...base,
          kind: 'resize',
          origin: notes,
          id: note.id,
          duration: note.durationSteps,
          dirty: false,
        };
        return;
      }
      const wasSelected = selection.has(note.id);
      let ids: string[];
      if (e.shiftKey) {
        if (wasSelected) {
          setSelection(new Set(selectedIds.filter((id) => id !== note.id)));
          return;
        }
        ids = [...selectedIds, note.id];
      } else {
        ids = wasSelected ? selectedIds : [note.id];
      }
      setSelection(new Set(ids));
      capture();
      gestureRef.current = {
        ...base,
        kind: 'move',
        origin: notes,
        ids,
        clickedId: note.id,
        collapseOnClick: wasSelected && !e.shiftKey,
        moved: false,
        deltaKey: '0:0',
        dirty: false,
      };
      return;
    }

    if (tool === 'select') {
      const kept = new Set(e.shiftKey ? selectedIds : []);
      setSelection(kept);
      capture();
      gestureRef.current = { ...base, kind: 'marquee', base: kept };
      return;
    }

    // Draw on an empty cell
    const step = Math.max(0, Math.min(stepsCount - 1, Math.floor(x / STEP_W / snap) * snap));
    const midi = Math.max(
      PIANO_ROLL_MIN_MIDI,
      Math.min(PIANO_ROLL_MAX_MIDI, PIANO_ROLL_MAX_MIDI - Math.floor(y / ROW_H))
    );
    const id = createUniqueId('pn');
    const next = addPianoNote(notes, { id, midi, step, durationSteps: snap, velocity: NEW_NOTE_VELOCITY }, stepsCount);
    if (next === notes) {
      // A shorter note already starts on this snapped cell
      const existing = notes.find((n) => n.midi === midi && n.step === step);
      if (existing) setSelection(new Set([existing.id]));
      return;
    }
    onUpdateNotes(next, false);
    setSelection(new Set([id]));
    capture();
    gestureRef.current = { ...base, latest: next, kind: 'hold' };
    pressAudition(`grid:${e.pointerId}`, midi, NEW_NOTE_VELOCITY);
  };

  // ---- Velocity lane ----
  const velocityStems = useMemo(() => {
    const perStep = new Map<number, number>();
    return notes.map((note) => {
      const nth = perStep.get(note.step) ?? 0;
      perStep.set(note.step, nth + 1);
      // Chord tones sit side by side inside their step so each stem stays grabbable
      return { note, x: note.step * STEP_W + 5 + (nth % 5) * 4 };
    });
  }, [notes]);

  const handleVelocityPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (gestureRef.current || e.button !== 0) return;
    e.preventDefault();
    const { x, y } = pointIn(velocityRef.current, e);
    const hits = velocityStems.filter((s) => Math.abs(s.x - x) <= 8);
    if (hits.length === 0) return;
    // Closest stem horizontally; among stems within 1px of that, a selected one, then the nearest head
    const dx = (s: (typeof hits)[number]) => Math.abs(s.x - x);
    const dy = (s: (typeof hits)[number]) => Math.abs(velocityY(s.note.velocity) - y);
    const minDx = Math.min(...hits.map(dx));
    const closest = hits.filter((s) => dx(s) - minDx <= 1);
    const selected = closest.filter((s) => selection.has(s.note.id));
    const { note } = (selected.length > 0 ? selected : closest).reduce((best, s) => (dy(s) < dy(best) ? s : best));
    e.currentTarget.setPointerCapture(e.pointerId);
    const latest = setPianoNoteVelocity(notes, note.id, velocityFromY(y));
    gestureRef.current = {
      pointerId: e.pointerId,
      startX: x,
      startY: y,
      kind: 'velocity',
      id: note.id,
      latest,
      dirty: true,
    };
    onUpdateNotes(latest, true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;

    if (g.kind === 'velocity') {
      const { y } = pointIn(velocityRef.current, e);
      const velocity = velocityFromY(y);
      if (g.latest.find((n) => n.id === g.id)?.velocity === velocity) return;
      g.latest = setPianoNoteVelocity(g.latest, g.id, velocity);
      onUpdateNotes(g.latest, true);
      return;
    }

    const { x, y } = pointIn(gridRef.current, e);
    const dx = x - g.startX;
    const dy = y - g.startY;

    if (g.kind === 'move') {
      if (!g.moved && Math.hypot(dx, dy) < 4) return;
      g.moved = true;
      const deltaStep = Math.round(dx / STEP_W / snap) * snap;
      const deltaMidi = -Math.round(dy / ROW_H);
      const deltaKey = `${deltaStep}:${deltaMidi}`;
      if (deltaKey === g.deltaKey) return;
      g.deltaKey = deltaKey;
      const next = movePianoNotes(g.origin, g.ids, deltaStep, deltaMidi, stepsCount);
      if (next === g.latest) return;
      g.latest = next;
      g.dirty = true;
      onUpdateNotes(next, true);
    } else if (g.kind === 'resize') {
      const original = g.origin.find((n) => n.id === g.id);
      if (!original) return;
      const next = resizePianoNote(
        g.origin,
        g.id,
        original.durationSteps + Math.round(dx / STEP_W / snap) * snap,
        stepsCount
      );
      const duration = next.find((n) => n.id === g.id)?.durationSteps ?? g.duration;
      if (duration === g.duration) return;
      g.duration = duration;
      g.latest = next;
      g.dirty = true;
      onUpdateNotes(next, true);
    } else if (g.kind === 'marquee') {
      const rect = {
        left: Math.min(x, g.startX),
        top: Math.min(y, g.startY),
        width: Math.abs(dx),
        height: Math.abs(dy),
      };
      setMarquee(rect);
      const ids = new Set(g.base);
      for (const n of notes) {
        const left = n.step * STEP_W;
        const top = rowTop(n.midi);
        if (
          left < rect.left + rect.width &&
          left + n.durationSteps * STEP_W > rect.left &&
          top < rect.top + rect.height &&
          top + ROW_H > rect.top
        ) {
          ids.add(n.id);
        }
      }
      setSelection(ids);
    }
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gestureRef.current = null;
    releaseAudition(`grid:${e.pointerId}`);
    if (g.kind === 'marquee') setMarquee(null);
    else if (g.kind === 'move' && !g.moved && g.collapseOnClick) setSelection(new Set([g.clickedId]));
    if ('dirty' in g && g.dirty) onUpdateNotes(g.latest, false);
  };

  // Touch pointers start implicitly captured by the pressed note; handing capture to the
  // grid makes that child report a loss, which must not end the drag.
  const handleLostCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) handlePointerEnd(e);
  };

  // ---- Toolbar actions ----
  const handleDuplicate = () => {
    const result = duplicateSelectionNextBar(notes, selectedIds, stepsCount);
    if (result.newIds.length === 0) {
      onNotify?.('No room to duplicate: lengthen the sequence or move the notes earlier.', 'info');
      return;
    }
    onUpdateNotes(result.notes, false);
    setSelection(new Set(result.newIds));
    onNotify?.(`Duplicated ${result.newIds.length} ${result.newIds.length === 1 ? 'note' : 'notes'}`, 'success');
  };

  const handleTranspose = (semitones: number) => {
    const next = transposePianoNotes(notes, actionIds, semitones);
    if (next === notes) {
      onNotify?.('Notes are already at the edge of the C1–C7 range.', 'info');
      return;
    }
    onUpdateNotes(next, false);
  };

  const handleQuantize = () => {
    const next = quantizePianoNotes(notes, actionIds, snap, stepsCount);
    const changed = next.some((n, i) => n.step !== notes[i].step || n.durationSteps !== notes[i].durationSteps);
    if (!changed) {
      onNotify?.('Notes are already on the grid.', 'info');
      return;
    }
    onUpdateNotes(next, false);
  };

  const handleClear = () => {
    setConfirmClear(false);
    onUpdateNotes([], false);
    setSelection(new Set());
    onNotify?.('Piano roll cleared', 'info');
  };

  // ---- Static layers (memoised: the playhead re-renders on every step) ----
  const rowLayer = useMemo(
    () =>
      MIDI_ROWS.map((midi) => {
        const pc = midi % 12;
        const inScale = scaleId !== 'off' && isMidiInScale(midi, rootPc, scaleId);
        const isRoot = scaleId !== 'off' && pc === rootPc;
        const background = isRoot
          ? '#2b2616'
          : inScale
            ? '#152632'
            : BLACK_PCS.has(pc)
              ? '#0b0e15'
              : '#121722';
        return (
          <div
            key={midi}
            className="absolute left-0 right-0 pointer-events-none border-b"
            style={{
              top: rowTop(midi),
              height: ROW_H,
              background,
              borderColor: pc === 0 ? '#38435c' : '#1a2030',
            }}
          />
        );
      }),
    [scaleId, rootPc]
  );

  const lineLayer = useMemo(
    () =>
      Array.from({ length: stepsCount + 1 }, (_, step) => (
        <div
          key={step}
          className="absolute top-0 bottom-0 pointer-events-none"
          style={{
            left: step * STEP_W,
            width: step % 16 === 0 ? 2 : 1,
            background: step % 16 === 0 ? '#52607f' : step % 4 === 0 ? '#2f3950' : '#1c2332',
          }}
        />
      )),
    [stepsCount]
  );

  const playheadX = isPlaying && currentStep >= 0 && currentStep < stepsCount ? currentStep * STEP_W : null;
  const playhead = playheadX !== null && (
    <div
      data-testid="piano-roll-playhead"
      className="absolute top-0 bottom-0 pointer-events-none z-10 border-l-2 border-sky-400 bg-sky-400/10"
      style={{ left: playheadX, width: STEP_W }}
    />
  );

  return (
    <div className="flex-1 flex flex-col gap-2 min-h-[480px]" data-testid="piano-roll-screen">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5 mr-1">
          <span className="text-xs font-semibold text-[#e5ebf5] max-w-[180px] truncate" title={sequence.name}>
            {sequence.name}
          </span>
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/40 text-sky-300">
            {bars} {bars === 1 ? 'bar' : 'bars'}
          </span>
        </div>

        <div role="group" aria-label="Piano roll tool" className={segmentGroup}>
          {TOOLS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              aria-pressed={tool === id}
              onClick={() => setTool(id)}
              className={segment(tool === id)}
            >
              <Icon className="w-3 h-3" />
              {label}
            </button>
          ))}
        </div>

        <label className="flex items-center gap-1 text-[10px] font-mono text-[#7f8ba3]">
          Snap
          <select
            aria-label="Snap"
            value={snap}
            onChange={(e) => setSnap(Number(e.target.value) as Snap)}
            className={toolbarSelect}
          >
            <option value={1}>1/16</option>
            <option value={2}>1/8</option>
            <option value={4}>1/4</option>
          </select>
        </label>

        <div className="flex items-center gap-1 text-[10px] font-mono text-[#7f8ba3]">
          Scale
          <select
            aria-label="Scale highlight"
            value={scaleId}
            onChange={(e) => setScaleId(e.target.value as PianoRollScaleId)}
            className={toolbarSelect}
          >
            {(Object.keys(PIANO_ROLL_SCALES) as PianoRollScaleId[]).map((id) => (
              <option key={id} value={id}>
                {PIANO_ROLL_SCALES[id].label}
              </option>
            ))}
          </select>
          <select
            aria-label="Scale key"
            value={rootPc}
            onChange={(e) => setRootPc(Number(e.target.value))}
            className={toolbarSelect}
          >
            {KEY_NAMES.map((name, pc) => (
              <option key={name} value={pc}>
                {name}
              </option>
            ))}
          </select>
        </div>

        <div role="group" aria-label="Piano roll target" className={segmentGroup}>
          <button
            type="button"
            aria-pressed={target === 'synth'}
            onClick={() => onUpdateTarget('synth')}
            className={segment(target === 'synth')}
          >
            {harmonyNames ? `Harmony Lab · ${harmonyNames}` : `Synth AI (${patchName})`}
          </button>
          <button
            type="button"
            aria-pressed={target === 'keygroup'}
            onClick={() => onUpdateTarget('keygroup', targetPadId)}
            className={segment(target === 'keygroup')}
          >
            Keygroup ({targetPadId})
          </button>
          <button
            type="button"
            aria-pressed={target === 'wam'}
            data-testid="piano-roll-target-wam"
            onClick={() => onUpdateTarget('wam', undefined, targetWamId)}
            className={segment(target === 'wam')}
          >
            WAM
          </button>
        </div>
        {target === 'keygroup' && (
          <select
            aria-label="Keygroup pad"
            value={targetPadId}
            onChange={(e) => onUpdateTarget('keygroup', e.target.value)}
            className={`${toolbarSelect} max-w-[180px]`}
          >
            {(['A', 'B', 'C', 'D'] as const).map((bank) => (
              <optgroup key={bank} label={`Bank ${bank}`}>
                {pads
                  .filter((p) => p.bank === bank)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.id} · {p.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        )}
        {target === 'wam' && (
          <div className="flex items-center gap-1">
            <select
              aria-label="WAM instrument plugin"
              data-testid="piano-roll-wam-select"
              value={targetWamId}
              onChange={(e) => onUpdateTarget('wam', undefined, e.target.value)}
              className={`${toolbarSelect} max-w-[180px]`}
            >
              {BUNDLED_INSTRUMENT_WAMS.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
            {onOpenWamGui && targetWamId && (
              <button
                type="button"
                data-testid="piano-roll-wam-gui"
                onClick={() => onOpenWamGui(targetWamId)}
                className={`${toolbarButton} font-mono text-amber-300 border-amber-500/40`}
              >
                GUI
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1 ml-auto">
          <button
            type="button"
            onClick={handleDuplicate}
            disabled={notes.length === 0}
            title={`Repeat ${actionScope} in the next bar`}
            className={toolbarButton}
          >
            <CopyPlus className="w-3 h-3" />
            Duplicate (Ctrl+B)
          </button>
          <div role="group" aria-label="Transpose" className="flex items-center gap-0.5">
            {[-12, -1, 1, 12].map((semitones) => (
              <button
                key={semitones}
                type="button"
                onClick={() => handleTranspose(semitones)}
                disabled={notes.length === 0}
                aria-label={`Transpose ${semitones > 0 ? '+' : ''}${semitones} semitones`}
                title={`Transpose ${actionScope}`}
                className={`${toolbarButton} font-mono`}
              >
                {semitones > 0 ? `+${semitones}` : semitones}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={handleQuantize}
            disabled={notes.length === 0}
            title={`Snap ${actionScope} to the grid`}
            className={toolbarButton}
          >
            <Magnet className="w-3 h-3" />
            Quantize
          </button>
          {confirmClear && notes.length > 0 ? (
            <div role="group" aria-label="Confirm clear" className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleClear}
                className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold cursor-pointer"
              >
                Clear {notes.length} {notes.length === 1 ? 'note' : 'notes'}?
              </button>
              <button type="button" onClick={() => setConfirmClear(false)} className={toolbarButton}>
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              disabled={notes.length === 0}
              className={`${toolbarButton} text-rose-300`}
            >
              <Trash2 className="w-3 h-3" />
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Editor: one scroll area, so ruler, keys, grid and velocity lane stay aligned */}
      <div className="relative flex-1 min-h-[440px] rounded-md border border-[#212736] bg-[#090c12] overflow-hidden">
        <div ref={scrollRef} data-testid="piano-roll-scroll" className="absolute inset-0 overflow-auto select-none">
          <div className="relative" style={{ width: GUTTER_W + gridW }}>
            {/* Ruler */}
            <div className="sticky top-0 z-30 flex" style={{ height: RULER_H }}>
              <div
                className="sticky left-0 z-10 shrink-0 bg-[#0f131c] border-b border-r border-[#2a3348]"
                style={{ width: GUTTER_W }}
              />
              <div className="relative shrink-0 bg-[#0f131c] border-b border-[#2a3348]" style={{ width: gridW }}>
                {Array.from({ length: stepsCount / 4 }, (_, beat) => (
                  <span
                    key={beat}
                    className={`absolute top-0.5 pl-1 font-mono text-[10px] ${
                      beat % 4 === 0 ? 'text-[#c3cde0] font-bold' : 'text-[#5f6a80]'
                    }`}
                    style={{ left: beat * 4 * STEP_W }}
                  >
                    {Math.floor(beat / 4) + 1}
                    {beat % 4 === 0 ? '' : `.${(beat % 4) + 1}`}
                  </span>
                ))}
              </div>
            </div>

            <div className="flex">
              {/* Keyboard gutter */}
              <div
                className="sticky left-0 z-20 shrink-0 bg-[#0b0e15] border-r border-[#2a3348]"
                style={{ width: GUTTER_W, height: GRID_H }}
              >
                {MIDI_ROWS.map((midi) => {
                  const pc = midi % 12;
                  const black = BLACK_PCS.has(pc);
                  const inScale = scaleId !== 'off' && isMidiInScale(midi, rootPc, scaleId);
                  const isRoot = scaleId !== 'off' && pc === rootPc;
                  const held = heldKeys.has(midi);
                  const name = midiNumberToNoteName(midi);
                  const source = (e: React.PointerEvent) => `key:${e.pointerId}`;
                  return (
                    <button
                      key={midi}
                      type="button"
                      tabIndex={-1}
                      aria-label={`Play ${name}`}
                      data-testid={`piano-key-${midi}`}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.preventDefault();
                        pressAudition(source(e), midi, KEY_AUDITION_VELOCITY);
                      }}
                      onPointerUp={(e) => releaseAudition(source(e))}
                      onPointerLeave={(e) => releaseAudition(source(e))}
                      onPointerCancel={(e) => releaseAudition(source(e))}
                      onContextMenu={(e) => e.preventDefault()}
                      className={`absolute left-0 flex items-center justify-end gap-1 pr-1 font-mono text-[10px] leading-none border-b cursor-pointer touch-none ${
                        black
                          ? 'rounded-r border-black text-[#dbe2ef]'
                          : 'border-[#8d96a8] text-[#1a2030]'
                      } ${pc === 0 ? 'font-bold' : ''}`}
                      style={{
                        top: rowTop(midi),
                        height: ROW_H,
                        width: black ? GUTTER_W - 12 : GUTTER_W - 1,
                        background: held ? '#f59e0b' : black ? (inScale ? '#1f4152' : '#1b202c') : inScale ? '#bfe3ee' : '#d9dee8',
                        boxShadow: isRoot ? 'inset 4px 0 0 #f59e0b' : undefined,
                      }}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>

              {/* Note grid */}
              <div
                ref={gridRef}
                data-testid="piano-roll-grid"
                onPointerDown={handleGridPointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerEnd}
                onPointerCancel={handlePointerEnd}
                onLostPointerCapture={handleLostCapture}
                onContextMenu={(e) => e.preventDefault()}
                className={`relative shrink-0 touch-none ${
                  tool === 'draw' ? 'cursor-crosshair' : tool === 'erase' ? 'cursor-pointer' : 'cursor-default'
                }`}
                style={{ width: gridW, height: GRID_H }}
              >
                {rowLayer}
                {lineLayer}
                {playhead}
                {notes.map((n) => {
                  const width = n.durationSteps * STEP_W - 1;
                  const selected = selection.has(n.id);
                  const name = midiNumberToNoteName(n.midi);
                  return (
                    <div
                      key={n.id}
                      data-note-id={n.id}
                      data-testid="piano-roll-note"
                      title={`${name} · velocity ${Math.round(n.velocity * 100)}%`}
                      className={`absolute rounded-sm border overflow-hidden flex items-center ${
                        selected ? 'z-20 border-white ring-1 ring-white' : 'z-[15] border-black/60'
                      } ${tool === 'erase' ? 'cursor-pointer' : 'cursor-move'}`}
                      style={{
                        left: n.step * STEP_W + 1,
                        top: rowTop(n.midi) + 1,
                        width,
                        height: ROW_H - 2,
                        background: noteColor(n.velocity),
                      }}
                    >
                      {width >= 40 && (
                        <span
                          className={`pl-1 font-mono text-[9px] font-bold leading-none pointer-events-none ${
                            n.velocity > 0.5 ? 'text-slate-950' : 'text-amber-50'
                          }`}
                        >
                          {name}
                        </span>
                      )}
                      {tool !== 'erase' && (
                        <span
                          data-resize
                          className="absolute right-0 top-0 bottom-0 w-[7px] cursor-ew-resize bg-white/30 hover:bg-white/70"
                        />
                      )}
                    </div>
                  );
                })}
                {marquee && (
                  <div
                    className="absolute z-30 border border-dashed border-sky-300 bg-sky-300/15 pointer-events-none"
                    style={marquee}
                  />
                )}
              </div>
            </div>

            {/* Velocity lane */}
            <div className="sticky bottom-0 z-30 flex" style={{ height: VEL_H }}>
              <div
                className="sticky left-0 z-10 shrink-0 flex items-center justify-center bg-[#0f131c] border-t border-r border-[#2a3348] font-mono text-[10px] text-[#7f8ba3]"
                style={{ width: GUTTER_W }}
              >
                Velocity
              </div>
              <div
                ref={velocityRef}
                data-testid="piano-roll-velocity-lane"
                onPointerDown={handleVelocityPointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerEnd}
                onPointerCancel={handlePointerEnd}
                onLostPointerCapture={handleLostCapture}
                className="relative shrink-0 bg-[#0c0f16] border-t border-[#2a3348] cursor-ns-resize touch-none"
                style={{ width: gridW, height: VEL_H }}
              >
                {lineLayer}
                {playhead}
                {velocityStems.map(({ note, x }) => {
                  const y = velocityY(note.velocity);
                  const selected = selection.has(note.id);
                  const color = selected ? '#ffffff' : noteColor(note.velocity);
                  return (
                    <div
                      key={note.id}
                      data-testid="velocity-stem"
                      className={`absolute inset-y-0 pointer-events-none ${selected ? 'z-20' : 'z-[15]'}`}
                      style={{ left: x }}
                    >
                      <div
                        className="absolute w-[2px] -translate-x-1/2"
                        style={{ top: y, bottom: 0, background: color }}
                      />
                      <div
                        className="absolute w-2.5 h-2.5 rounded-full -translate-x-1/2 -translate-y-1/2 border border-black/60"
                        style={{ top: y, background: color }}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="font-mono text-[10px] text-[#55607a]">
        Draw: click to add, drag to move, drag the right edge to resize · Shift+click multi-select · right-click deletes ·
        Select: drag a box
      </div>
    </div>
  );
};
