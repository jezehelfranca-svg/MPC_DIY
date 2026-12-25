# MPC_DIY (MPC Key Studio) — Implementation Tasks

Roadmap for adding multi-channel audio I/O, modular community FX plugins, multimodal AI video-to-kit sampling, and optional standalone Raspberry Pi USB-C switching to **MPC_DIY**.

## Epic 1: Multi-Channel DAW Routing, Computer Audio Sampling & Host Polish

### Task 1.1 — Discrete Multi-Channel Audio Engine (`src/engine/audioEngine.ts`)
- [x] Configure `AudioContext.destination` in `MpcAudioEngine.init()` for discrete multi-channel output (`channelCountMode = 'explicit'`, `channelInterpretation = 'discrete'`, `channelCount = Math.min(26, ctx.destination.maxChannelCount)`).
- [x] Create a `ChannelMergerNode(ctx, channelCount)` feeding `ctx.destination` and route the final stereo master (`masterGain` chain) via `ChannelSplitterNode(2)` to channels `1–2` (`0`, `1`).
- [x] Add per-track output routing post-fader/post-pan (after each track's `StereoPannerNode`) into selectable mono (`ch3`–`ch26`) or stereo-pair (`ch3-4`–`ch25-26`) inputs on the merger, with an option to remove routed tracks from `masterGain`.
- [x] Add output device selection via `ctx.setSinkId(deviceId)` and `navigator.mediaDevices.enumerateDevices()` for multi-channel virtual loopback drivers (BlackHole 64ch, VB-Matrix, PipeWire) or hardware interfaces.

### Task 1.2 — Mixer I/O View (`src/components/MixerScreen.tsx`)
- [x] Add an `I/O` tab/toggle to the Mixer screen showing an `AUDIO OUT` selector on every track channel strip (`Main 1-2`, `USB 3 (mono)` … `USB 25-26`).
- [x] Display active output channel assignments and total active output channels in Settings (`Off`, `Main mix (1-2)`, `Main + tracks`).

### Task 1.3 — Sample from Computer / USB Audio (`src/engine/audioEngine.ts`)
- [x] Extend `startRecordingToPad(source)` with two new sources alongside `'mic'` and `'resample'`:
  - `'system'`: capture desktop/browser-tab audio using `navigator.mediaDevices.getDisplayMedia({ audio: true, video: true })` (discarding the video track).
  - `'usb'`: capture raw stereo audio from a chosen input `deviceId` using `getUserMedia` with `echoCancellation: false`, `noiseSuppression: false`, and `autoGainControl: false`.
- [x] Expose the source selector (`Mic`, `Resample`, `System/USB`) in the Sampler recording UI.

### Task 1.4 — USB MIDI Filtering, Program Change & USB Drive Browser
- [x] Add `MIDI in` port filtering (`All ports` vs. specific port) and `MIDI in channel` (`All` or `1–16`) in Settings and apply them in `src/engine/midi/router.ts`.
- [x] Handle MIDI Program Change (`0xC0`) messages in `src/engine/midi/router.ts` to switch drum kits or synth patches.
- [x] Add a local/USB drive sample browser using the File System Access API (`window.showDirectoryPicker()`) wired into `decodeAudioFileToPad`.

## Epic 2: Per-Pad FX Routing & Modular Community FX Plugins (`AudioWorklet`)

### Task 2.1 — Selective Per-Pad FX Bus (`src/engine/audioEngine.ts`, FX UI)
- [x] Insert a dedicated `padFxBus` before `masterGain` so drum/sample pads can route through FX independently of `synthBus`.
- [x] Add a per-pad `fxEnabled` flag and an `All Pads` / `Selected Pads` toggle on the FX screen so users can process specific sample-chop pads while keeping drums dry.

### Task 2.2 — Modular FX Plugin Registry (`src/engine/fx/`)
- [x] Define a standard `MpcFxPlugin` interface (`id`, `name`, `author`, `workletUrl`, `bypass`, `primaryParams[3]`, `shiftParams[3]`) mapped directly to hardware knobs K1–K8 (`CC20–27`) in `src/engine/midi/profiles.ts`.
- [x] Build a plugin loader in `src/engine/fx/pluginRegistry.ts` supporting built-in plugins and user-imported `.js` `AudioWorkletProcessor` files.

### Task 2.3 — `Bitbratz` Multi-FX Plugin (`public/worklets/bitbratz-processor.js`)
- [x] Implement sample-rate decimation (`SmpRate`), bit-depth quantization (`Bits`), and dry/wet (`Mix`) on the 3 primary knobs.
- [x] Implement resonant ladder low-pass (`Filter`), transient-triggered circular-buffer repeat (`Stutter`), and a tempo-synced 6-step modulation sequencer (`Seq`) on the 3 Shift knobs.

### Task 2.4 — `GenLoss` Tape Degradation Plugin (`public/worklets/genloss-processor.js`)
- [x] Implement slow drift LFO fractional delay (`Wow`), soft-clipping tape saturation (`Saturate`), and output level (`Volume`) on the 3 primary knobs.
- [x] Implement fast jitter LFO (`Flutter`), stochastic gain/LP signal dropouts (`Failure`), and 12 preset EQ/bandpass curves (`Model`: `4-Track`, Cassette, VHS, Dictaphone, Reel-to-Reel, etc.) on the 3 Shift knobs.

## Epic 3: Multimodal AI Sampling, Mixing & MIDI (`server.ts` + `@google/genai`)

### Task 3.1 — "Any Video → 16-Pad Beat Kit" (`POST /api/ai/video-to-kit`)
- [x] Add a Video/Camera import flow supporting `.mp4`/`.mov` file drop and live capture via `getUserMedia({ video: true, audio: true })`.
- [x] Create `POST /api/ai/video-to-kit` in `server.ts` using `@google/genai` to analyze video+audio and return structured JSON for up to 16 pads: `{ startMs, endMs, label, role, pitchSemitones, decayMs, cutoffHz }` plus a starter 16-step beat pattern.
- [x] Slice the decoded video audio buffer onto the 16 pads, capture each slice's timestamp frame onto a `<canvas>` as the pad's thumbnail image, apply per-pad shaping parameters, and optionally load the starter sequence.

### Task 3.2 — AI Mix & Automation Coach (`POST /api/ai/mix-assist`)
- [x] Bounce a 4–8 bar loop (or per-bus stems for `drumBus` and `synthBus`) and send it to `POST /api/ai/mix-assist` in `server.ts`.
- [x] Return structured JSON for per-track Gain, Pan, 3-band EQ, and phrase-level `AutomationLane` ducking/balance curves, and apply them in `MixerScreen.tsx` with one-click A/B compare and Undo.

### Task 3.3 — Audio-to-MIDI Extraction (`POST /api/ai/audio-to-midi`)
- [x] Add an "Extract MIDI" action on any pad or recorded audio clip that sends the WAV buffer to `POST /api/ai/audio-to-midi`.
- [x] Convert returned `{ pitch, startBeat, duration, velocity }` note events into a new synth or keygroup timeline track.

## Epic 4 (Optional Hardware Build): Raspberry Pi USB-C Device / Host Mode

### Task 4.1 — Linux USB Gadget & Role-Switch Script (`scripts/usb-mode.sh`)
- [x] Implement `device` mode using Linux `configfs` (`libcomposite`) combining `f_uac2` (26-channel UAC2 audio) and `f_midi` bound to `/sys/class/udc`.
- [x] Implement `host` mode to unbind the gadget and switch `/sys/class/usb_role/.../role` (or `dwc2`) to `host` for USB keyboards, flash drives, and audio interfaces.

### Task 4.2 — Hardware Mode Toggle (`POST /api/system/usb-mode`)
- [x] Add `POST /api/system/usb-mode` in `server.ts` to invoke `scripts/usb-mode.sh` and wire it to a `USB mode` setting (`Device (computer/iPad)` / `Host (keys, drives, audio)`) in the React Settings screen.

## Epic 5: Finger-Drumming Pad Programming & Live Performance

### Task 5.1 — Multi-Layer Pads & Touch Pad Zones (`src/engine/padLayers.ts`, `src/components/SampleEditorScreen.tsx`)
- [x] Add up to 4 sample layers per pad (`Source` pad, `Start %`, `End %`, `Gain`, `Tune`, `Vel Min–Max`, Mute) with `Stack`, `Cycle`, `Velocity`, and `Random` play modes in a new **Layers** tab beside `Edit` and `Chop Flip`.
- [x] Add `Touch Zones` (`Off`, `Split (2)`, `Quad (4)`): the pad matrix resolves the pointer position with `resolvePadZoneIndex`, passes `zoneIndex` to `onPadDown` and `mpcAudio.triggerPad`, and draws subtle zone dividers plus `L2`–`L4` layer badges.

### Task 5.2 — Simultaneous Play (Cross-Bank Pad Links)
- [x] Add a **Simultaneous Play (Cross-Bank Link)** section (pad picker across Banks `A–D`, `Link Pad`, removable chips for `pad.linkedPadIds`) and fire linked pads together live, in sequencer playback (`padLookup`), and show a `LNK` badge on linked pads.

### Task 5.3 — Drum Submixes, Paint Color & Bulk Edit
- [x] Add `Drum Bus` / `Submix 1` / `Submix 2` routing per pad (`Pad submix` select in the `Edit` tab, `DRM / S1 / S2` pill on each Mixer pad strip, `S1`/`S2` pad badges) with Submix 1 / Submix 2 bus faders and Mute toggles synced to `mpcAudio.setSubmixVolume` / `setSubmixMuted`.
- [x] Add `Pad Color` swatches in the `Edit` tab, a **Paint Color** pad mode, and **Bulk Select** (`Select Bank`, `Clear`, `Bulk Choke`, `Bulk Submix`, `Bulk Color`) applied through `bulkUpdatePads` with one undo step.

### Task 5.4 — Bounce Track → Chop Studio (`renderTimelineTrackToAudioSample`)
- [x] Add a **Bounce → Chop** button on each Arrangement Timeline track header that renders the track (MIDI / drums / harmony / audio takes, with gain and pan baked in) to a stereo `AudioSample`, adds it to the Chop Studio pool, and switches to the `chop` screen with a notification.

### Task 5.5 — Instant Multi-Program Song Switching
- [x] Add a **Program Switcher** (`Prog` select with `+ New`, `Dup`, `Rename`, `Del`) that keeps each drum program's pad banks and sample buffers (`snapshotPadBuffers` / `restorePadBuffers`) so programs switch instantly, persist via `projectStore` (`drumPrograms`, `activeProgramId`), and reset on New Project.

## Epic 6: Live Loop Pads (Ableton-Style Clip Looping)

### Task 6.1 — Pad Loop Trigger Mode & Bar-Quantized Launch (`src/engine/sequencerLogic.ts`, `src/engine/audioEngine.ts`, `src/components/SampleEditorScreen.tsx`)
- [x] Extend `PadTriggerMode` from `'oneshot' | 'noteon'` to `'oneshot' | 'noteon' | 'loop'` and add a `Loop (Toggle)` option in `SampleEditorScreen.tsx`.
- [x] Update `triggerPadImmediate` in `audioEngine.ts` to support `source.loop = true` with `loopStart` / `loopEnd` slice bounds and bar-quantized start/stop toggling synced to the master transport clock.

### Task 6.2 — One-Tap Keys/Audio-to-Loop-Pad Capture (`src/App.tsx`, `src/engine/audioEngine.ts`, `src/components/MpcPadMatrix.tsx`)
- [x] Add `'liveloop'` to `PadPerformMode` in `MpcPadMatrix.tsx` alongside `'drums' | '16levels' | 'chords' | 'mute'`.
- [x] Implement a 3-state live-loop pad lifecycle:
  - **Tap empty pad**: arms bar-quantized recording from live **keys/synth** (`synthBus`), **drums**, or **mic/USB input** for a chosen bar length (`1 / 2 / 4 / 8` bars or free bar-quantized stop).
  - **Tap again (or reach bar end)**: commits the recorded `AudioBuffer` onto the pad with `triggerMode: 'loop'` and immediately begins looping in sync so you can layer Drums, Bass, E. Piano, and Synth on adjacent pads.
  - **Tap playing pad**: queues a bar-quantized stop/start toggle to drop parts in and out live.

### Task 6.3 — Loop State Visuals & MIDI Controller Feedback (`src/components/MpcPadMatrix.tsx`, `src/hooks/useMidiInputs.ts`)
- [x] Display live pad loop states on-screen (pulsing red/amber = armed or recording, solid cyan/green = playing loop, dim = stopped/loaded, flashing = queued) with a bar-progress indicator.
- [x] Support optional MIDI output LED feedback so compatible pad controllers mirror recording, playing, and stopped loop states.

## Epic 7: Sequentive-Inspired Polyrhythmic Generative Sequencer (Poly Seq)

Engine in `src/engine/polyseq/` (types, player, driver, persist), UI in `src/components/PolySeqScreen.tsx`.

### Task 7.1 — Per-Lane Drifting Length & Clock Rate
- [x] Independent lane length (1–64 steps) and clock division per lane, so lanes phase in and out.
- [x] Per-lane Mute, Solo, Collapse, drag-to-reorder, MIDI channel, and target (project synth, `sd:*` patch, drum pad).

### Task 7.2 — Per-Step Musical Attributes & CC Lanes
- [x] Note Grid editor with gate, velocity, probability, ratchets, glide, tie; loop N-of-M conditions; CC lanes (CC 7 and CC 74 drive volume/cutoff live, others stored for 7.6 export).

### Task 7.3 — Scale Quantizing & Custom Scales
- [x] 15 built-in scales plus user-defined custom scales stored with the pattern; every played pitch, evolved ones included, is quantized to the key (`polyseq/scales.ts`). Custom scales move under pattern families in 7.5.

### Task 7.4 — Bounded Generative Evolution
- [x] Per-lane min/max bounds and switches for pitch, octave, probability, velocity, gate, ratchets, glide and CC, applied each lane cycle with a seeded generator (`polyseq/evolve.ts`); evolved steps are a playback overlay, the written pattern is untouched. Global Generative Running/Frozen toggle.

### Task 7.5 — Live Snapshot Pattern Families & Background Editing
- [x] Pattern families A–Z, each with its own key, scale and custom scales; sub-pattern snapshots of the live evolved lanes (`polyseq/bank.ts`); separate edit and play targets so one family can be edited while another plays. Saved with the project (`polyBank`); old single-pattern saves load as family A.

### Task 7.6 — MIDI Routing, Export & Learn (Later Phase)
- [x] `.mid` export (`polyseq/midiExport.ts`): one track per audible lane on its MIDI channel with velocities, gates, ratchets, CC automation and glide (CC 65). Exports the live evolved moment while playing, or renders full polyrhythm cycles of the authored pattern when stopped.
- [x] External MIDI clock: Poly Seq can follow tempo, Start/Continue/Stop and clock loss from the existing MIDI Sync receiver (opt-in toggle).
- [x] MIDI Learn (`polyseq/midiMap.ts`, `onPolyCc` in the router): map CCs to Play, Generative, Snapshot, lane mute/solo, evolve amount and family switching. Bindings are kept in localStorage per browser.
- [x] MIDI out: a lane can target "MIDI out (external)" and sends notes, CC and glide (CC 65) on its channel to a chosen port, silent inside the app (`polyseq/midiOut.ts`). Clock follow honors Song Position Pointer (`PolySeqDriver.seekBeats`).
- [ ] Not done: Poly Seq does not send MIDI clock out, and is not linked to Song/Scenes.
