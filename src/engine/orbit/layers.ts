import { ARP_PATTERNS, generateArp, getArpPattern } from '../harmony/arpeggiator';
import { instrumentName, isMelodicInstrument } from '../harmony/instruments';
import { writeMidiFile } from '../harmony/midiFile';
import { EXTENSIONS, SCALE_LIST, type ChordExtension } from '../harmony/theory';
import type { InstrumentId, NoteEvent } from '../harmony/types';
import type { VoicingStyle } from '../harmony/voicing';
import { clamp, strikes, bodies, type Body, type OrbitPatch, type Strike } from './pattern';

export type Layer = {
  sound: InstrumentId | Body | 'Orbit';
  pattern: string;
  octave: number;
  level: number;
  pan: number;
  enabled: boolean;
};
export interface LabSetup {
  slots: Layer[];
  progression: { token: string; beats: number }[];
  bpm: number;
  keyRootPc: number;
  scaleId: string;
  extension: ChordExtension;
  voicingStyle: VoicingStyle;
  centerMidi: number;
  voiceLeading: boolean;
  arpPatternId: string;
  arpRate: number | null;
  arpOctaves: number | null;
  arpGate: number | null;
  arpDensity: number;
  arpRotate: number;
  swing: number;
  humanize: number;
  seed: number;
}
export function defaultLayers(): Layer[] {
  return [
    {sound: 'pad', pattern: 'hold', octave: 0, level: .45, pan: -.12, enabled: true},
    {sound: 'keys', pattern: 'lab', octave: 0, level: .62, pan: .12, enabled: true},
    {sound: 'Orbit', pattern: 'lab', octave: 0, level: .52, pan: 0, enabled: true},
    {sound: 'Bowl', pattern: 'orbit', octave: 1, level: .28, pan: .3, enabled: false},
  ];
}

export const layerPatterns = { lab: 'Lab arpeggio', hold: 'Held chords', orbit: 'Orbit rhythm' };
export const songPatterns = { songLead: 'Rebuilt lead', songBass: 'Rebuilt bass' };
export const modalSounds: readonly string[] = ['Orbit', ...bodies];

export function readLabSetup(input: unknown): LabSetup | undefined {
  if (!input || typeof input !== 'object') return;
  const r = input as Partial<LabSetup>;
  if (!Array.isArray(r.slots) || !Array.isArray(r.progression)) return;
  const num = (n: unknown, fallback: number, min: number, max: number) =>
    typeof n === 'number' && Number.isFinite(n) ? clamp(n, min, max) : fallback;
  const choice = <T,>(value: unknown, options: readonly T[], fallback: T) =>
    options.includes(value as T) ? value as T : fallback;
  const patterns = ARP_PATTERNS.map(a => a.id);
  const slots = defaultLayers().map((fallback, i): Layer => {
    const s = r.slots?.[i];
    if (!s) return fallback;
    return { sound: modalSounds.includes(s.sound) || isMelodicInstrument(s.sound) ? s.sound : fallback.sound,
      pattern: choice(s.pattern, [...Object.keys(layerPatterns), ...Object.keys(songPatterns), ...patterns], fallback.pattern),
      octave: Math.round(num(s.octave, 0, -2, 2)), level: num(s.level, fallback.level, 0, 1),
      pan: num(s.pan, 0, -1, 1), enabled: s.enabled === true };
  });
  return { slots, progression: r.progression.slice(0, 16).filter(c => c && typeof c.token === 'string')
    .map(c => ({ token: c.token.slice(0, 12), beats: choice(c.beats, [1, 2, 4, 8], 4) })),
    bpm: num(r.bpm, 90, 60, 180), keyRootPc: Math.round(num(r.keyRootPc, 0, 0, 11)),
    scaleId: choice(r.scaleId, SCALE_LIST.map(s => s.id), 'minor'),
    extension: choice(r.extension, EXTENSIONS.map(e => e.id), 'triad'),
    voicingStyle: choice<VoicingStyle>(r.voicingStyle, ['close','open','drop2','spread','rootless'], 'close'),
    centerMidi: Math.round(num(r.centerMidi, 60, 36, 96)), voiceLeading: r.voiceLeading !== false,
    arpPatternId: choice(r.arpPatternId, patterns, patterns[0]), arpRate: choice<number | null>(r.arpRate, [2,3,4,6,8], null),
    arpOctaves: choice<number | null>(r.arpOctaves, [1,2,3], null), arpGate: r.arpGate == null ? null : num(r.arpGate, .8, .05, 1),
    arpDensity: num(r.arpDensity, 1, .25, 1), arpRotate: Math.round(num(r.arpRotate, 0, 0, 15)),
    swing: num(r.swing, 0, 0, .5), humanize: num(r.humanize, 0, 0, 1), seed: Math.round(num(r.seed, 1234, 0, 0xffffffff)) };
}

export type Phrase = {
  voiced: number[][]; beats: number[]; bpm: number;
  lines?: Partial<Record<keyof typeof songPatterns, NoteEvent[]>>;
};
export type LayerTrack = Layer & { index: number; notes: NoteEvent[]; hits: Strike[] };
export type LayerScore = { beats: number; bpm: number; tracks: LayerTrack[] };
export const soundName = (s: Layer['sound']) => isMelodicInstrument(s) ? instrumentName(s) : s;

function nearest(midi: number, pitches: number[]) {
  return pitches.reduce((a, b) => Math.abs(midi - b) < Math.abs(midi - a) ? b : a);
}

// The same score drives live audio, capture and MIDI. Empty voicings represent rests.
export function buildLayers(p: OrbitPatch, setup: LabSetup, phrase: Phrase, solo = -1): LayerScore {
  const {voiced, beats, bpm} = phrase;
  let length = 0;
  const ends = beats.map(b => length += b);
  const tracks: LayerTrack[] = [];
  if (!length) return { beats: 0, bpm, tracks };
  const wires = p.strings.map((s, i) => s.enabled && s.level > 0 ? i : -1).filter(i => i >= 0);
  const orbit = strikes(p, 0, length).flatMap(h => {
    const i = ends.findIndex(end => h.beat < end);
    if (!voiced[i]?.length) return [];
    const midi = nearest(h.pitch, voiced[i]);
    return [{ midi, velocity: h.velocity, time: h.beat, duration: Math.min(ends[i] - h.beat, h.decay * bpm / 120), hit: h }];
  });
  setup.slots.forEach((layer, index) => {
    if (!layer.enabled || !layer.level || (solo >= 0 && solo !== index)) return;
    const linked = layer.pattern === 'lab';
    const source: (NoteEvent & {hit?: Strike})[] =
      layer.pattern === 'songLead' || layer.pattern === 'songBass' ? phrase.lines?.[layer.pattern] ?? [] :
      layer.pattern === 'orbit' ? orbit :
      layer.pattern === 'hold' ? voiced.flatMap((chord, i) => chord.map(midi => ({
        midi, time: i ? ends[i - 1] : 0, duration: beats[i], velocity: .7,
      }))) : generateArp(voiced, beats, getArpPattern(linked ? setup.arpPatternId : layer.pattern), {
        seed: setup.seed, swing: setup.swing, humanize: setup.humanize,
        ...(linked ? {rateOverride: setup.arpRate ?? undefined, gate: setup.arpGate ?? undefined,
          octavesOverride: setup.arpOctaves ?? undefined, density: setup.arpDensity, rotate: setup.arpRotate} : {}),
      });
    const notes: NoteEvent[] = [], hits: Strike[] = [];
    for (const n of source) {
      if (n.time < 0 || n.time >= length || n.duration <= 0) continue;
      const midi = clamp(n.midi + layer.octave * 12, 0, 127);
      if (modalSounds.includes(layer.sound)) {
        if (!wires.length) continue;
        const wire = n.hit?.wire ?? wires[notes.length % wires.length];
        const s = p.strings[wire];
        hits.push({ beat: n.time, wire, pick: n.hit?.pick ?? 0, pitch: midi,
          pan: clamp(layer.pan + (n.hit?.pan ?? s.pan), -1, 1),
          velocity: layer.level * n.velocity * (n.hit ? 1 : s.level),
          decay: n.hit?.decay ?? s.decay, attack: n.hit?.attack ?? p.picks[0].attack,
          body: layer.sound === 'Orbit' ? s.body : layer.sound as Body });
      }
      notes.push({midi, time: n.time, duration: Math.min(n.duration, length - n.time), velocity: n.velocity});
    }
    if (notes.length) tracks.push({...layer, index, notes, hits});
  });
  return { bpm, beats: length, tracks };
}

// General MIDI hints for DAWs. The pad render preserves the actual patch.
const programs: Record<string, number> = {
  keys: 4, pad: 89, pluck: 45, subBass: 38, bell: 14, stab: 81,
  Orbit: 11, String: 45, Bell: 14, Bowl: 11, Membrane: 115, Plate: 10,
};

export function layerMidi(score: LayerScore) {
  const ppq = 480;
  return writeMidiFile({ bpm: score.bpm, ppq, endTick: Math.round(score.beats * ppq),
    tracks: score.tracks.map(t => {
      const notes: NoteEvent[] = [];
      const previous = new Map<number, NoteEvent>();
      for (const n of t.notes) {
        const tick = Math.min(Math.round(n.time * ppq), Math.round(score.beats * ppq) - 1);
        const time = tick / ppq, prev = previous.get(n.midi);
        const velocity = n.velocity * t.level;
        if (prev?.time === time) {
          prev.velocity = Math.max(prev.velocity, velocity);
          continue;
        }
        if (prev) prev.duration = Math.min(prev.duration, time - prev.time);
        const note = {...n, time, velocity, duration: Math.min(score.beats - time, n.duration)};
        previous.set(n.midi, note);
        notes.push(note);
      }
      return {
        name: 'Layer ' + (t.index + 1) + ' - ' + soundName(t.sound), channel: t.index, program: programs[t.sound] ?? 0,
        controllers: [{tick: 0, controller: 10, value: Math.round((t.pan + 1) * 63.5)}], notes,
      };
    }) });
}

// Collect only onsets in [from,to). Starting a new pass never double-triggers beat one.
export function layerWindow(score: LayerScore, from: number, to: number) {
  const hits: Strike[] = [];
  const native: { track: LayerTrack; note: NoteEvent; beat: number }[] = [];
  if (score.beats > 0) {
    for (let cycle = Math.floor(from / score.beats); cycle * score.beats < to; cycle++) {
      const offset = cycle * score.beats;
      for (const track of score.tracks) {
        if (track.hits.length) {
          for (const h of track.hits) if (h.beat + offset >= from && h.beat + offset < to)
            hits.push({...h, beat: h.beat + offset});
        } else {
          for (const note of track.notes) if (note.time + offset >= from && note.time + offset < to)
            native.push({track, note, beat: note.time + offset});
        }
      }
    }
  }
  return {hits: hits.sort((a, b) => a.beat - b.beat), native};
}
