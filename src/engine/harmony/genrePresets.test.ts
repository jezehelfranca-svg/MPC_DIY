import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GENRE_PRESETS,
  applyGenrePreset,
  getGenrePreset,
  getPresetOverriddenParts,
  type ArrangementState,
} from './genrePresets';
import { VOICING_STYLES } from './voicing';
import { CHORD_RHYTHMS } from './chordRhythms';
import { ARP_PATTERNS } from './arpeggiator';
import { BASS_STYLES } from './bassline';
import { DRUM_STYLES, isMagentaDrumStyle } from './drums';
import { INSTRUMENTS } from './instruments';

const VOICING_IDS = new Set(VOICING_STYLES.map((v) => v.id));
const CHORD_RHYTHM_IDS = new Set(CHORD_RHYTHMS.map((r) => r.id));
const ARP_IDS = new Set(ARP_PATTERNS.map((a) => a.id));
const BASS_IDS = new Set(BASS_STYLES.map((b) => b.id));
const DRUM_IDS = new Set(DRUM_STYLES.map((d) => d.id));
const DRUM_KIT_IDS = new Set(INSTRUMENTS.filter((i) => i.group === 'drums').map((i) => i.id));

test('every Genre Preset references valid voicing, chord rhythm, arp, bass, drum and kit IDs', () => {
  assert.equal(GENRE_PRESETS.length, 12);
  assert.equal(new Set(GENRE_PRESETS.map((p) => p.id)).size, 12);

  for (const preset of GENRE_PRESETS) {
    assert.equal(getGenrePreset(preset.id)?.id, preset.id);
    assert.ok(VOICING_IDS.has(preset.voicingStyle), `${preset.id}: bad voicing ${preset.voicingStyle}`);
    assert.ok(CHORD_RHYTHM_IDS.has(preset.chordRhythmId), `${preset.id}: bad chordRhythm ${preset.chordRhythmId}`);
    assert.ok(ARP_IDS.has(preset.arpPatternId), `${preset.id}: bad arp ${preset.arpPatternId}`);
    assert.ok(BASS_IDS.has(preset.bassStyle), `${preset.id}: bad bass ${preset.bassStyle}`);
    assert.ok(DRUM_IDS.has(preset.drumStyle), `${preset.id}: bad drum ${preset.drumStyle}`);
    assert.ok(DRUM_KIT_IDS.has(preset.drumKit), `${preset.id}: bad drumKit ${preset.drumKit}`);
    assert.ok(preset.suggestedBpm >= 60 && preset.suggestedBpm <= 180, `${preset.id}: bad bpm`);
    assert.ok(preset.swing >= 0 && preset.swing <= 0.5, `${preset.id}: bad swing`);
  }
});

test('applyGenrePreset coordinates unlocked parts and respects independent part locks', () => {
  const initial: ArrangementState = {
    voicingStyle: 'close',
    chordRhythmId: 'sustain',
    arpPatternId: 'risingTide',
    bassStyle: 'sustain',
    drumStyle: 'boomBap',
    drumFills: true,
    drumKit: 'kitMpc808',
    swing: 0,
  };

  const neoSoul = getGenrePreset('neoSoulPocket')!;
  const applied = applyGenrePreset(initial, neoSoul);
  assert.equal(applied.voicingStyle, neoSoul.voicingStyle);
  assert.equal(applied.chordRhythmId, neoSoul.chordRhythmId);
  assert.equal(applied.arpPatternId, neoSoul.arpPatternId);
  assert.equal(applied.bassStyle, neoSoul.bassStyle);
  assert.equal(applied.drumStyle, neoSoul.drumStyle);
  assert.equal(applied.drumFills, !isMagentaDrumStyle(neoSoul.drumStyle));
  assert.equal(applied.drumKit, neoSoul.drumKit);
  assert.deepEqual(getPresetOverriddenParts(applied, neoSoul), []);

  // Lock bass and drums while applying City Pop
  const cityPop = getGenrePreset('cityPopFunk')!;
  const lockedApply = applyGenrePreset(applied, cityPop, { bass: true, drums: true });
  assert.equal(lockedApply.chordRhythmId, cityPop.chordRhythmId);
  assert.equal(lockedApply.arpPatternId, cityPop.arpPatternId);
  assert.equal(lockedApply.bassStyle, neoSoul.bassStyle);
  assert.equal(lockedApply.drumStyle, neoSoul.drumStyle);
  assert.deepEqual(getPresetOverriddenParts(lockedApply, cityPop), ['bass', 'drums']);
});
