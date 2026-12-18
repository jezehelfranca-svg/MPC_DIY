import React from 'react';
import { Grid2X2, Keyboard, LayoutGrid, SlidersHorizontal } from 'lucide-react';
import {
  getScreenShortLabel,
  type MobileDeckTab,
} from '../engine/mobileLayout';

interface MobileBottomDockProps {
  activeDeck: MobileDeckTab;
  onSelectDeck: (deck: MobileDeckTab) => void;
  activeBank: string;
  baseOctave: number;
  activeScreen: string;
  isRecording: boolean;
  isPlaying: boolean;
}

export const MobileBottomDock: React.FC<MobileBottomDockProps> = ({
  activeDeck,
  onSelectDeck,
  activeBank,
  baseOctave,
  activeScreen,
  isRecording,
  isPlaying,
}) => {
  const screenShort = getScreenShortLabel(activeScreen);

  const tabs: Array<{
    id: MobileDeckTab;
    label: string;
    meta: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'pads',
      label: 'Pads',
      meta: `Bank ${activeBank}`,
      icon: <Grid2X2 className="w-5 h-5" />,
    },
    {
      id: 'keys',
      label: 'Keys',
      meta: `C${baseOctave}`,
      icon: <Keyboard className="w-5 h-5" />,
    },
    {
      id: 'screen',
      label: 'Studio',
      meta: screenShort,
      icon: <LayoutGrid className="w-5 h-5" />,
    },
    {
      id: 'fx',
      label: 'Q-Links',
      meta: 'FX / Mix',
      icon: <SlidersHorizontal className="w-5 h-5" />,
    },
  ];

  return (
    <nav
      aria-label="iPhone Studio Deck Navigation"
      data-testid="mobile-bottom-dock"
      className="lg:hidden fixed inset-x-0 bottom-0 z-40 bg-[#0d1018]/95 backdrop-blur-md border-t border-[#252c3d] safe-bottom safe-x shadow-[0_-8px_24px_rgba(0,0,0,0.45)]"
    >
      <div className="grid grid-cols-4 max-w-xl mx-auto">
        {tabs.map((tab) => {
          const active = activeDeck === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              data-testid={`mobile-dock-${tab.id}`}
              aria-current={active ? 'page' : undefined}
              onClick={() => onSelectDeck(tab.id)}
              className={`relative min-h-[56px] py-1.5 px-1 flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer select-none ${
                active
                  ? 'text-amber-400 bg-amber-500/[0.06]'
                  : 'text-[#8c97ad] active:bg-[#171d2c]'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 inset-x-3 h-[2.5px] rounded-b bg-amber-400"
                />
              )}
              <span className="relative flex items-center justify-center">
                {tab.icon}
                {tab.id === 'pads' && isRecording && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -right-1.5 w-2 h-2 rounded-full bg-rose-500 animate-pulse"
                  />
                )}
                {tab.id === 'screen' && isPlaying && !isRecording && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -right-1.5 w-2 h-2 rounded-full bg-emerald-400"
                  />
                )}
              </span>
              <span className="text-[11px] font-semibold leading-tight tracking-tight">
                {tab.label}
              </span>
              <span
                className={`font-mono text-[9px] leading-none ${
                  active ? 'text-amber-300/90' : 'text-[#68748a]'
                }`}
              >
                {tab.meta}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
