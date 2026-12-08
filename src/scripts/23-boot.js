/* =============================================================================
 * 18 · BOOT
 * -----------------------------------------------------------------------------
 * Called from a splash-screen button (a user gesture is required before audio
 * can start). Order matters: buffers and the worklet must exist before any
 * module is built.
 * ==========================================================================*/
async function boot(which) {
  if (ENGINE.ac) return;                           // already booted (double click on the splash)
  startAudio();                                    // synchronous part of the click = user gesture
  await ENGINE.init({ workletSrc: WORKLET_SRC });  // noise, wavetables, worklets

  refreshPresets();
  $('#splash').classList.add('hide');

  if (which === 'session') {                       // "continue where you left off" (after a latency change)
    try { curPatch = null; deserialize(JSON.parse(localStorage.getItem(SESS_KEY))); }
    catch (e) { console.error(e); toast('session could not be restored'); loadBuiltin('init'); which = 'init'; }
  }
  else if (which === 'shared' && sharedPatch) {
    curPatch = null;
    try { deserialize(sharedPatch); }
    catch (e) { console.error(e); toast('shared patch could not be loaded: ' + e.message); loadBuiltin('init'); which = 'init'; }
  }
  else { loadBuiltin(which); $('#presets').value = 'b:' + which; }
  history.clear();                         // the initial load is not an undo step

  setTimeout(() => { if (which !== 'init') transport.play(); }, 350);
  toast(ENGINE.hasWorklet ? 'ready · worklet dsp online' : 'ready · fallback dsp');
}

/* ---- a share link on first load: add a splash button for it ---- */
let sharedPatch = null;
(async () => {
  if (!/^#p=/.test(location.hash)) return;
  try {
    sharedPatch = await SHARE.decode(location.hash);
    window.history.replaceState(null, '', location.href.split('#')[0]);
  } catch (e) { toast('bad share link: ' + e.message); return; }
  if (!sharedPatch) return;
  const b = h('button', null, '⇩ Open shared patch');
  b.dataset.p = 'shared';
  b.style.cssText = 'border-color:var(--acc);box-shadow:0 0 14px rgba(34,211,238,.35)';
  b.onclick = () => boot('shared');
  $('#splash .big').prepend(b);
})();
/* ---- reloaded to apply a new latency mode: offer to continue the saved rack ---- */
try {
  if (sessionStorage.getItem('mod_resume') && localStorage.getItem(SESS_KEY)) {
    sessionStorage.removeItem('mod_resume');
    const b = h('button', null, '⟲ Continue where you left off');
    b.dataset.p = 'session';
    b.style.cssText = 'border-color:var(--acc);box-shadow:0 0 14px rgba(34,211,238,.35)';
    $('#splash .big').prepend(b);
  }
} catch (e) { /* storage unavailable */ }
document.querySelectorAll('#splash [data-p]').forEach(b => (b.onclick = () => boot(b.dataset.p)));
