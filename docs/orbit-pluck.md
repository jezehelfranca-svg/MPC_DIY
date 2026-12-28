# Harmony Lab instrument layers and Orbit Pluck

## Build one sound from four instruments

1. Open **Harmony Lab → Chords & patterns**. Choose the key, tempo, progression, voicing and arpeggio. For a first comparison, use D minor, sevenths, degrees 1, 6, 3, 7, four beats each, Pendulum and 100 BPM.
2. Switch to **Instrument layers** and keep **Lab progression** selected. Each slot can use a melodic instrument, the active resonators in Orbit Pluck or one specific resonator.
3. Use String and Bell with **Lab arpeggio**. Set Bell one octave higher and turn its level down. Both follow the same notes and timing. Use **Solo** on String, press **Play layers**, then clear Solo to hear the difference.
4. Add Bowl with **Held chords** an octave down. Enable the fourth slot and use Plate with **Orbit rhythm**. Orbit strikes follow the dial, snap to the current chord and skip rests. For a different line choose an independent arpeggio from the Pattern menu.
5. Balance each part with Level and Pan. Solo also applies to exports. Save the project to keep the layer choices, Lab progression, arpeggio controls and editable Orbit patch together.

The Orbit rack processes the resonators. The other instruments bypass it. Stop playback before switching between the timeline and layer preview.

## Rebuild a backing around a vocal

1. In **Rebuild Song**, choose **Open in Harmony Lab · Orbit Pluck**. Save any current work first. This opens the rebuilt project with Instrument layers and Rebuilt song selected. The vocal stays on the timeline. You can also use **Open in Sequencer** first and then select Harmony Lab.
2. In **Harmony Lab → Instrument layers**, select **Rebuilt song**. Set **Start bar** and choose a capture length of 1, 2, 4 or 8 bars. The song tempo and timed chords drive the layers. **Play layers** previews the backing alone.
3. Clear Solo to include all enabled layers. Choose **Add backing track**. This adds a new stereo audio track at the selected bar. It leaves all existing clips, including the vocal, in place.
4. In Sequencer, use **Play Timeline** and switch between the old and new backing with track mutes. Keep the same vocal level for both passes. Mute any instrumental parts the new track replaces to avoid doubling.

### Play the original MIDI phrasing with Orbit

Choose **Orbit Pluck** as a layer instrument. Choose **Rebuilt lead** or **Rebuilt bass** as its pattern. Set Solo to hear just that line. A second layer can copy the same performance an octave up, play a Lab arpeggio or follow Orbit rhythm. Use **Export MIDI** for the selected parts or **Add backing track** to keep the resonator sound. Clear Solo before rendering all parts.

The lead uses the rebuilt guitar MIDI track. The bass uses the bass track. In Faithful and Enhanced these are estimated source lines, with chord bass where the entire bass line is missing. Reimagine uses the generated parts. Editing those MIDI notes changes the line on the next preview. Track mute lets you replace a sound without losing its notes. Muted or looped clips are skipped. A note already playing at the start of the section is retriggered there and trimmed to its remaining length. Empty sections stay silent.

This option uses the sustained MIDI chords in a regular 4/4, constant-tempo Rebuild Song session. Keep the generated chord track even if muted. Looped or muted MIDI clips are skipped. Projects with tempo or time signature maps are unsupported. The feature does not run separation or transcription again. Any bleed or missing detail in an extracted vocal remains.

## Build a free Orbit rhythm

Select **Orbit only · free tuning** and press **Play orbit**. This uses the Lab tempo and the individual string pitches.

1. Load **First string**. One turquoise plucker circles clockwise, hitting the single gold string once per bar.
2. Select string 2 and switch it on. Drag its gold handle to 90° for a strike on beat 2. The Position slider works when two handles overlap.
3. Select plucker 2 and switch it on. Choose **0.75 · Reverse**. It now takes four bars for the two pluckers to return to the same starting positions.
4. Change the resonator for each string. String, Bell, Bowl, Membrane and Plate use different partials and damping. Pitch, pan, decay and level apply to each new strike. Each plucker has independent speed, starting angle, attack and strength.
5. Select curve 1, set **String position**, **String 2**, **8 beats** and raise Depth. Move the eight points to reshape the rhythm. Each of six looping curves can address one of eight destinations on one string or plucker. Multiple curves add together.
6. Use **Add effect** to build a chain of up to ten inserts, processed from top to bottom. Each has a wet/dry mix. **Tame** varies timing and dynamics while keeping pitches and enabled slots. **Wild** changes more parameters including the active slots, pitches, resonators and speeds. **Recall previous** swaps the current patch with the state before the latest preset load or randomization.

## Keep the result

- **Bounce to pad** captures the selected bars as a stereo 44.1 kHz loop. Choose a destination and confirm replacement. The render includes the Orbit rack. The Synth bus and destination pad processing are separate. A short capture can cut off an evolving pattern.
- **Export MIDI** writes the full layered phrase as a type 1 file at 480 PPQ, with a separate part per sounding layer. In free tuning it writes the selected bars with one part per sounding string. Assign instruments after import in your DAW. Use the audio bounce to preserve the actual timbres and effects.

This is an original modal synthesizer inspired by [X3N’s Khorlo demonstration](https://youtu.be/FOyCzrpDbXg). It requires no plugin installation. The resonators and effects use their own sound design and do not load Khorlo patches.
