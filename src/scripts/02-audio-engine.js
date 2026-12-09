/* =============================================================================
 * 2 · AUDIO ENGINE CORE
 * -----------------------------------------------------------------------------
 * One AudioContext for the whole app. Every Output module feeds BUS, which runs
 * through the mastering chain (SECTION 23), a safety soft-clip, the meter
 * analyser and the monitor volume.
 *
 *      [Output modules] → bus → MASTER CHAIN → softClip → masterAna → masterGain (monitor) → speakers
 *
 * The context starts suspended until the splash screen is clicked (browser rule).
 * ==========================================================================*/
/* -----------------------------------------------------------------------------
 * 2.1 · ENGINE
 * -----------------------------------------------------------------------------
 * Everything that needs an AudioContext lives on one object.
 *
 *  engine.ac          the context (AudioContext or OfflineAudioContext)
 *  engine.now()       current audio time
 *  engine.setAP/cah   AudioParam helpers bound to this engine's clock
 *  engine.bus         modules connect here to be heard
 *  engine.noise       { white, pink }  shared looping buffers (after init())
 *  engine.waves       name -> PeriodicWave                      (after init())
 *  engine.hasWorklet  true once the crusher worklet is registered
 *  engine.transport   timeline (see 3.2)
 *
 *  engine.master     mastering chain (SECTION 23)
 *  engine.masterGain monitor volume (after mastering — never affects exports)
 *
 *  [Output modules] → bus → master chain → [live: softClip] → masterAna → masterGain → destination
 * --------------------------------------------------------------------------- */
/**
 * Brick-wall soft clipper: transparent below ~0.8, smooth knee, never exceeds
 * ±0.99. A WaveShaper clamps its INPUT to ±1, so the signal is scaled by 1/4
 * first and the curve covers ±4 (≈ +12 dBFS of headroom before hard clipping).
 * Returns {input, output} nodes.
 */
function mkSoftClip(ac, oversample = '2x', K = .8, CEIL = .99) {
  const RANGE = 4, N = 4096;
  const pre = ac.createGain(); pre.gain.value = 1 / RANGE;
  const ws  = ac.createWaveShaper();
  const c   = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const u = (i / (N - 1) * 2 - 1) * RANGE, a = Math.abs(u);
    const y = a <= K ? a : K + (CEIL - K) * Math.tanh((a - K) / (CEIL - K));
    c[i] = Math.sign(u) * y;
  }
  ws.curve = c; ws.oversample = oversample;
  pre.connect(ws);
  return { input: pre, output: ws };
}
 function createEngine(ac) {
  const engine = {
    ac: null,                        // set by attach(): the live app attaches on the first click
    sampleRate: 0,
    now: () => (engine.ac ? engine.ac.currentTime : 0),
    noise: { white: null, pink: null },
    waves: {},
    hasWorklet: false,
    transport: null,
    bus: null, masterGain: null, masterAna: null
  };
  /* AudioParam helpers (click-free move / cancel-and-hold) */
  engine.setAP = (p, v, t) => {
    if (!p) return;
    try { p.setTargetAtTime(v, engine.ac.currentTime, t || 0.012); }
    catch (e) { p.value = v; }
  };
  engine.cah = (p, t) => {
    try { if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t); else p.cancelScheduledValues(t); }
    catch (e) { /* ignore */ }
  };
  /* transport + tempo-aware helper (needs no context until it plays) */
  engine.transport = createTransport(engine);
  engine.beatSec   = () => engine.transport.beatSec();
  /**
   * Bind an AudioContext and build the master chain. Idempotent.
   * The live app calls this from boot() (inside the user gesture), so no context is
   * ever created before the user interacts — browsers warn about that otherwise.
   */
  engine.attach = ac => {
    if (engine.ac) return engine;
    engine.ac = ac;
    engine.sampleRate = ac.sampleRate;
    engine.offline = typeof OfflineAudioContext !== 'undefined' && ac instanceof OfflineAudioContext;
    /* master section:  bus → MASTERING (SECTION 23) → [live: safety clip] → meter → monitor volume → out
       The monitor volume sits AFTER mastering, so it never changes what gets mastered
       or exported. Offline renders skip the safety clip: the exact limiter runs after. */
    const bus = ac.createGain();
    const master = createMasterChain(engine);
    const ana = ac.createAnalyser(); ana.fftSize = 2048;
    const mon = ac.createGain(); mon.gain.value = 0.72;
    bus.connect(master.input);
    if (engine.offline) master.output.connect(ana);
    else { const clip = mkSoftClip(ac, '2x', .97, .999); master.output.connect(clip.input); clip.output.connect(ana); }
    ana.connect(mon).connect(ac.destination);
    engine.bus = bus; engine.masterGain = mon; engine.masterAna = ana; engine.master = master;
    return engine;
  };
  /**
   * Async setup: shared noise, wavetables and the crusher worklet.
   * Must finish before the first module is built.
   * @param {{workletSrc?:string}} [o]
   */
  engine.init = async ({ workletSrc } = {}) => {
    const ac = engine.ac;
    try { await ac.resume(); } catch (e) { /* offline contexts / blocked autoplay */ }
    engine.noise.white = mkNoise(ac, false);
    engine.noise.pink  = mkNoise(ac, true);
    initTables(ac, engine.waves);
    engine.hasWorklet = false;
    if (workletSrc && ac.audioWorklet) {
      /* Blob URL first; Chromium refuses blob: worklets on file:// pages, where a
         data: URL still works. ScriptProcessor is the last resort. */
      const blobUrl = () => URL.createObjectURL(new Blob([workletSrc], { type: 'application/javascript' }));
      const dataUrl = () => 'data:application/javascript;base64,' +
                            btoa(unescape(encodeURIComponent(workletSrc)));
      for (const mk of [blobUrl, dataUrl]) {
        let url = null;
        try { url = mk(); await ac.audioWorklet.addModule(url); engine.hasWorklet = true; break; }
        catch (e) { /* try the next loader */ }
        finally { if (url && url.startsWith('blob:')) URL.revokeObjectURL(url); }
      }
      if (!engine.hasWorklet) console.warn('AudioWorklet unavailable — using ScriptProcessor fallback');
    }
    if (engine.master) engine.master.upgrade();          // density + true-peak limiter stages
    return engine;
  };
  if (ac) engine.attach(ac);                        // offline renders attach immediately
  return engine;
}
/* ---- the default engine + short aliases for APP-SHELL code only
   (recorder, toolbar, scheduler). Modules must use m.ctx instead. ---- */
const ENGINE = createEngine(null);           // context is attached on the first click (startAudio)
let AC = null;                               // ENGINE.ac once started
const now    = () => ENGINE.now();
const setAP  = (p, v, t) => ENGINE.setAP(p, v, t);
const transport = ENGINE.transport;
/**
 * Output buffer size preference (AudioContext latencyHint), chosen in the perf panel.
 *   interactive  smallest buffer: lowest latency, least headroom against dropouts
 *   balanced     (default) ~2× buffer: still fine for playing, much more robust
 *   playback     largest buffer: for big racks / weak machines; keyboard feels late
 * Can only be applied when the context is created, i.e. on the next start.
 */
const LAT_KEY = 'mod_latency';
const latencyPref = () => {
  try { const v = localStorage.getItem(LAT_KEY); if (['interactive', 'balanced', 'playback'].includes(v)) return v; } catch (e) {}
  return 'balanced';
};
/** Create the live AudioContext (must run inside a user gesture). Idempotent. */
function startAudio() {
  if (ENGINE.ac) return ENGINE;
  ENGINE.attach(new (window.AudioContext || window.webkitAudioContext)({ latencyHint: latencyPref() }));
  AC = ENGINE.ac;
  try { audioSessionSetup(); } catch (e) { console.warn('[audio] session setup', e); }      // SECTION 25.5
  ENGINE.masterGain.gain.value = +$('#mvol').value;
  return ENGINE;
}
const beatSec = () => transport.beatSec();
/** Legacy facade so `clock.bpm = 128` in presets and `clock.playing` keep working. */
const clock = {
  get bpm()     { return transport.bpm; },
  set bpm(v)    { transport.setTempo(v); },
  get playing() { return transport.playing; }
};
/* ---------------------------------------------------------------- noise buffers */
function mkNoise(ac, pink) {
  const len = ac.sampleRate * 3;
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const d = buf.getChannelData(0);
  if (!pink) {
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  } else {
    /* Paul Kellet's refined pink filter (-3 dB/oct) applied to white noise */
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = .99886 * b0 + w * .0555179;  b1 = .99332 * b1 + w * .0750759;
      b2 = .96900 * b2 + w * .1538520;  b3 = .86650 * b3 + w * .3104856;
      b4 = .55000 * b4 + w * .5329522;  b5 = -.7616 * b5 - w * .0168980;
      d[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * .5362;
      b6 = w * .115926;
    }
  }
  /* normalise to a peak of ~0.95 so both colours sit at a similar level */
  let pk = 0;
  for (let i = 0; i < len; i++) pk = Math.max(pk, Math.abs(d[i]));
  if (pk > 0) for (let i = 0; i < len; i++) d[i] *= .95 / pk;
  return buf;
}
/* ------------------------------------------------------------------ wavetables
 * Now fill a caller-supplied table instead of a global one. */
function mkWave(ac, table, name, harmonics) {
  const n = harmonics.length + 1;
  const real = new Float32Array(n), imag = new Float32Array(n);
  harmonics.forEach((v, i) => (real[i + 1] = v));
  table[name] = ac.createPeriodicWave(real, imag, { disableNormalization: false });
}
function initTables(ac, table) {
  mkWave(ac, table, 'organ', [1, 0, .6, 0, .35, 0, .22, 0, .14, 0, .1, 0, .07]);
  mkWave(ac, table, 'glass', [1, .02, .5, .02, .33, .6, .04, .3, .02, .2, .02, .14]);
  mkWave(ac, table, 'vocal', [.4, 1, .8, .2, .55, .35, .1, .28, .06, .12, .04, .08]);
  mkWave(ac, table, 'digi',  [1, .7, .5, .45, .4, .36, .3, .28, .22, .2, .16, .14, .12, .1, .08, .07, .06]);
}

/* ------------------------------------------------- worklet source (crusher + recorder tap)
 * Compiled at runtime from this string via a Blob URL, so the page stays a single
 * static file. If AudioWorklet is unavailable the Crush module silently falls back
 * to a ScriptProcessorNode running the same maths (see DEFS.crush).
 *
 * All six parameters are a-rate, which is why you can modulate bit depth at audio
 * rate for ring-mod-like artefacts.
 * ------------------------------------------------------------------------- */
const WORKLET_SRC = `
class CrushProc extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name:'bits',  defaultValue:16, minValue:1,  maxValue:16,  automationRate:'a-rate' },
      { name:'down',  defaultValue:1,  minValue:1,  maxValue:120, automationRate:'a-rate' },
      { name:'drive', defaultValue:1,  minValue:.2, maxValue:24,  automationRate:'a-rate' },
      { name:'fold',  defaultValue:0,  minValue:0,  maxValue:1,   automationRate:'a-rate' },
      { name:'grit',  defaultValue:0,  minValue:0,  maxValue:1,   automationRate:'a-rate' },
      { name:'mix',   defaultValue:1,  minValue:0,  maxValue:1,   automationRate:'a-rate' }
    ];
  }
  constructor() {
    super();
    this.ph   = [0, 0];   // sample-and-hold phase accumulator, per channel
    this.hold = [0, 0];   // last held sample, per channel
  }
  process(inputs, outputs, p) {
    const I = inputs[0], O = outputs[0];
    if (!O || !O.length) return true;
    const n = O[0].length;
    /* nothing patched in: emit silence without running the per-sample chain */
    if (!I || !I.length) { for (let c = 0; c < O.length; c++) O[c].fill(0); return true; }

    /* FAST PATH: every parameter is constant for this 128-frame block (the normal
       case — params only become a-rate arrays while being automated/modulated).
       All per-block maths is hoisted out of the sample loop. */
    if (p.bits.length === 1 && p.down.length === 1 && p.drive.length === 1 &&
        p.fold.length === 1 && p.grit.length === 1 && p.mix.length === 1) {
      const dr = p.drive[0], norm = 1 / Math.tanh(Math.max(1, dr));
      const fo = p.fold[0], foK = (1 + fo * 6) * Math.PI * .5, doFold = fo > .001;
      const grK = p.grit[0] * .12, doGrit = p.grit[0] > .001;
      const lv = Math.pow(2, Math.max(1, p.bits[0]) - 1), inv = 1 / lv;
      const down = p.down[0], mx = p.mix[0], dryK = 1 - mx;
      for (let c = 0; c < O.length; c++) {
        const ic = I[Math.min(c, I.length - 1)], oc = O[c];
        let ph = this.ph[c], hold = this.hold[c];
        for (let i = 0; i < n; i++) {
          const dry = ic[i];
          let x = Math.tanh(dry * dr) * norm;
          if (doFold) x = Math.sin(x * foK);
          if (doGrit) x += (Math.random() * 2 - 1) * grK;
          x = Math.round(x * lv) * inv;
          if (++ph >= down) { ph -= down; hold = x; }
          oc[i] = dry * dryK + hold * mx;
        }
        this.ph[c] = ph; this.hold[c] = hold;
      }
      return true;
    }

    /* GENERAL PATH: at least one parameter is a-rate this block */
    const g = (a, i) => (a.length > 1 ? a[i] : a[0]);   // a-rate or k-rate read

    for (let c = 0; c < O.length; c++) {
      const ic = (I && I.length) ? I[Math.min(c, I.length - 1)] : null;
      const oc = O[c];

      for (let i = 0; i < n; i++) {
        const bits = g(p.bits, i), down = g(p.down, i), dr = g(p.drive, i);
        const fo = g(p.fold, i), gr = g(p.grit, i), mx = g(p.mix, i);

        let x = ic ? ic[i] : 0;
        const dry = x;

        /* 1. saturate */
        x = Math.tanh(x * dr) * (1 / Math.tanh(Math.max(1, dr)));
        /* 2. sine wavefolder */
        if (fo > .001) x = Math.sin(x * (1 + fo * 6) * Math.PI * .5);
        /* 3. additive grit */
        if (gr > .001) x += (Math.random() * 2 - 1) * gr * .12;
        /* 4. quantise to 'bits' */
        const lv = Math.pow(2, Math.max(1, bits) - 1);
        x = Math.round(x * lv) / lv;
        /* 5. sample-rate decimation */
        this.ph[c] += 1;
        if (this.ph[c] >= down) { this.ph[c] -= down; this.hold[c] = x; }
        /* 6. dry/wet */
        oc[i] = dry * (1 - mx) + this.hold[c] * mx;
      }
    }
    return true;
  }
}
registerProcessor('crusher', CrushProc);

/* Recorder tap: forwards the master signal to the main thread in 4096-frame
   chunks stamped with their start frame, so takes can be cropped sample-exactly. */
class RecTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.N = 4096; this.n = 0; this.f0 = -1; this.on = true;
    this.L = new Float32Array(this.N); this.R = new Float32Array(this.N);
    this.port.onmessage = e => { if (e.data === 'stop') { this.flush(); this.on = false; } };
  }
  flush() {
    if (this.n) this.port.postMessage({ f0: this.f0, L: this.L.slice(0, this.n), R: this.R.slice(0, this.n) });
    this.n = 0; this.f0 = -1;
  }
  process(inputs) {
    if (!this.on) return false;
    const I = inputs[0], l = I && I[0], r = I && (I[1] || I[0]);
    const len = l ? l.length : 128;
    if (this.f0 < 0) this.f0 = currentFrame;
    for (let i = 0; i < len; i++) { this.L[this.n + i] = l ? l[i] : 0; this.R[this.n + i] = r ? r[i] : 0; }
    this.n += len;
    if (this.n >= this.N) this.flush();
    return true;
  }
}
registerProcessor('rec-tap', RecTap);

/* Fast tanh (Padé 3/2, exact ±1 at |x| = 3, < 2 % error): saturation is where
   approximation error is inaudible, and Math.tanh per sample per channel adds up. */
function ftanh(x) { if (x >= 3) return 1; if (x <= -3) return -1; const x2 = x * x; return x * (27 + x2) / (27 + 9 * x2); }

/* =====================================================================
   FX WORKLETS (SMASH · GROWL · SHIFT · STUTTER)
   Engine rules: block-constant fast paths, no allocation in process(),
   silence early-out when unpatched, meters posted only when asked
   (processorOptions.meters) and at ~35 Hz.
   ===================================================================== */

/* ---------------------------------------------------------------------
   SMASH — 3-band upward + downward compressor (OTT-style)
   Bands: Linkwitz-Riley 4th-order crossovers at 120 Hz and 2.5 kHz. The
   low band also passes an LR4 allpass at 2.5 kHz so all three bands stay
   phase-aligned and sum flat. Each band: linked-stereo envelope follower,
   downward ratio 1..66 above its threshold, upward ratio 1..4 below its
   lower threshold (faded out towards -80 dB so silence isn't pumped up).
   --------------------------------------------------------------------- */
class SmashProc extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const k = (name, d, a, b) => ({ name, defaultValue: d, minValue: a, maxValue: b, automationRate: 'k-rate' });
    return [k('depth', .6, 0, 1), k('time', .5, 0, 1), k('up', .5, 0, 1), k('down', .7, 0, 1),
            k('lo', 0, -24, 24), k('mid', 0, -24, 24), k('hi', 0, -24, 24), k('out', 0, -24, 12)];
  }
  constructor(o) {
    super();
    const sr = sampleRate;
    const bw = (type, f) => {                     // RBJ biquads, Q = 1/sqrt2 (Butterworth), normalised
      const w = 2 * Math.PI * f / sr, c = Math.cos(w), al = Math.sin(w) * Math.SQRT1_2, a0 = 1 + al;
      if (type === 'hp') return [(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, -2 * c / a0, (1 - al) / a0];
      if (type === 'lp') return [(1 - c) / 2 / a0,  (1 - c) / a0, (1 - c) / 2 / a0, -2 * c / a0, (1 - al) / a0];
      return [(1 - al) / a0, -2 * c / a0, 1, -2 * c / a0, (1 - al) / a0];            // allpass
    };
    this.L1 = bw('lp', 120); this.H1 = bw('hp', 120); this.L2 = bw('lp', 2500); this.H2 = bw('hp', 2500);
    /* LR4 low-pass + LR4 high-pass sums to ONE 2nd-order Butterworth allpass, so the
       low band's phase compensation at 2.5 kHz costs 1 biquad instead of 4 */
    this.A2 = bw('ap', 2500);
    this.s = [new Float64Array(18), new Float64Array(18)];   // 9 TDF2 biquads × 2 states, per channel
    this.b = [0, 1].map(() => ({ lo: new Float32Array(128), rest: new Float32Array(128), mid: new Float32Array(128),
                                 hi: new Float32Array(128), t: new Float32Array(128) }));
    this.env = new Float64Array(3);
    this.g = new Float64Array([1, 1, 1]);                    // smoothed linear band gains
    this.gdb = new Float64Array(3);                          // last gain in dB (meters)
    this.meters = !!(o && o.processorOptions && o.processorOptions.meters);
    this.mb = new Float32Array(7); this.blk = 0; this.pk = 0;
    this.tD = [-35, -30, -33]; this.tU = [-41, -42, -41];
  }
  /** one biquad over a whole block (tight loop = fast), state in s[j], s[j+1] */
  stage(c, s, j, src, dst, n) {
    const b0 = c[0], b1 = c[1], b2 = c[2], a1 = c[3], a2 = c[4];
    let s1 = s[j], s2 = s[j + 1];
    for (let i = 0; i < n; i++) {
      const x = src[i], y = b0 * x + s1;
      s1 = b1 * x - a1 * y + s2; s2 = b2 * x - a2 * y; dst[i] = y;
    }
    s[j] = s1; s[j + 1] = s2;
  }
  split(ch, src, n) {
    const s = this.s[ch], B = this.b[ch];
    if (B.t.length < n) for (const k in B) B[k] = new Float32Array(n);
    this.stage(this.L1, s, 0, src, B.t, n);    this.stage(this.L1, s, 2, B.t, B.lo, n);
    this.stage(this.H1, s, 4, src, B.t, n);    this.stage(this.H1, s, 6, B.t, B.rest, n);
    this.stage(this.L2, s, 8, B.rest, B.t, n); this.stage(this.L2, s, 10, B.t, B.mid, n);
    this.stage(this.H2, s, 12, B.rest, B.t, n); this.stage(this.H2, s, 14, B.t, B.hi, n);
    this.stage(this.A2, s, 16, B.lo, B.lo, n);
    return B;
  }
  process(inputs, outputs, p) {
    const I = inputs[0], O = outputs[0];
    if (!O || !O.length) return true;
    const n = O[0].length;
    if (!I || !I.length) {                                     // unpatched: silence, meters fall
      for (let c = 0; c < O.length; c++) O[c].fill(0);
      this.env.fill(0); this.post(0);
      return true;
    }
    const sr = sampleRate, depth = p.depth[0], ts = Math.pow(10, (p.time[0] - .5) * 2);
    const rD = 1 + 65 * p.down[0], rU = 1 + 3 * p.up[0];
    const trim0 = p.lo[0], trim1 = p.mid[0], trim2 = p.hi[0], outG = Math.pow(10, p.out[0] / 20);
    const aA0 = 1 - Math.exp(-1 / (.012 * ts * sr)), aR0 = 1 - Math.exp(-1 / (.18 * ts * sr));
    const aA1 = 1 - Math.exp(-1 / (.008 * ts * sr)), aR1 = 1 - Math.exp(-1 / (.12 * ts * sr));
    const aA2 = 1 - Math.exp(-1 / (.004 * ts * sr)), aR2 = 1 - Math.exp(-1 / (.09 * ts * sr));
    const env = this.env, g = this.g, tD = this.tD, tU = this.tU;
    const curve = (b, db) => {                                  // static gain (dB) at level db
      if (db > tD[b]) return (tD[b] + (db - tD[b]) / rD) - db;
      if (db < tU[b]) return Math.min(30, (tU[b] + (db - tU[b]) / rU) - db) * Math.min(1, Math.max(0, (db + 80) / 20));
      return 0;
    };
    /* auto make-up: a -12 dBFS band leaves at -12 dBFS, so SMASH densifies instead of
       just turning loud material down (meters still show the raw compression) */
    const mk0 = -curve(0, -12) * depth, mk1 = -curve(1, -12) * depth, mk2 = -curve(2, -12) * depth;
    const gainDb = (b, e, trim, mk) => {
      const gg = curve(b, 20 * Math.log10(e + 1e-9));
      this.gdb[b] = gg * depth;
      return Math.pow(10, (gg * depth + trim + mk) / 20);
    };
    const mono = I.length < 2;
    const BL = this.split(0, I[0], n), BR = mono ? BL : this.split(1, I[1], n);
    const oL = O[0], oR = O.length > 1 ? O[1] : null;
    let t0 = g[0], t1 = g[1], t2 = g[2], pk = this.pk;
    for (let i = 0; i < n; i++) {
      const lL = BL.lo[i], mL = BL.mid[i], hL = BL.hi[i], lR = BR.lo[i], mR = BR.mid[i], hR = BR.hi[i];
      /* linked envelopes */
      let v = Math.max(Math.abs(lL), Math.abs(lR)); env[0] += (v - env[0]) * (v > env[0] ? aA0 : aR0);
      v = Math.max(Math.abs(mL), Math.abs(mR));     env[1] += (v - env[1]) * (v > env[1] ? aA1 : aR1);
      v = Math.max(Math.abs(hL), Math.abs(hR));     env[2] += (v - env[2]) * (v > env[2] ? aA2 : aR2);
      /* gain computer every 8 samples, smoothed per sample */
      if ((i & 7) === 0) { t0 = gainDb(0, env[0], trim0, mk0); t1 = gainDb(1, env[1], trim1, mk1); t2 = gainDb(2, env[2], trim2, mk2); }
      g[0] += (t0 - g[0]) * .08; g[1] += (t1 - g[1]) * .08; g[2] += (t2 - g[2]) * .08;
      const yL = (lL * g[0] + mL * g[1] + hL * g[2]) * outG;
      oL[i] = yL;
      if (oR) oR[i] = mono ? yL : (lR * g[0] + mR * g[1] + hR * g[2]) * outG;
      const a = Math.abs(yL); if (a > pk) pk = a;
    }
    this.pk = pk;
    this.post(1);
    return true;
  }
  post(active) {
    if (!this.meters || ++this.blk < 10) return;
    this.blk = 0;
    const m = this.mb;
    for (let b = 0; b < 3; b++) { m[b] = 20 * Math.log10(this.env[b] + 1e-9); m[3 + b] = active ? this.gdb[b] : 0; }
    m[6] = this.pk; this.pk = 0;
    this.port.postMessage(m);
  }
}
registerProcessor('smash', SmashProc);

/* ---------------------------------------------------------------------
   GROWL — drive → 3 formant resonators (vowel morph U·O·A·E·I) → grit
   Zero-delay-feedback (TPT) state-variable bandpasses; coefficients are
   recomputed every 16 samples from the a-rate Morph, so an LFO or even
   an audio-rate source can make it talk.
   --------------------------------------------------------------------- */
class GrowlProc extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'morph', defaultValue: .5, minValue: 0, maxValue: 1, automationRate: 'a-rate' },
      { name: 'shift', defaultValue: 0, minValue: -24, maxValue: 24, automationRate: 'k-rate' },
      { name: 'reso',  defaultValue: 1.5, minValue: .3, maxValue: 6, automationRate: 'k-rate' },
      { name: 'drive', defaultValue: 4, minValue: 1, maxValue: 40, automationRate: 'k-rate' },
      { name: 'grit',  defaultValue: .3, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'mix',   defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ];
  }
  constructor() {
    super();
    /* bass-voice formants: U O A E I  (Hz, bandwidth Hz, level dB) */
    this.F = [[350, 600, 2400], [400, 750, 2400], [600, 1040, 2250], [400, 1620, 2400], [250, 1750, 2600]];
    this.B = [[40, 80, 100], [40, 80, 100], [60, 70, 110], [40, 80, 100], [60, 90, 100]];
    this.G = [[0, -14, -26], [0, -8, -18], [0, -4, -8], [-2, 0, -6], [-6, 0, -3]]
      .map(r => r.map(db => Math.pow(10, db / 20)));
    this.MK = [.795, 1.036, 1.15, 1.244, .935];     // per-vowel make-up, measured: equal loudness across the morph
    this.lf = this.F.map(r => r.map(Math.log));
    this.s = [new Float64Array(6), new Float64Array(6)];
    this.c = new Float64Array(12);                  // per formant: a1, a2, a3, gain
    this.lm = -1; this.lmul = 0; this.lr = 0;        // last coefficient inputs
  }
  coeffs(m, mul, reso) {
    const sr = sampleRate, q = Math.min(3.9999, Math.max(0, m * 4)), i = q | 0, f = q - i;
    for (let k = 0; k < 3; k++) {
      const fr = Math.min(sr * .45, Math.max(30, Math.exp(this.lf[i][k] + (this.lf[i + 1][k] - this.lf[i][k]) * f) * mul));
      const bw = this.B[i][k] + (this.B[i + 1][k] - this.B[i][k]) * f;
      const amp = (this.G[i][k] + (this.G[i + 1][k] - this.G[i][k]) * f) * (this.MK[i] + (this.MK[i + 1] - this.MK[i]) * f);
      const Q = Math.max(.5, fr / bw * .35 * reso), g = Math.tan(Math.PI * fr / sr), kk = 1 / Q;
      const a1 = 1 / (1 + g * (g + kk)), a2 = g * a1;
      this.c[k * 4] = a1; this.c[k * 4 + 1] = a2; this.c[k * 4 + 2] = g * a2; this.c[k * 4 + 3] = kk * amp;
    }
  }
  process(inputs, outputs, p) {
    const I = inputs[0], O = outputs[0];
    if (!O || !O.length) return true;
    const n = O[0].length;
    if (!I || !I.length) { for (let c = 0; c < O.length; c++) O[c].fill(0); return true; }
    const mul = Math.pow(2, p.shift[0] / 12), reso = p.reso[0], dr = p.drive[0];
    const norm = 1 / ftanh(Math.max(1, dr)), grit = p.grit[0], gk = 1 + grit * 10, mix = p.mix[0];
    const M = p.morph, aRate = M.length > 1, c = this.c;
    for (let i0 = 0; i0 < n; i0 += 16) {
      const mo = aRate ? M[i0] : M[0];
      if (mo !== this.lm || mul !== this.lmul || reso !== this.lr) {        // skip when nothing moved
        this.coeffs(mo, mul, reso); this.lm = mo; this.lmul = mul; this.lr = reso;
      }
      const i1 = Math.min(n, i0 + 16);
      for (let ch = 0; ch < O.length; ch++) {
        const inp = I[Math.min(ch, I.length - 1)], out = O[ch], s = this.s[ch];
        for (let i = i0; i < i1; i++) {
          const dry = inp[i], x = ftanh(dry * dr) * norm;
          let y = 0;
          for (let k = 0; k < 3; k++) {
            const j = k * 2, b = k * 4;
            const v3 = x - s[j + 1], v1 = c[b] * s[j] + c[b + 1] * v3, v2 = s[j + 1] + c[b + 1] * s[j] + c[b + 2] * v3;
            s[j] = 2 * v1 - s[j]; s[j + 1] = 2 * v2 - s[j + 1];
            y += v1 * c[b + 3];
          }
          y *= 2.2;                                            // make-up for the narrow bands
          if (grit > .001) y += grit * (ftanh(y * gk) * .9 - y);
          out[i] = dry * (1 - mix) + y * mix;
        }
      }
    }
    return true;
  }
}
registerProcessor('growl', GrowlProc);

/* ---------------------------------------------------------------------
   SHIFT — Bode frequency shifter + feedback delay (spirals / barber pole)
   Hilbert pair: two 4-section allpass chains (Niemitalo coefficients),
   ~90° apart over the audio band. up = I·cos − Q·sin, down = I·cos + Q·sin.
   Modes: 0 up · 1 down · 2 wide (L up / R down) · 3 ring (x · cos).
   Shift is normalised −1..1 → ±2500 Hz cubed (fine control near zero).
   --------------------------------------------------------------------- */
class ShiftProc extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'shift', defaultValue: .3, minValue: -1, maxValue: 1, automationRate: 'a-rate' },
      { name: 'fb',    defaultValue: .5, minValue: 0, maxValue: .97, automationRate: 'k-rate' },
      { name: 'delay', defaultValue: 90, minValue: 1, maxValue: 1000, automationRate: 'k-rate' },
      { name: 'mix',   defaultValue: .7, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'mode',  defaultValue: 0, minValue: 0, maxValue: 3, automationRate: 'k-rate' }
    ];
  }
  constructor() {
    super();
    this.ca = [0.6923878, 0.9360654322959, 0.9882295226860, 0.9987488452737].map(a => a * a);
    this.cb = [0.4021921162426, 0.8561710882420, 0.9722909545651, 0.9952884791278].map(a => a * a);
    this.h = [new Float64Array(32), new Float64Array(32)];   // 8 sections × (x1,x2,y1,y2) per channel
    this.qd = new Float64Array(2);                           // 1-sample delay on path B
    this.ph = 0;
    this.N = Math.ceil(sampleRate * 1.01) + 2;
    this.buf = [new Float32Array(this.N), new Float32Array(this.N)];
    this.w = 0; this.quiet = 0;
  }
  process(inputs, outputs, p) {
    const I = inputs[0], O = outputs[0];
    if (!O || !O.length) return true;
    const n = O[0].length, sr = sampleRate;
    const fb = p.fb[0], mix = p.mix[0], mode = Math.round(p.mode[0]);
    const has = I && I.length;
    /* unpatched and the feedback tail has died out: nothing to compute */
    if (!has) { if (fb < .001 || ++this.quiet > 2000) { for (let c = 0; c < O.length; c++) O[c].fill(0); return true; } }
    else this.quiet = 0;
    const d = Math.max(1, Math.min(this.N - 2, Math.round(p.delay[0] * sr / 1000)));
    const S = p.shift, aRate = S.length > 1, TAU = 2 * Math.PI;
    let hz = 2500 * S[0] * S[0] * S[0], dph = TAU * hz / sr, ph = this.ph;
    const ca = this.ca, cb = this.cb, N = this.N;
    /* constant shift: rotate the carrier phasor by a fixed step (no cos/sin per sample) */
    const cd = Math.cos(dph), sd = Math.sin(dph);
    let co = Math.cos(ph), si = Math.sin(ph);
    for (let i = 0; i < n; i++) {
      if (aRate) {
        const v = S[i]; hz = 2500 * v * v * v; dph = TAU * hz / sr;
        ph += dph; if (ph > TAU) ph -= TAU; else if (ph < 0) ph += TAU;
        co = Math.cos(ph); si = Math.sin(ph);
      } else {
        const nc = co * cd - si * sd; si = si * cd + co * sd; co = nc;
      }
      let r = this.w - d; if (r < 0) r += N;
      for (let ch = 0; ch < O.length; ch++) {
        const inp = has ? I[Math.min(ch, I.length - 1)][i] : 0;
        const xin = inp + fb * ftanh(this.buf[ch][r]);
        let y;
        if (mode === 3) y = xin * co;                          // ring modulation
        else {
          const h = this.h[ch];
          let a = xin, b = xin;
          for (let k = 0; k < 4; k++) {                        // path A (I)
            const j = k * 4, o = ca[k] * (a + h[j + 3]) - h[j + 1];
            h[j + 1] = h[j]; h[j] = a; h[j + 3] = h[j + 2]; h[j + 2] = o; a = o;
          }
          for (let k = 0; k < 4; k++) {                        // path B (Q)
            const j = 16 + k * 4, o = cb[k] * (b + h[j + 3]) - h[j + 1];
            h[j + 1] = h[j]; h[j] = b; h[j + 3] = h[j + 2]; h[j + 2] = o; b = o;
          }
          const q = this.qd[ch]; this.qd[ch] = b;              // one-sample delay → quadrature
          const down = mode === 1 || (mode === 2 && ch === 1);
          y = down ? a * co - q * si : a * co + q * si;
        }
        this.buf[ch][this.w] = y;
        O[ch][i] = inp * (1 - mix) + y * mix;
      }
      if (++this.w === N) this.w = 0;
    }
    if (!aRate) { ph = (ph + dph * n) % TAU; if (ph < 0) ph += TAU; }
    this.ph = ph;
    return true;
  }
}
registerProcessor('shifter', ShiftProc);

/* ---------------------------------------------------------------------
   STUTTER — beat repeat / reverse / roll / pitch dive / tape stop
   The input is always recorded into an 8 s ring. A rising edge on the
   a-rate 'gate' param (scheduled by the main thread with setValueAtTime,
   so it is sample-accurate and cancellable — and works in bounces)
   captures a slice starting NOW: the first pass is the live input, the
   following passes repeat it. 3 ms crossfades on gate edges, ~1.5 ms
   windows on slice boundaries → no clicks.
   Modes: 0 repeat · 1 reverse · 2 roll (slice halves every 2 repeats)
          3 pitch (each repeat transposed by Pitch) · 4 tape stop
   --------------------------------------------------------------------- */
class StutterProc extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'gate',  defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'a-rate' },
      { name: 'len',   defaultValue: .125, minValue: .005, maxValue: 4, automationRate: 'k-rate' },
      { name: 'mode',  defaultValue: 0, minValue: 0, maxValue: 4, automationRate: 'k-rate' },
      { name: 'pitch', defaultValue: 0, minValue: -24, maxValue: 24, automationRate: 'k-rate' },
      { name: 'decay', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'mix',   defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ];
  }
  constructor(o) {
    super();
    this.N = Math.ceil(sampleRate * 8);
    this.buf = [new Float32Array(this.N), new Float32Array(this.N)];
    this.w = 0; this.on = false; this.wet = 0;
    this.start = 0; this.base = 1; this.seg = 1; this.pos = 0; this.k = 0; this.rate = 1; this.amp = 1; this.tv = 1;
    this.fadeS = Math.round(sampleRate * .0015);
    this.xf = 1 - Math.exp(-1 / (sampleRate * .003));
    this.meters = !!(o && o.processorOptions && o.processorOptions.meters);
    this.blk = 0; this.mb = new Float32Array(6);
  }
  read(ch, idx) {                                           // linear interpolation in the ring
    const N = this.N, b = this.buf[ch];
    let i0 = Math.floor(idx); const f = idx - i0;
    i0 = ((i0 % N) + N) % N;
    return b[i0] + (b[(i0 + 1) % N] - b[i0]) * f;
  }
  process(inputs, outputs, p) {
    const I = inputs[0], O = outputs[0];
    if (!O || !O.length) return true;
    const n = O[0].length, N = this.N, nc = O.length;
    const has = I && I.length;
    const G = p.gate, gA = G.length > 1;
    /* FAST PATH: idle (not engaged, no fade in progress, gate low) → record + pass through */
    if (!this.on && this.wet < 1e-4 && !gA && G[0] < .5) {
      for (let ch = 0; ch < 2; ch++) {
        const src = has ? I[Math.min(ch, I.length - 1)] : null, b = this.buf[ch];
        let w = this.w;
        for (let i = 0; i < n; i++) { b[w] = src ? src[i] : 0; if (++w === N) w = 0; }
        if (ch < nc) { if (src) O[ch].set(src); else O[ch].fill(0); }
      }
      this.w = (this.w + n) % N; this.wet = 0;
      this.post();
      return true;
    }
    const sr = sampleRate, mode = Math.round(p.mode[0]), pitch = p.pitch[0], decay = p.decay[0], mix = p.mix[0];
    const lenS = Math.max(64, Math.round(p.len[0] * sr)), fadeS = this.fadeS;
    for (let i = 0; i < n; i++) {
      const g = gA ? G[i] : G[0];
      const w = this.w;
      const x0 = has ? I[0][i] : 0, x1 = has ? I[Math.min(1, I.length - 1)][i] : 0;
      this.buf[0][w] = x0; this.buf[1][w] = x1;
      if (g >= .5 && !this.on) {                           // engage: slice starts now
        this.on = true; this.start = w; this.base = this.seg = lenS; this.pos = 0;
        this.k = 0; this.rate = 1; this.amp = 1; this.tv = 1;
      } else if (g < .5 && this.on) this.on = false;
      this.wet += ((this.on ? 1 : 0) - this.wet) * this.xf;
      let y0 = x0, y1 = x1;
      if (this.wet > 1e-4) {
        let idx, win = 1;
        if (mode === 4) {                                  // tape stop: playback speed → 0 over one slice
          idx = this.start + this.pos;
          this.pos += this.tv;
          this.tv = Math.max(0, this.tv - 1 / this.base);
          win = Math.min(1, this.tv * 8);
        } else {
          const pos = this.pos, seg = this.seg;
          idx = this.start + ((mode === 1 && this.k > 0) ? (seg - 1 - pos) : pos);
          if (this.k > 0) win = Math.min(1, pos / fadeS, (seg - pos) / fadeS);
          else win = Math.min(1, (seg - pos) / fadeS);
          this.pos += this.rate;
          if (this.pos >= this.seg) {                     // next repeat
            this.pos -= this.seg; this.k++;
            if (mode === 2) this.seg = Math.max(Math.round(sr * .012), Math.round(this.base / Math.pow(2, Math.floor(this.k / 2))));
            this.rate = Math.min(4, Math.max(.125, Math.pow(2, (mode === 3 ? this.k * pitch : pitch) / 12)));
            if (this.pos >= this.seg) this.pos = 0;
            this.amp = Math.pow(1 - decay, this.k);
          }
        }
        const a = Math.max(0, win) * this.amp;
        const w0 = this.read(0, idx) * a, w1 = this.read(1, idx) * a;
        const k = this.wet * mix;
        y0 = x0 * (1 - k) + w0 * k; y1 = x1 * (1 - k) + w1 * k;
      }
      O[0][i] = y0; if (nc > 1) O[1][i] = y1;
      this.w = (w + 1) % N;
    }
    this.post();
    return true;
  }
  post() {
    if (!this.meters || ++this.blk < 10) return;
    this.blk = 0;
    const m = this.mb;
    m[0] = this.on ? 1 : 0; m[1] = this.k; m[2] = this.seg > 0 ? this.pos / this.seg : 0;
    m[3] = this.seg / Math.max(1, this.base); m[4] = this.tv; m[5] = this.amp;
    this.port.postMessage(m);
  }
}
registerProcessor('stutter', StutterProc);

/* =====================================================================
   CREATIVE FX (SWARM · SPACE · RESONATE · GLACIER)
   Purpose-built, allocation-free processors for the visual FX expansion.
   ===================================================================== */

class SwarmProc extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [
    {name:'mode',defaultValue:0,minValue:0,maxValue:3,automationRate:'k-rate'},
    {name:'rate',defaultValue:.35,minValue:.02,maxValue:12,automationRate:'a-rate'},
    {name:'depth',defaultValue:.55,minValue:0,maxValue:1,automationRate:'a-rate'},
    {name:'feedback',defaultValue:.15,minValue:-.92,maxValue:.92,automationRate:'a-rate'},
    {name:'width',defaultValue:.8,minValue:0,maxValue:1,automationRate:'a-rate'},
    {name:'mix',defaultValue:.5,minValue:0,maxValue:1,automationRate:'a-rate'}
  ]; }
  constructor() {
    super(); this.N=4096; this.b=[new Float32Array(this.N),new Float32Array(this.N)];
    this.w=0; this.ph=0; this.ap=Array.from({length:2},()=>new Float32Array(8));
  }
  rd(b,p) { const N=this.N; p=(p+N)%N; const i=p|0,f=p-i; return b[i]*(1-f)+b[(i+1)%N]*f; }
  process(inputs,outputs,p) {
    const I=inputs[0],O=outputs[0]; if(!O||!O.length)return true;
    if(!I||!I.length){for(const o of O)o.fill(0);return true;}
    const n=O[0].length,sr=sampleRate,g=(a,i)=>a.length>1?a[i]:a[0],mode=Math.round(p.mode[0]);
    for(let i=0;i<n;i++){
      const rate=g(p.rate,i),dep=g(p.depth,i),fb=g(p.feedback,i),wid=g(p.width,i),mix=g(p.mix,i);
      this.ph+=(2*Math.PI*rate)/sr; if(this.ph>Math.PI*2)this.ph-=Math.PI*2;
      for(let c=0;c<O.length;c++){
        const x=I[Math.min(c,I.length-1)][i],phase=this.ph+(c?Math.PI*wid:0),buf=this.b[c],w=this.w;
        let wet;
        if(mode===3){
          let y=x+this.ap[c][7]*fb;
          const fc=180+Math.pow(.5+.5*Math.sin(phase),2)*(6500*dep+200),t=Math.tan(Math.PI*Math.min(fc,sr*.42)/sr),a=(1-t)/(1+t);
          for(let s=0;s<4;s++){const z=this.ap[c][s],v=-a*y+z;this.ap[c][s]=y+a*v;y=v;}
          this.ap[c][7]=y; wet=y;
        }else{
          const base=mode===2?(.0007+.0022*dep):mode===1?(.009+.009*dep):(.014+.004*dep);
          const sweep=mode===2?.0021*dep:.0045*dep;
          const d=(base+sweep*Math.sin(phase))*sr;
          const d2=(base*1.37+sweep*.72*Math.sin(phase+2.094))*sr;
          wet=this.rd(buf,w-d);
          if(mode===0)wet=(wet+this.rd(buf,w-d2))*.5;
          buf[w]=ftanh(x+wet*fb);
        }
        const dry=Math.cos(mix*Math.PI*.5),wk=Math.sin(mix*Math.PI*.5);
        O[c][i]=x*dry+wet*wk*.8;
      }
      this.w=(this.w+1)%this.N;
    }
    return true;
  }
}
registerProcessor('swarm',SwarmProc);

class SpaceProc extends AudioWorkletProcessor {
  static get parameterDescriptors(){return[
    {name:'size',defaultValue:.65,minValue:.15,maxValue:1,automationRate:'k-rate'},
    {name:'decay',defaultValue:5,minValue:.25,maxValue:30,automationRate:'k-rate'},
    {name:'damp',defaultValue:.45,minValue:0,maxValue:1,automationRate:'k-rate'},
    {name:'diffuse',defaultValue:.75,minValue:0,maxValue:1,automationRate:'k-rate'},
    {name:'motion',defaultValue:.2,minValue:0,maxValue:1,automationRate:'k-rate'},
    {name:'width',defaultValue:1,minValue:0,maxValue:1,automationRate:'k-rate'},
    {name:'freeze',defaultValue:0,minValue:0,maxValue:1,automationRate:'k-rate'},
    {name:'mix',defaultValue:.35,minValue:0,maxValue:1,automationRate:'a-rate'}
  ];}
  constructor(){super();this.N=8192;this.b=Array.from({length:8},()=>new Float32Array(this.N));this.w=new Int32Array(8);this.lp=new Float32Array(8);this.v=new Float32Array(8);this.h=new Float32Array(8);this.ds=new Float32Array(8);this.fb=new Float32Array(8);this.ph=0;this.base=[1493,1601,1747,1867,1999,2131,2281,2423];}
  rd(k,d){const N=this.N,b=this.b[k],p=(this.w[k]-d+N)%N,i=p|0,f=p-i;return b[i]*(1-f)+b[(i+1)%N]*f;}
  process(inputs,outputs,p){
    const I=inputs[0],O=outputs[0];if(!O||!O.length)return true;const n=O[0].length,g=(a,i)=>a.length>1?a[i]:a[0];
    const size=.42+p.size[0]*1.25,dec=p.decay[0],damp=p.damp[0],dif=p.diffuse[0],mot=p.motion[0],width=p.width[0],fr=p.freeze[0]>.5;
    this.ph+=.13*n/sampleRate;
    for(let k=0;k<8;k++){this.ds[k]=this.base[k]*size+Math.sin(this.ph*(k+1)+k)*mot*9;const sec=this.base[k]*size/sampleRate;this.fb[k]=fr?.9996:Math.min(.998,Math.pow(.001,sec/dec));}
    for(let i=0;i<n;i++){
      const xl=I&&I[0]?I[0][i]:0,xr=I&&I.length>1?I[1][i]:xl,v=this.v,h=this.h;
      for(let k=0;k<8;k++){v[k]=this.rd(k,this.ds[k]);this.lp[k]+=(v[k]-this.lp[k])*(.55-damp*.48);}
      let a0=v[0]+v[1],a1=v[0]-v[1],a2=v[2]+v[3],a3=v[2]-v[3],a4=v[4]+v[5],a5=v[4]-v[5],a6=v[6]+v[7],a7=v[6]-v[7];
      h[0]=a0+a2;h[1]=a1+a3;h[2]=a0-a2;h[3]=a1-a3;h[4]=a4+a6;h[5]=a5+a7;h[6]=a4-a6;h[7]=a5-a7;
      a0=h[0]+h[4];a1=h[1]+h[5];a2=h[2]+h[6];a3=h[3]+h[7];a4=h[0]-h[4];a5=h[1]-h[5];a6=h[2]-h[6];a7=h[3]-h[7];h[0]=a0;h[1]=a1;h[2]=a2;h[3]=a3;h[4]=a4;h[5]=a5;h[6]=a6;h[7]=a7;
      const input=fr?0:(xl+xr)*.18,side=fr?0:(xl-xr)*.12;
      for(let k=0;k<8;k++){const fb=this.fb[k],mixed=v[k]*(1-dif)+h[k]*.353553*dif;this.b[k][this.w[k]]=ftanh(input+(k&1?side:-side)+this.lp[k]*fb*.35+mixed*fb*.65);this.w[k]=(this.w[k]+1)%this.N;}
      let wl=(v[0]-v[2]+v[4]-v[6])*.38,wr=(v[1]-v[3]+v[5]-v[7])*.38,mid=(wl+wr)*.5,sd=(wl-wr)*.5*width;wl=mid+sd;wr=mid-sd;
      const mix=g(p.mix,i),dry=Math.cos(mix*Math.PI*.5),wet=Math.sin(mix*Math.PI*.5);O[0][i]=xl*dry+wl*wet;if(O.length>1)O[1][i]=xr*dry+wr*wet;
    }return true;
  }
}
registerProcessor('space',SpaceProc);

class ResonateProc extends AudioWorkletProcessor {
  static get parameterDescriptors(){return[
    {name:'pitch',defaultValue:48,minValue:12,maxValue:108,automationRate:'a-rate'},
    {name:'mode',defaultValue:0,minValue:0,maxValue:3,automationRate:'k-rate'},
    {name:'decay',defaultValue:2.5,minValue:.03,maxValue:12,automationRate:'a-rate'},
    {name:'damp',defaultValue:.35,minValue:0,maxValue:1,automationRate:'a-rate'},
    {name:'spread',defaultValue:.35,minValue:0,maxValue:1,automationRate:'a-rate'},
    {name:'feedback',defaultValue:.8,minValue:0,maxValue:1,automationRate:'a-rate'},
    {name:'stereo',defaultValue:.7,minValue:0,maxValue:1,automationRate:'a-rate'},
    {name:'mix',defaultValue:.55,minValue:0,maxValue:1,automationRate:'a-rate'}
  ];}
  constructor(){super();this.N=8192;this.b=Array.from({length:8},()=>new Float32Array(this.N));this.w=new Int32Array(8);this.lp=new Float32Array(8);this.pd=new Float32Array(8);this.gn=new Float32Array(8);this.chords=[[0,7,12,19,24,31,36,43],[0,3,7,10,12,15,19,24],[0,4,7,11,12,16,19,24],[0,1.31,6.83,10.17,14.61,19.07,24.49,31.2]];}
  rd(k,d){const p=(this.w[k]-d+this.N)%this.N,i=p|0,f=p-i,b=this.b[k];return b[i]*(1-f)+b[(i+1)%this.N]*f;}
  process(inputs,outputs,p){const I=inputs[0],O=outputs[0];if(!O||!O.length)return true;const n=O[0].length,g=(a,i)=>a.length>1?a[i]:a[0],mode=Math.round(p.mode[0]),constant=p.pitch.length===1&&p.decay.length===1&&p.spread.length===1&&p.feedback.length===1;
    if(constant)for(let k=0;k<8;k++){const semi=this.chords[mode][k]*p.spread[0],pd=sampleRate/(440*Math.pow(2,(p.pitch[0]+semi-69)/12));this.pd[k]=Math.max(2,Math.min(this.N-2,pd));this.gn[k]=Math.min(.9995,Math.pow(.001,(pd/sampleRate)/p.decay[0]))*p.feedback[0];}
    for(let i=0;i<n;i++){const xl=I&&I[0]?I[0][i]:0,xr=I&&I.length>1?I[1][i]:xl,pitch=g(p.pitch,i),dec=g(p.decay,i),damp=g(p.damp,i),spr=g(p.spread,i),fbk=g(p.feedback,i),st=g(p.stereo,i);let wl=0,wr=0;
      for(let k=0;k<8;k++){const raw=constant?this.pd[k]:sampleRate/(440*Math.pow(2,(pitch+this.chords[mode][k]*spr-69)/12)),pd=constant?raw:Math.max(2,Math.min(this.N-2,raw)),y=this.rd(k,pd);this.lp[k]+=(y-this.lp[k])*(.62-damp*.57);const gain=constant?this.gn[k]:Math.min(.9995,Math.pow(.001,(pd/sampleRate)/dec))*fbk;const inj=((k&1)?xr:xl)*.22;this.b[k][this.w[k]]=ftanh(inj+this.lp[k]*gain);this.w[k]=(this.w[k]+1)%this.N;const pan=(k/7*2-1)*st,gl=Math.sqrt((1-pan)*.5),gr=Math.sqrt((1+pan)*.5);wl+=y*gl;wr+=y*gr;}
      wl*=.22;wr*=.22;const mix=g(p.mix,i),dry=Math.cos(mix*Math.PI*.5),wet=Math.sin(mix*Math.PI*.5);O[0][i]=xl*dry+wl*wet;if(O.length>1)O[1][i]=xr*dry+wr*wet;
    }return true;}
}
registerProcessor('resonate',ResonateProc);

class GlacierProc extends AudioWorkletProcessor {
  static get parameterDescriptors(){return[
    {name:'freeze',defaultValue:0,minValue:0,maxValue:1,automationRate:'k-rate'},
    {name:'smear',defaultValue:.25,minValue:0,maxValue:1,automationRate:'a-rate'},
    {name:'shift',defaultValue:0,minValue:-24,maxValue:24,automationRate:'a-rate'},
    {name:'drift',defaultValue:.15,minValue:0,maxValue:1,automationRate:'a-rate'},
    {name:'tilt',defaultValue:0,minValue:-1,maxValue:1,automationRate:'a-rate'},
    {name:'mix',defaultValue:.65,minValue:0,maxValue:1,automationRate:'a-rate'}
  ];}
  constructor(){super();this.N=256;this.H=128;this.iw=0;this.op=0;this.hc=0;this.input=[new Float32Array(this.N),new Float32Array(this.N)];this.ola=[new Float32Array(this.N*2),new Float32Array(this.N*2)];this.dry=[new Float32Array(this.N),new Float32Array(this.N)];this.mag=[new Float32Array(this.N/2+1),new Float32Array(this.N/2+1)];this.phase=[new Float32Array(this.N/2+1),new Float32Array(this.N/2+1)];this.re=[new Float32Array(this.N),new Float32Array(this.N)];this.im=[new Float32Array(this.N),new Float32Array(this.N)];this.win=new Float32Array(this.N);this.wc=[];this.ws=[];for(let i=0;i<this.N;i++)this.win[i]=Math.sin(Math.PI*(i+.5)/this.N);for(let len=2;len<=this.N;len<<=1){const c=new Float32Array(len/2),s=new Float32Array(len/2);for(let j=0;j<len/2;j++){c[j]=Math.cos(2*Math.PI*j/len);s[j]=Math.sin(2*Math.PI*j/len);}this.wc.push(c);this.ws.push(s);}this.was=false;}
  fft(re,im,inv){const n=re.length;for(let i=1,j=0;i<n;i++){let b=n>>1;for(;j&b;b>>=1)j^=b;j^=b;if(i<j){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t;}}let st=0;for(let len=2;len<=n;len<<=1,st++){const C=this.wc[st],S=this.ws[st],sg=inv?1:-1;for(let i=0;i<n;i+=len)for(let j=0;j<len/2;j++){const c=C[j],s=S[j]*sg,u=re[i+j],v=im[i+j],x=re[i+j+len/2]*c-im[i+j+len/2]*s,y=re[i+j+len/2]*s+im[i+j+len/2]*c;re[i+j]=u+x;im[i+j]=v+y;re[i+j+len/2]=u-x;im[i+j+len/2]=v-y;}}if(inv)for(let i=0;i<n;i++){re[i]/=n;im[i]/=n;}}
  frame(c,p){const N=this.N,re=this.re[c],im=this.im[c],inp=this.input[c],mag=this.mag[c],ph=this.phase[c],frozen=p.freeze[0]>.5,sm=p.smear[0],ratio=Math.pow(2,p.shift[0]/12),dr=p.drift[0],tilt=p.tilt[0];for(let j=0;j<N;j++){re[j]=inp[(this.iw+j)%N]*this.win[j];im[j]=0;}this.fft(re,im,false);if(!frozen||!this.was){for(let k=0;k<=N/2;k++){mag[k]=Math.hypot(re[k],im[k]);ph[k]=Math.atan2(im[k],re[k]);}}for(let k=0;k<=N/2;k++)ph[k]+=2*Math.PI*k*this.H/N+dr*.025*(c?1:-1);for(let k=0;k<=N/2;k++){const src=Math.min(N/2,Math.max(0,Math.round(k/ratio))),r=Math.max(1,Math.round(sm*10)),lo=Math.max(0,src-r),hi=Math.min(N/2,src+r);let m=0;for(let q=lo;q<=hi;q++)m+=mag[q];m/=(hi-lo+1);m*=Math.pow((k+1)/(N/4),tilt*.7);re[k]=m*Math.cos(ph[src]);im[k]=m*Math.sin(ph[src]);}for(let k=1;k<N/2;k++){re[N-k]=re[k];im[N-k]=-im[k];}this.fft(re,im,true);const out=this.ola[c],L=out.length;for(let j=0;j<N;j++){const at=(this.op+j)%L;out[at]+=re[j]*this.win[j];}}
  process(inputs,outputs,p){const I=inputs[0],O=outputs[0];if(!O||!O.length)return true;const n=O[0].length,g=(a,i)=>a.length>1?a[i]:a[0];for(let i=0;i<n;i++){for(let c=0;c<O.length;c++){const x=I&&I.length?I[Math.min(c,I.length-1)][i]:0;this.input[c][this.iw]=x;const wet=this.ola[c][this.op];this.ola[c][this.op]=0;const dry=this.dry[c][this.iw];this.dry[c][this.iw]=x;const mix=g(p.mix,i);O[c][i]=dry*Math.cos(mix*Math.PI*.5)+wet*Math.sin(mix*Math.PI*.5);}this.iw=(this.iw+1)%this.N;this.op=(this.op+1)%(this.N*2);if(++this.hc>=this.H){this.hc=0;this.frame(0,p);this.frame(1,p);this.was=p.freeze[0]>.5;}}return true;}
}
registerProcessor('glacier',GlacierProc);

/* ---------------------------------------------------------------------
   GRAINS — local sample / slice / granular cloud source.
   Audio is transferred from IndexedDB through the message port once; playback,
   grain timing and interpolation then stay entirely on the audio thread.
   --------------------------------------------------------------------- */
class GrainsProc extends AudioWorkletProcessor {
  static get parameterDescriptors(){return[
    {name:'mode',defaultValue:0,minValue:0,maxValue:2,automationRate:'k-rate'},
    {name:'position',defaultValue:0,minValue:0,maxValue:1,automationRate:'a-rate'},
    {name:'size',defaultValue:.12,minValue:.01,maxValue:1,automationRate:'a-rate'},
    {name:'density',defaultValue:12,minValue:1,maxValue:40,automationRate:'a-rate'},
    {name:'spray',defaultValue:.08,minValue:0,maxValue:1,automationRate:'a-rate'},
    {name:'pitch',defaultValue:0,minValue:-24,maxValue:24,automationRate:'a-rate'},
    {name:'jitter',defaultValue:.08,minValue:0,maxValue:1,automationRate:'a-rate'},
    {name:'reverse',defaultValue:0,minValue:0,maxValue:1,automationRate:'a-rate'},
    {name:'spread',defaultValue:.7,minValue:0,maxValue:1,automationRate:'a-rate'},
    {name:'loopStart',defaultValue:0,minValue:0,maxValue:1,automationRate:'k-rate'},
    {name:'loopEnd',defaultValue:1,minValue:0,maxValue:1,automationRate:'k-rate'},
    {name:'loop',defaultValue:0,minValue:0,maxValue:1,automationRate:'k-rate'},
    {name:'level',defaultValue:.8,minValue:0,maxValue:1.5,automationRate:'a-rate'}
  ];}
  constructor(){
    super(); this.ch=[new Float32Array(1),new Float32Array(1)];this.srcRate=sampleRate;this.ready=false;
    this.MAX=48;this.on=new Uint8Array(this.MAX);this.kind=new Uint8Array(this.MAX);this.pos=new Float64Array(this.MAX);
    this.step=new Float64Array(this.MAX);this.age=new Int32Array(this.MAX);this.len=new Int32Array(this.MAX);
    this.gl=new Float32Array(this.MAX);this.gr=new Float32Array(this.MAX);this.looping=new Uint8Array(this.MAX);
    this.lo=new Int32Array(this.MAX);this.hi=new Int32Array(this.MAX);this.events=[];this.cloudUntil=0;this.cloudVel=1;this.nextGrain=0;this.serial=0;
    this.port.onmessage=e=>{const d=e.data||{};if(d.type==='sample'&&d.channels&&d.channels[0]){this.ch=[d.channels[0],d.channels[1]||d.channels[0]];this.srcRate=+d.rate||sampleRate;this.ready=this.ch[0].length>1;this.clear();}
      else if(d.type==='clear'){this.ready=false;this.ch=[new Float32Array(1),new Float32Array(1)];this.clear();}
      else if(d.type==='trigger'){this.events.push({at:Math.max(currentFrame,+d.at||currentFrame),vel:Math.max(0,Math.min(1.3,+d.vel||1)),dur:Math.max(.02,+d.dur||.35)});this.events.sort((a,b)=>a.at-b.at);}}
  }
  clear(){this.on.fill(0);this.events.length=0;this.cloudUntil=0;this.nextGrain=0;}
  val(a,i){return a.length>1?a[i]:a[0];}
  voice(kind,start,length,rate,pan,loop,lo,hi){
    let v=-1,old=-1;for(let i=0;i<this.MAX;i++){if(!this.on[i]){v=i;break;}if(this.age[i]>old){old=this.age[i];v=i;}}
    this.on[v]=1;this.kind[v]=kind;this.pos[v]=start;this.step[v]=rate;this.age[v]=0;this.len[v]=Math.max(32,length|0);
    this.gl[v]=Math.sqrt((1-pan)*.5);this.gr[v]=Math.sqrt((1+pan)*.5);this.looping[v]=loop?1:0;this.lo[v]=lo;this.hi[v]=hi;
    return v;
  }
  spawn(mode,p,vel,dur,at){
    if(!this.ready)return;const N=this.ch[0].length,lo=Math.max(0,Math.min(N-2,Math.floor(p.loopStart[0]*N))),hi=Math.max(lo+2,Math.min(N,Math.ceil(p.loopEnd[0]*N)));
    const position=this.val(p.position,0),pitch=this.val(p.pitch,0),rev=Math.random()<this.val(p.reverse,0),base=(this.srcRate/sampleRate)*Math.pow(2,pitch/12)*(rev?-1:1);
    let start=rev?hi-1-position*(hi-lo-1):lo+position*(hi-lo-1),len=Math.max(32,Math.floor((rev?start-lo:hi-start)/Math.max(.001,Math.abs(base)))),kind=0;
    if(mode===1){len=Math.max(64,Math.round(this.val(p.size,0)*sampleRate));kind=1;}
    if(mode===2){this.cloudUntil=Math.max(this.cloudUntil,at+Math.round(dur*sampleRate));this.cloudVel=vel;this.nextGrain=Math.min(this.nextGrain||at,at);return;}
    const looping=p.loop[0]>.5&&mode===0,v=this.voice(kind,start,looping?0x7fffffff:len,base,0,looping,lo,hi);this.gl[v]*=vel;this.gr[v]*=vel;this.serial++;
  }
  grain(p,i){
    if(!this.ready)return;const N=this.ch[0].length,lo=Math.max(0,Math.min(N-2,Math.floor(p.loopStart[0]*N))),hi=Math.max(lo+2,Math.min(N,Math.ceil(p.loopEnd[0]*N)));
    const pos=this.val(p.position,i),spr=this.val(p.spray,i),jit=this.val(p.jitter,i),pitch=this.val(p.pitch,i)+(Math.random()*2-1)*jit*7;
    const rev=Math.random()<this.val(p.reverse,i),rate=(this.srcRate/sampleRate)*Math.pow(2,pitch/12)*(rev?-1:1);
    const span=hi-lo,start0=lo+pos*(span-1),start=Math.max(lo,Math.min(hi-1,start0+(Math.random()*2-1)*spr*span*.5));
    const len=Math.max(64,Math.round(this.val(p.size,i)*sampleRate)),pan=(Math.random()*2-1)*this.val(p.spread,i);
    const v=this.voice(1,start,len,rate,pan,0,lo,hi);this.gl[v]*=this.cloudVel;this.gr[v]*=this.cloudVel;this.serial++;
  }
  rd(ch,p){const b=this.ch[ch],N=b.length;if(p<0||p>=N-1)return 0;const i=p|0,f=p-i;return b[i]+(b[i+1]-b[i])*f;}
  process(inputs,outputs,p){
    const O=outputs[0];if(!O||!O.length)return true;const n=O[0].length;for(const o of O)o.fill(0);if(!this.ready)return true;
    for(let i=0;i<n;i++){
      const frame=currentFrame+i,mode=Math.round(p.mode[0]);
      while(this.events.length&&this.events[0].at<=frame){const e=this.events.shift();this.spawn(mode,p,e.vel,e.dur,e.at);}
      if(mode===2&&frame<this.cloudUntil&&frame>=this.nextGrain){this.grain(p,i);const den=Math.max(1,this.val(p.density,i)),jit=this.val(p.jitter,i);this.nextGrain=frame+Math.max(24,Math.round(sampleRate/den*(1+(Math.random()*2-1)*jit*.7)));}
      let l=0,r=0;
      for(let v=0;v<this.MAX;v++)if(this.on[v]){
        let ps=this.pos[v];const lo=this.lo[v],hi=this.hi[v];
        if(ps<lo||ps>=hi){if(this.looping[v]){const span=hi-lo;ps=lo+((ps-lo)%span+span)%span;this.pos[v]=ps;}else{this.on[v]=0;continue;}}
        const age=this.age[v]++,len=this.len[v];if(age>=len){if(this.looping[v]){this.age[v]=0;}else{this.on[v]=0;continue;}}
        let env=1;if(this.kind[v])env=.5-.5*Math.cos(2*Math.PI*Math.min(1,age/Math.max(1,len-1)));else{const f=Math.min(128,len>>2);env=this.looping[v]?Math.min(1,age/f):Math.min(1,age/f,(len-age)/f);}
        l+=this.rd(0,ps)*env*this.gl[v];r+=this.rd(1,ps)*env*this.gr[v];this.pos[v]+=this.step[v];
      }
      const level=this.val(p.level,i);O[0][i]=l*level;if(O.length>1)O[1][i]=r*level;
    }
    if((currentFrame&4095)===0)this.port.postMessage({type:'activity',serial:this.serial,voices:this.on.reduce((a,x)=>a+x,0)});
    return true;
  }
}
registerProcessor('grains',GrainsProc);

/* ---------------------------------------------------------------------
   MASTER LIMITER — streaming true-peak lookahead limiter + loudness meters
   Same design as the offline limitTruePeak(): 4× oversampled peak detect →
   needed gain → program-dependent release → sliding min over the lookahead →
   moving average, applied to the signal delayed by the lookahead (no overshoot).
   Meters (posted ~20×/s): K-weighted LUFS of the limiter INPUT before drive
   (short-term, for auto-gain) and of the OUTPUT (momentary / short-term /
   integrated since reset), true-peak hold, gain reduction.
   --------------------------------------------------------------------- */
class MasterLimiter extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'drive',   defaultValue: 0, minValue: -24, maxValue: 24, automationRate: 'k-rate' },
      { name: 'ceiling', defaultValue: -1, minValue: -12, maxValue: 6, automationRate: 'k-rate' },
      { name: 'release', defaultValue: 120, minValue: 10, maxValue: 1000, automationRate: 'k-rate' }
    ];
  }
  constructor() {
    super();
    const fs = sampleRate;
    this.L = Math.round(0.005 * fs);                    // 5 ms lookahead
    const n = this.L + 1;
    this.dl = [new Float32Array(this.L), new Float32Array(this.L)]; this.dw = 0;   // delay line: exactly L samples
    /* (the averaged gain at time t covers minima whose windows all contain sample t-L) */
    this.env = 1; this.busy = 0;
    this.mq = new Float32Array(n); this.mqi = new Int32Array(n);          // monotonic deque (ring)
    this.mh = 0; this.mt = 0; this.idx = 0;
    this.avg = new Float32Array(n); this.ap = 0; this.asum = n;           // moving average ring (starts at 1)
    this.avg.fill(1);
    this.hist = [new Float32Array(24), new Float32Array(24)]; this.hp = 0;   // doubled ring: 12 contiguous taps at hp+1…hp+12
    /* TP interpolator: the BS.1770-4 reference filter (same as the offline meter) */
    const p0 = [0.0017089843750, 0.0109863281250, -0.0196533203125, 0.0332031250000, -0.0594482421875, 0.1373291015625,
                0.9721679687500, -0.1022949218750, 0.0476074218750, -0.0266113281250, 0.0148925781250, -0.0083007812500];
    const p1 = [-0.0291748046875, 0.0292968750000, -0.0517578125000, 0.0891113281250, -0.1665039062500, 0.4650878906250,
                0.7797851562500, -0.2003173828125, 0.1015625000000, -0.0582275390625, 0.0330810546875, -0.0189208984375];
    this.ph = [p0, p1, p1.slice().reverse(), p0.slice().reverse()].map(a => Float64Array.from(a));
    /* K-weighting (libebur128 formulation) */
    const K1 = Math.tan(Math.PI * 1681.974450955533 / fs), Q1 = 0.7071752369554196;
    const Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416), a01 = 1 + K1 / Q1 + K1 * K1;
    this.kS = [(Vh + Vb * K1 / Q1 + K1 * K1) / a01, 2 * (K1 * K1 - Vh) / a01, (Vh - Vb * K1 / Q1 + K1 * K1) / a01, 2 * (K1 * K1 - 1) / a01, (1 - K1 / Q1 + K1 * K1) / a01];
    const K2 = Math.tan(Math.PI * 38.13547087602444 / fs), Q2 = 0.5003270373238773, a02 = 1 + K2 / Q2 + K2 * K2;
    this.kH = [2 * (K2 * K2 - 1) / a02, (1 - K2 / Q2 + K2 * K2) / a02];
    this.kst = [new Float64Array(8), new Float64Array(8), new Float64Array(8), new Float64Array(8)];   // in L/R, out L/R
    this.hop = Math.round(0.1 * fs); this.hc = 0; this.hIn = 0; this.hOut = 0;
    this.rIn = new Float64Array(30); this.rOut = new Float64Array(30); this.ri = 0;   // 100 ms hop powers (3 s)
    this.iSum = 0; this.iCnt = 0; this.iBlocks = [];                                   // integrated (gated) since reset
    this.tpHold = 0; this.grMin = 1; this.blk = 0;
    this.port.onmessage = e => { if (e.data === 'reset') { this.iSum = 0; this.iCnt = 0; this.iBlocks = []; this.tpHold = 0; } };
  }
  kw(st, x) {                                           // one K-weighted sample → squared
    const s = this.kS, h = this.kH;
    const y = s[0] * x + s[1] * st[0] + s[2] * st[1] - s[3] * st[2] - s[4] * st[3];
    st[1] = st[0]; st[0] = x; st[3] = st[2]; st[2] = y;
    const z = y - 2 * st[4] + st[5] - h[0] * st[6] - h[1] * st[7];
    st[5] = st[4]; st[4] = y; st[7] = st[6]; st[6] = z;
    return z * z;
  }
  process(inputs, outputs, p) {
    const I = inputs[0], O = outputs[0];
    if (!O || !O.length) return true;
    const n = O[0].length, fs = sampleRate, L = this.L, N1 = L + 1;
    const inL = I && I.length ? I[0] : null, inR = I && I.length > 1 ? I[1] : inL;
    const g0 = Math.pow(10, p.drive[0] / 20), ceil = Math.pow(10, p.ceiling[0] / 20);
    const relMs = p.release[0];
    const fast = 1 - Math.exp(-1 / (relMs * .35 / 1000 * fs)), slow = 1 - Math.exp(-1 / (relMs * 2.5 / 1000 * fs)), busyK = 1 / (0.25 * fs);
    const hl = this.hist[0], hr = this.hist[1], ph = this.ph;
    const oL = O[0], oR = O.length > 1 ? O[1] : null;
    for (let i = 0; i < n; i++) {
      const xl0 = inL ? inL[i] : 0, xr0 = inR ? inR[i] : 0;
      /* input loudness (pre-drive) for auto-gain */
      this.hIn += this.kw(this.kst[0], xl0) + this.kw(this.kst[1], xr0);
      const xl = xl0 * g0, xr = xr0 * g0;
      /* true-peak detection on the driven signal */
      const hp = this.hp = this.hp === 11 ? 0 : this.hp + 1;
      hl[hp] = hl[hp + 12] = xl; hr[hp] = hr[hp + 12] = xr;          // oldest → newest = hp+1 … hp+12
      let pk = Math.max(xl < 0 ? -xl : xl, xr < 0 ? -xr : xr);
      for (let q = 0; q < 4; q++) {
        const c = ph[q]; let sl = 0, sr = 0;
        for (let k = 0, j = hp + 1; k < 12; k++, j++) { sl += c[k] * hl[j]; sr += c[k] * hr[j]; }
        if (sl < 0) sl = -sl; if (sr < 0) sr = -sr;
        if (sl > pk) pk = sl; if (sr > pk) pk = sr;
      }
      const need = pk > ceil ? ceil / pk : 1;
      this.busy += ((need < 1 ? 1 : 0) - this.busy) * busyK;
      const rel = fast + (slow - fast) * (this.busy > .25 ? 1 : this.busy * 4);
      this.env = need < this.env ? need : this.env + (1 - this.env) * rel;
      /* sliding min over the last L+1 env values (deque over a ring of indices) */
      const id = this.idx++;
      while (this.mt > this.mh && this.mq[(this.mt - 1) % N1] >= this.env) this.mt--;
      this.mq[this.mt % N1] = this.env; this.mqi[this.mt % N1] = id; this.mt++;
      while (this.mqi[this.mh % N1] <= id - N1) this.mh++;
      const mn = this.mq[this.mh % N1];
      /* moving average of the minima → smooth gain, applied to the delayed signal */
      this.asum += mn - this.avg[this.ap]; this.avg[this.ap] = mn; this.ap = (this.ap + 1) % N1;
      const g = this.asum / N1;
      const dL = this.dl[0], dR = this.dl[1], w = this.dw;
      const yl = dL[w] * g, yr = dR[w] * g;
      dL[w] = xl; dR[w] = xr; this.dw = (w + 1) % L;
      oL[i] = yl; if (oR) oR[i] = yr;
      if (g < this.grMin) this.grMin = g;
      const ay = Math.max(yl < 0 ? -yl : yl, yr < 0 ? -yr : yr); if (ay > this.tpHold) this.tpHold = ay;
      /* output loudness */
      this.hOut += this.kw(this.kst[2], yl) + this.kw(this.kst[3], yr);
      if (++this.hc >= this.hop) {
        this.rIn[this.ri] = this.hIn / this.hop; this.rOut[this.ri] = this.hOut / this.hop;
        this.ri = (this.ri + 1) % 30; this.hIn = 0; this.hOut = 0; this.hc = 0;
        /* integrated: 400 ms blocks (last 4 hops), absolute gate now, relative gate at read time */
        let b = 0; for (let k = 1; k <= 4; k++) b += this.rOut[(this.ri - k + 30) % 30];
        b /= 4;
        if (-0.691 + 10 * Math.log10(b + 1e-20) > -70) { this.iBlocks.push(b); if (this.iBlocks.length > 36000) this.iBlocks.shift(); }
      }
    }
    if (++this.blk >= 48) {                                 // ~10-20 Hz meter updates
      this.blk = 0;
      const Lu = v => -0.691 + 10 * Math.log10(v + 1e-20);
      let sIn = 0, sOut = 0, mOut = 0;
      for (let k = 0; k < 30; k++) { sIn += this.rIn[k]; sOut += this.rOut[k]; }
      for (let k = 1; k <= 4; k++) mOut += this.rOut[(this.ri - k + 30) % 30];
      let integ = -Infinity;
      if (this.iBlocks.length) {
        const mean = this.iBlocks.reduce((a, b) => a + b, 0) / this.iBlocks.length, rel = Lu(mean) - 10;
        let s = 0, c = 0; for (const b of this.iBlocks) if (Lu(b) > rel) { s += b; c++; }
        if (c) integ = Lu(s / c);
      }
      this.port.postMessage({ inST: Lu(sIn / 30), outST: Lu(sOut / 30), outM: Lu(mOut / 4), outI: integ,
                              tp: 20 * Math.log10(this.tpHold + 1e-9), gr: -20 * Math.log10(this.grMin) });
      this.grMin = 1;
    }
    return true;
  }
}
registerProcessor('master-limiter', MasterLimiter);
`;


/* AudioParam helpers (setAP = click-free move, cah = cancel-and-hold) live on the
   engine object, see createEngine() in SECTION 2.1. */
