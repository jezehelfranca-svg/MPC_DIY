import React, { memo, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Dices, Search, X } from 'lucide-react';
import {
  filterSoundDesigns,
  findSoundDesignByName,
  SOUND_DESIGN_CATALOG,
  SOUND_DESIGN_CATEGORIES,
  type SoundDesignCategory,
  type SoundDesignEntry,
} from '../engine/soundDesignCatalog';

interface SoundDesignDropdownProps {
  /** Currently active synth patch name (used to keep the dropdown synced). */
  activePatchName: string;
  /** Called with a catalog SoundDesignId (`sd:...`) whenever the user selects a sound. */
  onSelectSoundDesign: (soundId: string) => void;
  /** 'full' renders search + category + prev/next/random for Synth & AI; 'compact' fits inline on the Keybed across all tabs. */
  variant?: 'full' | 'compact';
  /** Accessible label for the main sound dropdown. */
  selectLabel?: string;
}

const CATEGORY_COUNTS: Record<SoundDesignCategory, number> = (() => {
  const counts: Record<SoundDesignCategory, number> = {
    keys: 0,
    bass: 0,
    lead: 0,
    pad: 0,
    pluck: 0,
    brass: 0,
    guitar: 0,
    bell: 0,
    perc: 0,
    synth: 0,
  };
  for (const entry of SOUND_DESIGN_CATALOG) {
    counts[entry.category] += 1;
  }
  return counts;
})();

const SoundDesignOptions = memo<{
  grouped: ReadonlyArray<{ label: string; items: readonly SoundDesignEntry[] }>;
}>(({ grouped }) => (
  <>
    {grouped.map((g) => (
      <optgroup key={g.label} label={`${g.label} (${g.items.length})`}>
        {g.items.map((item) => (
          <option key={item.id} value={item.id} title={item.description}>
            {item.name}
          </option>
        ))}
      </optgroup>
    ))}
  </>
));
SoundDesignOptions.displayName = 'SoundDesignOptions';

export const SoundDesignDropdown: React.FC<SoundDesignDropdownProps> = memo(
  ({ activePatchName, onSelectSoundDesign, variant = 'full', selectLabel }) => {
    const [category, setCategory] = useState<SoundDesignCategory | 'all'>('all');
    const [query, setQuery] = useState('');

    const activeEntry = useMemo(
      () => findSoundDesignByName(activePatchName),
      [activePatchName],
    );

    const filtered = useMemo(
      () => filterSoundDesigns(SOUND_DESIGN_CATALOG, category, query),
      [category, query],
    );

    const grouped = useMemo(() => {
      const byCat = new Map<SoundDesignCategory, SoundDesignEntry[]>();
      for (const item of filtered) {
        let list = byCat.get(item.category);
        if (!list) {
          list = [];
          byCat.set(item.category, list);
        }
        list.push(item);
      }
      return SOUND_DESIGN_CATEGORIES.map((cat) => ({
        label: cat.label,
        items: byCat.get(cat.id) ?? [],
      })).filter((g) => g.items.length > 0);
    }, [filtered]);

    const activeInFiltered = activeEntry
      ? filtered.some((item) => item.id === activeEntry.id)
      : false;
    const selectValue = activeEntry ? activeEntry.id : '__custom__';

    const handleStep = (delta: -1 | 1) => {
      if (filtered.length === 0) return;
      const idx = activeEntry ? filtered.findIndex((e) => e.id === activeEntry.id) : -1;
      const nextIdx =
        idx === -1
          ? delta > 0
            ? 0
            : filtered.length - 1
          : (idx + delta + filtered.length) % filtered.length;
      onSelectSoundDesign(filtered[nextIdx].id);
    };

    const handleRandom = () => {
      if (filtered.length === 0) return;
      const idx = Math.floor(Math.random() * filtered.length);
      onSelectSoundDesign(filtered[idx].id);
    };

    if (variant === 'compact') {
      return (
        <div
          data-testid="global-sound-design-bar"
          className="flex flex-wrap items-center gap-1.5 min-w-0"
        >
          <select
            aria-label="Global Sound Design Category"
            value={category}
            onChange={(e) => setCategory(e.target.value as SoundDesignCategory | 'all')}
            className="bg-[#0b0e15] border border-[#242b3c] rounded px-1.5 py-1 text-[11px] text-[#cbd4e6] focus:outline-none focus:border-amber-400 cursor-pointer"
          >
            <option value="all">All ({SOUND_DESIGN_CATALOG.length})</option>
            {SOUND_DESIGN_CATEGORIES.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.label} ({CATEGORY_COUNTS[cat.id]})
              </option>
            ))}
          </select>

          <select
            aria-label={selectLabel ?? 'Global Sound Design Preset'}
            data-testid="global-sound-design-select"
            value={selectValue}
            onChange={(e) => {
              if (e.target.value !== '__custom__') onSelectSoundDesign(e.target.value);
            }}
            className="bg-[#0b0e15] border border-amber-500/35 rounded px-2 py-1 text-xs text-amber-200 max-w-[210px] sm:max-w-[240px] truncate focus:outline-none focus:border-amber-400 cursor-pointer"
          >
            {!activeEntry && (
              <option value="__custom__">{activePatchName || 'Custom Patch'}</option>
            )}
            {activeEntry && !activeInFiltered && (
              <option value={activeEntry.id}>{activeEntry.name} (Active)</option>
            )}
            <SoundDesignOptions grouped={grouped} />
          </select>

          <button
            type="button"
            onClick={handleRandom}
            title="Random sound design"
            aria-label="Random global sound design"
            className="p-1.5 rounded bg-[#1b202e] hover:bg-[#252d40] border border-[#2d3548] text-[#cbd4e6] hover:text-amber-300 cursor-pointer shrink-0"
          >
            <Dices className="w-3.5 h-3.5" />
          </button>
        </div>
      );
    }

    return (
      <section
        aria-label="Sound Design Library"
        data-testid="sound-design-library"
        className="bg-[#0d1018] border border-[#1f2533] rounded-md p-2.5 flex flex-col gap-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-semibold text-[#f1f5f9]">Sound Design Library</span>
            <span
              data-testid="sound-design-count"
              className="font-mono text-[11px] text-[#8c97ad] tabular-nums"
            >
              {filtered.length === SOUND_DESIGN_CATALOG.length
                ? `${SOUND_DESIGN_CATALOG.length.toLocaleString()} sounds`
                : `${filtered.length.toLocaleString()} / ${SOUND_DESIGN_CATALOG.length.toLocaleString()}`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 flex-1 sm:flex-initial justify-end">
            <select
              aria-label="Sound Design Category"
              data-testid="sound-design-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as SoundDesignCategory | 'all')}
              className="bg-[#141924] border border-[#293145] rounded px-2 py-1 text-xs text-[#e2e8f0] focus:outline-none focus:border-amber-400 cursor-pointer"
            >
              <option value="all">All Categories ({SOUND_DESIGN_CATALOG.length})</option>
              {SOUND_DESIGN_CATEGORIES.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.label} ({CATEGORY_COUNTS[cat.id]})
                </option>
              ))}
            </select>

            <div className="relative flex-1 sm:w-48 min-w-[140px]">
              <Search className="w-3 h-3 text-[#6c7890] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                aria-label="Search sound designs"
                data-testid="sound-design-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search sound or genre..."
                className="w-full bg-[#090c12] border border-[#293145] rounded pl-6 pr-6 py-1 text-xs text-[#e2e8f0] placeholder-[#606c82] focus:outline-none focus:border-amber-400"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear sound design search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#7c88a0] hover:text-white cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <select
            aria-label={selectLabel ?? 'Sound Design Preset'}
            data-testid="sound-design-select"
            value={selectValue}
            onChange={(e) => {
              if (e.target.value !== '__custom__') onSelectSoundDesign(e.target.value);
            }}
            className="flex-1 min-w-0 bg-[#141924] border border-amber-500/35 rounded px-2.5 py-1.5 text-xs text-[#f1f5f9] focus:outline-none focus:border-amber-400 cursor-pointer"
          >
            {!activeEntry && (
              <option value="__custom__">{activePatchName || 'Custom Patch'}</option>
            )}
            {activeEntry && !activeInFiltered && (
              <option value={activeEntry.id}>{activeEntry.name} (Active)</option>
            )}
            {grouped.length === 0 ? (
              <option value="__empty__" disabled>
                No matching sound designs
              </option>
            ) : (
              <SoundDesignOptions grouped={grouped} />
            )}
          </select>

          <button
            type="button"
            onClick={() => handleStep(-1)}
            disabled={filtered.length === 0}
            aria-label="Previous sound design"
            title="Previous sound design"
            className="px-2 py-1.5 rounded bg-[#181e2b] hover:bg-[#232b3e] disabled:opacity-40 border border-[#2a3245] text-[#cbd4e6] cursor-pointer shrink-0"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => handleStep(1)}
            disabled={filtered.length === 0}
            aria-label="Next sound design"
            title="Next sound design"
            className="px-2 py-1.5 rounded bg-[#181e2b] hover:bg-[#232b3e] disabled:opacity-40 border border-[#2a3245] text-[#cbd4e6] cursor-pointer shrink-0"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleRandom}
            disabled={filtered.length === 0}
            aria-label="Random sound design"
            className="px-2.5 py-1.5 rounded bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-40 border border-amber-500/40 text-amber-200 text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Dices className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Random</span>
          </button>
        </div>
      </section>
    );
  },
);
SoundDesignDropdown.displayName = 'SoundDesignDropdown';
