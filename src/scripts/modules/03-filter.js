/* ---------------------------------------------------------------------------
 * 11.3 · FILTER
 * ---------------------------------------------------------------------------
 *   in ─┬─ drive(pre→shaper→post) ─ biquad1 ─┬─ g12 ─┐
 *       │                                    └─ bq2 ─ g24 ┼─ wet ─┐
 *       └──────────────────────────────── dry ─────────────────┴─ out
 *
 * Cutoff modulation is routed to biquad.detune (cents) rather than .frequency,
 * which is why sweeps sound even across the whole range.
 * ------------------------------------------------------------------------- */
DEFS.filter = {
  name: 'FILTER', glyph: '⌇', color: '#a78bfa', w: 256,
  desc: 'multimode 12/24 dB filter w/ drive',

  build(m) {
    const { ac: AC, setAP } = m.ctx;      // engine context: never use globals in modules
    const inn = m.node(AC.createGain());
    const out = m.node(AC.createGain());

    const pre  = m.node(AC.createGain());
    const shp  = m.node(AC.createWaveShaper());
    const post = m.node(AC.createGain());
    const curve = new Float32Array(2048);
    for (let i = 0; i < 2048; i++) curve[i] = Math.tanh((i / 2047 * 2 - 1) * 2.2) / Math.tanh(2.2);
    shp.curve = curve;

    const b1 = m.node(AC.createBiquadFilter());
    const b2 = m.node(AC.createBiquadFilter());
    const g12 = m.node(AC.createGain());                    // 1-pole-pair path
    const g24 = m.node(AC.createGain()); g24.gain.value = 0; // 2-pole-pair path
    const dry = m.node(AC.createGain()); dry.gain.value = 0;
    const wet = m.node(AC.createGain());

    inn.connect(pre).connect(shp).connect(post);
    post.connect(b1);
    b1.connect(g12);
    b2.connect(g24);                 // b1 → b2 is linked only in 24 dB mode (CPU, see slope toggle)
    let b2on = false, b2t = null;
    g12.connect(wet); g24.connect(wet); wet.connect(out);
    inn.connect(dry); dry.connect(out);

    const ana = AC.createAnalyser(); ana.fftSize = 512; out.connect(ana);
    const fbins = new Uint8Array(256);

    m.addIn({ id:'in',  label:'In',  kind:'sig', node: inn });
    m.addOut({ id:'out', label:'Out', kind:'sig', node: out });

    const ctx = m.viz(60);

    const row = h('div', 'row');
    row.appendChild(m.param({
      k:'select', id:'type', label:'Type', def:'lowpass',
      opts:['lowpass','highpass','bandpass','notch','allpass','peaking','lowshelf','highshelf'],
      set: v => { b1.type = v; b2.type = v; }
    }));
    row.appendChild(m.param({
      k:'toggle', id:'slope', label:'24dB', def:0,
      set: v => {
        setAP(g24.gain, v ? 1 : 0, .01); setAP(g12.gain, v ? 0 : 1, .01);
        clearTimeout(b2t); b2t = null;
        if (v && !b2on) { b1.connect(b2); b2on = true; }                 // 24 dB: second stage renders
        else if (!v && b2on) b2t = setTimeout(() => {                    // 12 dB: unplug after the fade
          b2t = null; try { b1.disconnect(b2); } catch (e) {} b2on = false; }, 80);
      }
    }));
    m.ctrls.appendChild(row);

    m.knobs([
      { k:'knob', id:'freq', label:'Cutoff', min:20, max:19000, def:1400, curve:'exp', unit:'Hz', cents:1,
        mod:{ targets:[b1.detune, b2.detune], scale:4800 },
        set: v => { setAP(b1.frequency, v, .008); setAP(b2.frequency, v, .008); } },

      { k:'knob', id:'q', label:'Reso', min:.1, max:22, def:2, curve:'pow2',
        mod:{ targets:[b1.Q, b2.Q], scale:10 },
        set: v => { setAP(b1.Q, v, .01); setAP(b2.Q, v * .7, .01); } },

      { k:'knob', id:'drive', label:'Drive', min:.3, max:14, def:1, curve:'exp',
        mod:{ targets:[pre.gain], scale:6 },
        set: v => { setAP(pre.gain, v, .02); setAP(post.gain, 1 / Math.pow(v, .6), .02); } },

      // only audible for peaking / shelf types
      { k:'knob', id:'gain', label:'Shelf', min:-24, max:24, def:0, curve:'lin', unit:'dB',
        mod:{ targets:[b1.gain, b2.gain], scale:18 },
        set: v => { setAP(b1.gain, v, .02); setAP(b2.gain, v, .02); } }
    ]);

    m.knobs([
      { k:'knob', id:'mix', label:'Mix', min:0, max:1, def:1, curve:'lin', unit:'%',
        mod:{ targets:[wet.gain], scale:1 },
        set: v => { setAP(wet.gain, v, .02); setAP(dry.gain, 1 - v, .02); } },

      { k:'knob', id:'lvl', label:'Out', min:0, max:2, def:1, curve:'pow2',
        mod:{ targets:[out.gain], scale:1 },
        set: v => setAP(out.gain, v, .02) }
    ]);

    /* ---- visualiser: live spectrum behind the computed response curve ---- */
    const N = 72;
    const fr = new Float32Array(N), mg = new Float32Array(N), ph = new Float32Array(N);
    for (let i = 0; i < N; i++) fr[i] = 20 * Math.pow(1000, i / (N - 1));   // 20 Hz .. 20 kHz

    m.draw = () => {
      const W = ctx.canvas.W, H = ctx.canvas.H;
      ctx.clearRect(0, 0, W, H);

      ana.getByteFrequencyData(fbins);
      ctx.fillStyle = 'rgba(167,139,250,.16)';
      for (let i = 0; i < N; i++) {
        const x = i / N * W;
        const v = fbins[Math.min(255, Math.floor(Math.pow(i / N, 2) * 200))] / 255;
        ctx.fillRect(x, H - v * H, W / N - .5, v * H);
      }

      b1.getFrequencyResponse(fr, mg, ph);
      const doubled = m.params.slope.value;
      ctx.beginPath();
      for (let i = 0; i < N; i++) {
        let g = mg[i];
        if (doubled) g *= mg[i];                       // 24 dB = response squared
        const db = 20 * Math.log10(Math.max(1e-4, g));
        const x = i / (N - 1) * W;
        const y = clamp(H / 2 - db / 48 * H, -20, H + 20);
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.strokeStyle = m.def.color; ctx.lineWidth = 1.8;
      ctx.shadowColor = m.def.color; ctx.shadowBlur = 8;
      ctx.stroke(); ctx.shadowBlur = 0;

      // cutoff marker (uses the modulated value, so it dances with the envelope)
      const cf = m.params.freq.effective();
      const cx = Math.log(cf / 20) / Math.log(1000) * W;
      ctx.strokeStyle = 'rgba(255,255,255,.3)'; ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, H); ctx.stroke();
      ctx.setLineDash([]);
    };
  }
};
