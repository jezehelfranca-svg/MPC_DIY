# Orbit Pluck

Open **Orbit Pluck** next to **Synth & AI** in the workstation. On a phone, open **Studio** and scroll across the view tabs. Set the project tempo and press **Play orbit**. The preview runs on its own clock at the project BPM in 4/4. The mixer’s Synth bus controls its output. Stop orbit, the main Stop button, Panic, a tempo change or leaving this screen stops the preview.

## Build a rhythm

1. Load **First string**. One turquoise plucker circles clockwise, hitting the single gold string once per bar.
2. Select string 2 and switch it on. Drag its gold handle to 90° for a strike on beat 2. The Position slider works when two handles overlap.
3. Select plucker 2 and switch it on. Choose **0.75 · Reverse**. It now takes four bars for the two pluckers to return to the same starting positions.
4. Change the resonator for each string. String, Bell, Bowl, Membrane and Plate use different partials and damping. Pitch, pan, decay and level apply to each new strike. Each plucker has independent speed, starting angle, attack and strength.
5. Select curve 1, set **String position**, **String 2**, **8 beats** and raise Depth. Move the eight points to reshape the rhythm. Each of six looping curves can address one of eight destinations on one string or plucker. Multiple curves add together.
6. Use **Add effect** to build a chain of up to ten inserts, processed from top to bottom. Each has a wet/dry mix. **Tame** varies timing and dynamics while keeping pitches and enabled slots. **Wild** changes more parameters including the active slots, pitches, resonators and speeds. **Recall previous** swaps the current patch with the state before the latest preset load or randomization.

## Keep the result

- Save the project to retain the editable Orbit patch. Old projects open with Copper rain. New resets the patch.
- Choose 1, 2, 4 or 8 bars. Both exports start at beat 1 regardless of preview position. If the pattern evolves over eight bars, a shorter capture repeats only the chosen section.
- **Bounce to pad** renders a stereo 44.1 kHz loop with Orbit effects and a short pre-roll for ringing tails. Choose a destination and confirm replacement. Play the result in Sampler. The Synth bus processing is outside the render. Existing pad settings and mixer processing can color the result.
- **Export MIDI** writes a type 1 file at 480 PPQ with one track per sounding string. Import into a DAW and choose instruments. Simultaneous unison strikes on one string merge into one note. MIDI carries note timing, pitch, estimated duration and strength. Audio timbre and effects are in the pad bounce.

This is an original modal synthesizer inspired by [X3N’s Khorlo demonstration](https://youtu.be/FOyCzrpDbXg). It requires no plugin installation. The resonators and effects use their own sound design and do not load Khorlo patches.
