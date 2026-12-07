import test from 'node:test';
import assert from 'node:assert/strict';
import {
  diatonicChords, colorChords, generateProgression, suggestNext, STYLES, resolveToken,
  voiceChord, voiceLead, voiceProgression, voiceMovement, bassNote, VOICING_STYLES,
  ARP_PATTERNS, generateArp, getArpPattern, generateBass, BASS_STYLES, diatonicChord, blendStyles,
} from './index';

test('C major diatonic sevenths and romans', () => {
  const c = diatonicChords(0, 'major', 'seventh');
  assert.deepEqual(c.map((x) => x.symbol), ['Cmaj7', 'Dm7', 'Em7', 'Fmaj7', 'G7', 'Am7', 'Bm7b5']);
  assert.deepEqual(c.slice(0, 6).map((x) => x.roman), ['I7', 'ii7', 'iii7', 'IV7', 'V7', 'vi7']);
  assert.ok(c[6].roman.startsWith('vii'));
});

test('A minor triads', () => {
  const c = diatonicChords(9, 'minor', 'triad');
  assert.deepEqual(c.map((x) => x.symbol), ['Am', 'Bdim', 'C', 'Dm', 'Em', 'F', 'G']);
  assert.equal(c[0].roman, 'i');
});

test('flat keys spell with flats', () => {
  assert.equal(diatonicChord(5, 'major', 3, 'triad').symbol, 'Bb');
  assert.equal(diatonicChord(2, 'minor', 5, 'triad').symbol, 'Bb');
});

test('color chords in C', () => {
  const cc = colorChords(0, 'major', 'triad');
  const by = (r: string) => cc.find((c) => c.roman === r)!;
  assert.equal(by('bVII').symbol, 'Bb');
  assert.equal(by('V/V').symbol, 'D7');
  assert.equal(by('V/vi').symbol, 'E7');
  assert.equal(by('iv').symbol, 'Fm');
  assert.equal(by('bII').symbol, 'Db');
  assert.equal(by('SubV').symbol, 'Db7');
  assert.equal(resolveToken('b7', 0, 'major', 'triad').symbol, 'Bb');
});

test('generateProgression is deterministic and sized', () => {
  for (const s of STYLES) {
    const a = generateProgression({ styleId: s.id, length: 8, seed: 42, keyRootPc: 0, scaleId: s.preferredScale });
    const b = generateProgression({ styleId: s.id, length: 8, seed: 42, keyRootPc: 0, scaleId: s.preferredScale });
    assert.deepEqual(a, b);
    assert.equal(a.tokens.length, 8);
    assert.equal(a.chords.length, 8);
    assert.equal(a.beats.length, 8);
    for (let i = 1; i < 8; i++) assert.notEqual(a.tokens[i], a.tokens[i - 1]);
  }
  const base = generateProgression({ styleId: 'pop', length: 4, seed: 1, keyRootPc: 0, scaleId: 'major' });
  let differs = false;
  for (let s = 2; s < 20; s++) {
    if (generateProgression({ styleId: 'pop', length: 4, seed: s, keyRootPc: 0, scaleId: 'major' }).tokens.join() !== base.tokens.join()) differs = true;
  }
  assert.ok(differs);
  const fused = generateProgression({ styleId: 'pop', length: 4, seed: 3, keyRootPc: 0, scaleId: 'major', fusionStyleId: 'jazz', fusionMix: 0.5 });
  assert.equal(fused.chords.length, 4);
});

test('suggestNext', () => {
  for (const s of STYLES) {
    for (const hist of [[], ['1'], ['5', '1'], ['zzz']]) {
      const r = suggestNext(hist, s.id);
      assert.ok(r.length > 0 && r.length <= 5);
      const sum = r.reduce((a, x) => a + x.weight, 0);
      assert.ok(sum <= 1 + 1e-9);
      for (let i = 1; i < r.length; i++) assert.ok(r[i - 1].weight >= r[i].weight);
    }
  }
  const f = suggestNext(['2'], 'jazz', { fusionStyleId: 'pop', fusionMix: 0.3 });
  assert.ok(f.length <= 5 && f.reduce((a, x) => a + x.weight, 0) <= 1 + 1e-9);
  const bl = blendStyles('pop', 'jazz', 0.5);
  assert.ok(Math.abs(Object.values(bl['1']).reduce((a, b) => a + b, 0) - 1) < 1e-9);
});

test('voicing range and voice leading', () => {
  const prog = ['2', '5', '1'].map((t) => resolveToken(t, 0, 'major', 'seventh'));
  for (const st of VOICING_STYLES) {
    for (const ch of diatonicChords(11, 'major', 'ninth').concat(prog)) {
      const v = voiceChord(ch, st.id, 60);
      assert.ok(v.length >= 2);
      for (const n of v) assert.ok(n >= 36 && n <= 96, `${st.id} ${ch.symbol} ${n}`);
      assert.deepEqual([...v].sort((a, b) => a - b), v);
    }
    const plain = prog.map((c) => voiceChord(c, st.id, 60));
    const led = voiceProgression(prog, st.id, 60, true);
    let mp = 0, ml = 0;
    for (let i = 1; i < prog.length; i++) {
      mp += voiceMovement(plain[i - 1], plain[i]);
      ml += voiceMovement(led[i - 1], led[i]);
    }
    assert.ok(ml <= mp, `${st.id} led ${ml} > plain ${mp}`);
    assert.deepEqual(voiceLead(null, prog[0], st.id, 60), plain[0]);
    for (const v of led) for (const n of v) assert.ok(n >= 36 && n <= 96);
  }
  assert.equal(bassNote(prog[1], 36) >= 36 && bassNote(prog[1], 36) <= 47, true);
});

test('arp patterns', () => {
  assert.ok(ARP_PATTERNS.length >= 22);
  assert.equal(new Set(ARP_PATTERNS.map((p) => p.id)).size, ARP_PATTERNS.length);
  const chords = [[48, 55, 60, 64, 71], [50, 57, 62, 65, 72]];
  const beats = [4, 4];
  for (const p of ARP_PATTERNS) {
    assert.equal(getArpPattern(p.id).id, p.id);
    for (const opts of [{ seed: 1 }, { seed: 2, swing: 0.3, humanize: 1 }]) {
      const notes = generateArp(chords, beats, p, opts);
      assert.ok(notes.length > 0, p.id);
      for (const n of notes) {
        assert.ok(n.duration > 0, p.id);
        assert.ok(n.velocity > 0 && n.velocity <= 1, p.id);
        assert.ok(n.time >= 0 && n.time + n.duration <= 8 + 1e-9, `${p.id} ${n.time} ${n.duration}`);
        const ci = n.time < 4 ? 0 : 1;
        assert.ok(n.time >= ci * 4 - 1e-9 && n.time + n.duration <= ci * 4 + 4 + 1e-9, `${p.id} crosses chord`);
      }
    }
    assert.deepEqual(generateArp(chords, beats, p, { seed: 5, humanize: 0.5 }), generateArp(chords, beats, p, { seed: 5, humanize: 0.5 }));
  }
  assert.ok(generateArp(chords, beats, ARP_PATTERNS[0], { seed: 1, rateOverride: 8, gate: 0.5 }).length > 0);
});

test('bass', () => {
  for (const s of STYLES) {
    const p = generateProgression({ styleId: s.id, length: 8, seed: 9, keyRootPc: 11, scaleId: s.preferredScale });
    for (const b of BASS_STYLES) {
      const notes = generateBass(p.chords, p.beats, b.id, { seed: 3 });
      assert.ok(notes.length > 0);
      for (const n of notes) {
        assert.ok(n.midi >= 28 && n.midi <= 52, `${b.id} ${n.midi}`);
        assert.ok(n.duration > 0 && n.velocity > 0 && n.velocity <= 1);
      }
    }
  }
});

test('ninth chords never stack a harsh diatonic flat-9 on the root', async () => {
  const { diatonicChords } = await import('./theory');
  for (const scaleId of ['major', 'minor', 'dorian', 'phrygian', 'harmonicMinor']) {
    for (const ext of ['ninth', 'eleventh', 'add9'] as const) {
      for (const c of diatonicChords(0, scaleId, ext)) {
        assert.ok(!c.intervals.includes(13), `${scaleId} ${ext} ${c.symbol}`);
      }
    }
  }
  const minor9 = diatonicChords(0, 'minor', 'ninth').map((c) => c.symbol);
  assert.equal(minor9[4], 'Gm7');
  assert.equal(minor9[1], 'Dm7b5');
});

test('swing delays odd-step notes without shortening them', async () => {
  const { generateArp, getArpPattern } = await import('./arpeggiator');
  const pat = getArpPattern('upbeatStabs');
  const voiced = [[60, 64, 67]];
  const straight = generateArp(voiced, [4], pat, { swing: 0, seed: 1 });
  const swung = generateArp(voiced, [4], pat, { swing: 0.5, seed: 1 });
  const maxDur = (ev: { duration: number }[]) => Math.max(...ev.map((e) => e.duration));
  assert.ok(Math.abs(maxDur(swung) - maxDur(straight)) < 1e-6, `${maxDur(swung)} vs ${maxDur(straight)}`);
  for (const e of swung) assert.ok(e.time + e.duration <= 4 + 1e-9);
});
