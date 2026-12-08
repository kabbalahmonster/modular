/* =============================================================================
 * 9.5 · CLIPBOARD
 * ==========================================================================*/
 const clip = { data: null, pasteN: 0 };            // in-memory fallback + stagger counter
const ptr  = { x: 0, y: 0, over: false, moved: true };
stage.addEventListener('pointermove',  e => { ptr.x = e.clientX; ptr.y = e.clientY; ptr.over = true; ptr.moved = true; });
stage.addEventListener('pointerleave', () => { ptr.over = false; });
const isTextTarget = t => !!t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
/** Build the clipboard fragment for the current selection (null if empty). */
function copyFragment() {
  const mods = selectedMods();
  if (!mods.length) return null;
  const frag = exportFragment(mods);               // internal cables only
  frag.app = 'modular';
  return frag;
}
/**
 * Paste a fragment at the pointer (or view centre when the pointer is elsewhere).
 * Repeated pastes without moving the pointer cascade by 24px.
 */
function pasteFragment(frag) {
  const r = stage.getBoundingClientRect();
  const p = ptr.over ? s2w(ptr.x, ptr.y) : s2w(r.left + r.width / 2, r.top + r.height / 3);
  if (ptr.moved) clip.pasteN = 0;
  const off = clip.pasteN++ * 24;
  ptr.moved = false;
  let res = null;
  try {
    history.run('paste', () => { res = importFragment(frag, { at: { x: p.x + off, y: p.y + off } }); });
  } catch (err) { toast('cannot paste that'); return; }
  if (!res || !res.modules.length) return toast('nothing to paste');
  selectMany(res.modules);
  toast('pasted ' + res.modules.length + ' module' + (res.modules.length > 1 ? 's' : ''));
}
/* Native events: fire for Ctrl/Cmd+C/X/V and the browser's Edit menu.
   (Safari only fires `copy` when something is selected; use Edit → Copy there.) */
window.addEventListener('copy', e => {
  if (isTextTarget(e.target)) return;
  const frag = copyFragment();
  if (!frag) return;
  e.preventDefault();
  e.clipboardData.setData('text/plain', JSON.stringify(frag));
  clip.data = frag; clip.pasteN = 0;
  toast('copied ' + frag.mods.length + ' module' + (frag.mods.length > 1 ? 's' : ''));
});
window.addEventListener('cut', e => {
  if (isTextTarget(e.target)) return;
  const frag = copyFragment();
  if (!frag) return;
  e.preventDefault();
  e.clipboardData.setData('text/plain', JSON.stringify(frag));
  clip.data = frag; clip.pasteN = 0;
  removeModules(selectedMods());                   // one undo step
  toast('cut ' + frag.mods.length + ' module' + (frag.mods.length > 1 ? 's' : ''));
});
window.addEventListener('paste', e => {
  if (isTextTarget(e.target)) return;
  let frag = null;
  try {                                            // system clipboard first (cross-tab)
    const o = JSON.parse(e.clipboardData.getData('text/plain'));
    if (o && Array.isArray(o.mods)) frag = o;
  } catch (_) { /* not our JSON */ }
  frag = frag || clip.data;
  if (!frag) return;
  e.preventDefault();
  pasteFragment(frag);
});
