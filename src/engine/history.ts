/**
 * Pure, immutable undo/redo stack.
 *
 * Every operation returns a new HistoryState; inputs are never mutated, so the
 * state can live directly in React state or a reducer.
 */
export interface HistoryState<T> {
  past: T[]; // oldest first; the last entry is the state an undo returns to
  present: T;
  future: T[]; // nearest first; the first entry is the state a redo returns to
  maxEntries: number; // cap on `past` length
}

export const DEFAULT_HISTORY_MAX_ENTRIES = 40;

function normalizeMaxEntries(maxEntries: number): number {
  if (!Number.isFinite(maxEntries)) return DEFAULT_HISTORY_MAX_ENTRIES;
  return Math.max(1, Math.floor(maxEntries));
}

export function createHistory<T>(initial: T, maxEntries = DEFAULT_HISTORY_MAX_ENTRIES): HistoryState<T> {
  return { past: [], present: initial, future: [], maxEntries: normalizeMaxEntries(maxEntries) };
}

/**
 * Records `next` as the new present. Clears the redo stack and drops the
 * oldest entries once `past` exceeds `maxEntries`. When `isEqual` reports the
 * new value matches the current present, the push is a no-op and the same
 * state object is returned.
 */
export function pushHistory<T>(
  state: HistoryState<T>,
  next: T,
  isEqual: (a: T, b: T) => boolean = Object.is
): HistoryState<T> {
  if (isEqual(state.present, next)) return state;
  const past = [...state.past, state.present];
  const overflow = past.length - state.maxEntries;
  return {
    past: overflow > 0 ? past.slice(overflow) : past,
    present: next,
    future: [],
    maxEntries: state.maxEntries,
  };
}

export function canUndo<T>(state: HistoryState<T>): boolean {
  return state.past.length > 0;
}

export function canRedo<T>(state: HistoryState<T>): boolean {
  return state.future.length > 0;
}

export function undoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (!canUndo(state)) return state;
  const previous = state.past[state.past.length - 1];
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
    maxEntries: state.maxEntries,
  };
}

export function redoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (!canRedo(state)) return state;
  const [next, ...rest] = state.future;
  return {
    past: [...state.past, state.present],
    present: next,
    future: rest,
    maxEntries: state.maxEntries,
  };
}

/** Drops all undo/redo entries but keeps the present value and the cap. */
export function clearHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.past.length === 0 && state.future.length === 0) return state;
  return { past: [], present: state.present, future: [], maxEntries: state.maxEntries };
}
