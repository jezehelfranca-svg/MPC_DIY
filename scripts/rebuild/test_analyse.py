"""Check alignment without requiring Demucs or any user recordings."""
import unittest

import numpy as np

from analyse import SR, harmonic_frames, harmony_map


class Alignment(unittest.TestCase):
    def test_inversion_under_held_vocal(self):
        # The natural C is an overtone of the bass, not the singer's C sharp.
        spec = np.zeros((50, 61))
        vocal = np.zeros_like(spec)
        bass = np.zeros_like(spec)
        for start, stop, low, chord in [(0, 13, 42, [54, 58, 61]), (13, 38, 41, [53, 56, 61]), (38, 50, 40, [52, 56, 61])]:
            for m in chord:
                spec[start:stop, m-28] = 22
            for m, v in [(low, 40), (low+7, 24), (low+12, 32), (low+19, 19)]:
                spec[start:stop, m-28] += v
                bass[start:stop, m-28] = v
        vocal[:, 73-28] = 90
        y = np.zeros(SR)
        for separate in [bass, None]:
            events = harmony_map(y, 60, 0, spec, vocal, separate)
            self.assertEqual([e['name'] for e in events], ['F#', 'C#/F', 'C#/F', 'C#m/E'], 'isolated bass' if separate is not None else 'fallback')
            self.assertTrue(all(e['singing'] and 61 in e['notes'] and 60 not in e['notes'] for e in events))
            self.assertEqual([e['time'] for e in events], [0, 1, 2, 3])

    def test_real_wave_pickup_and_rest(self):
        sr = SR // 4
        t = np.arange(5*sr)/sr
        y = sum(np.sin(2*np.pi*440*2**((n-69)/12)*t) for n in [42, 54, 58, 61, 78])
        y[(t<1.25)|(t>2.9)] = 0
        spec = harmonic_frames(y)
        events = harmony_map(y, 60, .25, spec, np.zeros_like(spec))
        self.assertAlmostEqual(events[0]['time'], 1.25, delta=.065)
        self.assertEqual(events[0]['name'], 'F#')
        self.assertEqual(events[0]['melody'], 78)
        self.assertLessEqual(events[-1]['end'], 3.3)
        self.assertTrue(all(not e['singing'] for e in events))


if __name__ == '__main__':
    unittest.main()
