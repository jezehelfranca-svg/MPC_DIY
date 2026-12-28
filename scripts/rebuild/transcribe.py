"""Estimate two monophonic lines from the local instrumental audio."""
import numpy as np
from scipy import fft, signal

RATE = 44100
DECIMATION = 8
SR = RATE / DECIMATION
HOP = 110  # about 20 ms, measured in downsampled frames
STEP = HOP / SR


def _peaks(audio, width):
    """Return peak amplitudes in semitone bins. Batch FFTs to bound memory."""
    samples = signal.resample_poly(audio, 1, DECIMATION).astype('f', copy=False)
    windows = np.lib.stride_tricks.sliding_window_view(np.pad(samples, width//2), width)[::HOP]
    spectra = np.zeros((len(windows), 100), dtype='f')
    hann = np.hanning(width).astype('f')
    hann *= 2 / hann.sum()
    size = 4096
    for start in range(0, len(windows), 192):
        batch = windows[start:start+192] * hann
        mag = np.abs(fft.rfft(batch, n=size))
        left, center, right = mag[:, :-2], mag[:, 1:-1], mag[:, 2:]
        rows, cols = np.nonzero((center > left) & (center >= right))
        # Interpolate peak centers to distinguish close bass notes.
        mid = center[rows, cols]
        a, b = left[rows, cols], right[rows, cols]
        offset = .5 * (b-a) / np.maximum(2*mid-a-b, 1e-12)
        hz = (cols + 1 + np.clip(offset, -.5, .5)) * SR / size
        midi = np.rint(69+12*np.log2(hz/440)).astype(int)
        valid = (midi >= 24) & (midi < 100)
        np.maximum.at(spectra, (start+rows[valid], midi[valid]), mid[valid])
    return spectra


def _line(spec, low, high, duration, bass=None):
    """Only emit supported pitches. Chord roots and the beat grid are not inputs."""
    notes = np.arange(low, high+1)
    level = spec[:, notes]
    peak = spec.max(axis=1)
    floor = np.maximum(.00025, .032*np.percentile(peak, 95))
    if bass is not None:
        # Without a separate bass stem, its harmonics can mimic a melody.
        fundamental = spec[np.arange(len(spec)), bass]
        for interval in (12, 19, 24, 28, 31, 34, 36):
            matching = (bass[:, None] > 0) & (notes == bass[:, None]+interval)
            level[matching & (level < .75*fundamental[:, None])] = 0
    octave = spec[:, notes+12]
    # A quieter fundamental with a strong octave can outrank the octave alone.
    support = .84*np.minimum(octave, 2*level)
    if high <= 54:
        support += .55*np.minimum(spec[:, notes+19], 2*level)
    score = level + support
    rows = np.arange(len(spec))
    best = score.argmax(axis=1)
    top = score[rows, best]
    power = level[rows, best]
    score[rows, best] = 0
    runner = score.max(axis=1)
    # A partial aligned with this fundamental is corroborating evidence.
    explained = power**2 + np.minimum(octave[rows, best], 2*power)**2
    share = np.minimum(1, np.sqrt(explained / np.maximum((level**2).sum(axis=1), 1e-12)))
    contrast = 1 - runner/np.maximum(top, 1e-9)
    confidence = np.clip(.6*share + .4*contrast, 0, 1)
    pitch = notes[best]
    # Suppress weak bleed, unpitched attacks and ambiguous chord tones.
    noise = np.median(spec[:, 64:96], axis=1)
    valid = (power >= np.maximum(floor, .105*peak)) & (power > 3*noise) & (confidence >= .45)
    pitch[~valid] = 0

    # Repair a single unstable frame without filling longer rests.
    fold = (pitch[:-2] == pitch[2:]) & (pitch[:-2] != pitch[1:-1])
    pitch[1:-1][fold] = pitch[:-2][fold]
    bounds = np.flatnonzero(np.diff(np.r_[0, pitch, 0]))
    ceiling = max(float(np.percentile(power, 96)), .001)
    events = []
    for first, stop in zip(bounds, bounds[1:]):
        midi = int(pitch[first])
        if not midi or stop-first < 5:
            continue
        amplitudes = spec[first:stop, midi]
        strength = float(np.percentile(amplitudes, 80))
        # Trim the window tails either side of an attack or release.
        active = np.flatnonzero(amplitudes >= .41*strength)
        if not len(active):
            continue
        start = max(0., (first+active[0]-.5)*STEP)
        end = min(duration, (first+active[-1]+.5)*STEP)
        if end-start < .085:
            continue
        events.append(dict(time=round(float(start), 6), end=round(float(end), 6), midi=midi,
                           velocity=round(min(1., .12+.76*(strength/ceiling)**.55), 4),
                           confidence=round(float(np.median(confidence[first:stop])), 4)))
    return events, pitch


def transcribe(clean, bass_stem=None):
    """Input is mono 44.1 kHz backing after vocal and optional drum removal."""
    duration = len(clean) / RATE
    separate = bass_stem is not None and np.isfinite(bass_stem).all() and np.std(bass_stem) >= .00025
    low = bass_stem if separate else clean
    high = clean - bass_stem if separate else clean
    bass, pitches = _line(_peaks(low, 1024), 27, 53, duration)
    lead, _ = _line(_peaks(high, 576), 54, 87, duration, None if separate else pitches)
    return {'bass': bass, 'lead': lead}
