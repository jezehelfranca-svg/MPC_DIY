/**
 * GenLoss AudioWorklet module (generation-loss tape: wow/flutter pitch drift via a Hermite-interpolated
 * delay line, asymmetric tape saturation + DC blocker, 12 SVF band-limiting "media" models, seeded
 * stochastic dropouts), shipped as a string so it works unchanged under `node --test`, `vite build` and
 * `vite build --mode single` (no `?raw` imports).
 *
 * Authoring rules for the string below: no backticks, no dollar-brace sequences and no backslashes.
 */
export const GENLOSS_WORKLET_SOURCE = `
// GenLoss DSP. Stability notes: power-of-two ring (4096) with base delay > max modulation + 4 so the
// read head never reaches the write head, cubic Hermite reads, seeded PRNG (deterministic), Simper SVF with
// smoothed coefficients, DC blocker after the asymmetric saturator, envelope-ramped dropouts, finite guard.
var GL_MASK = 4095;
var GL_DC_R = 0.995;
// Model table: [highpass Hz, lowpass Hz, Q]  (0 Flat, 1 4-Track, 2 Cassette, 3 VHS, 4 Dictaphone,
// 5 Reel-to-Reel, 6 Microcassette, 7 AM Radio, 8 Telephone, 9 Vinyl 78, 10 Walkman, 11 Broadcast)
var GL_MODELS = [
  [20, 20000, 0.707],
  [40, 11000, 0.8],
  [60, 9000, 0.9],
  [80, 6500, 1.0],
  [300, 3400, 1.2],
  [30, 15000, 0.75],
  [400, 3000, 1.5],
  [200, 4500, 1.0],
  [300, 3300, 1.8],
  [150, 5000, 1.1],
  [70, 8000, 0.9],
  [50, 14000, 0.8]
];

function glFlush(x) { return Math.abs(x) < 1e-18 ? 0 : x; }
function glSoftLimit(y) {
  var a = Math.abs(y);
  if (a <= 1) return y;
  var l = 1 + Math.tanh(a - 1);
  return y < 0 ? -l : l;
}

class GenLossProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'wow', defaultValue: 0.25, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'saturate', defaultValue: 0.2, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'volume', defaultValue: 1, minValue: 0, maxValue: 1.5, automationRate: 'k-rate' },
      { name: 'flutter', defaultValue: 0.15, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'failure', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'model', defaultValue: 1, minValue: 0, maxValue: 11, automationRate: 'k-rate' },
      { name: 'bypass', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ];
  }

  constructor() {
    super();
    this.disposed = false;
    this.port.onmessage = (e) => { if (e.data && e.data.type === 'dispose') this.disposed = true; };
    var sr = sampleRate;
    this.sr = sr;
    // Pre-allocated, power-of-two stereo ring.
    this.ringL = new Float32Array(GL_MASK + 1);
    this.ringR = new Float32Array(GL_MASK + 1);
    // Maximum total modulation excursion (samples): 7.5 ms, capped so base + mod always fits the ring.
    this.maxMod = Math.min(Math.ceil(0.0075 * sr), 2000);
    this.baseDelay = this.maxMod + 4;
    this.wowDepth = this.maxMod * 0.8;
    this.flutDepth = this.maxMod * 0.16;
    this.nzA = 1 - Math.exp(-2 * Math.PI * 40 / sr);
    this.nzScale = 0.4 / Math.sqrt((1 / 3) * this.nzA / (2 - this.nzA));
    this.svf = new Float64Array(8);
    this.dc = new Float64Array(4);
    this.fl = new Float64Array(2);
    this.tau = 2 * Math.PI;
    this.lpDropA = 1 - Math.exp(-2 * Math.PI * 800 / sr);
    this.dropAtt = 1 - Math.exp(-1 / (0.003 * sr));
    this.dropRel = 1 - Math.exp(-1 / (0.02 * sr));
    this.modelC = 1 - Math.exp(-8 / (0.03 * sr));
    this.initialised = false;
    this.resetState();
  }

  resetState() {
    this.ringL.fill(0);
    this.ringR.fill(0);
    this.svf.fill(0);
    this.dc.fill(0);
    this.fl.fill(0);
    this.wp = 0;
    this.phW = 0;
    this.phW2 = 0;
    this.phF = 0;
    this.nz = 0;
    this.rng = 0x1badf00d | 0;
    this.dropLeft = 0;
    this.dropE = 0;
    this.dropAmt = 0;
    this.hpS = GL_MODELS[1][0];
    this.lpS = GL_MODELS[1][1];
    this.qS = GL_MODELS[1][2];
    this.a1h = 0; this.a2h = 0; this.a3h = 0; this.kh = 1;
    this.a1l = 0; this.a2l = 0; this.a3l = 0; this.kl = 1;
    this.coefInit = false;
  }

  rand() {
    var x = this.rng | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rng = x;
    return (x >>> 0) / 4294967296;
  }

  pv(arr, def, lo, hi) {
    var v = arr && arr.length > 0 ? arr[0] : def;
    if (typeof v !== 'number' || !Number.isFinite(v)) v = def;
    return v < lo ? lo : v > hi ? hi : v;
  }

  // Cubic Hermite (4-point, 3rd order) read at fractional delay d behind write index w.
  herm(ring, w, d) {
    var pos = w - d;
    var ip = Math.floor(pos);
    var t = pos - ip;
    ip = ip | 0;
    var ym1 = ring[(ip - 1) & GL_MASK];
    var y0 = ring[ip & GL_MASK];
    var y1 = ring[(ip + 1) & GL_MASK];
    var y2 = ring[(ip + 2) & GL_MASK];
    var c1 = 0.5 * (y1 - ym1);
    var c2 = ym1 - 2.5 * y0 + 2 * y1 - 0.5 * y2;
    var c3 = 0.5 * (y2 - ym1) + 1.5 * (y0 - y1);
    return ((c3 * t + c2) * t + c1) * t + y0;
  }

  updateCoefs(sr) {
    var maxF = 0.45 * sr;
    var fh = this.hpS < 10 ? 10 : this.hpS > maxF ? maxF : this.hpS;
    var fl = this.lpS < 100 ? 100 : this.lpS > maxF ? maxF : this.lpS;
    var q = this.qS < 0.5 ? 0.5 : this.qS > 4 ? 4 : this.qS;
    var k = 1 / q;
    var gh = Math.tan(Math.PI * fh / sr);
    var gl = Math.tan(Math.PI * fl / sr);
    this.kh = k;
    this.a1h = 1 / (1 + gh * (gh + k));
    this.a2h = gh * this.a1h;
    this.a3h = gh * this.a2h;
    this.kl = k;
    this.a1l = 1 / (1 + gl * (gl + k));
    this.a2l = gl * this.a1l;
    this.a3l = gl * this.a2l;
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
    var wow = this.pv(parameters.wow, 0.25, 0, 1);
    var sat = this.pv(parameters.saturate, 0.2, 0, 1);
    var vol = this.pv(parameters.volume, 1, 0, 1.5);
    var flut = this.pv(parameters.flutter, 0.15, 0, 1);
    var fail = this.pv(parameters.failure, 0, 0, 1);
    var model = Math.round(this.pv(parameters.model, 1, 0, 11));
    var byTarget = this.pv(parameters.bypass, 0, 0, 1) >= 0.5 ? 1 : 0;

    if (!this.initialised) {
      this.initialised = true;
      this.byS = byTarget;
      this.wowS = wow;
      this.satS = sat;
      this.volS = vol;
      this.flutS = flut;
      this.failS = fail;
      this.hpS = GL_MODELS[model][0];
      this.lpS = GL_MODELS[model][1];
      this.qS = GL_MODELS[model][2];
    }

    if (byTarget === 1 && this.byS >= 1) {
      for (var b = 0; b < n; b++) {
        var a0 = inL ? inL[b] : 0;
        outL[b] = a0;
        if (outR) outR[b] = inR ? inR[b] : a0;
      }
      for (var c = 2; c < output.length; c++) output[c].fill(0);
      return true;
    }

    var blockC = 1 - Math.exp(-n / (0.03 * sr));
    this.wowS += (wow - this.wowS) * blockC;
    this.satS += (sat - this.satS) * blockC;
    this.volS += (vol - this.volS) * blockC;
    this.flutS += (flut - this.flutS) * blockC;
    this.failS += (fail - this.failS) * blockC;
    var byC = 1 - Math.exp(-n / (0.008 * sr));

    // Asymmetric tape saturation shape (small-signal-normalised so low levels stay near unity).
    var drive = 1 + this.satS * 6;
    var bias = 0.15 * this.satS;
    var tb = Math.tanh(bias);
    var norm = Math.tanh(drive * 0.5 + bias) - tb;
    var satGain = norm > 1e-6 ? 0.5 / norm : 1;
    var satMix = this.satS;

    var tgt = GL_MODELS[model];
    var tau = this.tau;
    var maxMod = this.maxMod;
    var baseDelay = this.baseDelay;
    var wowDepth = this.wowDepth * this.wowS;
    var flutDepth = this.flutDepth * this.flutS;
    var pDrop = this.failS * this.failS * 6 / sr;
    var ringL = this.ringL;
    var ringR = this.ringR;
    var svf = this.svf;
    var dc = this.dc;
    var flp = this.fl;

    for (var i = 0; i < n; i++) {
      var x0 = inL ? inL[i] : 0;
      var x1 = inR ? inR[i] : x0;
      if (!Number.isFinite(x0)) x0 = 0;
      if (!Number.isFinite(x1)) x1 = 0;
      var dryL = x0;
      var dryR = x1;

      // ---- ring write
      var w = this.wp;
      ringL[w] = x0;
      ringR[w] = x1;
      this.wp = (w + 1) & GL_MASK;

      // ---- wow (slow drift) and flutter (fast jitter + filtered seeded noise)
      this.phW += 0.55 / sr; if (this.phW >= 1) this.phW -= 1;
      this.phW2 += 0.19 / sr; if (this.phW2 >= 1) this.phW2 -= 1;
      this.phF += 9.5 / sr; if (this.phF >= 1) this.phF -= 1;
      this.nz += ((this.rand() * 2 - 1) - this.nz) * this.nzA;
      var nzv = this.nz * this.nzScale;
      nzv = nzv > 1 ? 1 : nzv < -1 ? -1 : nzv;
      var mod = wowDepth * (0.7 * Math.sin(tau * this.phW) + 0.3 * Math.sin(tau * this.phW2 + 1))
        + flutDepth * (0.6 * Math.sin(tau * this.phF) + 0.4 * nzv);
      mod = mod > maxMod ? maxMod : mod < -maxMod ? -maxMod : mod;
      var d = baseDelay + mod;
      d = d < 4 ? 4 : d > 4088 ? 4088 : d;
      var v0 = this.herm(ringL, w, d);
      var v1 = this.herm(ringR, w, d);

      // ---- asymmetric tape saturation, then 1-pole DC blocker
      if (satMix > 0.0005) {
        var s0 = (Math.tanh(drive * v0 + bias) - tb) * satGain;
        var s1 = (Math.tanh(drive * v1 + bias) - tb) * satGain;
        v0 += (s0 - v0) * satMix;
        v1 += (s1 - v1) * satMix;
      }
      var dy0 = v0 - dc[0] + GL_DC_R * dc[1];
      var dy1 = v1 - dc[2] + GL_DC_R * dc[3];
      dc[0] = v0; dc[1] = glFlush(dy0);
      dc[2] = v1; dc[3] = glFlush(dy1);
      v0 = dy0;
      v1 = dy1;

      // ---- media model: smoothed HP + LP Simper SVF (coefficients refreshed every 8 samples)
      if ((i & 7) === 0 || !this.coefInit) {
        var mc = this.modelC;
        this.hpS += (tgt[0] - this.hpS) * mc;
        this.lpS += (tgt[1] - this.lpS) * mc;
        this.qS += (tgt[2] - this.qS) * mc;
        this.updateCoefs(sr);
        this.coefInit = true;
      }
      // highpass stage
      var hv3 = v0 - svf[1];
      var hv1 = this.a1h * svf[0] + this.a2h * hv3;
      var hv2 = svf[1] + this.a2h * svf[0] + this.a3h * hv3;
      svf[0] = glFlush(2 * hv1 - svf[0]);
      svf[1] = glFlush(2 * hv2 - svf[1]);
      var hp0 = v0 - this.kh * hv1 - hv2;
      hv3 = v1 - svf[5];
      hv1 = this.a1h * svf[4] + this.a2h * hv3;
      hv2 = svf[5] + this.a2h * svf[4] + this.a3h * hv3;
      svf[4] = glFlush(2 * hv1 - svf[4]);
      svf[5] = glFlush(2 * hv2 - svf[5]);
      var hp1 = v1 - this.kh * hv1 - hv2;
      // lowpass stage
      var lv3 = hp0 - svf[3];
      var lv1 = this.a1l * svf[2] + this.a2l * lv3;
      var lv2 = svf[3] + this.a2l * svf[2] + this.a3l * lv3;
      svf[2] = glFlush(2 * lv1 - svf[2]);
      svf[3] = glFlush(2 * lv2 - svf[3]);
      var e0 = lv2;
      lv3 = hp1 - svf[7];
      lv1 = this.a1l * svf[6] + this.a2l * lv3;
      lv2 = svf[7] + this.a2l * svf[6] + this.a3l * lv3;
      svf[6] = glFlush(2 * lv1 - svf[6]);
      svf[7] = glFlush(2 * lv2 - svf[7]);
      var e1 = lv2;

      // ---- failure: seeded stochastic dropouts with smooth gain + low-pass envelope (never hard-gated)
      if (this.dropLeft > 0) {
        this.dropLeft--;
      } else if (this.failS > 0.001 && this.rand() < pDrop) {
        this.dropLeft = Math.floor((0.02 + 0.13 * this.rand()) * sr * (0.5 + 0.5 * this.failS));
        this.dropAmt = Math.min(0.95, (0.35 + 0.6 * this.failS) * (0.5 + 0.5 * this.rand()));
      }
      var dropT = this.dropLeft > 0 ? this.dropAmt : 0;
      this.dropE += (dropT - this.dropE) * (dropT > this.dropE ? this.dropAtt : this.dropRel);
      this.dropE = glFlush(this.dropE);
      flp[0] += (e0 - flp[0]) * this.lpDropA;
      flp[1] += (e1 - flp[1]) * this.lpDropA;
      flp[0] = glFlush(flp[0]);
      flp[1] = glFlush(flp[1]);
      var lb = this.dropE * 1.5 > 1 ? 1 : this.dropE * 1.5;
      var dg = 1 - this.dropE;
      e0 = (e0 * (1 - lb) + flp[0] * lb) * dg;
      e1 = (e1 * (1 - lb) + flp[1] * lb) * dg;

      // ---- output level, soft limit, bypass crossfade
      var yL = glSoftLimit(e0 * this.volS);
      var yR = glSoftLimit(e1 * this.volS);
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
registerProcessor("genloss-processor", GenLossProcessor);
`;
