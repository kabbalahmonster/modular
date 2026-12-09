/* =============================================================================
 * 21 · OFFLINE RENDER (bounce + stems)
 * ==========================================================================*/
 const RENDER_LIMIT_SEC = 600;

/* ===== BLOCK: HEADLESS RACK SWAP ============================================
 * Temporarily replaces the live rack with an empty one bound to `engine`,
 * runs fn(), then destroys the temporary rack and restores the live one.
 * ========================================================================== */
async function withHeadlessRack(engine, fn) {
  const keep = { mods: modules.splice(0), cons: conns.splice(0),
                 live: [...liveParams], taps: [...tapped], count: modCount };
  liveParams.clear(); tapped.clear(); modCount = {};
  RACK_ENGINE = engine; RACK_HOST = document.createElement('div'); HEADLESS = true;
  try { return await fn(); }
  finally {
    history.mute(() => [...modules].forEach(removeModule));      // tear down the offline copy
    RACK_ENGINE = ENGINE; RACK_HOST = scene; HEADLESS = false;
    modules.push(...keep.mods); conns.push(...keep.cons);
    keep.live.forEach(p => liveParams.add(p)); keep.taps.forEach(j => tapped.add(j));
    modCount = keep.count; wiresDirty = true; updPlugs(); showInsp();
  }
}

/* ===== BLOCK: THE RENDER ====================================================
 * Renders the rack through the mastering chain's tone/dynamics stages (the live
 * limiter is skipped offline — the exact true-peak limiter runs afterwards in the
 * master stage, see normalizeLoudness). The monitor volume is NOT applied, so the
 * result may exceed 0 dBFS: it is float and meant for the master stage.
 * @returns {{files:{name,L,R}[], sampleRate:number, seconds:number, capped:boolean}}   files[0] = master
 * ========================================================================== */
async function renderOffline({ bars, tail, stems, onProgress, sampleRate = null }) {
  const patch = serialize();                                     // the rack exactly as it is now
  const sr    = sampleRate || AC.sampleRate;
  const want  = bars * 4 * (60 / patch.bpm) + tail;
  const secs  = Math.min(RENDER_LIMIT_SEC, want);
  const capped = want > RENDER_LIMIT_SEC;
  /* which OUT modules become stems (max 15 → 32 channels) */
  const stemSrc   = stems ? modules.filter(m => m.type === 'out').slice(0, 15) : [];
  const stemIds   = stemSrc.map(m => m.id);
  const stemNames = stemSrc.map(m => 'stem-' + title_(m).replace(/[^\w]+/g, '_'));
  function title_(m) { return m.el.querySelector('.ttl').textContent; }
  const nCh = 2 + stemIds.length * 2;

  const off = new OfflineAudioContext(nCh, Math.ceil(secs * sr), sr);
  const eng = createEngine(off);
  await eng.init({ workletSrc: WORKLET_SRC });
  wireTransport(eng);
  eng.transport.setTempo(patch.bpm);

  /* routing: master → channels 0/1, stem k → channels 2+2k / 3+2k */
  const merger = off.createChannelMerger(nCh);
  merger.connect(off.destination);
  const toPair = (node, pair) => {
    const s = off.createGain();                                   // forces mono → stereo
    s.channelCount = 2; s.channelCountMode = 'explicit';
    const sp = off.createChannelSplitter(2);
    node.connect(s); s.connect(sp);
    sp.connect(merger, 0, pair * 2); sp.connect(merger, 1, pair * 2 + 1);
  };
  eng.masterAna.disconnect();
  toPair(eng.masterAna, 0);

  let buffer = null;
  await withHeadlessRack(eng, async () => {
    history.mute(() => importFragment(patch, { keepIds: true }));  // hidden copy of the rack
    await Promise.all(modules.map(m => m.ready).filter(Boolean));  // local sample decode / transfer
    stemIds.forEach((id, k) => { const om = modById(id); if (om) toPair(om.outs[0].node, k + 1); });
    /* let debounced builders (reverb impulse response) finish before we start */
    await new Promise(r => setTimeout(r, 250));
    eng.transport.loop = null;                                     // no looping offline
    eng.transport.play(0, 0);                                      // start at exactly t = 0 (no lead-in)
    const STEP = 2048;                                             // frames between control updates (≈43 ms)
    const nSteps = Math.floor(off.length / STEP);
    const ahead = STEP / sr + LOOK;
    const tick = t => { songAutomate(eng.transport, t + .02); pumpControl(); pumpSched(t, t + ahead); songFills(eng.transport, t, t + ahead); };
    tick(0);
    for (let k = 1; k < nSteps; k++) {
      const t = k * STEP / sr;
      off.suspend(t).then(() => {
        try { tick(t); onProgress && onProgress(t / secs); }
        catch (e) { console.error('[render]', e); }
        finally { off.resume(); }                                  // ALWAYS resume or the render hangs
      });
    }
    buffer = await off.startRendering();
  });
  const files = [{ name: 'master', L: buffer.getChannelData(0), R: buffer.getChannelData(1) }];
  stemNames.forEach((name, k) =>
    files.push({ name, L: buffer.getChannelData(2 + k * 2), R: buffer.getChannelData(3 + k * 2) }));
  return { files, sampleRate: sr, seconds: secs, capped };
}

/* ===== BLOCK: ENCODERS ===================================================== */
/** Stereo WAV. bits: 16 | 24 (PCM) | 32 (IEEE float). */
function encodeWavPCM(L, R, sr, bits) {
  const n = L.length, bytes = bits / 8, dataLen = n * 2 * bytes;
  const buf = new ArrayBuffer(44 + dataLen), v = new DataView(buf);
  const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); v.setUint32(4, 36 + dataLen, true); ws(8, 'WAVE'); ws(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, bits === 32 ? 3 : 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2 * bytes, true);
  v.setUint16(32, 2 * bytes, true); v.setUint16(34, bits, true);
  ws(36, 'data'); v.setUint32(40, dataLen, true);
  let o = 44;
  const put = x => {
    if (bits === 16) { v.setInt16(o, Math.round(clamp(x, -1, 1) * 32767), true); o += 2; }
    else if (bits === 24) {
      const q = Math.round(clamp(x, -1, 1) * 8388607);
      v.setUint8(o, q & 255); v.setUint8(o + 1, (q >> 8) & 255); v.setUint8(o + 2, (q >> 16) & 255); o += 3;
    } else { v.setFloat32(o, x, true); o += 4; }
  };
  for (let i = 0; i < n; i++) { put(L[i]); put(R[i]); }
  return buf;
}
/** Minimal ZIP writer (store-only, no compression) → Blob. files: [{name, data:Uint8Array}] */
function makeZip(files) {
  const T = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; T[n] = c >>> 0; }
  const crc = d => { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = T[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), c = crc(f.data), sz = f.data.length;
    const lh = new DataView(new ArrayBuffer(30));                  // local file header
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint16(12, 33, true);                                     // date 1980-01-01
    lh.setUint32(14, c, true); lh.setUint32(18, sz, true); lh.setUint32(22, sz, true);
    lh.setUint16(26, name.length, true);
    parts.push(new Uint8Array(lh.buffer), name, f.data);
    const ch = new DataView(new ArrayBuffer(46));                  // central directory entry
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true); ch.setUint16(14, 33, true);
    ch.setUint32(16, c, true); ch.setUint32(20, sz, true); ch.setUint32(24, sz, true);
    ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + sz;
  }
  const cdSize = central.reduce((a, p) => a + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}
/** Save a file: browser download on desktop; share sheet / Files on phones and in the native wrapper (NATIVE.saveFile). */
function downloadBlob(blob, filename) { return NATIVE.saveFile(blob, filename); }

/* ===== BLOCK: EXPORT DIALOG ==================================================
 * 1 what (whole song / N bars) · 2 mastering (target) · 3 format · 4 tags
 * → Render & master → result: waveform, player, measured LUFS / true peak / LRA,
 *   download, and instant re-encodes into other formats (no re-render).
 * ========================================================================== */
const exportUI = (() => {
  const ov = $('#expov');
  let busy = false, last = null, what = 'song', fmt = 'mp3-320', urls = [];
  try { fmt = localStorage.getItem('mod_exfmt') || fmt; if (!EXPORT_FORMATS[fmt]) fmt = 'mp3-320'; } catch (e) {}
  const el = id => $('#' + id);
  /* format chips */
  const fbox = el('xpfmts');
  const groups = { MP3: ['mp3-320', 'mp3-256', 'mp3-192', 'mp3-128'], WAV: ['wav-24', 'wav-16', 'wav-32'], FLAC: ['flac-24', 'flac-16'] };
  Object.entries(groups).forEach(([gname, ks]) => {
    const row = h('div', 'xp-fg'); row.appendChild(ht('span', 'xp-fgl', gname));
    ks.forEach(k => { const b = ht('button', 'xp-chip', EXPORT_FORMATS[k].label.split('·')[1].trim()); b.dataset.f = k; b.title = EXPORT_FORMATS[k].note;
      b.onclick = () => { fmt = k; try { localStorage.setItem('mod_exfmt', k); } catch (e) {} sync(); }; row.appendChild(b); });
    fbox.appendChild(row);
  });
  /* target pills */
  const tbox = el('xptarget');
  Object.entries(MASTER_TARGETS).forEach(([k, T]) => {
    const b = h('button', 'mp-pill'); b.dataset.t = k; b.title = T.tip;
    b.append(ht('b', null, T.label), ht('small', null, T.lufs == null ? 'as mixed' : T.lufs + ' LUFS'));
    b.onclick = () => { MASTER.target = k; applyMaster(); sync(); };
    tbox.appendChild(b);
  });
  el('xpwhat').querySelectorAll('button').forEach(b => b.onclick = e => { if (e.target.tagName === 'INPUT') return; what = b.dataset.v; sync(); });
  el('xpmaster').onchange = () => { MASTER.on = el('xpmaster').checked; applyMaster(); sync(); };
  el('xpstyle').onclick = () => { masterUI.toggle(true); };
  el('xptitle').oninput = () => { delete el('xptitle').dataset.auto; };
  el('xpartist').onchange = () => { try { localStorage.setItem('mod_artist', el('xpartist').value); } catch (e) {} };

  const prog = (f, txt) => { el('exprog').firstChild.style.width = (clamp(f, 0, 1) * 100) + '%'; el('extxt').textContent = txt; };
  function songBars() { return song.on && song.scenes.length ? song.total() : 0; }
  function sync() {
    const sb = songBars();
    const wSong = el('xpwhat').querySelector('[data-v=song]');
    wSong.disabled = !sb;
    if (!sb && what === 'song') what = 'bars';
    el('xpwhat').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === what));
    el('xpsonglen').textContent = sb ? sb + ' bars · ' + fmtTime(sb * 4 * 60 / transport.bpm) : 'no arrangement';
    el('xpmaster').checked = MASTER.on;
    const S = MASTER_STYLES[MASTER.style];
    el('xpstyle').textContent = S.icon + ' ' + S.label + ' · ' + Math.round(MASTER.amount * 100) + '%';
    el('xpstyle').style.setProperty('--sc', S.color);
    tbox.querySelectorAll('.mp-pill').forEach(b => { b.classList.toggle('on', b.dataset.t === MASTER.target); b.disabled = !MASTER.on; });
    fbox.querySelectorAll('.xp-chip').forEach(b => b.classList.toggle('on', b.dataset.f === fmt));
    el('xpfmtnote').textContent = EXPORT_FORMATS[fmt].note;
    el('exgo').textContent = '⬇ ' + (MASTER.on ? 'Render & master' : 'Render') + ' · ' + EXPORT_FORMATS[fmt].label;
  }
  const fmtTime = s => { const t = Math.round(s); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
  function open() {
    const ti = el('xptitle');                                         // auto title follows the patch until the user types one
    if (!ti.value || ti.dataset.auto) { ti.value = curPatch || ($('#presets').selectedOptions[0] || {}).textContent || 'Untitled'; ti.dataset.auto = '1'; }
    try { if (!el('xpartist').value) el('xpartist').value = localStorage.getItem('mod_artist') || ''; } catch (e) {}
    if (!songBars()) { what = 'bars'; el('exbars').value = song.bars || 8; } else what = 'song';
    if (+el('extail').value < 1) el('extail').value = 4;
    prog(0, ''); sync(); ov.classList.remove('hide');
  }
  function close() { if (!busy) ov.classList.add('hide'); }
  const safeName = s => (String(s || 'track').trim() || 'track').replace(/[^\w\- ]+/g, '').replace(/\s+/g, '_').slice(0, 60);
  function tagsNow() {
    return { title: el('xptitle').value.trim() || 'Untitled', artist: el('xpartist').value.trim(), album: '', genre: '',
             year: String(new Date().getFullYear()), bpm: Math.round(transport.bpm), encoder: 'MODULAR web synth',
             comment: MASTER.on ? 'Mastered: ' + MASTER_STYLES[MASTER.style].label + ' · ' + MASTER_TARGETS[MASTER.target].label : '' };
  }
  /** draw a waveform overview of the master */
  function drawWave(L, R) {
    const cv = el('xpwave'), w = cv.clientWidth || 420, hh = 64, r = devicePixelRatio;
    cv.width = w * r; cv.height = hh * r; const g = cv.getContext('2d'); g.scale(r, r);
    const n = L.length, step = Math.max(1, Math.floor(n / w)), S = MASTER_STYLES[MASTER.style];
    const grad = g.createLinearGradient(0, 0, 0, hh); grad.addColorStop(0, S.color); grad.addColorStop(.5, '#fff'); grad.addColorStop(1, S.color);
    g.fillStyle = grad;
    for (let x = 0; x < w; x++) {
      let pk = 0, s = 0; const a = x * step;
      for (let i = a; i < Math.min(n, a + step); i += 4) { const v = Math.max(Math.abs(L[i]), Math.abs(R[i])); if (v > pk) pk = v; s += v * v; }
      const rms = Math.sqrt(s / (step / 4));
      g.globalAlpha = .35; g.fillRect(x, hh / 2 - pk * hh / 2, 1, pk * hh);
      g.globalAlpha = 1; g.fillRect(x, hh / 2 - rms * hh / 2, 1, rms * hh);
    }
  }
  function showResult(res, blob, name) {
    urls.forEach(u => URL.revokeObjectURL(u)); urls = [];
    const url = URL.createObjectURL(blob); urls.push(url);
    el('xpres').classList.remove('hide');
    if (UIM.compact) setTimeout(() => el('xpres').scrollIntoView({ behavior: 'smooth', block: 'end' }), 60);   // the result is below the fold on a phone
    drawWave(res.L, res.R);
    const au = el('xpaudio'); au.src = url;
    const dl = el('xpdl'); dl.href = url; dl.download = name;
    dl.textContent = (UIM.touch ? '⤓ Save / share  ' : '⬇ ') + name + ' · ' + (blob.size / 1048576).toFixed(1) + ' MB';
    dl.onclick = UIM.touch ? e => { e.preventDefault(); downloadBlob(blob, name); } : null;     // phones: share sheet, needs this tap
    const sb = el('xpstemsdl');
    sb.classList.toggle('hide', !(UIM.touch && res.stemsZip));
    if (res.stemsZip) { sb.textContent = '⤓ Save stems (.zip)'; sb.onclick = () => downloadBlob(res.stemsZip, res.stemsName); }
    const st = res.stats, f = v => isFinite(v) ? v.toFixed(1) : '—';
    const chips = el('xpstats'); chips.innerHTML = '';
    const chip = (big, small, cls) => { const c = h('div', 'xp-stat ' + (cls || '')); c.append(ht('b', null, big), ht('small', null, small)); chips.appendChild(c); };
    const T = MASTER_TARGETS[res.target] || {};
    chip(f(st.lufs) + ' LUFS', 'integrated loudness', st.lufs != null && T.lufs != null && Math.abs(st.lufs - T.lufs) < .3 ? 'ok' : '');
    chip(f(st.tp) + ' dBTP', res.lossy ? 'true peak (+0.5 dB MP3 headroom)' : 'true peak', st.tp <= res.ceiling + .01 ? 'ok' : 'warn');
    chip(f(st.lra) + ' LU', 'loudness range');
    chip(fmtTime(res.L.length / res.sr), (res.sr / 1000).toFixed(1) + ' kHz');
    el('xpnote').textContent = st.reached === false
      ? 'Reached ' + f(st.lufs) + ' LUFS — louder would audibly crush this mix. Try the Club or Punchy style for more density.'
      : res.target && T.lufs != null ? '✓ Hits ' + T.label + ' loudness exactly, peak-safe for streaming and clubs.' : '✓ Peak-safe master at your mix level.';
    /* re-encode chips */
    const box = el('xpother'); box.innerHTML = '';
    Object.keys(EXPORT_FORMATS).forEach(k => {
      if (k === res.fmt) return;
      const b = ht('button', 'xp-chip', EXPORT_FORMATS[k].label); b.title = 'encode the same master as ' + EXPORT_FORMATS[k].label;
      b.onclick = () => reencode(k);
      box.appendChild(b);
    });
  }
  async function reencode(k) {
    if (busy || !last) return;
    busy = true; el('exgo').disabled = true;
    try {
      if (isLossy(k) !== last.lossy) {                             // other headroom → re-run the (fast) master stage
        prog(0, 'mastering for ' + EXPORT_FORMATS[k].label + '…');
        const r = await masterStage(last.raw, last.sr, last.lufsTarget, k, p => prog(p * .4, 'mastering ' + Math.round(p * 100) + '%'));
        Object.assign(last, { L: r.chans[0], R: r.chans[1], ceiling: r.ceiling, lossy: isLossy(k),
                              stats: { lufs: r.lufs, tp: r.tp, lra: r.lra, reached: r.reached, gainDb: r.gainDb } });
      }
      prog(.4, 'encoding ' + EXPORT_FORMATS[k].label + '…');
      const blob = await encodeExport(k, last.L, last.R, last.sr, last.tags, p => prog(.4 + p * .6, 'encoding ' + EXPORT_FORMATS[k].label + ' ' + Math.round(p * 100) + '%'));
      const name = safeName(last.tags.title) + '.' + EXPORT_FORMATS[k].ext;
      if (!UIM.touch) downloadBlob(blob, name);
      showResult({ ...last, fmt: k }, blob, name);
      prog(1, 'done ✔'); toast((UIM.touch ? 'ready · ' : '⬇ ') + name);
    } catch (e) { console.error(e); toast('encoding failed: ' + (e.message || e)); prog(0, ''); }
    finally { busy = false; el('exgo').disabled = false; }
  }
  /* lossy codecs create new inter-sample peaks (decoded MP3 of a loud master overshoots by up
     to ~1 dB): MP3 masters get 0.5 dB more true-peak headroom than lossless ones. */
  const isLossy = k => k.startsWith('mp3');
  async function masterStage(raw, sr, target, fmt, onProgress) {
    const ceiling = MASTER.ceiling - (isLossy(fmt) ? 0.5 : 0);
    const r = await codecPool.master(raw.L, raw.R, sr, target, ceiling, onProgress);
    r.ceiling = ceiling;
    return r;
  }
  async function go() {
    if (busy) return;
    busy = true; el('exgo').disabled = true; el('xpres').classList.add('hide');
    const bars = what === 'song' ? songBars() : clamp(Math.round(+el('exbars').value) || 8, 1, 512);
    const tail = clamp(+el('extail').value || 0, 0, 30);
    const stems = el('exstems').checked;
    const T = MASTER_TARGETS[MASTER.target];
    const target = MASTER.on && T.lufs != null ? T.lufs : null;
    const tags = tagsNow();
    const wasRunning = AC.state === 'running';
    transport.stop();
    const t0 = performance.now();
    try {
      if (wasRunning) await AC.suspend();
      const sr = [32000, 44100, 48000].includes(AC.sampleRate) ? AC.sampleRate : 48000;
      prog(0, '① rendering the ' + (what === 'song' ? 'song' : bars + ' bars') + '…');
      const raw = await renderOffline({ bars, tail, stems, sampleRate: sr,
        onProgress: f => prog(f * .55, '① rendering ' + Math.round(f * 100) + '%') });
      if (wasRunning) AC.resume();
      prog(.56, MASTER.on ? '② mastering to ' + (target != null ? target + ' LUFS' : 'peak-safe') + '…' : '② peak-safe limiting…');
      const r = await masterStage(raw.files[0], sr, target, fmt, p => prog(.56 + p * .2, '② mastering ' + Math.round(p * 100) + '%'));
      const L = r.chans[0], R = r.chans[1];
      prog(.77, '③ encoding ' + EXPORT_FORMATS[fmt].label + '…');
      const blob = await encodeExport(fmt, L, R, sr, tags, p => prog(.77 + p * .23, '③ encoding ' + EXPORT_FORMATS[fmt].label + ' ' + Math.round(p * 100) + '%'));
      const name = safeName(tags.title) + '.' + EXPORT_FORMATS[fmt].ext;
      if (!UIM.touch) downloadBlob(blob, name);                  // phones: the result card offers Save / share (needs a tap)
      let zip = null;
      if (raw.files.length > 1) {                                 // unmastered stems, 24-bit WAV zip
        prog(.99, 'packing stems…');
        zip = makeZip(raw.files.slice(1).map(f => ({ name: f.name + '.wav', data: encodeWavFile(f.L, f.R, sr, 24, tags) })));
        if (!UIM.touch) downloadBlob(zip, safeName(tags.title) + '-stems.zip');
      }
      last = { stemsZip: zip, stemsName: safeName(tags.title) + '-stems.zip',
               L, R, sr, tags, fmt, target: MASTER.on ? MASTER.target : null, ceiling: r.ceiling, lossy: isLossy(fmt),
               raw: raw.files[0], lufsTarget: target,
               stats: { lufs: r.lufs, tp: r.tp, lra: r.lra, reached: r.reached, gainDb: r.gainDb } };
      showResult(last, blob, name);
      const secs = ((performance.now() - t0) / 1000).toFixed(1);
      prog(1, '✔ done in ' + secs + ' s' + (raw.capped ? ' — capped at 10 min' : ''));
      toast('✦ ' + name + ' · ' + (isFinite(r.lufs) ? r.lufs.toFixed(1) : '—') + ' LUFS · ' + (isFinite(r.tp) ? r.tp.toFixed(1) : '—') + ' dBTP');
    } catch (e) {
      console.error(e); prog(0, ''); toast('export failed: ' + (e.message || e));
      if (wasRunning && AC.state !== 'running') AC.resume();
    } finally { busy = false; el('exgo').disabled = false; }
  }
  el('exgo').onclick = go;
  el('exclose').onclick = close;
  return { open, close, sync, isBusy: () => busy };
})();
