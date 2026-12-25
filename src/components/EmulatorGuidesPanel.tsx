import React from 'react';
import { Cpu, Download, ExternalLink, Radio, Wrench } from 'lucide-react';
import { EMULATOR_RESOURCES, type EmulatorResourceCard } from '../engine/fm1/fm1Catalog';

interface ResourceCardProps {
  card: EmulatorResourceCard;
}

const ResourceCard: React.FC<ResourceCardProps> = ({ card }) => (
  <article className="flex flex-col justify-between gap-2.5 rounded-lg border border-[#222836] bg-[#0e1118] p-3.5 transition-colors hover:border-[#38425a]">
    <div className="flex flex-col gap-1.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-sm font-bold leading-snug text-white">{card.title}</h4>
          <p className="font-mono text-[10px] text-sky-300/90">{card.subtitle}</p>
        </div>
        <span className="shrink-0 rounded bg-[#141824] px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wide text-amber-300">
          {card.tag}
        </span>
      </div>
      <p className="text-xs leading-relaxed text-[#96a2b8]">{card.description}</p>
    </div>

    <div className="flex flex-wrap items-center gap-1.5 pt-1">
      <a
        href={card.primaryUrl}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 rounded border border-sky-500/50 bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-100 hover:border-sky-400"
      >
        <span>{card.primaryLabel}</span>
        <ExternalLink className="h-3 w-3" />
      </a>
      {card.extraLinks?.map((link) => (
        <a
          key={link.url}
          href={link.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 rounded border border-[#2a3142] bg-[#141824] px-2 py-1 text-[10px] font-semibold text-[#cbd5e1] hover:border-amber-400/60 hover:text-amber-100"
        >
          <span>{link.label}</span>
          <ExternalLink className="h-2.5 w-2.5" />
        </a>
      ))}
    </div>
  </article>
);

export const ZynthianGuidePanel: React.FC = () => {
  const cards = EMULATOR_RESOURCES.filter((r) => r.category === 'zynthian');
  return (
    <div className="flex flex-col gap-3 pb-4">
      <section className="rounded-xl border border-[#252c3d] bg-[linear-gradient(180deg,#141a26_0%,#0c1018_100%)] p-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-300">
            <Cpu className="h-5 w-5" />
          </div>
          <div className="flex flex-col gap-1">
            <h2 className="font-display text-base font-bold text-white">
              Zynthian DIY Hardware Synth (Raspberry Pi)
            </h2>
            <p className="text-xs leading-relaxed text-[#96a2b8]">
              Open-source Linux real-time synth box running Dexed, Pianoteq, FluidSynth, Surge XT, and hundreds of LV2 instruments. Flash ZynthianOS on a Pi 3, 4, or 5 to test headless with just a microSD card and USB audio/MIDI before building a full box.
            </p>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="rounded-lg border border-[#1f2636] bg-[#0a0e15] p-2.5">
            <span className="font-mono text-[10px] font-bold text-emerald-300">1. Image SD Card</span>
            <p className="mt-1 text-[11px] text-[#96a2b8]">
              Download <span className="font-mono text-[#e2e8f0]">zynthianos-last-stable.zip</span> and flash directly with Raspberry Pi Imager.
            </p>
          </div>
          <div className="rounded-lg border border-[#1f2636] bg-[#0a0e15] p-2.5">
            <span className="font-mono text-[10px] font-bold text-emerald-300">2. Connect MIDI</span>
            <p className="mt-1 text-[11px] text-[#96a2b8]">
              Plug in your Akai MPK Mini IV and USB audio interface (or HDMI/headphone out for quick testing).
            </p>
          </div>
          <div className="rounded-lg border border-[#1f2636] bg-[#0a0e15] p-2.5">
            <span className="font-mono text-[10px] font-bold text-emerald-300">3. Upgrade Hardware</span>
            <p className="mt-1 text-[11px] text-[#96a2b8]">
              Add a HiFiBerry DAC+, rotary encoders, and touchscreen enclosure when ready for stage play.
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <a
            href="https://os.zynthian.org/zynthianos-last-stable.zip"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md border border-emerald-400/60 bg-emerald-500/20 px-3 py-1.5 text-xs font-bold text-emerald-100 hover:bg-emerald-500/30"
          >
            <Download className="h-3.5 w-3.5" />
            Download zynthianos-last-stable.zip
          </a>
          <a
            href="https://wiki.zynthian.org/index.php/No_Hardware_Build"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md border border-[#2a3142] bg-[#141824] px-3 py-1.5 text-xs font-semibold text-[#e2e8f0] hover:border-sky-400"
          >
            No-Hardware Build Guide
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {cards.map((card) => (
          <ResourceCard key={card.id} card={card} />
        ))}
      </div>
    </div>
  );
};

export interface FirmwareHubPanelProps {
  onOpenFm1: () => void;
  onOpenDx7: () => void;
}

export const FirmwareHubPanel: React.FC<FirmwareHubPanelProps> = ({ onOpenFm1, onOpenDx7 }) => {
  const fm1Cards = EMULATOR_RESOURCES.filter((r) => r.category === 'fm1');
  const dexedCards = EMULATOR_RESOURCES.filter((r) => r.category === 'dexed');

  return (
    <div className="flex flex-col gap-4 pb-4">
      {/* FM-1 Custom Firmwares & Web Flashers */}
      <section className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-amber-300" />
            <h3 className="font-mono text-[11px] font-bold uppercase tracking-wider text-white">
              M-VAVE FM-1 Custom Firmwares &amp; Flashers
            </h3>
          </div>
          <button
            type="button"
            onClick={onOpenFm1}
            className="rounded border border-amber-400/50 bg-amber-500/15 px-2.5 py-1 text-[10px] font-bold text-amber-200 hover:border-amber-400 cursor-pointer"
          >
            Run in FM-1 WASM →
          </button>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {fm1Cards.map((card) => (
            <ResourceCard key={card.id} card={card} />
          ))}
        </div>
      </section>

      {/* Free Software Emulators (Windows / FL Studio / Dexed) */}
      <section className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-teal-300" />
            <h3 className="font-mono text-[11px] font-bold uppercase tracking-wider text-white">
              Desktop / FL Studio Emulators (DX7 / Dexed)
            </h3>
          </div>
          <button
            type="button"
            onClick={onOpenDx7}
            className="rounded border border-teal-400/50 bg-teal-500/15 px-2.5 py-1 text-[10px] font-bold text-teal-200 hover:border-teal-400 cursor-pointer"
          >
            Play DX7 In-Browser →
          </button>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {dexedCards.map((card) => (
            <ResourceCard key={card.id} card={card} />
          ))}
        </div>
      </section>
    </div>
  );
};
