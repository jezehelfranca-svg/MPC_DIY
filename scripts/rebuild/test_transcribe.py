"""Run with python -B -m unittest scripts.rebuild.test_transcribe."""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

if __package__:
    from . import analyse
    from .transcribe import RATE, transcribe
else:
    import analyse
    from transcribe import RATE, transcribe


def tone(midi, start, end, gain=.15):
    t = np.arange(3*RATE)/RATE
    hz = 440*2**((midi-69)/12)
    return (gain*np.sin(t*hz*2*np.pi)*(t >= start)*(t < end)).astype('f')


class TestTranscription(unittest.TestCase):
    def test_source_time_rest_and_dynamics(self):
        bass = tone(36, .33, 1.04) + tone(38, 1.04, 1.41) + tone(41, 1.71, 2.78, .06)
        lead = tone(64, .18, .88) + tone(76, .88, 1.41) + tone(72, 1.71, 2.78)
        result = transcribe(bass+lead, bass)
        expected = {'bass': [(36, .33, 1.04), (38, 1.04, 1.41), (41, 1.71, 2.78)],
                    'lead': [(64, .18, .88), (76, .88, 1.41), (72, 1.71, 2.78)]}
        for part, notes in expected.items():
            self.assertEqual(len(result[part]), len(notes))
            previous_end = 0
            for event, (pitch, start, stop) in zip(result[part], notes):
                self.assertEqual(event['midi'], pitch)
                self.assertAlmostEqual(event['time'], start, delta=.055)
                self.assertAlmostEqual(event['end'], stop, delta=.055)
                self.assertGreaterEqual(event['time'], previous_end)
                previous_end = event['end']
                for field in ('velocity', 'confidence'):
                    self.assertTrue(0 < event[field] <= 1)
        self.assertLess(result['bass'][2]['velocity'], result['bass'][0]['velocity'])
        json.dumps(result, allow_nan=False)

    def test_missing_or_empty_stem_and_repeated_pitch(self):
        source = tone(40, 0, .72) + tone(40, .94, 3) + tone(73, .08, 1.27)
        result = transcribe(source)
        self.assertEqual(result, transcribe(source, np.zeros_like(source)))
        self.assertEqual([e['midi'] for e in result['bass']], [40, 40])
        self.assertEqual([e['midi'] for e in result['lead']], [73])
        self.assertLessEqual(result['bass'][-1]['end'], 3)

    def test_loud_octave_and_upper_partial(self):
        source = tone(34, .11, 1.33, .09) + tone(46, .11, 1.33)
        source += tone(41, 1.6, 2.9) + tone(60, 1.6, 2.9, .05)
        result = transcribe(source)
        self.assertEqual([n['midi'] for n in result['bass']], [34, 41])
        self.assertFalse(result['lead'])

    def test_silence_noise_and_impulse(self):
        silence = np.zeros(RATE*3, dtype='f')
        noise = np.random.default_rng(42).normal(0, .1, len(silence)).astype('f')
        impulse = silence.copy()
        impulse[RATE] = .8
        for audio in (silence, noise, impulse):
            self.assertEqual(transcribe(audio), {'bass': [], 'lead': []})

    def test_analysis_output_per_mode(self):
        bass = tone(40, .23, 2.81)
        lead = tone(73, .17, 2.9)
        voice = np.stack([tone(66, 0, 3), tone(68, .1, 2.9)])
        drums = np.stack([tone(79, 0, 1, .35)]*2)
        source = voice + bass + lead + drums
        for mode in ('enhanced', 'faithful', 'reimagine', None):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as folder:
                root = Path(folder)
                config = {'drums': True, 'tempo': 120}
                if mode:
                    config['reconstruction'] = mode
                (root/'options.json').write_text(json.dumps(config), encoding='utf8')
                stems = {'bass': np.stack([bass]*2), 'vocals': voice, 'drums': drums}
                with patch.object(sys, 'argv', ['analyse.py', folder]), \
                        patch.object(analyse, 'decode', return_value=source), \
                        patch.object(analyse, 'isolate', return_value=stems), \
                        patch.object(analyse, 'progress'):
                    analyse.main()
                result = json.loads((root/'analysis.json').read_text(encoding='utf8'))
                self.assertEqual((root/'voice.raw').read_bytes(), voice.T.astype('<f4').tobytes())
                self.assertEqual((root/'reference.raw').exists(), mode == 'enhanced')
                if mode == 'enhanced':
                    self.assertEqual((root/'reference.raw').read_bytes(),
                                     (source-voice).mean(0).astype('<f4').tobytes())
                if mode in ('faithful', 'enhanced'):
                    for part, pitch in [('bass', 40), ('lead', 73)]:
                        self.assertEqual([e['midi'] for e in result['transcription'][part]], [pitch])
                else:
                    self.assertNotIn('transcription', result)


if __name__ == '__main__':
    unittest.main()
