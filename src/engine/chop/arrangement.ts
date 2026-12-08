export interface ArrangeSlot {
  id: string;
  sliceIndex: number | null; // null = rest
}
export type ArrangeLength = 8 | 16 | 32 | 64;

let idCounter = 0;
function newId(): string {
  idCounter += 1;
  return `arr-${Date.now().toString(36)}-${idCounter}`;
}

function makeSlot(sliceIndex: number | null): ArrangeSlot {
  return { id: newId(), sliceIndex };
}

export function createLinearArrangement(sliceCount: number, length: ArrangeLength): ArrangeSlot[] {
  return Array.from({ length }, (_, k) => makeSlot(sliceCount > 0 ? k % sliceCount : null));
}

export function resizeArrangement(slots: ArrangeSlot[], length: ArrangeLength): ArrangeSlot[] {
  const out = slots.slice(0, length).map((s) => ({ ...s }));
  while (out.length < length) out.push(makeSlot(null));
  return out;
}

export function moveSlot(slots: ArrangeSlot[], from: number, to: number): ArrangeSlot[] {
  const out = slots.map((s) => ({ ...s }));
  if (from < 0 || from >= out.length) return out;
  const target = Math.max(0, Math.min(out.length - 1, to));
  const [item] = out.splice(from, 1);
  out.splice(target, 0, item);
  return out;
}

export function insertSlotAt(slots: ArrangeSlot[], index: number, sliceIndex: number | null): ArrangeSlot[] {
  const out = slots.map((s) => ({ ...s }));
  const at = Math.max(0, Math.min(out.length, index));
  out.splice(at, 0, makeSlot(sliceIndex));
  if (out.length > slots.length) out.pop();
  return out;
}

export function duplicateSlot(slots: ArrangeSlot[], index: number): ArrangeSlot[] {
  if (index < 0 || index >= slots.length) return slots.map((s) => ({ ...s }));
  return insertSlotAt(slots, index + 1, slots[index].sliceIndex);
}

export function removeSlot(slots: ArrangeSlot[], index: number): ArrangeSlot[] {
  if (index < 0 || index >= slots.length) return slots.map((s) => ({ ...s }));
  const out = slots.filter((_, i) => i !== index).map((s) => ({ ...s }));
  out.push(makeSlot(null));
  return out;
}

export function setSlotSlice(slots: ArrangeSlot[], index: number, sliceIndex: number | null): ArrangeSlot[] {
  return slots.map((s, i) => (i === index ? { ...s, sliceIndex } : { ...s }));
}

export function clampArrangement(slots: ArrangeSlot[], sliceCount: number): ArrangeSlot[] {
  return slots.map((s) =>
    s.sliceIndex !== null && s.sliceIndex >= sliceCount ? { ...s, sliceIndex: null } : { ...s },
  );
}

export function shuffleArrangement(
  slots: ArrangeSlot[],
  sliceCount: number,
  rng: () => number = Math.random,
): ArrangeSlot[] {
  return slots.map((s) => {
    if (s.sliceIndex === null || sliceCount <= 0) return { ...s };
    const pick = Math.min(sliceCount - 1, Math.floor(rng() * sliceCount));
    return { ...s, sliceIndex: pick };
  });
}
