/* ---------------------------------------------------------------------------
 * 11.10 · VCA — voltage controlled amplifier + panner
 * ---------------------------------------------------------------------------
 * Gain defaults to 0: patch an Envelope into the Gain knob to open it.
 * ------------------------------------------------------------------------- */
DEFS.vca = {
  name: 'VCA', glyph: '△', color: '#2dd4bf', w: 178,
  desc: 'amplifier / panner',

  build(m) {
    const { ac: AC, setAP } = m.ctx;      // engine context: never use globals in modules
    const inn = m.node(AC.createGain());
    const g   = m.node(AC.createGain()); g.gain.value = 0;
    const p   = m.node(AC.createStereoPanner());
    inn.connect(g).connect(p);

    m.addIn({ id:'in',  label:'In',  kind:'sig', node: inn });
    m.addOut({ id:'out', label:'Out', kind:'sig', node: p });

    const ctx = m.viz(28);
    const ana = AC.createAnalyser(); ana.fftSize = 256; p.connect(ana);
    const ab = new Float32Array(256);

    m.knobs([
      { k:'knob', id:'gain', label:'Gain', min:0, max:1.4, def:0, curve:'pow2',
        mod:{ targets:[g.gain], scale:1 }, set: v => setAP(g.gain, v, .01) },
      { k:'knob', id:'pan',  label:'Pan',  min:-1, max:1, def:0, curve:'lin',
        mod:{ targets:[p.pan], scale:1 },  set: v => setAP(p.pan, v, .02) }
    ]);

    m.draw = () => {
      ana.getFloatTimeDomainData(ab);
      let pk = 0;
      for (let i = 0; i < ab.length; i++) pk = Math.max(pk, Math.abs(ab[i]));
      const W = ctx.canvas.W, H = ctx.canvas.H;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = 'rgba(45,212,191,.25)'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = m.def.color;            ctx.fillRect(0, 0, clamp(pk, 0, 1) * W, H);
    };
  }
};
