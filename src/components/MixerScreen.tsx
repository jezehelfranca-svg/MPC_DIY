import React from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import type { PadBankId, PadConfig } from '../engine/sequencerLogic';

interface MixerScreenProps {
  activeBank: PadBankId;
  pads: PadConfig[];
  drumVolume: number;
  synthVolume: number;
  masterVolume: number;
  drumMuted: boolean;
  synthMuted: boolean;
  audioState: AudioContextState | 'uninitialized';
  htmlAudioFallback: boolean;
  onToggleHtmlAudioFallback: (enabled: boolean) => void;
  onTestSound: () => void;
  onDrumVolumeChange: (v: number) => void;
  onSynthVolumeChange: (v: number) => void;
  onMasterVolumeChange: (v: number) => void;
  onToggleDrumMute: () => void;
  onToggleSynthMute: () => void;
  onUpdatePad: (padId: string, patch: Partial<PadConfig>) => void;
}

export const MixerScreen: React.FC<MixerScreenProps> = ({
  activeBank,
  pads,
  drumVolume,
  synthVolume,
  masterVolume,
  drumMuted,
  synthMuted,
  audioState,
  htmlAudioFallback,
  onToggleHtmlAudioFallback,
  onTestSound,
  onDrumVolumeChange,
  onSynthVolumeChange,
  onMasterVolumeChange,
  onToggleDrumMute,
  onToggleSynthMute,
  onUpdatePad,
}) => {
  return (
    <div className="flex flex-col gap-3.5 h-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-sm font-semibold text-[#f1f5f9]">
            Channel &amp; Bus Mixer · Bank {activeBank}
          </h2>
          <p className="text-xs text-[#8894aa] mt-0.5">
            Balance drum program bus, keygroup synth engine, and audio output driver.
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex items-center bg-[#0b0e15] border border-[#222836] rounded p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => onToggleHtmlAudioFallback(false)}
              aria-pressed={!htmlAudioFallback}
              className={`px-2 py-1 rounded font-medium cursor-pointer ${
                !htmlAudioFallback ? 'bg-emerald-600 text-white font-semibold' : 'text-[#8e9ab0] hover:text-white'
              }`}
            >
              Web Audio ({audioState})
            </button>
            <button
              type="button"
              onClick={() => onToggleHtmlAudioFallback(true)}
              aria-pressed={htmlAudioFallback}
              className={`px-2 py-1 rounded font-medium cursor-pointer ${
                htmlAudioFallback ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-[#8e9ab0] hover:text-white'
              }`}
            >
              Mobile &lt;audio&gt;
            </button>
          </div>
          <button
            type="button"
            onClick={onTestSound}
            className="px-2.5 py-1.5 rounded bg-[#1c2231] hover:bg-[#262e42] border border-[#303a52] text-[11px] font-semibold text-[#e2e8f0] cursor-pointer"
          >
            Test Chime
          </button>
        </div>
      </div>

      {/* Main Output Buses */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="bg-[#0d1018] border border-[#202636] rounded-md p-3">
          <div className="flex items-center justify-between mb-2">
            <label htmlFor="mix-drums" className="text-xs font-semibold text-[#e2e8f0]">
              Sampler Bus
            </label>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-amber-300 tabular-nums">
                {Math.round(drumVolume * 100)}%
              </span>
              <button
                type="button"
                onClick={onToggleDrumMute}
                aria-label={drumMuted ? 'Unmute Sampler Bus' : 'Mute Sampler Bus'}
                className={`p-1 rounded cursor-pointer ${
                  drumMuted ? 'bg-rose-600 text-white' : 'bg-[#1a202d] text-[#9aa5ba] hover:text-white'
                }`}
              >
                {drumMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
          <input
            id="mix-drums"
            type="range"
            min={0}
            max={1.2}
            step={0.02}
            value={drumVolume}
            onChange={(e) => onDrumVolumeChange(Number(e.target.value))}
            className="studio-slider w-full"
          />
        </div>

        <div className="bg-[#0d1018] border border-[#202636] rounded-md p-3">
          <div className="flex items-center justify-between mb-2">
            <label htmlFor="mix-synth" className="text-xs font-semibold text-[#e2e8f0]">
              AI Synth Bus
            </label>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-amber-300 tabular-nums">
                {Math.round(synthVolume * 100)}%
              </span>
              <button
                type="button"
                onClick={onToggleSynthMute}
                aria-label={synthMuted ? 'Unmute AI Synth Bus' : 'Mute AI Synth Bus'}
                className={`p-1 rounded cursor-pointer ${
                  synthMuted ? 'bg-rose-600 text-white' : 'bg-[#1a202d] text-[#9aa5ba] hover:text-white'
                }`}
              >
                {synthMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
          <input
            id="mix-synth"
            type="range"
            min={0}
            max={1.2}
            step={0.02}
            value={synthVolume}
            onChange={(e) => onSynthVolumeChange(Number(e.target.value))}
            className="studio-slider w-full"
          />
        </div>

        <div className="bg-[#0d1018] border border-[#202636] rounded-md p-3">
          <div className="flex items-center justify-between mb-2">
            <label htmlFor="mix-master" className="text-xs font-semibold text-[#e2e8f0]">
              Master Out
            </label>
            <span className="font-mono text-xs text-emerald-400 tabular-nums">
              {Math.round(masterVolume * 100)}%
            </span>
          </div>
          <input
            id="mix-master"
            type="range"
            min={0}
            max={1.2}
            step={0.02}
            value={masterVolume}
            onChange={(e) => onMasterVolumeChange(Number(e.target.value))}
            className="studio-slider w-full"
          />
        </div>
      </div>

      {/* Bank Pads Strip Table */}
      <div className="flex-1 overflow-y-auto max-h-[240px] rounded-md border border-[#1f2533] bg-[#0a0d14] divide-y divide-[#171c28]">
        {pads.map((pad) => (
          <div key={pad.id} className="grid grid-cols-[64px_1fr_110px_54px] items-center gap-2 px-3 py-1.5 text-xs">
            <span className="font-mono text-[11px] text-[#8f9bb0]">{pad.id}</span>
            <span className="text-[#dce2ee] truncate">{pad.name}</span>
            <input
              type="range"
              aria-label={`${pad.id} ${pad.name} Level`}
              min={0.1}
              max={1.4}
              step={0.02}
              value={pad.gain}
              onChange={(e) => onUpdatePad(pad.id, { gain: Number(e.target.value) })}
              className="studio-slider w-full"
            />
            <button
              type="button"
              onClick={() => onUpdatePad(pad.id, { muted: !pad.muted })}
              className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                pad.muted
                  ? 'bg-rose-600 text-white'
                  : 'bg-[#1a202d] text-[#9aa5ba] hover:text-white'
              }`}
            >
              {pad.muted ? 'Muted' : 'Mute'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};
