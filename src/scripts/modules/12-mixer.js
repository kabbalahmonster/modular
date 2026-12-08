/* ---------------------------------------------------------------------------
 * 11.11 · MIXER — 4 × (level + pan) into one output
 * ------------------------------------------------------------------------- */
DEFS.mix = {
  name: 'MIXER', glyph: '≡', color: '#94a3b8', w: 228,
  desc: '4 channel mixer',

  build(m) {
    const { ac: AC, setAP } = m.ctx;      // engine context: never use globals in modules
    const out = m.node(AC.createGain());
    const ch = [];

    for (let i = 0; i < 4; i++) {
      const g = m.node(AC.createGain()); g.gain.value = (i === 0 ? .8 : .6);
      const p = m.node(AC.createStereoPanner());
      g.connect(p).connect(out);
      m.addIn({ id: 'in' + i, label: 'In' + (i + 1), kind:'sig', node: g });
      ch.push({ g, p });
    }
    m.addOut({ id:'out', label:'Out', kind:'sig', node: out });

    const ctx = m.viz(30);
    const ana = ch.map(c => { const a = AC.createAnalyser(); a.fftSize = 256; c.p.connect(a); return a; });
    const ab = new Float32Array(256);

    for (let i = 0; i < 4; i++) {
      m.knobs([
        { k:'knob', id:'l' + i, label:'Lvl' + (i + 1), min:0, max:1.5, def:(i === 0 ? .8 : .6),
          curve:'pow2', mod:{ targets:[ch[i].g.gain], scale:1 },
          set: v => setAP(ch[i].g.gain, v, .02) },
        { k:'knob', id:'p' + i, label:'Pan' + (i + 1), min:-1, max:1, def:0, curve:'lin',
          mod:{ targets:[ch[i].p.pan], scale:1 },
          set: v => setAP(ch[i].p.pan, v, .02) }
      ]);
    }
    m.knobs([
      { k:'knob', id:'out', label:'Master', min:0, max:1.5, def:.9, curve:'pow2',
        mod:{ targets:[out.gain], scale:1 }, set: v => setAP(out.gain, v, .02) }
    ]);

    m.draw = () => {
      const W = ctx.canvas.W, H = ctx.canvas.H;
      ctx.clearRect(0, 0, W, H);
      ana.forEach((a, i) => {
        a.getFloatTimeDomainData(ab);
        let pk = 0;
        for (let k = 0; k < ab.length; k += 2) pk = Math.max(pk, Math.abs(ab[k]));
        const y = i * (H / 4);
        ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fillRect(0, y + 1, W, H / 4 - 2);
        ctx.fillStyle = m.def.color;             ctx.fillRect(0, y + 1, clamp(pk, 0, 1) * W, H / 4 - 2);
      });
    };
  }
};
