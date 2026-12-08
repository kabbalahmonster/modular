/* =============================================================================
 * 23 · MASTERING (shared by live playback and every render)
 * -----------------------------------------------------------------------------
 *   bus → trim/drive → subsonic HP → EQ (low shelf · mud · presence · air)
 *       → glue compressor → [density: gentle 3-band up/down (SMASH engine)]
 *       → saturation (parallel, tape-style) → stereo (width, mono bass)
 *       → true-peak lookahead limiter (live) → meters → monitor volume → out
 * One STYLE (a tuned preset) + one AMOUNT scale everything. The live limiter's
 * drive follows the loudness TARGET so what you hear ≈ what you export; exports
 * render the chain without the live limiter and are then loudness-normalised and
 * true-peak limited offline to the exact target (normalizeLoudness).
 * ========================================================================== */
const MASTER_STYLES = {
  stream: { label: 'Streaming', icon: '☁', tag: 'balanced, detailed, translates everywhere', color: '#38bdf8',
            low: [85, 1.2], mud: [280, -1.5], pres: [3200, 1], air: [12000, 2.2], glue: [-20, 2, .02, .18], density: .12, sat: .15, width: 1.1, mono: true },
  club:   { label: 'Club',      icon: '⚡', tag: 'big low end, loud, tight & punchy',       color: '#ff3355',
            low: [60, 2.8],  mud: [260, -2.2], pres: [2500, 1], air: [11000, 1.5], glue: [-22, 2.6, .015, .12], density: .28, sat: .28, width: 1.05, mono: true },
  warm:   { label: 'Warm',      icon: '☀', tag: 'tape glow, rounded lows, silky top',      color: '#fbbf24',
            low: [110, 1.6], mud: [350, -.6], pres: [2800, -.5], air: [10000, -1.2], glue: [-20, 2, .03, .25], density: .1, sat: .45, width: 1, mono: true },
  punch:  { label: 'Punchy',    icon: '✊', tag: 'snappy transients, forward mids',          color: '#fb923c',
            low: [100, 1.5], mud: [300, -1.5], pres: [2200, 2], air: [12000, 1], glue: [-18, 3, .045, .09], density: .2, sat: .2, width: 1, mono: true },
  open:   { label: 'Open',      icon: '✺', tag: 'air, width & sparkle',                    color: '#a78bfa',
            low: [80, .8],   mud: [320, -2], pres: [4000, 1], air: [13000, 3.2], glue: [-18, 1.8, .025, .2], density: .12, sat: .1, width: 1.3, mono: true },
  clean:  { label: 'Clean',     icon: '✧', tag: 'transparent polish, just louder & safer', color: '#94a3b8',
            low: [90, .5],   mud: [300, -.6], pres: [3000, .4], air: [12000, 1.2], glue: [-16, 1.5, .03, .2], density: 0, sat: 0, width: 1, mono: false }
};
const MASTER_TARGETS = {
  stream:  { label: 'Streaming', lufs: -14, tip: 'Spotify, Apple Music, YouTube & Tidal normalise near −14 LUFS' },
  club:    { label: 'Club',      lufs: -8,  tip: 'DJ- and club-ready: loud and dense' },
  loud:    { label: 'Loud',      lufs: -6,  tip: 'maximum competitive loudness (more limiting)' },
  natural: { label: 'Natural',   lufs: null, tip: 'keep your mix level — only peak-safe' }
};
const MASTER = { on: true, style: 'stream', amount: .7, target: 'stream', ceiling: -1, width: null, mono: null,
                 compare: false, matchAB: false };
/** Resolved processing values for the current settings. */
function masterParams(M = MASTER) {
  const S = MASTER_STYLES[M.style] || MASTER_STYLES.stream, a = clamp(M.amount, 0, 1);
  return {
    low: [S.low[0], S.low[1] * a], mud: [S.mud[0], S.mud[1] * a], pres: [S.pres[0], S.pres[1] * a], air: [S.air[0], S.air[1] * a],
    glue: { thr: S.glue[0], ratio: 1 + (S.glue[1] - 1) * a, atk: S.glue[2], rel: S.glue[3] },
    density: S.density * a, sat: S.sat * a,
    width: M.width != null ? M.width : 1 + (S.width - 1) * a,
    mono: M.mono != null ? M.mono : S.mono,
    ceiling: M.ceiling
  };
}
/** Build the chain on an engine (live or offline). Worklet stages are added by upgrade(). */
function createMasterChain(engine) {
  const ac = engine.ac, offline = !!engine.offline;
  const N = {};
  const G = v => { const g = ac.createGain(); g.gain.value = v; return g; };
  const bq = (type, f, q, gain) => { const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q != null) b.Q.value = q; if (gain != null) b.gain.value = gain; return b; };
  N.input = G(1);
  N.trim = G(1);
  N.sub = bq('highpass', 20, .7);
  N.low = bq('lowshelf', 85, null, 0); N.mud = bq('peaking', 280, .9, 0);
  N.pres = bq('peaking', 3200, .8, 0); N.air = bq('highshelf', 12000, null, 0);
  N.glue = ac.createDynamicsCompressor(); N.glue.knee.value = 8;
  N.densIn = G(1);                                      // density slot (SMASH) is wired by upgrade()
  /* parallel saturation */
  N.satIn = G(1); N.dry = G(1); N.satPre = G(1); N.shaper = ac.createWaveShaper(); N.satPost = G(1); N.wet = G(0); N.satOut = G(1);
  const c = new Float32Array(2048);
  for (let i = 0; i < 2048; i++) { const x = (i / 2047 * 2 - 1) * 3; c[i] = Math.tanh(x + .08 * x * x) - Math.tanh(.08 * 0); }   // gentle even harmonics
  N.shaper.curve = c; N.shaper.oversample = '2x';
  /* mid/side: width + mono bass */
  N.stIn = G(1); N.stIn.channelCount = 2; N.stIn.channelCountMode = 'explicit';
  N.split = ac.createChannelSplitter(2); N.merge = ac.createChannelMerger(2);
  N.mL = G(.5); N.mR = G(.5); N.sL = G(.5); N.sR = G(-.5); N.M = G(1); N.S = G(1);
  N.sHP = bq('highpass', 120, .7); N.width = G(1); N.inv = G(-1); N.Lo = G(1); N.Ro = G(1);
  N.limIn = G(1); N.out = G(1);
  /* A/B: the original (bypass) path, optionally loudness-matched */
  N.byp = G(0); N.mast = G(1); N.sum = G(1);
  /* wiring */
  N.input.connect(N.trim).connect(N.sub).connect(N.low).connect(N.mud).connect(N.pres).connect(N.air).connect(N.glue).connect(N.densIn);
  N.densIn.connect(N.satIn);
  N.satIn.connect(N.dry).connect(N.satOut);
  N.satIn.connect(N.satPre).connect(N.shaper).connect(N.satPost).connect(N.wet).connect(N.satOut);
  N.satOut.connect(N.stIn).connect(N.split);
  N.split.connect(N.mL, 0); N.split.connect(N.mR, 1); N.split.connect(N.sL, 0); N.split.connect(N.sR, 1);
  N.mL.connect(N.M); N.mR.connect(N.M); N.sL.connect(N.S); N.sR.connect(N.S);
  N.S.connect(N.sHP).connect(N.width);
  N.M.connect(N.Lo); N.width.connect(N.Lo); N.M.connect(N.Ro); N.width.connect(N.inv).connect(N.Ro);
  N.Lo.connect(N.merge, 0, 0); N.Ro.connect(N.merge, 0, 1);
  N.merge.connect(N.limIn);
  N.limIn.connect(N.mast).connect(N.sum);                 // replaced by limiter → mast in upgrade()
  N.input.connect(N.byp).connect(N.sum);
  N.sum.connect(N.out);
  const chain = {
    input: N.input, output: N.out, nodes: N, limiter: null, density: null, meters: null,
    /** apply settings (click-free ramps) */
    apply(M = MASTER) {
      const P = masterParams(M), t = ac.currentTime, set = (p, v) => { try { p.setTargetAtTime(v, t, .04); } catch (e) { p.value = v; } };
      const on = M.on;
      set(N.low.frequency, P.low[0]); set(N.low.gain, on ? P.low[1] : 0);
      set(N.mud.frequency, P.mud[0]); set(N.mud.gain, on ? P.mud[1] : 0);
      set(N.pres.frequency, P.pres[0]); set(N.pres.gain, on ? P.pres[1] : 0);
      set(N.air.frequency, P.air[0]); set(N.air.gain, on ? P.air[1] : 0);
      set(N.glue.threshold, on ? P.glue.thr : 0); set(N.glue.ratio, on ? P.glue.ratio : 1);
      set(N.glue.attack, P.glue.atk); set(N.glue.release, P.glue.rel);
      set(N.wet.gain, on ? P.sat * .6 : 0); set(N.dry.gain, on ? 1 - P.sat * .3 : 1);
      set(N.satPre.gain, 1 + P.sat * 2); set(N.satPost.gain, 1 / (1 + P.sat * 2));
      set(N.width.gain, on ? P.width : 1);
      set(N.sHP.frequency, on && P.mono ? 120 : 10);
      if (chain.density) {
        const d = chain.density.parameters;
        set(d.get('depth'), on ? P.density : 0); set(d.get('time'), .6); set(d.get('up'), .35); set(d.get('down'), .5);
      }
      if (chain.limiter) {
        const l = chain.limiter.parameters;
        set(l.get('ceiling'), offline ? 6 : P.ceiling - .5);    // offline: the exact limiter runs after the render
        if (offline || !on) set(l.get('drive'), 0);
      }
      const cmp = !offline && M.compare;
      set(N.mast.gain, cmp ? 0 : 1); set(N.byp.gain, cmp ? chain.abGain : 0);
    },
    abGain: 1,
    /** add the AudioWorklet stages once the engine's worklets are registered */
    upgrade() {
      if (!engine.hasWorklet || chain.limiter) return;
      try {
        const d = new AudioWorkletNode(ac, 'smash', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { meters: false } });
        N.densIn.disconnect(); N.densIn.connect(d).connect(N.satIn); chain.density = d;
      } catch (e) { /* density is optional */ }
      if (!offline) try {                                  // offline: the exact limiter runs after the render
        const l = new AudioWorkletNode(ac, 'master-limiter', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
        N.limIn.disconnect(); N.limIn.connect(l).connect(N.mast);
        chain.limiter = l;
        if (!offline) l.port.onmessage = e => { chain.meters = e.data; masterAutoGain(chain); };
      } catch (e) { console.warn('[master] limiter unavailable', e); }
      chain.apply();
    }
  };
  chain.apply();
  return chain;
}
/** Live auto-gain: drive the limiter so the output sits at the target loudness.
    Slow (≈1 dB/s), frozen in quiet passages, and reset when playback starts. */
function masterAutoGain(chain) {
  const m = chain.meters, l = chain.limiter;
  if (!m || !l) return;
  const T = MASTER_TARGETS[MASTER.target];
  let drive = chain.drive || 0;
  if (!MASTER.on || !T || T.lufs == null) drive = 0;
  else if (transport.playing && m.inST > -45 && isFinite(m.inST)) {
    const want = clamp(T.lufs - m.inST + Math.max(0, (m.inST + drive) - m.outST) * .5, -12, 18);   // up or down: preview ≈ export
    const d = want - drive, r = Math.abs(d) > 2 ? .2 : .05;        // ≈4 dB/s to get close, then ≈1 dB/s
    drive += clamp(d, -r, r);
  }
  chain.drive = drive;
  try { l.parameters.get('drive').setTargetAtTime(drive, chain.limiter.context.currentTime, .05); } catch (e) {}
  /* level-matched A/B: bring the original up to the mastered loudness */
  if (MASTER.compare && MASTER.matchAB && isFinite(m.outST) && isFinite(m.inST) && m.inST > -60) {
    chain.abGain += (Math.pow(10, clamp(m.outST - m.inST, -12, 24) / 20) - chain.abGain) * .1;
  } else if (!MASTER.matchAB) chain.abGain = 1;
  if (MASTER.compare) try { chain.nodes.byp.gain.setTargetAtTime(chain.abGain, chain.limiter.context.currentTime, .05); } catch (e) {}
}


/* ===== BLOCK: MASTERING PANEL ================================================
 * Style cards (one click = instant), Amount, loudness target, Original ⇄
 * Mastered (optionally level-matched), live meters (LUFS, true peak, gain
 * reduction) over the EQ curve + live spectrum, and a few finishing options.
 * Settings are saved with the patch (serialize → d.master) and shared in links.
 * ========================================================================== */
const masterUI = (() => {
  const root = h('div'); root.id = 'mastp';
  document.body.appendChild(root);
  ['pointerdown', 'wheel', 'dblclick', 'keydown'].forEach(ev => root.addEventListener(ev, e => e.stopPropagation()));
  const chainLive = () => ENGINE.master;
  const commit = (label, fn) => {                                   // undoable master edit
    const before = JSON.stringify(MASTER); fn(); applyMaster();
    const after = JSON.stringify(MASTER);
    if (before !== after) history.record({ label, key: 'master:' + label, before, after, merge(n) { this.after = n.after; },
      undo() { Object.assign(MASTER, JSON.parse(this.before)); applyMaster(); }, redo() { Object.assign(MASTER, JSON.parse(this.after)); applyMaster(); } });
  };
  /* header */
  const head = h('div', 'mp-head');
  const title = ht('span', 'mp-title', '✦ MASTERING');
  const onBtn = ht('button', 'tg mp-on', 'ON'); onBtn.title = 'mastering on/off (off = only peak-safe)';
  onBtn.onclick = () => commit('mastering on/off', () => { MASTER.on = !MASTER.on; });
  const close = ht('button', 'tg mp-x', '✕'); close.onclick = () => toggle(false);
  head.append(title, onBtn, close);
  /* A/B */
  const ab = h('div', 'mp-ab');
  const bOrig = ht('button', 'mp-abb', 'Original'), bMast = ht('button', 'mp-abb', 'Mastered');
  bOrig.title = 'hear the unmastered mix'; bMast.title = 'hear the master';
  bOrig.onclick = () => { MASTER.compare = true; applyMaster(); };
  bMast.onclick = () => { MASTER.compare = false; applyMaster(); };
  const match = ht('button', 'tg mp-match', '⚖ level-match');
  match.title = 'play the original at the same loudness — hear the real difference, not just "louder"';
  match.onclick = () => { MASTER.matchAB = !MASTER.matchAB; applyMaster(); };
  ab.append(bOrig, bMast, match);
  /* styles */
  const cards = h('div', 'mp-cards');
  const cardEls = Object.entries(MASTER_STYLES).map(([k, S]) => {
    const c = h('button', 'mp-card'); c.style.setProperty('--sc', S.color);
    c.append(ht('span', 'mp-ci', S.icon), ht('span', 'mp-cn', S.label), ht('span', 'mp-ct', S.tag));
    c.onclick = () => commit('master style', () => { MASTER.style = k; MASTER.width = null; MASTER.mono = null; if (!MASTER.on) MASTER.on = true; });
    cards.appendChild(c); return [k, c];
  });
  /* amount */
  const amtRow = h('div', 'mp-row');
  const amt = h('input'); amt.type = 'range'; amt.min = 0; amt.max = 100; amt.className = 'mp-slider';
  const amtV = ht('span', 'mp-val', '');
  amt.oninput = () => commit('master amount', () => { MASTER.amount = +amt.value / 100; });
  amtRow.append(ht('span', 'mp-lbl', 'amount'), amt, amtV);
  /* loudness target */
  const tRow = h('div', 'mp-row mp-targets');
  const tEls = Object.entries(MASTER_TARGETS).map(([k, T]) => {
    const b = h('button', 'mp-pill');
    b.append(ht('b', null, T.label), ht('small', null, T.lufs == null ? 'as mixed' : T.lufs + ' LUFS'));
    b.title = T.tip;
    b.onclick = () => commit('loudness target', () => { MASTER.target = k; });
    tRow.appendChild(b); return [k, b];
  });
  /* display: EQ curve + spectrum + meters */
  const cv = h('canvas', 'mp-cv'); const W = 372, H = 112, r = devicePixelRatio;
  cv.width = W * r; cv.height = H * r; cv.style.width = W + 'px'; cv.style.height = H + 'px';
  const g = cv.getContext('2d'); g.scale(r, r);
  const meters = h('div', 'mp-meters');
  const mLufs = ht('div', 'mp-big', '—'), mSub = ht('div', 'mp-sub', 'short-term LUFS');
  const mTP = ht('span', 'mp-chip', 'TP —'), mGR = ht('span', 'mp-chip', 'GR —'), mI = ht('span', 'mp-chip', 'I —');
  const mLeft = h('div'); mLeft.append(mLufs, mSub);
  const mRight = h('div', 'mp-chips'); mRight.append(mI, mTP, mGR);
  meters.append(mLeft, mRight);
  /* finishing options */
  const opt = h('div', 'mp-row mp-opts');
  const width = h('input'); width.type = 'range'; width.min = 50; width.max = 160; width.className = 'mp-slider sm';
  const widthV = ht('span', 'mp-val', '');
  width.oninput = () => commit('stereo width', () => { MASTER.width = +width.value / 100; });
  const mono = ht('button', 'tg', 'mono bass'); mono.title = 'sum everything below 120 Hz to mono — tighter lows, club-system safe';
  mono.onclick = () => commit('mono bass', () => { MASTER.mono = !masterParams().mono; });
  const ceil = h('select', 'sel2');
  [[-1, 'peak −1 dBTP'], [-0.3, 'peak −0.3 dBTP']].forEach(([v, t]) => { const o = h('option'); o.value = v; o.textContent = t; ceil.appendChild(o); });
  ceil.title = 'true-peak ceiling — −1 dBTP: safe for streaming services and MP3/AAC; −0.3 dBTP: CD / club files that are never re-encoded';
  ceil.onchange = () => commit('ceiling', () => { MASTER.ceiling = +ceil.value; });
  opt.append(ht('span', 'mp-lbl', 'width'), width, widthV, mono, ceil);
  const hint = ht('div', 'mp-hint', 'Pick a style — it applies instantly while you play. Exports hit the loudness target exactly.');
  root.append(head, ab, cards, amtRow, tRow, cv, meters, opt, hint);

  function sync() {
    const P = masterParams();
    onBtn.classList.toggle('on', MASTER.on); onBtn.textContent = MASTER.on ? 'ON' : 'OFF';
    root.classList.toggle('off', !MASTER.on);
    bOrig.classList.toggle('on', MASTER.compare); bMast.classList.toggle('on', !MASTER.compare);
    match.classList.toggle('on', MASTER.matchAB);
    cardEls.forEach(([k, c]) => c.classList.toggle('on', k === MASTER.style));
    tEls.forEach(([k, b]) => b.classList.toggle('on', k === MASTER.target));
    amt.value = Math.round(MASTER.amount * 100); amtV.textContent = Math.round(MASTER.amount * 100) + '%';
    width.value = Math.round(P.width * 100); widthV.textContent = Math.round(P.width * 100) + '%';
    mono.classList.toggle('on', P.mono);
    ceil.value = String(MASTER.ceiling);
    $('#mastbtn').classList.toggle('on', root.classList.contains('open'));
    $('#mastbtn').classList.toggle('mastered', MASTER.on && !MASTER.compare);
  }
  /* EQ response of the live chain + live spectrum */
  const NF = 120, fr = new Float32Array(NF), mag = new Float32Array(NF), phs = new Float32Array(NF), tot = new Float32Array(NF);
  for (let i = 0; i < NF; i++) fr[i] = 20 * Math.pow(1000, i / (NF - 1));
  let spec = null, specBuf = null, last = 0;
  function draw() {
    const ch = chainLive(); if (!ch) return;
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, 0, W, H);
    /* grid */
    g.strokeStyle = 'rgba(255,255,255,.05)'; g.lineWidth = 1; g.beginPath();
    [100, 1000, 10000].forEach(f => { const x = Math.log(f / 20) / Math.log(1000) * W; g.moveTo(x, 0); g.lineTo(x, H); });
    [-6, 0, 6].forEach(db => { const y = H / 2 - db / 9 * (H / 2 - 8); g.moveTo(0, y); g.lineTo(W, y); });
    g.stroke();
    ['100', '1k', '10k'].forEach((t, i) => FXV.label(g, t, Math.log([100, 1000, 10000][i] / 20) / Math.log(1000) * W + 3, H - 4, 'rgba(255,255,255,.3)', 7));
    /* live spectrum (post-master) */
    if (!spec && ENGINE.masterAna) { spec = ENGINE.masterAna; specBuf = new Uint8Array(spec.frequencyBinCount); }
    if (spec) {
      spec.getByteFrequencyData(specBuf);
      const nyq = ENGINE.ac.sampleRate / 2, bins = specBuf.length;
      g.beginPath(); g.moveTo(0, H);
      for (let i = 0; i < NF; i++) {
        const b = Math.min(bins - 1, Math.round(fr[i] / nyq * bins)), v = specBuf[b] / 255;
        g.lineTo(i / (NF - 1) * W, H - v * (H - 6));
      }
      g.lineTo(W, H); g.closePath();
      g.fillStyle = 'rgba(255,255,255,.07)'; g.fill();
    }
    /* EQ curve (all tone filters combined) */
    tot.fill(1);
    const N = ch.nodes;
    [N.sub, N.low, N.mud, N.pres, N.air].forEach(f => { f.getFrequencyResponse(fr, mag, phs); for (let i = 0; i < NF; i++) tot[i] *= mag[i]; });
    const S = MASTER_STYLES[MASTER.style], col = MASTER.on ? S.color : '#64748b';
    g.beginPath();
    for (let i = 0; i < NF; i++) {
      const db = 20 * Math.log10(tot[i] + 1e-9), x = i / (NF - 1) * W, y = H / 2 - clamp(db, -9, 9) / 9 * (H / 2 - 8);
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    FXV.glow(g, col, 2);
    /* gain-reduction bar (right edge) */
    const m = ch.meters;
    if (m) {
      const gr = clamp(m.gr || 0, 0, 12);
      g.fillStyle = FXV.rgba(col, .8); g.fillRect(W - 6, 4, 4, gr / 12 * (H - 8));
    }
    FXV.label(g, S.icon + ' ' + S.label + (MASTER.compare ? ' · ORIGINAL' : ''), 6, 11, MASTER.compare ? '#fff' : col, 8.5);
  }
  function meterText() {
    const m = chainLive() && chainLive().meters;
    if (!m || !transport.playing) { if (!transport.playing) { mLufs.textContent = '—'; } return; }
    const f = v => isFinite(v) ? v.toFixed(1) : '—';
    mLufs.textContent = f(m.outST);
    const T = MASTER_TARGETS[MASTER.target];
    mLufs.style.color = T.lufs == null || !isFinite(m.outST) ? '#fff' : Math.abs(m.outST - T.lufs) < 1.5 ? '#4ade80' : '#fde047';
    mSub.textContent = 'short-term LUFS' + (T.lufs != null ? ' · target ' + T.lufs : '');
    mI.textContent = 'I ' + f(m.outI); mTP.textContent = 'TP ' + f(m.tp); mGR.textContent = 'GR ' + (m.gr || 0).toFixed(1) + ' dB';
    mTP.classList.toggle('warn', m.tp > MASTER.ceiling + .05);
  }
  function toggle(force) {
    const open = force != null ? force : !root.classList.contains('open');
    root.classList.toggle('open', open); sync();
  }
  return {
    toggle, sync, isOpen: () => root.classList.contains('open'),
    tick(t) {
      if (!root.classList.contains('open')) return;
      if (t - last < 50) return; last = t;
      draw(); meterText();
    }
  };
})();
const MASTER_DEFAULTS = { ...MASTER };
/** Saveable mastering settings. */
function masterSnapshot() {
  const { on, style, amount, target, ceiling, width, mono } = MASTER;
  return { on, style, amount, target, ceiling, width, mono };
}
/** Validated load (patches, undo, share links); missing → defaults. */
function masterRestore(d) {
  const M = { ...MASTER_DEFAULTS, compare: false };
  if (d && typeof d === 'object') {
    if (typeof d.on === 'boolean') M.on = d.on;
    if (typeof d.style === 'string' && Object.hasOwn(MASTER_STYLES, d.style)) M.style = d.style;
    if (Number.isFinite(+d.amount)) M.amount = clamp(+d.amount, 0, 1);
    if (typeof d.target === 'string' && Object.hasOwn(MASTER_TARGETS, d.target)) M.target = d.target;
    if ([-1, -0.3].includes(+d.ceiling)) M.ceiling = +d.ceiling;
    M.width = d.width == null ? null : clamp(+d.width || 1, .5, 1.6);
    M.mono = d.mono == null ? null : !!d.mono;
  }
  Object.assign(MASTER, M);
  applyMaster();
}
/** Apply MASTER to the live chain (and refresh the panel). Offline chains read MASTER at creation. */
function applyMaster() {
  if (ENGINE.master) ENGINE.master.apply(MASTER);
  masterUI.sync();
}
