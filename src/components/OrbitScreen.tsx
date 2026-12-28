import React, { useCallback, useEffect, useRef, useState } from 'react';
import { downloadMidi } from '../engine/harmony/midiFile';
import { orbitMidi } from '../engine/orbit/midi';
import {
  bodies, effects, lengths, makeOrbit, noteName, periods, pickTurn, presets, randomize,
  speeds, targets, wireTurn, wrap, type Curve, type OrbitPatch, type Pick, type Wire,
} from '../engine/orbit/pattern';
import { playOrbit } from '../engine/orbit/player';
import { renderLoop } from '../engine/orbit/sound';
import './orbit.css';

interface Props {
  patch: OrbitPatch;
  onChange: (patch: OrbitPatch) => void;
  bpm: number;
  getBus: () => AudioNode | null;
  stopRef: React.MutableRefObject<(() => void) | null>;
  pads: { id: string; name: string }[];
  selectedPad: string;
  onBounce: (audio: AudioBuffer, bars: number, label: string, pad: string, bpm: number) => void;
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

function Dial({ p, wire, pick, player, move, select }: {
  p: OrbitPatch; wire: number; pick: number; player: React.RefObject<ReturnType<typeof playOrbit> | null>;
  move: (i: number, position: number) => void; select: (i: number) => void;
}) {
  const [beat, setBeat] = useState(0);
  const drag = useRef<number | null>(null);
  useEffect(() => {
    let raf = 0, previous = 0;
    function draw(now: number) {
      if (now - previous > 32) {
        setBeat(player.current?.beat() ?? 0);
        previous = now;
      }
      raf = requestAnimationFrame(draw);
    }
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [player]);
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

export function OrbitScreen({ patch: p, onChange, bpm, getBus, stopRef, selectedPad, pads, onBounce, notify }: Props) {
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
  useEffect(() => { stop(); }, [bpm, stop]);
  useEffect(() => { setPad(selectedPad); }, [selectedPad]);

  function play() {
    if (player.current) return stop();
    const bus = getBus();
    if (!bus) return notify('Audio unavailable. Enable audio first.', 'error');
    let failed = false;
    const next = playOrbit(bus, () => latest.current, bpm, () => {
      failed = true;
      stop();
      notify('Orbit playback stopped. Check the audio output.', 'error');
    });
    if (!failed) { player.current = next; setRunning(true); }
  }
  const target = pads.find(item => item.id === pad);
  async function bounce() {
    if (!target || busy || !window.confirm('Replace ' + pad + ' · ' + target.name + ' with this ' + p.bars + '-bar loop?')) return;
    const bus = getBus();
    if (!bus) return notify('Enable audio before bouncing.', 'error');
    stop();
    const job = ++generation.current;
    const cancelled = () => generation.current !== job;
    setBusy(true);
    try {
      const pcm = await renderLoop(p, bpm, 44100, cancelled);
      if (cancelled()) return;
      if (!pcm) return notify('Silent loop. Enable a string and a plucker with audible levels.', 'info');
      const audio = bus.context.createBuffer(2, pcm[0].length, 44100);
      pcm.forEach((ch, i) => audio.getChannelData(i).set(ch));
      onBounce(audio, p.bars, 'Orbit · ' + p.bars + ' bars', pad, bpm);
    } catch {
      if (!cancelled()) notify('Orbit bounce failed. Try a shorter loop.', 'error');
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
      <div><h2>Orbit Pluck</h2><p>Modal synthesizer · {bpm} BPM · 4/4</p></div>
      <button className="orb-primary" disabled={busy} onClick={play}>{running ? 'Stop orbit' : 'Play orbit'}</button>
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
      <Dial p={p} wire={wire} pick={pick} select={setWire} player={player} move={(i, position) => editWire({position}, i)} />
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
        <hr />
        <div className="orb-row"><h3>Capture from beat 1</h3>
          <select aria-label="Capture length" value={p.bars} onChange={e => onChange({...p, bars: +e.target.value})}>
            {lengths.map(n => <option key={n} value={n}>{n} bar{n > 1 ? 's' : ''}</option>)}
          </select>
          <button onClick={() => {
            const bytes = orbitMidi(p, bpm);
            if (bytes) downloadMidi(bytes, 'Orbit-' + bpm + 'bpm-' + p.bars + 'bars.mid');
            else notify('No strikes in this range. Check levels and capture length.', 'info');
          }}>Export MIDI</button>
        </div>
        <div className="orb-row">
          <select aria-label="Destination pad" value={pad} disabled={busy} onChange={e => setPad(e.target.value)}>
            {pads.map(item => <option key={item.id} value={item.id}>{item.id} · {item.name}</option>)}
          </select>
          <button className="orb-primary" disabled={busy || !target} onClick={bounce}>{busy ? 'Rendering…' : 'Bounce to pad'}</button>
        </div>
        <p>Pad audio includes Orbit effects. MIDI keeps the notes and timing on separate string tracks.</p>
      </div>
    </div>
  </div>;
}
