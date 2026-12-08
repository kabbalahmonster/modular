/* ---------------------------------------------------------------------------
 * 11.2 · DRUM
 * ---------------------------------------------------------------------------
 * A complete percussion voice. Eight engines share the same seven knobs; each
 * engine interprets them in its own way. Voices are built from scratch on every
 * hit (oscillators/noise + envelopes), which is cheap and lets each hit respond
 * to the knob values at trigger time — including modulation, because the knobs
 * are control-rate parameters (no mod.targets).
 * ------------------------------------------------------------------------- */
DEFS.drum = {
  name: 'DRUM', glyph: '◎', color: '#fb923c', w: 232,
  desc: 'self-contained percussion voice',

  build(m) {
    const { ac: AC, now, setAP } = m.ctx;      // engine context: never use globals in modules
    const { white: NZ_W } = m.ctx.noise;
    /* ---- output chain: voices → drive shaper → level → out ---- */
    const out = m.node(AC.createGain()); out.gain.value = .8;
    const shp = m.node(AC.createWaveShaper());
    const dg  = m.node(AC.createGain()); dg.gain.value = 1;        // drive amount
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) curve[i] = Math.tanh((i / 1023 * 2 - 1) * 3) / Math.tanh(3);
    shp.curve = curve;
    dg.connect(shp); shp.connect(out);

    const ana = AC.createAnalyser(); ana.fftSize = 512; out.connect(ana);
    const ab = new Float32Array(512);
    const hist = new Float32Array(60);      // scrolling level history for the viz
    let hp = 0;

    const engines = ['kick','snare','hat','clap','tom','rim','cowbell','zap'];

    m.addIn({ id:'trig', label:'Trig', kind:'trig', onTrig: (t, v) => hit(t, v) });
    m.addOut({ id:'out', label:'Out', kind:'sig', node: out });

    const ctx = m.viz(40);

    const r0 = h('div', 'row');
    r0.appendChild(m.param({ k:'select', id:'eng', label:'Engine',
      opts: engines, def:'kick', set: () => {} }));
    m.ctrls.appendChild(r0);

    /* These knobs have no mod.targets, so they are control-rate: the value is
       read at trigger time via p.effective(), modulation included.            */
    m.knobs([
      { k:'knob', id:'tune',  label:'Tune',  min:-24, max:24, def:0,  curve:'lin', unit:'st', mod:{scale:24}, set:()=>{} },
      { k:'knob', id:'dec',   label:'Decay', min:0,   max:1,  def:.4, curve:'lin', unit:'%',  mod:{scale:1},  set:()=>{} },
      { k:'knob', id:'snap',  label:'Snap',  min:0,   max:1,  def:.4, curve:'lin', unit:'%',  mod:{scale:1},  set:()=>{} },
      { k:'knob', id:'tone',  label:'Tone',  min:0,   max:1,  def:.5, curve:'lin', unit:'%',  mod:{scale:1},  set:()=>{} }
    ]);
    m.knobs([
      { k:'knob', id:'noise', label:'Noise', min:0, max:1,   def:.3,  curve:'lin',  unit:'%', mod:{scale:1}, set:()=>{} },
      { k:'knob', id:'drive', label:'Drive', min:1, max:12,  def:1,   curve:'pow2', mod:{scale:6},
        set: v => setAP(dg.gain, v, .02) },
      { k:'knob', id:'lvl',   label:'Level', min:0, max:1.5, def:.85, curve:'pow2',
        mod:{ targets:[out.gain], scale:1 }, set: v => setAP(out.gain, v, .02) }
    ]);

    const pad = h('button', 'pad', 'trigger');
    pad.addEventListener('pointerdown', e => { e.stopPropagation(); AC.resume(); hit(now() + .005, 1); });
    m.ctrls.appendChild(pad);

    /* ---- two tiny voice builders shared by all engines ---- */

    /** filtered noise burst with an exponential decay */
    function nz(t, dur, type, freq, q, dest, vol) {
      const s  = AC.createBufferSource(); s.buffer = NZ_W; s.loop = true;
      const bq = AC.createBiquadFilter();  bq.type = type; bq.frequency.value = freq; bq.Q.value = q;
      const ga = AC.createGain();
      ga.gain.setValueAtTime(0, t);
      ga.gain.linearRampToValueAtTime(vol, t + .001);
      ga.gain.exponentialRampToValueAtTime(.0008, t + dur);
      s.connect(bq).connect(ga).connect(dest);
      s.start(t, rnd(2)); s.stop(t + dur + .02);
      if (curHit) curHit.srcs.push(s);
    }

    /** pitched tone with an optional pitch sweep from f0 to f1 over `bend` s */
    function tn(t, dur, type, f0, f1, vol, dest, bend) {
      const o = AC.createOscillator(); o.type = type;
      o.frequency.setValueAtTime(f0, t);
      if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(8, f1), t + Math.max(.004, bend));
      const ga = AC.createGain();
      ga.gain.setValueAtTime(0, t);
      ga.gain.linearRampToValueAtTime(vol, t + .002);
      ga.gain.exponentialRampToValueAtTime(.0008, t + dur);
      o.connect(ga).connect(dest);
      o.start(t); o.stop(t + dur + .02);
      if (curHit) curHit.srcs.push(o);
    }

    /** Play one hit at audio time t with velocity v (0..1.3). */
    /* hits scheduled ahead of the audio clock: [{t, srcs}] — cancelled on Stop/seek */
    let hits = [], curHit = null;
    m.cancelAfter = tc => {
      hits = hits.filter(h => {
        if (h.t <= tc) return true;
        h.srcs.forEach(s => { try { s.stop(tc); } catch (e) {} });   // stop before start = silent
        return false;
      });
    };

    function hit(t, v) {
      v = clamp(v, 0, 1.3);
      const tNow = now();
      if (hits.length > 16) hits = hits.filter(h => h.t > tNow - .1); // forget hits already playing
      curHit = { t, srcs: [] };
      hits.push(curHit);

      const q = {};                               // snapshot of all knob values
      m.plist.forEach(p => (q[p.id] = p.effective()));

      const k = Math.pow(2, q.tune / 12);         // tuning multiplier
      const d = q.dec;
      const g = dg;                               // everything goes into the drive stage

      pad.classList.add('hit');
      setTimeout(() => pad.classList.remove('hit'), 90);

      switch (q.eng) {
        case 'kick': {                            // sine/tri with a fast pitch drop
          const f = 48 * k;
          tn(t, .08 + d * .9, q.tone > .5 ? 'triangle' : 'sine',
             f * (1 + q.snap * 7), f, v, g, .006 + q.snap * .12);
          if (q.noise > .02) nz(t, .02 + q.noise * .04, 'highpass', 1800, 1, g, v * q.noise * .7);
          break;
        }
        case 'snare': {                           // two tones + band-passed noise
          const f = 185 * k;
          tn(t, .04 + d * .22, 'triangle', f * 1.6, f,       v * .7 * (1 - q.noise * .4), g, .03);
          tn(t, .04 + d * .2,  'triangle', f * 2.4, f * 1.5, v * .4 * (1 - q.noise * .4), g, .03);
          nz(t, .03 + d * .45, 'bandpass', 900 + q.tone * 5000, .7 + q.snap * 2, g, v * (.4 + q.noise * .8));
          break;
        }
        case 'hat': {                             // 6 detuned squares + HP noise
          const f = 300 * k;
          [1, 1.48, 1.97, 2.53, 3.11, 4.17].forEach((r, i) =>
            tn(t, .01 + d * .22, 'square', f * r * 2.4, f * r * 2.4, v * .1 * (1 - i * .1), g, .01));
          nz(t, .012 + d * .3, 'highpass', 5000 + q.tone * 6000, 1.2, g, v * (.3 + q.noise * .7));
          break;
        }
        case 'clap': {                            // 3 quick bursts + a tail
          const dur = .02 + d * .1;
          for (let i = 0; i < 3; i++)
            nz(t + i * .011, dur, 'bandpass', 1100 + q.tone * 1800, 1.6 + q.snap * 3, g, v * .8);
          nz(t + .03, .05 + d * .45, 'bandpass', 1000 + q.tone * 2200, 1.1, g, v * (.3 + q.noise * .6));
          break;
        }
        case 'tom': {
          const f = 120 * k;
          tn(t, .06 + d * .7, 'sine', f * (1 + q.snap * 3), f, v, g, .02 + q.snap * .1);
          nz(t, .02 + d * .1, 'bandpass', 400 + q.tone * 2000, 1, g, v * q.noise * .6);
          break;
        }
        case 'rim': {
          const f = 420 * k;
          tn(t, .008 + d * .06, 'square', f * 1.7, f * 1.7, v * .7, g, .005);
          tn(t, .01  + d * .07, 'square', f * 2.9, f * 2.9, v * .5, g, .005);
          nz(t, .008 + d * .05, 'highpass', 3000 + q.tone * 4000, 1, g, v * q.noise);
          break;
        }
        case 'cowbell': {                         // classic 808 two-square interval
          const f = 560 * k;
          tn(t, .05 + d * .5, 'square', f,        f,        v * .5, g, .01);
          tn(t, .05 + d * .5, 'square', f * 1.48, f * 1.48, v * .4, g, .01);
          break;
        }
        case 'zap': {                             // long downward sweep
          const f = 900 * k;
          tn(t, .05 + d * .5, q.tone > .5 ? 'sawtooth' : 'sine',
             f * (1 + q.snap * 4), f * .08, v, g, .05 + d * .4);
          nz(t, .02 + d * .2, 'bandpass', 2000, 1, g, v * q.noise * .5);
          break;
        }
      }
      curHit = null;
    }

    m.trigNow = hit;

    /* ---- scrolling amplitude history ---- */
    m.draw = () => {
      ana.getFloatTimeDomainData(ab);
      let pk = 0;
      for (let i = 0; i < ab.length; i++) pk = Math.max(pk, Math.abs(ab[i]));
      hist[hp] = pk; hp = (hp + 1) % hist.length;

      const W = ctx.canvas.W, H = ctx.canvas.H;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = m.def.color;
      for (let i = 0; i < hist.length; i++) {
        const v  = hist[(hp + i) % hist.length];
        const x  = i / hist.length * W;
        const hh = Math.pow(v, .6) * H;
        ctx.globalAlpha = .25 + .75 * (i / hist.length);
        ctx.fillRect(x, H / 2 - hh / 2, W / hist.length - 1, Math.max(1, hh));
      }
      ctx.globalAlpha = 1;
    };
  }
};
