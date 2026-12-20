# NEXUS in MPC Key Studio

Open **Sequencer → Timeline → NEXUS · Stem to MIDI**. The existing pad and take extraction buttons keep their original quick conversion behavior.

## Open a finished conversion

1. Set the transport BPM to the song tempo. For a fresh arrangement, start with an empty timeline.
2. Choose the file ending in `_All_Instrumental.mid` under the run's `raw` or `quantized` folder. The raw version keeps the performance timing. Quantized MIDI already includes the grid edits.
3. Check the tempo and part counts. Stop playback and recording, then select **Add new tracks at bar 1**. Existing clips stay in place. Importing both versions into one session will layer them.
4. Select the track sound, mute or solo parts, and edit the clips in Multitrack Arrangement. For an audit, choose the combined rejected MIDI file. Review tracks start muted. Unmute one at a time before copying any useful notes.

This works in the single-file build with no server. The importer accepts Type 1 MIDI at 480 ticks per quarter note. It reads one part per track and keeps the project's playback tempo. The limits are 8 MiB per file, 100,000 notes across the file and 10,000 bars. A malformed file or insufficient melodic channels stops the import before any track is added.

## Convert a folder on the local computer

Use a private, local installation of the NEXUS extractor that supports the Balanced or Clean preset. Its Python virtual environment must already include its audio dependencies. The application does not bundle NEXUS, install packages or send audio to an AI service for this route.

1. Put the separated audio for one song in a dedicated folder. Use clear instrument names. The extractor excludes the Other and Vocals roles. Check role names before importing.
2. In a local, ignored `.env` file at the repository root, set two absolute paths. Example for Windows

```dotenv
NEXUS_ENGINE_DIR=D:/NEXUS_Framework/tools/stem_to_midi
NEXUS_STEM_DIR=D:/Music/MySong/Stems
```

3. Verify that the engine folder contains `extract_stems.py` and `.venv/Scripts/python.exe` on Windows or `.venv/bin/python` elsewhere. Install the repository dependencies with `npm ci` and start the Express application with `npm run dev`. Restart it after changing folders.
4. Open [MPC Key Studio](http://localhost:3000) using the configured port. Set the transport tempo, select **Balanced** or **Clean**, and enter the key as `Db major` or `F# minor`. A blank key uses the extractor's folder inference and fallback.
5. Choose **Build FL projects** only if the local FL template and generator presets are available. Select **Convert stems**. Keep the tab open. Choose a returned variant and review the track counts before adding it.

Each request creates a fresh run under `MIDI_FL_Output` inside the configured source folder. This is where the full report, per-part MIDI, rejected candidates when available and optional FL projects remain. FL projects reflect the extraction at conversion time. For later timeline edits, use MPC's existing FL Studio export. No Piano Roll scripts are installed.

The local POST route accepts only same-origin loopback requests. The configured directories stay on the server. One conversion runs at a time, with a 30-minute timeout. The server checks the completion marker, extractor source-hash records and hashes of returned artifacts. If an extraction fails, check the local server log. Keep incomplete directories separate from finished runs. A missing Python environment does not prevent existing MIDI imports.

## Verification

Run `npm test` for regression coverage. To check a song manually, compare the raw master note count against the extraction report, verify the first and last bars play, then import the rejected master and confirm the audible note count stays unchanged. Use a separate empty project to check the quantized master.
