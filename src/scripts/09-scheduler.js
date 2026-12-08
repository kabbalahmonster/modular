/* =============================================================================
 * 9.6 · DUPLICATE
 * ==========================================================================*/
/**
 * Re-create the cables that cross the selection boundary.
 * @param {object[]} mods   the ORIGINAL modules
 * @param {Map<string,object>} idMap  original id -> clone (from importFragment)
 * @param {'in'|'out'|'both'} mode
 */
 function cloneBoundaryCables(mods, idMap, mode) {
  const set = new Set(mods);
  const wantIn  = mode === 'in'  || mode === 'both';
  const wantOut = mode === 'out' || mode === 'both';
  for (const c of [...conns]) {                    // copy: we add cables while looping
    const fromIn = set.has(c.from.m), toIn = set.has(c.to.m);
    if (fromIn === toIn) continue;                 // internal (already cloned) or unrelated
    const ref = cableRef(c);
    if (toIn && wantIn) {                          // external source → clone
      connectRef({ f: ref.f, t: [idMap.get(ref.t[0]).id, ref.t[1]], a: ref.a });
    } else if (fromIn && wantOut) {                // clone → external destination
      connectRef({ f: [idMap.get(ref.f[0]).id, ref.f[1]], t: ref.t, a: ref.a });
    }
  }
}
/**
 * Duplicate modules (and the cables between them), placed to the right of the
 * originals. One undo step. Returns the clones and selects them.
 * @param {object[]} mods
 * @param {object} [o]
 * @param {null|'in'|'out'|'both'} [o.cables=null]  also clone boundary cables
 */
function duplicateModules(mods, { cables = null } = {}) {
  mods = mods.filter(Boolean);
  if (!mods.length) return [];
  const bb = boundsOf(mods);
  let res = null;
  history.run(cables ? 'duplicate with cables' : 'duplicate', () => {
    res = importFragment(exportFragment(mods), { dx: bb.w + 24, dy: 0 });
    if (cables) cloneBoundaryCables(mods, res.idMap, cables);
  });
  selectMany(res.modules);
  toast('duplicated ' + res.modules.length + (cables ? ' + cables' : ''));
  return res.modules;
}


/* ===== 10 · SCHEDULER =======================================================
 * pumpControl()        read CV taps + apply control-rate params   (live: every frame)
 * pumpSched(t, ahead)  let modules schedule events in [t, ahead]  (live: every 22 ms)
 * Both are also driven by the offline renderer (SECTION 21).
 * ========================================================================== */
/** Sample every tapped output jack (average of a tiny window) → j.cv. */
function readTaps() {
  for (const j of tapped) {
    if (!j.tap) continue;
    j.tap.getFloatTimeDomainData(j.buf);
    let s = 0;
    for (let i = 0; i < j.buf.length; i++) s += j.buf[i];
    j.cv = s / j.buf.length;
  }
}
function pumpControl() { readTaps(); for (const p of liveParams) p.applyLive(); }
function pumpSched(t, ahead) {
  for (const m of modules) {
    if (m.sched) { try { m.sched(t, ahead); } catch (e) { /* keep the clock alive */ } }
  }
}
/* -----------------------------------------------------------------------------
 * 10.1 · LIVE SCHEDULER
 * -----------------------------------------------------------------------------
 * Audio itself renders on the audio thread, but EVENTS (notes, drum hits, envelope
 * automation) are created here, on the main thread, `look` seconds ahead of the
 * audio clock. If the main thread stalls for longer than `look`, events are late.
 *
 *  * CLOCK   — ticks come from a dedicated Worker timer (not throttled like page
 *              timers in background tabs); page setInterval is the fallback.
 *  * ADAPTIVE LOOK-AHEAD — the window follows measured tick jitter:
 *              look = clamp(1.5 × worst recent gap + 40 ms, 100 ms, 350 ms).
 *              It grows immediately when the page janks and shrinks slowly back,
 *              so a quiet page stays responsive and a busy one stays glitch-free.
 *  * LATE ACCOUNTING — if a tick starts after the previous window ended, the gap
 *              is counted (SCHED.late / lateMs) and shown in the perf panel.
 *  * STOP/SEEK — modules cancel anything already scheduled in the future
 *              (m.cancelAfter), so a longer look-ahead never leaks notes past Stop.
 * --------------------------------------------------------------------------- */
const SCHED = {
  look: LOOK, min: 0.10, max: 0.35, interval: 20,       // seconds / ms
  gaps: new Float32Array(150), gi: 0,                   // ring of recent tick gaps (≈ 3 s)
  last: 0, prevAhead: 0, late: 0, lateMs: 0, ticks: 0, work: 0, clock: 'page'
};
function schedTick() {
  if (HEADLESS || !AC || AC.state !== 'running') { SCHED.last = 0; SCHED.prevAhead = 0; return; }
  const w0 = performance.now();
  if (SCHED.last) {
    SCHED.gaps[SCHED.gi++ % SCHED.gaps.length] = (w0 - SCHED.last) / 1000;
    let worst = 0; for (const g of SCHED.gaps) if (g > worst) worst = g;
    const target = clamp(worst * 1.5 + .04, SCHED.min, SCHED.max);
    SCHED.look = target > SCHED.look ? target : SCHED.look + (target - SCHED.look) * .01;
  }
  SCHED.last = w0;
  pumpControl();
  const t = now(), ahead = t + SCHED.look;
  if (transport.playing && SCHED.prevAhead && t > SCHED.prevAhead) {   // window under-run
    SCHED.late++; SCHED.lateMs += (t - SCHED.prevAhead) * 1000;
  }
  /* loop wrap: flush events up to the loop end, jump back, continue */
  const tLoop = transport.loopCrossing(ahead);
  if (tLoop != null) { pumpSched(t, tLoop); transport.wrapLoop(); }
  songAutomate(transport, t + .02);               // scene knob values (SECTION 20)
  pumpSched(t, ahead);
  songFills(transport, t, ahead);
  SCHED.prevAhead = ahead;
  songTick();                                     // "song finished" check (SECTION 20)
  SCHED.ticks++; SCHED.work += performance.now() - w0;
}
/* Worker clock (Blob URL, then data: URL for file:// pages); page timer as fallback. */
(function startClock() {
  const src = `setInterval(() => postMessage(0), ${SCHED.interval});`;
  const urls = [() => URL.createObjectURL(new Blob([src], { type: 'application/javascript' })),
                () => 'data:application/javascript;base64,' + btoa(src)];
  for (const mk of urls) {
    try {
      const w = new Worker(mk());
      w.onmessage = schedTick;
      SCHED.clock = 'worker';
      return;
    } catch (e) { /* try next */ }
  }
  setInterval(schedTick, SCHED.interval);
})();
