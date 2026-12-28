"""Local voice isolation and source-timed harmonic analysis. No remote inference."""
import json
import random
import sys
import subprocess
from pathlib import Path

import numpy as np
from scipy import signal, fft

SR = 44100
LIMIT = 600
NAMES = "C C# D Eb E F F# G Ab A Bb B".split()


def progress(percent, label):
    print(json.dumps(dict(percent=percent, label=label)), flush=True)


def decode(path):
    # No playlists or secondary resources. Decode the first audio stream only.
    cmd = ['ffmpeg', '-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'file',
           '-format_whitelist', 'aac,mp3,wav,flac,mov,ogg,matroska,webm,aiff,asf,ape',
           '-i', str(path), '-map', '0:a:0', '-vn', '-t', str(LIMIT+1), '-ar', str(SR),
           '-ac', '2', '-f', 'f32le', '-']
    raw = subprocess.run(cmd, stdout=subprocess.PIPE, timeout=100, check=True).stdout
    x = np.frombuffer(raw, '<f4').reshape(-1, 2)
    if len(x) < SR*3 or len(x) > SR*LIMIT:
        raise ValueError('Choose a recording between 3 seconds and 10 minutes.')
    if not np.isfinite(x).all() or np.max(np.abs(x)) < 0.0001:
        raise ValueError('No usable audio found. Try a different recording.')
    return x.T.copy()


def isolate(x, with_drums):
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model
    random.seed(78)
    torch.manual_seed(78)
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    ref = torch.from_numpy(x)
    mid = ref.mean(0)
    scale = mid.std().clamp(min=1e-6)
    norm = (ref - mid.mean()) / scale
    outputs = {}
    for tag, part in [('04573f0d', 'vocals'), ('d12395a8','bass'), ('f7e0c4bc', 'drums')]:
        if part == 'drums' and not with_drums:
            break
        if part=='bass' and not list((Path(torch.hub.get_dir())/'checkpoints').glob(tag+'-*.th')):
            continue
        percent, label = {'vocals':(12,'Isolating the original vocal'), 'bass':(29,'Tracing bass and inversions'),
                          'drums':(39,'Finding drum hits')}[part]
        progress(percent,label+' · '+device.upper())
        checkpoint = Path(torch.hub.get_dir()) / 'checkpoints'
        if not list(checkpoint.glob(tag+'-*.th')):
            raise ValueError('Local Demucs weights are missing. See SONG_REBUILD.md for setup.')
        model = get_model(tag).eval()
        with torch.inference_mode():
            separated = apply_model(model, norm[None], device=device, shifts=2 if part == 'vocals' else 1,
                                    overlap=.4, progress=False)
            outputs[part] = (separated[0, model.sources.index(part)] * scale + mid.mean()).numpy()
        del model, separated
    return outputs


def pulse(y, manual):
    rate = SR//4
    hop = 110
    frames = np.lib.stride_tricks.sliding_window_view(y, 1024)[::hop]
    w = np.hanning(1024).astype('f')
    levels = np.log1p(3*np.abs(fft.rfft(frames*w, axis=1)))
    env = np.maximum(np.diff(levels, axis=0), 0).mean(1)
    peaks = np.maximum(0, env-np.percentile(env, 55))
    ac = signal.correlate(peaks-peaks.mean(), peaks-peaks.mean())[len(peaks)-1:]
    ac /= max(ac[0], 1e-8)
    candidates = np.arange(55, 181, .1)
    lags = rate*60/(hop*candidates)
    scores = sum(weight*np.interp(lags*n, np.arange(len(ac)), ac, right=0)
                 for n,weight in [(1,1),(2,.60),(3,.26),(4,.32)])
    scores *= np.exp(-.18*np.log(candidates/102)**2)
    bpm = manual or (round(float(candidates[scores.argmax()]), 1) if scores.max() > .15 else 90)
    # Refine tempo and phase across the whole recording to prevent accumulated drift.
    t = np.arange(len(env))*hop/rate+.041
    idx = signal.find_peaks(peaks, distance=10)[0]
    a = peaks[idx]**1.6
    if not manual and len(idx)>6:
        tests = np.arange(bpm-.85, bpm+.86, .01)
        power = np.abs(np.exp(2j*np.pi*tests[:, None]*t[idx]/60) @ a)
        if power.max()>.12*a.sum():
            bpm = round(float(tests[power.argmax()]), 2)
            if abs(bpm-round(bpm)) < .04:
                bpm = round(bpm)
    period = 60/bpm
    z = np.sum(a*np.exp(2j*np.pi*t[idx]/period))
    offset = float(np.angle(z)/(2*np.pi)*period) % period
    return bpm, offset, bool(scores.max() > .22 and abs(z)>.07*a.sum())


def harmonic_frames(y):
    sr = SR//4
    hop = 882
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(y, 2048), 4096)[::hop]
    window = np.hanning(4096).astype('f')
    midi = 69+12*np.log2((np.arange(2600)*sr/16384+.0001)/440)
    bins = [np.flatnonzero(abs(midi-n)<.52) for n in range(28, 89)]
    out = []
    for start in range(0, len(frames), 192):
        mag = np.abs(fft.rfft(frames[start:start+192]*window, n=16384, axis=1)[:, :2600])
        mag[(mag<np.roll(mag, 1, 1)) | (mag<np.roll(mag, -1, 1))] = 0
        out.append(np.stack([mag[:,ix].max(axis=1) for ix in bins], axis=1))
    return np.concatenate(out)


def harmony_map(y, bpm, phase, spec, vocal, bass_spec=None):
    """Track chord sequences with independent evidence for bass, sung notes and upper voices."""
    end = len(y)/(SR/4)
    beat = 60/bpm
    grid = np.arange(phase, end, beat)
    if phase > .1:
        grid = np.r_[0., grid]
    times = np.arange(len(spec))*.08
    # Follow nearby attacks instead of forcing every change to the global clock.
    block = 110
    e = np.sqrt((y[:len(y)//block*block].reshape(-1,block)**2).mean(1))
    rise = np.maximum(0, e[2:]-e[:-2])
    attack = signal.find_peaks(rise, distance=10, prominence=np.percentile(rise,78))[0]
    at = (attack+1)*block/(SR/4)
    for i,t in enumerate(grid):
        near = np.flatnonzero(abs(at-t)<min(.10,beat*.15))
        if t>.1 and len(near):
            best = near[np.argmax(rise[attack[near]]*(1-abs(at[near]-t)*6))]
            grid[i] = t+.55*(at[best]-t)
    # A seventh may replace the fifth in a three-note voicing. The low
    # instrument plays the inversion independently of the harmonic root.
    shapes = [('',(0,4,7),0),('m',(0,3,7),0),('sus4',(0,5,7),.16),
              ('dim',(0,3,6),.15),('7',(0,4,7,10),.18),('m7',(0,3,7,10),.18),
              ('maj7',(0,4,7,11),.21),('7sus4',(0,5,7,10),.20)]
    count = len(shapes)
    roots = np.repeat(np.arange(12),count)
    profiles = np.zeros((12*count,12))
    for i,root in enumerate(roots):
        intervals = shapes[i%count][1]
        profiles[i,(root+np.array(intervals))%12] = 1
    weights = profiles / np.sqrt(profiles.sum(1,keepdims=True))
    costs = np.array([s[2] for s in shapes]*12)
    # A semitone clash matters most on sustained sung notes with little
    # supporting evidence in the accompaniment.
    clashes = (1-profiles)*np.maximum(np.roll(profiles,1,1), np.roll(profiles,-1,1))
    ceiling = max(np.percentile(spec.max(1),94),1e-6)
    voice_peak = max(np.percentile(vocal.max(1),94),1e-5)
    pitch = np.arange(28,89)
    def pc(x):
        return np.bincount(pitch%12,weights=x,minlength=12)
    observations = []
    valid_pitches = pitch>=46
    last_bass = None
    for t,stop in zip(grid,np.r_[grid[1:],end]):
        if stop-t < .1:
            continue
        ix = np.flatnonzero((times>=t+.025)&(times<stop-.015))
        if not len(ix):
            continue
        z = spec[ix].mean(0)
        if z.max()<ceiling*.024:
            last_bass = None
            continue
        low = z[:22].copy()
        bass_frame = None
        if bass_spec is not None:
            bass = bass_spec[ix[ix<len(bass_spec)],:22]
            if len(bass) and bass.mean(0).max()>.025*ceiling:
                low = bass.mean(0)
                bass_frame = bass_spec[ix[ix<len(bass_spec)]].mean(0)
        bass = None
        if low.max()>.13*z.max():
            # Prefer a low fundamental over its louder octave or fifth.
            salience = low.copy()
            spectrum = bass_frame if bass_frame is not None else z
            salience += .78*np.minimum(low*2,spectrum[12:34])
            salience[:15] += .74*np.minimum(low[:15]*1.85,low[7:])
            salience *= np.linspace(1.26,.80,len(low))
            if last_bass is not None:
                salience[last_bass-28] *= 1.24
            bass = int(pitch[salience.argmax()])
        last_bass = bass
        upper = z.copy() if bass_frame is None else np.maximum(z*.16,z-bass_frame*.87)
        if bass is not None:
            upper[pitch==bass] *= .22
            for h in [12,19,24,28,31]:
                j = bass+h-28
                amount = .36 if h==12 else .21
                if h==19 and bass_frame is None:
                    # Bass harmonics often imply a false major seventh on
                    # first inversions. Suppress a matching fifth pair.
                    amount += .34*min(1,z[bass-28+7]/max(z[bass-28]*.45,1e-6))
                    if z[j]>.20*z[bass-28] and z[j-12]<.80*z[bass-28]:
                        upper[j-12] *= .18
                upper[j] = max(.12*upper[j], upper[j]-z[bass-28]*amount)
        chroma = pc(upper**.82 * np.where(valid_pitches,1.,.22))
        chroma /= max(chroma.max(),1e-6)
        # Vote across frames so a brief slide or a single upper partial
        # cannot dominate the chord for the entire beat.
        vox = vocal[ix]
        vocal_power = vox.max(1)
        lead = np.bincount((vox.argmax(1)+28)%12,weights=np.minimum(1,vocal_power/(voice_peak*.24)),minlength=12)/len(ix)
        strength = float(np.clip((z.max()/ceiling)**.40,.21,1))
        scores = weights @ chroma - costs
        scores += .42*(profiles@lead)-.32*(clashes@lead)
        # A seventh one semitone under a sustained sung root needs strong
        # independent support. The singer's slide is not another chord tone.
        scores -= .58*((profiles*np.roll(lead,-1)) @ (1-chroma))
        scores -= .37*(clashes@chroma)
        if bass is not None:
            scores += .28*profiles[:,bass%12]+.22*(roots==bass%12)
        # Penalize unsupported thirds, especially when the bass is a chord inversion.
        scores -= .12*(profiles @ np.maximum(0,.43-chroma))
        singing = bool(lead.sum()>.21)
        high = int(np.argmax(upper[36:])+36)
        melody = None if singing or upper[high]<.22*z.max() else int(pitch[high])
        observations.append((float(t),float(stop),bass,strength,scores,singing,melody))
    if not observations:
        raise ValueError('No clear backing was detected. Choose a song with pitched instruments.')
    # Decode the complete phrase. Short ornamental notes should not create
    # a new backing chord while the other voices sustain.
    transition = .52*(roots[:,None]!=roots[None,:])+.23*(1-np.eye(len(roots)))
    history = []
    best = np.zeros(len(roots))
    for j,(t,stop,bass,strength,scores,_,_) in enumerate(observations):
        prev = observations[j-1]
        factor = 0 if not j or t-prev[1]>.1 else (.46 if bass!=prev[2] else 1)
        alternatives = best[:,None]-transition*factor
        history.append(alternatives.argmax(0))
        best = alternatives.max(0)+scores
    choice = int(best.argmax())
    segments = []
    for j in reversed(range(len(observations))):
        t,stop,bass,strength,_,singing,melody = observations[j]
        root = int(roots[choice])
        suffix,intervals,_ = shapes[choice%count]
        low = bass if bass is not None else 36+root
        low = 34+(low-34)%12
        if len(intervals)==4:
            intervals = (0,intervals[1],intervals[3]) if low%12!=root else intervals[1:]
        notes = sorted(55+((root+i-55)%12) for i in intervals)
        name = NAMES[root]+suffix+('/'+NAMES[low%12] if low%12!=root else '')
        event = dict(time=t,end=stop,name=name,notes=notes,bass=low,strength=strength,singing=singing)
        if melody and profiles[choice,melody%12]:
            event['melody'] = melody
        segments.append(event)
        choice = int(history[j][choice])
    return list(reversed(segments))


def drum_hits(x):
    if x is None or np.max(abs(x)) < .003:
        return []
    y = x[::2]
    hits = []
    for midi, bounds, gap, threshold in [(36,[36,110],.19,.24),(38,[165,2400],.17,.34),(42,[5500,9900],.1,.19)]:
        f = signal.sosfilt(signal.butter(2,bounds,btype='bandpass',fs=SR//2,output='sos'), y)
        e = np.sqrt((f[:len(f)//220*220].reshape(-1,220)**2).mean(1))
        mx = np.percentile(e,99.7)
        if mx < .0004:
            continue
        for i in signal.find_peaks(e, height=mx*threshold, prominence=mx*.14, distance=int(gap*100))[0]:
            start = i
            while start>max(0,i-6) and e[start-1]>.24*e[i]:
                start -= 1
            hits.append([round(start*440/SR,4),midi,float(min(1,e[i]/mx))])
    return sorted(hits)


def analyse_backing(folder, config, voice, backing, source_level, bass=None, drums=None):
    """Write the render inputs from stereo vocals and mono instrumental buses."""
    if not np.isfinite(voice).all():
        raise ValueError('Vocal isolation failed. Try a different recording.')
    voice.T.astype('<f4').tofile(folder/'voice.raw')
    progress(49,'Measuring tempo and chord changes')
    if np.std(backing) < max(.01*source_level, 1e-8):
        raise ValueError('Too little backing audio to estimate the harmony.')
    y = signal.resample_poly(backing, 1, 4)
    bpm, phase, confident = pulse(y, config.get('tempo'))
    clean = backing - drums if drums is not None else backing
    bass_spec = harmonic_frames(signal.resample_poly(bass,1,4)) if bass is not None else None
    spec = harmonic_frames(signal.resample_poly(clean,1,4))
    sung = harmonic_frames(signal.resample_poly(voice.mean(0),1,4))
    events = harmony_map(y,bpm,phase,spec,sung,bass_spec)
    result = dict(bpm=bpm, frames=len(backing), confident=confident, chords=events,
                  weakVoice=bool(np.std(voice)<.03*source_level), hits=drum_hits(drums))
    if config.get('reconstruction') in ('faithful', 'enhanced'):
        if __package__:
            from .transcribe import transcribe
        else:
            from transcribe import transcribe
        progress(52, 'Tracing bass and instrumental lead notes')
        result['transcription'] = transcribe(clean, bass)
        if config['reconstruction'] == 'enhanced':
            backing.astype('<f4', copy=False).tofile(folder/'reference.raw')
    (folder/'analysis.json').write_text(json.dumps(result,allow_nan=False),encoding='utf8')
    progress(54,'Harmony mapped')


def main():
    folder = Path(sys.argv[1])
    config = json.loads((folder/'options.json').read_text(encoding='utf8'))
    progress(5,'Decoding audio')
    x = decode(folder/'source')
    stems = isolate(x, config['drums'])
    voice = stems.pop('vocals')
    backing = (x-voice).mean(0)
    source_level = np.std(x)
    del x
    bass = stems.pop('bass').mean(0) if 'bass' in stems else None
    drums = stems.pop('drums').mean(0) if 'drums' in stems else None
    analyse_backing(folder, config, voice, backing, source_level, bass, drums)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, subprocess.CalledProcessError, FileNotFoundError) as err:
        progress(-1, str(err) if isinstance(err, ValueError) else 'Cannot decode this file. Check FFmpeg and the audio format.')
        sys.exit(1)
