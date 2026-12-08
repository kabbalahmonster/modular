/* ---------------------------------------------------------------------------
 * 11.5 · ECHO (ping-pong delay)
 * ---------------------------------------------------------------------------
 *   in ─┬─ dry ───────────────────────────────────────────┐
 *       └─ delayL ─ HP ─ LP ─ sat ─ fbL ─ delayR ─ fbR ─┐ │
 *          delayL → panL ┐                        │       │
 *          delayR → panR ┴─ wet ──────────────────┴───────┴─ out
 *
 * Feedback crosses between the two delay lines, which is what makes the echoes
 * bounce left/right. "R ratio" offsets the right delay time for lopsided taps.
 * ------------------------------------------------------------------------- */
DEFS.echo = {
  name: 'ECHO', glyph: '⋯', color: '#60a5fa', w: 244,
  desc: 'ping-pong delay w/ tone + wobble',

  build(m) {
    const { ac: AC, setAP, beatSec } = m.ctx;      // engine context: never use globals in modules
    const inn = m.node(AC.createGain());
    const out = m.node(AC.createGain());
    const dry = m.node(AC.createGain());
    const wet = m.node(AC.createGain());

    const dl = m.node(AC.createDelay(4));     // left  line (max 4 s)
    const dr = m.node(AC.createDelay(4));     // right line
    const fbL = m.node(AC.createGain());
    const fbR = m.node(AC.createGain());

    const lp = m.node(AC.createBiquadFilter()); lp.type = 'lowpass';  lp.frequency.value = 6000;
    const hp = m.node(AC.createBiquadFilter()); hp.type = 'highpass'; hp.frequency.value = 120;

    const pL = m.node(AC.createStereoPanner()); pL.pan.value = -.85;
    const pR = m.node(AC.createStereoPanner()); pR.pan.value =  .85;

    inn.connect(dry).connect(out);
    inn.connect(dl);
    dl.connect(hp).connect(lp);
    /* soft saturator in the loop: unity gain for small signals, bounded at ±1.5,
       so Fb > 1 self-oscillates musically instead of growing without limit */
    const satPre = m.node(AC.createGain()); satPre.gain.value = .25;   // WaveShaper input is clamped to ±1
    const sat    = m.node(AC.createWaveShaper());
    const sc = new Float32Array(2048);
    for (let i = 0; i < 2048; i++) { const u = (i / 2047 * 2 - 1) * 4; sc[i] = 1.5 * Math.tanh(u / 1.5); }
    sat.curve = sc;
    lp.connect(satPre).connect(sat).connect(fbL).connect(dr);
    dr.connect(fbR).connect(dl);
    dl.connect(pL).connect(wet);
    dr.connect(pR).connect(wet);
    wet.connect(out);

    /* internal wobble LFO modulating both delay times (tape flutter / chorus) */
    const lfo = m.node(AC.createOscillator()); lfo.frequency.value = .3;
    const lg  = m.node(AC.createGain());       lg.gain.value = 0;
    lfo.connect(lg);
    /* CPU: while Wobble is 0 (and unmodulated) the LFO is unplugged from the delay
       times, so the delay lines run their cheap k-rate path and the LFO isn't rendered. */
    let wobOn = false;
    const wobGate = () => {
      const p = m.params.wob;
      const on = !!p && (p.value > 1e-4 || p.conns.length > 0);
      if (on === wobOn) return;
      wobOn = on;
      if (on) { lg.connect(dl.delayTime); lg.connect(dr.delayTime); }
      else    { try { lg.disconnect(); } catch (e) {} }
    };
    lfo.start();

    const ana = AC.createAnalyser(); ana.fftSize = 256; wet.connect(ana);
    const ab = new Float32Array(256);

    m.addIn({ id:'in',  label:'In',  kind:'sig', node: inn });
    m.addOut({ id:'out', label:'Out', kind:'sig', node: out });

    const ctx = m.viz(42);

    /* delay time: either free (seconds) or locked to the transport */
    let sync = '1/8', freeTime = .3, ratio = 1;
    function setT() {
      const base = (sync === 'free') ? freeTime : DIVS[sync] * beatSec();
      setAP(dl.delayTime, clamp(base,         .002, 3.9), .05);
      setAP(dr.delayTime, clamp(base * ratio, .002, 3.9), .05);
    }
    m.setT = setT;                           // called when the BPM changes

    const row = h('div', 'row');
    row.appendChild(m.param({
      k:'select', id:'sync', label:'Sync', opts:['free', ...DIVK], def:'1/8',
      set: v => { sync = v; setT(); }
    }));
    m.ctrls.appendChild(row);

    m.knobs([
      { k:'knob', id:'time',  label:'Time',   min:.005, max:2, def:.3, curve:'exp', unit:'s',
        mod:{ scale:.5 }, set: v => { freeTime = v; setT(); } },

      { k:'knob', id:'ratio', label:'R ratio', min:.25, max:2, def:1, curve:'lin',
        mod:{ scale:.75 }, set: v => { ratio = v; setT(); } },

      { k:'knob', id:'fb',    label:'Fb', min:0, max:1.15, def:.45, curve:'lin', unit:'%', rnd:[0, .85],
        mod:{ targets:[fbL.gain, fbR.gain], scale:.5 },
        set: v => {
          if (m.params.freeze && m.params.freeze.value) return;    // frozen = unity feedback, knob waits
          setAP(fbL.gain, v, .03); setAP(fbR.gain, v, .03);
        } },

      { k:'knob', id:'tone',  label:'Tone', min:300, max:18000, def:5200, curve:'exp', unit:'Hz',
        cents:1, mod:{ targets:[lp.detune], scale:3600 },
        set: v => setAP(lp.frequency, v, .03) }
    ]);

    m.knobs([
      { k:'knob', id:'hp', label:'HP', min:20, max:2000, def:120, curve:'exp', unit:'Hz',
        cents:1, mod:{ targets:[hp.detune], scale:2400 },
        set: v => setAP(hp.frequency, v, .03) },

      { k:'knob', id:'wob', label:'Wobble', min:0, max:1, def:0, curve:'pow2', unit:'%',
        mod:{ targets:[lg.gain], scale:.01 }, onMod: () => wobGate(),
        set: v => { setAP(lg.gain, v * .004, .05); wobGate(); } },

      { k:'knob', id:'wrate', label:'W.Rate', min:.05, max:8, def:.4, curve:'exp', unit:'Hz',
        mod:{ targets:[lfo.frequency], scale:4 },
        set: v => setAP(lfo.frequency, v, .05) },

      { k:'knob', id:'mix', label:'Mix', min:0, max:1, def:.35, curve:'lin', unit:'%',
        mod:{ targets:[wet.gain], scale:.5 },
        set: v => { setAP(wet.gain, v, .03); setAP(dry.gain, 1 - v * .35, .03); } }
    ]);

    /* Freeze: closes the input and sets feedback to unity = infinite loop */
    const rr = h('div', 'row');
    rr.appendChild(m.param({
      k:'toggle', id:'freeze', label:'Freeze', def:0,
      set: v => {
        setAP(fbL.gain, v ? 1.0 : m.params.fb.value, .05);
        setAP(fbR.gain, v ? 1.0 : m.params.fb.value, .05);
        setAP(inn.gain, v ? 0 : 1, .05);
      }
    }));
    m.ctrls.appendChild(rr);

    /* ---- visualiser: decaying tap bars ---- */
    m.draw = () => {
      ana.getFloatTimeDomainData(ab);
      let pk = 0;
      for (let i = 0; i < ab.length; i++) pk = Math.max(pk, Math.abs(ab[i]));

      const W = ctx.canvas.W, H = ctx.canvas.H;
      ctx.clearRect(0, 0, W, H);

      const fb = clamp(m.params.fb.effective(), 0, 1.1), n = 10;
      for (let i = 0; i < n; i++) {
        const a = Math.pow(fb, i) * (.25 + pk * 1.4);
        ctx.fillStyle = `rgba(96,165,250,${clamp(a, .02, 1)})`;
        const x = i / n * W + 2, hh = clamp(a, 0, 1) * H * .9;
        ctx.fillRect(x, H - hh, W / n - 4, hh);
      }
    };
  }
};
