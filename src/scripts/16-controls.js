/* =============================================================================
 * 17 · TOOLBAR & KEYBOARD
 * ==========================================================================*/

/* share: encode the rack into the URL hash. Desktop = copy the link; phones = system share sheet;
   native wrapper without a public URL (MODULAR_CONFIG.shareBase) = share the patch as a .json file. */
$('#pshare').onclick = async () => {
  if (!modules.length) return toast('nothing to share');
  try {
    const patch = patchBlob(curPatch || 'modular-patch');
    if (NATIVE.isNative && !NATIVE.shareBase) {
      const nm = curPatch || 'modular-patch';
      if (SAMPLE_ASSETS.hasRefs(patch)) await SAMPLE_ASSETS.exportPatch(patch, nm);
      else await NATIVE.saveFile(new Blob([JSON.stringify(patch)], { type: 'application/json' }),
                                 nm.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') + '.modular.json');
      return;
    }
    if (SAMPLE_ASSETS.hasRefs(patch) && !await uiConfirm('Links cannot contain sample audio. Share a reference-only link? It will play only where those samples already exist. Use “portable patch” to include them.', { ok: 'Share link' })) return;
    const url = await SHARE.makeUrl();
    if (UIM.touch && (NATIVE.isNative || navigator.share)) {
      try { await NATIVE.share({ title: 'MODULAR patch', text: curPatch ? 'My MODULAR patch “' + curPatch + '”' : 'A MODULAR patch', url }); return; }
      catch (e) { if (e && (e.name === 'AbortError' || /cancel|dismiss/i.test(String(e.message || e)))) return; }
    }
    const copied = await SHARE.copy(url);
    const kb = (url.length / 1024).toFixed(1);
    toast((copied ? 'link copied · ' : 'link ready · ') + kb + ' KB' +
          (url.length > 8000 ? ' (long — some apps may truncate it)' : ''));
  } catch (e) { toast('could not build link'); console.error(e); }
};
/* Pasting a link into a tab that is already running: load it (undoable). */
window.addEventListener('hashchange', async () => {
  if (!/^#p=/.test(location.hash)) return;
  try {
    const patch = await SHARE.decode(location.hash);
    window.history.replaceState(null, '', location.href.split('#')[0]);   // tidy the URL
    if (patch) { curPatch = null; deserialize(patch); toast('loaded shared patch · Ctrl+Z to undo'); }
  } catch (e) { toast('bad share link: ' + e.message); }
});


/* ---- transport buttons ---- */
$('#play').onclick = () => (transport.playing ? transport.stop() : transport.play());
$('#stop').onclick = () => transport.stop(true);          // stop + rewind
/* UI follows the transport, never the other way round */
transport.on('play',  () => { $('#play').classList.add('on');    $('#play').textContent = '❙❙'; });
transport.on('stop',  () => { $('#play').classList.remove('on'); $('#play').textContent = '▶';  });
transport.on('tempo', ({ bpm }) => { $('#bpm').value = bpm; });
/* BPM: type a value, or drag the field vertically (undoable via userTempo). */
const bpmEl = $('#bpm');
bpmEl.addEventListener('change', () => userTempo(+bpmEl.value));
bpmEl.addEventListener('pointerdown', e => {
  const y0 = e.clientY, v0 = transport.bpm;
  bpmEl.setPointerCapture(e.pointerId);
  const mv = ev => userTempo(Math.round(v0 - (ev.clientY - y0) / 3));
  const up = () => { bpmEl.removeEventListener('pointermove', mv);
                     bpmEl.removeEventListener('pointerup', up); };
  bpmEl.addEventListener('pointermove', mv);
  bpmEl.addEventListener('pointerup', up);
});

$('#mvol').addEventListener('input', e => { if (ENGINE.masterGain) setAP(ENGINE.masterGain.gain, +e.target.value, .02); });

$('#fit').onclick  = () => fitView(true);
$('#help').onclick = () => $('#helpov').classList.remove('hide');
$('#helpclose').onclick = () => $('#helpov').classList.add('hide');


/* new toolbar buttons */
$('#kbd').onclick     = () => noteInput.setQwerty(!noteInput.qwerty);
$('#midi').onclick    = () => noteInput.enableMidi();
$('#learn').onclick   = () => noteInput.setLearn(!noteInput.learn);
$('#songbtn').onclick = () => songUI.toggle();
$('#bounce').onclick  = () => exportUI.open();
$('#perfbtn').onclick = () => perfUI.toggle();
$('#mastbtn').onclick = () => masterUI.toggle();




/** Is a modal overlay (splash, help, library, bounce) visible? */
const anyDialogOpen = () => [...document.querySelectorAll('.ov')].some(o => !o.classList.contains('hide'));
/** Esc: close library/help/bounce dialogs and the song panel, leave piano/learn modes, deselect. */
function closeAllPanels() {
  $('#libov').classList.add('hide'); $('#helpov').classList.add('hide');
  exportUI.close();                                    // refuses while a render is running
  songUI.close();
  perfUI.close();
  masterUI.toggle(false);
  if (noteInput.qwerty) noteInput.setQwerty(false);
  if (noteInput.learn)  noteInput.setLearn(false);
  if (document.activeElement && isTextTarget(document.activeElement)) document.activeElement.blur();
  select(null);
}
window.addEventListener('keydown', e => {
  if (HEADLESS) return;                                // never react during an offline render
  if (e.key === 'Escape') { closeAllPanels(); return; }
  if (isTextTarget(e.target)) return;                  // never steal keys from fields
  if (anyDialogOpen()) return;                         // splash/help/library/bounce are modal for shortcuts
  if (noteInput.handleKeyDown(e)) return;              // computer-keyboard piano (when enabled)
  const mod = e.ctrlKey || e.metaKey;
  const k   = e.key.toLowerCase();
  if (e.code === 'Space') {
    e.preventDefault();
    transport.playing ? transport.stop() : transport.play();
  }
  /* ---- editing ---- */
  else if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? history.redo() : history.undo(); }
  else if (mod && k === 'y') { e.preventDefault(); history.redo(); }
  else if (mod && k === 'a') { e.preventDefault(); selectMany(modules); }
  else if (mod && k === 'd') {
    e.preventDefault();
    duplicateModules(selectedMods(), { cables: e.shiftKey ? 'both' : null });
  }
  else if (mod && k === 's') { e.preventDefault(); $('#psave').click(); }
  else if (mod) { return; }                            // Ctrl/Cmd+C/X/V → clipboard events
  /* ---- navigation / panels ---- */
  else if (k === 'f') fitView(true);
  else if (k === 'h') $('#helpov').classList.toggle('hide');
  else if (k === 'l') $('#plib').click();
  else if (k === 's') songUI.toggle();
  else if (k === 'p') perfUI.toggle();
  else if (k === 'm') masterUI.toggle();
  else if (k === 'e') $('#bounce').click();
  else if (k === 'k') noteInput.setQwerty(true);       // (when piano keys are on, K plays a note instead)
  else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (selConn) disconnect(selConn);
    else removeModules(selectedMods());
  }
});

window.addEventListener('resize', () => { wiresDirty = true; });
