/* =============================================================================
 * 9 · STAGE NAVIGATION (pan / zoom / fit)
 * ==========================================================================*/

/* -----------------------------------------------------------------------------
 * CANVAS GESTURES  (mouse, touch and pen through one pointer-event state machine)
 *   1 pointer on background / a module's dead surface   → pan (touch: keeps gliding after release)
 *   2 pointers                                          → pinch-zoom + pan around the fingers
 *   tap on a module body / on the background            → select it / clear selection
 *   Shift+drag, or multi-select mode (▢)                → marquee
 *   wheel · trackpad pinch (ctrl+wheel)                 → zoom around the cursor
 * Interactive children (knobs, jacks, headers, buttons, canvases with their own
 * editing) stop propagation, so whatever reaches the stage is "dead surface".
 * -------------------------------------------------------------------------- */
const ZOOM_MIN = () => UIM.touch ? 0.14 : 0.28, ZOOM_MAX = () => UIM.touch ? 3.2 : 2.2;
const viewUI = { selectMode: false };
const navPtrs = new Map();                 // pointerId → {x, y} for pointers that began on dead surface
let nav = null, flingRaf = 0, tweenRaf = 0;
const NAV_IGNORE = '[data-jack],.kn,.mhead,button,select,input,textarea,label,[contenteditable=true],.sg-scene';
const modOfEl = el => { const me = el && el.closest && el.closest('.mod'); return me ? modules.find(m => m.el === me) : null; };
function stopMotion() { cancelAnimationFrame(flingRaf); cancelAnimationFrame(tweenRaf); flingRaf = tweenRaf = 0; }
/** Zoom about a client-space point (keeps the world point under it fixed). */
function zoomAt(cx, cy, z) {
  const r = stage.getBoundingClientRect(), mx = cx - r.left, my = cy - r.top;
  z = clamp(z, ZOOM_MIN(), ZOOM_MAX());
  view.x = mx - (mx - view.x) * (z / view.z);
  view.y = my - (my - view.y) * (z / view.z);
  view.z = z;
  applyView();
}
/** Smoothly move the camera to {x, y, z} (cancelled by any touch on the canvas). */
function tweenView(to, ms = 300) {
  stopMotion();
  const from = { ...view }, t0 = performance.now();
  const step = t => {
    const k = clamp((t - t0) / ms, 0, 1), e = 1 - Math.pow(1 - k, 3);
    view.x = lerp(from.x, to.x, e); view.y = lerp(from.y, to.y, e);
    view.z = from.z * Math.pow(to.z / from.z, e);          // zoom interpolates geometrically
    applyView();
    tweenRaf = k < 1 ? requestAnimationFrame(step) : 0;
  };
  tweenRaf = requestAnimationFrame(step);
}

stage.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse' && e.button > 1) return;
  if (e.target.closest(NAV_IGNORE)) return;
  stopMotion();
  if (e.shiftKey || (viewUI.selectMode && !navPtrs.size)) { startMarquee(e); return; }
  if (navPtrs.size >= 2) return;
  navPtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  stage.setPointerCapture(e.pointerId);
  if (navPtrs.size === 1) {
    nav = { mode: 'pan', id: e.pointerId, x0: e.clientX, y0: e.clientY, vx0: view.x, vy0: view.y, moved: false, pinched: false,
            mod: modOfEl(e.target), t0: performance.now(), vel: { x: 0, y: 0, t: performance.now() }, touch: e.pointerType !== 'mouse' };
    if (!nav.touch) stage.style.cursor = 'grabbing';
    /* long-press on a module's dead surface = pick it up and move it (touch idiom; works at any zoom) */
    if (nav.touch && nav.mod) {
      const n0 = nav, m0 = nav.mod, ev0 = e;
      nav.lp = setTimeout(() => {
        if (nav !== n0 || n0.moved || n0.mode !== 'pan') return;
        navPtrs.clear(); nav = null;
        if (!selSet.has(m0)) select(m0);
        NATIVE.haptic('medium');
        beginModuleDrag(ev0, m0, false);
      }, 380);
    }
  } else if (nav) {                                          // second finger: switch to pinch
    const [a, b] = [...navPtrs.values()];
    clearTimeout(nav.lp); nav.mode = 'pinch'; nav.pinched = true;
    nav.d0 = Math.hypot(a.x - b.x, a.y - b.y) || 1; nav.z0 = view.z;
    nav.c0 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const r = stage.getBoundingClientRect();
    nav.w0 = { x: (nav.c0.x - r.left - view.x) / view.z, y: (nav.c0.y - r.top - view.y) / view.z };   // world point under the fingers
  }
});
/** Hand a gesture that started on a control over to canvas panning (see knobEl). */
function startPanFrom(pointerId, x, y) {
  stopMotion();
  navPtrs.clear(); navPtrs.set(pointerId, { x, y });
  try { stage.setPointerCapture(pointerId); } catch (e) {}
  nav = { mode: 'pan', id: pointerId, x0: x, y0: y, vx0: view.x, vy0: view.y, moved: true, pinched: false, mod: null,
          t0: performance.now(), vel: { x: 0, y: 0, t: performance.now() }, touch: true };
}
stage.addEventListener('pointermove', e => {
  const pt = navPtrs.get(e.pointerId);
  if (!pt || !nav) return;
  pt.x = e.clientX; pt.y = e.clientY;
  if (nav.mode === 'pan') {
    if (!nav.moved && Math.hypot(e.clientX - nav.x0, e.clientY - nav.y0) < (nav.touch ? 7 : 3)) return;
    if (!nav.moved) { clearTimeout(nav.lp); nav.moved = true; nav.x0 = e.clientX; nav.y0 = e.clientY; nav.vx0 = view.x; nav.vy0 = view.y; }
    view.x = nav.vx0 + (e.clientX - nav.x0);
    view.y = nav.vy0 + (e.clientY - nav.y0);
    const t = performance.now(), dt = Math.max(1, t - nav.vel.t);          // smoothed velocity for the glide
    nav.vel.x = nav.vel.x * .6 + ((e.clientX - (nav.lx == null ? e.clientX : nav.lx)) / dt) * .4;
    nav.vel.y = nav.vel.y * .6 + ((e.clientY - (nav.ly == null ? e.clientY : nav.ly)) / dt) * .4;
    nav.lx = e.clientX; nav.ly = e.clientY; nav.vel.t = t;
    applyView();
  } else if (nav.mode === 'pinch') {
    const [a, b] = [...navPtrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    const r = stage.getBoundingClientRect();
    const z = clamp(nav.z0 * d / nav.d0, ZOOM_MIN(), ZOOM_MAX());
    view.z = z;
    view.x = cx - r.left - nav.w0.x * z;                   // keep the same world point between the fingers
    view.y = cy - r.top  - nav.w0.y * z;
    applyView();
  }
});
function navEnd(e) {
  if (!navPtrs.has(e.pointerId)) return;
  navPtrs.delete(e.pointerId);
  stage.style.cursor = '';
  if (!nav) return;
  clearTimeout(nav.lp);
  if (nav.mode === 'pinch') {
    if (navPtrs.size === 1) {                                // lift one finger: carry on panning with the other
      const [id, pt] = [...navPtrs.entries()][0];
      nav = { mode: 'pan', id, x0: pt.x, y0: pt.y, vx0: view.x, vy0: view.y, moved: true, pinched: true, mod: null,
              t0: performance.now(), vel: { x: 0, y: 0, t: performance.now() }, touch: true };
    } else nav = null;
    return;
  }
  const n = nav; nav = null;
  if (e.type !== 'pointerup') return;
  if (!n.moved && !n.pinched) {                              // a TAP on dead surface
    if (n.mod) select(n.mod);
    else { select(null); patchArm.cancel(); }
    return;
  }
  if (n.touch && n.moved && performance.now() - n.vel.t < 80) {                 // glide
    let vx = n.vel.x * 16, vy = n.vel.y * 16;                                    // px per frame
    if (Math.hypot(vx, vy) > 2) {
      let last = performance.now();
      const step = t => {
        const k = Math.min(3, (t - last) / 16.7); last = t;
        view.x += vx * k; view.y += vy * k; applyView();
        const f = Math.pow(0.94, k); vx *= f; vy *= f;
        flingRaf = Math.hypot(vx, vy) > .4 ? requestAnimationFrame(step) : 0;
      };
      flingRaf = requestAnimationFrame(step);
    }
  }
}
stage.addEventListener('pointerup', navEnd);
stage.addEventListener('pointercancel', navEnd);
/* double-click / double-tap: a module zooms to fit (⤢); empty canvas = fit the whole rack */
stage.addEventListener('dblclick', e => {
  if (e.target.closest('.kn,[data-jack],button,select,input,textarea,canvas,label,[contenteditable=true],#song,#perf,#insp,#stools')) return;
  const m = modOfEl(e.target);
  if (m) { select(m); focusModule(m); } else fitView(true);
});

/**
 * Rubber-band selection. Modules intersecting the rectangle are ADDED to the
 * selection that existed when the drag began (Shift = additive).
 */
function startMarquee(e) {
  const box  = $('#marquee');
  const rect = stage.getBoundingClientRect();
  const base = selectedMods();                     // selection at drag start
  const x0 = e.clientX, y0 = e.clientY;
  stage.setPointerCapture(e.pointerId);
  const mv = ev => {
    const L = Math.min(x0, ev.clientX), T = Math.min(y0, ev.clientY);
    const W = Math.abs(ev.clientX - x0), H = Math.abs(ev.clientY - y0);
    box.style.cssText = `display:block;left:${L - rect.left}px;top:${T - rect.top}px;width:${W}px;height:${H}px`;
    const a = s2w(L, T), b = s2w(L + W, T + H);   // rectangle in scene space
    const hit = modules.filter(m => m.x < b.x && m.x + m.w > a.x && m.y < b.y && m.y + m.hh > a.y);
    selectMany([...base, ...hit.filter(m => !base.includes(m))]);
  };
  const up = () => {
    stage.removeEventListener('pointermove', mv);
    stage.removeEventListener('pointerup', up);
    box.style.display = 'none';
  };
  stage.addEventListener('pointermove', mv);
  stage.addEventListener('pointerup', up);
}

/* wheel = zoom around the cursor (knobs and module canvases keep their own wheel) */
stage.addEventListener('wheel', e => {
  if (e.target.closest('.kn') || e.target.closest('canvas') || e.target.closest('#song,#perf')) return;
  e.preventDefault();
  stopMotion();
  const f = e.ctrlKey ? Math.exp(-e.deltaY * 0.01) : (e.deltaY < 0 ? 1.12 : 0.89);   // trackpad pinch arrives as ctrl+wheel
  zoomAt(e.clientX, e.clientY, view.z * f);
}, { passive: false });

/** Zoom/centre so the whole rack is visible. */
function fitView(animate) {
  if (!modules.length) return;

  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  modules.forEach(m => {
    x0 = Math.min(x0, m.x);          y0 = Math.min(y0, m.y);
    x1 = Math.max(x1, m.x + m.w);    y1 = Math.max(y1, m.y + m.hh);
  });

  const r = stage.getBoundingClientRect(), pad = UIM.compact ? 14 : 50;
  const z = clamp(Math.min((r.width  - pad * 2) / (x1 - x0),
                           (r.height - pad * 2) / (y1 - y0)), ZOOM_MIN(), 1.3);
  const to = { z, x: (r.width  - (x1 - x0) * z) / 2 - x0 * z,
                  y: (r.height - (y1 - y0) * z) / 2 - y0 * z };
  if (animate === true && UIM.touch) tweenView(to, 320);
  else { stopMotion(); Object.assign(view, to); applyView(); }
}

/**
 * Bring one module up close: scale it to the width of the screen (so knobs are
 * finger-sized) and centre it, leaving room for the selection bar. Animated.
 */
function focusModule(m, { zoom } = {}) {
  if (!m || !m.el.isConnected) return;
  const r = stage.getBoundingClientRect();
  const mw = m.el.offsetWidth, mh = m.el.offsetHeight;
  /* room for the floating controls: a pill on top (portrait) / a column on the right (landscape), the selection bar below */
  const padX = UIM.compact ? 10 : 40, top = UIM.compact && !UIM.land ? 58 : 12, bottom = UIM.compact ? 74 : 40, rightPad = UIM.land ? 58 : 0;
  const availW = r.width - padX * 2 - rightPad, availH = r.height - top - bottom;
  let z = zoom || Math.min(availW / mw, availH / mh, 2.4);      // the whole module, as big as fits
  if (!zoom && z < .75) z = Math.min(availW / mw, .75);          // very tall module: prefer legible + scroll
  z = clamp(z, ZOOM_MIN(), ZOOM_MAX());
  const cx = m.x + mw / 2, tall = mh * z > availH;
  const to = { z, x: (r.width - rightPad) / 2 - cx * z,
               y: tall ? top - m.y * z : top + (availH - mh * z) / 2 - m.y * z };
  tweenView(to, 320);
  if (m.type === 'seq' && UIM.compact && !UIM.land && view.z < 1.1) {            // 16 steps in ~390 px: worth a one-time nudge
    try { if (!localStorage.getItem('mod_rot1')) { localStorage.setItem('mod_rot1', '1'); toast('Tip: turn your phone sideways for a bigger step grid'); } } catch (e) {}
  }
}
/** Step the selection to the previous / next module in left→right (then top→bottom) order. */
function stepModule(dir) {
  const list = [...modules].sort((a, b) => (a.x - b.x) || (a.y - b.y));
  if (!list.length) return;
  const i = list.indexOf(selMod);
  const m = list[(i < 0 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length)];
  select(m); focusModule(m);
}
