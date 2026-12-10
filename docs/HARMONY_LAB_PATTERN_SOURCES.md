# Harmony Lab: external pattern library research

Research date: 2026-12-10. This is an implementation reference, not an imported third-party pattern pack. Counts describe upstream assets, not unique playable styles.

## Source register

| Source | Upstream collection | Best use | License / handling |
|---|---|---|---|
| [Musical MIDI Accompaniment (MMA)](https://mellowood.ca/mma/downloads.html) | 1,000+ accompaniment patterns | Chord-aware bass, piano comping, guitar, arps, drums and variations | GPL project; inspect each library's notices before redistribution. Do not vendor blindly. |
| [MMA style catalogue](https://berteh.github.io/BandInMuseScore/MMA-Styles.html) | Named groove index | Discover jazz, Latin, rock, ballad, pop, country, swing and other styles | Index only; verify the actual source library license. |
| [Additional MMA grooves](https://github.com/sciurius/mma-grooves) | Additional community grooves | Guitar and accompaniment | Check file-level notices. |
| [MPUMP](https://github.com/gdamdam/mpump) | 1,210+ JSON patterns, 20 genres | Electronic bass, drums and melodic sequences | AGPL-3.0 project; do not copy its implementation or bundled pattern data into MPC_DIY without compatibility review. |
| [WaivOps NRG-CP](https://github.com/patchbanks/WaivOps-NRG-CP) / [dataset](https://zenodo.org/records/15304989) | 30,943 eight-bar MIDI clips | EDM chord rhythm, gating, syncopation | CC BY 4.0; credit WaivOps/Patchbanks, source, license and changes. |
| [Google Magenta Groove MIDI Dataset](https://magenta.withgoogle.com/datasets/groove) | 1,150 drum performances, 13.6 hours | Real groove timing, dynamics, swing, fills | CC BY 4.0; credit Google LLC and record transformations. |
| [Expanded Groove MIDI Dataset](https://magenta.tensorflow.org/datasets/e-gmd) | Drum performances rendered through multiple kits | Drum timing and articulation research | CC BY 4.0; avoid duplicate patterns from repeated kit renders. |
| [JazzNet](https://github.com/tosiron/jazznet) / [MIDI archive](https://zenodo.org/records/7192653) | 162,520 labeled examples across keys/inversions | Voicings, chord vocabulary and arpeggio note order | GitHub project MIT; check separate archive license and attribution. Not 162,520 unique rhythms. |

Further documentation: [MMA reference](https://www.mellowood.ca/mma/online-docs/html/mma.html), [groove semantics](https://www.mellowood.ca/mma/online-docs/html/ref/node6.html), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Verified MPC_DIY architecture (main at research time)

- `src/engine/harmony/types.ts`: NoteEvent = { midi, time, duration, velocity }; time and duration in quarter-note beats, velocity normalized 0..1.
- `arpeggiator.ts`: 42 presets in ARP_PATTERNS (verify count if changed); ArpPatternDef uses id, name, category, order, division, octaves, rhythm, gate and optional strum. Rhythm X accent, x note, . rest, - tie. Cycles restart per chord; pitch order uses step index, not hit count. Existing swing/density/rotation/humanization.
- `bassline.ts`: six BassStyle IDs and switch-based generateBass; root uses bassPc when present, register near MIDI 36; chord-dependent fifth; seeded walking and 808 styles. New data-driven styles require an engine change.
- `drums.ts`: eight DrumStyleId values; six lanes (kick 36, rim 37, snare 38, clap 39, closedHat 42, openHat 46). PATTERNS uses 16-step strings for one 4/4 bar: X=.95, x=.72, o=.35, .=rest. Existing swing and seeded fill on loops >=8 beats.
- `src/components/HarmonyLabScreen.tsx`: chords currently use sustained block notes from voiceProgression. Arp, bass and drums have separate selectors/generators. Add a dedicated chord rhythm selector instead of overloading the arp track.
- `scheduler.ts`: already consumes NoteEvent arrays with beat-based timing. No new scheduler needed for basic patterns.
- `midiFile.ts`, `harmony.test.ts`, `drums.test.ts`, `index.ts`: inspect when implementing export, tests and public API changes.

## Style acquisition backlog

| Family | Bass | Chords | Drums |
|---|---|---|---|
| Funk / city pop | syncopated octave, slap-style, muted 16ths, chromatic pickup | short 16th stabs, guitar chanks, electric-piano offbeats | pocket, disco-funk, ghost-note backbeat |
| Disco / house | octave disco, offbeat root, rolling house | offbeat piano, gated chord, syncopated organ | disco open hats, classic house, deep house, garage |
| Techno / electro | sparse acid-like, rolling 16th, broken bass | gated stabs, ostinato, dub chords | Detroit-style electro, minimal techno, warehouse |
| Hip-hop / trap | boom-bap syncopation, sustained sub, triplet pickup | sampled-stab feel, laid-back keys, sparse minor chords | boom bap variations, half-time, triplet hats, sparse trap |
| R&B / neo-soul | anticipations, chord-tone approach, melodic pocket | swung stabs, rootless voicings, delayed comping | ghost snares, pocket variations |
| Jazz / blues | two-feel, walking variations, boogie | Charleston, swing comping, shuffle, shell voicings | swing, shuffle, brushes (kit expansion) |
| Latin / Brazilian | tumbao, bossa root-fifth, samba | montuno, bossa syncopation, samba guitar | 2-bar clave, cascara, bossa, samba |
| Afrobeat / highlife | repeated syncopation, interlocking phrases | guitar offbeats, highlife arps | cross-rhythm, bell patterns (kit expansion) |
| Reggae / ska | one-drop bass, dub space, rocksteady | skank, organ bubble | one-drop, steppers, rockers, ska |
| Breakbeat / DnB / UKG | broken sub, 2-step, reese rhythm | chopped stabs, sparse offbeat | 2-step, jungle, DnB, broken beat |
| Rock / folk / ballad | straight eighths, pedal tone, country alternating | strums, broken chords, ballad 6/8 | rock, half-time, shuffle, ballad |

These are acquisition targets, not claims that every named groove is available verbatim from every source.

## Conversion and licensing workflow

1. Download source archives outside the public repository; pin version/commit and checksum.
2. Select MIDI tracks and explicit loop windows (prefer one, two or four bars); retain meter and tempo metadata. Convert ticks to beats by ticks / PPQ, not seconds times a fixed BPM. Reject SMPTE timing unless separately supported.
3. Bass: use known chord annotations or render MMA against a known reference progression. Represent root, actual chord third/fifth/seventh, octave and explicit approach tones. Never infer chord quality from lowest pitch alone. For slash chords distinguish bass root from harmonic root.
4. Chords: group near-simultaneous onsets with a documented tolerance; retain relative strum offsets. Extract onset/duration/velocity masks rather than importing fixed progressions as a chord-relative preset.
5. Drums: select drum channel (GM channel 10, zero-based 9); map pitches to six supported lanes, document dropped notes or introduce explicit new instruments. Retain microtiming in beats when using expressive data. Do not apply swing twice.
6. Deduplicate transposed and identical quantized patterns; rank by genre coverage, distinct rhythm, playability and source quality. Do not treat all transpositions as new presets.
7. Store provenance per preset: source URL, dataset version, file/segment ID, license, author, transformation and attribution text. Separate CC BY packs from GPL/AGPL reference-only sources until license compatibility is reviewed.
8. Ship small curated packs first; no bulk dataset in the browser bundle.

## Proposed intermediate format

JSON-like TypeScript schema, not currently implemented:

```ts
type PatternEvent = {
  beat: number; duration: number; velocity: number;
  role?: 'root' | 'bassRoot' | 'third' | 'fifth' | 'seventh' | 'octave' | 'nextRootBelow';
  lane?: 'kick' | 'rim' | 'snare' | 'clap' | 'closedHat' | 'openHat';
  chord?: true; offsetBeats?: number;
};
type ImportedPattern = {
  id: string; part: 'bass' | 'chords' | 'arp' | 'drums';
  genre: string; meter: [number, number]; loopBeats: number;
  events: PatternEvent[];
  source: {url: string; version: string; item: string; license: string; attribution: string; changes: string};
};
```

Exactly one pitch selector per event (role/lane/chord); expand the schema for ordered arp chord indices before importing arp-specific pitch contours. Event time = beat + offsetBeats. Loop duration in quarter notes = bars * numerator * 4 / denominator. Preserve global phase for two-bar grooves; define chord boundary note splitting/retrigger policy explicitly.

## Original implementation examples (not extracted from upstream)

Arp/chord rhythmic examples matching existing ArpPatternDef fields; append to ARP_PATTERNS or use a dedicated chord registry. Each rhythm below has 16 steps at division 4.

```ts
{ id: 'cityPopChanks', name: 'City Pop Chanks', category: 'Rhythmic', order: 'chord', division: 4, octaves: 1, rhythm: '..Xx..x...Xx..x.', gate: 0.55 },
{ id: 'charlestonComp', name: 'Charleston Comp', category: 'Rhythmic', order: 'chord', division: 4, octaves: 1, rhythm: 'X.....x.........', gate: 0.75 },
{ id: 'dubSkank', name: 'Dub Skank', category: 'Urban', order: 'chord', division: 4, octaves: 1, rhythm: '..X...x...X...x.', gate: 0.4 },
{ id: 'gatedHouseKeys', name: 'Gated House Keys', category: 'Dance', order: 'chord', division: 4, octaves: 1, rhythm: 'X-x...x.X..x..x.', gate: 0.65 },
```

Bass step examples: 16th-note positions 0–15, each tuple [step, chord-relative role, length in steps, velocity]. Use bassRoot for inversion-aware anchor and harmonic roles relative to chord.rootPc, choosing register independently.

```ts
const bassExamples = {
  discoOctaves: [[0,'bassRoot',2,.92],[2,'octave',1,.73],[4,'bassRoot',2,.85],[6,'octave',1,.72],[8,'bassRoot',2,.88],[10,'octave',1,.72],[12,'bassRoot',2,.84],[14,'octave',1,.76]],
  funkPocket: [[0,'bassRoot',2,.95],[3,'octave',1,.72],[6,'fifth',1,.75],[8,'bassRoot',2,.9],[11,'third',1,.67],[14,'octave',1,.83]],
  bossaTwoFeel: [[0,'bassRoot',5,.88],[6,'fifth',2,.7],[8,'bassRoot',5,.82],[14,'fifth',2,.68]],
  houseOffbeat: [[2,'bassRoot',2,.85],[6,'bassRoot',2,.78],[10,'bassRoot',2,.85],[14,'bassRoot',2,.78]],
};
```

Drum example hit coordinates (zero-based 16ths). Convert to 16-character strings; X accent, x normal, o ghost. Unspecified lanes rest. These examples use the existing kit.

```ts
const drumExamples = {
  cityPopDisco: {kick:{X:[0,4,8,12]},snare:{X:[4,12],o:[11]},closedHat:{x:[0,4,8,12],o:[3,7,11,15]},openHat:{x:[2,6,10,14]},clap:{x:[12]}},
  reggaeOneDrop: {kick:{X:[8]},rim:{X:[8],o:[15]},closedHat:{x:[0,2,4,6,8,10,12,14]},openHat:{x:[7]}},
  ukGarage: {kick:{X:[0,10],x:[7]},snare:{X:[4,12],o:[15]},closedHat:{x:[2,6,9,14],o:[3,11]},openHat:{x:[14]}},
  dnbTwoStep: {kick:{X:[0,10]},snare:{X:[4,12],o:[15]},closedHat:{x:[0,2,6,8,10,14],o:[3,7,11,15]},openHat:{x:[6]}},
};
```

Before playback, explicitly resolve same-step closed/open hat collisions (e.g. open wins) and implement choke semantics if supported. The examples are seed material, not verified transcriptions or live app changes.

## Implementation sequence

- Phase 1: extend ARP_PATTERNS; introduce dedicated chord rhythm state with sustained default, calling generateArp with a chord-order preset for basic comping. Preserve all current defaults.
- Phase 2: add declarative bass templates with chord-aware role resolver; keep old generators for backward compatibility. Add style IDs and selector metadata.
- Phase 3: extend drum registry to multi-bar and adjustable subdivisions; add optional expressive timing/velocity and fill enable flag. Existing generator always fills long loops; disable for faithful imported examples.
- Phase 4: offline import tools (e.g. Python mido or a TypeScript MIDI parser); metadata manifest and attributed JSON packs. No new runtime dependency until reviewed.
- Phase 5: coordinated genre presets, independent part overrides, audition and MIDI export. Avoid automatically changing user tempo or progression.

## Validation / acceptance criteria

- Unique IDs; exact grid length; supported divisions; every rhythm contains an attack; ties never start after a rest.
- All notes finite, MIDI integers 0–127, velocities 0–1, positive duration, start >=0 and end <= loop boundary.
- Check partial bars and noninteger chord lengths; preserve 2-bar phase when chord changes; test major/minor/diminished/augmented/slash chords and next-chord loop wrap.
- Sort events by time then pitch; deterministic seeded output; check no unintended same-pitch overlaps or duplicate lane hits.
- MIDI export should retain timing and correct channel mapping; verify simultaneous notes, note-offs and loop endpoints.
- Test existing presets and default behavior. Audition representative styles at target tempos.
- Require attribution for every imported CC BY asset. Do not bundle GPL/AGPL data until reviewed.

## Scope and limitations

The source pages and repository engine were inspected. Dataset archives themselves were not downloaded, parsed, deduplicated or auditioned. No external MIDI patterns have been imported yet. All example patterns above are newly authored generic grooves; they are not claims of direct dataset extraction. No application runtime changes are included in this research document.
