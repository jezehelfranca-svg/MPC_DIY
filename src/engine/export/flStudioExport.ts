/**
 * PR 10 — Export Session for FL Studio (Type 1 Multitrack MIDI + Aligned WAV Stems + Manifest).
 *
 * - Type 1 MIDI @ 480 PPQ with Conductor track (tempo, 4/4, section markers 0xFF 0x06,
 *   shared End-of-Track tick) and separate named musical tracks (Chords, Arp, Bass, Drums, + overdubs).
 * - Aligned WAV Stems: one shared start frame (0), end frame, sample rate (44100 Hz), and tail policy
 *   so every exported stem + reference mix has identical sample frame counts.
 * - Text Session Manifest documenting BPM, sample rate, bars, ticks, tracks, FX routing,
 *   automation lanes, and FL Studio sound recreation notes.
 */
import {
  TICKS_PER_BAR,
  TICKS_PER_QUARTER,
  ticksToSeconds,
} from '../flow/model';
import {
  writeMidiFile,
  type MidiControllerSpec,
  type MidiFileSpec,
  type MidiPitchBendSpec,
  type MidiTrackSpec,
} from '../harmony/midiFile';
import {
  buildMeterBarGrid,
  expandClipNotesToGlobal,
  expandTempoMapForMidiExport,
  formatMeterPosition,
  formatTimeSignature,
  normalizeTempoMap,
  normalizeTimeSignatures,
  tickSpanToSecondsWithTempoMap,
  ticksToSecondsWithTempoMap,
  type TempoChangeEvent,
  type TimelineSession,
  type TimelineTrack,
} from '../timeline';
import { evaluateAutomationAtTick, type AutomationLane } from '../automation';
import type { PerformFxValues } from '../performFx';
import type { PadConfig } from '../sequencerLogic';
import type { SynthPatch } from '../patchDesigner';
import { encodeStereoPcmToWav, planTimelineTrackBounce } from '../wavExporter';
import { playNote } from '../harmony/instruments';
import type { DrumInstrumentId, InstrumentId } from '../harmony/types';

export const FL_EXPORT_SAMPLE_RATE = 44100;
export const FL_EXPORT_DEFAULT_TAIL_SEC = 1.25;

export function audibleTracksFor(session: TimelineSession) {
  const anySolo = session.tracks.some(track => track.solo);
  return session.tracks.filter(track => !track.muted && (!anySolo || track.solo));
}

function isAudioTrack(track: TimelineTrack) {
  return track.kind === 'audio' || track.instrument === 'audio';
}

export interface FullSongMidiExportResult {
  spec: MidiFileSpec;
  bytes: Uint8Array;
  filename: string;
  ppq: number;
  musicalTrackCount: number;
  totalTrackCount: number; // musical + conductor
  markerCount: number;
  tempoChangeCount: number;
  timeSignatureCount: number;
  totalTicks: number;
  totalBars: number;
  totalNotes: number;
}

export interface AlignedStemTiming {
  sampleRate: number;
  startFrame: number;
  musicalDurationSec: number;
  tailSec: number;
  totalDurationSec: number;
  totalFrames: number;
}

/**
 * Compute shared sample-exact frame geometry so every stem and reference mix
 * starts at sample 0 and ends at the exact same sample frame (honoring Tempo Map when present).
 */
export function computeAlignedStemTiming(
  totalTicks: number,
  bpm: number,
  sampleRate = FL_EXPORT_SAMPLE_RATE,
  tailSec = FL_EXPORT_DEFAULT_TAIL_SEC,
  tempoMap?: TempoChangeEvent[]
): AlignedStemTiming {
  const musicalDurationSec = Math.max(
    0.25,
    tempoMap && tempoMap.length > 0
      ? ticksToSecondsWithTempoMap(totalTicks, bpm, tempoMap)
      : ticksToSeconds(totalTicks, bpm)
  );
  const safeTail = Math.max(0, tailSec);
  const totalDurationSec = musicalDurationSec + safeTail;
  const totalFrames = Math.ceil(totalDurationSec * sampleRate);
  return {
    sampleRate,
    startFrame: 0,
    musicalDurationSec,
    tailSec: safeTail,
    totalDurationSec,
    totalFrames,
  };
}

/**
 * Build a full-song Type 1 MIDI file from a TimelineSession (constructed from a Flow Plan,
 * captured Take, or edited Multitrack Arrangement).
 */
export function buildFullSongMidiExport(params: {
  session: TimelineSession;
  projectName: string;
  sourceLabel: 'Plan' | 'Take' | 'Timeline';
}): FullSongMidiExportResult {
  const { session, projectName, sourceLabel } = params;
  const ppq = TICKS_PER_QUARTER; // 480
  const tracks: MidiTrackSpec[] = [];
  let totalNotes = 0;

  // Even an empty MIDI track emits a program change. Audio tracks and
  // muted alternate parts must not override an active instrument on import.
  for (const track of audibleTracksFor(session)) {
    if (isAudioTrack(track)) continue;
    const trackClips = session.clips.filter((c) => c.trackId === track.id && !c.muted);
    const notes: MidiTrackSpec['notes'] = [];
    const controllers: MidiControllerSpec[] = [];
    const pitchBends: MidiPitchBendSpec[] = [];

    for (const clip of trackClips) {
      for (const n of expandClipNotesToGlobal(clip)) {
        notes.push({
          midi: n.midi,
          time: n.startTick / ppq,
          duration: n.durationTicks / ppq,
          velocity: n.velocity,
        });
      }
      for (const cc of clip.controllers ?? []) {
        const absTick = clip.startTick + cc.tick;
        if (cc.kind === 'cc' && typeof cc.controller === 'number') {
          controllers.push({ tick: absTick, controller: cc.controller, value: cc.value });
        } else if (cc.kind === 'pitchBend') {
          pitchBends.push({ tick: absTick, value: cc.value });
        }
      }
    }

    totalNotes += notes.length;
    tracks.push({
      name: track.name,
      channel: track.midiChannel,
      program: track.midiProgram,
      notes,
      controllers: controllers.length > 0 ? controllers : undefined,
      pitchBends: pitchBends.length > 0 ? pitchBends : undefined,
    });
  }

  const markers = session.sectionMarkers.map((m) => ({
    tick: m.tick,
    text: m.name,
  }));

  const tempoChanges =
    session.tempoMap && session.tempoMap.length > 0
      ? expandTempoMapForMidiExport(session.bpm, session.tempoMap, session.totalTicks)
      : undefined;
  const normalizedTs = normalizeTimeSignatures(session.timeSignatures);
  const primaryTs: [number, number] = [normalizedTs[0].numerator, normalizedTs[0].denominator];
  const timeSignatureChanges =
    session.timeSignatures && session.timeSignatures.length > 0
      ? normalizedTs.map((ts) => ({
          tick: ts.tick,
          numerator: ts.numerator,
          denominator: ts.denominator,
        }))
      : undefined;

  const spec: MidiFileSpec = {
    bpm: session.bpm,
    ppq,
    timeSignature: primaryTs,
    tempoChanges,
    timeSignatureChanges,
    markers,
    endTick: session.totalTicks,
    tracks,
  };

  const bytes = writeMidiFile(spec);
  const slug = (projectName || 'mpc-session').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'mpc-session';
  const filename = `${slug}-${sourceLabel.toLowerCase()}-${Math.round(session.bpm)}bpm-multitrack.mid`;
  const barGrid = buildMeterBarGrid(session.totalTicks, session.timeSignatures);

  return {
    spec,
    bytes,
    filename,
    ppq,
    musicalTrackCount: tracks.length,
    totalTrackCount: tracks.length + 1, // + Conductor track
    markerCount: markers.length,
    tempoChangeCount: tempoChanges ? tempoChanges.length : 1,
    timeSignatureCount: timeSignatureChanges ? timeSignatureChanges.length : 1,
    totalTicks: session.totalTicks,
    totalBars:
      session.timeSignatures && session.timeSignatures.length > 0
        ? barGrid.length
        : Number((session.totalTicks / TICKS_PER_BAR).toFixed(2)),
    totalNotes,
  };
}

/**
 * Build a plain-text FL Studio session manifest describing timing, aligned stem frames,
 * tracks, MIDI channels, FX routing, automation, and sound recreation guidance.
 */
export function buildFlStudioManifest(params: {
  session: TimelineSession;
  projectName: string;
  sourceLabel: 'Plan' | 'Take' | 'Timeline';
  automationLanes?: AutomationLane[];
  performFx?: PerformFxValues;
  sampleRate?: number;
  tailSec?: number;
}): string {
  const { session, projectName, sourceLabel } = params;
  const timing = computeAlignedStemTiming(
    session.totalTicks,
    session.bpm,
    params.sampleRate ?? FL_EXPORT_SAMPLE_RATE,
    params.tailSec ?? FL_EXPORT_DEFAULT_TAIL_SEC,
    session.tempoMap
  );
  const tempoEvents = normalizeTempoMap(session.bpm, session.tempoMap);
  const tsEvents = normalizeTimeSignatures(session.timeSignatures);
  const barGrid = buildMeterBarGrid(session.totalTicks, session.timeSignatures);
  const totalBars =
    session.timeSignatures && session.timeSignatures.length > 0
      ? barGrid.length
      : Number((session.totalTicks / TICKS_PER_BAR).toFixed(2));
  const lanes = (params.automationLanes ?? []).filter((l) => l.enabled && l.points.length > 0);
  const tempoSummary =
    tempoEvents.length > 1
      ? `${tempoEvents[0].bpm} BPM (${tempoEvents.length} tempo points: ${tempoEvents.map((e) => `${e.bpm} BPM${e.curve === 'ramp' ? ' ↗' : ''} @ ${formatMeterPosition(e.tick, tsEvents).label}`).join(', ')})`
      : `${session.bpm} BPM`;
  const tsSummary =
    tsEvents.length > 1
      ? tsEvents.map((e) => `${formatTimeSignature(e)} @ Bar ${formatMeterPosition(e.tick, tsEvents).bar}`).join(' → ')
      : formatTimeSignature(tsEvents[0]);

  const active = audibleTracksFor(session);
  const midiCount = active.filter(t => !isAudioTrack(t)).length;
  const lines: string[] = [
    `MPC KEY STUDIO — FL STUDIO SESSION MANIFEST`,
    `============================================================`,
    `Project:          ${projectName}`,
    `Export Source:    ${sourceLabel} (${session.name})`,
    `Tempo:            ${tempoSummary}`,
    `Time Signature:   ${tsSummary}`,
    `MIDI Resolution:  ${TICKS_PER_QUARTER} PPQ`,
    `Bar Range:        Bar 1 -> Bar ${Number((totalBars + 1).toFixed(2))} (${totalBars} bars / ${session.totalTicks} ticks)`,
    `Sample Rate:      ${timing.sampleRate} Hz (16-bit Stereo PCM WAV)`,
    `Aligned Frames:   ${timing.totalFrames} frames (${timing.totalDurationSec.toFixed(3)}s = ${timing.musicalDurationSec.toFixed(3)}s music + ${timing.tailSec.toFixed(2)}s tail)`,
    ``,
    `SECTION MARKERS (${session.sectionMarkers.length})`,
    `------------------------------------------------------------`,
  ];

  for (const m of session.sectionMarkers) {
    const pos = formatMeterPosition(m.tick, tsEvents);
    lines.push(`  Bar ${String(pos.bar).padEnd(6)} | Tick ${String(m.tick).padEnd(7)} | ${m.name}`);
  }

  lines.push(``);
  lines.push(`TRACKS & MIDI ROUTING (${midiCount} MIDI + 1 Conductor, ${active.length} audio stems)`);
  lines.push(`------------------------------------------------------------`);
  for (const t of session.tracks) {
    const clipCount = session.clips.filter((c) => c.trackId === t.id).length;
    const gainPct = Math.round(t.gain * 100);
    const panStr = t.pan === 0 ? 'C' : t.pan < 0 ? `L${Math.round(Math.abs(t.pan) * 100)}` : `R${Math.round(t.pan * 100)}`;
    const status = [t.muted ? 'MUTED' : null, t.solo ? 'SOLO' : !t.muted && !active.includes(t) ? 'Excluded by solo' : null].filter(Boolean).join(', ') || 'Active';
    const routing = isAudioTrack(t) ? 'Audio only' : `MIDI Ch ${String(t.midiChannel + 1).padEnd(2)} | Prog ${String(t.midiProgram).padEnd(3)}`;
    lines.push(
      `  • ${t.name.padEnd(14)} | ${routing} | Inst: ${String(t.instrument).padEnd(12)} | Gain ${gainPct}% Pan ${panStr} | Rev ${Math.round(t.reverbSend * 100)}% Dly ${Math.round(t.delaySend * 100)}% | ${clipCount} clips [${status}]`
    );
  }

  lines.push(``);
  lines.push(`FX ROUTING & AUTOMATION`);
  lines.push(`------------------------------------------------------------`);
  if (params.performFx) {
    const activeFx = Object.entries(params.performFx)
      .filter(([, v]) => v > 0.001)
      .map(([k, v]) => `${k}=${Math.round(v * 100)}%`);
    lines.push(`  Perform FX: ${activeFx.length > 0 ? activeFx.join(', ') : 'Dry / Neutral (0%)'}`);
  }
  if (lanes.length > 0) {
    for (const lane of lanes) {
      lines.push(`  Automation: ${lane.label} (${lane.target}) — ${lane.points.length} tick-stamped points`);
    }
  } else {
    lines.push(`  Automation: None recorded`);
  }

  lines.push(``);
  lines.push(`FL STUDIO IMPORT & RECREATION NOTES`);
  lines.push(`------------------------------------------------------------`);
  lines.push(`  1. Set FL Studio project tempo to ${session.bpm} BPM before importing.`);
  lines.push(`  2. Drag the Type 1 .mid file onto the Channel Rack or Playlist to import ${midiCount} MIDI tracks and ${session.sectionMarkers.length} section markers.`);
  lines.push(`  3. Drag all WAV stems onto Playlist bar 1 — every stem shares identical frame length (${timing.totalFrames} samples) for zero-drift phase alignment.`);
  lines.push(`  4. Recreate custom MPC Synth/Sampler timbres in FL Studio using FLEX, Sytrus, or FPC on the MIDI tracks above if replacing stems with native instruments.`);

  return lines.join('\n') + '\n';
}

export interface RenderedStemItem {
  id: string;
  name: string;
  filename: string;
  blob: Blob;
  frameCount: number;
  durationSec: number;
  byteLength: number;
}

/**
 * Sequentially render sample-aligned WAV stems (one per audible track + Stereo Reference Mix)
 * using one shared start frame (0), end frame, and tail duration so every stem aligns
 * sample-for-sample in FL Studio without high peak memory pressure.
 */
export async function renderAlignedWavStems(params: {
  session: TimelineSession;
  projectName: string;
  sourceLabel: 'Plan' | 'Take' | 'Timeline';
  automationLanes?: AutomationLane[];
  masterVolume: number;
  patch: SynthPatch;
  findPadById?: (padId: string) => PadConfig;
  /** Loaded timeline audio or pending PCM when export precedes the first playback. */
  getAudioAssetBuffer?: (id: string) => AudioBuffer | { sampleRate: number; channels: Float32Array[] } | null;
  onProgress?: (label: string, completed: number, total: number) => void;
}): Promise<{ stems: RenderedStemItem[]; timing: AlignedStemTiming }> {
  if (typeof OfflineAudioContext === 'undefined') {
    throw new Error('Offline audio rendering is not supported in this browser.');
  }

  const { session, projectName, sourceLabel, masterVolume, automationLanes = [] } = params;
  const timing = computeAlignedStemTiming(
    session.totalTicks,
    session.bpm,
    FL_EXPORT_SAMPLE_RATE,
    FL_EXPORT_DEFAULT_TAIL_SEC,
    session.tempoMap
  );
  const slug = (projectName || 'mpc-session').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'mpc-session';
  const audibleTracks = audibleTracksFor(session);

  // Helper to render one or more tracks into an identical-length OfflineAudioContext
  const renderTrackGroup = async (
    id: string,
    name: string,
    tracksToRender: TimelineTrack[],
    stemSlug: string
  ): Promise<RenderedStemItem> => {
    const ctx = new OfflineAudioContext(2, timing.totalFrames, timing.sampleRate);
    const buffers = new Map<string, AudioBuffer>();
    const masterGain = ctx.createGain();
    masterGain.gain.value = Math.max(0.05, Math.min(1.2, masterVolume));
    masterGain.connect(ctx.destination);

    // Optional shared simple reverb/delay send bus for tracks with aux sends
    const delayNode = ctx.createDelay(1.0);
    delayNode.delayTime.value = Math.min(0.8, (60 / Math.max(40, session.bpm)) * 0.75);
    const delayFb = ctx.createGain();
    delayFb.gain.value = 0.28;
    delayNode.connect(delayFb);
    delayFb.connect(delayNode);
    delayNode.connect(masterGain);

    for (const track of tracksToRender) {
      const trackGain = ctx.createGain();
      const gainLane = automationLanes.find((l) => l.target === `track:${track.id}:gain` && l.enabled);
      if (gainLane && gainLane.points.length > 0) {
        const initVal = evaluateAutomationAtTick(gainLane, 0, track.gain);
        trackGain.gain.setValueAtTime(initVal, 0);
        for (const pt of gainLane.points) {
          const tSec = ticksToSecondsWithTempoMap(pt.tick, session.bpm, session.tempoMap);
          trackGain.gain.linearRampToValueAtTime(pt.value, tSec);
        }
      } else {
        trackGain.gain.setValueAtTime(track.gain, 0);
      }

      let trackOut: AudioNode = trackGain;
      if (typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.setValueAtTime(track.pan, 0);
        trackGain.connect(panner);
        trackOut = panner;
      }
      trackOut.connect(masterGain);

      if (track.delaySend > 0.01) {
        const sendGain = ctx.createGain();
        sendGain.gain.value = track.delaySend * 0.45;
        trackOut.connect(sendGain);
        sendGain.connect(delayNode);
      }

      if (track.kind === 'audio' || track.instrument === 'audio') {
        // Use the same takes, trims, comp regions and loop timing as a timeline bounce.
        for (const slice of planTimelineTrackBounce(session, track.id).audioSlices) {
          let buffer = buffers.get(slice.audioAssetId);
          if (!buffer) {
            const asset = params.getAudioAssetBuffer?.(slice.audioAssetId);
            if (!asset) throw new Error(`Missing audio for ${track.name}. Reload the project before exporting.`);
            if ('channels' in asset) {
              buffer = ctx.createBuffer(asset.channels.length, asset.channels[0].length, asset.sampleRate);
              asset.channels.forEach((samples, i) => buffer!.getChannelData(i).set(samples));
            } else {
              buffer = asset;
            }
            buffers.set(slice.audioAssetId, buffer);
          }
          const start = slice.startSec;
          const duration = Math.min(slice.durationSec, timing.musicalDurationSec - start,
            (buffer.duration - slice.offsetSec) / slice.playbackRate);
          if (duration <= 0) continue;
          const src = ctx.createBufferSource();
          src.buffer = buffer;
          src.playbackRate.value = slice.playbackRate;
          const envelope = ctx.createGain();
          const inSec = Math.min(slice.fadeInSec, duration * .45);
          const outSec = Math.min(slice.fadeOutSec, duration * .45);
          envelope.gain.setValueAtTime(0, start);
          envelope.gain.linearRampToValueAtTime(slice.gain, start + inSec);
          envelope.gain.setValueAtTime(slice.gain, start + duration - outSec);
          envelope.gain.linearRampToValueAtTime(0, start + duration);
          src.connect(envelope).connect(trackGain);
          src.start(start, slice.offsetSec);
          src.stop(start + duration);
        }
        continue;
      }
      const trackClips = session.clips.filter((c) => c.trackId === track.id && !c.muted);
      const isDrum = track.kind === 'drums' || track.kind === 'pads' || track.midiChannel === 9;
      const drumInst: DrumInstrumentId =
        typeof track.instrument === 'string' && track.instrument.startsWith('kit')
          ? (track.instrument as DrumInstrumentId)
          : 'kitMpc808';
      const melodicInst: InstrumentId =
        track.instrument === 'synth' || track.instrument === 'kit'
          ? track.kind === 'bass'
            ? 'subBass'
            : track.kind === 'arp'
              ? 'pluck'
              : 'pad'
          : track.instrument;

      for (const clip of trackClips) {
        for (const n of expandClipNotesToGlobal(clip)) {
          const startSec = ticksToSecondsWithTempoMap(n.startTick, session.bpm, session.tempoMap);
          const durSec = Math.max(
            0.04,
            tickSpanToSecondsWithTempoMap(n.startTick, n.startTick + n.durationTicks, session.bpm, session.tempoMap)
          );
          if (startSec >= timing.totalDurationSec - 0.02) continue;
          const instToUse: InstrumentId = isDrum ? drumInst : melodicInst;
          playNote(ctx, trackGain, instToUse, n.midi, startSec, durSec, n.velocity);
        }
      }
    }

    const rendered = await ctx.startRendering();
    const left = rendered.getChannelData(0);
    const right = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : left;
    const wavBytes = encodeStereoPcmToWav(left, right, rendered.sampleRate);
    const blob = new Blob([wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' });
    return {
      id,
      name,
      filename: `${slug}-${sourceLabel.toLowerCase()}-stem-${stemSlug}-${Math.round(session.bpm)}bpm.wav`,
      blob,
      frameCount: rendered.length,
      durationSec: Number((rendered.length / rendered.sampleRate).toFixed(3)),
      byteLength: wavBytes.byteLength,
    };
  };

  const stems: RenderedStemItem[] = [];
  const totalJobs = audibleTracks.length + 1;

  // Render each track stem sequentially to keep memory usage bounded
  for (let i = 0; i < audibleTracks.length; i++) {
    const trk = audibleTracks[i];
    params.onProgress?.(`Rendering stem: ${trk.name}`, i, totalJobs);
    const stemSlug = trk.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    stems.push(await renderTrackGroup(trk.id, trk.name, [trk], stemSlug));
  }

  // Render Stereo Reference Mix using identical frame bounds
  params.onProgress?.('Rendering Stereo Reference Mix', audibleTracks.length, totalJobs);
  stems.push(
    await renderTrackGroup('reference-mix', 'Reference Mix (Stereo)', audibleTracks, 'reference-mix')
  );
  params.onProgress?.('Done', totalJobs, totalJobs);

  return { stems, timing };
}
