# Rebuild Song 2.0 task plan

## Goal

Keep the singer's recorded performance on its original clock. Reconstruct a backing the producer can edit in the sequencer, layer in Harmony Lab, compare against the source and export. Never feed the vocal into the correction pass. Keep the existing Reimagine arrangement available to older clients.

## Parallel work

| ID | Owner | Task | Depends on | Acceptance check |
| --- | --- | --- | --- | --- |
| R1 | Integration | Validate the merged Harmony Lab and local studio baseline | Main with PR 40 | Production build and TypeScript run against a complete checkout |
| R2 | Transcription | Track bass and one prominent upper line in the separated backing | Existing analyzer | Source time in seconds, pitch, velocity and confidence. Rests and pickups survive. No network or new model required |
| R3 | Arrangement | Build Faithful, Enhanced and Reimagine MIDI parts | Event contract | Default arrangement remains compatible. Preserve rests, chord pad and drum timing. Label missing bass fallback |
| R4 | Revision | Measure the dry backing and try one bounded MIDI dynamics correction | Render callback contract | Keep a candidate only on measurable improvement. Retain first render on regression. No pitch or timing edits |
| R5 | Integration | Expose modes, summary and comparison in Rebuild Song | R2–R4 | Same retained notes feed audio, MIDI and project. Clear temporary inputs after success or failure |
| R6 | Export | Verify FL Studio interchange with the current timeline exporter | R3 | Aligned stems, audible MIDI parts and correct length. Do not duplicate the muted pad |
| R7 | Integration | Run regression and an end-to-end pilot on pre-separated music | R5 | Compare source vocal clock to WAV and timeline, check notes, audition files, record any skipped checks. No private audio in Git |

## Merge and listening gates

1. Run the Python analyzer tests, TypeScript checks, JavaScript tests and production build. Run a local job from separated stems to verify the real renderer and the serialized project.
2. Compare Faithful and Enhanced with the same vocal. Solo bass and lead to check rests, octave mistakes and vocal bleed. Verify the first vocal entrance and last phrase after save and reopen.
3. Compare Enhanced before and after using the dry instrument dynamics score. Lower means closer relative energy over time. It says nothing about pitch correctness or subjective quality. Keep the original when the improvement is marginal.
4. Check the browser controls and a complete mixed-file upload on a local studio with Demucs weights. Review any unavailable checks before merging.

## Follow-on tasks

| Work | Starting point | Dependency and definition of done |
| --- | --- | --- |
| Custom sampled instruments | Sample Editor and Harmony Lab | Map multiple pitched recordings, audition out-of-range keys and persist mappings. Validate tuning and transitions before adding resynthesis |
| Crate digging | CRTE and Sampler | Search and audition source sounds in key and tempo, then send a selected sound to the editor. Keep provenance and require an explicit choice before using a paid generator |
| FL Studio project generation | Existing FL Studio export and optional NEXUS integration | Verify the MIDI and WAV round trip in FL Studio. Test native project generation with a local template and installed instruments |
| Personal mixing preferences | Mixer and saved sessions | Save producer-approved mix choices with bypass, recall and undo. Evaluate recommendations on a separate song before automatic application |
| More detailed transcription | R2–R7 | Compare note timing and pitch against labeled multitracks. Add polyphonic and instrument-specific models only after their error rates are measured |

Only R1–R7 are on the critical path for this release. The later tasks have separate acceptance checks and do not block a usable rebuild.

## Implementation record

R1 through R6 are implemented. R7 passed the automated checks below and a full-length run from aligned stems. The seven-track project reopened with the original vocal at tick zero. The decoded source matched the input to the mixer, and the delivered vocal WAV matched the embedded vocal after common gain and PCM conversion. The original recording and rendered assets remain private.

| Verification | Result |
| --- | --- |
| TypeScript, production build, single-file build | Passed |
| Application suite | 722 passed |
| Offline renderer across three modes | 3 passed |
| Python analysis and stem handling | 9 passed |
| Browser controls and narrow layout | Passed mode selection, Orbit launch, lead and bass routing and MIDI download using a simulated job status and a real rendered project |
| Full mixed-file separation, listening comparisons and FL Studio playback | Pending on a workstation with the installed models and DAW |

~~~sh
npm run lint
npm test
python -B -m unittest discover -s scripts/rebuild
node --import tsx --test scripts/rebuild/render.test.ts
npm run build
npm run build:single
~~~

See [the operating guide](../SONG_REBUILD.md) for browser and local stem instructions.
