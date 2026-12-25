import React, { useState } from 'react';
import { Camera, Copy, Plus, Trash2, Volume2, X } from 'lucide-react';
import {
  addFamily,
  deleteSnapshot,
  editFamily,
  nextLetter,
  recallSnapshot,
  removeFamily,
  renameSnapshot,
  setEditTarget,
  setPlayTarget,
  type PolyBank,
} from '../engine/polyseq/bank';
import { keyLabel, targetStatus } from './polySeqFamilyUi';

const btnCls =
  'inline-flex items-center gap-1 px-2 py-1 rounded border border-[#222836] bg-[#141824] text-xs text-[#e8ecf4] hover:border-rose-500/60 hover:bg-[#1a2030] transition-colors disabled:opacity-40 disabled:cursor-not-allowed';
const panelCls = 'bg-[#0e1118] border border-[#222836] rounded-lg p-3 flex flex-col gap-2 min-w-0';
const headCls = 'text-[11px] uppercase tracking-wider text-[#8e9ab0] font-semibold';

export interface PolySeqFamilyBarProps {
  bank: PolyBank;
  onBankChange: (b: PolyBank) => void;
  onCapture?: () => void;
}

export function PolySeqFamilyBar({ bank, onBankChange, onCapture }: PolySeqFamilyBarProps) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const edit = editFamily(bank);
  const canAdd = nextLetter(bank) !== undefined;

  return (
    <section className={panelCls} aria-label="Pattern families" data-testid="polyseq-family-bar">
      <div className="flex flex-wrap items-center gap-2">
        <span className={headCls}>Families</span>
        <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Family tabs">
          {bank.families.map((f) => {
            const isEdit = f.id === bank.editId;
            const isPlay = f.id === bank.playId;
            return (
              <div
                key={f.id}
                className={`inline-flex items-stretch rounded border text-xs overflow-hidden ${
                  isEdit ? 'border-rose-500 bg-rose-500/10 text-rose-100' : 'border-[#222836] bg-[#141824] text-[#e8ecf4]'
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isEdit}
                  aria-label={`Edit family ${f.letter}`}
                  onClick={() => onBankChange(setEditTarget(bank, f.id))}
                  className="px-2 py-1 font-semibold hover:bg-[#1a2030]"
                >
                  {f.letter}
                </button>
                <button
                  type="button"
                  aria-label={`Play family ${f.letter}`}
                  aria-pressed={isPlay}
                  title={isPlay ? `Family ${f.letter} is playing` : `Play family ${f.letter}`}
                  onClick={() => onBankChange(setPlayTarget(bank, f.id))}
                  className={`px-1.5 py-1 border-l border-[#222836] ${
                    isPlay ? 'bg-emerald-500 text-black' : 'text-[#8e9ab0] hover:text-[#e8ecf4] hover:bg-[#1a2030]'
                  }`}
                >
                  <Volume2 size={12} />
                </button>
              </div>
            );
          })}
          {canAdd && (
            <button type="button" aria-label="Add family" onClick={() => onBankChange(addFamily(bank))} className={btnCls}>
              <Plus size={13} />
            </button>
          )}
        </div>
        <span className="text-[11px] text-[#8e9ab0]" aria-label={`Key of family ${edit.letter}`}>
          {edit.letter}: {keyLabel(edit.pattern)}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-[#e8ecf4]" aria-live="polite" data-testid="polyseq-family-status">
          {targetStatus(bank)}
        </span>
        <button type="button" aria-label="Play this family" disabled={edit.id === bank.playId} onClick={() => onBankChange(setPlayTarget(bank, edit.id))} className={btnCls}>
          Play this
        </button>
        <button type="button" aria-label="Edit playing family" disabled={edit.id === bank.playId} onClick={() => onBankChange(setEditTarget(bank, bank.playId))} className={btnCls}>
          Edit playing
        </button>
        <button type="button" aria-label="Duplicate family" disabled={!canAdd} onClick={() => onBankChange(addFamily(bank, edit.id))} className={btnCls}>
          <Copy size={13} /> Duplicate
        </button>
        <button type="button" aria-label="Delete family" disabled={bank.families.length <= 1} onClick={() => onBankChange(removeFamily(bank, edit.id))} className={btnCls}>
          <Trash2 size={13} /> Delete
        </button>
      </div>

      <div className="flex flex-col gap-1 border-t border-[#222836] pt-2">
        <div className="flex items-center gap-2">
          <span className={headCls}>Snapshots of {edit.letter}</span>
          <button type="button" aria-label="Capture snapshot" disabled={!onCapture} onClick={() => onCapture?.()} className={btnCls}>
            <Camera size={13} /> Snapshot
          </button>
        </div>
        {edit.snapshots.length === 0 && <p className="text-xs text-[#8e9ab0]">No snapshots yet.</p>}
        <ul className="flex flex-col gap-1" aria-label={`Snapshots of family ${edit.letter}`}>
          {edit.snapshots.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2 text-xs">
              {renaming === s.id ? (
                <input
                  autoFocus
                  defaultValue={s.name}
                  aria-label={`Rename snapshot ${s.name}`}
                  maxLength={40}
                  onBlur={(e) => {
                    onBankChange(renameSnapshot(bank, edit.id, s.id, e.target.value));
                    setRenaming(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') setRenaming(null);
                  }}
                  className="bg-[#0b0d12] border border-[#222836] rounded px-1.5 py-1 text-xs text-[#e8ecf4] focus:outline-none focus:border-rose-500 w-32"
                />
              ) : (
                <button
                  type="button"
                  aria-label={`Rename snapshot ${s.name}`}
                  title="Click to rename"
                  onClick={() => setRenaming(s.id)}
                  className="text-[#e8ecf4] hover:text-rose-300 min-w-[4rem] text-left"
                >
                  {s.name}
                </button>
              )}
              <span className="text-[#8e9ab0]">{s.lanes.length} {s.lanes.length === 1 ? 'lane' : 'lanes'}</span>
              <button type="button" aria-label={`Recall snapshot ${s.name}`} onClick={() => onBankChange(recallSnapshot(bank, edit.id, s.id))} className={btnCls}>
                Recall
              </button>
              <button
                type="button"
                aria-label={`Play snapshot ${s.name}`}
                onClick={() => onBankChange(setPlayTarget(recallSnapshot(bank, edit.id, s.id), edit.id))}
                className={btnCls}
              >
                Play
              </button>
              <button type="button" aria-label={`Delete snapshot ${s.name}`} onClick={() => onBankChange(deleteSnapshot(bank, edit.id, s.id))} className={btnCls}>
                <X size={13} />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
