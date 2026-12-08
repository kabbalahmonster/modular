/* ===========================================================================
 * 11.4b · FX LAB — SMASH · GROWL · SHIFT · STUTTER · PUMP
 * ---------------------------------------------------------------------------
 * Modern bass-music effects. DSP for the first four lives in AudioWorklets
 * (WORKLET_SRC); PUMP is pure native automation. Shared helpers below.
 * Engine rules (README § 15.5) apply: block-constant fast paths, silence
 * early-outs, cancellable look-ahead (STUTTER / PUMP implement cancelAfter),
 * per-instance teardown in m.free, cheap allocation-free draw().
 * ------------------------------------------------------------------------- */

/** Worklet node for an FX module, or null without AudioWorklet (module becomes a bypass). */
function fxNode(m, name) {
  if (!m.ctx.hasWorklet) return null;
  try {
    return new AudioWorkletNode(m.ctx.ac, name, {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
      processorOptions: { meters: !HEADLESS }            // offline copies don't post meters
    });
  } catch (e) { console.warn('[fx] ' + name + ' unavailable', e); return null; }
}
/** Knob bound to a worklet AudioParam — audio-rate modulatable when the worklet exists. */
function fxKnob(node, setAP, d) {
  const ap = node ? node.parameters.get(d.p || d.id) : null;
  return { k: 'knob', curve: 'lin', ...d,
           mod: ap ? { targets: [ap], scale: d.scale } : undefined,
           set: v => { if (ap) setAP(ap, v, .01); } };
}
/** Jump a (discrete) AudioParam to v immediately. */
function fxSetNow(m, ap, v) {
  if (!ap) return;
  try { ap.cancelScheduledValues(0); ap.setValueAtTime(v, m.ctx.now()); } catch (e) { ap.value = v; }
}

/** Small drawing kit shared by the FX visuals (neon look without costly shadowBlur on long paths). */
const FXV = {
  rgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  },
  /** two-pass stroke of the current path: soft wide halo + crisp core */
  glow(ctx, col, w = 1.6, halo = .22) {
    ctx.strokeStyle = col;
    ctx.globalAlpha = halo; ctx.lineWidth = w * 4.5; ctx.stroke();
    ctx.globalAlpha = 1;    ctx.lineWidth = w;       ctx.stroke();
  },
  grid(ctx, W, H, nx = 8, ny = 4) {
    ctx.strokeStyle = 'rgba(255,255,255,.045)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < nx; i++) { const x = Math.round(i / nx * W) + .5; ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let i = 1; i < ny; i++) { const y = Math.round(i / ny * H) + .5; ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
  },
  label(ctx, txt, x, y, col = 'rgba(255,255,255,.45)', size = 7.5, align = 'left') {
    ctx.font = `${size}px ui-monospace,Menlo,monospace`; ctx.fillStyle = col; ctx.textAlign = align;
    ctx.fillText(txt, x, y); ctx.textAlign = 'left';
  },
  /** shown when the browser has no AudioWorklet */
  noWorklet(ctx, W, H) {
    ctx.clearRect(0, 0, W, H);
    FXV.label(ctx, 'needs AudioWorklet — bypassed', W / 2, H / 2 + 3, 'rgba(255,255,255,.5)', 8.5, 'center');
  },
  roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
};


/* ---------------------------------------------------------------------------
 * SMASH — OTT-style 3-band upward/downward compressor
 * ------------------------------------------------------------------------- */
DEFS.smash = {
  name: 'SMASH', glyph: '▥', color: '#ff3355', w: 262,
  desc: '3-band upward + downward compressor (OTT-style): loud, dense, in-your-face',
  build(m) {
    const { ac: AC, setAP } = m.ctx;
    const inn = m.node(AC.createGain()), out = m.node(AC.createGain());
    const node = fxNode(m, 'smash');
    if (node) { m.node(node); inn.connect(node).connect(out); } else inn.connect(out);
    m.addIn({ id: 'in', label: 'In', kind: 'sig', node: inn });
    m.addOut({ id: 'out', label: 'Out', kind: 'sig', node: out });

    const ctx = m.viz(92);
    /* meters from the worklet: [lvl L/M/H dB, gain L/M/H dB, out peak] */
    const raw = new Float32Array([-90, -90, -90, 0, 0, 0, 0]), shown = new Float32Array([-90, -90, -90, 0, 0, 0, 0]);
    if (node) node.port.onmessage = e => raw.set(e.data);
    m.free = () => { if (node) node.port.onmessage = null; };

    const dB = v => (v > 0 ? '+' : '') + v.toFixed(1) + 'dB';
    m.knobs([
      fxKnob(node, setAP, { id: 'depth', label: 'Depth', min: 0, max: 1, def: .6, unit: '%', scale: .5 }),
      fxKnob(node, setAP, { id: 'time', label: 'Time', min: 0, max: 1, def: .5, scale: .5,
                            fmt: v => Math.pow(10, (v - .5) * 2).toFixed(v < .5 ? 2 : 1) + '×' }),
      fxKnob(node, setAP, { id: 'up', label: 'Up', min: 0, max: 1, def: .5, unit: '%', scale: .5 }),
      fxKnob(node, setAP, { id: 'down', label: 'Down', min: 0, max: 1, def: .7, unit: '%', scale: .5 })
    ]);
    m.knobs([
      fxKnob(node, setAP, { id: 'lo', label: 'Low', min: -24, max: 24, def: 0, fmt: dB, scale: 12 }),
      fxKnob(node, setAP, { id: 'mid', label: 'Mid', min: -24, max: 24, def: 0, fmt: dB, scale: 12 }),
      fxKnob(node, setAP, { id: 'hi', label: 'High', min: -24, max: 24, def: 0, fmt: dB, scale: 12 }),
      fxKnob(node, setAP, { id: 'out', label: 'Out', min: -24, max: 12, def: 0, fmt: dB, scale: 12 })
    ]);

    const T_DOWN = [-35, -30, -33], T_UP = [-41, -42, -41], NAMES = ['LOW', 'MID', 'HIGH'];
    const UP = '#38f9ff';
    m.draw = () => {
      const W = ctx.canvas.W, H = ctx.canvas.H;
      if (!node) return FXV.noWorklet(ctx, W, H);
      for (let i = 0; i < 7; i++) shown[i] += (raw[i] - shown[i]) * (i === 6 ? .5 : .35);
      ctx.clearRect(0, 0, W, H);
      const top = 12, bot = H - 12, y = db => bot - clamp((db + 60) / 60, 0, 1) * (bot - top);
      const cw = (W - 26) / 3;
      for (let b = 0; b < 3; b++) {
        const x = b * cw + 3, w = cw - 6;
        ctx.fillStyle = 'rgba(255,255,255,.035)';
        FXV.roundRect(ctx, x, top, w, bot - top, 4); ctx.fill();
        /* thresholds: downward (red) and upward (cyan) */
        ctx.setLineDash([2, 3]); ctx.lineWidth = 1;
        ctx.strokeStyle = FXV.rgba(m.def.color, .55);
        ctx.beginPath(); ctx.moveTo(x, y(T_DOWN[b]) + .5); ctx.lineTo(x + w, y(T_DOWN[b]) + .5); ctx.stroke();
        ctx.strokeStyle = FXV.rgba(UP, .5);
        ctx.beginPath(); ctx.moveTo(x, y(T_UP[b]) + .5); ctx.lineTo(x + w, y(T_UP[b]) + .5); ctx.stroke();
        ctx.setLineDash([]);
        /* input level */
        const lv = shown[b], gr = shown[3 + b], yl = y(lv);
        const grd = ctx.createLinearGradient(0, bot, 0, top);
        grd.addColorStop(0, 'rgba(255,255,255,.06)'); grd.addColorStop(1, 'rgba(255,255,255,.28)');
        ctx.fillStyle = grd; ctx.fillRect(x + w * .18, yl, w * .64, bot - yl);
        /* gain: squash (red, downwards) or lift (cyan, upwards) */
        const ya = y(lv + gr), col = gr < 0 ? m.def.color : UP;
        if (Math.abs(gr) > .3) {
          ctx.fillStyle = FXV.rgba(col, .55);
          ctx.fillRect(x + w * .18, Math.min(yl, ya), w * .64, Math.abs(ya - yl));
          ctx.fillStyle = col;                                         // arrow head
          ctx.beginPath();
          const cx = x + w / 2, d = gr < 0 ? 1 : -1;
          ctx.moveTo(cx - 5, ya - d * 5); ctx.lineTo(cx + 5, ya - d * 5); ctx.lineTo(cx, ya); ctx.closePath(); ctx.fill();
        }
        ctx.fillStyle = '#fff'; ctx.fillRect(x + w * .12, Math.min(yl, ya) - 1, w * .76, 2);
        FXV.label(ctx, (gr > 0 ? '+' : '') + gr.toFixed(1), x + w / 2, 9, Math.abs(gr) > .3 ? col : 'rgba(255,255,255,.35)', 8, 'center');
        FXV.label(ctx, NAMES[b], x + w / 2, H - 3, 'rgba(255,255,255,.45)', 7, 'center');
      }
      /* output meter */
      const ox = W - 17, pk = clamp(shown[6], 0, 1.2);
      ctx.fillStyle = 'rgba(255,255,255,.05)'; FXV.roundRect(ctx, ox, top, 12, bot - top, 3); ctx.fill();
      const oy = bot - Math.sqrt(pk / 1.2) * (bot - top);
      const og = ctx.createLinearGradient(0, bot, 0, top);
      og.addColorStop(0, FXV.rgba(m.def.color, .35)); og.addColorStop(1, m.def.color);
      ctx.fillStyle = og; ctx.fillRect(ox + 2, oy, 8, bot - oy);
      FXV.label(ctx, 'OUT', ox + 6, H - 3, 'rgba(255,255,255,.45)', 6.5, 'center');
    };
  }
};


/* ---------------------------------------------------------------------------
 * GROWL — vowel / formant filter with drive and grit (the "yoi" machine)
 * ------------------------------------------------------------------------- */
const GROWL_V = {                      // must match GrowlProc: U O A E I
  names: ['U', 'O', 'A', 'E', 'I'],
  F: [[350, 600, 2400], [400, 750, 2400], [600, 1040, 2250], [400, 1620, 2400], [250, 1750, 2600]],
  B: [[40, 80, 100], [40, 80, 100], [60, 70, 110], [40, 80, 100], [60, 90, 100]],
  G: [[0, -14, -26], [0, -8, -18], [0, -4, -8], [-2, 0, -6], [-6, 0, -3]],
  /* mouth shape per vowel: [openness, width] */
  mouth: [[.28, .2], [.7, .38], [1, .72], [.42, 1], [.16, .95]]
};
DEFS.growl = {
  name: 'GROWL', glyph: '◉', color: '#a6ff00', w: 262,
  desc: 'talking formant filter: morph U·O·A·E·I with drive and grit — patch an LFO into Morph',
  build(m) {
    const { ac: AC, setAP } = m.ctx;
    const inn = m.node(AC.createGain()), out = m.node(AC.createGain());
    const node = fxNode(m, 'growl');
    if (node) { m.node(node); inn.connect(node).connect(out); } else inn.connect(out);
    m.addIn({ id: 'in', label: 'In', kind: 'sig', node: inn });
    m.addOut({ id: 'out', label: 'Out', kind: 'sig', node: out });
    const ana = AC.createAnalyser(); ana.fftSize = 256; out.connect(ana);
    const ab = new Float32Array(256);

    const ctx = m.viz(96);
    const st = (s => s >= 0 ? '+' + s.toFixed(0) + 'st' : s.toFixed(0) + 'st');
    m.knobs([
      fxKnob(node, setAP, { id: 'morph', label: 'Morph', min: 0, max: 1, def: .5, scale: .5,
                            fmt: v => GROWL_V.names[Math.round(clamp(v, 0, 1) * 4)] + ' ' + (v * 100).toFixed(0) }),
      fxKnob(node, setAP, { id: 'shift', label: 'Formant', min: -24, max: 24, def: 0, scale: 12, fmt: st }),
      fxKnob(node, setAP, { id: 'reso', label: 'Reso', min: .3, max: 6, def: 1.5, curve: 'pow2', scale: 2 }),
      fxKnob(node, setAP, { id: 'drive', label: 'Drive', min: 1, max: 40, def: 4, curve: 'exp', scale: 10 })
    ]);
    const r2 = m.knobs([
      fxKnob(node, setAP, { id: 'grit', label: 'Grit', min: 0, max: 1, def: .3, unit: '%', scale: .5 }),
      fxKnob(node, setAP, { id: 'mix', label: 'Mix', min: 0, max: 1, def: 1, unit: '%', scale: .5, rnd: [.6, 1] })
    ]);
    /* vowel quick-set buttons (share the second knob row) */
    const vr = h('div', 'fxgrid'); vr.style.gridTemplateColumns = 'repeat(5,1fr)';
    GROWL_V.names.forEach((nm, i) => {
      const b = h('button', 'tg', nm);
      b.title = 'morph to "' + nm + '"';
      b.addEventListener('pointerdown', e => e.stopPropagation());
      b.onclick = () => { const p = m.params.morph, before = p.value; p.setValue(i / 4); recParam(p, before, { merge: false }); };
      vr.appendChild(b);
    });
    r2.appendChild(vr);
    const vbtn = [...vr.children];

    /* response of one normalised bandpass at frequency f */
    const bp = (f, f0, Q) => 1 / Math.sqrt(1 + Q * Q * Math.pow(f / f0 - f0 / f, 2));
    const NF = 64, freqs = Array.from({ length: NF }, (_, i) => 60 * Math.pow(80, i / (NF - 1)));   // 60 Hz .. 4.8 kHz
    const resp = new Float32Array(NF), fm = new Float64Array(9);
    let jaw = 0;
    m.draw = () => {
      const W = ctx.canvas.W, H = ctx.canvas.H;
      if (!node) return FXV.noWorklet(ctx, W, H);
      ctx.clearRect(0, 0, W, H);
      const mo = clamp(m.params.morph.effective(), 0, 1), q = Math.min(3.9999, mo * 4), i0 = q | 0, fr = q - i0;
      const mul = Math.pow(2, m.params.shift.effective() / 12), reso = m.params.reso.effective();
      /* live level opens the jaw a little: the lips "sing" with the audio */
      ana.getFloatTimeDomainData(ab);
      let pk = 0; for (let i = 0; i < ab.length; i += 4) pk = Math.max(pk, Math.abs(ab[i]));
      jaw += (Math.min(1, pk * 1.6) - jaw) * .3;

      /* ---- formant response (right) ---- */
      const x0 = Math.round(W * .42), cw = W - x0 - 4, top = 6, bot = H - 20;
      for (let k = 0; k < 3; k++) {                                   // 3 formants, once per frame
        const f0 = Math.exp(Math.log(GROWL_V.F[i0][k]) + (Math.log(GROWL_V.F[i0 + 1][k]) - Math.log(GROWL_V.F[i0][k])) * fr) * mul;
        fm[k * 3] = f0;
        fm[k * 3 + 1] = Math.max(.5, f0 / lerp(GROWL_V.B[i0][k], GROWL_V.B[i0 + 1][k], fr) * .35 * reso);
        fm[k * 3 + 2] = Math.pow(10, lerp(GROWL_V.G[i0][k], GROWL_V.G[i0 + 1][k], fr) / 20);
      }
      let mx = 1e-6;
      for (let i = 0; i < NF; i++) {
        const s = bp(freqs[i], fm[0], fm[1]) * fm[2] + bp(freqs[i], fm[3], fm[4]) * fm[5] + bp(freqs[i], fm[6], fm[7]) * fm[8];
        resp[i] = s; if (s > mx) mx = s;
      }
      ctx.beginPath();
      for (let i = 0; i < NF; i++) {
        const x = x0 + i / (NF - 1) * cw, y = bot - Math.pow(resp[i] / mx, .6) * (bot - top);
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.lineTo(x0 + cw, bot); ctx.lineTo(x0, bot); ctx.closePath();
      const g = ctx.createLinearGradient(0, top, 0, bot);
      g.addColorStop(0, FXV.rgba(m.def.color, .38)); g.addColorStop(1, FXV.rgba(m.def.color, .02));
      ctx.fillStyle = g; ctx.fill();
      ctx.beginPath();
      for (let i = 0; i < NF; i++) {
        const x = x0 + i / (NF - 1) * cw, y = bot - Math.pow(resp[i] / mx, .6) * (bot - top);
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      FXV.glow(ctx, m.def.color, 1.4);
      const near = Math.round(mo * 4);
      vbtn.forEach((b, i) => b.classList.toggle('on', i === near));
      /* vowel strip */
      GROWL_V.names.forEach((nm, i) => {
        const d = Math.abs(mo * 4 - i), on = Math.max(0, 1 - d);
        const x = x0 + 8 + i * (cw - 16) / 4;
        FXV.label(ctx, nm, x, H - 5, on > .05 ? FXV.rgba(m.def.color, .35 + on * .65) : 'rgba(255,255,255,.22)',
                  8 + on * 5, 'center');
      });

      /* ---- neon lips (left) ---- */
      const A = GROWL_V.mouth[i0], B = GROWL_V.mouth[i0 + 1];
      const open = lerp(A[0], B[0], fr) * (.8 + jaw * .45), wide = lerp(A[1], B[1], fr);
      const cx = x0 / 2, cy = H / 2 - 2, sc = Math.min(1, x0 / 96), mw = (30 + wide * 46) * sc, mh = (5 + open * 30) * Math.min(1, sc * 1.1);
      const lipT = 5 + (1 - wide) * 2, round = 1 - wide;                // round vowels pucker
      /* outer lips */
      ctx.beginPath();
      ctx.moveTo(cx - mw / 2, cy);
      ctx.bezierCurveTo(cx - mw * .36, cy - mh * .55 - lipT - round * 6, cx - mw * .14, cy - mh * .62 - lipT - 3, cx, cy - mh * .48 - lipT);
      ctx.bezierCurveTo(cx + mw * .14, cy - mh * .62 - lipT - 3, cx + mw * .36, cy - mh * .55 - lipT - round * 6, cx + mw / 2, cy);
      ctx.bezierCurveTo(cx + mw * .34, cy + mh * .72 + lipT + round * 6, cx - mw * .34, cy + mh * .72 + lipT + round * 6, cx - mw / 2, cy);
      ctx.closePath();
      const lg = ctx.createLinearGradient(0, cy - mh, 0, cy + mh);
      lg.addColorStop(0, FXV.rgba(m.def.color, .45)); lg.addColorStop(1, FXV.rgba(m.def.color, .18));
      ctx.fillStyle = lg; ctx.fill();
      FXV.glow(ctx, m.def.color, 1.5, .28);
      /* mouth opening */
      const iw = mw * (.78 - round * .2), ih = mh * .82;
      ctx.beginPath();
      ctx.moveTo(cx - iw / 2, cy);
      ctx.bezierCurveTo(cx - iw * .3, cy - ih * .62, cx + iw * .3, cy - ih * .62, cx + iw / 2, cy);
      ctx.bezierCurveTo(cx + iw * .3, cy + ih * .75, cx - iw * .3, cy + ih * .75, cx - iw / 2, cy);
      ctx.closePath();
      ctx.fillStyle = '#04060a'; ctx.fill();
      ctx.save(); ctx.clip();
      if (wide > .55) {                                                 // teeth show on E / I
        ctx.fillStyle = 'rgba(235,245,255,.85)';
        ctx.fillRect(cx - iw * .42, cy - ih * .62, iw * .84, ih * .32 + 1);
        ctx.strokeStyle = 'rgba(4,6,10,.6)'; ctx.lineWidth = 1; ctx.beginPath();
        for (let t = -3; t <= 3; t++) { const tx = cx + t * iw * .11; ctx.moveTo(tx, cy - ih * .62); ctx.lineTo(tx, cy - ih * .3); }
        ctx.stroke();
      }
      if (open > .5) {                                                  // tongue on O / A
        ctx.fillStyle = FXV.rgba('#ff5c8a', .55);
        ctx.beginPath(); ctx.ellipse(cx, cy + ih * .55, iw * .3, ih * .28, 0, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    };
  }
};


/* ---------------------------------------------------------------------------
 * SHIFT — frequency shifter with feedback spirals (+ ring mod)
 * ------------------------------------------------------------------------- */
DEFS.shift = {
  name: 'SHIFT', glyph: '⟲', color: '#b44dff', w: 250,
  desc: 'Bode frequency shifter + feedback delay: barber-pole spirals, lasers, ring mod',
  build(m) {
    const { ac: AC, setAP, beatSec } = m.ctx;
    const inn = m.node(AC.createGain()), out = m.node(AC.createGain());
    const node = fxNode(m, 'shifter');
    if (node) { m.node(node); inn.connect(node).connect(out); } else inn.connect(out);
    m.addIn({ id: 'in', label: 'In', kind: 'sig', node: inn });
    m.addOut({ id: 'out', label: 'Out', kind: 'sig', node: out });
    const ap = n => (node ? node.parameters.get(n) : null);

    const ctx = m.viz(84);
    const hzOf = v => 2500 * v * v * v;
    const fmtHz = v => { const hz = hzOf(v); const a = Math.abs(hz);
      return (hz >= 0 ? '+' : '−') + (a >= 100 ? a.toFixed(0) : a >= 10 ? a.toFixed(1) : a.toFixed(2)) + 'Hz'; };

    let sync = '1/16', freeMs = 90;
    const setDelay = () => {
      const ms = sync === 'free' ? freeMs : clamp(DIVS[sync] * beatSec() * 1000, 1, 1000);
      if (ap('delay')) setAP(ap('delay'), ms, .03);
    };
    m.setT = setDelay;

    const row = h('div', 'row');
    row.appendChild(m.param({ k: 'select', id: 'mode', label: 'Mode', opts: ['up', 'down', 'wide', 'ring'], def: 'up',
      set: v => fxSetNow(m, ap('mode'), ['up', 'down', 'wide', 'ring'].indexOf(v)) }));
    row.appendChild(m.param({ k: 'select', id: 'sync', label: 'Sync', opts: ['free', '1/4', '1/8', '1/8T', '1/16', '1/16T', '1/32'], def: '1/16',
      set: v => { sync = v; setDelay(); } }));
    m.ctrls.appendChild(row);
    m.knobs([
      fxKnob(node, setAP, { id: 'shift', label: 'Shift', min: -1, max: 1, def: .3, scale: .5, fmt: fmtHz }),
      fxKnob(node, setAP, { id: 'fb', label: 'Feedback', min: 0, max: .97, def: .5, unit: '%', scale: .4, rnd: [0, .8] }),
      { k: 'knob', id: 'time', label: 'Time', min: 1, max: 1000, def: 90, curve: 'exp', unit: 'ms',
        fmt: v => v.toFixed(v < 10 ? 1 : 0) + 'ms', mod: { scale: 200 },
        set: v => { freeMs = v; if (sync === 'free') setDelay(); } },
      fxKnob(node, setAP, { id: 'mix', label: 'Mix', min: 0, max: 1, def: .7, unit: '%', scale: .5 })
    ]);

    let th = 0, stripe = 0, lastT = 0;
    const trail = 16;
    m.draw = t => {
      const W = ctx.canvas.W, H = ctx.canvas.H;
      if (!node) return FXV.noWorklet(ctx, W, H);
      const dt = lastT ? Math.min(.1, (t - lastT) / 1000) : 0; lastT = t;
      const sv = clamp(m.params.shift.effective(), -1, 1), hz = hzOf(sv), sgn = hz < 0 ? -1 : 1;
      const fb = m.params.fb.effective(), mode = m.params.mode.value, col = m.def.color;
      /* visual rotation speed: log-scaled so 0.5 Hz and 2 kHz both read well */
      const rps = mode === 'ring' ? 0 : sgn * Math.min(2.5, Math.log2(1 + Math.abs(hz)) * .22);
      th += rps * dt * Math.PI * 2;
      stripe += (mode === 'ring' ? 0 : rps) * dt * 60;
      ctx.clearRect(0, 0, W, H);

      /* ---- barber pole (right) ---- */
      const bx = 90, bw = W - bx - 4, by = 6, bh = H - 20;
      ctx.save();
      FXV.roundRect(ctx, bx, by, bw, bh, 6); ctx.clip();
      ctx.fillStyle = 'rgba(255,255,255,.03)'; ctx.fillRect(bx, by, bw, bh);
      const sp = 18, off = ((stripe % sp) + sp) % sp;
      for (let x = bx - bh - sp + off; x < bx + bw + sp; x += sp) {
        ctx.beginPath(); ctx.moveTo(x, by + bh); ctx.lineTo(x + bh, by); ctx.lineTo(x + bh + sp * .45, by); ctx.lineTo(x + sp * .45, by + bh); ctx.closePath();
        ctx.fillStyle = FXV.rgba(col, .10 + fb * .22); ctx.fill();
      }
      if (mode === 'ring') {                                        // ring mod: pulsing bands instead
        const pulse = .5 + .5 * Math.sin(t / 1000 * Math.PI * 2 * Math.min(8, Math.abs(hz) / 50 + .5));
        ctx.fillStyle = FXV.rgba(col, .08 + pulse * .18); ctx.fillRect(bx, by, bw, bh);
      }
      ctx.restore();
      FXV.label(ctx, fmtHz(sv), bx + bw / 2, by + bh / 2 + 5, '#fff', 13, 'center');
      FXV.label(ctx, mode.toUpperCase() + ' · FB ' + Math.round(fb * 100) + ' · ' + (sync === 'free' ? Math.round(freeMs) + 'ms' : sync),
                W / 2, H - 4, 'rgba(255,255,255,.45)', 7, 'center');

      /* ---- phasor with feedback spiral (left) ---- */
      const cx = 44, cy = H / 2, R = 34;
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,.08)'; ctx.lineWidth = 1; ctx.stroke();
      const rings = 1 + Math.round(fb * 7);
      for (let k = 0; k < rings; k++) {
        const rr = R * (1 - k * .11), a0 = th - k * .55 * sgn, alpha = Math.pow(Math.max(fb, .35), k);
        for (let j = 0; j < trail; j++) {                              // comet tail
          const a = a0 - j * .085 * sgn * (rps === 0 ? 0 : 1);
          ctx.fillStyle = FXV.rgba(col, alpha * (1 - j / trail) * .9);
          ctx.beginPath(); ctx.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, (k ? 1.8 : 2.8) * (1 - j / trail * .6), 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.beginPath(); ctx.arc(cx + Math.cos(th) * R, cy + Math.sin(th) * R, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = '#fff'; ctx.fill();
      ctx.beginPath(); ctx.arc(cx, cy, 3, 0, Math.PI * 2); ctx.fillStyle = FXV.rgba(col, .8); ctx.fill();
    };
  }
};


/* ---------------------------------------------------------------------------
 * STUTTER — tempo-synced beat repeat · reverse · roll · pitch dive · tape stop
 * ------------------------------------------------------------------------- */
DEFS.stutter = {
  name: 'STUTTER', glyph: '≋', color: '#00ffb3', w: 300,
  desc: 'beat repeat / reverse / roll / pitch dive / tape stop — hold the pad, gate it, or let it glitch on its own',
  build(m) {
    const { ac: AC, now, setAP, beatSec, transport: T } = m.ctx;
    const inn = m.node(AC.createGain()), out = m.node(AC.createGain());
    const node = fxNode(m, 'stutter');
    if (node) { m.node(node); inn.connect(node).connect(out); } else inn.connect(out);
    const ap = n => (node ? node.parameters.get(n) : null), gateP = ap('gate');
    const ana = AC.createAnalyser(); ana.fftSize = 512; out.connect(ana);
    const ab = new Float32Array(512), hist = new Float32Array(96); let hp = 0;

    /* worklet state → visuals: [on, repeat k, pos 0..1, seg/base, tape speed, amp] */
    const stt = new Float32Array(6);
    if (node) node.port.onmessage = e => stt.set(e.data);
    m.free = () => { if (node) node.port.onmessage = null; };

    /* ---- gate scheduling (sample-accurate AudioParam automation) ---- */
    const SR = AC.sampleRate;
    const gateOn  = t => { if (!gateP) return; gateP.setValueAtTime(0, t); gateP.setValueAtTime(1, t + 2 / SR); };  // re-arm = fresh slice
    const gateOff = t => { if (gateP) gateP.setValueAtTime(0, t); };
    m.addIn({ id: 'in', label: 'In', kind: 'sig', node: inn });
    m.addIn({ id: 'gate', label: 'Gate', kind: 'trig',
              onTrig: (t, v, dur) => { gateOn(t); if (dur != null) gateOff(t + dur); },
              onRel: t => gateOff(t) });
    m.engage = (t, dur) => { gateOn(t); gateOff(t + dur); };           // song fills
    m.addOut({ id: 'out', label: 'Out', kind: 'sig', node: out });

    const ctx = m.viz(88);
    const MODES = ['repeat', 'reverse', 'roll', 'pitch', 'tape stop'];
    const setLen = () => { const p = ap('len'); if (p) setAP(p, clamp(DIVS[m.params.div.value] * beatSec(), .005, 4), .005); };
    m.setT = setLen;
    const row = h('div', 'row');
    row.appendChild(m.param({ k: 'select', id: 'div', label: 'Slice', opts: ['1/2', '1/4', '1/8', '1/8T', '1/16', '1/16T', '1/32'], def: '1/16',
      set: () => setLen() }));
    row.appendChild(m.param({ k: 'select', id: 'mode', label: 'Mode', opts: MODES, def: 'repeat',
      set: v => fxSetNow(m, ap('mode'), MODES.indexOf(v)) }));
    m.ctrls.appendChild(row);
    const SPANS = [.25, .5, 1, 2, 4];
    m.knobs([
      fxKnob(node, setAP, { id: 'pitch', label: 'Pitch', min: -12, max: 12, def: 0, step: 1, scale: 12,
                            fmt: v => (v > 0 ? '+' : '') + v.toFixed(0) + 'st' }),
      fxKnob(node, setAP, { id: 'decay', label: 'Decay', min: 0, max: 1, def: 0, unit: '%', scale: .5, rnd: [0, .5] }),
      { k: 'knob', id: 'chance', label: 'Chance', min: 0, max: 1, def: 0, unit: '%', mod: { scale: .5 }, set: () => {} },
      { k: 'knob', id: 'span', label: 'Span', min: 0, max: 4, def: 1, step: 1, nornd: 1, mod: { scale: 2 },
        fmt: v => ['1/16', '1/8', '1/4', '1/2', '1 bar'][Math.round(v)], set: () => {} },
      fxKnob(node, setAP, { id: 'mix', label: 'Mix', min: 0, max: 1, def: 1, unit: '%', scale: .5, rnd: [.7, 1] })
    ]);

    /* ---- HOLD pad: press = engage now, release = back to live ---- */
    const pad = h('button', 'pad', 'hold to stutter');
    let held = false;
    const padUp = () => { if (!held) return; held = false; gateOff(now() + .003); };
    pad.addEventListener('pointerdown', e => {
      e.stopPropagation(); AC.resume();
      pad.setPointerCapture(e.pointerId); held = true; gateOn(now() + .003);
    });
    pad.addEventListener('pointerup', padUp);
    pad.addEventListener('pointercancel', padUp);
    m.ctrls.appendChild(pad);

    /* ---- AUTO: on each beat, with probability Chance, stutter for Span ---- */
    let nextBeat = null;
    m.locate = beat => { nextBeat = Math.ceil(beat - 1e-6); };
    m.cancelAfter = t => {                                         // stop/seek: withdraw future stutters
      if (!gateP) return;
      gateP.cancelScheduledValues(t); gateP.setValueAtTime(held ? 1 : 0, t);
      nextBeat = null;
    };
    m.sched = (t, ahead) => {
      const ch = m.params.chance.effective();
      if (!T.playing || ch <= 0 || !gateP) { nextBeat = null; return; }
      if (nextBeat == null) nextBeat = Math.ceil(T.beatAt(t) - 1e-6);
      const span = SPANS[clamp(Math.round(m.params.span.effective()), 0, 4)];
      let guard = 0;
      while (T.timeAt(nextBeat) < ahead && guard++ < 64) {
        const tb = T.timeAt(nextBeat);
        if (tb >= t - .005 && Math.random() < ch && !held) {
          gateOn(tb); gateOff(T.timeAt(nextBeat + span));
          nextBeat += Math.max(1, span);
        } else nextBeat += 1;
      }
    };

    m.draw = t => {
      const W = ctx.canvas.W, H = ctx.canvas.H, col = m.def.color;
      if (!node) return FXV.noWorklet(ctx, W, H);
      ana.getFloatTimeDomainData(ab);
      let pk = 0; for (let i = 0; i < ab.length; i += 2) pk = Math.max(pk, Math.abs(ab[i]));
      hist[hp] = pk; hp = (hp + 1) % hist.length;
      ctx.clearRect(0, 0, W, H);
      const on = stt[0] > .5, mode = m.params.mode.value;
      pad.classList.toggle('hit', on);
      /* slice grid: one cell per slice in a bar, transport position lit, captured slice glowing */
      const sl = DIVS[m.params.div.value], cells = Math.max(1, Math.round(4 / sl));
      const bp = T.playing ? ((T.beatAt() % 4) + 4) % 4 : -1, cur = bp < 0 ? -1 : Math.floor(bp / sl);
      if (on && !wasOn) capCell = cur;
      wasOn = on;
      const gw = (W - 8) / cells;
      for (let c = 0; c < cells; c++) {
        const lit = c === cur, cap = on && c === capCell;
        ctx.fillStyle = cap ? col : lit ? FXV.rgba(col, .55) : (c * sl) % 1 === 0 ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.07)';
        ctx.fillRect(4 + c * gw + .5, 2, Math.max(1, gw - 1.5), 4);
      }
      /* scrolling level history */
      const n = hist.length, bw = W / n;
      ctx.fillStyle = col;
      for (let i = 0; i < n; i++) {
        const v = Math.pow(hist[(hp + i) % n], .6) * (H - 22), x = i * bw;
        ctx.globalAlpha = (on ? .22 : .12) + .4 * (i / n);
        ctx.fillRect(x, (H - 14) / 2 - v / 2, Math.max(1, bw - 1), Math.max(1, v));
      }
      ctx.globalAlpha = 1;
      if (on) {
        const k = stt[1] | 0, pos = stt[2];
        if (mode === 'tape stop') {                               // slowing reel
          const tv = stt[4], cx = W / 2, cy = (H - 14) / 2, r = 22;
          reel += tv * .35;
          ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(4,7,12,.75)'; ctx.fill(); FXV.glow(ctx, col, 1.6);
          for (let s = 0; s < 3; s++) {
            const a = reel + s * Math.PI * 2 / 3;
            ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * 5, cy + Math.sin(a) * 5); ctx.lineTo(cx + Math.cos(a) * (r - 4), cy + Math.sin(a) * (r - 4));
            ctx.strokeStyle = col; ctx.lineWidth = 2.2; ctx.stroke();
          }
          FXV.label(ctx, tv > .001 ? 'TAPE STOP · speed ' + Math.round(tv * 100) + '%' : 'TAPE STOPPED', W / 2, H - 3, col, 8.5, 'center');
        } else {                                                  // repeat blocks (rolls shrink)
          const blocks = 12, y = 6, hh = H - 26;
          let x = 4;
          for (let b = 0; b < blocks && x < W - 4; b++) {
            const ratio = mode === 'roll' ? Math.max(1 / 16, 1 / Math.pow(2, Math.floor((b) / 2))) : 1;
            const w = Math.max(5, (W - 8) / 6 * ratio) - 2;
            const cur = b === Math.min(k, blocks - 1), past = b < k;
            ctx.fillStyle = cur ? FXV.rgba(col, .45) : past ? FXV.rgba(col, .16) : 'rgba(255,255,255,.04)';
            FXV.roundRect(ctx, x, y, w, hh, 3); ctx.fill();
            if (cur) {
              ctx.fillStyle = col;
              const px = mode === 'reverse' && k > 0 ? x + w * (1 - pos) : x + w * pos;
              ctx.fillRect(px - 1, y, 2, hh);
            }
            x += w + 2;
          }
          const lab = mode === 'roll' ? 'ROLL 1/' + Math.min(128, Math.pow(2, Math.round(Math.log2(4 / Math.max(1e-4, DIVS[m.params.div.value] * stt[3])))))
                    : mode === 'pitch' ? 'PITCH ' + (m.params.pitch.value * k > 0 ? '+' : '') + (m.params.pitch.value * k).toFixed(0) + 'st'
                    : mode.toUpperCase() + ' ×' + (k + 1);
          FXV.label(ctx, lab, W / 2, H - 3, col, 9, 'center');
        }
      } else {
        const ch = m.params.chance.effective();
        FXV.label(ctx, mode.toUpperCase() + ' · ' + m.params.div.value +
                  (ch > 0 ? ' · AUTO ' + Math.round(ch * 100) + '%' : ' · ready'),
                  W / 2, H - 3, 'rgba(255,255,255,.45)', 7.5, 'center');
      }
    };
    let reel = 0, wasOn = false, capCell = -1;
    setLen();
  }
};


/* ---------------------------------------------------------------------------
 * PUMP — drawable sidechain / volume shaper (native automation)
 * ---------------------------------------------------------------------------
 * The curve (32 points, 1 = full volume) is scheduled as linear ramps on a
 * GainNode, aligned to the transport grid — or restarted by every event on
 * the Trig input (e.g. the kick's SEQ gate) when that is patched. The same
 * curve drives the Env output (duck amount 0..Depth) to sidechain anything.
 * ------------------------------------------------------------------------- */
const PUMP_N = 32;
const PUMP_SHAPES = {
  duck:   x => 1 - Math.exp(-x / .1),
  smooth: x => .5 - .5 * Math.cos(2 * Math.PI * x),
  hard:   x => (x < .3 ? 0 : 1),
  gate:   x => (Math.floor(x * 8) % 2 === 0 ? 1 : 0),
  saw:    x => x,
  swell:  x => Math.pow(x, 2.5)
};
const pumpShape = name => Array.from({ length: PUMP_N }, (_, i) => +clamp(PUMP_SHAPES[name](i / PUMP_N), 0, 1).toFixed(4));
DEFS.pump = {
  name: 'PUMP', glyph: '◭', color: '#3d7bff', w: 270,
  desc: 'sidechain volume shaper: draw the curve, sync it to the grid or retrigger it from a kick',
  build(m) {
    const { ac: AC, now, cah, beatSec, transport: T } = m.ctx;
    const inn = m.node(AC.createGain()), vg = m.node(AC.createGain()), ev = m.node(AC.createConstantSource());
    ev.offset.value = 0; ev.start();
    inn.connect(vg);
    m.addIn({ id: 'in', label: 'In', kind: 'sig', node: inn });
    m.addIn({ id: 'trig', label: 'Trig', kind: 'trig', onTrig: t => retrig(t) });
    m.addOut({ id: 'out', label: 'Out', kind: 'sig', node: vg });
    const ej = m.addOut({ id: 'env', label: 'Env', kind: 'sig', node: ev }); mkTap(ej);

    const st = m.state;
    st.shape = pumpShape('duck');
    const ctx = m.viz(92), cnv = ctx.canvas;

    /* ---- curve maths ---- */
    const C = () => DIVS[m.params.rate.value];                  // cycle length in beats
    const shapeAt = ph => {
      ph = ((ph % 1) + 1) % 1;
      const x = ph * PUMP_N, i = Math.floor(x), f = x - i;
      const a = st.shape[i % PUMP_N], b = st.shape[(i + 1) % PUMP_N];
      return a + (b - a) * f;
    };
    const gainOf = ph => (m.params.depth && m.params.off)
      ? 1 - m.params.depth.value * (1 - shapeAt(ph + m.params.off.value)) : 1;
    const trigMode = () => m.ins[1].conns.length > 0;

    /* ---- grid scheduling: one ramp point per curve point, on the beat grid ---- */
    let schedBeat = null, lastTrig = -1;
    const setBoth = (g, t, ramp) => {
      if (ramp) { vg.gain.linearRampToValueAtTime(g, t); ev.offset.linearRampToValueAtTime(1 - g, t); }
      else      { vg.gain.setValueAtTime(g, t);          ev.offset.setValueAtTime(1 - g, t); }
    };
    function anchor(beat, time) {
      cah(vg.gain, time); cah(ev.offset, time);
      setBoth(gainOf(beat / C()), time, false);
      schedBeat = beat;
    }
    const reanchor = () => { if (m.params.off && T.playing && !trigMode()) { const t = now() + .03; anchor(T.beatAt(t), t); } };
    m.locate = (beat, time) => { if (!trigMode()) anchor(beat, time); };
    m.setT = reanchor;
    m.cancelAfter = t => {                                       // stop/seek: back to unity
      cah(vg.gain, t); cah(ev.offset, t);
      vg.gain.setTargetAtTime(1, t, .015); ev.offset.setTargetAtTime(0, t, .015);
      schedBeat = null;
    };
    m.sched = (t, ahead) => {
      if (trigMode() || !T.playing) return;
      if (schedBeat == null) anchor(T.beatAt(t + .01), t + .01);
      const target = T.beatAt(ahead), step = C() / PUMP_N;
      let guard = 0;
      while (schedBeat < target && guard++ < 512) {
        const nb = (Math.floor(schedBeat / step + 1e-7) + 1) * step;
        setBoth(gainOf(nb / C()), T.timeAt(nb), true);
        schedBeat = nb;
      }
    };
    /* ---- trigger mode: run the curve once per event ---- */
    function retrig(t) {
      const cyc = C() * beatSec();
      cah(vg.gain, t); cah(ev.offset, t);
      for (let i = 0; i < PUMP_N; i++) setBoth(gainOf(i / PUMP_N), t + i / PUMP_N * cyc, i > 0);
      lastTrig = t;
    }

    /* ---- controls ---- */
    const row = h('div', 'row');
    row.appendChild(m.param({ k: 'select', id: 'rate', label: 'Rate', opts: ['2/1', '1/1', '1/2', '1/4', '1/8', '1/16', '1/4T', '1/8T'], def: '1/4',
      set: () => reanchor() }));
    row.appendChild(m.param({ k: 'select', id: 'shape', label: 'Shape', opts: [...Object.keys(PUMP_SHAPES), 'custom'], def: 'duck',
      set: v => { if (PUMP_SHAPES[v]) { st.shape = pumpShape(v); reanchor(); } } }));
    m.ctrls.appendChild(row);
    const kr = m.knobs([
      { k: 'knob', id: 'depth', label: 'Depth', min: 0, max: 1, def: .85, unit: '%', mod: { scale: .5 }, set: () => reanchor() },
      { k: 'knob', id: 'off', label: 'Offset', min: 0, max: 1, def: 0, unit: '%', mod: { scale: .5 }, set: () => reanchor() }
    ]);
    /* preset thumbnails: see the shape before you pick it */
    const th = h('div', 'fxgrid'); th.style.gridTemplateColumns = 'repeat(3,1fr)';
    const thumbs = Object.keys(PUMP_SHAPES).map(name => {
      const b = h('button', 'tg thumb'); b.title = name;
      const c = h('canvas'); c.width = 72; c.height = 28; b.appendChild(c);
      const g = c.getContext('2d'), pts = pumpShape(name);
      g.beginPath();
      for (let i = 0; i <= PUMP_N; i++) { const x = 3 + i / PUMP_N * 66, y = 24 - pts[i % PUMP_N] * 20; i ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.strokeStyle = m.def.color; g.lineWidth = 2.2; g.stroke();
      b.addEventListener('pointerdown', e => e.stopPropagation());
      b.onclick = () => { const p = m.params.shape, before = p.value; p.setValue(name); recParam(p, before, { merge: false }); };
      th.appendChild(b);
      return [name, b];
    });
    kr.appendChild(th);

    /* ---- draw the curve on the canvas (Shift = straight line) ---- */
    const PAD = 6;
    const toPt = e => {
      const r = cnv.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width * cnv.W, y = (e.clientY - r.top) / r.height * cnv.H;
      return { i: clamp(Math.floor((x - PAD) / (cnv.W - PAD * 2) * PUMP_N), 0, PUMP_N - 1),
               v: clamp(1 - (y - PAD) / (cnv.H - PAD * 2 - 10), 0, 1) };
    };
    const paint = (a, b) => {                                   // fill every point between a and b
      const n = Math.abs(b.i - a.i);
      for (let k = 0; k <= n; k++) {
        const f = n ? k / n : 1, i = Math.round(lerp(a.i, b.i, f));
        st.shape[i] = +lerp(a.v, b.v, f).toFixed(4);
      }
    };
    cnv.addEventListener('pointerdown', e => {
      e.stopPropagation(); select(m);
      cnv.setPointerCapture(e.pointerId);
      const ed = stateEditor(m), start = toPt(e), orig = st.shape.slice();
      let last = start;
      paint(start, start);
      const mv = ev2 => {
        const p = toPt(ev2);
        if (ev2.shiftKey) { st.shape = orig.slice(); paint(start, p); }
        else paint(last, p);
        last = p;
      };
      const up = () => {
        cnv.removeEventListener('pointermove', mv); cnv.removeEventListener('pointerup', up);
        const sp = m.params.shape;
        if (sp.value !== 'custom') { sp.value = 'custom'; sp.render(); }
        ed.commit('draw pump curve');
        reanchor();
      };
      cnv.addEventListener('pointermove', mv); cnv.addEventListener('pointerup', up);
    });

    m.draw = () => {
      const W = cnv.W, H = cnv.H, col = m.def.color, depth = m.params.depth.value, off = m.params.off.value;
      for (const [name, b] of thumbs) b.classList.toggle('on', m.params.shape.value === name);
      const x0 = PAD, x1 = W - PAD, y0 = PAD, y1 = H - PAD - 10;
      const X = ph => x0 + ph * (x1 - x0), Y = v => y1 - v * (y1 - y0);
      ctx.clearRect(0, 0, W, H);
      FXV.grid(ctx, W, H - 10, 8, 4);
      /* curve (raw shape) */
      ctx.beginPath();
      for (let i = 0; i <= 64; i++) { const ph = i / 64, x = X(ph), y = Y(shapeAt(ph + off)); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.lineTo(x1, y1); ctx.lineTo(x0, y1); ctx.closePath();
      const g = ctx.createLinearGradient(0, y0, 0, y1);
      g.addColorStop(0, FXV.rgba(col, .42)); g.addColorStop(1, FXV.rgba(col, .03));
      ctx.fillStyle = g; ctx.fill();
      ctx.beginPath();
      for (let i = 0; i <= 64; i++) { const ph = i / 64, x = X(ph), y = Y(shapeAt(ph + off)); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      FXV.glow(ctx, col, 1.6);
      /* ghost: the gain actually applied at this Depth */
      ctx.beginPath();
      for (let i = 0; i <= 64; i++) { const ph = i / 64, x = X(ph), y = Y(1 - depth * (1 - shapeAt(ph + off))); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(255,255,255,.45)'; ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]);
      /* playhead */
      let ph = null;
      if (trigMode()) { const e = (now() - lastTrig) / (C() * beatSec()); if (lastTrig >= 0 && e >= 0 && e < 1) ph = e; }
      else if (T.playing) { const b = T.beatAt(); ph = ((b / C()) % 1 + 1) % 1; }
      if (ph != null) {
        const x = X(ph), y = Y(1 - depth * (1 - shapeAt(ph + off)));
        ctx.fillStyle = FXV.rgba(col, .18); ctx.fillRect(x - 1, y0, 2, y1 - y0);
        ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
        ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fillStyle = FXV.rgba(col, .3); ctx.fill();
      }
      const info = (trigMode() ? 'TRIG · ' : 'SYNC · ') + m.params.rate.value + ' · ' + m.params.shape.value;
      FXV.label(ctx, info, x0, H - 2, 'rgba(255,255,255,.45)', 7.5);
      const iw = ctx.measureText(info).width;
      ctx.font = '7px ui-monospace,Menlo,monospace';
      if (x0 + iw + 12 + ctx.measureText('✎ draw · ⇧ line').width < x1)
        FXV.label(ctx, '✎ draw · ⇧ line', x1, H - 2, 'rgba(255,255,255,.25)', 7, 'right');
    };
  },
  /* ---- persistence: the drawn curve ---- */
  save: m => ({ shape: m.state.shape.slice() }),
  load: (m, s) => {
    if (!s || !Array.isArray(s.shape)) return;
    const v = s.shape.slice(0, PUMP_N).map(x => clamp(+x || 0, 0, 1));
    while (v.length < PUMP_N) v.push(1);
    m.state.shape = v;
  },
  /* share links: 32 points → 32 base-36 characters */
  pack: m => ({ c: m.state.shape.map(v => Math.round(v * 35).toString(36)).join('') }),
  unpack: p => (p && typeof p.c === 'string')
    ? { shape: Array.from({ length: PUMP_N }, (_, i) => (parseInt(p.c[i] || 'z', 36) || 0) / 35) } : null
};
