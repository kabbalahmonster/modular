/* ---------------------------------------------------------------------------
 * 11.4 · CRUSH (bit crusher / decimator / wavefolder)
 * ---------------------------------------------------------------------------
 * Uses the AudioWorklet compiled in SECTION 2 when available (a-rate params =
 * audio-rate modulation of bit depth etc). If not, it falls back to a
 * ScriptProcessorNode and the same six knobs become control-rate automatically,
 * because their definitions simply omit mod.targets in that case.
 * ------------------------------------------------------------------------- */
DEFS.crush = {
  name: 'CRUSH', glyph: '▚', color: '#f472b6', w: 214,
  desc: 'bit crusher / decimator / folder',

  build(m) {
    const { ac: AC, setAP, hasWorklet: HAS_WORKLET } = m.ctx;      // engine context: never use globals in modules
    const inn = m.node(AC.createGain());
    const out = m.node(AC.createGain());

    let node, useW = HAS_WORKLET;

    // mirror of the worklet state, used only by the fallback path
    const st = m.state.cr = { bits:12, down:1, drive:1, fold:0, grit:0, mix:1, ph:[0,0], hold:[0,0] };

    if (useW) {
      try {
        node = new AudioWorkletNode(AC, 'crusher',
          { numberOfInputs:1, numberOfOutputs:1, outputChannelCount:[2] });
      } catch (e) { useW = false; }
    }

    if (!useW) {
      node = AC.createScriptProcessor(512, 2, 2);
      node.onaudioprocess = e => {
        const I = e.inputBuffer, O = e.outputBuffer;
        for (let c = 0; c < O.numberOfChannels; c++) {
          const ic = I.getChannelData(Math.min(c, I.numberOfChannels - 1));
          const oc = O.getChannelData(c);
          for (let i = 0; i < oc.length; i++) {
            let x = ic[i]; const dry = x;
            x = Math.tanh(x * st.drive) * (1 / Math.tanh(Math.max(1, st.drive)));
            if (st.fold > .001) x = Math.sin(x * (1 + st.fold * 6) * Math.PI * .5);
            if (st.grit > .001) x += (Math.random() * 2 - 1) * st.grit * .12;
            const lv = Math.pow(2, Math.max(1, st.bits) - 1);
            x = Math.round(x * lv) / lv;
            st.ph[c] += 1;
            if (st.ph[c] >= st.down) { st.ph[c] -= st.down; st.hold[c] = x; }
            oc[i] = dry * (1 - st.mix) + st.hold[c] * st.mix;
          }
        }
      };
    }

    m.node(node);
    inn.connect(node); node.connect(out);

    const ap = name => (useW ? node.parameters.get(name) : null);

    const ana = AC.createAnalyser(); ana.fftSize = 1024; out.connect(ana);
    const tb = new Float32Array(1024);

    m.addIn({ id:'in',  label:'In',  kind:'sig', node: inn });
    m.addOut({ id:'out', label:'Out', kind:'sig', node: out });

    const ctx = m.viz(52);

    /** one knob definition, wired either to the worklet param or to `st` */
    const mk = (id, label, min, max, def, curve, name, scale, unit) => ({
      k:'knob', id, label, min, max, def, curve, unit,
      mod: useW ? { targets:[ap(name)], scale } : { scale },
      set: v => { if (useW) setAP(ap(name), v, .008); else st[name] = v; }
    });

    m.knobs([
      mk('bits',  'Bits',  1,  16, 8, 'lin', 'bits',  7),
      mk('down',  'Rate',  1,  90, 1, 'exp', 'down',  30),
      mk('drive', 'Drive', .3, 16, 1, 'exp', 'drive', 6)
    ]);
    m.knobs([
      mk('fold', 'Fold', 0, 1, 0, 'lin',  'fold', .5, '%'),
      mk('grit', 'Grit', 0, 1, 0, 'pow2', 'grit', .5, '%'),
      mk('mix',  'Mix',  0, 1, 1, 'lin',  'mix',  .5, '%')
    ]);

    /* ---- visualiser: the transfer curve (staircase) + the live waveform ---- */
    m.draw = () => {
      const W = ctx.canvas.W, H = ctx.canvas.H;
      ctx.clearRect(0, 0, W, H);

      const bits = m.params.bits.effective();
      const lv   = Math.pow(2, Math.max(1, bits) - 1);
      const fo   = m.params.fold.effective();
      const dv   = m.params.drive.effective();

      ctx.strokeStyle = 'rgba(255,255,255,.08)';
      ctx.beginPath();
      ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2);
      ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H);
      ctx.stroke();

      ctx.beginPath();
      for (let i = 0; i <= W; i++) {
        let x = i / W * 2 - 1;
        x = Math.tanh(x * dv) * (1 / Math.tanh(Math.max(1, dv)));
        if (fo > .001) x = Math.sin(x * (1 + fo * 6) * Math.PI * .5);
        x = Math.round(x * lv) / lv;
        const y = H / 2 - x * H * .46;
        i ? ctx.lineTo(i, y) : ctx.moveTo(i, y);
      }
      ctx.strokeStyle = m.def.color; ctx.lineWidth = 1.5;
      ctx.shadowColor = m.def.color; ctx.shadowBlur = 6;
      ctx.stroke(); ctx.shadowBlur = 0;

      ana.getFloatTimeDomainData(tb);
      ctx.beginPath();
      for (let i = 0; i < W; i++) {
        const y = H / 2 - clamp(tb[i * 2], -1, 1) * H * .46;
        i ? ctx.lineTo(i, y) : ctx.moveTo(i, y);
      }
      ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1;
      ctx.stroke();
    };
  }
};
