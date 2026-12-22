import type { TimelineSession } from '../timeline/model';
import {
  ARRANGER_DRAFT_VERSION,
  QUARTET_ROLES,
  ROLE_SPECS,
  selectionLength,
  type ArrangerDraft,
  type ArrangerRole,
  type ArrangerSelection,
  type ValidationResult,
} from './types';

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function validateSelection(sel: ArrangerSelection | undefined | null): string[] {
  if (!sel) return ['Missing selection.'];
  const errors: string[] = [];
  if (!isInt(sel.startTick) || sel.startTick < 0) errors.push('Selection start must be a non-negative integer tick.');
  if (!isInt(sel.endTickExclusive)) errors.push('Selection end must be an integer tick.');
  if (errors.length === 0 && sel.endTickExclusive <= sel.startTick) errors.push('Selection end must be after its start.');
  return errors;
}

/**
 * Check a whole draft before anything touches the project. Every problem is
 * reported so one bad note can never slip through alongside good ones.
 */
export function validateDraft(draft: ArrangerDraft, session: TimelineSession | null): ValidationResult {
  const errors: string[] = [];
  if (!draft || typeof draft !== 'object') return { ok: false, errors: ['Draft is missing.'] };
  if (draft.version !== ARRANGER_DRAFT_VERSION) errors.push(`Unsupported draft version ${String(draft.version)}.`);

  const ctx = draft.context;
  if (!ctx) return { ok: false, errors: [...errors, 'Draft has no run context.'] };
  const selectionErrors = validateSelection(ctx.selection);
  errors.push(...selectionErrors);
  if (!isNum(ctx.bpm) || ctx.bpm <= 0) errors.push('Draft tempo must be a positive number.');

  if (session) {
    if (ctx.sessionId !== session.id) errors.push('Draft was made for a different timeline.');
    if (isNum(ctx.bpm) && ctx.bpm !== session.bpm) errors.push('Tempo changed since the draft was made.');
  } else if (ctx.sessionId !== null) {
    errors.push('Draft was made for a timeline that no longer exists.');
  }

  const requested = new Set<ArrangerRole>(ctx.requestedRoles ?? []);
  const locked = new Set<ArrangerRole>(ctx.lockedRoles ?? []);
  const len = selectionErrors.length === 0 ? selectionLength(ctx.selection) : 0;

  if (!Array.isArray(draft.parts) || draft.parts.length === 0) {
    errors.push('Draft has no parts.');
    return { ok: false, errors };
  }

  const seen = new Set<string>();
  for (const part of draft.parts) {
    const role = part?.role as ArrangerRole;
    if (!QUARTET_ROLES.includes(role)) {
      errors.push(`Unknown part "${String(role)}".`);
      continue;
    }
    const label = ROLE_SPECS[role].label;
    if (seen.has(role)) errors.push(`${label} appears more than once.`);
    seen.add(role);
    if (locked.has(role)) errors.push(`${label} is locked and cannot be changed.`);
    if (!requested.has(role)) errors.push(`${label} was not requested.`);
    if (!Array.isArray(part.notes)) {
      errors.push(`${label} has no note list.`);
      continue;
    }
    const minDur = part.constraints?.minDurationTicks;
    if (minDur !== undefined && (!isInt(minDur) || minDur <= 0)) errors.push(`${label} has an invalid minimum duration.`);

    const spec = ROLE_SPECS[role];
    part.notes.forEach((n, i) => {
      const where = `${label} note ${i + 1}`;
      if (!n || typeof n !== 'object') {
        errors.push(`${where} is not a note.`);
        return;
      }
      if (!isInt(n.midi) || n.midi < 0 || n.midi > 127) errors.push(`${where}: invalid pitch.`);
      else if (n.midi < spec.minMidi || n.midi > spec.maxMidi) errors.push(`${where}: pitch ${n.midi} is outside the ${label} range.`);
      if (!isInt(n.startTick) || n.startTick < 0) errors.push(`${where}: start must be a non-negative integer tick.`);
      if (!isInt(n.durationTicks) || n.durationTicks <= 0) errors.push(`${where}: duration must be a positive integer tick count.`);
      if (!isNum(n.velocity) || n.velocity <= 0 || n.velocity > 1) errors.push(`${where}: velocity must be in (0, 1].`);
      if (isInt(n.startTick) && isInt(n.durationTicks) && len > 0 && n.startTick + n.durationTicks > len) {
        errors.push(`${where}: ends outside the selected range.`);
      }
      if (isInt(minDur) && minDur > 0 && isInt(n.durationTicks) && n.durationTicks < minDur) {
        errors.push(`${where}: shorter than the ${minDur}-tick minimum.`);
      }
    });
  }

  return errors.length ? { ok: false, errors } : { ok: true };
}
