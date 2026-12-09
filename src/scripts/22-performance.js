/* =============================================================================
 * 22 · ENGINE PERFORMANCE (measurement + panel)
 * -----------------------------------------------------------------------------
 * Two budgets decide whether the app plays cleanly:
 *   1. AUDIO THREAD — every node pulled by the destination is rendered every
 *      128 frames. If the graph needs more than the real-time budget, audio drops
 *      out. measureDsp() renders a copy of the rack offline and reports the CPU
 *      time needed per second of audio ("% of one core"). < 50 % = comfortable.
 *   2. MAIN THREAD — events are created SCHED.look ahead; a main-thread stall
 *      longer than that makes notes late. The panel shows tick jitter, the
 *      adaptive look-ahead, late windows and the UI frame budget.
 * Glitch counters come from AudioContext.playoutStats where the browser has it.
 * ==========================================================================*/
/**
 * Measure the DSP cost of the current rack: render `secs` of it offline (with
 * the real control/scheduler ticks) and time it. Live audio is paused meanwhile
 * so the measurement doesn't compete with it.
 * @returns {Promise<{load:number, wallMs:number, secs:number}>}  load = CPU s per audio s
 */
async function measureDsp(secs = 2) {
  const patch = serialize(), sr = AC ? AC.sampleRate : 48000;
  const off = new OfflineAudioContext(2, Math.round(secs * sr), sr);
  const eng = createEngine(off);
  await eng.init({ workletSrc: WORKLET_SRC });
  wireTransport(eng);
  eng.transport.setTempo(patch.bpm);
  eng.masterGain.gain.value = +$('#mvol').value;
  const wasRunning = AC && AC.state === 'running';
  let wall = 0;
  try {
    if (wasRunning) await AC.suspend();
    await withHeadlessRack(eng, async () => {
      history.mute(() => importFragment(patch, { keepIds: true }));
      await Promise.all(modules.map(m => m.ready).filter(Boolean));
      await new Promise(r => setTimeout(r, 250));                  // debounced IR builds
      eng.transport.loop = null;
      eng.transport.play(0, 0);
      const STEP = 4096, n = Math.floor(off.length / STEP);
      let hook = 0;
      const tick = t => { songAutomate(eng.transport, t + .02); pumpControl(); pumpSched(t, t + LOOK); songFills(eng.transport, t, t + LOOK); };
      tick(0);
      for (let k = 1; k < n; k++) {
        const t = k * STEP / sr;
        off.suspend(t).then(() => {
          const h0 = performance.now();
          try { tick(t); } finally { hook += performance.now() - h0; off.resume(); }
        });
      }
      const t0 = performance.now();
      await off.startRendering();
      wall = performance.now() - t0 - hook;                        // DSP time only
    });
  } finally { if (wasRunning) AC.resume(); }
  return { load: wall / 1000 / secs, wallMs: Math.round(wall), secs };
}

const perfUI = (() => {
  const root = h('div'); root.id = 'perf';
  stage.appendChild(root);
  ['pointerdown', 'wheel', 'dblclick'].forEach(ev => root.addEventListener(ev, e => e.stopPropagation()));
  const body = h('div'); root.appendChild(body);
  let dsp = null, busy = false, lastDraw = 0;

  /* ---- controls (built once) ---- */
  const row = h('div', 'prow');
  const bMeasure = h('button', null, 'measure DSP');
  bMeasure.title = 'render 2 s of this rack offline and time it (live audio pauses briefly)';
  bMeasure.onclick = async () => {
    if (busy || !AC) return;
    busy = true; bMeasure.disabled = true; bMeasure.textContent = 'measuring…';
    try { dsp = await measureDsp(2); } catch (e) { console.error(e); toast('measurement failed'); }
    busy = false; bMeasure.disabled = false; bMeasure.textContent = 'measure DSP'; lastDraw = 0;
  };
  const selLat = h('select');
  [['interactive', 'latency: low'], ['balanced', 'latency: balanced'], ['playback', 'latency: safe']]
    .forEach(([v, t]) => { const o = h('option'); o.value = v; o.textContent = t; selLat.appendChild(o); });
  selLat.value = latencyPref();
  selLat.title = 'output buffer size — bigger = more headroom against dropouts, more delay';
  selLat.onchange = async () => {
    try { localStorage.setItem(LAT_KEY, selLat.value); } catch (e) {}
    if (!await uiConfirm('The buffer size is set when audio starts. Reload now? Your rack is saved and offered on the start screen.', { ok: 'Reload' })) {
      toast('latency mode applies on next start'); return;
    }
    try {
      localStorage.setItem(SESS_KEY, JSON.stringify(patchBlob(curPatch || 'session')));
      sessionStorage.setItem('mod_resume', '1');
    } catch (e) {}
    location.reload();
  };
  const bReset = h('button', null, 'reset stats');
  bReset.onclick = () => { SCHED.late = 0; SCHED.lateMs = 0; SCHED.gaps.fill(0); lastDraw = 0; };
  row.append(bMeasure, selLat, bReset);
  const hint = h('div', 'hint',
    'DSP % = CPU time the audio graph needs per second of sound on this machine (one core). ' +
    'Keep it under ~50 % for headroom. Big savers: fewer REVERBs (use one on a mixer send), ' +
    'fewer POLY voices, collapse modules you are not watching.');
  root.append(row, hint);

  const cls = (v, a, b) => v < a ? 'ok' : v < b ? 'warn' : 'bad';
  const line = (k, v, c) => `<div class="pr"><span class="pk">${k}</span><span class="${c || ''}">${v}</span></div>`;

  function render() {
    const g = [...SCHED.gaps].filter(x => x > 0).sort((a, b) => a - b);
    const p95 = g.length ? g[Math.floor(g.length * .95)] * 1000 : 0, worst = g.length ? g[g.length - 1] * 1000 : 0;
    const nodes = modules.reduce((a, m) => a + m.nodes.length, 0);
    const polyLive = modules.filter(m => m.type === 'poly').reduce((a, m) => a + (m.liveVoices ? m.liveVoices() : 0), 0);
    const ps = AC && AC.playoutStats;
    const glitch = ps && (ps.fallbackFramesEvents ?? ps.fallbackEvents);
    let html = '<h4>audio thread</h4>';
    html += line('DSP load (measured)', dsp ? (dsp.load * 100).toFixed(0) + ' % of a core' : 'press “measure DSP”',
                 dsp ? cls(dsp.load, .5, .8) : '');
    html += line('glitches (browser)', glitch != null ? glitch + (ps.fallbackDuration != null ? ' · ' + (+ps.fallbackDuration).toFixed(0) + ' ms' : '') : 'not reported by this browser',
                 glitch ? 'bad' : glitch === 0 ? 'ok' : '');
    html += line('sample rate', AC ? (AC.sampleRate / 1000).toFixed(1) + ' kHz' : '—');
    html += line('latency', AC ? latencyPref() + ' · ' + ((AC.baseLatency || 0) * 1000).toFixed(1) + ' + ' +
                 ((AC.outputLatency || 0) * 1000).toFixed(1) + ' ms' : '—');
    html += '<h4>event scheduler</h4>';
    html += line('clock', SCHED.clock + ' · every ' + SCHED.interval + ' ms');
    html += line('look-ahead (adaptive)', (SCHED.look * 1000).toFixed(0) + ' ms');
    html += line('tick gap p95 / worst', p95.toFixed(0) + ' / ' + worst.toFixed(0) + ' ms', cls(worst / 1000, SCHED.look * .6, SCHED.look));
    html += line('late windows', SCHED.late + (SCHED.late ? ' · ' + SCHED.lateMs.toFixed(0) + ' ms' : ''), SCHED.late ? 'bad' : 'ok');
    html += line('tick work (avg)', (SCHED.ticks ? SCHED.work / SCHED.ticks : 0).toFixed(2) + ' ms');
    html += '<h4>ui</h4>';
    html += line('frame work (avg)', UI.frameMs.toFixed(1) + ' ms · budget ' + UI.budget + ' ms', cls(UI.frameMs, UI.budget * .8, UI.budget * 1.5));
    html += line('modules drawn / visible', UI.drawn + ' / ' + UI.visible);
    html += '<h4>graph</h4>';
    html += line('modules · cables', modules.length + ' · ' + conns.length);
    html += line('audio nodes (persistent)', nodes);
    html += line('control-rate params · taps', liveParams.size + ' · ' + tapped.size);
    if (modules.some(m => m.type === 'poly')) html += line('POLY voices rendering', polyLive);
    body.innerHTML = html;                    // only numbers and fixed labels: no user data here
  }
  function toggle() {
    const open = root.classList.toggle('open');
    $('#perfbtn').classList.toggle('on', open);
    lastDraw = 0;
  }
  function tick() {
    if (!root.classList.contains('open')) return;
    const t = performance.now();
    if (t - lastDraw < 250) return;           // 4 Hz is plenty for numbers
    lastDraw = t; render();
  }
  function close() { if (root.classList.contains('open')) toggle(); }
  return { toggle, tick, close, isOpen: () => root.classList.contains("open") };
})();

/** Console access for profiling: MODULAR.perf.measureDsp(), .SCHED, .UI */
window.MODULAR = { perf: { measureDsp, SCHED, UI } };
