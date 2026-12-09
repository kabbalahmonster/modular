/* ===========================================================================
 * 11.4c · CREATIVE FX — SWARM · SPACE · RESONATE · GLACIER
 * Expressive sound design with deliberately legible, touch-friendly visuals.
 * DSP lives in AudioWorklets; unsupported browsers get a clean bypass.
 * ------------------------------------------------------------------------- */

function creativeIO(m, proc, height, label) {
  const { ac: AC } = m.ctx;
  const inn = m.node(AC.createGain()), out = m.node(AC.createGain()), node = fxNode(m, proc);
  if (node) { m.node(node); inn.connect(node).connect(out); } else inn.connect(out);
  m.addIn({ id: 'in', label: 'In', kind: 'sig', node: inn });
  m.addOut({ id: 'out', label: 'Out', kind: 'sig', node: out });
  const ana = AC.createAnalyser(); ana.fftSize = 512; ana.smoothingTimeConstant = .72; out.connect(ana);
  const ctx = m.viz(height); ctx.canvas.setAttribute('role', 'img'); ctx.canvas.setAttribute('aria-label', label);
  return { AC, inn, out, node, ana, ctx, wave: new Float32Array(512), bins: new Uint8Array(256), ap: n => node && node.parameters.get(n) };
}

function creativeFreeze(m, io, label) {
  let on = false;
  let pad = null;
  const set = v => {
    on = !!v;
    const p = io.ap('freeze'); if (p) fxSetNow(m, p, on ? 1 : 0);
    if (m.params.freeze && !!m.params.freeze.value !== on) {
      m.params.freeze.value = on ? 1 : 0; m.params.freeze.render();
    }
    if (pad) { pad.classList.toggle('hit', on); pad.setAttribute('aria-pressed', String(on)); pad.textContent = on ? 'release ' + label : 'capture ' + label; }
  };
  m.addIn({ id: 'freeze', label: 'Freeze', kind: 'trig', onTrig: () => set(!on) });
  const row = h('div', 'row');
  row.appendChild(m.param({ k: 'toggle', id: 'freeze', label: 'Freeze', def: 0, set }));
  m.ctrls.appendChild(row);
  pad = h('button', 'pad', 'capture ' + label); pad.setAttribute('aria-pressed', 'false');
  pad.onclick = () => { const p = m.params.freeze, before = p.value; p.setValue(p.value ? 0 : 1); recParam(p, before, { merge: false }); };
  m.ctrls.appendChild(pad);
  return () => on;
}

DEFS.swarm = {
  name: 'SWARM', glyph: '≈', color: '#ff66d9', w: 276,
  desc: 'chorus / dimension / flanger / phaser modulation suite with wide stereo motion',
  build(m) {
    const io = creativeIO(m, 'swarm', 92, 'Animated stereo modulation trails');
    const MODES = ['dimension', 'chorus', 'flanger', 'phaser'];
    const row = h('div', 'row');
    row.appendChild(m.param({ k: 'select', id: 'mode', label: 'Mode', opts: MODES, def: 'dimension',
      set: v => fxSetNow(m, io.ap('mode'), MODES.indexOf(v)) }));
    m.ctrls.appendChild(row);
    m.knobs([
      fxKnob(io.node, m.ctx.setAP, { id: 'rate', label: 'Rate', min: .02, max: 12, def: .35, curve: 'exp', unit: 'Hz', scale: 4 }),
      fxKnob(io.node, m.ctx.setAP, { id: 'depth', label: 'Depth', min: 0, max: 1, def: .55, unit: '%', scale: .5 }),
      fxKnob(io.node, m.ctx.setAP, { id: 'feedback', label: 'Feed', min: -.92, max: .92, def: .15, unit: '%', scale: .5, rnd: [-.5, .65] }),
      fxKnob(io.node, m.ctx.setAP, { id: 'width', label: 'Width', min: 0, max: 1, def: .8, unit: '%', scale: .5 }),
      fxKnob(io.node, m.ctx.setAP, { id: 'mix', label: 'Mix', min: 0, max: 1, def: .5, unit: '%', scale: .5 })
    ]);
    let phase = 0, last = 0;
    m.draw = t => {
      const { ctx, ana, wave } = io, W = ctx.canvas.W, H = ctx.canvas.H, col = m.def.color;
      if (!io.node) return FXV.noWorklet(ctx, W, H);
      ana.getFloatTimeDomainData(wave); const dt = last ? Math.min(.05, (t - last) / 1000) : 0; last = t;
      phase += dt * m.params.rate.effective() * Math.PI * 2;
      ctx.clearRect(0, 0, W, H); FXV.grid(ctx, W, H, 12, 4);
      for (let lane = 0; lane < 5; lane++) {
        const y0 = (lane + 1) * H / 6, amp = 5 + m.params.depth.effective() * (9 + lane * 1.4);
        ctx.beginPath();
        for (let x = 0; x <= W; x += 3) {
          const a = x / W * Math.PI * 4 + phase + lane * .72, live = wave[(x / W * (wave.length - 1)) | 0] * 8;
          const y = y0 + Math.sin(a) * amp + live; x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        FXV.glow(ctx, lane & 1 ? '#67e8f9' : col, 1.2, .08 + lane * .025);
      }
      FXV.label(ctx, m.params.mode.value.toUpperCase(), 7, H - 6, col, 8);
      FXV.label(ctx, 'STEREO ' + Math.round(m.params.width.effective() * 100) + '%', W - 7, H - 6, 'rgba(255,255,255,.5)', 7.5, 'right');
    };
  }
};

DEFS.space = {
  name: 'SPACE', glyph: '✦', color: '#8b7cff', w: 286,
  desc: 'smooth modulated algorithmic FDN reverb with infinite freeze',
  build(m) {
    const io = creativeIO(m, 'space', 104, 'Reverb constellation showing decay and motion');
    const frozen = creativeFreeze(m, io, 'space');
    m.knobs([
      fxKnob(io.node, m.ctx.setAP, { id: 'size', label: 'Size', min: .15, max: 1, def: .65, unit: '%', scale: .4 }),
      fxKnob(io.node, m.ctx.setAP, { id: 'decay', label: 'Decay', min: .25, max: 30, def: 5, curve: 'exp', unit: 's', scale: 8, rnd: [.5, 14] }),
      fxKnob(io.node, m.ctx.setAP, { id: 'damp', label: 'Damp', min: 0, max: 1, def: .45, unit: '%', scale: .5 }),
      fxKnob(io.node, m.ctx.setAP, { id: 'diffuse', label: 'Diffuse', min: 0, max: 1, def: .75, unit: '%', scale: .5 }),
      fxKnob(io.node, m.ctx.setAP, { id: 'motion', label: 'Motion', min: 0, max: 1, def: .2, unit: '%', scale: .5 }),
      fxKnob(io.node, m.ctx.setAP, { id: 'width', label: 'Width', min: 0, max: 1, def: 1, unit: '%', scale: .5 }),
      fxKnob(io.node, m.ctx.setAP, { id: 'mix', label: 'Mix', min: 0, max: 1, def: .35, unit: '%', scale: .5 })
    ]);
    const stars = Array.from({ length: 42 }, (_, i) => ({ a: i * 2.39996, r: Math.sqrt((i + 2) / 44), z: (i * 17 % 31) / 31 }));
    let spin = 0, last = 0, energy = 0;
    m.draw = t => {
      const { ctx, ana, wave } = io, W = ctx.canvas.W, H = ctx.canvas.H, col = m.def.color;
      if (!io.node) return FXV.noWorklet(ctx, W, H);
      ana.getFloatTimeDomainData(wave); let pk = 0; for (let i = 0; i < wave.length; i += 4) pk = Math.max(pk, Math.abs(wave[i]));
      energy += (pk - energy) * (pk > energy ? .35 : .025); const dt = last ? Math.min(.08, (t - last) / 1000) : 0; last = t;
      spin += dt * (.08 + m.params.motion.effective() * .7);
      ctx.clearRect(0, 0, W, H); const cx = W / 2, cy = H / 2 - 3, size = m.params.size.effective();
      const rg = ctx.createRadialGradient(cx, cy, 1, cx, cy, W * .48); rg.addColorStop(0, FXV.rgba(col, .16 + energy * .3)); rg.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);
      for (const s of stars) { const a = s.a + spin * (s.z > .5 ? 1 : -1), rr = s.r * (W * .45) * (.55 + size * .45), x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr * .38; ctx.globalAlpha = .18 + s.z * .65 + energy * .4; ctx.fillStyle = s.z > .62 ? '#fff' : col; ctx.beginPath(); ctx.arc(x, y, .7 + s.z * 1.7 + energy * 2, 0, Math.PI * 2); ctx.fill(); }
      ctx.globalAlpha = 1; FXV.label(ctx, frozen() ? '∞ FROZEN' : m.params.decay.effective().toFixed(1) + 's TAIL', W / 2, H - 5, frozen() ? '#fff' : col, 8.5, 'center');
    };
  }
};

DEFS.resonate = {
  name: 'RESONATE', glyph: '♮', color: '#ffc857', w: 292,
  desc: 'pitch-tracked tuned resonator bank: strings, chords, metal and drones',
  build(m) {
    const io = creativeIO(m, 'resonate', 104, 'Eight animated resonator strings');
    const MODES = ['fifths', 'minor', 'major', 'metal'];
    const row = h('div', 'row'); row.appendChild(m.param({ k: 'select', id: 'mode', label: 'Voicing', opts: MODES, def: 'fifths', set: v => fxSetNow(m, io.ap('mode'), MODES.indexOf(v)) })); m.ctrls.appendChild(row);
    const note = v => { const n = Math.round(v), names = ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B']; return names[(n % 12 + 12) % 12] + (Math.floor(n / 12) - 1); };
    m.knobs([
      fxKnob(io.node, m.ctx.setAP, { id: 'pitch', label: 'Tune', min: 12, max: 108, def: 48, step: 1, scale: 48, fmt: note }),
      fxKnob(io.node, m.ctx.setAP, { id: 'decay', label: 'Decay', min: .03, max: 12, def: 2.5, curve: 'exp', unit: 's', scale: 4, rnd: [.2, 7] }),
      fxKnob(io.node, m.ctx.setAP, { id: 'damp', label: 'Damp', min: 0, max: 1, def: .35, unit: '%', scale: .5 }),
      fxKnob(io.node, m.ctx.setAP, { id: 'spread', label: 'Spread', min: 0, max: 1, def: .35, unit: '%', scale: .5 }),
      fxKnob(io.node, m.ctx.setAP, { id: 'feedback', label: 'Feed', min: 0, max: 1, def: .8, unit: '%', scale: .4, rnd: [.35, .95] }),
      fxKnob(io.node, m.ctx.setAP, { id: 'stereo', label: 'Stereo', min: 0, max: 1, def: .7, unit: '%', scale: .5 }),
      fxKnob(io.node, m.ctx.setAP, { id: 'mix', label: 'Mix', min: 0, max: 1, def: .55, unit: '%', scale: .5 })
    ]);
    let phase = 0;
    m.draw = () => {
      const { ctx, ana, bins } = io, W = ctx.canvas.W, H = ctx.canvas.H, col = m.def.color;
      if (!io.node) return FXV.noWorklet(ctx, W, H); ana.getByteFrequencyData(bins); ctx.clearRect(0, 0, W, H); FXV.grid(ctx, W, H, 8, 4); phase += .045;
      for (let s = 0; s < 8; s++) { const y = 9 + s * (H - 25) / 7, level = bins[Math.min(255, 3 + s * 5)] / 255, amp = 1 + level * 10; ctx.beginPath(); for (let x = 3; x < W - 3; x += 3) { const yy = y + Math.sin(x / W * Math.PI * (2 + s) + phase * (1 + s * .13)) * amp * Math.sin(x / W * Math.PI); x > 3 ? ctx.lineTo(x, yy) : ctx.moveTo(x, yy); } FXV.glow(ctx, s & 1 ? '#fff0b3' : col, 1, .08 + level * .22); }
      FXV.label(ctx, note(m.params.pitch.effective()) + ' · ' + m.params.mode.value.toUpperCase(), W / 2, H - 5, col, 8.5, 'center');
    };
  }
};

DEFS.glacier = {
  name: 'GLACIER', glyph: '◇', color: '#67e8f9', w: 292,
  desc: 'spectral freeze, blur, pitch shift and slow phase drift',
  build(m) {
    const io = creativeIO(m, 'glacier', 112, 'Frozen spectral ice field');
    const frozen = creativeFreeze(m, io, 'spectrum');
    m.knobs([
      fxKnob(io.node, m.ctx.setAP, { id: 'smear', label: 'Smear', min: 0, max: 1, def: .25, unit: '%', scale: .5 }),
      fxKnob(io.node, m.ctx.setAP, { id: 'shift', label: 'Shift', min: -24, max: 24, def: 0, step: 1, unit: 'st', scale: 12 }),
      fxKnob(io.node, m.ctx.setAP, { id: 'drift', label: 'Drift', min: 0, max: 1, def: .15, unit: '%', scale: .5 }),
      fxKnob(io.node, m.ctx.setAP, { id: 'tilt', label: 'Tilt', min: -1, max: 1, def: 0, unit: '%', scale: .5 }),
      fxKnob(io.node, m.ctx.setAP, { id: 'mix', label: 'Mix', min: 0, max: 1, def: .65, unit: '%', scale: .5 })
    ]);
    const hold = new Uint8Array(128), shown = new Float32Array(128);
    m.draw = () => {
      const { ctx, ana, bins } = io, W = ctx.canvas.W, H = ctx.canvas.H, col = m.def.color;
      if (!io.node) return FXV.noWorklet(ctx, W, H); ana.getByteFrequencyData(bins); if (!frozen()) hold.set(bins.subarray(0, 128));
      ctx.clearRect(0, 0, W, H); const base = H - 18, bw = W / 64;
      for (let i = 0; i < 64; i++) { shown[i] += (hold[i * 2] - shown[i]) * (frozen() ? .035 : .3); const v = shown[i] / 255, hh = Math.max(1, v * (H - 24)); const x = i * bw, hue = 180 + i / 64 * 70; ctx.fillStyle = 'hsla(' + hue + ',95%,' + (58 + v * 28) + '%,' + (.08 + v * .75) + ')'; ctx.beginPath(); ctx.moveTo(x, base); ctx.lineTo(x + bw * .5, base - hh - (i % 3) * 2); ctx.lineTo(x + bw, base); ctx.closePath(); ctx.fill(); if (v > .35) { ctx.strokeStyle = FXV.rgba(col, v * .45); ctx.beginPath(); ctx.moveTo(x + bw * .5, base - hh); ctx.lineTo(W / 2, 6); ctx.stroke(); } }
      FXV.label(ctx, frozen() ? 'FROZEN · ' + (m.params.shift.value > 0 ? '+' : '') + m.params.shift.value.toFixed(0) + 'st' : 'LISTENING · tap capture', W / 2, H - 5, frozen() ? '#fff' : col, 8.5, 'center');
    };
  }
};
