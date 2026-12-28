# Rebuild song in MPC Key Studio

Double-click **Start Song Studio.cmd** on Windows. Keep the terminal open while working. The studio opens at [127.0.0.1 on port 4318](http://127.0.0.1:4318/). A second launch opens the running studio. On a narrow screen, open **Tools** to find the project buttons.

1. Choose **Rebuild song** next to Save. Drop a local song onto the upload area or choose the file. Supported formats include WAV, MP3, FLAC, M4A, AAC and Ogg. Choose a recording of 3 seconds to 10 minutes, up to 200 MB.
2. Select **Faithful**, **Enhanced** or **Reimagine**. Choose DX7 and FM-1 independently. For a ballad try **Symphonic**, **Warm chords**, and **Drift** with 78% synth. Leave tempo blank for detection or type a known tempo from 40 to 240 BPM. Choose whether to recreate the detected drums.
3. Click **Rebuild instrumental**. The recording goes only to the local service. You can close the panel during processing. Reopen it in the same tab to check progress.
4. Switch between **Original**, **Full mix**, **Instrumental**, **Vocal**, **CRTE** and enabled emulator parts at the same position. The chord, bass and voicing follow the rebuilt score. Original playback uses your selected file while this page stays open and depends on browser format support. Save each rendered WAV you want to keep. **Project** saves a self-contained .mpc.json file. **Band MIDI** and **Chord MIDI** save instrumental notes without audio.
5. Save your current work before using **Open in Sequencer**. The new project opens in **Sequencer → Timeline → Multitrack Arrangement**. Use **Play Timeline**. The step pattern is empty.
6. Mute the CRTE audio track to compare the arrangement. The alternate pad notes are muted to prevent doubling. To edit these pitches, mute the CRTE audio and unmute the alternate pad. Harmony Lab can also import the chord MIDI as a rhythm reference.

Use **Open in Harmony Lab · Orbit Pluck** on the results screen to layer the rebuilt performance. Choose **Rebuilt lead** or **Rebuilt bass** in a layer’s Pattern menu to follow the source MIDI, or choose **Lab arpeggio** to play a new pattern. See [Orbit Pluck](docs/orbit-pluck.md) for the full workflow.

## Reconstruction modes

| Mode | How the band plays |
| --- | --- |
| Faithful | Uses estimated bass, one prominent upper line, detected drum hits and sustained chord voicings. Generated keyboard and guitar fills stay off. |
| Enhanced | Starts from those estimates, trims weak fragments, controls loud notes and checks a second performance against the backing when a useful velocity change is available. |
| Reimagine | The original default. Writes new guitar and keyboard figures around the detected chords and groove. |

Choose DX7 and FM-1 **Off** for a smaller band. CRTE remains a separate texture in all three modes. The transcription estimates one note at a time in each of the two pitch ranges. It can mistake overtones or chord tones for lead notes. A missing bass line falls back to chord bass. An uncertain lead can be omitted. The nylon guitar is the playback instrument for the upper line, regardless of the original instrument.

Enhanced measures the relative energy of the dry band in 50 ms windows before adding the vocal, CRTE, DX7, FM-1 and effects. The score ranges from 0 to 1. A smaller value indicates a closer match to the reference dynamics. It does not measure pitch or listening quality. The second pass changes MIDI velocities by at most 16% per note and keeps pitch and timing fixed. It must reduce the error by at least 1% and 0.001, otherwise the first performance is kept.

**Band MIDI** excludes the muted alternate chord pad. Use **Chord MIDI** separately for Harmony Lab. For edits, open the project in Sequencer and use the FL Studio timeline export. This writes the audible MIDI parts, aligned audio stems including the vocal, and a reference mix. Avoid playing the MIDI and matching WAV together unless deliberately doubling the sound.

## Local workflow for existing stems

When the vocal and instruments are already separated, run these commands from the project root after installing the Node dependencies, FFmpeg, Python, NumPy and SciPy. This route skips Demucs. Use a new output directory outside the repository for private recordings.

~~~sh
python scripts/rebuild/from_stems.py --vocals vocals.wav --music piano.wav guitar.wav --bass bass.wav --drums kick.wav snare.wav hats.wav --tempo 130 --reconstruction enhanced --output ../rebuild-job
node --import tsx scripts/rebuild/render.ts ../rebuild-job
~~~

Supply each file once. Start all stems at the same time and export equal lengths, including initial silence. The decoded frame counts must match. Bass, drums and tempo are optional. Without a separate bass file, include bass in the music bus. The default for this command is Enhanced. The local command keeps its intermediate files in the chosen directory, including raw vocal audio and the Enhanced backing reference. Keep the WAV, MIDI and song.mpc.json outputs you need and remove the private working directory when finished. The browser service manages its own temporary files.

## Choosing orchestral sounds

The default **Symphonic** setting plays the DX7 string ensemble, low strings, harp, horns and flute. Horns and flute leave space for singing. **Chamber** combines quartet, pizzicato strings and clarinet. **Woodwinds** uses oboe, flute and clarinet. Choose any one of the twelve individual voices for a lighter arrangement. Switch both emulators off for Harmony Lab and CRTE alone.

FM-1 starts off. Enable **Warm chords** for sustained harmony, **Broken chords** for a repeating figure, or **Bass doubles** to reinforce the low part. Rebuild plays the bundled PROBLEM 6 cartridge from a fresh boot. It does not import a live patch or an external cartridge. Rendering the whole performance can take longer than the song itself. The mono FM-1 track has its own mute and level in the timeline. Save the WAV to keep the actual sound. FM-1 MIDI uses channel 1 when exported alone and channel 11 in Band MIDI.

The analyzer weighs the vocal melody alongside the backing and looks for sustained harmony across beats. Slash chords show the separate bass note. The keys can follow prominent upper notes during instrumental passages. Expect an arrangement, with some differences from the source melody and accompaniment.

These are synthesized FM voices played by the app’s WebDX7 emulator from the installed factory banks. The DX7 preview and WAV isolate the entire section. The project includes a separate DX7 audio track you can mute or mix. Use **DX7 MIDI** for the individual instrumental parts. A generic MIDI player uses its own instrument sounds. The rendered WAV preserves the actual DX7 sound. This workflow uses the selected factory voices, independent of live FM-1 firmware and custom patch edits.

## What the app does

Demucs separates the recorded vocal. The mix applies a single gain to the isolated vocal with no pitch correction, time stretching or voice synthesis. The instrument parts come from Harmony Lab's keys, nylon guitar, sub bass and brush kit plus the CRTE grain and wave-field renderer. The new band uses detected harmony, bass and drum timing. It contains no audio from the original instrumental. Vocal separation can leave bleed or lose sounds. Chord names, bass notes and drum hits are estimates. The fixed tempo grid works best with a steady pulse. The editable timeline can sound slightly different from the stereo preview due to live effects and mixing.

Results are temporary. Download what you want before clearing results or closing the server. The running service clears old jobs after one hour of inactivity. Audio in the timeline project is embedded, so a project can be hundreds of megabytes. Clear the results to remove the service's temporary copies. Closing the server abruptly may leave a temporary folder with the prefix mpc-rebuild- in the system temp directory. Files saved by the browser and projects already opened in the workstation remain separate.

## Local setup for another computer

Use Node 22, npm, FFmpeg on PATH, and a Python environment with PyTorch, Demucs 4, NumPy and SciPy. Set MPC_REBUILD_PYTHON to the Python executable. The Windows launcher also detects the existing AudioCraft environment on this computer. With the Python environment activated, prepare the Demucs checkpoints once with an internet connection. The bass model (d12395a8) is optional. Without it the analyzer estimates bass from the backing.

~~~sh
python -c "from demucs.pretrained import get_model; get_model('04573f0d'); get_model('f7e0c4bc'); get_model('d12395a8')"
npm ci --legacy-peer-deps
npm run build
npm run studio
~~~

CUDA is used when available. CPU separation takes longer. No Gemini keys or hosted audio services are needed. Only one song processes at a time. The single-file HTML build can play existing projects and shows a link to the local studio for rebuilding. Rebuild the production files with npm run build after changing the UI.
