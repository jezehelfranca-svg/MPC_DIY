"""Check local stem grouping and rejection before job creation."""
import tempfile
import unittest
from argparse import Namespace
from pathlib import Path
from unittest.mock import patch

import numpy as np

if __package__:
    from . import from_stems
else:
    import from_stems


class StemJob(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        files = [Path(root.name)/f'{n}.wav' for n in range(5)]
        for f in files:
            f.touch()
        self.args = Namespace(tempo=130, vocals=files[0], music=files[1:3], bass=files[3],
                              drums=[files[4]], output=Path(root.name)/'job', reconstruction='enhanced')

    def test_backing_excludes_vocal_and_uses_every_source_once(self):
        def decode(path):
            return np.full((2, 100), 1+int(path.stem), dtype='f')
        with patch.object(from_stems, 'decode', decode), patch.object(from_stems, 'analyse_backing') as analyze:
            from_stems.prepare(self.args)
            _, options, vocal, backing, _, bass, drums = analyze.call_args.args
            np.testing.assert_array_equal(vocal, 1)
            np.testing.assert_array_equal(backing, 14)
            np.testing.assert_array_equal(bass, 4)
            np.testing.assert_array_equal(drums, 5)
            self.assertTrue(options['drums'])
            with self.assertRaisesRegex(ValueError, 'new output folder'):
                from_stems.prepare(self.args)

    def test_reject_short_or_duplicate_stems(self):
        with patch.object(from_stems, 'decode', side_effect=[np.ones((2, 100)), np.ones((2, 90))]):
            with self.assertRaisesRegex(ValueError, 'decoded frames'):
                from_stems.prepare(self.args)
        self.args.music.append(self.args.vocals)
        with self.assertRaisesRegex(ValueError, 'only once'):
            from_stems.prepare(self.args)
        self.assertFalse(self.args.output.exists())
