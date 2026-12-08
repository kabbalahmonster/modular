/* =============================================================================
 * 11 · MODULE DEFINITIONS
 * -----------------------------------------------------------------------------
 * Each entry: { name, glyph, color, w, desc, build(m), [save], [load], [free] }
 * ==========================================================================*/
const DEFS = Object.create(null);     // no prototype: hostile type names ('constructor'…) resolve to undefined


/* ---------------------------------------------------------------------------
 * 11.1 · OSCILLATOR
 * ---------------------------------------------------------------------------
 * Signal flow:
 *
 *   FM in ─ fm(FM Amt, Hz) ─► osc.frequency
 *   osc ─┬─────────────────────────► gO ─┐
 *        └─(+pw offset)─► waveshaper ► gP ┤
 *   sub ──────────────────────────► gS ┼─► lvl ─► out
 *   whiteNoise ───────────────────► gW ┤
 *   pinkNoise  ───────────────────► gPk┘
 *
 * The Wave selector just crossfades those gains (and swaps osc.type).
 * "pulse" is a sawtooth pushed through a hard tanh shaper after adding a DC
 * offset — moving the offset moves the duty cycle, which is what PW/PWM does.
 * ------------------------------------------------------------------------- */
DEFS.osc = {
  name: 'OSC', glyph: '∿', color: '#22d3ee', w: 256,
  desc: 'multi-wave oscillator with sub & FM',

  build(m) {
    const { ac: AC, now, setAP, waves: WT } = m.ctx;      // engine context: never use globals in modules
    const { white: NZ_W, pink: NZ_P } = m.ctx.noise;
    /* ---- audio graph ---- */
    const out = m.node(AC.createGain()); out.gain.value = 1;
    const lvl = m.node(AC.createGain()); lvl.gain.value = 0.5; lvl.connect(out);

    const o   = m.node(AC.createOscillator());
    const sub = m.node(AC.createOscillator()); sub.type = 'square';

    // one gain per source so the Wave selector can crossfade between them
    const gO  = m.node(AC.createGain());
    const gP  = m.node(AC.createGain()); gP.gain.value  = 0;   // pulse
    const gS  = m.node(AC.createGain()); gS.gain.value  = 0;   // sub
    const gW  = m.node(AC.createGain()); gW.gain.value  = 0;   // white
    const gPk = m.node(AC.createGain()); gPk.gain.value = 0;   // pink

    /* pulse-width shaper: saw + DC offset -> hard clip = variable-width pulse */
    const pwC = m.node(AC.createConstantSource()); pwC.offset.value = 0;
    const sum = m.node(AC.createGain());
    const ws  = m.node(AC.createWaveShaper());
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) curve[i] = Math.tanh((i / 1023 * 2 - 1) * 60);
    ws.curve = curve;
    o.connect(sum); pwC.connect(sum); sum.connect(ws); ws.connect(gP);

    o.connect(gO);
    sub.connect(gS);

    const nw = m.node(AC.createBufferSource()); nw.buffer = NZ_W; nw.loop = true; nw.connect(gW);
    const np = m.node(AC.createBufferSource()); np.buffer = NZ_P; np.loop = true; np.connect(gPk);

    /* ---- BRANCH GATING (CPU) ----
       Only branches that can be heard are connected to `lvl`. A gain of 0 does not
       stop Web Audio from rendering everything upstream of it, but a disconnected
       branch is never pulled, so e.g. the noise players, pulse shaper and sub
       oscillator cost nothing unless selected. Switching off fades first, then
       disconnects 80 ms later (no clicks); switching on cancels a pending unlink. */
    const linked = new Set();
    const link = g => {
      if (g._t) { clearTimeout(g._t); g._t = null; }
      if (!linked.has(g)) { g.connect(lvl); linked.add(g); }
    };
    const unlink = g => {
      if (!linked.has(g) || g._t) return;
      g._t = setTimeout(() => { g._t = null; try { g.disconnect(lvl); } catch (e) {} linked.delete(g); }, 80);
    };
    /** The sub is audible if its knob is up OR a cable modulates its level. */
    const subGate = () => {
      const p = m.params.sub;
      if (p && (p.value > 1e-4 || p.conns.length)) link(gS); else unlink(gS);
    };

    /* linear FM input (depth set by the FM Amt knob) */
    const fm = m.node(AC.createGain()); fm.gain.value = 0; fm.connect(o.frequency);

    /* analogue-style slow random detune */
    const dr  = m.node(AC.createConstantSource()); dr.offset.value = 0;
    const drg = m.node(AC.createGain()); drg.gain.value = 0;
    dr.connect(drg); drg.connect(o.detune); drg.connect(sub.detune);

    [o, sub, nw, np, pwC, dr].forEach(n => n.start());

    const ana = AC.createAnalyser(); ana.fftSize = 2048; out.connect(ana);
    const buf = new Float32Array(2048);

    /* ---- jacks ----
       FM: any signal patched here is scaled by the FM Amt knob (in Hz) and added
       to the oscillator frequency = linear (through-zero capable) FM.
       For exponential FM / vibrato, patch onto the Pitch knob instead. */
    m.addIn({ id: 'fm', label: 'FM', kind: 'sig', node: fm });
    m.addOut({ id: 'out', label: 'Out', kind: 'sig', node: out });

    /* ---- pitch ----
       Oct/Semi set the base frequency in JS; Fine (and any pitch CV) go through
       the detune AudioParam in cents. The guards matter: this runs while the
       knobs are still being created. */
    function pitch() {
      const oct  = m.params.oct  ? Math.round(m.params.oct.value)  : 0;
      const semi = m.params.semi ? Math.round(m.params.semi.value) : 0;
      const so   = m.params.subo ? Math.max(1, Math.round(m.params.subo.value)) : 1;
      const n = 60 + oct * 12 + semi;
      setAP(o.frequency,   mtof(n), 0.008);
      setAP(sub.frequency, mtof(n - 12 * so), 0.008);
    }

    const ctx = m.viz(46);

    /* ---- controls ---- */
    m.knobs([
      { k:'knob', id:'oct',  label:'Oct',  min:-4, max:4, def:0, step:1, curve:'lin',
        set: pitch, mod:{ scale:4 }, nornd:1 },

      { k:'knob', id:'semi', label:'Semi', min:-12, max:12, def:0, step:1, curve:'lin',
        set: pitch, mod:{ scale:12 }, nornd:1 },

      // the main pitch CV destination: 1.0 CV = 4800 cents = 4 octaves
      { k:'knob', id:'fine', label:'Pitch', min:-1200, max:1200, def:0, curve:'lin',
        unit:'ct', fmt: v => v.toFixed(0) + '¢',       // linear in cents: display = base + cv·4800
        mod:{ targets:[o.detune, sub.detune], scale:4800 },
        set: v => { setAP(o.detune, v, .01); setAP(sub.detune, v, .01); } },

      { k:'knob', id:'pw', label:'PW', min:-.92, max:.92, def:0, curve:'lin',
        mod:{ targets:[pwC.offset], scale:.9 },
        set: v => setAP(pwC.offset, v, .01) }
    ]);

    m.knobs([
      { k:'knob', id:'sub', label:'Sub', min:0, max:1, def:0, curve:'pow2', unit:'%',
        mod:{ targets:[gS.gain], scale:1 }, onMod: () => subGate(),
        set: v => { setAP(gS.gain, v * .8, .02); subGate(); } },

      { k:'knob', id:'subo', label:'SubOct', min:1, max:2, def:1, step:1, curve:'lin',
        fmt: v => '-' + v.toFixed(0), nornd:1, set: pitch },

      { k:'knob', id:'fm', label:'FM Amt', min:0, max:4000, def:0, curve:'pow3', unit:'Hz',
        mod:{ targets:[fm.gain], scale:2000 },
        set: v => setAP(fm.gain, v, .02) },

      { k:'knob', id:'drift', label:'Drift', min:0, max:1, def:.08, curve:'lin', unit:'%',
        set: v => setAP(drg.gain, v * 34, .05) },

      { k:'knob', id:'lvl', label:'Level', min:0, max:1.2, def:.5, curve:'pow2',
        mod:{ targets:[lvl.gain], scale:1 },
        set: v => setAP(lvl.gain, v, .02) }
    ]);

    const waves = ['sine','triangle','saw','square','pulse','organ','glass','vocal','digi','white','pink'];
    const row = h('div', 'row');
    row.appendChild(m.param({
      k:'select', id:'wave', label:'Wave', opts:waves, def:'saw',
      set: v => {
        const lv = new Map([[gO, 0], [gP, 0], [gW, 0], [gPk, 0]]);
        const on = (g, x) => lv.set(g, x);

        if (v === 'white')        on(gW, .55);
        else if (v === 'pink')    on(gPk, .8);
        else if (v === 'pulse') { o.type = 'sawtooth'; on(gP, .5); }
        else if (['sine','triangle','square'].includes(v)) { o.type = v; on(gO, 1); }
        else if (v === 'saw')   { o.type = 'sawtooth'; on(gO, 1); }
        else { if (WT[v]) o.setPeriodicWave(WT[v]); on(gO, 1); }   // wavetables
        for (const [g, x] of lv) {                                   // fade, then (un)link
          setAP(g.gain, x, .01);
          x > 0 ? link(g) : unlink(g);
        }
      }
    }));
    m.ctrls.appendChild(row);

    /* ---- slow random drift (scheduler tick) ---- */
    m.sched = () => {
      if (m.params.drift.value > 0.001) dr.offset.setTargetAtTime(rnd(1, -1), now(), 0.35);
    };

    /* ---- mini scope, triggered on a rising zero crossing ---- */
    m.draw = () => {
      ana.getFloatTimeDomainData(buf);
      const W = ctx.canvas.W, H = ctx.canvas.H;
      ctx.clearRect(0, 0, W, H);

      let st = 0;
      for (let i = 1; i < buf.length / 2; i++) {
        if (buf[i - 1] <= 0 && buf[i] > 0) { st = i; break; }
      }
      const baseHz = Math.max(40, mtof(60 + Math.round(m.params.oct.value) * 12));
      const span = Math.min(buf.length - st, Math.floor(AC.sampleRate / baseHz * 2.2));

      ctx.strokeStyle = 'rgba(255,255,255,.07)';
      ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();

      ctx.beginPath();
      for (let i = 0; i < span; i++) {
        const x = i / span * W;
        const y = H / 2 - clamp(buf[st + i], -1.4, 1.4) * H * .44;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.strokeStyle = m.def.color; ctx.lineWidth = 1.6;
      ctx.shadowColor = m.def.color; ctx.shadowBlur = 7;
      ctx.stroke(); ctx.shadowBlur = 0;
    };
  }
};
