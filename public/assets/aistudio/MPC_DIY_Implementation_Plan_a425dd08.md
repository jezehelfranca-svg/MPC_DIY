# MPC DIY implementation plan
## Perform a song with the MPK mini IV, then edit it on a timeline

**Project** · [MPC_DIY](https://github.com/jezehelfranca-svg/MPC_DIY)  
**Baseline** · [0711d6e](https://github.com/jezehelfranca-svg/MPC_DIY/tree/0711d6e9f8ff5b1cb28b1e42d33f896dcdb425af) · 12 December 2026  
**Status** · Proposed implementation. The standalone Song Flow prototype and Night Line files are reference material. The repository has not been changed.

**First release goal** — Load Night Line, play the keyboard and pads together, change song sections from Bank B, capture the route, replay it and export the same performance order to WAV. A player without a controller can complete the same workflow on screen.

## 1. Release sequence

| Release | Pull requests | What the musician can do | Exit test |
|---|---|---|---|
| 1 · Perform | 01–06 | Use the MPK, build a branching song, launch scenes, capture the route and bounce it | A 64-bar plan and a manually shortened take both replay and export correctly after reopening |
| 2 · Compose and edit | 07–10 | Send Harmony Lab parts to a scene, record MIDI, edit a take on a multitrack timeline and automate the mix | Change the final chorus alone, undo it, restore it and export separate MIDI tracks and aligned stems |
| 3 · Record and sync | 11–13 | Add recorded audio, work with loops and synchronize external equipment | Record an overdub, realign it, reopen the session and verify sync against an external device |

**Priority decision.** Ship Release 1 independently. It addresses the current note-routing conflict and makes Flow useful for an entire performance. The first take captures section decisions. Live keyboard notes, finger drumming and knob movement become editable recordings in Release 2. Keep the existing live master recording available throughout.

**Planning assumptions.** Use the existing React, TypeScript, Web Audio and Web MIDI stack. Keep the single-file offline build. Release 1 uses 4/4, one project tempo per take, one-bar launch quantization and existing sequence lengths. Keep manual controls available when MIDI is unavailable. Revisit tempo changes, odd meters and other launch intervals after the first release.

## 2. What changes in the app

| Area | Baseline behavior | Planned change |
|---|---|---|
| Controller | The handler subscribes to every input. With Synth Engine selected, pitches 36–51 trigger pads regardless of input channel. | Choose performance and control ports separately. Route by device, channel, message and current mode. |
| Sequencer | Grid, Song and Flow present the current patterns and block order. | Retain all three. Add a Scenes launcher and a Timeline tab. |
| Flow | Dragging reorders blocks. The final arrow returns to the first block. | Preserve this behavior for legacy arrangements. In graph mode, edit connections separately from node positions. |
| Playback | The scheduler advances through repeats and wraps to the first block. WAV export traverses a finite list. | One transition engine serves live playback, timeline capture and finite rendering. |
| Harmony Lab | Chords, bass, arp and drums use a local preview scheduler and MIDI export. | Send enabled parts directly into the project at their original timing. |
| Recording | Pad and chord recording already use the sequencer. The short timing history supports quantization. | Add durable takes with scene entries, then record MIDI and automation lanes. |
| Mixer | Project state stores drum, synth and master levels. | Add separate track strips, sends and aligned stems while retaining current bus controls. |

### Navigation and feedback

- **Grid** edits notes, steps, velocity and patterns. **Song** retains the simple ordered block list.
- **Scenes** shows the eight performance slots, active layers and bank assignments. Clicking a scene launches it. A separate edit button opens its contents.
- **Flow** gets Edit and Perform modes. Edit adds, moves and connects nodes. Perform queues launches. Show the current section, bar within section, repeat count, queued target and transition bar.
- **Timeline** opens a captured take. Release 1 shows section boundaries and supports replay. Release 2 adds independent clips, tracks and editing.
- **Transport** displays one playback source at a time — Pattern, Song, Flow or Take. Switching screens must preserve the running transport. Stop and Panic remain visible.

## 3. Reference composition and transition rules

Use **Night Line** as the first working song. Each eight-bar scene contains two four-bar blocks in the reference project. A scene is a reusable group of blocks. A graph node is one occurrence of a scene with its own exit rules. The same scene may appear at several nodes.

~~~mermaid
flowchart TD
    I["Intro · 4 bars"] --> V["Verse · 8 bars"]
    V --> L["Lift · 4 bars"]
    L --> C["Chorus · 8 bars"]
    C -->|First pass| V
    C -->|Second pass| B["Bridge · 8 bars"]
    C -.->|Skip bridge on exit| F["Final chorus · 8 bars"]
    B --> F
    F --> O["Outro · 4 bars"]
    O --> E["End"]
~~~

| Scene | Start bar, counted from 1 | Source blocks in Night Line | Primary action |
|---|---|---|---|
| Intro | 1 | 1 | Start with keys and arp |
| Verse | 5, 25 | 2–3, reused at 7–8 | Bring in rhythm section |
| Lift | 13, 33 | 4, reused at 9 | Build into chorus |
| Chorus | 17, 37 | 5–6, reused at 10–11 | Return to Verse once |
| Bridge | 45 | 12–13 | Switch to half-time |
| Final chorus | 53 | 14–15 | Use the fuller variation |
| Outro | 61 | 16 | Finish after bar 64 |

**Default duration** — 64 bars × 4 beats × 60 ÷ 96 BPM = 160 seconds, excluding effect tails. For one, two or three verse-to-chorus passes, the expected totals are 44, 64 and 84 bars with the bridge, or 36, 56 and 76 bars without it.

### Rules the musician can rely on

1. Stop takes precedence over all pending actions. Cancel future scheduled voices and clear the queue. Panic also releases held notes, repeats, sustain and pitch bend.
2. A scene launch takes effect at the next bar whose first event has not yet been committed to the audio clock. Display the actual target bar immediately. A second tap on the queued scene cancels it. A different tap replaces it.
3. Hold repeats the whole active scene. Releasing Hold restores the normal exit at the end of the current pass. A manual launch clears Hold. A held repeat does not consume the programmed return count.
4. At a natural scene boundary, finish local repeats, then evaluate the counted return, then the chosen default or alternate exit. Increment the return counter only when that edge is traversed. Manual jumps preserve counters. Starting a new performance resets them.
5. End stops new musical events. Allow configured audio tails to decay. A live-only loop can continue until the player exits. Export needs a finite plan or a completed take.
6. Validate graph references, duplicate IDs, missing exits and reachable cycles. A counted return is valid if it has a finite fallback. Report an unbounded path with its node names. Never truncate an export silently.

## 4. Controller setup and routing contract

Create a spare MPK mini IV **User preset**. Use Shift + Plugin/DAW to select it, Shift + Loop for Global settings, Shift + Oct − for Program Edit and Shift + Oct + to save. Set MidiCh to 1, PadCh to 10, Toggle off, pads to Note mode and knobs to absolute 0–127. These are proposed assignments. Confirm the actual messages in the input monitor.

| Input | Assignment | App response |
|---|---|---|
| MIDI Port, channel 1 | Keyboard, all pitches | Play the selected synth or keygroup, including pitches 36–51 |
| MIDI Port, channel 10 | Bank A, notes 36–43 | Play eight mapped sounds on the selected drum program |
| MIDI Port, channel 10 | Bank B, notes 44–51 | In Perform mode, launch scenes or toggle Hold. In Kit mode, play pads 9–16. |
| MIDI Port, channel 1 | CC1, CC64, 14-bit pitch bend | Modulation, sustain and pitch bend on the armed instrument |
| MIDI Port, channel 1 | K1–K8, CC20–27 | Preserve the current eight Performance FX assignments |
| Software Control Port | Learn Play/Stop, Record, Overdub, Loop and Undo | Dispatch one command per press. Ignore release messages and prevent instrument playback. |

| Physical pad | Bank A sound | Bank B in Perform mode |
|---|---|---|
| 1 | Kick | Intro |
| 2 | Snare | Verse |
| 3 | Closed hat | Lift |
| 4 | Open hat | Chorus |
| 5 | Clap | Bridge |
| 6 | Rim | Final chorus |
| 7 | Low tom | Outro |
| 8 | Crash | Hold on/off |

The sounds above are a suggested **custom** map. For the stock A kit, map the eight hits to A02, A03, A05, A06, A04, A07, A09 and A12 in order. Preserve the existing consecutive pad map as a selectable legacy profile. Hardware Bank A/B and software drum program banks are independent.

**Knob order** — K1 low-pass, K2 high-pass, K3 stutter, K4 cutter, K5 reverb, K6 dub delay, K7 tape stop, K8 lo-fi. In Release 2, add Mixer, Synth, Sampler and Harmony pages. For absolute encoders, wait until the physical value crosses the stored value before applying it. Show the direction needed to pick up the control.

**Port policy** — Use the MIDI Port for performance. Test the Software Control Port for generic transport learning. Keep DAW, Plugin and DIN ports unselected unless explicitly assigned. Do not assume transport note numbers or proprietary display feedback. If a button sends no usable event, keep the on-screen action available and mark that mapping unverified.

## 5. Data model and playback architecture

All names below are proposed additions. Keep the existing sequence, layer and audio asset data as the basis of the first release.

| Record | Minimum fields | Ownership |
|---|---|---|
| ControllerProfile | Device identity hints, input roles, note map, CC map, transport bindings, pickup mode | Local settings. Recheck names and IDs on reconnect. |
| Scene | ID, name, ordered block references, color, optional explicit length | Project. Use the existing layer-stack duration and block repeat logic by default. |
| FlowNode | ID, scene ID, local repeats, canvas position | Project. Moving a node never changes playback order. |
| Transition | ID, source node, target node or End, rule, limit, priority | Project. One default exit and optional counted or conditional exits per node. |
| FlowState | Current node, local tick, return counts, pending launch, hold, scheduled-through tick | Runtime only. Clear when playback stops. |
| Take | ID, tempo, start and end ticks, source revision, ordered section spans, later note and automation events | Project. Preserve the performance when source material changes. |
| Clip instance | Track ID, source revision, start tick, source offset, length, gain and mute | Timeline. Edits can affect one occurrence or a linked source. |

Use 480 ticks per quarter note, matching the Harmony MIDI writer default. In 4/4, a bar is 1,920 ticks and a sixteenth is 120 ticks. Convert Harmony Lab beat values at the boundary, retaining fractional timing until final rounding. Apply groove once. Store the audible result of humanization or the exact generation settings and seed needed to reproduce it.

~~~mermaid
flowchart TD
    M["MIDI and on-screen actions"] --> R["Command router"]
    G["Flow rules and current state"] --> T["Transition engine"]
    R --> T
    T --> S["Timed section spans"]
    S --> A["Live audio scheduler"]
    S --> C["Take and timeline"]
    C --> P["Resolved performance events"]
    S --> P
    P --> W["WAV and stems"]
    P --> D["Multitrack MIDI"]
~~~

**Clock ownership.** Use the existing AudioContext clock and lookahead logic. The current scheduler wakes every 25 ms and looks ahead 100 ms. A launch that arrives after the next bar has been scheduled must show the following eligible bar. UI animation follows the clock. It never triggers notes. Offline render and live playback must use the same section resolution and event expansion.

**Capture semantics.** Record the actual transition time and source offset, including early exits. Store a half-open range from start tick through the tick immediately before end tick. On manual Stop, end the take at the transport position. Do not copy the prototype’s whole-bar rounding into production. Store a new take for each pass. Keep source revisions and referenced sample assets alive while any take uses them.

**Compatibility.** Keep V1 import and the existing ordered Song workflow. Load V1 blocks as a linear arrangement with the existing live loop and one-pass export. Never infer repeated sections from names during general import. Offer explicit grouping and a separate Night Line example preset. Write V2 only after a successful migration and keep a recoverable V1 copy. Reject unsupported future schemas without overwriting the stored project. Offer V1 export only when the selected arrangement can be represented faithfully.

## 6. Implementation backlog

Paths are relative to the repository root. Files marked **new** are proposed. Keep each pull request independently testable and merge in the order below. PR 03 can start after PR 01 while controller testing continues.

**Dependencies** — PR 04 needs PR 03. PR 05 joins the controller work from PR 02 with the playback engine from PR 04. PR 06 depends on that combined workflow. Build PRs 07–10 in sequence. PR 11 depends on the timeline and mixer. PR 12 depends on recorded audio support. PR 13 can proceed independently after PR 06.

### Release 1 · Perform

#### PR 01 — Establish regression tests and a reference song

- [ ] Add a small fixture under `src/engine/flow/fixtures/` **new** using the Night Line sequence order and a separate explicit grouping map. Keep the full sample project available for manual QA.
- [ ] Test existing `sequencerLogic.ts`, `projectStore.ts`, `transportClock.ts` and `wavExporter.ts` under `src/engine/`. Cover layered loops, muted layers, repeats, missing references and save/reload.
- [ ] Record baseline results for the build commands in section 7. Log unrelated failures before changing the engine.

**Pass when** the current project loads with zero warnings, 11 unique sequences and 16 blocks. The one-pass schedule for this fixture contains 1,024 sixteenth-note positions over 64 bars at 96 BPM. Existing V1 projects still open and play.

#### PR 02 — Separate MIDI performance from transport

- [ ] Extract the Web MIDI effect in `src/App.tsx` into `src/engine/midi/router.ts`, `profiles.ts` and `src/hooks/useMidiInputs.ts` **new**. Create `src/components/MidiSettings.tsx` **new** with a live event monitor, profile selector, Learn, clear mapping and Panic.
- [ ] Normalize note-on velocity zero to note-off. Track each held input by port, channel and pitch. Retain its original destination until release, including during bank, target and mode changes.
- [ ] Route pads through the existing `handlePadDown` and `handlePadUp` lifecycle. Route the keybed through `triggerNoteOn` and `triggerNoteOff`. Keep CC20–27 linked to `src/engine/performFx.ts`. Consume learned control events before instrument routing.
- [ ] Add sustain, bend, hot-plug cleanup and a per-device mapping store. Remove listeners on unmount. On disconnect, release voices owned by that port. Preserve mouse and computer keyboard controls.

**Pass when** simultaneous channel 1 and channel 10 note 36 produce a pitched note and a drum independently. Releasing the pad leaves the key sounding. Changing banks during a roll does not leave a repeat running. Each learned transport press causes exactly one action.

#### PR 03 — Add scenes, graph rules and safe project migration

- [ ] Create `src/engine/flow/model.ts`, `validate.ts`, `advance.ts` and `compile.ts` **new**. Implement pure functions for validation, a single transition and finite route expansion. Return the next state and the reason for the transition.
- [ ] Resolve scene spans from `resolveLayerStack`, `getStackLengthSteps` and block repeats. Keep individual sequence grids intact. Add stable scene and node IDs, a start node, counted returns, conditional exits, Hold and End.
- [ ] Extend `src/engine/projectStore.ts`, `HistoryEntry`, `buildProjectState`, `applyProject`, emergency backup and new-project reset. Include scenes, edges and takes in undo, redo, autosave and portable project files.
- [ ] Migrate in memory, validate before saving, and retain the original backup until the new version reopens. Test unsupported versions and interrupted writes.

**Pass when** all six Night Line routes produce the expected lengths. Missing targets, unreachable nodes and nonterminating export paths get actionable diagnostics. A moved node keeps its exits after save, reload and undo.

#### PR 04 — Make the graph drive playback and export

- [ ] Replace the unconditional wrap in `advanceSongPass` inside `src/App.tsx` for graph projects. Connect `getPlayingStack` and `scheduleStep` to the new cursor. Keep the old Song path available during rollout.
- [ ] Create `src/engine/flow/resolveEvents.ts` **new**. Expand timed spans for both the live scheduler and `computeSongSchedule` in `src/engine/wavExporter.ts`. Handle a launch in the middle of a pattern without leaking future hits from the old scene.
- [ ] Separate scheduled position from audible position. Keep current highlighting and recording aligned to audible time. Apply structural graph edits only while stopped in the first release.
- [ ] Implement next-bar requests, replacement, cancellation, Hold, End and bounded rendering. Freeze the plan used for an export so subsequent edits cannot alter an active render.

**Pass when** the ordered scene IDs, start ticks, layer choices and musical end match in a simulated live run and offline render. Test requests just before and after the scheduler commits a boundary. The old and new sections never double-trigger on the downbeat.

#### PR 05 — Build the scene launcher and editable Flow view

- [ ] Extend `src/components/SequencerScreen.tsx`, `src/components/SongFlowView.tsx` and `src/engine/flowLayout.ts`. Add `SceneLauncher.tsx` and `TransitionInspector.tsx` **new** under `src/components/`.
- [ ] Group consecutive blocks into a named scene. Add connection handles, a keyboard-accessible target menu, exit type, count, start marker and explicit End. Make the rule inspector usable without dragging.
- [ ] Wire Bank B slots and on-screen buttons to the same launch commands. Show current, queued, held and inactive states using text as well as color. Keep drum hits on Bank A and the keyboard active throughout.
- [ ] Add a Night Line example route and a selectable Kit/Perform mode. Keep conventional 16-pad use as the initial setting for existing users.

**Pass when** a user can build the example without editing JSON, launch the chorus from Bank B, hold it, release it and finish at the outro. The same sequence works by mouse and keyboard with MIDI disabled.

#### PR 06 — Capture a take and bounce the performed route

- [ ] Add `src/engine/flow/take.ts` and `src/components/TakeTimeline.tsx` **new**. Separate Capture Route from existing Record, Overdub and master audio recording. Store only committed launches and the actual stop position.
- [ ] Show section spans on a proportional bar ruler with playhead, take selector, rename, duplicate, discard, replay and export. Label exports **Plan** or **Take**. Preserve prior takes when starting another pass.
- [ ] Add a take-to-Song conversion for representable block ranges. For partial blocks, keep the take in V2 and explain any unavailable V1 export. Never round or discard performance data silently.
- [ ] Render the selected take through the shared event resolver. Include source revision references and asset retention in save/reload and cleanup tests.

**Release 1 gate** — Start Intro, queue Chorus during bar 1, then queue Outro during bar 2, both before the scheduling cutoff. Let Outro finish. The take must contain one Intro bar, one Chorus bar and four Outro bars. At 96 BPM that is six bars or 15 seconds before tails. Reopen, replay and export it. The 64-bar Plan must remain unchanged.

### Release 2 · Compose and edit

#### PR 07 — Send Harmony Lab parts to a scene

- [ ] In `src/components/HarmonyLabScreen.tsx`, add **Send to Scene** with New, Replace selected parts and Duplicate options. Use `src/engine/harmony/types.ts` and a new `src/engine/harmony/sceneBridge.ts` to preserve notes, velocities, durations, offsets, instruments, progression, generation settings and seed.
- [ ] Add native note clips for chords, arp, bass and drums. Retain syncopation, pickup notes and notes crossing pattern boundaries. Preserve the generated performance until the musician explicitly regenerates a part.
- [ ] Route project playback through the main clock. Reuse instrument rendering from Harmony Lab. Reserve its local `LoopScheduler` for isolated previews while the project transport is stopped.

**Pass when** a generated four-part passage plays in Flow at project tempo with no duplicate notes. Changing only the bass pattern leaves the other three parts and prior captured takes unchanged.

#### PR 08 — Record MIDI and edit a multitrack timeline

- [ ] Add `src/engine/timeline/`, `src/components/ArrangementTimeline.tsx` and `PianoRoll.tsx` **new**. Create named tracks with input routing, record arm, monitor, mute, solo and instrument choice. Keep the sampler grid available.
- [ ] Record overlapping notes, velocities, sustain, bend and pad hits against the transport clock. Keep raw timestamps alongside optional quantization. Separate live input from generated playback to prevent double recording.
- [ ] Implement move, duplicate, split, trim, loop, snap and undo. Make **Edit this copy** the default for a captured occurrence. Offer **Edit linked source** explicitly. Preserve section markers and offsets.

**Pass when** a simultaneous keyboard and pad overdub lands on separate armed tracks. Editing the last chorus leaves earlier appearances intact. Undo, save and reload preserve all note boundaries.

#### PR 09 — Add mixer strips, knob pages and automation

- [ ] Extend `src/components/MixerScreen.tsx`, `QLinkPanel.tsx`, `src/engine/audioEngine.ts` and `performFx.ts`. Add per-track gain, pan, mute, solo, sends and meters, retaining the existing drum, synth and master buses.
- [ ] Add switchable knob pages with pickup and visible parameter values. Record knob changes and mute decisions as tick-stamped automation. Implement Off, Read and Touch modes. Restore the correct value after a seek.

**Pass when** switching pages produces no sudden value jump. A recorded filter sweep plays back at the same musical positions in the live mix and offline bounce.

#### PR 10 — Export the session for FL Studio

- [ ] Extend `src/engine/harmony/midiFile.ts` for section markers, controllers, bend, track names and a shared end tick. Add a full-song Type 1 MIDI export for the Plan or a Take.
- [ ] Extend `src/engine/wavExporter.ts` for aligned WAV stems, a stereo reference mix and optional separate FX returns. Use one start sample, end sample and tail policy for every stem. Render tracks sequentially to limit memory pressure.
- [ ] Include a text manifest with BPM, sample rate, bar range, track names, instrument choices and FX routing. Explain which sounds must be recreated in the receiving DAW.

**Release 2 gate** — Import the reference MIDI and stems into FL Studio. Check the first transient, chorus entries and last downbeat. For the unchanged reference MIDI, verify 480 PPQ, four musical tracks plus conductor, 10 section markers and 122,880 total ticks. All stems must have identical frame counts.

### Release 3 · Record and sync

| PR | Scope | Acceptance |
|---|---|---|
| 11 · Audio tracks | Input selection, permission handling, monitoring off by default, latency calibration, punch-in, take lanes and comping | Reopen a vocal overdub with its source audio intact. Replacing one phrase is reversible. Denying microphone access leaves sequencing functional. |
| 12 · Loop editing | Source BPM, transient markers, non-destructive trim and fades, time-stretch, render and freeze | A known four-bar loop follows the target tempo without cumulative drift. Bypass restores the source audio. Measure CPU use on the target computer. |
| 13 · External sync | Separate MIDI clock send and receive roles, Start/Stop/Continue, clock-loss handling and feedback prevention | Verify the MPK arp or Note Repeat against the project clock. Test an external master separately. Disconnecting the clock source produces a clear warning and clean stop. |

## 7. Verification and rollout

### Automated checks for every pull request

Run the repository scripts from the project root. Place new engine tests under `src/engine/<area>/*.test.ts` so the existing test script discovers them.

~~~sh
npm run lint
npm test
npm run build
npm run build:single
~~~

Add deterministic fixtures for dual-channel input, note-off ownership, control learning, graph validation, counted loops, launch deadlines, held scenes, interrupted capture, V1 migration, V2 restoration and offline event equivalence. Use synthetic clocks for boundary tests. Run browser tests against both the served and single-file builds.

### MPK mini IV hardware sign-off

Use a desktop browser with Web MIDI available. Test the served build on localhost or HTTPS first. Check the single-file build separately and document its actual MIDI permission behavior. Keep the controller’s own arpeggiator and Note Repeat off for the baseline test.

| Check | Action | Expected result |
|---|---|---|
| Input identity | Select the MIDI Port, then the Software Control Port | The monitor displays separate sources. A transport button produces no synth or drum sound. |
| Low register | Hold keyboard note 36 and strike pad note 36 | Both sound independently. Releasing either leaves the other correct. |
| Bank switch | Hold a repeating pad or chord and switch banks before release | No stuck note, repeating hit or unintended launch |
| Transport | Learn and press each transport button ten times | One command per press, zero release-triggered duplicates |
| Expression | Bend a sustained note and release the pedal | Pitch returns to center and all released notes stop |
| FX | Turn K1–K8 through their ranges | Only the assigned effects change. Check pickup after changing pages in Release 2. |
| Quantization | Trigger near a downbeat, then replace or cancel the request | The displayed launch bar matches the audible change |
| Recovery | Disconnect and reconnect while a key is held | Voices clear, routing is restored or safely reselected, no duplicate listeners |
| Fallback | Deny MIDI permission and reopen the example | All on-screen performance and arrangement controls still work |

### Rollback and data protection

- Keep legacy Song playback available while the graph engine is introduced. Roll back by opening the preserved V1 copy in the earlier build.
- Validate the new project before replacing a stored version. If save fails, retain the previous valid project and offer a portable backup.
- Never write a reduced V1 file over a V2 session. Require an explicit copy for conversion. Keep recorded assets reachable while referenced by a take, undo history or linked clip.
- Record the tested commit, browser, operating system, controller firmware, preset, selected ports and any failed hardware checks in the release notes.

## 8. Starting point and reference evidence

**First merge target** — Merge PR 01 with a passing baseline. In PR 02, reproduce the channel conflict against the old handler before implementing the fix. Merge the fix and passing regression test together. Keep graph work separate until controller input is predictable.

The baseline deserializer and song scheduler both accepted the reference project. It loaded without warnings. It contains 1,844 musical note events, the same count as the supplied MIDI fixture. This establishes test targets. Browser playback, physical MPK behavior, FL Studio import and the proposed production changes still require validation.

| Reference | Use |
|---|---|
| [App.tsx at the reviewed commit](https://github.com/jezehelfranca-svg/MPC_DIY/blob/0711d6e9f8ff5b1cb28b1e42d33f896dcdb425af/src/App.tsx) | MIDI callbacks, transport, recorder, undo and project integration |
| [Engine source](https://github.com/jezehelfranca-svg/MPC_DIY/tree/0711d6e9f8ff5b1cb28b1e42d33f896dcdb425af/src/engine) | Sequencer, song layout, timing, audio, Harmony Lab, storage and rendering |
| [AKAI MPK mini IV user guide](https://cdn.inmusicbrands.com/akai/mpk-mini-4/MPK%20mini%20IV%20-%20User%20Guide%20-%20v1.0.pdf) | MIDI ports, Program Edit and Global settings on pages 6 and 20–22 |
| [AKAI MIDI port reference](https://support.akaipro.com/en/support/solutions/articles/69000872348-mpk-mini-iv-frequently-asked-questions) | Performance and Software Control port roles |
| [AKAI pads and keys setup](https://support.akaipro.com/en/support/solutions/articles/69000876799-akai-pro-mpk-mini-series-how-to-play-pads-and-keys-at-the-same-time-in-any-daw) | Hardware channel configuration |
| [Web MIDI access](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/requestMIDIAccess) | Secure context, browser support and permission handling |
