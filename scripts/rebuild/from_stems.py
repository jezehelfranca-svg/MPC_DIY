"""Prepare a local render job from aligned stems, without running Demucs."""
import argparse
import json
from pathlib import Path
import subprocess

import numpy as np

if __package__:
    from .analyse import analyse_backing, decode
else:
    from analyse import analyse_backing, decode


def prepare(args):
    if args.tempo is not None and not 40 <= args.tempo <= 240:
        raise ValueError('Tempo must be between 40 and 240 BPM.')
    paths = [args.vocals, *args.music, *args.drums] + ([args.bass] if args.bass else [])
    if len({p.resolve() for p in paths}) != len(paths):
        raise ValueError('Use each stem only once.')
    for p in paths:
        if not p.is_file():
            raise ValueError(f'Cannot read stem {p}.')
    if args.output.exists():
        raise ValueError('Choose a new output folder. Existing paths are never replaced.')

    voice = decode(args.vocals)
    frames = voice.shape[1]

    def mono(path):
        audio = decode(path)
        if audio.shape[1] != frames:
            raise ValueError(f'{path.name} has {audio.shape[1]} decoded frames, expected {frames}. '
                             'Export all stems from the same start to the same end.')
        return audio.mean(0)

    # Retain only one stereo source at a time alongside the vocal.
    backing = np.zeros(frames, dtype='f')
    for path in args.music:
        backing += mono(path)
    bass = mono(args.bass) if args.bass else None
    if bass is not None:
        backing += bass
    drums = None
    if args.drums:
        drums = np.zeros_like(backing)
        for path in args.drums:
            drums += mono(path)
        backing += drums
    options = dict(title='Stem rebuild', scoring='none', fm1='off', blend=78, mode='drift',
                   drums=bool(args.drums), tempo=args.tempo, reconstruction=args.reconstruction)
    source_level = np.hypot(np.std(voice), np.std(backing))
    args.output.mkdir(parents=True, exist_ok=False)
    analyse_backing(args.output, options, voice, backing, source_level, bass, drums)
    (args.output/'options.json').write_text(json.dumps(options, allow_nan=False), encoding='utf8')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--vocals', required=True, type=Path)
    parser.add_argument('--bass', type=Path)
    parser.add_argument('--drums', nargs='+', action='extend', default=[], type=Path)
    parser.add_argument('--music', nargs='+', action='extend', required=True, type=Path,
                        help='Additional instrumental stems, excluding any bass or drums specified separately.')
    parser.add_argument('--output', required=True, type=Path, help='A new local directory for render.ts.')
    parser.add_argument('--tempo', type=float, help='BPM from 40 to 240. The default is automatic detection.')
    parser.add_argument('--reconstruction', choices=['enhanced', 'faithful', 'reimagine'], default='enhanced')
    try:
        prepare(parser.parse_args(argv))
    except (ValueError, OSError, subprocess.SubprocessError) as err:
        parser.error(str(err))


if __name__ == '__main__':
    main()
