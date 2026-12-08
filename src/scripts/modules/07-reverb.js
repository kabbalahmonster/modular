/* ---------------------------------------------------------------------------
 * 11.6 · REVERB
 * ---------------------------------------------------------------------------
 * A ConvolverNode fed with an impulse response that we synthesise in JS from the
 * Size / Decay / Damp / Diffuse knobs. Rebuilds are debounced by 140 ms so you
 * can sweep the knobs without stalling the UI.
 * ------------------------------------------------------------------------- */
DEFS.rev = {
  name: 'REVERB', glyph: '☁', color: '#818cf8', w: 244,
  desc: 'generated convolution reverb',

  build(m) {
    const { ac: AC, now, setAP } = m.ctx;      // engine context: never use globals in modules
    const inn = m.node(AC.createGain());
    const out = m.node(AC.createGain());
    const pre = m.node(AC.createDelay(.5));                 // pre-delay
    const lc  = m.node(AC.createBiquadFilter()); lc.type = 'highpass'; lc.frequency.value = 120;
    const hc  = m.node(AC.createBiquadFilter()); hc.type = 'lowpass';  hc.frequency.value = 9000;
    const cv  = m.node(AC.createConvolver());
    const dry = m.node(AC.createGain());
    const wet = m.node(AC.createGain());

    inn.connect(dry).connect(out);
    inn.connect(pre).connect(lc).connect(hc).connect(cv).connect(wet).connect(out);

    m.addIn({ id:'in',  label:'In',  kind:'sig', node: inn });
    m.addOut({ id:'out', label:'Out', kind:'sig', node: out });

    const ctx = m.viz(44);
    let ir = null, timer = null;
    m.free = () => clearTimeout(timer);

    /** Synthesise a stereo impulse response from the current knob values. */
    function buildIR() {
      /* effective() = knob value + modulation, so cables into these knobs now work */
      const size = m.params.size.effective();
      const dec  = m.params.dec.effective();
      const damp = m.params.damp.effective();
      const dif  = m.params.dif.effective();
      builtKey = irKey();

      const sr  = AC.sampleRate;
      const len = Math.max(256, Math.floor(size * sr));
      const b   = AC.createBuffer(2, len, sr);

      for (let c = 0; c < 2; c++) {
        const d = b.getChannelData(c);
        let lpv = 0;                                        // one-pole damping state

        for (let i = 0; i < len; i++) {
          const t = i / len;
          let n = Math.random() * 2 - 1;
          // high frequencies decay faster as `damp` rises
          const cf = clamp(lerp(.85, .05, damp) * (1 - t * .7 * damp), .02, .99);
          lpv += (n - lpv) * cf;
          n = lpv;
          d[i] = n * Math.pow(1 - t, .6 + dec * 4);         // decay envelope
        }
        // sparse early reflections
        for (let j = 0; j < 14; j++) {
          const idx = 1 + Math.floor(Math.random() * .05 * len);
          d[idx] += (Math.random() * 2 - 1) * dif;
        }
        // normalise
        let mx = 0;
        for (let i = 0; i < len; i++) mx = Math.max(mx, Math.abs(d[i]));
        if (mx > 0) for (let i = 0; i < len; i++) d[i] /= mx * 1.6;
      }

      ir = b;
      cv.buffer = b;
    }
    /* Rebuild requests are THROTTLED (at most one build per 140 ms), not debounced:
       a modulated knob calls set() every frame, which used to restart a debounce
       timer forever. Requests that don't change the IR audibly are ignored. */
    let builtKey = '';
    const irKey = () => {
      const P = m.params;
      if (!P.size || !P.dec || !P.damp || !P.dif) return '';
      return [Math.round(Math.log(P.size.effective()) * 40),          // ≈ 2.5 % steps
              Math.round(P.dec.effective() * 50), Math.round(P.damp.effective() * 50),
              Math.round(P.dif.effective() * 50)].join(',');
    };
    const queueIR = () => {
      if (timer || !m.params.dif) return;                               // pending, or still building knobs
      if (irKey() === builtKey) return;
      timer = setTimeout(() => { timer = null; if (irKey() !== builtKey) buildIR(); }, 140);
    };

    m.knobs([
      { k:'knob', id:'size', label:'Size',    min:.15, max:8, def:2.2, curve:'exp', unit:'s', mod:{scale:2},  set:queueIR },
      { k:'knob', id:'dec',  label:'Decay',   min:0,   max:1, def:.4,  curve:'lin', unit:'%', mod:{scale:.5}, set:queueIR },
      { k:'knob', id:'damp', label:'Damp',    min:0,   max:1, def:.45, curve:'lin', unit:'%', mod:{scale:.5}, set:queueIR },
      { k:'knob', id:'dif',  label:'Diffuse', min:0,   max:1, def:.3,  curve:'lin', unit:'%', mod:{scale:.5}, set:queueIR }
    ]);

    m.knobs([
      { k:'knob', id:'pre', label:'PreDly', min:0, max:.25, def:.015, curve:'pow2', unit:'s',
        mod:{ targets:[pre.delayTime], scale:.1 }, set: v => setAP(pre.delayTime, v, .02) },

      { k:'knob', id:'lo', label:'LowCut', min:20, max:1200, def:120, curve:'exp', unit:'Hz',
        cents:1, mod:{ targets:[lc.detune], scale:2400 }, set: v => setAP(lc.frequency, v, .03) },

      { k:'knob', id:'hi', label:'HiCut', min:800, max:19000, def:9000, curve:'exp', unit:'Hz',
        cents:1, mod:{ targets:[hc.detune], scale:3600 }, set: v => setAP(hc.frequency, v, .03) },

      { k:'knob', id:'mix', label:'Mix', min:0, max:1, def:.3, curve:'lin', unit:'%',
        mod:{ targets:[wet.gain], scale:.5 },
        set: v => { setAP(wet.gain, v * 1.3, .03); setAP(dry.gain, 1 - v * .5, .03); } }
    ]);

    buildIR();

    /* ---- visualiser: the IR envelope ---- */
    m.draw = () => {
      const W = ctx.canvas.W, H = ctx.canvas.H;
      ctx.clearRect(0, 0, W, H);
      if (!ir) return;

      const d = ir.getChannelData(0);
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let i = 0; i < W; i++) {
        const a = Math.floor(i / W * d.length);
        const b = Math.floor((i + 1) / W * d.length);
        let pk = 0;
        for (let k = a; k < b; k += 7) pk = Math.max(pk, Math.abs(d[k]));
        ctx.lineTo(i, H - pk * H * .92);
      }
      ctx.lineTo(W, H); ctx.closePath();

      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, 'rgba(129,140,248,.8)');
      g.addColorStop(1, 'rgba(129,140,248,.08)');
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = m.def.color; ctx.lineWidth = 1.1; ctx.stroke();
    };
  }
};
