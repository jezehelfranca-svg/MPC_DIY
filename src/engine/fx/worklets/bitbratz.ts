/**
 * BitBratz AudioWorklet module (bit/sample-rate crusher + ZDF ladder filter + transient beat-repeat +
 * tempo-synced 6-step modulation sequencer), shipped as a string so it works unchanged under
 * `node --test`, `vite build` and `vite build --mode single` (no `?raw` imports).
 *
 * Authoring rules for the string below: no backticks, no dollar-brace sequences and no backslashes.
 *
 * Signal chain: input -> stutter (beat repeat) -> sample-rate/bit reduction -> 4-pole ladder LPF
 * (seq accent gain) -> dry/wet mix -> bypass crossfade.
 */
export const BITBRATZ_WORKLET_SOURCE = `
// BitBratz DSP. Stability notes: ZDF/TPT ladder with tanh feedback, cutoff <= 0.45*fs, k <= 3.98,
// one-pole smoothing on cutoff/resonance/gain, denormal flush, finite-output guard, pre-allocated buffers.
var BB_SEQ_CUT = [1.0, 0.45, 0.8, 0.25, 0.6, 0.15];
var BB_SEQ_GAIN = [1.0, 0.7, 0.9, 0.6, 1.0, 0.75];
var BB_STUT_REPS = [4, 2, 3, 4, 2, 3];
var BB_MAX_K = 3.98;

function bbFlush(x) { return Math.abs(x) < 1e-18 ? 0 : x; }
function bbSoftLimit(y) {
  var a = Math.abs(y);
  if (a <= 1) return y;
  var l = 1 + Math.tanh(a - 1);
  return y < 0 ? -l : l;
}

class BitbratzProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'smpRate', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'bits', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'mix', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'filter', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'stutter', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'seq', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'bpm', defaultValue: 120, minValue: 40, maxValue: 240, automationRate: 'k-rate' },
      { name: 'bypass', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ];
  }

  constructor() {
    super();
    this.disposed = false;
    this.port.onmessage = (e) => { if (e.data && e.data.type === 'dispose') this.disposed = true; };
    var sr = sampleRate;
    this.sr = sr;
    // Stutter ring buffer: pre-allocated once (2 s @ 96 kHz covers the slowest tempo), never reallocated.
    this.ringSize = Math.max(192000, Math.ceil(2 * sr));
    this.ringL = new Float32Array(this.ringSize);
    this.ringR = new Float32Array(this.ringSize);
    this.fs = new Float64Array(8);
    this.held = new Float64Array(2);
    this.xf = Math.max(8, Math.round(0.003 * sr));
    this.preRoll = Math.round(0.002 * sr);
    this.lockoutFrames = Math.round(0.08 * sr);
    this.smoothC = 1 - Math.exp(-1 / (0.004 * sr));
    this.envAttA = 1 - Math.exp(-1 / (0.001 * sr));
    this.envRelA = 1 - Math.exp(-1 / (0.008 * sr));
    this.envSlowA = 1 - Math.exp(-1 / (0.06 * sr));
    this.initialised = false;
    this.resetState();
  }

  resetState() {
    this.fs.fill(0);
    this.held[0] = 0;
    this.held[1] = 0;
    this.holdPhase = 1;
    this.ringL.fill(0);
    this.ringR.fill(0);
    this.wp = 0;
    this.stState = 0;
    this.stEnv = 0;
    this.stLockout = 0;
    this.stLs = 0;
    this.stL = 0;
    this.stQ = 0;
    this.stCap = 0;
    this.stReps = 0;
    this.stRepsDone = 0;
    this.stExit = false;
    this.envF = 0;
    this.envS = 0;
    this.armed = true;
    this.cutS = 0.45 * this.sr;
    this.kS = 0;
    this.gainS = 1;
  }

  pv(arr, def, lo, hi) {
    var v = arr && arr.length > 0 ? arr[0] : def;
    if (typeof v !== 'number' || !Number.isFinite(v)) v = def;
    return v < lo ? lo : v > hi ? hi : v;
  }

  ladder(o, x, G, G2, G3, G4, beta, k) {
    var fs = this.fs;
    var s1 = fs[o], s2 = fs[o + 1], s3 = fs[o + 2], s4 = fs[o + 3];
    var S = beta * (G3 * s1 + G2 * s2 + G * s3 + s4);
    var uLin = (x - k * S) / (1 + k * G4);
    var y4est = G4 * uLin + S;
    var u = x - k * Math.tanh(y4est);
    var v = (u - s1) * G;
    var y1 = v + s1;
    fs[o] = bbFlush(y1 + v);
    v = (y1 - s2) * G;
    var y2 = v + s2;
    fs[o + 1] = bbFlush(y2 + v);
    v = (y2 - s3) * G;
    var y3 = v + s3;
    fs[o + 2] = bbFlush(y3 + v);
    v = (y3 - s4) * G;
    var y4 = v + s4;
    fs[o + 3] = bbFlush(y4 + v);
    return y4;
  }

  process(inputs, outputs, parameters) {
    if (this.disposed) return false;
    var output = outputs[0];
    if (!output || output.length === 0) return true;
    var outL = output[0];
    var outR = output.length > 1 ? output[1] : null;
    var n = outL.length;
    var input = inputs[0];
    var inL = input && input.length > 0 ? input[0] : null;
    var inR = input && input.length > 1 ? input[1] : inL;

    var sr = this.sr;
    var smpRate = this.pv(parameters.smpRate, 0, 0, 1);
    var bits = this.pv(parameters.bits, 0, 0, 1);
    var mix = this.pv(parameters.mix, 1, 0, 1);
    var filter = this.pv(parameters.filter, 0, 0, 1);
    var stutter = this.pv(parameters.stutter, 0, 0, 1);
    var seq = this.pv(parameters.seq, 0, 0, 1);
    var bpm = this.pv(parameters.bpm, 120, 40, 240);
    var byTarget = this.pv(parameters.bypass, 0, 0, 1) >= 0.5 ? 1 : 0;

    if (!this.initialised) {
      this.initialised = true;
      this.byS = byTarget;
      this.mixS = mix;
      this.smpS = smpRate;
      this.bitsS = bits;
    }

    // Fully bypassed: clean dry pass-through.
    if (byTarget === 1 && this.byS >= 1) {
      for (var b = 0; b < n; b++) {
        var a0 = inL ? inL[b] : 0;
        outL[b] = a0;
        if (outR) outR[b] = inR ? inR[b] : a0;
      }
      for (var c = 2; c < output.length; c++) output[c].fill(0);
      return true;
    }

    // Block-rate smoothing of the "macro" controls.
    var blockC = 1 - Math.exp(-n / (0.02 * sr));
    this.mixS += (mix - this.mixS) * blockC;
    this.smpS += (smpRate - this.smpS) * blockC;
    this.bitsS += (bits - this.bitsS) * blockC;
    var effRate = sr * Math.pow(800 / sr, this.smpS);
    var holdInc = Math.min(1, Math.max(800 / sr, effRate / sr));
    var bitsEff = Math.min(16, Math.max(2, 16 - 14 * this.bitsS));
    var qStep = Math.pow(2, bitsEff - 1);
    var byC = 1 - Math.exp(-n / (0.008 * sr));

    var maxCut = 0.45 * sr;
    var baseCut = Math.min(maxCut, 20000 * Math.pow(200 / 20000, filter));
    var baseK = BB_MAX_K * filter * filter;
    var stepFrames = (sr * 30) / bpm;
    var stutterOn = stutter > 0.02;
    var stutDiv = 1 + Math.floor(Math.min(0.999, stutter) * 4);
    var xf = this.xf;
    var ringN = this.ringSize;
    var ringL = this.ringL;
    var ringR = this.ringR;
    var sc = this.smoothC;
    var lastStep = -1;
    var cutTarget = baseCut;
    var kTarget = baseK;
    var gainTarget = 1;
    var frame0 = currentFrame;

    for (var i = 0; i < n; i++) {
      var x0 = inL ? inL[i] : 0;
      var x1 = inR ? inR[i] : x0;
      if (!Number.isFinite(x0)) x0 = 0;
      if (!Number.isFinite(x1)) x1 = 0;
      var dryL = x0;
      var dryR = x1;

      // ---- tempo sync: step index from the global frame counter and bpm
      var stepIdx = Math.floor((frame0 + i) / stepFrames) % 6;
      if (stepIdx !== lastStep) {
        lastStep = stepIdx;
        cutTarget = Math.min(maxCut, Math.max(20, baseCut * Math.pow(BB_SEQ_CUT[stepIdx], seq)));
        kTarget = Math.min(BB_MAX_K, baseK + 0.9 * seq);
        gainTarget = 1 - seq * (1 - BB_SEQ_GAIN[stepIdx]);
      }

      // ---- transient detector (hysteresis + lockout)
      var m = Math.abs(x0 + x1) * 0.5;
      this.envF += (m - this.envF) * (m > this.envF ? this.envAttA : this.envRelA);
      this.envS += (m - this.envS) * this.envSlowA;
      this.envF = bbFlush(this.envF);
      this.envS = bbFlush(this.envS);
      if (this.stLockout > 0) this.stLockout--;
      if (!this.armed && this.envF < this.envS * 1.15 + 0.004) this.armed = true;
      if (!stutterOn && this.stState === 1) this.stState = 0;
      if (stutterOn && this.armed && this.stLockout === 0 && this.stState === 0 &&
          this.envF > 0.03 && this.envF > this.envS * 1.8 + 0.01) {
        this.armed = false;
        var L = Math.floor(stepFrames / stutDiv);
        var maxL = Math.floor(ringN / 2) - 1;
        if (L > maxL) L = maxL;
        if (L < xf * 4) L = xf * 4;
        var pre = Math.min(this.preRoll, Math.floor(L / 4));
        this.stL = L;
        this.stLs = (this.wp - pre + ringN) % ringN;
        this.stCap = L - pre;
        this.stQ = 0;
        this.stReps = BB_STUT_REPS[stepIdx] * stutDiv;
        this.stRepsDone = 0;
        this.stExit = false;
        this.stState = 1;
      }

      // ---- record (frozen while the loop plays so it cannot be overwritten)
      if (this.stState < 2) {
        ringL[this.wp] = x0;
        ringR[this.wp] = x1;
        this.wp = this.wp + 1 >= ringN ? 0 : this.wp + 1;
        if (this.stState === 1) {
          this.stCap--;
          if (this.stCap <= 0) { this.stState = 2; this.stQ = 0; }
        }
      }

      // ---- loop playback with Hann crossfades at the edges and on enter/exit
      var s0 = x0;
      var s1 = x1;
      if (this.stState === 2) {
        var q = this.stQ;
        var Ls = this.stL;
        var idx = this.stLs + q;
        if (idx >= ringN) idx -= ringN;
        var lpL = ringL[idx];
        var lpR = ringR[idx];
        if (q >= Ls - xf) {
          var w = (q - (Ls - xf)) / xf;
          var idx2 = this.stLs + (q - (Ls - xf));
          if (idx2 >= ringN) idx2 -= ringN;
          lpL = lpL * (1 - w) + ringL[idx2] * w;
          lpR = lpR * (1 - w) + ringR[idx2] * w;
        }
        q++;
        if (q >= Ls) {
          q = xf;
          this.stRepsDone++;
          if (this.stRepsDone >= this.stReps) this.stExit = true;
        }
        this.stQ = q;
        if (!stutterOn) this.stExit = true;
        var envT = this.stExit ? 0 : 1;
        if (this.stEnv < envT) this.stEnv = Math.min(envT, this.stEnv + 1 / xf);
        else if (this.stEnv > envT) this.stEnv = Math.max(envT, this.stEnv - 1 / xf);
        var hann = 0.5 - 0.5 * Math.cos(Math.PI * this.stEnv);
        s0 = x0 * (1 - hann) + lpL * hann;
        s1 = x1 * (1 - hann) + lpR * hann;
        if (this.stExit && this.stEnv <= 0) {
          this.stState = 0;
          this.stExit = false;
          this.stLockout = this.lockoutFrames;
        }
      }

      // ---- sample-rate and bit-depth reduction (sample and hold)
      this.holdPhase += holdInc;
      if (this.holdPhase >= 1) {
        this.holdPhase -= 1;
        if (this.holdPhase > 1) this.holdPhase = 0;
        var c0 = s0 > 2 ? 2 : s0 < -2 ? -2 : s0;
        var c1 = s1 > 2 ? 2 : s1 < -2 ? -2 : s1;
        this.held[0] = Math.round(c0 * qStep) / qStep;
        this.held[1] = Math.round(c1 * qStep) / qStep;
      }

      // ---- smoothed ladder low-pass (seq steps glide, never zipper)
      this.cutS += (cutTarget - this.cutS) * sc;
      this.kS += (kTarget - this.kS) * sc;
      this.gainS += (gainTarget - this.gainS) * sc;
      var fc = this.cutS > maxCut ? maxCut : this.cutS < 20 ? 20 : this.cutS;
      var k = this.kS > BB_MAX_K ? BB_MAX_K : this.kS < 0 ? 0 : this.kS;
      var g = Math.tan(Math.PI * fc / sr);
      var G = g / (1 + g);
      var G2 = G * G;
      var G4 = G2 * G2;
      var beta = 1 / (1 + g);
      var fyL = this.ladder(0, this.held[0], G, G2, G2 * G, G4, beta, k);
      var fyR = this.ladder(4, this.held[1], G, G2, G2 * G, G4, beta, k);
      var comp = (1 + 0.35 * k) * this.gainS;
      var wetL = bbSoftLimit(fyL * comp);
      var wetR = bbSoftLimit(fyR * comp);

      // ---- dry/wet mix and bypass crossfade
      var mx = this.mixS;
      var yL = dryL * (1 - mx) + wetL * mx;
      var yR = dryR * (1 - mx) + wetR * mx;
      this.byS += (byTarget - this.byS) * byC;
      if (Math.abs(byTarget - this.byS) < 1e-4) this.byS = byTarget;
      var by = this.byS;
      if (by > 0) {
        yL = yL * (1 - by) + dryL * by;
        yR = yR * (1 - by) + dryR * by;
      }
      yL = yL > 4 ? 4 : yL < -4 ? -4 : yL;
      yR = yR > 4 ? 4 : yR < -4 ? -4 : yR;

      if (!Number.isFinite(yL) || !Number.isFinite(yR)) {
        this.resetState();
        yL = 0;
        yR = 0;
      }
      outL[i] = yL;
      if (outR) outR[i] = yR;
    }
    for (var ch = 2; ch < output.length; ch++) output[ch].fill(0);
    return true;
  }
}
registerProcessor("bitbratz-processor", BitbratzProcessor);
`;
