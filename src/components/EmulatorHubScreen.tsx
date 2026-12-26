import React from 'react';
import { ChevronDown, Cpu } from 'lucide-react';
import { EMULATOR_MENU_ITEMS, type EmulatorViewId } from '../engine/fm1/fm1Catalog';
import { Fm1EmuScreen } from './Fm1EmuScreen';
import { Dx7EmuScreen } from './Dx7EmuScreen';
import { FirmwareHubPanel, ZynthianGuidePanel } from './EmulatorGuidesPanel';

export interface EmulatorHubScreenProps {
  activeView: EmulatorViewId;
  onChangeView: (view: EmulatorViewId) => void;
  targetPadLabel: string;
  ensureAudioReady: () => boolean;
  onNotify: (text: string, tone?: 'info' | 'success' | 'error') => void;
  /** Saves the take to the selected pad; returns the saved (trimmed) duration in seconds, or undefined when nothing was saved. */
  onBounceToPad: (buffer: AudioBuffer, name: string) => number | undefined;
}

export const EmulatorHubScreen: React.FC<EmulatorHubScreenProps> = ({
  activeView,
  onChangeView,
  targetPadLabel,
  ensureAudioReady,
  onNotify,
  onBounceToPad,
}) => {
  const current = EMULATOR_MENU_ITEMS.find((item) => item.id === activeView) ?? EMULATOR_MENU_ITEMS[0];

  return (
    <div className="flex flex-col gap-3">
      {/* Persistent Emulator Selector Dropdown Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#252c3d] bg-[#0e1118] px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <Cpu className="h-4 w-4 text-amber-300 shrink-0" />
          <label htmlFor="emulator-switcher" className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#96a2b8] whitespace-nowrap">
            Emulator
          </label>
          <div className="relative">
            <select
              id="emulator-switcher"
              aria-label="Select Emulator"
              value={activeView}
              onChange={(e) => onChangeView(e.target.value as EmulatorViewId)}
              className="h-8 appearance-none rounded-md border border-amber-400/50 bg-[#141824] pl-2.5 pr-8 text-xs font-bold text-white hover:border-amber-400 focus:border-amber-400 focus:outline-none cursor-pointer"
            >
              {EMULATOR_MENU_ITEMS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label} — {item.badge}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-amber-300" />
          </div>
        </div>

        <span className="truncate font-mono text-[10px] text-[#7f8ba1]">
          {current.description}
        </span>
      </div>

      {activeView === 'fm1' && (
        <Fm1EmuScreen
          targetPadLabel={targetPadLabel}
          ensureAudioReady={ensureAudioReady}
          onNotify={onNotify}
          onBounceToPad={onBounceToPad}
        />
      )}

      {activeView === 'dx7' && (
        <Dx7EmuScreen
          targetPadLabel={targetPadLabel}
          ensureAudioReady={ensureAudioReady}
          onNotify={onNotify}
          onBounceToPad={onBounceToPad}
        />
      )}

      {activeView === 'zynthian' && <ZynthianGuidePanel />}

      {activeView === 'hub' && (
        <FirmwareHubPanel
          onOpenFm1={() => onChangeView('fm1')}
          onOpenDx7={() => onChangeView('dx7')}
        />
      )}
    </div>
  );
};

export default EmulatorHubScreen;
