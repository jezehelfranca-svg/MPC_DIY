# WAM plugin slots for MPC Key Studio: task plan

Approved plan for hosting Web Audio Modules 2.0 (WAM) plugins in MPC-style slots: effect inserts on the master, tracks and pads, plus instrument plugins. It must keep working in the offline single-file build (`npm run build:single`). Real VST/VST3 is out of scope, because browsers cannot load native plugins.

**Status:** PR 21 delivered the master insert chain (Epic 1, task 2.1, most of 4.1/4.2, 6.1/6.2 for master, 8.1/8.3 partly). PR 2 delivered per-track and pad chains, BitBratz/GenLoss slot wrapping, and K1-K8 focused knob mapping (2.2-2.4, 4.3, 4.4 track/pad slots). PR 3 delivered WAM 2.0 instrument plugins (`WamInstrumentTrack`, bundled offline Poly Synth & FM Bass, `wam-midi` scheduling + all-notes-off, Sequencer/Timeline/Piano Roll/Harmony Lab selectors, GUI modal, and MIDI unit tests: 3.1-3.4, 8.2). Items below are ticked where complete.

## Existing pieces this builds on
- `src/engine/fx/`: plugin registry with `MpcFxPlugin`, built-in AudioWorklet plugins (BitBratz, GenLoss), community `.js` worklet import, K1-K8 knob mapping (CC20-27).
- `audioEngine.ts`: shared Pad FX insert (`padFxBus`, scope all/selected), `PerformFxChain` on the master, separate drum, synth, loop and sub buses.
- `projectStore.ts`: saves the active Pad FX plugin, community plugin sources and (now) `pluginChains`.
- `wavExporter.ts`: renders through an `OfflineAudioContext`.

## How WAM works (drives the design)
- A WAM is an ES module whose default export extends `WebAudioModule`. The host calls `initializeWamHost(audioContext)` once, then `createInstance(hostGroupId, audioContext)`. The instance gives `audioNode` and `createGui()`.
- Effects are audio in/out. Instruments take MIDI through `audioNode.scheduleEvents({type:'wam-midi', ...})`.
- State is saved with `getState()` / `setState()`, which is how presets save with the project.
- WAMs are normally loaded by URL with `import()`; the single-file build instead loads bundled sources through Blob/data URLs.
- Free pre-built WAMs: `wam-community` (Burns Audio and others) and `wam-examples`. Check each plugin's license before bundling.

## Design decisions
1. **Slot model.** A `PluginSlot` is `{id, kind: 'fx'|'instrument', source: 'builtin'|'wam', pluginId, bypass, mix, state}`. Chains: master (up to 4), each track (up to 4), each pad (1, replacing today's Pad FX). BitBratz and GenLoss become slot types.
2. **Instrument plugins** attach to a synth/MIDI track; sequencer notes become `wam-midi` events on the audio clock, using the same lookahead scheduler as `scheduleSynthNote`.
3. **Offline single-file build.** Curated WAMs are bundled as raw source and loaded via Blob/data URL. Served builds can also load a WAM from a URL or an imported file. WAMs that fetch extra assets are marked "needs online".
4. **Export.** WAM nodes cannot move into an `OfflineAudioContext`; first version records the live graph in real time for WAV export and Resample-to-Pad.
5. **Safety.** WAMs run arbitrary code: imported ones get a warning and a size cap, and are not auto-loaded from a project file without confirmation.

## Task list

### Epic 1: Foundations
- [x] 1.1 `@webaudiomodules/sdk` + api; `src/engine/wam/wamHost.ts` (lazy host init, per-context cache).
- [x] 1.2 `wamLoader.ts`: load from source string via Blob/data URL or from a URL; timeout; shared promise per plugin.
- [x] 1.3 `src/engine/plugins/pluginSlots.ts`: pure slot/chain model, limits, sanitising (20 tests).
- [x] 1.4 `PluginChainRuntime`: input -> slots -> output with dry/wet, bypass, hot swap; failed plugins pass audio through.

### Epic 2: Effect inserts
- [x] 2.1 Master insert chain between `masterGain` and Perform FX.
- [x] 2.2 Per-track insert chain on the synth/drum/audio track buses (mixer strip routing).
- [x] 2.3 Migrate the current Pad FX plugin to slot 1 of a pad chain with no change in sound or saved-project compatibility.
- [x] 2.4 Wrap BitBratz and GenLoss as slot types so they sit in the same chains as WAMs.

### Epic 3: Instrument plugins
- [x] 3.1 `WamInstrumentTrack`: owns one WAM instance, routes its output to the track bus.
- [x] 3.2 Convert sequencer, keyboard and MIDI-in note on/off into `wam-midi` events with audio-clock timestamps; all-notes-off on stop.
- [x] 3.3 Choose an instrument plugin per track in the sequencer track header; tracks without one keep the built-in synth.
- [x] 3.4 Piano roll and Harmony Lab play through the selected instrument.

### Epic 4: UI
- [x] 4.1 Plugin slots panel (master) on the Mixer screen: add, bypass, mix, reorder, remove.
- [x] 4.2 Plugin GUI panel using the WAM's own `createGui()` (with teardown via `destroyGui`).
- [x] 4.3 Map K1-K8 (CC20-27) to the focused plugin's first 8 parameters via the existing knob mapper.
- [x] 4.4 Mobile layout pass for the slot screen and plugin panel; slots for tracks and pads.
- [x] 4.5 Generic knob page as a fallback when a plugin has no usable GUI.

### Epic 5: Curated plugin library
- [ ] 5.1 License/asset audit of more wam-community and wam-examples candidates: reverb, compressor, plus 2-3 instruments (GM soundfont player, drum sampler, simple synth). Confirm the Sequencer Party license upstream.
- [x] 5.2 Bundled so far: Simple Delay, Simple Distortion, Simple EQ (MIT per package metadata), manifest + `LICENSES.md`.
- [ ] 5.3 In-app credits list and a note in the user manual.
- [ ] 5.4 Report single-file size growth; make instruments an optional build if too large (a bigger build is acceptable per the owner).

### Epic 6: Presets and project save
- [x] 6.1 Project document stores `pluginChains` with `getState()` per plugin (master). Old projects load unchanged.
- [ ] 6.2 Store imported (non-bundled) WAM sources in the project, with a size cap and dedupe by hash.
- [ ] 6.3 Per-plugin named presets (local storage, exportable JSON).
- [ ] 6.4 Greyed-out slot with a reason when a saved plugin cannot be loaded (runtime already passes audio through).

### Epic 7: Export and recording
- [ ] 7.1 WAV export and Resample-to-Pad capture the live master in real time when any WAM slot is active, with progress.
- [ ] 7.2 Stem export includes track insert chains.
- [ ] 7.3 (Optional) Offline render path for plugins that support it.

### Epic 8: Tests and QA
- [x] 8.1 Unit tests for `pluginSlots.ts`.
- [x] 8.2 MIDI event conversion and timing tests with a fake WAM node.
- [x] 8.3 Project round-trip test for `pluginChains` (master).
- [ ] 8.4 Playwright test per bundled plugin: audio flows, bypass, hot swap, no console errors (done manually for the master chain).
- [x] 8.5 Build check: `npx tsc --noEmit`, `npm test`, `npm run build:single`, opened from `file://`.
- [ ] 8.6 Real-hardware MPK sign-off for knob mapping.

## Delivery plan
- **PR 1 (merged, #21):** foundations, master inserts, panel, project save.
- **PR 2:** per-track and per-pad chains (2.2-2.4), UI for track slots, K1-K8 mapping.
- **PR 3:** instrument plugins (Epic 3).
- **PR 4:** library growth, presets, export, final QA (Epics 5-7).

## Risks and open questions
- Many community WAMs fetch extra assets or need host extensions; part of 5.1 is checking which work with a plain host.
- WAM GUIs are built for desktop screens and may be awkward on mobile.
- Instrument latency equals any Web Audio synth, not a hardware MPC.
- Bundled sample sets can add many MB to the single file.
