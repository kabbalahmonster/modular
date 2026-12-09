/* ---------------------------------------------------------------------------
 * 11.1b · GRAINS — local sample / slice / granular cloud source
 * ------------------------------------------------------------------------- */
DEFS.grains = {
  name: 'GRAINS', glyph: '⁙', color: '#b8ff5a', w: 326,
  desc: 'local sample, slice and granular cloud instrument with a playable waveform',
  save(m) { return m.state.asset ? { asset: { ...m.state.asset } } : null; },
  load(m, s) { if (s && s.asset) m.loadSampleRef(s.asset); },
  build(m) {
    const { ac: AC, now, setAP, hasWorklet } = m.ctx;
    const out = m.node(AC.createGain()); out.gain.value = 1;
    const node = hasWorklet ? m.node(new AudioWorkletNode(AC, 'grains', { outputChannelCount: [2] })) : null;
    if (node) node.connect(out);
    m.addIn({ id: 'trig', label: 'Gate', kind: 'trig', onTrig: (t, vel, dur) => trigger(t, vel, dur) });
    m.addOut({ id: 'out', label: 'Out', kind: 'sig', node: out });

    const ap = id => node && node.parameters.get(id);
    const setNow = (id, value) => { const p = ap(id); if (p) setAP(p, value, .01); };
    const ctx = m.viz(126), canvas = ctx.canvas;
    canvas.classList.add('grain-wave'); canvas.tabIndex = 0; canvas.setAttribute('role', 'slider');
    canvas.setAttribute('aria-label', 'Sample waveform. Tap or drag to set grain position. Drag the loop handles at either edge.');
    canvas.setAttribute('aria-valuemin', '0'); canvas.setAttribute('aria-valuemax', '100');
    const peaks = new Float32Array(512), particles = [];
    let decoded = null, loadToken = 0, voices = 0, serial = 0, missing = false;

    const status = h('div', 'grain-status');
    const sampleName = ht('span', 'grain-name', 'no sample loaded');
    const sampleMeta = ht('span', 'grain-meta', 'local only'); status.append(sampleName, sampleMeta); m.center.appendChild(status);

    const file = h('input'); file.type = 'file'; file.accept = 'audio/*,.wav,.aif,.aiff,.mp3,.flac,.ogg,.m4a'; file.hidden = true;
    const actions = h('div', 'grain-actions');
    const loadBtn = h('button', null, 'load sample');
    const bundleBtn = h('button', null, 'portable patch'); bundleBtn.title = 'Export this rack with every local sample embedded';
    const clearBtn = h('button', null, 'clear');
    actions.append(loadBtn, bundleBtn, clearBtn, file); m.center.appendChild(actions);

    function show(name, meta, state = '') {
      sampleName.textContent = name; sampleMeta.textContent = meta;
      status.dataset.state = state; canvas.classList.toggle('missing', state === 'missing');
    }
    function fmtTime(sec) { return sec < 60 ? sec.toFixed(sec < 10 ? 2 : 1) + 's' : Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0'); }
    function makePeaks(buffer) {
      peaks.fill(0); const L = buffer.getChannelData(0), R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
      const step = Math.max(1, Math.floor(L.length / peaks.length));
      for (let x = 0; x < peaks.length; x++) { let pk = 0, end = Math.min(L.length, (x + 1) * step); for (let i = x * step; i < end; i += Math.max(1, step >> 5)) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i])); peaks[x] = pk; }
    }
    async function decodeAndSend(blob, ref, token, readyBuffer = null) {
      const buffer = readyBuffer || await AC.decodeAudioData(await blob.arrayBuffer());
      if (token !== loadToken) return null;
      if (!buffer.length || !isFinite(buffer.duration) || buffer.duration > 300) throw new Error('sample must be 5 minutes or shorter');
      decoded = buffer; makePeaks(buffer); missing = false;
      const L = buffer.getChannelData(0).slice(), R = (buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : buffer.getChannelData(0)).slice();
      if (node) node.port.postMessage({ type: 'sample', rate: buffer.sampleRate, channels: [L, R] }, [L.buffer, R.buffer]);
      m.state.asset = { ...ref, duration: buffer.duration, channels: Math.min(2, buffer.numberOfChannels), sampleRate: buffer.sampleRate };
      show(ref.name, fmtTime(buffer.duration) + ' · ' + (buffer.numberOfChannels > 1 ? 'stereo' : 'mono') + ' · local', 'ready');
      canvas.setAttribute('aria-valuenow', String(Math.round((m.params.position?.value || 0) * 100)));
      return buffer;
    }
    async function importSample(blob) {
      if (!blob || !blob.size) return;
      const token = ++loadToken; show(blob.name || 'sample', 'hashing & storing…', 'loading');
      try {
        const buffer = await AC.decodeAudioData(await blob.arrayBuffer());
        if (token !== loadToken) return;
        if (!buffer.length || !isFinite(buffer.duration) || buffer.duration > 300) throw new Error('sample must be 5 minutes or shorter');
        const ref = await SAMPLE_ASSETS.put(blob, { name: blob.name, type: blob.type });
        await SAMPLE_ASSETS.persist();
        await decodeAndSend(blob, ref, token, buffer); toast('sample stored locally');
      } catch (e) { if (token === loadToken) { show(blob.name || 'sample', e.message || 'could not load sample', 'missing'); toast('sample failed: ' + (e.message || e)); } throw e; }
    }
    m.loadSampleRef = ref => {
      const token = ++loadToken; m.state.asset = { ...ref }; missing = false;
      show(ref.name || 'sample', 'loading local asset…', 'loading');
      m.ready = SAMPLE_ASSETS.get(ref.hash).then(rec => {
        if (token !== loadToken) return null;
        if (!rec) { missing = true; decoded = null; peaks.fill(0); if (node) node.port.postMessage({ type: 'clear' }); show(ref.name || 'missing sample', 'tap load to relink', 'missing'); return null; }
        return decodeAndSend(rec.blob, { ...ref, name: ref.name || rec.name, type: ref.type || rec.type, size: rec.size }, token);
      }).catch(e => { if (token === loadToken) { missing = true; show(ref.name || 'sample', e.message || 'storage unavailable', 'missing'); } return null; });
      return m.ready;
    };

    file.onchange = () => { const f = file.files && file.files[0]; file.value = ''; if (f) m.ready = importSample(f).catch(() => null); };
    loadBtn.onclick = () => file.click();
    clearBtn.onclick = async () => {
      if (!m.state.asset || await uiConfirm('Remove this sample from GRAINS? The local asset remains available to other patches.', { ok: 'Remove' })) {
        ++loadToken; m.state.asset = null; decoded = null; missing = false; peaks.fill(0); if (node) node.port.postMessage({ type: 'clear' }); show('no sample loaded', 'local only');
      }
    };
    bundleBtn.onclick = async () => {
      try { const n = await SAMPLE_ASSETS.exportPatch(serialize(), curPatch || 'modular-patch'); toast('portable patch exported'); }
      catch (e) { console.error(e); toast('portable export failed: ' + (e.message || e)); }
    };
    for (const ev of ['pointerdown', 'click', 'dblclick']) actions.addEventListener(ev, e => e.stopPropagation());
    canvas.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    canvas.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); const f = e.dataTransfer.files && e.dataTransfer.files[0]; if (f) m.ready = importSample(f).catch(() => null); });

    const MODES = ['sample', 'slice', 'cloud'];
    const modeRow = h('div', 'row');
    modeRow.appendChild(m.param({ k: 'select', id: 'mode', label: 'Mode', opts: MODES, def: 'cloud', set: v => setNow('mode', MODES.indexOf(v)) }));
    modeRow.appendChild(m.param({ k: 'toggle', id: 'loop', label: 'Loop', def: 0, set: v => setNow('loop', v ? 1 : 0) }));
    m.ctrls.appendChild(modeRow);
    const wk = d => {
      const p = ap(d.id); return { k: 'knob', ...d, mod: p ? { targets: [p], scale: d.scale } : undefined, set: v => { if (p) setAP(p, v, .01); d.after && d.after(v); } };
    };
    m.knobs([
      wk({ id: 'position', label: 'Position', min: 0, max: 1, def: 0, unit: '%', scale: .5, after: v => canvas.setAttribute('aria-valuenow', String(Math.round(v * 100))) }),
      wk({ id: 'size', label: 'Size', min: .01, max: 1, def: .12, curve: 'exp', unit: 's', scale: .3 }),
      wk({ id: 'density', label: 'Density', min: 1, max: 40, def: 12, curve: 'pow2', fmt: v => v.toFixed(1) + '/s', scale: 12 }),
      wk({ id: 'spray', label: 'Spray', min: 0, max: 1, def: .08, unit: '%', scale: .5 })
    ]);
    m.knobs([
      wk({ id: 'pitch', label: 'Pitch', min: -24, max: 24, def: 0, step: 1, unit: 'st', scale: 12 }),
      wk({ id: 'jitter', label: 'Jitter', min: 0, max: 1, def: .08, unit: '%', scale: .5 }),
      wk({ id: 'reverse', label: 'Reverse', min: 0, max: 1, def: 0, unit: '%', scale: .5 }),
      wk({ id: 'spread', label: 'Spread', min: 0, max: 1, def: .7, unit: '%', scale: .5 })
    ]);
    m.knobs([
      wk({ id: 'loopStart', label: 'Start', min: 0, max: .99, def: 0, unit: '%', scale: .5, after: v => { const q = m.params.loopEnd; if (q && v > q.value - .01) q.setValue(Math.min(1, v + .01)); } }),
      wk({ id: 'loopEnd', label: 'End', min: .01, max: 1, def: 1, unit: '%', scale: .5, after: v => { const q = m.params.loopStart; if (q && v < q.value + .01) q.setValue(Math.max(0, v - .01)); } }),
      wk({ id: 'level', label: 'Level', min: 0, max: 1.5, def: .8, curve: 'pow2', scale: .5 })
    ]);

    const pad = h('button', 'pad grain-play', 'play grains'); pad.setAttribute('aria-label', 'Play sample or grain cloud');
    m.ctrls.appendChild(pad);
    function trigger(t = now() + .005, vel = 1, dur = .5) {
      if (!node || !decoded) { if (!HEADLESS) toast(missing ? 'sample missing — tap load to relink' : 'load a sample first'); return; }
      node.port.postMessage({ type: 'trigger', at: Math.round(t * AC.sampleRate), vel, dur: Math.max(dur || .1, m.params.mode.value === 'cloud' ? .5 : .05) });
      pad.classList.add('hit'); setTimeout(() => pad.classList.remove('hit'), 100); NATIVE.haptic('light');
      const n = m.params.mode.value === 'cloud' ? Math.min(18, Math.ceil(m.params.density.effective() * Math.max(.25, dur || .5))) : 1;
      for (let i = 0; i < n; i++) particles.push({ birth: performance.now() + i * 1000 / Math.max(1, m.params.density.value), life: 360 + Math.random() * 520, y: Math.random(), drift: Math.random() * 2 - 1 });
    }
    pad.onpointerdown = e => { e.preventDefault(); e.stopPropagation(); AC.resume(); trigger(now() + .005, 1, m.params.mode.value === 'cloud' ? 1.2 : .3); };
    if (node) node.port.onmessage = e => { if (e.data && e.data.type === 'activity') { voices = e.data.voices; serial = e.data.serial; } };

    let drag = null;
    function point(e, initial = false) {
      const r = canvas.getBoundingClientRect(), x = clamp((e.clientX - r.left) / r.width, 0, 1);
      if (initial) { const ds = Math.abs(x - m.params.loopStart.value), de = Math.abs(x - m.params.loopEnd.value); drag = Math.min(ds, de) < .045 ? (ds < de ? 'loopStart' : 'loopEnd') : 'position'; }
      const p = m.params[drag], before = p.value;
      if (drag === 'loopStart') p.setValue(Math.min(x, m.params.loopEnd.value - .01));
      else if (drag === 'loopEnd') p.setValue(Math.max(x, m.params.loopStart.value + .01));
      else p.setValue(x);
      return before;
    }
    canvas.onpointerdown = e => {
      e.preventDefault(); e.stopPropagation(); canvas.setPointerCapture(e.pointerId); const before = point(e, true);
      const move = ev => point(ev); const up = ev => { point(ev); canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerup', up); recParam(m.params[drag], before, { merge: false }); drag = null; };
      canvas.addEventListener('pointermove', move); canvas.addEventListener('pointerup', up);
    };
    canvas.onkeydown = e => { if (!['ArrowLeft','ArrowRight'].includes(e.key)) return; e.preventDefault(); const p = m.params.position, before = p.value; p.setValue(p.value + (e.key === 'ArrowRight' ? .01 : -.01)); recParam(p, before, { merge: true }); };

    m.draw = t => {
      const W = canvas.W, H = canvas.H, mid = H * .48, color = m.def.color;
      ctx.clearRect(0, 0, W, H); FXV.grid(ctx, W, H, 12, 4);
      const ls = m.params.loopStart.value * W, le = m.params.loopEnd.value * W;
      ctx.fillStyle = 'rgba(0,0,0,.42)'; ctx.fillRect(0, 0, ls, H); ctx.fillRect(le, 0, W - le, H);
      if (decoded) {
        ctx.beginPath(); for (let x = 0; x < W; x++) { const v = peaks[Math.min(peaks.length - 1, Math.floor(x / W * peaks.length))], y = mid - v * (H * .34); x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
        for (let x = W - 1; x >= 0; x--) { const v = peaks[Math.min(peaks.length - 1, Math.floor(x / W * peaks.length))]; ctx.lineTo(x, mid + v * (H * .34)); }
        ctx.closePath(); const g = ctx.createLinearGradient(0, 0, W, 0); g.addColorStop(0, 'rgba(103,232,249,.42)'); g.addColorStop(.5, 'rgba(184,255,90,.72)'); g.addColorStop(1, 'rgba(255,102,217,.42)'); ctx.fillStyle = g; ctx.fill();
      } else FXV.label(ctx, missing ? 'SAMPLE MISSING · TAP LOAD TO RELINK' : (node ? 'DROP OR LOAD A SAMPLE' : 'AUDIOWORKLET REQUIRED'), W / 2, mid, missing ? '#ff8b8b' : 'rgba(255,255,255,.55)', 8, 'center');
      ctx.strokeStyle = color; ctx.lineWidth = 1.5; for (const x of [ls, le]) { ctx.beginPath(); ctx.moveTo(x, 4); ctx.lineTo(x, H - 4); ctx.stroke(); ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, 8, 3.5, 0, Math.PI * 2); ctx.fill(); }
      const px = m.params.position.effective() * W; ctx.strokeStyle = '#fff'; ctx.shadowColor = color; ctx.shadowBlur = 7; ctx.beginPath(); ctx.moveTo(px, 2); ctx.lineTo(px, H - 2); ctx.stroke(); ctx.shadowBlur = 0;
      for (let i = particles.length - 1; i >= 0; i--) { const q = particles[i], age = t - q.birth; if (age < 0) continue; if (age > q.life) { particles.splice(i, 1); continue; } const a = 1 - age / q.life, x = px + q.drift * age * .055; ctx.fillStyle = 'rgba(184,255,90,' + a.toFixed(3) + ')'; ctx.beginPath(); ctx.arc(x, 10 + q.y * (H - 28), 1.2 + a * 2.2, 0, Math.PI * 2); ctx.fill(); }
      FXV.label(ctx, decoded ? m.params.mode.value.toUpperCase() + ' · ' + (voices || serial ? voices + ' VOICES' : 'READY') : 'LOCAL SAMPLE', 7, H - 6, color, 7.5);
    };
    m.free = () => { ++loadToken; if (node) node.port.postMessage({ type: 'clear' }); };
  }
};
