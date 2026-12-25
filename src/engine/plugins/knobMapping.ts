/**
 * Pure K1–K8 (CC20–27) parameter mapping helpers for WAM and built-in FX slots.
 * No Web Audio or DOM dependencies so unit tests run directly in Node.
 */

export interface UnifiedParamDescriptor {
  id: string;
  label: string;
  min: number;
  max: number;
  defaultValue: number;
  step?: number;
  unit?: string;
  valueLabels?: readonly string[];
}

export interface WamParamInfoLike {
  label?: string;
  type?: string;
  minValue?: number;
  maxValue?: number;
  defaultValue?: number;
  discreteStep?: number;
  units?: string;
  choices?: readonly string[];
}

export const MAX_MAPPED_KNOBS = 8;

function prettyParamLabel(id: string): string {
  const spaced = id
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : id;
}

/**
 * Extracts up to `maxCount` (default 8) clean numeric knob descriptors from a WAM `getParameterInfo()` object.
 * Preserves insertion order so hardware knobs K1–K8 match the plugin's declared parameter order.
 */
export function buildWamParamDescriptors(
  info: Record<string, unknown> | null | undefined,
  maxCount = MAX_MAPPED_KNOBS,
): UnifiedParamDescriptor[] {
  if (!info || typeof info !== 'object') return [];
  const out: UnifiedParamDescriptor[] = [];
  for (const [id, raw] of Object.entries(info)) {
    if (out.length >= maxCount) break;
    if (!id || !raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const p = raw as WamParamInfoLike;
    const rawMin = typeof p.minValue === 'number' && Number.isFinite(p.minValue) ? p.minValue : 0;
    const rawMax = typeof p.maxValue === 'number' && Number.isFinite(p.maxValue) ? p.maxValue : 1;
    const min = Math.max(-1e6, rawMin);
    const max = Math.min(1e6, rawMax <= min ? min + 1 : rawMax);
    const rawDef = typeof p.defaultValue === 'number' && Number.isFinite(p.defaultValue) ? p.defaultValue : min;
    const defaultValue = Math.min(max, Math.max(min, rawDef));
    const choices = Array.isArray(p.choices) && p.choices.every((c) => typeof c === 'string') ? p.choices : undefined;
    const discreteStep =
      typeof p.discreteStep === 'number' && Number.isFinite(p.discreteStep) && p.discreteStep > 0
        ? p.discreteStep
        : choices
          ? 1
          : p.type === 'boolean'
            ? 1
            : undefined;
    const rawLabel = typeof p.label === 'string' && p.label.trim() ? p.label.trim() : prettyParamLabel(id);
    const label = rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1);
    out.push({
      id,
      label,
      min,
      max,
      defaultValue,
      ...(discreteStep ? { step: discreteStep } : {}),
      ...(typeof p.units === 'string' && p.units.trim() ? { unit: p.units.trim() } : {}),
      ...(choices ? { valueLabels: choices } : {}),
    });
  }
  return out;
}

/** Converts a normalized 0..1 knob position to the descriptor's range, snapped to `step` when present. */
export function scaleNormToParam(desc: UnifiedParamDescriptor, normalized0to1: number): number {
  const norm = Number.isFinite(normalized0to1) ? Math.min(1, Math.max(0, normalized0to1)) : 0;
  let value = desc.min + norm * (desc.max - desc.min);
  const step = desc.valueLabels ? 1 : desc.step;
  if (step && step > 0) value = desc.min + Math.round((value - desc.min) / step) * step;
  return Math.min(desc.max, Math.max(desc.min, Number(value.toFixed(6))));
}

/** Converts a live parameter value back to 0..1 for knob pickup / slider display. */
export function paramValueToNorm(desc: UnifiedParamDescriptor, value: number): number {
  const span = desc.max - desc.min;
  if (!(span > 0) || !Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, (value - desc.min) / span));
}

/** Maps hardware knob index `0..7` (K1–K8 = CC20–27) to the corresponding parameter descriptor and scaled value. */
export function mapKnobToParamList(
  descriptors: readonly UnifiedParamDescriptor[],
  knobIndex0to7: number,
  normalized0to1: number,
): { paramId: string; value: number; descriptor: UnifiedParamDescriptor } | null {
  if (!Number.isFinite(knobIndex0to7)) return null;
  const idx = Math.trunc(knobIndex0to7);
  if (idx < 0 || idx >= MAX_MAPPED_KNOBS || idx >= descriptors.length) return null;
  const descriptor = descriptors[idx];
  return {
    paramId: descriptor.id,
    value: scaleNormToParam(descriptor, normalized0to1),
    descriptor,
  };
}

export type SlotKnobTarget =
  | { kind: 'param'; paramId: string; value: number; descriptor: UnifiedParamDescriptor }
  | { kind: 'bypass'; bypass: boolean }
  | { kind: 'mix'; mix: number };

/**
 * Maps hardware knob index `0..7` (K1–K8 = CC20–27) for a focused plugin slot:
 * - Indices `0..descriptors.length-1` map directly to plugin parameters.
 * - When a plugin has fewer than 8 parameters:
 *   - K8 (index 7, highest spare knob) controls slot dry/wet Mix (`0..1`).
 *   - K7 (index 6, second-highest spare knob) toggles Bypass at `>= 0.5` when spare (`descriptors.length <= 6`).
 * - Any other spare knob or out-of-range index returns `null`.
 */
export function mapKnobToSlotTarget(
  descriptors: readonly UnifiedParamDescriptor[],
  knobIndex0to7: number,
  normalized0to1: number,
): SlotKnobTarget | null {
  if (!Number.isFinite(knobIndex0to7)) return null;
  const idx = Math.trunc(knobIndex0to7);
  if (idx < 0 || idx >= MAX_MAPPED_KNOBS) return null;
  const mapped = mapKnobToParamList(descriptors, idx, normalized0to1);
  if (mapped) return { kind: 'param', ...mapped };
  const norm = Number.isFinite(normalized0to1) ? Math.min(1, Math.max(0, normalized0to1)) : 0;
  if (idx === MAX_MAPPED_KNOBS - 1) return { kind: 'mix', mix: norm };
  if (idx === MAX_MAPPED_KNOBS - 2) return { kind: 'bypass', bypass: norm >= 0.5 };
  return null;
}

