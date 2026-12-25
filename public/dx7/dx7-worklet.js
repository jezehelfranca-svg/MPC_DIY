/**
 * Stereo AudioWorkletProcessor wrapping the MIT-licensed `webaudiomodules/webdx7`
 * MSFA / Dexed WebAssembly core (`public/dx7/wasm/dx7.wasm.js` + `dx7.js`).
 * Runs Pascal Gauthier's (Dexed) / Raph Levien's (MSFA) exact 6-op Yamaha DX7 DSP
 * math in real time on the browser audio thread.
 */

class WebDx7Processor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufsize = 128;
    this.sr = globalThis.sampleRate || 48000;
    this.ready = false;
    this.pending = [];
    this.WAM = null;
    this.inst = 0;
    this.audiobus = 0;
    this.outLeftIdx = 0;
    this.failed = false;

    this.port.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (!this.ready) {
        if (!this.failed) this.pending.push(msg);
        return;
      }
      this.dispatch(msg);
    };

    this.initWasm();
  }

  initWasm() {
    try {
      const scope =
        (typeof AudioWorkletGlobalScope !== 'undefined' &&
          AudioWorkletGlobalScope.WAM &&
          AudioWorkletGlobalScope.WAM.DX7) ||
        (globalThis.WAM && globalThis.WAM.DX7);
      if (!scope) {
        this.fail('webdx7 WASM module missing (load dx7.wasm.js and dx7.js first).');
        return;
      }
      const finalize = () => {
        try {
          if (this.ready || this.failed) return;
          this.WAM = scope;
          const ctor = scope.cwrap('createModule', 'number', []);
          const init = scope.cwrap('wam_init', null, ['number', 'number', 'number', 'string']);
          this.wam_onmidi = scope.cwrap('wam_onmidi', null, ['number', 'number', 'number', 'number']);
          this.wam_onpatch = scope.cwrap('wam_onpatch', null, ['number', 'number', 'number']);
          this.wam_onprocess = scope.cwrap('wam_onprocess', 'number', ['number', 'number', 'number']);
          this.wam_onparam = scope.cwrap('wam_onparam', null, ['number', 'number', 'number']);
          this.wam_onsysex = scope.cwrap('wam_onsysex', null, ['number', 'number', 'number']);

          this.inst = ctor();
          init(this.inst, this.bufsize, this.sr, '');

          // Allocate 1 output bus with 2 float buffers (DX7 writes mono into slot 0)
          const obufs = scope._malloc(8);
          this.audiobus = scope._malloc(8);
          scope.setValue(this.audiobus, 0, 'i32');
          scope.setValue(this.audiobus + 4, obufs, 'i32');
          const bufL = scope._malloc(this.bufsize * 4);
          const bufR = scope._malloc(this.bufsize * 4);
          scope.setValue(obufs, bufL, 'i32');
          scope.setValue(obufs + 4, bufR, 'i32');
          this.outLeftIdx = bufL / 4;

          this.ready = true;
          for (const m of this.pending) this.dispatch(m);
          this.pending = [];
          this.port.postMessage({ type: 'ready', sampleRate: this.sr });
        } catch (err) {
          this.fail(err instanceof Error ? err.message : String(err));
        }
      };

      if (scope.calledRun && typeof scope.cwrap === 'function' && scope._malloc) {
        finalize();
      } else {
        const prev = scope.onRuntimeInitialized;
        scope.onRuntimeInitialized = () => {
          if (typeof prev === 'function') prev();
          finalize();
        };
      }
    } catch (err) {
      this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  fail(message) {
    this.failed = true;
    this.pending = [];
    this.port.postMessage({ type: 'error', message });
  }

  dispatch(msg) {
    const WAM = this.WAM;
    if (!WAM || !this.inst) return;
    switch (msg.type) {
      case 'midi': {
        this.wam_onmidi(this.inst, msg.status | 0, msg.data1 | 0, msg.data2 | 0);
        break;
      }
      case 'patch': {
        const bytes = msg.bytes instanceof Uint8Array ? msg.bytes : new Uint8Array(msg.bytes);
        if (bytes.length !== 128 && bytes.length !== 145) return;
        const ptr = WAM._malloc(bytes.length);
        WAM.HEAPU8.set(bytes, ptr);
        this.wam_onpatch(this.inst, ptr, bytes.length);
        WAM._free(ptr);
        break;
      }
      case 'sysex': {
        const bytes = msg.bytes instanceof Uint8Array ? msg.bytes : new Uint8Array(msg.bytes);
        if (bytes.length !== 4104) return;
        const ptr = WAM._malloc(bytes.length);
        WAM.HEAPU8.set(bytes, ptr);
        this.wam_onsysex(this.inst, ptr, bytes.length);
        WAM._free(ptr);
        break;
      }
      case 'param': {
        this.wam_onparam(this.inst, msg.key | 0, msg.value | 0);
        break;
      }
      case 'panic': {
        // Release sustain (CC64=0) + All Notes Off (CC123) + All Sound Off (CC120)
        this.wam_onmidi(this.inst, 0xb0, 64, 0);
        this.wam_onmidi(this.inst, 0xb0, 123, 0);
        this.wam_onmidi(this.inst, 0xb0, 120, 0);
        for (let n = 0; n < 128; n++) {
          this.wam_onmidi(this.inst, 0x80, n, 0);
        }
        break;
      }
      default:
        break;
    }
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const chL = out[0];
    const chR = out[1] || null;
    if (!this.ready || !this.WAM || !this.inst) {
      chL.fill(0);
      if (chR) chR.fill(0);
      return true;
    }
    this.wam_onprocess(this.inst, this.audiobus, 0);
    const src = this.WAM.HEAPF32.subarray(this.outLeftIdx, this.outLeftIdx + this.bufsize);
    chL.set(src);
    if (chR) chR.set(src);
    return true;
  }
}

registerProcessor('webdx7', WebDx7Processor);
