/* ---------------------------------------------------------------------------
 * 11.7 · ENVELOPE (DAHDSR)
 * ---------------------------------------------------------------------------
 * A ConstantSourceNode whose offset is automated through the stages, then scaled
 * by Depth (negative = inverted) and shifted by Bias:
 *
 *     env(0..1) ─ depth ─┐
 *     bias ──────────────┴─► out
 *
 * Output is a normal signal, so it can modulate knobs OR be used as audio.
 * ------------------------------------------------------------------------- */
DEFS.env = {
  name: 'ENV', glyph: '◺', color: '#4ade80', w: 240,
  desc: 'DAHDSR envelope generator',

  build(m) {
    const { ac: AC, now, setAP, cah } = m.ctx;      // engine context: never use globals in modules
    const cs   = m.node(AC.createConstantSource()); cs.offset.value = 0; cs.start();
    const dep  = m.node(AC.createGain()); dep.gain.value = 1;
    const bias = m.node(AC.createConstantSource()); bias.offset.value = 0; bias.start();
    const out  = m.node(AC.createGain());
    cs.connect(dep).connect(out);
    bias.connect(out);

    const oj = m.addOut({ id:'out', label:'Env', kind:'sig', node: out });
    mkTap(oj);                                    // always tapped: it's a mod source

    m.addIn({ id:'trig', label:'Trig', kind:'trig',
              onTrig: (t, v, d) => fire(t, v, d),
              onRel:  t => rel(t) });                 // held gate (KEYS / MIDI) ends here

    const ctx = m.viz(52);

    m.knobs([
      { k:'knob', id:'dly',  label:'Delay',  min:0,    max:2,  def:0,   curve:'pow2', unit:'s', mod:{scale:.5}, set:()=>{} },
      { k:'knob', id:'a',    label:'Attack', min:.001, max:8,  def:.01, curve:'exp',  unit:'s', mod:{scale:1},  set:()=>{} },
      { k:'knob', id:'hold', label:'Hold',   min:0,    max:2,  def:0,   curve:'pow2', unit:'s', mod:{scale:.5}, set:()=>{} },
      { k:'knob', id:'d',    label:'Decay',  min:.002, max:8,  def:.25, curve:'exp',  unit:'s', mod:{scale:1},  set:()=>{} }
    ]);
    m.knobs([
      { k:'knob', id:'s', label:'Sustain', min:0,    max:1,  def:.5, curve:'lin', unit:'%', mod:{scale:.5}, set:()=>{} },
      { k:'knob', id:'r', label:'Release', min:.002, max:12, def:.4, curve:'exp', unit:'s', mod:{scale:1},  set:()=>{} },
      { k:'knob', id:'dep',  label:'Depth', min:-1, max:1, def:1, curve:'lin',
        mod:{ targets:[dep.gain], scale:1 }, set: v => setAP(dep.gain, v, .01) },
      { k:'knob', id:'bias', label:'Bias',  min:-1, max:1, def:0, curve:'lin',
        mod:{ targets:[bias.offset], scale:1 }, set: v => setAP(bias.offset, v, .01) }
    ]);

    const row = h('div', 'row');
    row.appendChild(m.param({ k:'select', id:'curve', label:'Curve', opts:['exp','lin'], def:'exp', set:()=>{} }));
    row.appendChild(m.param({ k:'toggle', id:'loop',  label:'Loop',  def:0, set:()=>{} }));
    row.appendChild(m.param({ k:'knob',   id:'vel',   label:'Vel', min:0, max:1, def:.3,
                              curve:'lin', unit:'%', mod:{scale:.5}, set:()=>{} }));
    m.ctrls.appendChild(row);

    /* manual gate pad: press = attack, release = release */
    const pad = h('button', 'pad', 'gate');
    pad.addEventListener('pointerdown', e => { e.stopPropagation(); AC.resume(); fire(now() + .002, 1, null); });
    pad.addEventListener('pointerup',  () => rel(now() + .002));
    m.ctrls.appendChild(pad);

    /** Ramp helper honouring the Curve selector. */
    function ramp(p, to, t, dur, curve) {
      if (curve === 'lin') {
        p.linearRampToValueAtTime(to, t + dur);
      } else {
        p.setTargetAtTime(to, t, Math.max(.0008, dur / 4));   // ~98% of the way
        p.setValueAtTime(to, t + dur);                        // then snap exactly
      }
    }

    /**
     * Schedule a complete envelope.
     * @param {number} t   start time
     * @param {number} v   velocity 0..1
     * @param {number|null} dur  gate length; null = hold until rel() is called
     */
    let lastFire = 0;                          // start time of the latest scheduled trigger
    m.cancelAfter = tc => {
      if (m.params.loop.value || lastFire <= tc) return;   // loop mode is free-running
      const q = {}; m.plist.forEach(p => (q[p.id] = p.effective()));
      cah(cs.offset, tc);
      ramp(cs.offset, 0, tc, q.r, q.curve);
      lastFire = 0;
    };

    function fire(t, v, dur) {
      lastFire = Math.max(lastFire, t);
      const q = {};
      m.plist.forEach(p => (q[p.id] = p.effective()));

      // velocity sensitivity: Vel=0 -> always full, Vel=1 -> fully velocity scaled
      const amp = clamp(1 - q.vel + q.vel * (v == null ? 1 : v), 0, 1.3);
      const p = cs.offset;

      cah(p, t);
      p.setValueAtTime(0, t);                   // always restart from zero
      let tt = t + q.dly;
      if (q.dly > 0) p.setValueAtTime(0, tt);

      ramp(p, amp, tt, q.a, q.curve);           tt += q.a;        // attack
      if (q.hold > 0) { p.setValueAtTime(amp, tt + q.hold); tt += q.hold; }
      ramp(p, amp * q.s, tt, q.d, q.curve);     tt += q.d;        // decay to sustain

      if (dur != null) {                                          // release (timed gates + loop cycles)
        const rt = Math.max(t + .005, t + dur);
        cah(p, rt);
        ramp(p, 0, rt, q.r, q.curve);
      }
    }

    /** Release now (used by the manual pad). */
    function rel(t) {
      const q = {};
      m.plist.forEach(p => (q[p.id] = p.effective()));
      const p = cs.offset;
      cah(p, t);
      ramp(p, 0, t, q.r, q.curve);
    }

    m.trigNow = fire;

    /* ---- loop mode: free-running cycles scheduled ahead of time ---- */
    let nextLoop = 0;
    m.sched = (t, ahead) => {
      if (!m.params.loop.value) { nextLoop = 0; return; }
      const q = {};
      m.plist.forEach(p => (q[p.id] = p.effective()));
      const period = Math.max(.02, q.dly + q.a + q.hold + q.d + q.r);
      if (!nextLoop || nextLoop < t) nextLoop = t + .02;
      while (nextLoop < ahead) {
        fire(nextLoop, 1, q.dly + q.a + q.hold + q.d);
        nextLoop += period;
      }
    };

    /* ---- visualiser: the shape plus a live level line ---- */
    m.draw = () => {
      const W = ctx.canvas.W, H = ctx.canvas.H;
      ctx.clearRect(0, 0, W, H);

      const q = {};
      m.plist.forEach(p => (q[p.id] = p.effective()));

      const total = Math.max(.1, q.dly + q.a + q.hold + q.d + q.r + .2);
      const sx = W / total;
      const y = v => H - 4 - v * (H - 9);

      ctx.beginPath();
      let x = 0;
      ctx.moveTo(0, y(0));
      x += q.dly  * sx; ctx.lineTo(x, y(0));
      x += q.a    * sx; ctx.lineTo(x, y(1));
      x += q.hold * sx; ctx.lineTo(x, y(1));
      x += q.d    * sx; ctx.lineTo(x, y(q.s));
      x += .2     * sx; ctx.lineTo(x, y(q.s));   // notional sustain segment
      x += q.r    * sx; ctx.lineTo(x, y(0));

      ctx.strokeStyle = m.def.color; ctx.lineWidth = 1.7;
      ctx.shadowColor = m.def.color; ctx.shadowBlur = 7;
      ctx.stroke(); ctx.shadowBlur = 0;

      ctx.lineTo(W, y(0)); ctx.lineTo(0, y(0)); ctx.closePath();
      ctx.fillStyle = 'rgba(74,222,128,.13)'; ctx.fill();

      const lv = clamp(oj.cv || 0, -1.2, 1.2);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, y(Math.abs(lv)) - 1, W, 1.4);
      ctx.globalAlpha = .5; ctx.fillStyle = m.def.color;
      ctx.fillRect(W - 6, y(Math.abs(lv)) - 3, 6, 6);
      ctx.globalAlpha = 1;
    };
  }
};
