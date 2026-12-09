/* =============================================================================
 * 15 · PATCH LIBRARY
 * -----------------------------------------------------------------------------
 * Patches live in localStorage under LIB_KEY as { name: patchObject }.
 * A rolling autosave of the working rack is kept under SESS_KEY.
 * Nothing ever leaves the machine; import/export use ordinary file downloads.
 * ==========================================================================*/
const LIB_KEY  = 'mod_patches';
const SESS_KEY = 'mod_session';

/** Name of the patch currently loaded from the library (null for built-ins). */
let curPatch = null;

function libRead() {
  /* null-prototype copy: names like "__proto__" or "constructor" are ordinary keys */
  const u = Object.create(null);
  try {
    const o = JSON.parse(localStorage.getItem(LIB_KEY) || '{}');
    if (o && typeof o === 'object' && !Array.isArray(o))
      for (const k of Object.keys(o)) if (o[k] && typeof o[k] === 'object') u[k] = o[k];
  } catch (e) { /* unreadable library = empty */ }
  return u;
}
function libWrite(u) {
  try { localStorage.setItem(LIB_KEY, JSON.stringify(u)); }
  catch (e) { toast('storage full — export instead'); }
}

/** serialize() plus name/date metadata. */
function patchBlob(name) {
  const d = serialize();
  d.name = name;
  d.date = Date.now();
  return d;
}

/** "foo" -> "foo 2" if "foo" is taken. */
function uniqueName(n, u) {
  let x = n, i = 2;
  while (u[x]) x = n + ' ' + (i++);
  return x;
}

/** Download any object as a .json file. */
function dl(obj, filename) {
  return NATIVE.saveFile(new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' }), filename);
}

function fdate(t) {
  return t ? new Date(t).toLocaleString(undefined,
    { month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' }) : '—';
}

/** Rebuild the toolbar dropdown from BUILTIN + localStorage. */
function refreshPresets() {
  const s = $('#presets');
  s.innerHTML = '';

  const g1 = h('optgroup'); g1.label = 'built-in';
  Object.keys(BUILTIN).forEach(k => {
    const o = h('option'); o.value = 'b:' + k; o.textContent = k; g1.appendChild(o);
  });
  s.appendChild(g1);

  const u = libRead(), ks = Object.keys(u).sort();
  if (ks.length) {
    const g2 = h('optgroup'); g2.label = 'saved';
    ks.forEach(k => { const o = h('option'); o.value = 'u:' + k; o.textContent = k; g2.appendChild(o); });
    s.appendChild(g2);
  }
  if (curPatch && u[curPatch]) s.value = 'u:' + curPatch;
}

function loadUser(name) {
  const u = libRead();
  if (!u[name]) return;
  curPatch = name;
  deserialize(u[name]);
  refreshPresets();
  renderLib();
  toast('loaded "' + name + '"');
}

/** Redraw the library modal contents. */
function renderLib() {
  /* built-in racks */
  const gb = $('#libbuilt');
  gb.innerHTML = '';
  Object.keys(BUILTIN).forEach(k => {
    const b = h('button', null, '◈ ' + k);
    b.onclick = () => {
      curPatch = null;
      loadBuiltin(k);
      refreshPresets();
      $('#libov').classList.add('hide');
    };
    gb.appendChild(b);
  });

  /* saved patches (filtered by the search box) */
  const u  = libRead();
  const q  = ($('#libsearch').value || '').toLowerCase();
  const ks = Object.keys(u).sort().filter(k => k.toLowerCase().includes(q));

  $('#libcount').textContent = '(' + Object.keys(u).length + ')';
  SAMPLE_ASSETS.stats().then(s => {
    const mb = s.bytes / (1024 * 1024);
    $('#libassets').textContent = `(${s.count} · ${mb < 10 ? mb.toFixed(1) : mb.toFixed(0)} MB)`;
  }).catch(() => { $('#libassets').textContent = '(unavailable)'; });

  const list = $('#liblist');
  list.innerHTML = '';

  if (!ks.length) {
    list.appendChild(h('div', 'lempty',
      Object.keys(u).length ? 'no matches' : 'nothing saved yet — hit “save current as…”'));
    return;
  }

  ks.forEach(k => {
    const d   = u[k];
    const row = h('div', 'lrow' + (k === curPatch ? ' cur' : ''));

    const nm = ht('div', 'lname', k);                    // text only: names come from files/prompts
    nm.title = 'click to load';
    nm.onclick = () => { loadUser(k); $('#libov').classList.add('hide'); };

    const nMods = Array.isArray(d.mods) ? d.mods.length : 0, nCs = Array.isArray(d.cs) ? d.cs.length : 0;
    const bpm = Number.isFinite(+d.bpm) && +d.bpm > 0 ? Math.round(+d.bpm) : '?';
    const meta = ht('div', 'lmeta', `${nMods} mod · ${nCs} cbl · ${bpm} bpm · ${fdate(+d.date)}`);

    const acts = h('div', 'lacts');
    const mk = (label, title, fn) => {
      const b = h('button', null, label);
      b.title = title; b.onclick = fn;
      acts.appendChild(b);
    };

    mk('load', 'load this patch', () => { loadUser(k); $('#libov').classList.add('hide'); });

    mk('⤓', 'overwrite with the current rack', async () => {
      if (!await uiConfirm('Overwrite “' + k + '” with the current rack?', { ok: 'Overwrite' })) return;
      const uu = libRead(); uu[k] = patchBlob(k); libWrite(uu);
      curPatch = k; refreshPresets(); renderLib();
      toast('overwrote "' + k + '"');
    });

    mk('✎', 'rename', async () => {
      let n = await uiPrompt('Rename patch:', k, { ok: 'Rename' });
      if (!n || !(n = n.trim()) || n === k) return;
      const uu = libRead();
      if (uu[n] && !await uiConfirm('“' + n + '” exists — replace it?', { ok: 'Replace', danger: true })) return;
      uu[n] = uu[k]; uu[n].name = n; delete uu[k];
      libWrite(uu);
      if (curPatch === k) curPatch = n;
      refreshPresets(); renderLib();
    });

    mk('⧉', 'duplicate', () => {
      const uu = libRead(), n = uniqueName(k + ' copy', uu);
      uu[n] = JSON.parse(JSON.stringify(uu[k]));
      uu[n].name = n;
      libWrite(uu); refreshPresets(); renderLib();
    });

    mk('↧', SAMPLE_ASSETS.hasRefs(d) ? 'export portable patch with its samples' : 'export this patch', async () => {
      try {
        if (SAMPLE_ASSETS.hasRefs(d)) { await SAMPLE_ASSETS.exportPatch(d, k); toast('portable patch exported'); }
        else await dl(d, k.replace(/[^\w\-]+/g, '_') + '.json');
      } catch (e) { console.error(e); toast('export failed: ' + (e.message || e)); }
    });

    mk('✕', 'delete', async () => {
      if (!await uiConfirm('Delete “' + k + '”?', { ok: 'Delete', danger: true })) return;
      const uu = libRead(); delete uu[k]; libWrite(uu);
      if (curPatch === k) curPatch = null;
      refreshPresets(); renderLib();
    });

    row.append(nm, meta, acts);
    list.appendChild(row);
  });
}

/** Prompt for a name and store the current rack under it. */
async function saveAs(defName) {
  const u = libRead();
  let n = await uiPrompt('Patch name (an existing name is overwritten):', defName || curPatch || 'my patch', { ok: 'Save' });
  if (!n || !(n = n.trim())) return;

  const existed = !!u[n];
  if (existed && !await uiConfirm('“' + n + '” exists — overwrite?', { ok: 'Overwrite', danger: true })) return;

  u[n] = patchBlob(n);
  libWrite(u);
  curPatch = n;
  refreshPresets(); renderLib();
  toast((existed ? 'overwrote' : 'saved') + ' "' + n + '"');
}

/** Accept either a single patch file or a whole exported bundle. */
function importObj(o, fname) {
  const u = libRead();

  if (o && o.patches) {                         // bundle
    let n = 0;
    Object.entries(o.patches).forEach(([k, v]) => {
      const nm = uniqueName(k, u);
      v.name = nm; u[nm] = v; n++;
    });
    libWrite(u);
    toast('imported ' + n + ' patches');

  } else if (o && o.mods) {                     // single patch
    const nm = uniqueName(o.name || fname.replace(/\.json$/i, '') || 'imported', u);
    o.name = nm; u[nm] = o;
    libWrite(u);
    toast('imported "' + nm + '"');

  } else {
    toast('unrecognised file');
    return;
  }
  refreshPresets(); renderLib();
}

/* ---- library UI wiring ---- */
$('#presets').addEventListener('change', e => {
  const v = e.target.value;
  if (v.startsWith('b:')) { curPatch = null; loadBuiltin(v.slice(2)); }
  else loadUser(v.slice(2));
});

/* toolbar save: silent overwrite if we're working on a saved patch */
$('#psave').onclick = () => {
  if (curPatch && libRead()[curPatch]) {
    const u = libRead();
    u[curPatch] = patchBlob(curPatch);
    libWrite(u);
    renderLib();
    toast('saved "' + curPatch + '"');
  } else {
    saveAs();
  }
};

$('#plib').onclick      = () => { renderLib(); $('#libov').classList.remove('hide'); $('#libsearch').focus(); };
$('#libclose').onclick  = () => $('#libov').classList.add('hide');
$('#libsearch').addEventListener('input', renderLib);
$('#libsaveas').onclick = () => saveAs('');
$('#libimport').onclick = () => $('#pfile').click();

$('#libexportall').onclick = async () => {
  const u = libRead();
  if (!Object.keys(u).length) return toast('library is empty');
  try {
    const sampled = Object.values(u).some(p => SAMPLE_ASSETS.hasRefs(p));
    if (sampled) { await SAMPLE_ASSETS.exportLibrary(u); toast('portable library exported'); }
    else await dl({ type:'modular-bundle', v:1, date:Date.now(), patches:u }, 'modular-library.json');
  } catch (e) { console.error(e); toast('library export failed: ' + (e.message || e)); }
};

$('#librestore').onclick = () => {
  try {
    const s = JSON.parse(localStorage.getItem(SESS_KEY) || 'null');
    if (!s) return toast('no session found');
    curPatch = null;
    deserialize(s);
    $('#libov').classList.add('hide');
    toast('session restored');
  } catch (e) { toast('session unreadable'); }
};

$('#libprune').onclick = async () => {
  const keep = new Set(SAMPLE_ASSETS.refs(serialize()).map(a => a.hash)), u = libRead();
  Object.values(u).forEach(p => SAMPLE_ASSETS.refs(p).forEach(a => keep.add(a.hash)));
  try { const s = JSON.parse(localStorage.getItem(SESS_KEY) || 'null'); SAMPLE_ASSETS.refs(s).forEach(a => keep.add(a.hash)); } catch (e) {}
  if (!await uiConfirm('Delete local samples not referenced by the current rack, saved patches, or session?', { ok: 'Clean up', danger: true })) return;
  try { const n = await SAMPLE_ASSETS.prune(keep); renderLib(); toast(n ? `deleted ${n} unused sample${n === 1 ? '' : 's'}` : 'no unused samples'); }
  catch (e) { toast('sample cleanup failed'); }
};

$('#libwipe').onclick = async () => {
  if (!await uiConfirm('Delete ALL saved patches? (export first!)', { ok: 'Delete all', danger: true })) return;
  localStorage.removeItem(LIB_KEY);
  curPatch = null;
  refreshPresets(); renderLib();
};

$('#undo').onclick = () => history.undo();
$('#redo').onclick = () => history.redo();
/* clear = one undoable step */
$('#clr').onclick = async () => {
  if (!await uiConfirm('Clear the whole rack? (you can undo this)', { ok: 'Clear', danger: true })) return;
  history.replace('clear rack', () => { clearPatch(); P_init(); });
  settleRack(60);
};

$('#pfile').addEventListener('change', async e => {
  for (const f of [...e.target.files]) {
    try {
      const patch = /\.modular$/i.test(f.name) ? await SAMPLE_ASSETS.importPatch(f) : JSON.parse(await f.text());
      importObj(patch, f.name);
      if (/\.modular$/i.test(f.name)) toast('portable patch and samples imported');
    } catch (x) { console.error(x); toast('bad file: ' + f.name + ' · ' + (x.message || x)); }
  }
  e.target.value = '';
});

/* rolling autosave of the working rack (recoverable from the library modal) */
setInterval(() => {
  if (!modules.length) return;
  try { localStorage.setItem(SESS_KEY, JSON.stringify(patchBlob(curPatch || 'session'))); }
  catch (e) { /* quota — ignore */ }
}, 20000);
