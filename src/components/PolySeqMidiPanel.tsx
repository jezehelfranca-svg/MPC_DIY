import { useState } from 'react';
import { ChevronDown, ChevronRight, Download, X } from 'lucide-react';
import { ccLabel } from '../engine/polyseq/midiMap';
import type { PolyBindings, PolyControl } from '../engine/polyseq/midiMap';
import { CYCLE_CHOICES, formatBeats, groupControls } from './polySeqMidiUi';

export interface PolySeqMidiProps {
  /** Download a .mid of the playing pattern, rendering `cycles` full polyrhythm cycles. */
  onExportMidi: (cycles: number) => void;
  /** Length in beats of one cycle. */
  cycleBeats: number;
  followClock: boolean;
  onFollowClockChange: (on: boolean) => void;
  clockStatus: string;
  /** MIDI out for lanes whose target is 'MIDI out'. */
  midiOut?: { ports: { id: string; name: string }[]; portId: string; onPortChange: (id: string) => void };
  controls: PolyControl[];
  bindings: PolyBindings;
  learnTarget: string | null;
  onLearn: (id: string | null) => void;
  onClearBinding: (id: string) => void;
  onClearAllBindings: () => void;
}

const selectCls =
  'bg-[#0b0d12] border border-[#222836] rounded px-1.5 py-1 text-xs text-[#e8ecf4] focus:outline-none focus:border-rose-500 min-w-0';
const btnCls =
  'inline-flex items-center gap-1 px-2 py-1 rounded border border-[#222836] bg-[#141824] text-xs text-[#e8ecf4] hover:border-rose-500/60 hover:bg-[#1a2030] transition-colors';
const panelCls = 'bg-[#0e1118] border border-[#222836] rounded-lg p-3 flex flex-col gap-2 min-w-0';
const labelCls = 'text-[11px] text-[#8e9ab0] flex items-center gap-1.5';
const headCls = 'text-[11px] uppercase tracking-wider text-[#8e9ab0] font-semibold';

export function PolySeqMidiPanel(p: PolySeqMidiProps) {
  const [open, setOpen] = useState(false);
  const [cycles, setCycles] = useState<number>(1);
  const groups = groupControls(p.controls);
  const anyBound = Object.keys(p.bindings).length > 0;
  return (
    <section className={panelCls} aria-label="MIDI" data-testid="polyseq-midi">
      <button
        type="button"
        aria-label={open ? 'Collapse MIDI' : 'Expand MIDI'}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 text-left"
      >
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <span className={headCls}>MIDI</span>
      </button>
      {open && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Export MIDI file">
            <label className={labelCls}>
              Cycles
              <select
                value={cycles}
                aria-label="Cycles to export"
                onChange={(e) => setCycles(Number(e.target.value))}
                className={selectCls}
              >
                {CYCLE_CHOICES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              aria-label="Export .mid"
              data-testid="polyseq-export-midi"
              onClick={() => p.onExportMidi(cycles)}
              className={btnCls}
            >
              <Download size={13} /> Export .mid
            </button>
            <span className="text-[11px] text-[#8e9ab0]" aria-label="Export length">
              {formatBeats(p.cycleBeats, cycles)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="External clock">
            <label className={labelCls}>
              <input
                type="checkbox"
                checked={p.followClock}
                aria-label="Follow external MIDI clock (tempo, start, stop)"
                onChange={(e) => p.onFollowClockChange(e.target.checked)}
              />
              Follow external MIDI clock (tempo, start, stop)
            </label>
            <span className="text-[11px] text-[#8e9ab0]" role="status" aria-label="Clock status">
              {p.clockStatus}
            </span>
          </div>

          {p.midiOut && (
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="MIDI output">
              <label className={labelCls}>
                MIDI out port
                <select
                  className={selectCls}
                  aria-label="MIDI out port"
                  value={p.midiOut.portId}
                  onChange={(e) => p.midiOut!.onPortChange(e.target.value)}
                >
                  <option value="">Off</option>
                  {p.midiOut.ports.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
              <span className="text-[11px] text-[#8e9ab0]">
                Lanes set to target "MIDI out" send notes and CC on their channel and stay silent inside the app.
              </span>
            </div>
          )}

          <div className="flex flex-col gap-2" role="group" aria-label="MIDI Learn">
            <span className={headCls}>MIDI Learn</span>
            {groups.map((g) => (
              <div key={g.id} className="flex flex-col gap-1" role="list" aria-label={`${g.title} controls`}>
                <span className="text-[10px] uppercase tracking-wider text-[#8e9ab0]">{g.title}</span>
                {g.controls.map((c) => {
                  const b = p.bindings[c.id];
                  const armed = p.learnTarget === c.id;
                  return (
                    <div
                      key={c.id}
                      role="listitem"
                      data-testid={`polyseq-midi-${c.id}`}
                      className={`flex flex-wrap items-center gap-2 rounded px-1.5 py-1 border ${
                        armed ? 'border-rose-500 bg-rose-500/10' : 'border-transparent'
                      }`}
                    >
                      <span className="text-xs text-[#e8ecf4] min-w-[10rem]">{c.label}</span>
                      <span
                        className="text-[10px] px-1 rounded border border-[#222836] text-[#8e9ab0]"
                        aria-label={`${c.label} is a ${c.kind}`}
                      >
                        {c.kind}
                      </span>
                      <button
                        type="button"
                        aria-label={armed ? `Cancel learning ${c.label}` : `Learn ${c.label}`}
                        aria-pressed={armed}
                        onClick={() => p.onLearn(armed ? null : c.id)}
                        className={`${btnCls} ${armed ? 'border-rose-500 bg-rose-500/20 text-rose-200' : ''}`}
                      >
                        {armed ? 'Move a knob... (cancel)' : 'Learn'}
                      </button>
                      <span className="text-[11px] text-[#8e9ab0]" aria-label={`${c.label} mapping`}>
                        {b ? ccLabel(b) : 'Not mapped'}
                      </span>
                      {b && (
                        <button
                          type="button"
                          aria-label={`Clear mapping for ${c.label}`}
                          onClick={() => p.onClearBinding(c.id)}
                          className={btnCls}
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
            <div>
              <button
                type="button"
                aria-label="Clear all MIDI mappings"
                disabled={!anyBound}
                onClick={p.onClearAllBindings}
                className={`${btnCls} ${anyBound ? '' : 'opacity-50 cursor-not-allowed'}`}
              >
                Clear all
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

export default PolySeqMidiPanel;
