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
  assert.ok(ARP_PATTERNS.length >= 70);
  assert.equal(new Set(ARP_PATTERNS.map((p) => p.id)).size, ARP_PATTERNS.length);
  const supportedDivisions = new Set([2, 3, 4, 6, 8]);
  for (const p of ARP_PATTERNS) {
    assert.ok(supportedDivisions.has(p.division), `${p.id}: unsupported division ${p.division}`);
    assert.ok(/[Xx]/.test(p.rhythm), `${p.id}: rhythm must contain at least one attack`);
    assert.ok(!p.rhythm.startsWith('-'), `${p.id}: rhythm cannot start with tie`);
    assert.ok(!/\.-/.test(p.rhythm), `${p.id}: tie cannot immediately follow rest`);
  }
  assert.deepEqual(
    [...new Set(ARP_PATTERNS.map((p) => p.category))].sort(),
    ['Cinematic', 'Classic', 'Dance', 'Passages', 'Rhythmic', 'Strumming', 'Urban']
  );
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

test('arp traversal engines', () => {
  // Two octaves of a C triad: pool = 60 64 67 72 76 79.
  const first = (id: string, count: number) =>
    generateArp([[60, 64, 67]], [4], getArpPattern(id), { seed: 1 }).slice(0, count).map((n) => n.midi);
  assert.deepEqual(first('weavingPassage', 12), [60, 64, 67, 64, 67, 72, 67, 72, 76, 72, 76, 79]);
  assert.deepEqual(first('reverseCascade', 12), [79, 76, 72, 76, 72, 67, 72, 67, 64, 67, 64, 60]);
  assert.deepEqual(first('octaveLeapfrog', 6), [60, 72, 64, 76, 67, 79]);
  assert.deepEqual(first('infiniteSpiral', 11), [60, 79, 64, 76, 67, 72, 67, 76, 64, 79, 60]);
  // Dyads a third apart in pool steps, each pair sounding together.
  assert.deepEqual(first('divisiDyads', 8), [60, 67, 64, 72, 67, 76, 72, 79]);
  // New traversal engines: inclusive up-down, double-tap, descending thirds, pyramid, travis pick, waltz oom-pah, bass-chord
  assert.deepEqual(first('junoTurnaround', 12), [60, 64, 67, 72, 76, 79, 79, 76, 72, 67, 64, 60]);
  assert.deepEqual(first('doubleTapClimb', 6), [60, 60, 64, 64, 67, 67]);
  assert.deepEqual(first('neoclassicalFall', 8), [79, 72, 76, 67, 72, 64, 67, 60]);
  assert.deepEqual(first('glassPyramid', 10), [60, 60, 64, 60, 64, 67, 60, 64, 67, 72]);
  // Travis picking over a 4-note chord alternates thumb (0/1) with upper fingers (2/3)
  assert.deepEqual(
    generateArp([[60, 64, 67, 71]], [2], getArpPattern('travisPicking'), { seed: 1 }).map((n) => n.midi),
    [60, 67, 64, 71, 60, 71, 64, 67]
  );
  // Waltz Oom-Pah: root bass then upper chord twice
  assert.deepEqual(first('waltzOomPah', 5), [60, 64, 67, 64, 67]);
  // Reggae Skank: root bass on downbeat, upper chord on offbeat
  assert.deepEqual(first('reggaeSkank', 6), [60, 64, 67, 60, 64, 67]);
  assert.ok(ARP_PATTERNS.length >= 66);
  // Tiny pools must not index out of range.
  for (const p of ARP_PATTERNS) {
    for (const chord of [[60], [60, 67]]) {
      const notes = generateArp([chord], [4], p, { seed: 1, octavesOverride: 1 });
      assert.ok(notes.length > 0, p.id);
      for (const n of notes) assert.ok(chord.includes(n.midi), `${p.id} ${n.midi}`);
    }
  }
});

test('arp strum direction', () => {
  const voiced = [[60, 64, 67]];
  // Pitches of the nth hit in the order they sound.
  const hit = (id: string, index: number) =>
    generateArp(voiced, [4], getArpPattern(id), { seed: 1 })
      .slice(index * 3, index * 3 + 3)
      .map((n) => n.midi);
  assert.deepEqual(hit('strumUp', 0), [60, 64, 67]);
  assert.deepEqual(hit('strumDown', 0), [67, 64, 60]);
  assert.deepEqual(hit('folkStrum', 0), [67, 64, 60]);
  assert.deepEqual(hit('folkStrum', 1), [60, 64, 67]);
  assert.deepEqual(hit('folkStrum', 2), [67, 64, 60]);
});

test('arp octaves override', () => {
  const voiced = [[60, 64, 67]];
  const top = (id: string, octavesOverride?: number) =>
    Math.max(...generateArp(voiced, [4], getArpPattern(id), { seed: 1, octavesOverride }).map((n) => n.midi));
  assert.equal(top('risingTide'), 67);
  assert.equal(top('risingTide', 2), 79);
  assert.equal(top('risingTide', 3), 91);
  assert.equal(top('skylineClimb', 1), 67);
  assert.equal(top('strumDown', 3), 67);
});

test('arp density thins off-beat hits only', () => {
  const pat = getArpPattern('risingTide');
  const voiced = [[60, 64, 67], [62, 65, 69]];
  const full = generateArp(voiced, [4, 4], pat, { seed: 7, humanize: 0 });
  assert.deepEqual(generateArp(voiced, [4, 4], pat, { seed: 7, density: 1 }), full);
  const thin = generateArp(voiced, [4, 4], pat, { seed: 7, density: 0.25 });
  assert.ok(thin.length < full.length, `${thin.length} vs ${full.length}`);
  assert.deepEqual(thin, generateArp(voiced, [4, 4], pat, { seed: 7, density: 0.25 }));
  const fullKeys = new Set(full.map((n) => JSON.stringify(n)));
  for (const n of thin) assert.ok(fullKeys.has(JSON.stringify(n)));
  for (let beat = 0; beat < 8; beat++) assert.ok(thin.some((n) => n.time === beat), `lost downbeat ${beat}`);
  // 'upbeatStabs' over 1-beat chords has a single off-beat hit per chord, which must survive.
  const many = Array.from({ length: 16 }, () => [60, 64, 67]);
  const stabs = generateArp(many, many.map(() => 1), getArpPattern('upbeatStabs'), { seed: 3, density: 0.25 });
  for (let c = 0; c < 16; c++) assert.ok(stabs.some((n) => n.time >= c && n.time < c + 1), `chord ${c} silent`);
});

test('arp rotate shifts rhythm and note cycle', () => {
  const voiced = [[60, 64, 67]];
  const run = (id: string, rotate: number) => generateArp(voiced, [4], getArpPattern(id), { seed: 1, rotate });
  assert.deepEqual(run('risingTide', 1).slice(0, 3).map((n) => n.midi), [64, 67, 60]);
  // '.X' rotated by one step moves the hit from the off-beat onto the beat.
  assert.equal(run('upbeatStabs', 0)[0].time, 0.5);
  assert.equal(run('upbeatStabs', 1)[0].time, 0);
  for (const p of ARP_PATTERNS) {
    for (const rotate of [1, 7, 15]) {
      const notes = generateArp([[60, 64, 67], [62, 65, 69]], [4, 4], p, { seed: 2, rotate, humanize: 1, swing: 0.5 });
      assert.ok(notes.length > 0, p.id);
      for (const n of notes) {
        const start = n.time < 4 ? 0 : 4;
        assert.ok(n.duration > 0 && n.time >= 0 && n.time + n.duration <= start + 4 + 1e-9, `${p.id} rotate ${rotate}`);
      }
    }
  }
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
