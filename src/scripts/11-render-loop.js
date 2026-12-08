/* =============================================================================
 * 13 · RENDER LOOP
 * -----------------------------------------------------------------------------
 * ONE requestAnimationFrame loop drives everything visual, in this order:
 *   1. read CV taps            (so knob rings and control-rate params are current)
 *   2. apply control-rate mods
 *   3. draw visible modules    (off-screen and collapsed modules are skipped)
 *   4. relayout cables if something moved
 *   5. update the master meter
 * Capped at ~60 fps; the 15 ms guard keeps high-refresh monitors from doubling
 * the workload.
 * ==========================================================================*/
let lastT = 0, lastDpr = devicePixelRatio;
/** Visual frame budget (ms of drawing per animation frame) + stats for the perf panel. */
const UI = { budget: 6, cursor: 0, drawn: 0, visible: 0, frameMs: 0 };
/** Resize every module canvas backing store to the current devicePixelRatio.
    Modules with extra canvases (SCOPE's offscreen trail) implement m.onDpr(). */
function rescaleCanvases() {
  const r = devicePixelRatio;
  for (const m of modules) {
    for (const ctx of (m.vizList || [])) {
      const c = ctx.canvas;
      c.width = Math.round(c.W * r); c.height = Math.round(c.H * r);
      ctx.setTransform(r, 0, 0, r, 0, 0);
    }
    if (m.onDpr) { try { m.onDpr(r); } catch (e) {} }
  }
}
const posEl = $('#pos');
const METER_BUF = new Float32Array(256);
function frame(t) {
  requestAnimationFrame(frame);
  if (HEADLESS || t - lastT < 15) return;         // paused during offline render
  lastT = t;
  /* 0 · moved to another monitor / browser zoom changed → re-rasterise canvases */
  if (devicePixelRatio !== lastDpr) { lastDpr = devicePixelRatio; rescaleCanvases(); }
  const f0 = performance.now();
  /* 1 · taps + control-rate modulation run on the scheduler tick (SECTION 10.1),
         not here: the rAF loop is purely visual and can be throttled freely. */
  /* 2 · draw modules that are actually on screen — within a time BUDGET.
         Visible modules are served round-robin from a rotating cursor; when the
         budget is spent the rest keep last frame's pixels and go first next frame.
         Visual cost therefore stays bounded however large the rack grows, which
         keeps the main thread free for the event scheduler. */
  const r = stage.getBoundingClientRect();
  const vis = [];
  for (const m of view.lod ? [] : modules) {
    const x = m.x * view.z + view.x;
    const y = m.y * view.z + view.y;
    if (x < r.width + 60 && y < r.height + 60 &&
        x + m.w * view.z > -60 && y + m.hh * view.z > -60 &&
        !m.el.classList.contains('col')) vis.push(m);
  }
  let drawn = 0;
  for (let k = 0; k < vis.length; k++) {
    const m = vis[(UI.cursor + k) % vis.length];
    if (m.draw) { try { m.draw(t); } catch (e) { /* never kill the loop */ } }
    for (const p of m.plist) if (p.conns.length) p.render();
    drawn++;
    if (performance.now() - f0 > UI.budget) break;
  }
  UI.cursor = vis.length ? (UI.cursor + drawn) % vis.length : 0;
  UI.drawn = drawn; UI.visible = vis.length;
  /* 3 · cables */
  if (wiresDirty) layoutWires();
  /* 4 · master meter (buffer reused: no per-frame allocation) */
  if (ENGINE.masterAna) {
    const mb = METER_BUF;
    ENGINE.masterAna.getFloatTimeDomainData(mb);
    let pk = 0;
    for (let i = 0; i < 256; i += 3) pk = Math.max(pk, Math.abs(mb[i]));
    $('#meter i').style.width = clamp(pk * 100, 0, 100) + '%';
  }
  { const eh = $('#emptyhint'), want = UIM.compact && !modules.length && $('#splash').classList.contains('hide');
    if (eh.classList.contains('hide') === want) eh.classList.toggle('hide', !want); }
  /* 5 · transport readout + song panel */
  { const b = transport.beatAt(), sn = songSceneName(b);
    posEl.textContent = fmtPos(b) + (sn ? ' · ' + sn : ''); }
  songUI.tick();
  perfUI.tick();
  masterUI.tick(t);
  UI.frameMs += ((performance.now() - f0) - UI.frameMs) * .1;     // EWMA for the perf panel
}
