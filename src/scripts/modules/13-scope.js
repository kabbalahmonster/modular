/* ---------------------------------------------------------------------------
 * 11.12 · SCOPE — oscilloscope / spectrum / XY
 * ---------------------------------------------------------------------------
 * Drawing happens on an offscreen canvas that is only partly cleared each frame;
 * that leftover ink is the "Persist" (phosphor) effect. The visible canvas then
 * draws the grid plus that offscreen image.
 *
 * In A is split into L/R (stereo scope + XY). In B overrides the Y axis in XY.
 * ------------------------------------------------------------------------- */
DEFS.scope = {
  name: 'SCOPE', glyph: '◷', color: '#38bdf8', w: 430,
  desc: 'oscilloscope / spectrum / XY',

  build(m) {
    const { ac: AC } = m.ctx;      // engine context: never use globals in modules
    const inn = m.node(AC.createGain());
    const inB = m.node(AC.createGain());
    const sp  = m.node(AC.createChannelSplitter(2));
    inn.connect(sp);

    const aL = AC.createAnalyser(), aR = AC.createAnalyser(), aB = AC.createAnalyser();
    [aL, aR, aB].forEach(a => { a.fftSize = 4096; a.smoothingTimeConstant = .6; });
    sp.connect(aL, 0); sp.connect(aR, 1); inB.connect(aB);

    m.addIn({ id:'in',   label:'In A', kind:'sig', node: inn });
    m.addIn({ id:'inb',  label:'In B', kind:'sig', node: inB });
    m.addOut({ id:'thru', label:'Thru', kind:'sig', node: inn });

    const ctx = m.viz(210);
    const cnv = ctx.canvas;

    // offscreen buffer for the persistence trail
    const off  = document.createElement('canvas');
    off.width  = cnv.width;
    off.height = cnv.height;
    const octx = off.getContext('2d');
    octx.scale(devicePixelRatio, devicePixelRatio);
    m.onDpr = r => {                                  // keep the trail canvas in step with cnv
      off.width = cnv.width; off.height = cnv.height;
      octx.setTransform(r, 0, 0, r, 0, 0);
    };

    const tl = new Float32Array(4096);   // In A left
    const tr = new Float32Array(4096);   // In A right
    const tb = new Float32Array(4096);   // In B (or right) for XY
    const fq = new Uint8Array(2048);
    const peaks = new Float32Array(256);

    const row = h('div', 'row');
    row.appendChild(m.param({
      k:'select', id:'mode', label:'Mode', opts:['scope','spectrum','xy','stack'], def:'scope', set:()=>{}
    }));
    row.appendChild(m.param({
      k:'select', id:'size', label:'Size', opts:['S','M','L'], def:'M',
      set: v => {
        const hh = { S:130, M:210, L:300 }[v];
        cnv.style.height = hh + 'px';
        cnv.height = hh * devicePixelRatio;
        cnv.H = hh;
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.scale(devicePixelRatio, devicePixelRatio);
        off.height = cnv.height;
        octx.setTransform(1, 0, 0, 1, 0, 0); octx.scale(devicePixelRatio, devicePixelRatio);
        setTimeout(() => { measure(m); wiresDirty = true; }, 20);
      }
    }));
    row.appendChild(m.param({ k:'toggle', id:'freeze', label:'Freeze', def:0, set:()=>{} }));
    m.ctrls.appendChild(row);

    m.knobs([
      { k:'knob', id:'time', label:'Time',    min:.3, max:90, def:12, curve:'exp', unit:'ms', mod:{scale:20}, set:()=>{} },
      { k:'knob', id:'gain', label:'Gain',    min:.1, max:10, def:1,  curve:'exp', mod:{scale:3},  set:()=>{} },
      { k:'knob', id:'trig', label:'Trig',    min:-1, max:1,  def:0,  curve:'lin', mod:{scale:1},  set:()=>{} },
      { k:'knob', id:'glow', label:'Persist', min:0,  max:.97, def:.55, curve:'lin', unit:'%', mod:{scale:.5}, set:()=>{} }
    ]);

    function grid(W, H) {
      ctx.strokeStyle = 'rgba(255,255,255,.055)'; ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < 8; i++) { const x = i / 8 * W; ctx.moveTo(x, 0); ctx.lineTo(x, H); }
      for (let i = 1; i < 4; i++) { const y = i / 4 * H; ctx.moveTo(0, y); ctx.lineTo(W, y); }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.13)';
      ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
    }

    m.draw = () => {
      if (m.params.freeze.value) return;

      const W = cnv.W, H = cnv.H;
      const mode = m.params.mode.value;
      const gn   = m.params.gain.effective();
      const glow = m.params.glow.effective();

      // partial clear = phosphor persistence
      octx.globalCompositeOperation = 'source-over';
      octx.fillStyle = `rgba(4,7,12,${clamp(1 - glow, .06, 1)})`;
      octx.fillRect(0, 0, W, H);
      ctx.clearRect(0, 0, W, H);

      /* --- waveform, triggered on a rising crossing of the Trig level --- */
      const drawScope = (y0, hh) => {
        aL.getFloatTimeDomainData(tl);
        aR.getFloatTimeDomainData(tr);

        const ms = m.params.time.effective();
        const n  = clamp(Math.floor(AC.sampleRate * ms / 1000), 16, 4000);
        const lvl = m.params.trig.effective();

        let s0 = 0;
        for (let i = 1; i < tl.length - n; i++) {
          if (tl[i - 1] <= lvl && tl[i] > lvl) { s0 = i; break; }
        }

        const plot = (arr, col, alpha) => {
          octx.beginPath();
          for (let i = 0; i < n; i++) {
            const x = i / n * W;
            const y = y0 + hh / 2 - clamp(arr[s0 + i] * gn, -1.6, 1.6) * hh * .45;
            i ? octx.lineTo(x, y) : octx.moveTo(x, y);
          }
          octx.strokeStyle = col; octx.lineWidth = 1.6; octx.globalAlpha = alpha;
          octx.shadowColor = col; octx.shadowBlur = 9;
          octx.stroke(); octx.shadowBlur = 0; octx.globalAlpha = 1;
        };

        plot(tl, '#38bdf8', 1);
        // only draw the right channel if it actually differs (saves ink + CPU)
        let diff = false;
        for (let i = 0; i < 200; i += 7) if (Math.abs(tl[i] - tr[i]) > .002) { diff = true; break; }
        if (diff) plot(tr, '#f472b6', .85);
      };

      /* --- log-ish spectrum with peak hold --- */
      const drawSpec = (y0, hh) => {
        aL.getByteFrequencyData(fq);
        const N = 120;
        for (let i = 0; i < N; i++) {
          const f0 = (Math.pow(i / N, 2.1) * 1024) | 0;
          const f1 = Math.max(f0 + 1, (Math.pow((i + 1) / N, 2.1) * 1024) | 0);
          let v = 0;
          for (let k = f0; k < f1; k++) v = Math.max(v, fq[k]);
          v = v / 255 * gn;
          peaks[i] = Math.max(peaks[i] * .94, v);

          const x = i / N * W, bw = W / N - 1.2, bh = clamp(v, 0, 1) * hh * .96;
          const g = octx.createLinearGradient(0, y0 + hh, 0, y0 + hh - bh);
          g.addColorStop(0, 'rgba(56,189,248,.25)');
          g.addColorStop(1, '#7dd3fc');
          octx.fillStyle = g;
          octx.fillRect(x, y0 + hh - bh, bw, bh);
          octx.fillStyle = 'rgba(244,114,182,.9)';
          octx.fillRect(x, y0 + hh - clamp(peaks[i], 0, 1) * hh * .96 - 1.5, bw, 1.5);
        }
      };

      /* --- Lissajous / goniometer --- */
      const drawXY = (y0, hh) => {
        aL.getFloatTimeDomainData(tl);
        const hasB = m.ins[1].conns.length > 0;
        if (hasB) aB.getFloatTimeDomainData(tb);
        else      aR.getFloatTimeDomainData(tb);

        const cx = W / 2, cy = y0 + hh / 2, r0 = Math.min(W, hh) * .45;
        octx.beginPath();
        for (let i = 0; i < 1400; i++) {
          const x = cx + clamp(tl[i] * gn, -1.5, 1.5) * r0;
          const y = cy - clamp(tb[i] * gn, -1.5, 1.5) * r0;
          i ? octx.lineTo(x, y) : octx.moveTo(x, y);
        }
        octx.strokeStyle = '#4ade80'; octx.lineWidth = 1.1;
        octx.shadowColor = '#4ade80'; octx.shadowBlur = 10;
        octx.globalAlpha = .9; octx.stroke();
        octx.shadowBlur = 0; octx.globalAlpha = 1;
      };

      if (mode === 'scope')         drawScope(0, H);
      else if (mode === 'spectrum') drawSpec(0, H);
      else if (mode === 'xy')       drawXY(0, H);
      else { drawScope(0, H / 2); drawSpec(H / 2, H / 2); }      // 'stack'

      grid(W, H);
      ctx.drawImage(off, 0, 0, W, H);

      ctx.fillStyle = 'rgba(255,255,255,.35)';
      ctx.font = '8.5px ui-monospace,monospace';
      ctx.fillText(
        mode === 'spectrum' ? '20Hz — 20kHz (log)'
      : mode === 'xy'       ? 'X: In A   Y: In B/R'
                            : m.params.time.effective().toFixed(1) + ' ms/div',
        6, H - 5);
    };
  }
};
