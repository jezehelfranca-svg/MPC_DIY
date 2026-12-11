import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

interface ShortcutRow {
  keys: string[];
  action: string;
}

interface ShortcutSection {
  title: string;
  rows: ShortcutRow[];
}

const SECTIONS: ShortcutSection[] = [
  {
    title: '4×4 Pads (QWERTY focus: Pads)',
    rows: [
      { keys: ['1', '2', '3', '4'], action: 'Pads 13–16 (top row)' },
      { keys: ['Q', 'W', 'E', 'R'], action: 'Pads 9–12' },
      { keys: ['A', 'S', 'D', 'F'], action: 'Pads 5–8' },
      { keys: ['Z', 'X', 'C', 'V'], action: 'Pads 1–4 (bottom row)' },
      {
        keys: ['Tab', 'QWERTY Focus'],
        action: 'Tab to the QWERTY Focus toggle (or click it) to switch the keys between Pads and Piano',
      },
      { keys: ['A–;', 'W E T Y U O P'], action: 'Piano focus: white / black keys · Z / X octave down / up' },
    ],
  },
  {
    title: 'Transport & Editing',
    rows: [
      { keys: ['Space'], action: 'Play / Stop (also cancels a running count-in)' },
      { keys: ['Ctrl+Z'], action: 'Undo' },
      { keys: ['Ctrl+Shift+Z', 'Ctrl+Y'], action: 'Redo' },
      { keys: ['M'], action: 'Toggle PAD MUTE mode (tap pads to mute / unmute)' },
      {
        keys: ['Backspace (hold)', 'ERASE'],
        action: 'Hold-to-Erase: while playing, hit or hold a pad to erase its hits at the playhead',
      },
      { keys: ['Shift+Click'], action: 'With ERASE active: clear that pad’s whole track in the sequence' },
      { keys: ['?'], action: 'Show this shortcuts panel' },
      { keys: ['Esc'], action: 'Close dialogs / cancel a pending Pad COPY or SWAP' },
    ],
  },
  {
    title: 'Piano Roll & LoopCraft',
    rows: [
      { keys: ['Ctrl+B'], action: 'Duplicate the selected notes (or all notes) into the next bar' },
      { keys: ['↑', '↓'], action: 'Transpose the selected notes by a semitone' },
      { keys: ['Shift+↑', 'Shift+↓'], action: 'Transpose the selected notes by an octave' },
      { keys: ['Delete', 'Backspace'], action: 'Delete the selected notes' },
      { keys: ['Ctrl+A'], action: 'Select all notes (Esc clears the selection)' },
      {
        keys: ['L', 'Shift+L'],
        action: 'Switch Pattern ↔ Song playback (use Shift+L while QWERTY focus is Piano)',
      },
    ],
  },
  {
    title: 'Workspace Views',
    rows: [
      { keys: ['Alt+1', 'Alt+2', 'Alt+3', 'Alt+4'], action: 'Sampler · Chop Studio · Sequencer · Piano Roll' },
      { keys: ['Alt+5', 'Alt+6', 'Alt+7', 'Alt+8'], action: 'Synth & AI · Torus Matrix · Mixer · Harmony Lab' },
      { keys: ['F6', 'F7', 'F9'], action: 'Sequencer · Piano Roll · Mixer' },
    ],
  },
  {
    title: 'Classic MPC Workflows',
    rows: [
      {
        keys: ['Count-in'],
        action: 'Cycle OFF / 1 BAR / 2 BAR: a metronome pre-roll before Record or Overdub starts from stop',
      },
      {
        keys: ['COPY', 'SWAP', 'CLEAR'],
        action: 'Pad Utility: copy or swap the selected pad onto any pad (any bank), or reset it to factory',
      },
      { keys: ['16 Levels'], action: 'Spread the selected pad over 16 pads by tune, filter or velocity' },
      { keys: ['Note Repeat'], action: 'Hold a pad to retrigger it at the chosen note division' },
      {
        keys: ['Chop Studio', 'New Program'],
        action: 'Slice a sample, then build a drum program across pads/banks and optional sequencer tracks',
      },
      { keys: ['MIDI CC 20–27'], action: 'Perform FX strip macros from a hardware controller' },
      { keys: ['MIDI 36–51'], action: 'Hardware pads trigger the active bank’s pads 1–16' },
    ],
  },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') previouslyFocused.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-lg border border-[#2d3548] bg-[#131722] shadow-2xl"
      >
        <div className="sticky top-0 flex items-center justify-between gap-3 border-b border-[#232938] bg-[#131722] px-4 py-3">
          <h2 id={titleId} className="text-sm font-bold text-white">
            Keyboard Shortcuts & MPC Workflows
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts"
            className="w-7 h-7 rounded flex items-center justify-center text-[#c7d0e0] hover:bg-[#252c3d] hover:text-white cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-400"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <div className="flex flex-col gap-5 px-4 py-4">
          {SECTIONS.map((section) => (
            <section key={section.title} aria-label={section.title}>
              <h3 className="mb-2 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#7b869c]">
                {section.title}
              </h3>
              <dl className="flex flex-col divide-y divide-[#1d2230]">
                {section.rows.map((row) => (
                  <div key={row.action} className="flex flex-col gap-1 py-1.5 sm:flex-row sm:items-center sm:gap-4">
                    <dt className="flex flex-wrap items-center gap-1 sm:w-56 shrink-0">
                      {row.keys.map((k) => (
                        <kbd
                          key={k}
                          className="rounded border border-[#2d3548] bg-[#1c212e] px-1.5 py-0.5 font-mono text-[10px] text-[#dce2ee]"
                        >
                          {k}
                        </kbd>
                      ))}
                    </dt>
                    <dd className="text-xs text-[#b4bfd3]">{row.action}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};

export default ShortcutsModal;
