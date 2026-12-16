# MPC Key Studio — Operator Manual

**Version:** Commit `9ad5a77` (`feat/epic5-finger-drumming`) + Epic 1 multi-channel I/O, computer-audio sampling, USB sample browser & MIDI filtering (`feat/epic1-multichannel-io`) + Epic 6 Live Loop Pads / Ableton-style clip looping (`feat/epic6-live-loop-pads`) + Epic 2 selective per-pad FX & modular `AudioWorklet` plugin rack (`feat/epic2-modular-fx`) + Epic 3 multimodal AI sampling, mixing & MIDI and Epic 4 Raspberry Pi USB-C Device/Host mode (`feat/epic3-epic4-complete`)

**MPC Key Studio** is a browser-based hardware-style sampler, drum machine, chop workstation, multitrack sequencer, synthesizer, and harmony generator inspired by Akai MPC and LoopCraft workflows. It runs both as a standard web app and as a portable single-file offline HTML application (`dist-single/index.html`).

---

## Table of Contents

1. [Quick Start & Launching the App](#1-quick-start--launching-the-app)
2. [Hardware Deck Overview & Transport Bar](#2-hardware-deck-overview--transport-bar)
3. [4×4 Pad Matrix & Finger-Drumming Workflows](#3-4x4-pad-matrix--finger-drumming-workflows)
4. [Sampler, Right-Docked Pad Layers & Simultaneous Play](#4-sampler-right-docked-pad-layers--simultaneous-play)
5. [Chop Studio & Suno WAV Sampling Workflow](#5-chop-studio--suno-wav-sampling-workflow)
6. [Sequencer, Playlist, Scenes, Flow & Multitrack Timeline](#6-sequencer-playlist-scenes-flow--multitrack-timeline)
7. [Piano Roll, Synth & AI, and Torus Matrix](#7-piano-roll-synth--ai-and-torus-matrix)
8. [Harmony Lab & Standard MIDI Import](#8-harmony-lab--standard-midi-import)
9. [Mixer, Submixes & Automation](#9-mixer-submixes--automation)
10. [Hardware MIDI Controllers (Akai MPK mini IV) & MIDI Sync](#10-hardware-midi-controllers-akai-mpk-mini-iv--midi-sync)
11. [Saving, Autosave, WAV Export & FL Studio Export](#11-saving-autosave-wav-export--fl-studio-export)
12. [Complete Keyboard Shortcuts & Quick Reference](#12-complete-keyboard-shortcuts--quick-reference)

---

## 1. Quick Start & Launching the App

### Running the Portable Single-File Build
1. Open `dist-single/index.html` directly in a modern Chromium-based browser, or serve the `dist-single` folder locally over HTTP (recommended for Web MIDI, microphone sampling, and reliable IndexedDB storage):
   ```powershell
   python -m http.server 4175 --directory dist-single --bind 127.0.0.1
   ```
   Then open `http://127.0.0.1:4175/index.html`.

### Running in Development / Rebuilding Portable
```powershell
npm install
npm run dev           # Start Vite development server
npm run build:single  # Rebuild portable single-file dist-single/index.html
```

### Activating Audio on First Launch
Browsers block audio until you interact with the page:
1. Click **`Enable Audio`** in the top Transport Bar (it switches to **`Audio On`**).
2. If you hear no sound on a mobile device or restricted browser, open **`Mixer` (`Alt+7` / `F9`)**, click **`Test Chime`**, and toggle **`Web Audio`** / **`Mobile <audio>`** fallback if needed.

---

## 2. Hardware Deck Overview & Transport Bar

MPC Key Studio uses a fixed 5-zone hardware workstation layout:

- **Top — Transport Bar:** Master transport, tempo, count-in, undo/redo, erase, project Save/Load, MIDI settings, and shortcuts (`?`).
- **Left — 4×4 Pad Matrix:** 64 pads across Banks `A`–`D`, performance modes, `PROG` program switcher, `Paint Color`, `Bulk Select`, and Pad Utility (`COPY`, `SWAP`, `CLEAR`).
- **Center — 8-Tab Touchscreen:** Switches between `Sampler`, `Chop Studio`, `Sequencer`, `Piano Roll`, `Synth & AI`, `Torus Matrix`, `Mixer`, and `Harmony Lab`.
- **Right — Docked `Q-Links | Layers` Sidebar:** Fixed-height scrollable sidebar (`Q-Links` macro knobs or `Layers` editor) so adding pad layers never shifts the pads or keybed vertically.
- **Bottom — Keybed (`MpcKeybed`):** Playable piano keyboard with **`Synth Engine`** / **`Keygroup`** target switch, Sound Design preset dropdown, the **Quick Patch Bar** (8 one-tap synth presets, see [1-Tap Quick Synth Patch Bar](#1-tap-quick-synth-patch-bar-slots-18)), Pitch/Mod wheels, and **`< Oct`** / **`Oct >`** octave buttons.

### Transport Bar Controls
| Control | Function |
| :--- | :--- |
| **`Play` / `Stop`** (`Space`) | Start or stop playback; also cancels an active count-in. |
| **`Rec`** | Record pad/MIDI hits from the current position (respects `Count-in`). |
| **`Overdub`** | Layer new hits onto the existing sequence without replacing it. |
| **`Rec WAV`** | Live-record the master output straight to a downloadable `.wav` file. |
| **`Next bar`** | Queue pattern/scene transition on the next bar boundary. |
| **`Click`** | Toggle the metronome click. |
| **`Count-in`** | Cycle `OFF` → `1 BAR` → `2 BAR` pre-roll before `Rec` or `Overdub` starts from stop. |
| **`BPM` + `Tap`** | Set project tempo or tap tempo manually. |
| **`Swing`** | Adjust global timing swing percentage. |
| **`PATTERN` / `SONG`** (`L` / `Shift+L`) | Switch between looping the active pattern and playing the Song/Arrangement. |
| **`Stop All`** | Panic button — immediately silences all active voices, loops, and synth notes. |
| **`Undo` / `Redo`** | 40-step undo/redo (`Ctrl+Z` / `Ctrl+Shift+Z` or `Ctrl+Y`). |
| **`ERASE`** (hold `Backspace`) | While playing, hit or hold a pad to erase its hits at the playhead. `Shift+Click` a pad with `ERASE` active to clear that pad's entire track in the sequence. |
| **`Save` / `Load` / `New Project`** | Export or import portable `.mpc.json` project files, or reset to a clean project. |
| **`MIDI`** | Open hardware MIDI controller & MIDI Sync settings. |
| **`?`** | Open the Keyboard Shortcuts & MPC Workflows reference modal. |

---

## 3. 4×4 Pad Matrix & Finger-Drumming Workflows

The Pad Matrix provides **64 pads** organized into **4 Banks (`A`, `B`, `C`, `D`)** of 16 pads (`A01`–`D16`). Visually, pads follow classic MPC numbering from bottom-left (`01` = `Z`) to top-right (`16` = `4`).

### Pad Performance Modes
- **`Pads`:** Standard drum/sample triggering.
- **`16 Levels`:** Spreads the currently selected pad across all 16 pads by **Tune**, **Filter**, or **Velocity** for pitched rolls and dynamic hi-hats.
- **`Chords`:** Turns the 4×4 grid into a playable Chord Pad Bank (with step-record cursor support).
- **`PAD MUTE`** (`M`): Tap pads to mute/unmute them across any bank; click **`Unmute All`** to restore all pads.
- **`Live Loop`:** Turns pad taps into bar-quantized loop capture and launch (see [Live Loop Pads](#live-loop-pads-ableton-style-clip-looping)).

### Velocity, Repeat & Focus Modifiers
- **`Full Lvl`:** Forces every pad trigger to maximum velocity (`127`).
- **`Half Lvl`:** Caps pad triggers at half velocity for ghost notes and dynamics.
- **`Repeat` (`1/4`–`1/32`):** Hold any pad to retrigger it rhythmically at the selected division.
- **`Keys: Pads / Piano`:** Switches your computer QWERTY keyboard between triggering the 4×4 pads and playing the bottom Keybed.

### Pad Utility (`COPY`, `SWAP`, `CLEAR`)
1. Select the source pad.
2. Click **`COPY`**, **`SWAP`**, or **`CLEAR`**.
3. For `COPY` or `SWAP`, switch to any bank (`A`–`D`) if desired and tap the destination pad. Press `Esc` to cancel.

### Color Coding (`Paint Color`)
1. Click **`Paint Color`** in the Pad Matrix toolbar.
2. Choose one of the 5 accent colors (`rose`, `amber`, `sky`, `emerald`, `violet`).
3. Tap pads across any bank (`A`–`D`) to color-code your kit (e.g., rose = kicks, amber = snares, sky = hats, emerald = bass, violet = vocals/chords).
4. Press `Esc` or click **`Paint Color`** again to exit.

### Bulk Editing (`Bulk Select`)
1. Click **`Bulk Select`** to enter multi-select mode.
2. Tap individual pads across banks, or use **`Select Bank`** / **`Clear`**.
3. Apply changes to all selected pads at once:
   - **`Bulk Choke`:** Assign `Off` or `CHK1`–`CHK4` (essential for hi-hat open/closed choke groups or vocal chop cutoffs).
   - **`Bulk Submix`:** Route to `DRM` (Drum/Sampler Bus), `S1` (`Submix 1`), or `S2` (`Submix 2`).
   - **`Bulk Color`:** Apply one accent color to all selected pads.

### Instant Multi-Program Switching (`PROG`)
Use the **`PROG`** bar above the banks to store and switch between multiple complete 64-pad drum programs during a live set or multi-section song:
- Click a program slot to switch kits instantaneously.
- Use **`+ New`**, **`Dup`**, **`Rename`**, and **`Del`** to manage programs.
- Each program preserves its own 64 pads, custom audio buffers, layers, cross-bank links, choke groups, submix routing, and colors.

### Live Loop Pads (Ableton-Style Clip Looping)
Record what you play on keys, drums, or a mic and launch it as a looping clip on a pad, locked to the master transport.

1. Switch the performance mode to **`Live Loop`**. A toolbar appears above the grid.
2. Choose the capture **source**: **`Keys/Synth`**, **`Drums`**, **`Mic`**, or **`USB`**.
3. Choose the **bar length**: **`1B`**, **`2B`**, **`4B`**, **`8B`**, or **`Free`** (you close the take yourself, and it ends on a bar line).
4. Use **`Stop Loops`** (shows the count of active loops) to stop every live loop and cancel any capture in progress.

**Pad lifecycle (all transitions land on bar lines):**
1. **Tap an empty pad:** the pad arms, and recording starts on the next downbeat. If the transport is stopped, the tap starts it.
2. **Capture finishes:** at the chosen bar length the take is committed to the pad (Play Mode `Loop (Toggle)`) and starts looping in sync. For `Free`, tap the pad again to end the take. Only one pad can capture at a time.
3. **Tap a playing or stopped pad:** queues a bar-quantized stop or start, so you can drop parts in and out live while layering drums, bass, keys, and synth on neighboring pads.

**On-pad visual states:**
| Badge | Meaning |
| :--- | :--- |
| **`ARM`** (amber, pulsing) | Armed, waiting for the next downbeat to record. |
| **`REC`** (red, pulsing) | Recording. |
| **`LOOP`** (green/cyan) | Loop is loaded; bright while playing, dim while stopped. |
| **`NEXT`** (pulsing) | A start or stop is queued for the next bar line. |
| **`OVD`** (pink / amber, pulsing) | An overdub pass is armed or recording on top of a playing loop. |

A thin **bar-progress fill** along the bottom edge of the pad tracks the current position in the bar or loop.

> Any pad can also be set to loop manually: in the Sampler `Edit` tab, set **`Play Mode`** to **`Loop (Toggle)`** (see Section 4).

#### Overdub, Undo Ovd & Clear Pad
The Live Loop toolbar adds a **`Replace | Overdub`** toggle plus **`Undo Ovd`** and **`Clear Pad`** buttons.
- **`Replace`** (default): tapping a playing loop queues a stop, as described above.
- **`Overdub`:** tapping a playing loop keeps it playing and arms a new pass that starts on the loop's next downbeat. The pad shows **`OVD`**. When the pass ends (the loop's own length, or tap again to close it on a bar line), the new audio is layered onto the loop. The loop length never changes. Tap during the armed state to cancel and leave the loop untouched.
- **`Undo Ovd`:** restores the loop as it was before the last overdub on the selected pad, swapping it in without stopping playback. Single level; enabled only when the selected pad has an overdub to undo. A new `Replace` take, **`Clear Pad`**, **New Project**, or a **program switch** discards it.
- **`Clear Pad`:** stops the selected loop pad, cancels any capture on it, and resets it to an empty one-shot pad (label `EMPTY`). Enabled when the selected pad is a loop pad.

#### 4/4 Sidechain Pump
The compact **`4/4 Pump`** slider (`0–100%`) in the Live Loop toolbar ducks the sound on every quarter-note beat, locked to the transport tempo and bar grid, for a classic dance-music pumping effect.
- **`0%`** is off (default). Higher values duck deeper.
- **`Target`:** **`Loops`** ducks only the Live Loop pads; **`+Synth`** also ducks the Keybed / synth engine. Drums are not affected.
- The pump runs while the transport plays or any loop is sounding, and is reset when you press **Stop All**.

### 1-Tap Quick Synth Patch Bar (Slots 1–8)
The Keybed header holds a compact row of **8 one-tap synth presets**. Each button shows its slot number (`1`–`8`) and a short label; the slot matching the currently loaded Sound Design preset is highlighted.
- **Load:** tap a slot to switch the synth to that preset instantly (the Sound Design dropdown follows).
- **`Save → Slot`:** load the sound you want, click **`Save → Slot`**, then tap a slot `1`–`8` to store the current preset there. Save mode exits after one assignment (click `Save → Slot` again to cancel). Only catalog Sound Design presets can be stored.
- **`Reset`:** restores the default 8 slots.
- Slots are remembered between sessions on this device.

### Reading Pad Badges
- **`L2`–`L4`:** Number of active layers on the pad.
- **`LNK`:** Pad triggers one or more linked pads simultaneously (cross-bank).
- **`S1` / `S2`:** Pad is routed to `Submix 1` or `Submix 2` (bypassing `Drum Bus`).
- **`CHK1`–`CHK4`:** Choke group assignment.
- **Note badge (e.g., `C3`, `F#4`):** Detected/assigned Keynote root for Keygroup melodic playback.
- **Zone dividers:** Dashed split/quad lines appear when Touch Pad Zones (`Split` or `Quad`) are enabled on that pad.

---

## 4. Sampler, Right-Docked Pad Layers & Simultaneous Play

Open **`Sampler` (`Alt+1`)** to inspect and shape the selected pad.

### `Edit` Tab Controls
- **Sample Loading & Capture:** `Audition`, `Load Audio` (WAV/MP3/OGG/etc.), `Mic Sample` (live input), and `Resample`.
- **Sample Capture Sources (`Mic`, `Resample`, `System`, `USB`):** Pick the capture source in the Sampler recording UI, then record onto the selected pad.
  - **`Mic`:** Live microphone/default input.
  - **`Resample`:** Records the app's own output.
  - **`System`:** Captures computer audio via Chromium's tab/screen sharing prompt. In the share dialog, choose a tab, window, or screen and **enable *Share audio*** (the video track is discarded). If audio sharing is not enabled, no sound is captured.
  - **`USB`:** Raw stereo capture from an audio interface chosen in the **USB device picker**, with echo cancellation, noise suppression, and auto-gain control all disabled so the signal stays clean.
- **`USB / Folder` Sample Browser:** Browse samples from a local or USB drive folder and load them straight onto the selected pad.
  1. Click **`USB / Folder`** and pick a folder. Chromium uses `showDirectoryPicker()`; browsers without it fall back to a folder-input picker.
  2. **Search/filter** by name or narrow by subfolder.
  3. **Preview** any file before committing.
  4. Click **`Load to Pad`** to decode it onto the selected pad.
  - Limits: up to **500 audio files** are listed per folder, and files larger than **50 MB** are skipped.
- **Destructive Waveform Edits:** `Reverse`, `Normalize`.
- **Playback & DSP Parameters:** `Tune`, `LP Filter`, `Pad Gain`, `Decay`, `Pan`, `Start Trim`.
- **Routing & Triggering:**
  - **`Choke Group`:** `Off` or `Mute Grp 1–4`.
  - **`Play Mode`:** `One-Shot` (plays full sample), `Note-On` (plays while held), or `Loop (Toggle)` (each trigger starts or stops a looping clip on the next bar line, synced to the transport; this is what Live Loop pads use).
  - **`Pad Submix`:** `Drum Bus`, `Submix 1`, or `Submix 2`.
  - **`Pad Color`:** Set the pad's accent color (`rose`, `amber`, `sky`, `emerald`, `violet`).
- **Keynote & Pitch Detection:** Set **`Keynote`** root (`C1`–`C6`) manually or click **`Detect`** (YIN pitch detector) so **Keygroup** mode plays the sample accurately in tune across the Keybed and Piano Roll.
- **Perform FX Strip:** 8 real-time performance macro controls (also controllable via hardware `MIDI CC 20–27`).

### `Chop Flip` Tab
Slice the selected pad's sample inline without leaving the Sampler view.

### Right-Docked `Layers` Sidebar (Up to 4 Layers + Cross-Bank Linking)
Click **`Layers (N)`** in the right-hand sidebar (next to `Q-Links`) or click the **`Layers`** button in the Sampler header to open the docked Layer Editor:

1. **Layer Play Mode:**
   - **`Stack`:** All enabled layers trigger together on every hit.
   - **`Cycle`:** Round-robin cycles through enabled layers one per hit.
   - **`Velocity`:** Triggers only layers whose `Min Vel`–`Max Vel` range matches the hit velocity.
   - **`Random`:** Picks one enabled layer randomly per hit.
2. **Touch Pad Zones:**
   - **`Off`:** Clicking/tapping anywhere on the pad fires according to Play Mode.
   - **`Split`:** Left half of the pad triggers Layer 1; right half triggers Layer 2.
   - **`Quad`:** Four quadrants of the pad independently trigger Layers 1–4.
3. **Editing Layers (up to 4 per pad):**
   - Add, enable/disable, or remove layers.
   - Choose **`Source`**: `Self` (the pad's own sample) or any other pad (`A01`–`D16`).
   - Adjust per-layer **`Level`** (`0%` cleanly silences the layer), **`Semi`** (semitone offset), **`Start`**, **`Min Vel` / `Max Vel`**, and **`Delay`** (ms, ideal for flam/humanized layering).
4. **Simultaneous Play (Cross-Bank Link):**
   - Add target pads from any bank (`A01`–`D16`) to fire in lockstep whenever the primary pad is struck.
   - Links are cycle-safe, and Keygroup melodic playback automatically skips links so chords/notes never cause feedback loops.

### Selective Per-Pad FX & Modular Plugin Rack
Route only the pads you choose through a modular `AudioWorklet` FX plugin, keeping drums dry.

- **`Send to Pad FX`:** Per-pad toggle in the Sampler. Pads with it enabled show an **`FX`** badge on the pad matrix.
- **Scope toggle:** In the Pad FX rack, **`All Pads`** processes every pad; **`Selected Pads (N)`** processes only the pads with `Send to Pad FX` enabled.
- **Built-in plugins:**
  - **`Bitbratz`:** Primary knobs `SmpRate` (sample-rate decimation), `Bits` (bit-depth quantization), `Mix` (dry/wet). **`Shift`** knobs: `Filter` (resonant low-pass), `Stutter` (transient-triggered buffer repeat), `Seq` (tempo-synced 6-step modulation sequencer).
  - **`GenLoss`:** Primary knobs `Wow` (slow pitch drift), `Saturate` (tape saturation), `Volume` (output level). **`Shift`** knobs: `Flutter` (fast pitch jitter), `Failure` (random signal dropouts), `Model` (12 tape/media EQ presets, e.g. `4-Track`, Cassette, VHS, Dictaphone, Reel-to-Reel).
- **`Shift`:** Toggles the rack between the 3 primary knobs and the 3 shifted knobs.
- **`Bypass`:** Passes audio around the active plugin without removing it.
- **`Import .js Plugin`:** Load a community `AudioWorkletProcessor` `.js` file (**512 KB max**); it appears in the plugin list beside the built-ins.
- **Export:** Offline WAV export renders Pad FX. The HTML5 Mobile fallback engine has no `AudioWorklet` path, so it plays **dry**.

### Video → 16-Pad Beat Kit
Turn any video's soundtrack into a playable kit. In the Sampler, click **`Video → Kit`**:

1. **Load a video:** drop or pick an `.mp4` / `.mov` / `.webm` file, or capture live from your camera + mic (up to 30 s).
2. **Analysis:** files up to 18 MB are analyzed by **Gemini AI** (`POST /api/ai/video-to-kit`); larger files, or any AI failure or missing `GEMINI_API_KEY`, fall back automatically to the built-in **Local DSP** analyser.
3. **Pick a target bank** (`A`–`D`) and optionally tick **load starter pattern**, then **Apply**.

The decoded audio is sliced onto up to 16 pads of that bank. Each pad gets a name and label, slice start/end, tune, decay, filter cutoff, gain and pan, plus a small thumbnail frame from the video shown faintly behind the pad label. The starter beat fills the active sequence's pad tracks. The whole import is **one Undo step**.

### Extract MIDI from a Pad
Click **`Extract MIDI`** in the Sampler to transcribe the selected pad's sample (trim region respected). Pitched notes are sent to Gemini (`POST /api/ai/audio-to-midi`), falling back to a local monophonic pitch tracker, and land as a new keys track with one MIDI clip on the multitrack Timeline (a timeline is created if none exists). A toast reports `Extracted N MIDI notes (Gemini AI / Local DSP)`.

> **Tip:** Right-side **`Q-Links`** offers 6 parameter pages (`Pad`, `Synth`, `FX`, `Perf`, `Mix`, `Harm`) with an `Auto` indicator when Mixer automation is active.

---

## 5. Chop Studio & Suno WAV Sampling Workflow

Open **`Chop Studio` (`Alt+2`)** to trim, time-stretch, slice, and convert audio into MPC pad programs.

### Importing & Preparing Samples
1. Drag and drop an audio file or click **`Import Audio`**.
2. **Large-Sample Guardrail (`>60s`):** If you load a full-length track (such as a 3-minute Suno `.wav` export), Chop Studio displays a warning banner with a one-click **`Crop to Selection`** button so you can isolate a 4–8 bar loop immediately and keep memory usage lean (undo history is capped at `256 MB`).
3. Adjust the waveform Start/End trim handles and use the prep toolbar:
   - **`Crop`** — Trim audio to the selected region.
   - **`Time Stretch` (WSOLA)** — Stretch by **`BPM`**, **`Beats`**, or **`Ratio`** without changing pitch.
   - **`Normalize`**, **`Reverse`**, **`Fade In` / `Fade Out`**.

### Slicing & Building a Program
1. Choose a Chop Mode:
   - **`Manual`:** Click/tap the waveform to place slice markers.
   - **`Threshold`:** Auto-slice by transient sensitivity.
   - **`Regions`:** Equal divisions (e.g., 8 or 16 slices).
   - **`BPM`:** Grid-aligned slices locked to tempo.
   - Enable **`Zero-cross snap`** to align slice points to zero-crossings and avoid clicks.
2. In **`New Program`**:
   - Set **Program name**, **Start bank** (`A`–`D`), **`Choke group`** (`Off` or `CHK1`–`CHK4`), **Attack / Release**, and **`Auto-crop to trim region`**.
   - Optionally assign to a sequencer track, then click **`Do It`**.
3. Use the **Rearrange Strip** to audition or reorder slices, choose **`Target bank` (`A`–`D`)** (note: Bank `D` overflows extra slices to Bank `C` with an on-screen notice), and click **`Send to Sequencer`** or **`Export WAV`**.

### Best-Practice Suno AI / Stem Sampling Workflow
For full Suno `.wav` tracks:
1. Split the stereo mix into 4 stems (`drums`, `bass`, `other`, `vocals`) before importing (e.g., with Demucs or Moises) so you can process clean melodic and drum layers separately.
2. Load a 4-bar downbeat-aligned loop into **Chop Studio**, verify tempo with **Time Stretch**, slice into 8 or 16 regions with **Zero-cross snap** + **`CHK1`**, and send to Bank `A` or `B`.
3. Load clean one-shot notes (`bass`, `bell`, `synth`) into **Sampler**, click **`Detect`** on **Keynote**, and play them melodically from the **Keybed** or **Piano Roll** in **Keygroup** mode.

---

## 6. Sequencer, Playlist, Scenes, Flow & Multitrack Timeline

Open **`Sequencer` (`Alt+3` or `F6`)** and choose one of 6 views:

| Sub-Tab | Purpose |
| :--- | :--- |
| **`Grid`** | Classic MPC 16/32/64-step drum pattern editor (`1B` / `2B` / `4B`, `×2 Double`, `Rec Chords`, `Resample → Pad`, `Layer with` / `Merge Down`, `Export WAV`). |
| **`Playlist`** | LoopCraft-style horizontal clip and pattern arrangement view. |
| **`Song`** | Sequence block-chaining list for structured linear arrangements. |
| **`Scenes`** | Live Scene Launcher for triggering full sections (including scenes sent from Harmony Lab). |
| **`Flow`** | Transition-based live performance arrangement (`SongFlowView` + `TransitionInspector`). |
| **`Timeline`** | Full multitrack `ArrangementTimeline` + `TakeTimeline` workstation. |

### Multitrack `Timeline` Features
- **Audio Tracks:** Record microphone/line audio directly onto timeline lanes, calibrate audio latency, manage multiple **Take Lanes**, comp phrases in **Phrase Comping**, and edit timing/loops in the **Audio Loop Editor**.
- **MIDI Overdub:** Record and layer MIDI performances onto instrument/drum tracks.
- **`Bounce → Chop`:** Click **`Bounce → Chop`** on any timeline track to render that track offline into a stereo WAV sample and load it straight into **Chop Studio** for re-slicing and flipping.
- **`Extract MIDI` (Audio → MIDI):** On an audio track with a recorded take, click **`Extract MIDI`** to transcribe the latest take (or a chosen take lane) into a new keys track with a MIDI clip aligned to the take's start. Uses Gemini AI with an automatic Local DSP fallback.

---

## 7. Piano Roll, Synth & AI, and Torus Matrix

### `Piano Roll` (`Alt+4` or `F7`)
- **Tools:** `Draw`, `Select`, and `Erase` pointers, plus grid **`Snap`**.
- **Scale Highlighting:** Pick a **Scale** and **Root** note to highlight in-key rows.
- **Target Switcher:** Edit notes for **`Synth`**, **`Harmony Lab`**, or **`Keygroup`** (plays the currently selected pad chromatically using its Keynote root).
- **Editing Actions:** `Duplicate` (`Ctrl+B`), transpose (`-12`, `-1`, `+1`, `+12` or `↑`/`↓` and `Shift+↑`/`Shift+↓`), `Quantize`, `Clear`, and drag velocity stems in the bottom Velocity lane.

### `Synth & AI` (`Alt+5`)
- Built-in procedural Web Audio synthesizer with ADSR, filter, modulation, and the **Sound Design Catalog** (including the 12 EDM patches: *Electronight*, *Acid Party*, *Alive Mau5*, *Angry Man*, *Asperas Helix*, *Black Ashes*, *Brass Carnival*, *Brazilian Flow*, *Broken Bits*, *Catch Me*, *Chasing Car*, and *Coin Sweeper*).
- **Send Synth to Pads:** Render any synth preset directly onto **`1 Pad`**, **`8 Pads`** (auto-mapped `C D E F G A B C`), or **`16 Pads`**.

### `Torus Matrix` (`Alt+6`)
- Interactive XY harmonic/drone surface for evolving chords, textures, and live performance swells.

---

## 8. Harmony Lab & Standard MIDI Import

Open **`Harmony Lab` (`Alt+8`)** to generate progressions, basslines, arpeggios, and live drum backing:

1. **Configure Musical Context:** Choose `Key`, `Scale`, `Style`, `Fuse with` (genre fusion), `BPM`, `4` or `8` bars, and `Follow style key`.
2. **Arrange Patterns:**
   - **Chord Palette & WaivOps Chord Rhythms**
   - **42 Arpeggiator Patterns**
   - **32 Magenta Live Drum Grooves**
   - **12 EDM Synth Instruments** + **Full Song Template** / **Load Full Demo**.
3. **Standard MIDI Import (`Import MIDI`):**
   - Click **`Import MIDI`** and choose a `.mid` / `.midi` file (guarded up to `8 MB` and `25,000` Note-On events).
   - Extracted drum grooves and chord rhythms appear under the **`Imported MIDI`** `<optgroup>` in the drum and chord rhythm dropdowns.
   - Click **`Clear`** to remove imported MIDI patterns and restore preset control.
4. **Send to Your Project:**
   - **`→ Piano Roll`:** Push generated notes to the Piano Roll editor.
   - **`Export MIDI`:** Download a Standard MIDI file.
   - **`Send to Scene`:** Push to **Scenes** as `New`, `Replace`, or `Duplicate`, with independent toggles for **`Chords`**, **`Arp`**, **`Bass`**, and **`Drums`**.

---

## 9. Mixer, Submixes & Automation

Open **`Mixer` (`Alt+7` or `F9`)** for gain staging, submix routing, and automation:

- **Automation Mode:**
  - **`OFF`:** Ignore recorded automation.
  - **`READ`:** Play back recorded Q-Link and mixer automation lanes.
  - **`TOUCH`:** Record live fader and Q-Link movements during playback.
  - Inspect or clear lanes in **Recorded Automation Lanes**.
- **Audio Output Controls:** Switch between **`Web Audio`** and **`Mobile <audio>`** fallback, or click **`Test Chime`**.
- **Master & Submix Buses:**
  - **`Sampler Bus`** (default bus for all pads on `DRM`)
  - **`AI Synth Bus`**
  - **`Submix 1`** and **`Submix 2`** (independent stereo submix faders that bypass `Sampler Bus` and feed directly into `Master Out`, preserved identically in offline WAV export)
  - **`Master Out`**
- **Per-Pad Bank Strips & Timeline Strips:** Adjust gain, pan, mute, and click the **`DRM` / `S1` / `S2`** pills to route any pad to `Sampler Bus`, `Submix 1`, or `Submix 2`.

### AI Mix & Automation Coach (3-Band EQ + A/B + Undo)
Every multitrack Timeline track strip has a **3-band EQ** (`Lo` low shelf @ 120 Hz, `Mid` peak @ 1 kHz, `Hi` high shelf @ 8 kHz, ±12 dB). The **`AI Mix Coach`** panel suggests gain, pan and EQ for every track:

1. Build or load a multitrack Timeline, then open **`AI Mix Coach`** (or click **`Analyze`**). A 4-bar loop is bounced and sent to `POST /api/ai/mix-assist`; if Gemini is unavailable the **Local DSP** coach (track-role presets plus tonal-balance analysis of the bounce) is used instead.
2. Click **`Apply Mix`** to write the suggested gain, pan and EQ onto the tracks. Your original values are snapshotted first.
3. Use **`A/B Compare`** (`Original` ⇄ `AI Mix`) to switch live between your mix and the suggestion without losing either.
4. **`Undo`** restores your original mix and clears the A/B state. Each apply, toggle and undo is also a normal Undo/Redo step.

### Mixer `I/O` View (Multi-Channel Routing)
Use the **`Mix | I/O`** toggle at the top of the Mixer to switch to the routing view for sending tracks to separate outputs of a multi-channel interface or virtual loopback driver (e.g. BlackHole, VB-Matrix, PipeWire):

- **Output Mode:** `Off` (no multi-channel routing), `Main mix (1-2)` (stereo master on channels 1–2), or `Main + tracks` (master on 1–2 plus routed tracks on their assigned channels).
- **Output Device:** Choose the output device from the list (applied with `setSinkId`; Chromium-based browsers).
- **Active Channels:** A summary shows the active output channel assignments and the total number of active output channels.
- **Per-track `AUDIO OUT`:** Each track strip can send to `Main 1-2`, a mono output (`USB 3`–`USB 26`), or a stereo pair (`USB 3-4`, `USB 5-6` … `USB 25-26`). Sends are post-fader and post-pan.
- **`Direct (skip Main 1-2)`:** Removes the track from the main mix so it appears only on its assigned output. Direct outs bypass Master Volume, Master FX, and Resample. On 2-channel devices, Direct outs fall back safely to `1-2`.

---

## 10. Hardware MIDI Controllers (Akai MPK mini IV) & MIDI Sync

Click **`MIDI`** in the Transport Bar to open MIDI Settings:

1. **Device & Port Routing:** Select your controller (Akai MPK mini IV profile or generic/legacy MIDI) and configure port and MIDI channel isolation so keyboard keys drive the Keybed/Synth while hardware pads trigger the 4×4 Pad Matrix.
2. **Default Hardware Mapping:**
   - **MIDI Notes `36–51`:** Trigger pads `01–16` of the currently active Bank (`A`–`D`).
   - **MIDI `CC 20–27`:** Control the 8 **Perform FX** strip macros (default) or the active Pad FX plugin (see **K1–K8 Knob Target** below).
   - **`K1–K8 Knob Target (CC20–27)`:** Chooses what the eight knobs control. **`Perform FX`** drives the Perform FX strip; **`Pad FX Plugin`** drives the active Pad FX plugin (pick the plugin in **Sampler → Edit**). Mapping: **K1–K3** = the 3 primary parameters, **K4–K6** = the 3 `Shift` parameters, **K7** = `Mix` / `Volume`, **K8** = `Bypass` (on at 50% or higher). With the Pad FX target, knobs honor the **`Knob Pickup`** setting: in **`Pickup (Wait for match)`** mode (soft-takeover), a knob changes a parameter only after it reaches the parameter's current value, so there are no sudden jumps; **`Immediate`** applies the knob position right away.
3. **`MIDI In Port Mode`:** `Specific port` listens to only the selected input port; `All ports` merges every connected MIDI input.
4. **`MIDI In Channel`:** `All` accepts every channel, or choose `Ch 1–16` to accept messages on that channel only.
5. **`Program Change (0xC0)`:** When enabled with the toggle in MIDI Settings, Program Change messages switch **Drum Programs** when received on the pad channel, or **Synth presets** when received on keyboard channels.
6. **`Pad LED Feedback` & `LED Output Port` (optional):** Off by default. When enabled, Live Loop states (recording, playing, stopped) are sent as MIDI to the chosen **`LED Output Port`** (`Auto / Off` sends nothing) so compatible pad controllers can mirror them. Results are controller-dependent: only controllers that accept pad LED messages over MIDI will light up.
7. **MIDI Clock Sync:** Enable MIDI Sync when locking tempo/transport to external hardware or a host DAW.

### Raspberry Pi USB-C Device / Host Mode (Optional Hardware Build)
When MPC Key Studio runs on a Raspberry Pi (Linux, served by `server.ts`), open **MIDI Settings → `USB Hardware Mode`** and choose:

- **`Device (computer/iPad)`:** The Pi's USB-C port becomes a USB gadget exposing a **26-channel UAC2 audio interface + USB MIDI** to a computer or iPad.
- **`Host (keys, drives, audio)`:** The gadget is torn down and the port switches to host role for USB keyboards, flash drives and audio interfaces.

The toggle calls `POST /api/system/usb-mode`, which runs `scripts/usb-mode.sh` (needs root, plus the `dwc2` / `libcomposite` kernel modules — add `dtoverlay=dwc2` to `/boot/firmware/config.txt`). The status line shows the detected mode. On Windows/macOS the setting reports "unsupported" and does nothing.

---

## 11. Saving, Autosave, WAV Export & FL Studio Export

- **Browser Autosave (IndexedDB):** Changes autosave locally in the background. Keep large audio imports trimmed via **Chop Studio** (`Crop to Selection`) to stay comfortably within browser storage quotas.
- **Portable Project Files (`.mpc.json`):**
  - Click **`Save`** in the Transport Bar to download a self-contained `.mpc.json` file (includes patterns, timeline tracks, multi-program slots, custom audio buffers, pad layers, cross-bank links, choke groups, colors, and submix levels).
  - Click **`Load`** to restore a `.mpc.json` file in any browser or offline portable build.
- **WAV Export:**
  - Live capture via **`Rec WAV`** in the Transport Bar, or offline WAV export from **Sequencer (`Grid`)**, **Chop Studio**, and **Song / Flow** (offline rendering preserves pad layers, simultaneous links, mutes, and `Submix 1` / `Submix 2` routing).
- **FL Studio Export:** Open **`FL Studio Export`** to generate a bundle with MIDI clips, rendered WAV stems, and a project manifest ready to import into FL Studio.

---

## 12. Complete Keyboard Shortcuts & Quick Reference

### 4×4 Pads & Keybed (QWERTY)
| Shortcut | Action |
| :--- | :--- |
| `1` `2` `3` `4` | Trigger Pads `13–16` (top row) when QWERTY focus = `Pads` |
| `Q` `W` `E` `R` | Trigger Pads `9–12` |
| `A` `S` `D` `F` | Trigger Pads `5–8` |
| `Z` `X` `C` `V` | Trigger Pads `1–4` (bottom row) |
| `Tab` → `QWERTY Focus` | Toggle QWERTY focus between `Pads` and `Piano` |
| `A–;` / `W E T Y U O P` | Play white / black keys when QWERTY focus = `Piano` |
| `Z` / `X` (Piano focus) | Octave Down / Octave Up |

### Transport & Editing
| Shortcut | Action |
| :--- | :--- |
| `Space` | Play / Stop (also cancels a running count-in) |
| `Ctrl+Z` | Undo |
| `Ctrl+Shift+Z` / `Ctrl+Y` | Redo |
| `M` | Toggle `PAD MUTE` mode |
| Hold `Backspace` / `ERASE` | Hold-to-Erase: while playing, hit or hold a pad to erase hits at playhead |
| `Shift+Click` (with `ERASE`) | Clear that pad's entire track in the active sequence |
| `?` | Open Keyboard Shortcuts modal |
| `Esc` | Close dialogs or cancel pending `COPY` / `SWAP` / `Paint Color` / `Bulk Select` |

### Piano Roll & Pattern/Song Mode
| Shortcut | Action |
| :--- | :--- |
| `Ctrl+B` | Duplicate selected notes (or all notes) into the next bar |
| `↑` / `↓` | Transpose selected notes by ±1 semitone |
| `Shift+↑` / `Shift+↓` | Transpose selected notes by ±1 octave |
| `Delete` / `Backspace` | Delete selected notes |
| `Ctrl+A` | Select all notes (`Esc` clears selection) |
| `L` / `Shift+L` | Switch `PATTERN` ↔ `SONG` playback (`Shift+L` when QWERTY focus = `Piano`) |

### Workspace Views
| Shortcut | Workspace |
| :--- | :--- |
| `Alt+1` | `Sampler` |
| `Alt+2` | `Chop Studio` |
| `Alt+3` or `F6` | `Sequencer` |
| `Alt+4` or `F7` | `Piano Roll` |
| `Alt+5` | `Synth & AI` |
| `Alt+6` | `Torus Matrix` |
| `Alt+7` or `F9` | `Mixer` |
| `Alt+8` | `Harmony Lab` |
