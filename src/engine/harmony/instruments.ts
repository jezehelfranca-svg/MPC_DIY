import type { InstrumentId } from './types';

export interface InstrumentInfo {
  id: InstrumentId;
  name: string;
  description: string;
}

export const INSTRUMENTS: InstrumentInfo[] = [
  { id: 'keys', name: 'Keys', description: 'Soft FM electric piano with a short tine attack.' },
  { id: 'pluck', name: 'Pluck', description: 'Bright filtered saw pluck with fast decay.' },
  { id: 'pad', name: 'Pad', description: 'Slow, detuned saw pad with a long release.' },
  { id: 'subBass', name: 'Sub Bass', description: 'Round, punchy sine bass with a touch of grit.' },
  { id: 'bell', name: 'Bell', description: 'Inharmonic FM bell with a long decay.' },
  { id: 'stab', name: 'Stab', description: 'Short detuned square/saw chord stab.' },
];

export interface Voice {
  stop(at?: number): void;
  endTime: number;
}

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

function osc(ctx: BaseAudioContext, type: OscillatorType, freq: number, detune = 0): OscillatorNode {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  o.detune.value = detune;
  return o;
}

function gain(ctx: BaseAudioContext, v: number): GainNode {
  const g = ctx.createGain();
  g.gain.value = v;
  return g;
}

export function playNote(
  ctx: BaseAudioContext,
  destination: AudioNode,
  instrument: InstrumentId,
  midi: number,
  when: number,
  durationSec: number,
  velocity: number,
): Voice {
  const vel = Math.max(0, Math.min(1, velocity));
  const dur = Math.max(0.02, durationSec);
  const f = mtof(midi);
  const amp = gain(ctx, 0);
  const nodes: AudioNode[] = [amp];
  const oscs: OscillatorNode[] = [];
  const track = <T extends AudioNode>(n: T): T => {
    nodes.push(n);
    return n;
  };
  const trackOsc = (o: OscillatorNode) => {
    oscs.push(o);
    nodes.push(o);
    return o;
  };

  let peak = 0.25 * vel;
  let attack = 0.004;
  let release = 0.25;
  /** Natural decay: amp falls to `sustain` fraction over `decayTime` after attack. */
  let sustain = 0.5;
  let decayTime = 0.6;

  switch (instrument) {
    case 'keys': {
      peak = 0.26 * vel;
      const car = trackOsc(osc(ctx, 'sine', f));
      const mod = trackOsc(osc(ctx, 'sine', f));
      const modGain = track(gain(ctx, 0));
      const idx = f * (1.2 + 2.2 * vel);
      modGain.gain.setValueAtTime(idx, when);
      modGain.gain.exponentialRampToValueAtTime(Math.max(1, idx * 0.12), when + 0.6);
      mod.connect(modGain).connect(car.frequency);
      const tine = trackOsc(osc(ctx, 'sine', f * 14));
      const tineGain = track(gain(ctx, 0));
      tineGain.gain.setValueAtTime(0.18 * vel, when);
      tineGain.gain.exponentialRampToValueAtTime(0.0005, when + 0.05);
      tine.connect(tineGain).connect(amp);
      car.connect(amp);
      attack = 0.004;
      sustain = 0.35;
      decayTime = 1.2;
      release = 0.3;
      break;
    }
    case 'pluck': {
      peak = 0.22 * vel;
      const lp = track(ctx.createBiquadFilter());
      lp.type = 'lowpass';
      lp.Q.value = 3;
      const top = Math.min(9000, f * 8 + 800);
      lp.frequency.setValueAtTime(top, when);
      lp.frequency.exponentialRampToValueAtTime(Math.max(200, f * 1.5), when + 0.18);
      const a = trackOsc(osc(ctx, 'sawtooth', f, -5));
      const b = trackOsc(osc(ctx, 'square', f, 5));
      const bg = track(gain(ctx, 0.5));
      a.connect(lp);
      b.connect(bg).connect(lp);
      lp.connect(amp);
      attack = 0.002;
      sustain = 0.0;
      decayTime = 0.35;
      release = 0.08;
      break;
    }
    case 'pad': {
      peak = 0.1 * vel;
      const lp = track(ctx.createBiquadFilter());
      lp.type = 'lowpass';
      lp.frequency.value = Math.min(3200, f * 4 + 500);
      lp.Q.value = 0.5;
      for (const d of [-9, 0, 9]) {
        trackOsc(osc(ctx, 'sawtooth', f, d)).connect(lp);
      }
      lp.connect(amp);
      attack = 0.4;
      sustain = 1;
      decayTime = 0.1;
      release = 1.2;
      break;
    }
    case 'subBass': {
      peak = 0.3 * vel;
      const sine = trackOsc(osc(ctx, 'sine', f));
      const tri = trackOsc(osc(ctx, 'triangle', f * 2));
      const ws = track(ctx.createWaveShaper());
      const curve = new Float32Array(257);
      for (let i = 0; i < curve.length; i++) {
        const x = (i / 256) * 2 - 1;
        curve[i] = Math.tanh(x * 2.5);
      }
      ws.curve = curve;
      const tg = track(gain(ctx, 0.22));
      const lp = track(ctx.createBiquadFilter());
      lp.type = 'lowpass';
      lp.frequency.value = 600;
      lp.Q.value = 0.7;
      sine.connect(lp);
      tri.connect(ws).connect(tg).connect(lp);
      lp.connect(amp);
      attack = 0.006;
      sustain = 0.7;
      decayTime = 0.25;
      release = 0.12;
      break;
    }
    case 'bell': {
      peak = 0.2 * vel;
      const car = trackOsc(osc(ctx, 'sine', f));
      const mod = trackOsc(osc(ctx, 'sine', f * 3.5));
      const mg = track(gain(ctx, 0));
      const idx = f * 2.2;
      mg.gain.setValueAtTime(idx, when);
      mg.gain.exponentialRampToValueAtTime(Math.max(1, idx * 0.05), when + 2.5);
      mod.connect(mg).connect(car.frequency);
      car.connect(amp);
      attack = 0.002;
      sustain = 0.0;
      decayTime = 2.8;
      release = 0.6;
      break;
    }
    case 'stab': {
      peak = 0.14 * vel;
      const bp = track(ctx.createBiquadFilter());
      bp.type = 'lowpass';
      bp.Q.value = 2;
      bp.frequency.setValueAtTime(Math.min(7000, f * 6 + 600), when);
      bp.frequency.exponentialRampToValueAtTime(Math.max(300, f * 2), when + 0.2);
      trackOsc(osc(ctx, 'square', f, -8)).connect(bp);
      trackOsc(osc(ctx, 'sawtooth', f, 8)).connect(bp);
      bp.connect(amp);
      attack = 0.003;
      sustain = 0.25;
      decayTime = 0.25;
      release = 0.1;
      break;
    }
  }

  // Amp envelope (all times relative to `when`)
  const g = amp.gain;
  const noteEnd = when + dur;
  const atkEnd = when + attack;
  g.setValueAtTime(0, when);
  g.linearRampToValueAtTime(peak, atkEnd);
  const susLevel = Math.max(0.0001, peak * sustain);
  const decayEnd = atkEnd + decayTime;
  const rampEnd = Math.min(decayEnd, Math.max(noteEnd, atkEnd));
  let levelAtEnd = peak;
  if (sustain < 1 && rampEnd > atkEnd) {
    levelAtEnd = Math.max(0.0001, peak * Math.pow(susLevel / peak, (rampEnd - atkEnd) / decayTime));
    g.exponentialRampToValueAtTime(levelAtEnd, rampEnd);
  }
  const relStart = Math.max(noteEnd, atkEnd);
  g.setValueAtTime(levelAtEnd, relStart);
  g.exponentialRampToValueAtTime(0.0001, relStart + release);

  let endTime = relStart + release + 0.02;
  amp.connect(destination);
  for (const o of oscs) {
    o.start(when);
    o.stop(endTime);
  }
  let stopped = false;
  const last = oscs[0];
  if (last) {
    last.onended = () => {
      for (const n of nodes) {
        try {
          n.disconnect();
        } catch {
          /* already disconnected */
        }
      }
    };
  }
  const voice: Voice = {
    endTime,
    stop(at?: number) {
      if (stopped) return;
      stopped = true;
      const t = Math.max(at ?? ctx.currentTime, when);
      const fade = 0.03;
      try {
        g.cancelScheduledValues(t);
        g.setTargetAtTime(0, t, fade / 3);
        for (const o of oscs) o.stop(t + fade);
      } catch {
        /* oscillator may already be stopped */
      }
      endTime = Math.min(endTime, t + fade);
      voice.endTime = endTime;
    },
  };
  return voice;
}
