/* ---------------------------------------------------------------------------
 * 11.13 · OUT — the bridge to your speakers
 * ---------------------------------------------------------------------------
 * Every patch needs at least one. Feeds the global BUS (master gain → limiter).
 * "Thru" lets you tap the post-fader signal for a Scope without a mixer.
 * ------------------------------------------------------------------------- */
DEFS.out = {
  name: 'OUT', glyph: '◈', color: '#e2e8f0', w: 196,
  desc: 'master output + limiter',

  build(m) {
    const { ac: AC, setAP, bus: BUS } = m.ctx;      // engine context: never use globals in modules
    const inn = m.node(AC.createGain());
    const g   = m.node(AC.createGain());
    const p   = m.node(AC.createStereoPanner());

    const lim = m.node(AC.createDynamicsCompressor());
    lim.threshold.value = -6; lim.ratio.value = 14;
    lim.attack.value = .004;  lim.release.value = .12;

    const byp = m.node(AC.createGain()); byp.gain.value = 0;   // limiter bypass path
    const wl  = m.node(AC.createGain());                       // limited path

    inn.connect(g).connect(p);
    const oc = mkSoftClip(AC, 'none');                                // compressor + ceiling = real limiter
    m.node(oc.input); m.node(oc.output);                               // (master clipper oversamples; one is enough)
    lim.connect(oc.input); oc.output.connect(wl);   // p → lim is linked only while Limiter is on
    let limOn = false, limT = null;
    p.connect(byp);
    wl.connect(BUS);
    byp.connect(BUS);

    m.addIn({ id:'in',   label:'In',   kind:'sig', node: inn });
    m.addOut({ id:'thru', label:'Thru', kind:'sig', node: p });

    const ctx = m.viz(26);
    const ana = AC.createAnalyser(); ana.fftSize = 512; p.connect(ana);
    const ab = new Float32Array(512);

    m.knobs([
      { k:'knob', id:'gain', label:'Level', min:0, max:1.5, def:.8, curve:'pow2',
        mod:{ targets:[g.gain], scale:1 }, set: v => setAP(g.gain, v, .02) },
      { k:'knob', id:'pan',  label:'Pan',   min:-1, max:1, def:0, curve:'lin',
        mod:{ targets:[p.pan], scale:1 },  set: v => setAP(p.pan, v, .02) }
    ]);

    const row = h('div', 'row');
    row.appendChild(m.param({
      k:'toggle', id:'lim', label:'Limiter', def:1,
      set: v => {
        setAP(wl.gain, v ? 1 : 0, .02); setAP(byp.gain, v ? 0 : 1, .02);
        clearTimeout(limT); limT = null;
        if (v && !limOn) { p.connect(lim); limOn = true; }             // CPU: compressor only when used
        else if (!v && limOn) limT = setTimeout(() => { limT = null; try { p.disconnect(lim); } catch (e) {} limOn = false; }, 120);
      }
    }));
    m.ctrls.appendChild(row);

    let smooth = 0;
    m.draw = () => {
      ana.getFloatTimeDomainData(ab);
      let pk = 0;
      for (let i = 0; i < ab.length; i += 2) pk = Math.max(pk, Math.abs(ab[i]));
      smooth = Math.max(pk, smooth * .88);                 // peak with slow release

      const W = ctx.canvas.W, H = ctx.canvas.H;
      ctx.clearRect(0, 0, W, H);
      const grad = ctx.createLinearGradient(0, 0, W, 0);
      grad.addColorStop(0, '#4ade80'); grad.addColorStop(.75, '#fde047'); grad.addColorStop(1, '#fb7185');
      ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fillRect(0, 4, W, H - 8);
      ctx.fillStyle = grad;                    ctx.fillRect(0, 4, clamp(smooth, 0, 1) * W, H - 8);
      if (smooth > .99) { ctx.fillStyle = '#fb7185'; ctx.fillRect(W - 4, 0, 4, H); }   // clip flag
    };
  }
};


DEFS.keys = {
  name: 'KEYS', glyph: '♫', color: '#f59e0b', w: 300,
  desc: 'keyboard / MIDI in → gate, pitch, velocity, notes',
  build(m) {
    const { ac: AC, now } = m.ctx;      // engine context: never use globals in modules
    const cvP = m.node(AC.createConstantSource()); cvP.offset.value = 0; cvP.start();
    const cvV = m.node(AC.createConstantSource()); cvV.offset.value = 0; cvV.start();
    const jGate  = m.addOut({ id: 'gate',  label: 'Gate',  kind: 'trig' });
    const jNotes = m.addOut({ id: 'notes', label: 'Notes', kind: 'trig' });
    const jp = m.addOut({ id: 'pitch', label: 'Pitch', kind: 'sig', node: cvP }); mkTap(jp);
    const jv = m.addOut({ id: 'vel',   label: 'Vel',   kind: 'sig', node: cvV }); mkTap(jv);

    /* ===== BLOCK: NOTE STATE ===== */
    const held = [];            // mono stack: {note, vel}, last = sounding note
    const down = new Map();     // raw key → shifted note actually sent (so release always matches)

    function setPitch(note, t) {
      const cv = (note - 60) / 48, gl = m.params.glide.value;
      if (gl > .001) cvP.offset.setTargetAtTime(cv, t, gl / 3);
      else           cvP.offset.setValueAtTime(cv, t);
    }

    /* ===== BLOCK: PUBLIC NOTE API (called by the hub and the on-screen keyboard) ===== */
    m.noteOn = (raw, vel) => {
      if (down.has(raw)) m.noteOff(raw);                       // re-press: release first
      const note = clamp(raw + Math.round(m.params.oct.value) * 12, 0, 127);
      down.set(raw, note);
      const t = now() + .005;
      const overlap = held.length > 0;
      held.push({ note, vel });
      setPitch(note, t);
      cvV.offset.setValueAtTime(vel, t);
      fireTrig(jNotes, t, vel, null, note);                    // POLY: every note
      if (!(m.params.legato.value && overlap))                 // legato: no re-gate while overlapping
        fireTrig(jGate, t, vel, null, note);
    };
    m.noteOff = raw => {
      if (!down.has(raw)) return;
      const note = down.get(raw); down.delete(raw);
      const t = now() + .005;
      const i = held.findIndex(h => h.note === note);
      const wasTop = i === held.length - 1;
      if (i >= 0) held.splice(i, 1);
      fireRel(jNotes, t, note);
      if (!held.length) fireRel(jGate, t, note);               // gate ends when ALL keys are up
      else if (wasTop) setPitch(held[held.length - 1].note, t);   // fall back to the previous key
    };
    m.allOff = () => [...down.keys()].forEach(m.noteOff);
    m.free = () => m.allOff();                                 // per INSTANCE (never write to m.def)

    /* ===== BLOCK: CONTROLS ===== */
    const ctx = m.viz(54), cnv = ctx.canvas;
    const r0 = h('div', 'row');
    r0.appendChild(m.param({ k:'select', id:'chan', label:'Ch', nornd:1, def:'all',
      opts:['all', ...Array.from({ length: 16 }, (_, i) => String(i + 1))], set: () => {} }));
    r0.appendChild(m.param({ k:'toggle', id:'listen', label:'Listen', def:1, set: () => {} }));
    r0.appendChild(m.param({ k:'toggle', id:'legato', label:'Legato', def:0, set: () => {} }));
    m.ctrls.appendChild(r0);
    m.knobs([
      { k:'knob', id:'oct',   label:'Oct',   min:-3, max:3, def:0, step:1, curve:'lin', nornd:1, set: () => {} },
      { k:'knob', id:'glide', label:'Glide', min:0, max:.5, def:0, curve:'pow2', unit:'s', set: () => {} }
    ]);

    /* ===== BLOCK: ON-SCREEN KEYBOARD (2 octaves, C4–B5) ===== */
    const WS = [0, 2, 4, 5, 7, 9, 11];                          // white-key semitones
    const BL = [[0, 1], [1, 3], [3, 6], [4, 8], [5, 10]];        // [after white index, semitone]
    function keyAt(e) {
      const r = cnv.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width * cnv.W, y = (e.clientY - r.top) / r.height * cnv.H;
      const kw = cnv.W / 14, bw = kw * .6, bh = cnv.H * .6;
      for (let o = 0; o < 2; o++) for (const [wi, s] of BL)
        if (y < bh && Math.abs(x - (o * 7 + wi + 1) * kw) < bw / 2) return 60 + o * 12 + s;
      const wi = clamp(Math.floor(x / kw), 0, 13);
      return 60 + Math.floor(wi / 7) * 12 + WS[wi % 7];
    }
    const cur = new Map();                                      // pointerId → key it holds (multi-touch chords)
    cnv.addEventListener('pointerdown', e => {
      e.stopPropagation(); AC.resume();
      cnv.setPointerCapture(e.pointerId);
      const k = keyAt(e); cur.set(e.pointerId, k); m.noteOn(k, .8); noteInput.record(k, .8);
    });
    cnv.addEventListener('pointermove', e => {
      if (!cur.has(e.pointerId)) return;                        // glissando across keys
      const k = keyAt(e), old = cur.get(e.pointerId);
      if (k !== old) { m.noteOff(old); cur.set(e.pointerId, k); m.noteOn(k, .8); noteInput.record(k, .8); }
    });
    const upKey = e => { if (cur.has(e.pointerId)) { m.noteOff(cur.get(e.pointerId)); cur.delete(e.pointerId); } };
    cnv.addEventListener('pointerup', upKey);
    cnv.addEventListener('pointercancel', upKey);
    m.draw = () => {
      const W = cnv.W, H = cnv.H, kw = W / 14;
      ctx.clearRect(0, 0, W, H);
      for (let wi = 0; wi < 14; wi++) {
        const n = 60 + Math.floor(wi / 7) * 12 + WS[wi % 7];
        ctx.fillStyle = down.has(n) ? m.def.color : 'rgba(255,255,255,.88)';
        ctx.fillRect(wi * kw + .5, 0, kw - 1, H);
      }
      for (let o = 0; o < 2; o++) for (const [wi, s] of BL) {
        const n = 60 + o * 12 + s;
        ctx.fillStyle = down.has(n) ? m.def.color : '#10141d';
        ctx.fillRect((o * 7 + wi + 1) * kw - kw * .3, 0, kw * .6, H * .6);
      }
    };
  }
};
