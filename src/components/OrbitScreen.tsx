import React, { useCallback, useEffect, useRef, useState } from 'react';
import { downloadMidi } from '../engine/harmony/midiFile';
import { orbitMidi } from '../engine/orbit/midi';
import {
  bodies, effects, lengths, makeOrbit, noteName, periods, pickTurn, presets, randomize,
  speeds, targets, wireTurn, wrap, type Curve, type OrbitPatch, type Pick, type Wire,
} from '../engine/orbit/pattern';
import { playOrbit } from '../engine/orbit/player';
import { renderLoop } from '../engine/orbit/sound';
import { ARP_PATTERNS, getArpPattern } from '../engine/harmony/arpeggiator';
import { INSTRUMENTS, MELODIC_INSTRUMENT_GROUPS } from '../engine/harmony/instruments';
import { buildLayers, layerMidi, layerPatterns, songPatterns, modalSounds, type LabSetup, type Layer, type Phrase } from '../engine/orbit/layers';
import { layerPlayback, renderLayers } from '../engine/orbit/layerAudio';
import { rebuildPhrase } from '../engine/orbit/rebuildLayers';
import type { TimelineSession } from '../engine/timeline/model';
import './orbit.css';

export interface LayerHost {
  openRebuild?: boolean;
  saved?: LabSetup;
  onSave: (setup: LabSetup) => void;
  session: TimelineSession | null;
  onAdd: (session: TimelineSession, bar: number, pcm: Float32Array[]) => void;
  stopRef: React.MutableRefObject<(() => void) | null>;
  onBounce: (audio: AudioBuffer, bars: number, label: string, pad: string, bpm: number) => void;
  patch: OrbitPatch;
  onChange: (patch: OrbitPatch) => void;
}

interface Props extends LayerHost {
  setup: LabSetup;
  phrase: Phrase;
  chordNames: string[];
  setSlots: (slots: Layer[]) => void;
  projectPlaying: boolean;
  playRef: React.Ref<HTMLButtonElement>;
  getBus: () => AudioNode | null;
  pads: { id: string; name: string }[];
  selectedPad: string;
  notify: (message: string, tone: 'error' | 'info' | 'success') => void;
}

const pct = (n: number) => Math.round(n * 100) + '%';
const degrees = (n: number) => Math.round(n * 360) + '°';
function Fader({ label, value, set, min = 0, max = 1, step = .01, format = pct }: {
  label: string; value: number; set: (v: number) => void; min?: number; max?: number;
  step?: number; format?: (n: number) => string;
}) {
  return <label className="orb-range">
    <span>{label}</span><output>{format(value)}</output>
    <input type="range" min={min} max={max} step={step} value={value} aria-label={label}
      aria-valuetext={format(value)} onChange={e => set(e.target.valueAsNumber)} />
  </label>;
}

function Slots({ label, items, index, select, toggle }: {
  label: string; items: { enabled: boolean }[]; index: number; select: (i: number) => void; toggle: () => void;
}) {
  return <>
    <div className="orb-row"><h3>{label} {index + 1}</h3>
      <button aria-pressed={items[index].enabled} aria-label={'Enable ' + label + ' ' + (index + 1)} onClick={toggle}>
        {items[index].enabled ? 'On' : 'Off'}</button>
    </div>
    <div className="orb-slots">{items.map((s, i) =>
      <button key={i} aria-pressed={i === index} data-on={s.enabled}
        aria-label={label + ' ' + (i + 1) + (s.enabled ? ', active' : ', muted')}
        onClick={() => select(i)}>{i + 1}</button>)}</div>
  </>;
}

const xy = (turn: number, radius: number) => ({
  x: 160 + Math.sin(turn * 2 * Math.PI) * radius,
  y: 160 - Math.cos(turn * 2 * Math.PI) * radius,
});

function Dial({ p, wire, pick, player, move, select, cycle }: {
  cycle: number;
  p: OrbitPatch; wire: number; pick: number; player: React.RefObject<ReturnType<typeof playOrbit> | null>;
  move: (i: number, position: number) => void; select: (i: number) => void;
}) {
  const [beat, setBeat] = useState(0);
  const drag = useRef<number | null>(null);
  useEffect(() => {
    let raf = 0, previous = 0;
    function draw(now: number) {
      if (now - previous > 32) {
        const elapsed = player.current?.beat() ?? 0;
        setBeat(cycle > 0 ? elapsed % cycle : elapsed);
        previous = now;
      }
      raf = requestAnimationFrame(draw);
    }
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [player, cycle]);
  return <div className="orb-dial">
    <svg viewBox="0 0 320 320" aria-label="Circular resonator. Drag a numbered string to change its timing."
      onPointerMove={e => {
        const i = drag.current, matrix = e.currentTarget.getScreenCTM();
        if (i === null || !matrix) return;
        const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
        const turn = Math.atan2(pt.x - 160, 160 - pt.y) / (2 * Math.PI);
        move(i, wrap(turn - (wireTurn(p, i, beat) - p.strings[i].position)));
      }}
      onPointerUp={() => { drag.current = null; }} onLostPointerCapture={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}>
      {[52, 76, 100, 123].map(r => <circle key={r} cx={160} cy={160} r={r} stroke="#303c50" fill="none" />)}
      {Array.from({length: 64}, (_, i) => {
        const a = xy(i / 64, 123), b = xy(i / 64, i % 4 ? 126 : 131);
        return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={i % 4 ? '#49566d' : '#95a2b8'} />;
      })}
      <g textAnchor="middle" fill="#9eacc4" fontSize="10">
        <text x="160" y="150" letterSpacing="2">BEAT</text>
        <text x="160" y="178" fill="white" fontSize="24">{1 + Math.floor(beat / 4)}.{1 + Math.floor(beat % 4)}</text>
      </g>
      {p.strings.map((s, i) => {
        if (!s.enabled) return null;
        const turn = wireTurn(p, i, beat), a = xy(turn, 50), b = xy(turn, 141);
        const lit = p.picks.some((k, j) => k.enabled && Math.abs(wrap(pickTurn(p, j, beat) - turn + .5) - .5) < .014);
        const color = lit && player.current ? 'white' : i === wire ? '#ffc166' : '#bc8147';
        return <g key={i} style={{cursor: 'grab'}} onPointerDown={e => {
          drag.current = i; select(i); e.currentTarget.setPointerCapture(e.pointerId);
        }}>
          <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={color} strokeWidth={i === wire ? 3 : 1.5} />
          <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth={18} />
          <circle cx={b.x} cy={b.y} r={13} fill={color} />
          <text x={b.x} y={b.y + 4} textAnchor="middle" fontSize="12" fill="#161310" fontWeight="bold">{i + 1}</text>
        </g>;
      })}
      {p.picks.map((k, i) => {
        if (!k.enabled) return null;
        const pt = xy(pickTurn(p, i, beat), 57 + i * 9);
        return <g key={i} pointerEvents="none">
          <circle cx={pt.x} cy={pt.y} r={i === pick ? 10 : 8} fill={i === pick ? '#6ae8df' : '#419eae'} stroke="#091321"/>
          <text x={pt.x} y={pt.y + 3.5} textAnchor="middle" fontSize="10" fill="#061416">{i + 1}</text>
        </g>;
      })}
    </svg>
    <p>Drag a gold string to shift its rhythm.</p>
  </div>;
}

export function OrbitScreen({ patch: p, onChange, getBus, stopRef, selectedPad, pads, onBounce, notify,
  setup, setSlots, phrase, chordNames, projectPlaying, playRef, session, onAdd, openRebuild }: Props) {
  const [solo, setSolo] = useState(-1);
  const [bar, setBar] = useState(1);
  const song = React.useMemo(() => rebuildPhrase(session, bar, p.bars), [session, bar, p.bars]);
  const [mode, setMode] = useState<'lab' | 'song' | 'free'>(() =>
    song && (openRebuild || setup.slots.some(s=>Object.hasOwn(songPatterns,s.pattern))) ? 'song' : 'lab');
  const useSong = mode === 'song' && song !== null;
  const layered = mode !== 'free';
  const current = mode === 'song' && song ? song : phrase;
  const bpm = current.bpm;
  const score = React.useMemo(() => buildLayers(p, setup, current, solo),
    [p, setup, current.voiced, current.beats, current.lines, bpm, solo]);
  const scoreRef = useRef(score);
  scoreRef.current = score;
  const editLayer = (index: number, patch: Partial<Layer>) => {
    if (patch.enabled === false && solo === index) setSolo(-1);
    setSlots(setup.slots.map((s, i) => index === i ? {...s, ...patch} : s));
  };
  const [wire, setWire] = useState(0), [pick, setPick] = useState(0), [curve, setCurve] = useState(0);
  const [running, setRunning] = useState(false), [busy, setBusy] = useState(false);
  const [pad, setPad] = useState(selectedPad), [undo, setUndo] = useState<OrbitPatch | null>(null);
  const latest = useRef(p), player = useRef<ReturnType<typeof playOrbit> | null>(null);
  const generation = useRef(0);
  latest.current = p;
  const stop = useCallback(() => {
    player.current?.stop();
    player.current = null;
    setRunning(false);
  }, []);
  useEffect(() => {
    stopRef.current = stop;
    return () => {
      generation.current++;
      player.current?.stop();
      player.current = null;
      stopRef.current = null;
    };
  }, [stopRef, stop]);
  useEffect(() => { stop(); }, [bpm, mode, bar, projectPlaying, stop, useSong]);
  useEffect(() => {
    if (mode === 'song' && !song) setMode('lab');
  }, [mode, song]);
  useEffect(() => { setPad(selectedPad); }, [selectedPad]);

  function play() {
    if (player.current) return stop();
    if (projectPlaying) return notify('Stop the timeline before previewing layers.', 'info');
    if (layered && !score.tracks.length) return notify('No notes in this section. Check chords and layer switches.', 'info');
    const bus = getBus();
    if (!bus) return notify('Audio unavailable. Enable audio first.', 'error');
    let failed = false;
    const next = playOrbit(bus, () => latest.current, bpm, () => {
      failed = true;
      stop();
      notify('Playback stopped. Check the audio output.', 'error');
    }, layered ? layerPlayback(() => scoreRef.current) : undefined);
    if (!failed) { player.current = next; setRunning(true); }
  }
  const target = pads.find(item => item.id === pad);
  async function bounce(toSong = false) {
    if (busy || projectPlaying) return;
    if (toSong && (!session || !useSong)) return;
    if (!toSong && (!target || !window.confirm('Replace ' + pad + ' · ' + target.name + ' with this ' + p.bars + '-bar loop?'))) return;
    const bus = getBus();
    if (!bus) return notify('Enable audio before bouncing.', 'error');
    stop();
    const job = ++generation.current;
    const cancelled = () => generation.current !== job;
    setBusy(true);
    try {
      const pcm = layered ? await renderLayers(p, score, cancelled, useSong) : await renderLoop(p, bpm, 44100, cancelled);
      if (cancelled()) return;
      if (!pcm) return notify('Silent section. Check chord timing, active layers and string levels.', 'info');
      if (toSong && session) return onAdd(session, bar, pcm);
      const audio = bus.context.createBuffer(2, pcm[0].length, 44100);
      pcm.forEach((ch, i) => audio.getChannelData(i).set(ch));
      onBounce(audio, p.bars, (layered ? 'Layers · ' : 'Orbit · ') + p.bars + ' bars', pad, bpm);
    } catch {
      if (!cancelled()) notify('Could not render this section. Try a shorter loop.', 'error');
    } finally {
      if (!cancelled()) setBusy(false);
    }
  }
  function replace(next: OrbitPatch) { setUndo(p); onChange(next); }
  const s = p.strings[wire], k = p.picks[pick], c = p.curves[curve];
  const editWire = (data: Partial<Wire>, index = wire) =>
    onChange({ ...p, strings: p.strings.map((v, i) => i === index ? {...v, ...data} : v) });
  const editPick = (data: Partial<Pick>) =>
    onChange({ ...p, picks: p.picks.map((v, i) => i === pick ? {...v, ...data} : v) });
  const editCurve = (data: Partial<Curve>) =>
    onChange({ ...p, curves: p.curves.map((v, i) => i === curve ? {...v, ...data} : v) });
  const isPick = ['Plucker phase', 'Attack', 'Strength'].includes(c.target);
  return <div className="orbit">
    <div className="orb-row orb-header">
      <div><h2>Instrument layers</h2><p>{bpm} BPM · {layered ? score.beats + ' beats' : 'Free tuning'}</p></div>
      <select aria-label="Note source" value={mode} disabled={busy}
        onChange={e => setMode(e.target.value as typeof mode)}>
        <option value="lab">Lab progression</option>
        {song && <option value="song">Rebuilt song</option>}
        <option value="free">Orbit only · free tuning</option>
      </select>
      {useSong && session && <label>Start bar <input type="number" min={1}
        max={Math.ceil(session.totalTicks / 1920)} value={bar} disabled={busy}
        className="w-20 bg-slate-900 rounded p-2"
        onChange={e => setBar(Math.max(1, Math.min(Math.ceil(session.totalTicks / 1920), Math.round(+e.target.value))))} /></label>}
      <button ref={playRef} className="orb-primary" disabled={busy || projectPlaying} onClick={play}>
        {running ? 'Stop' : layered ? 'Play layers' : 'Play orbit'}</button>
    </div>
    {layered && <div className="orb-panel">
      <div className="orb-row">
        <h3>{useSong ? 'Detected chords · bar ' + bar : chordNames.join('  →  ') || 'Add chords in Chords & patterns'}</h3>
        <span>Lab arp · {getArpPattern(setup.arpPatternId).name}</span>
      </div>
      {useSong && <p>The vocal stays on the timeline. Detected notes · {current.voiced.map(notes =>
        notes.length ? notes.map(noteName).join(' ') : 'rest').join(' → ')}</p>}
      {setup.slots.map((slot, i) => <div className="orb-layer" key={i}>
        <div className="orb-row">
          <strong>{i + 1}</strong>
          <button aria-label={'Enable layer ' + (i+1)} aria-pressed={slot.enabled}
            onClick={() => editLayer(i, {enabled: !slot.enabled})}>{slot.enabled ? 'On' : 'Off'}</button>
          <button aria-label={'Solo layer ' + (i+1)} aria-pressed={solo === i} disabled={!slot.enabled}
            onClick={() => setSolo(solo === i ? -1 : i)}>Solo</button>
        </div>
        <label>Instrument
          <select aria-label={'Layer ' + (i+1) + ' instrument'} value={slot.sound}
            onChange={e => editLayer(i, {sound: e.target.value as Layer['sound']})}>
            <optgroup label="Orbit resonators">
              {modalSounds.map(name => <option key={name} value={name}>{name === 'Orbit' ? 'Orbit Pluck' : 'Orbit · ' + name}</option>)}
            </optgroup>
            {MELODIC_INSTRUMENT_GROUPS.map(group => <optgroup label={group.label} key={group.group}>
              {INSTRUMENTS.filter(v => v.group === group.group).map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
            </optgroup>)}
          </select>
        </label>
        <label>Pattern
          <select aria-label={'Layer ' + (i+1) + ' pattern'} value={slot.pattern}
            onChange={e => editLayer(i, {pattern: e.target.value})}>
            {Object.entries(layerPatterns).map(([id, name]) => <option value={id} key={id}>{name}</option>)}
            {(Object.keys(songPatterns) as (keyof typeof songPatterns)[]).map(id =>
              (useSong && song?.lines?.[id] || slot.pattern===id) &&
              <option key={id} value={id} disabled={!useSong || !song?.lines?.[id]}>
                {songPatterns[id]}{!useSong?' · select Rebuilt song':!song?.lines?.[id]?.length?' · rest':''}
              </option>)}
            <optgroup label="Independent arpeggio">
              {ARP_PATTERNS.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </optgroup>
          </select>
        </label>
        <label>Octave
          <select aria-label={'Layer ' + (i+1) + ' octave'} value={slot.octave}
            onChange={e => editLayer(i, {octave: Number(e.target.value)})}>
            {[-2,-1,0,1,2].map(v => <option key={v} value={v}>{v > 0 ? '+' + v : v}</option>)}
          </select>
        </label>
        <Fader label="Level" value={slot.level} set={level => editLayer(i,{level})} />
        <Fader label="Pan" min={-1} value={slot.pan} set={pan => editLayer(i,{pan})} />
      </div>)}
      {useSong && <p>Rebuilt lead and bass follow the MIDI parts in this section. Select Orbit Pluck to play either line with the resonators.</p>}
      {!useSong && setup.slots.some(s=>s.enabled && Object.hasOwn(songPatterns,s.pattern)) &&
        <p role="status">Layers set to a rebuilt part are silent in Lab progression. Choose a Lab pattern or switch to Rebuilt song.</p>}
      <p>Choose Lab arpeggio on several layers to play the same notes together. Orbit rhythm follows the rotating pluckers and tunes each strike to the current chord.</p>
    </div>}
    <div className="orb-panel">
      <div className="orb-row"><h3>{useSong ? 'Capture from bar ' + bar : 'Capture from beat 1'}</h3>
        <select aria-label="Capture length" value={p.bars} disabled={busy} onChange={e => onChange({...p, bars: +e.target.value})}>
          {lengths.map(n => <option key={n} value={n}>{n} bar{n > 1 ? 's' : ''}</option>)}
        </select>
        <button onClick={() => {
          const bytes = layered ? (score.tracks.length ? layerMidi(score) : null) : orbitMidi(p, bpm);
          if (bytes) downloadMidi(bytes, (layered ? 'Layers-' : 'Orbit-') + bpm + 'bpm.mid');
          else notify('No notes to export.', 'info');
        }}>Export MIDI</button>
        <select aria-label="Destination pad" value={pad} disabled={busy} onChange={e => setPad(e.target.value)}>
          {pads.map(item => <option key={item.id} value={item.id}>{item.id} · {item.name}</option>)}
        </select>
        <button disabled={busy || projectPlaying || !target} onClick={() => void bounce()}>Bounce to pad</button>
        {useSong && <button className="orb-primary" disabled={busy || projectPlaying} onClick={() => void bounce(true)}>
          Add backing track</button>}
      </div>
      <p role="status">{busy ? 'Rendering…' : layered
        ? 'MIDI exports the full phrase by layer. Audio captures the selected bars. Solo applies to both.'
        : 'MIDI exports one track per string. Pad audio includes Orbit effects.'}</p>
    </div>
    <div className="orb-row orb-header">
      <div><h2>Orbit Pluck</h2><p>Resonators and effects for Orbit layers</p></div>
      <select aria-label="Load Orbit preset" value="" onChange={e => replace(makeOrbit(presets[Number(e.target.value)]))}>
        <option value="" disabled>Load preset</option>
        {presets.map((name, i) => <option key={name} value={i}>{name}</option>)}
      </select>
      <button onClick={() => replace(randomize(p, false))}>Tame</button>
      <button onClick={() => replace(randomize(p, true))}>Wild</button>
      <button disabled={!undo} onClick={() => undo && replace(undo)}>Recall previous</button>
    </div>
    <div className="orb-grid">
      <div className="orb-panel orb-picks">
        <Slots label="Plucker" items={p.picks} index={pick} select={setPick} toggle={() => editPick({enabled: !k.enabled})} />
        <label>Turns per bar <select value={k.speed} onChange={e => editPick({speed: +e.target.value})}>
          {speeds.map(v => <option key={v} value={v}>{Math.abs(v)} · {v < 0 ? 'Reverse' : 'Forward'}</option>)}
        </select></label>
        <Fader label="Start angle" value={k.phase} step={.001} format={degrees} set={phase => editPick({phase})} />
        <Fader label="Attack" value={k.attack} min={.001} max={.4} step={.001} format={v => Math.round(v * 1000) + ' ms'} set={attack => editPick({attack})} />
        <Fader label="Strength" value={k.strength} set={strength => editPick({strength})} />
        <p>Each turquoise dot strikes every active string it crosses. Select a number, then switch it on or off.</p>
      </div>
      <Dial cycle={layered ? score.beats : 0} p={p} wire={wire} pick={pick} select={setWire} player={player} move={(i, position) => editWire({position}, i)} />
      <div className="orb-panel">
        <Slots label="String" items={p.strings} index={wire} select={setWire} toggle={() => editWire({enabled: !s.enabled})} />
        <label>Resonator <select value={s.body} onChange={e => editWire({body: e.target.value as Wire['body']})}>
          {bodies.map(v => <option key={v}>{v}</option>)}
        </select></label>
        <Fader label="Pitch" value={s.pitch} min={24} max={96} step={1} format={noteName} set={pitch => editWire({pitch})} />
        <Fader label="Position" value={s.position} step={.001} format={degrees} set={position => editWire({position})} />
        <Fader label="Decay" value={s.decay} min={.1} max={8} format={v => v.toFixed(2) + ' s'} set={decay => editWire({decay})} />
        <Fader label="Pan" value={s.pan} min={-1} format={v => !v ? 'Center' : pct(Math.abs(v)) + (v < 0 ? ' L' : ' R')} set={pan => editWire({pan})} />
        <Fader label="Level" value={s.level} set={level => editWire({level})} />
      </div>
    </div>
    <div className="orb-bottom">
      <div className="orb-panel">
        <div className="orb-row"><h3>Modulation</h3>
          {p.curves.map((v, i) => <button key={i} aria-label={'Curve ' + (i + 1)} aria-pressed={curve === i}
            data-on={v.target !== 'Off'} onClick={() => setCurve(i)}>{i + 1}</button>)}
        </div>
        <div className="orb-row">
          <select aria-label="Curve destination" value={c.target} onChange={e => editCurve({target: e.target.value as Curve['target']})}>
            {targets.map(t => <option key={t}>{t}</option>)}
          </select>
          <select aria-label="Destination number" disabled={c.target === 'Off'} value={c.index} onChange={e => editCurve({index: +e.target.value})}>
            {p.strings.map((_, i) => <option key={i} value={i}>{isPick ? 'Plucker' : 'String'} {i + 1}</option>)}
          </select>
          <select aria-label="Curve length" value={c.beats} onChange={e => editCurve({beats: +e.target.value})}>
            {periods.map(v => <option key={v} value={v}>{v} beat{v > 1 ? 's' : ''}</option>)}
          </select>
        </div>
        <div className="orb-curve">
          <svg viewBox="0 0 800 100" preserveAspectRatio="none" aria-hidden="true">
            <polyline points={c.points.map((v, i) => (50 + i * 100) + ',' + (50 - v * 50)).join(' ')}
              fill="none" stroke="#61d8cd" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          </svg>
          {c.points.map((v, i) => <input key={i} aria-label={'Point ' + (i + 1)} type="range" min="-1" max="1" step=".01"
            value={v} onChange={e => editCurve({points: c.points.map((n, j) => i === j ? +e.target.value : n)})} />)}
        </div>
        <Fader label="Depth" value={c.depth} min={-1} set={depth => editCurve({depth})} />
      </div>
      <div className="orb-panel">
        <div className="orb-row"><h3>Effects · {p.rack.length}/10</h3>
          <button disabled={p.rack.length >= 10} onClick={() => onChange({...p, rack: [...p.rack, {kind: 'Echo', mix: .2}]})}>+ Add effect</button>
        </div>
        {p.rack.map((fx, i) => <div className="orb-fx" key={i}>
          <select aria-label={'Effect ' + (i + 1)} value={fx.kind} onChange={e =>
            onChange({...p, rack: p.rack.map((v, j) => i === j ? {...v, kind: e.target.value as typeof fx.kind} : v)})}>
            {effects.map(v => <option key={v}>{v}</option>)}
          </select>
          <Fader label="Mix" value={fx.mix} set={mix => onChange({...p, rack: p.rack.map((v, j) => i === j ? {...v, mix} : v)})} />
          <button aria-label={'Remove effect ' + (i + 1)} onClick={() => onChange({...p, rack: p.rack.filter((_, j) => i !== j)})}>×</button>
        </div>)}
      </div>
    </div>
  </div>;
}
