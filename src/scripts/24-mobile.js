/* =============================================================================
 * 25 · MOBILE & NATIVE LAYER
 * -----------------------------------------------------------------------------
 * Everything that turns the desktop rack into a phone / tablet app. The desktop
 * UI is unchanged: nothing here runs its layout code unless UIM.compact is set.
 *
 *   25.1  layout:    re-parent toolbar pieces into the dock / "More" sheet, stage tools
 *   25.2  sheets:    Rack (module list) · Add (module picker) · More (project, export, audio)
 *   25.3  popovers:  knob editor (slider · reset · cable depths), jack cables, tempo + tap tempo,
 *                    the value bubble that floats above a finger while turning a knob
 *   25.4  piano:     multi-touch on-screen keyboard feeding every KEYS module
 *   25.5  lifecycle: iOS audio session, interruption / resume, wake lock, lock-screen controls
 *   25.6  gestures:  synthesised double-tap, swipe-to-dismiss, tap-outside-to-close
 *
 * Every piece degrades gracefully on desktop (most are simply never opened).
 * ==========================================================================*/

/* ---------------------------------------------------------------- 25.1 layout */
const homes = new Map();                               // element → comment marker where it lives on desktop
function moveInto(el, host) {
  if (!el || !host || el.parentNode === host) return;
  if (!homes.has(el)) { const ph = document.createComment('home:' + (el.id || '')); el.parentNode.insertBefore(ph, el); homes.set(el, ph); }
  host.appendChild(el);
}
function moveHome(el) { const ph = homes.get(el); if (el && ph && ph.parentNode && el.parentNode !== ph.parentNode) ph.parentNode.insertBefore(el, ph); }

const HAS_MIDI = typeof navigator.requestMIDIAccess === 'function';
const mobileLayout = (() => {
  const host = n => document.querySelector('.mhost[data-host=' + n + ']');
  const PLACE = [                                      // element id → More-sheet section
    ['g-patch', 'patch'], ['clr', 'patch'], ['bounce', 'export'], ['g-rec', 'export'],
    ['perfbtn', 'audio'], ['midi', 'midi'], ['learn', 'midi'], ['fit', 'view'], ['help', 'view']
  ];
  /* terse toolbar labels read better spelled out once they sit in a list of big buttons */
  const LABELS = { psave: 'Save', plib: 'Library…', pshare: 'Share…', clr: 'New / clear', bounce: '⬇  Export track…', rec: '● Record',
                   perfbtn: 'Engine performance', midi: 'Enable MIDI', learn: 'MIDI learn', fit: '⤢  Show whole rack', help: '?  Help & gestures' };
  let volLabel = null, installBtn = null;
  const relabel = (id, on) => {
    const el = document.getElementById(id); if (!el) return;
    if (on) { if (el.dataset.orig == null) el.dataset.orig = el.textContent; el.textContent = LABELS[id]; }
    else if (el.dataset.orig != null) { el.textContent = el.dataset.orig; delete el.dataset.orig; }
  };
  function apply(on) {
    Object.keys(LABELS).forEach(id => relabel(id, on));
    if (on) {
      PLACE.forEach(([id, hname]) => moveInto(document.getElementById(id), host(hname)));
      if (!volLabel) {
        volLabel = h('div', 'vol-l', '<span class="lbl">Monitor volume</span><span class="lbl" style="color:var(--dim)">does not change exports</span>');
      }
      host('audio').prepend(volLabel);
      moveInto($('#mvol'), host('audio'));
      host('audio').insertBefore($('#mvol'), $('#perfbtn'));
      moveInto($('#meter'), $('#bar'));
      moveInto($('#insp'), $('#stage'));
      $('#sec-midi').classList.toggle('hide', !HAS_MIDI);
      /* install as an app */
      const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone || NATIVE.isNative;
      if (!standalone && !installBtn) {
        installBtn = h('div', 'note hint-install', IS_IOS_UA
          ? 'Install: tap <b>Share</b> in Safari, then <b>Add to Home Screen</b> — MODULAR then runs full-screen like a native app.'
          : 'Tip: use your browser’s <b>Install app</b> / <b>Add to Home Screen</b> to run MODULAR full-screen.');
        host('view').appendChild(installBtn);
        if (deferredInstall) showInstallButton();
      }
    } else {
      ['g-patch', 'clr', 'bounce', 'g-rec', 'perfbtn', 'midi', 'learn', 'fit', 'help', 'mvol', 'meter', 'insp'].forEach(id => moveHome(document.getElementById(id)));
      volLabel && volLabel.remove();
    }
    $('#bpm').readOnly = !!on;                         // tap opens the tempo popover instead of the keyboard
  }
  return { apply };
})();
const IS_IOS_UA = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function syncVisualViewport() {
  const vv = window.visualViewport;
  document.documentElement.style.setProperty('--vvh', Math.round(vv ? vv.height : innerHeight) + 'px');
}
syncVisualViewport();
if (window.visualViewport) {
  visualViewport.addEventListener('resize', syncVisualViewport);
  visualViewport.addEventListener('scroll', syncVisualViewport);
}
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; showInstallButton(); });
window.addEventListener('appinstalled', () => { deferredInstall = null; document.querySelectorAll('.install-btn').forEach(b => b.remove()); });
function showInstallButton() {
  const hst = document.querySelector('.mhost[data-host=view]');
  if (!hst || hst.querySelector('.install-btn')) return;
  const b = h('button', 'install-btn', '⤓  Install app');
  b.onclick = async () => { if (!deferredInstall) return; deferredInstall.prompt(); try { await deferredInstall.userChoice; } catch (e) {} deferredInstall = null; b.remove(); };
  hst.prepend(b);
}

/* one-thumb view controls */
document.querySelectorAll('#stools [data-i]').forEach(b => { b.innerHTML = icon(b.dataset.i); });
$('#tfit').onclick = () => fitView(true);
const zoomBy = f => {
  const r = stage.getBoundingClientRect(), mx = r.width / 2, my = r.height / 2;
  const z = clamp(view.z * f, ZOOM_MIN(), ZOOM_MAX());
  tweenView({ z, x: mx - (mx - view.x) * (z / view.z), y: my - (my - view.y) * (z / view.z) }, 200);
};
$('#tzin').onclick = () => zoomBy(1.45);
$('#tzout').onclick = () => zoomBy(1 / 1.45);
function setSelectMode(on) {
  viewUI.selectMode = !!on;
  $('#tsel').classList.toggle('on', viewUI.selectMode);
  $('#tsel').setAttribute('aria-pressed', String(viewUI.selectMode));
  if (on) toast('multi-select: tap headers, or drag a box on the background');
  showInsp();
}
$('#tsel').onclick = () => setSelectMode(!viewUI.selectMode);
$('#eadd').onclick = () => sheet.open('add');
$('#insp').addEventListener('pointerdown', e => e.stopPropagation());
$('#stools').addEventListener('pointerdown', e => e.stopPropagation());
$('#patchhint').addEventListener('pointerdown', e => e.stopPropagation());

/* ------------------------------------------------------------------ 25.2 sheets */
const sheet = (() => {
  const el = $('#sheet'), ov = $('#sheetov'), body = el.querySelector('.sh-body');
  const TITLES = { rack: 'Rack', add: 'Add module', connections: 'Connections', more: 'More' };
  let cur = null, hideT = 0;
  let connectionModule = null;
  const views = { rack: $('#sv-rack'), add: $('#sv-add'), connections: $('#sv-connections'), more: $('#sv-more') };
  const storedList = key => {
    try { const x = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(x) ? x.filter(t => DEFS[t]) : []; }
    catch (e) { return []; }
  };
  const storeList = (key, list) => { try { localStorage.setItem(key, JSON.stringify(list)); } catch (e) {} };

  /* --- Rack: every module in the patch, left → right --- */
  function buildRack() {
    const v = views.rack; v.innerHTML = '';
    if (!modules.length) {
      v.appendChild(h('div', 'rk-empty', 'The rack is empty.<br>Add a module to get started.'));
      const b = h('button', 'tg', '＋ Add a module'); b.style.cssText = 'display:block;margin:0 auto;min-height:48px;padding:0 22px;font-size:14px';
      b.onclick = () => open('add'); v.appendChild(b);
      return;
    }
    const tools = h('div', 'rk-tools');
    const fit = h('button', null, '⤢  Show whole rack'); fit.onclick = () => { close(); fitView(true); };
    tools.appendChild(fit); v.appendChild(tools);
    [...modules].sort((a, b) => (a.x - b.x) || (a.y - b.y)).forEach(m => {
      const row = h('div', 'rk-row');
      const b = h('button', 'rk' + (selSet.has(m) ? ' sel' : ''));
      b.style.setProperty('--mc', m.def.color);
      const nin = m.ins.reduce((n, j) => n + j.conns.length, 0) + m.plist.reduce((n, p) => n + p.conns.length, 0);
      const cables = conns.filter(c => c.from.m === m || c.to.m === m).length;
      b.innerHTML = `<span class="g">${m.def.glyph}</span><span class="nm"><b>${esc(m.el.querySelector('.ttl').textContent)}</b>` +
                    `<small>${esc(m.def.desc || '')}</small></span><span class="go">›</span>`;
      b.title = nin + ' cables in';
      b.onclick = () => { close(); select(m); focusModule(m); };
      const cx = h('button', 'rk-cx', `<b>${cables}</b><span>cable${cables === 1 ? '' : 's'}</span>`);
      cx.setAttribute('aria-label', `Browse ${cables} connections for ${m.def.name}`);
      cx.disabled = !cables;
      cx.onclick = () => openConnections(m);
      row.append(b, cx); v.appendChild(row);
    });
  }
  /* --- Connections: readable routing list for one module (essential on dense phone patches). --- */
  function buildConnections(m) {
    const v = views.connections; v.innerHTML = '';
    if (!m || !modules.includes(m)) { v.appendChild(h('div', 'rk-empty', 'That module is no longer in the rack.')); return; }
    const head = h('div', 'cx-head', `<span class="g" style="color:${m.def.color}">${m.def.glyph}</span><span><b>${esc(m.el.querySelector('.ttl').textContent)}</b><small>${esc(m.def.desc || '')}</small></span>`);
    v.appendChild(head);
    const list = conns.filter(c => c.from.m === m || c.to.m === m);
    if (!list.length) { v.appendChild(h('div', 'rk-empty', 'No cables connected yet. Tap an output, then tap a destination to patch.')); return; }
    list.forEach(c => {
      const outgoing = c.from.m === m;
      const local = outgoing ? c.from.j.label : (c.to.p ? c.to.p.label : c.to.j.label);
      const otherM = outgoing ? c.to.m : c.from.m;
      const remote = outgoing ? (c.to.p ? c.to.p.label : c.to.j.label) : c.from.j.label;
      const row = h('div', 'cx-row');
      const show = h('button', 'cx-main');
      show.innerHTML = `<span class="cx-dir">${outgoing ? 'OUT →' : 'IN ←'}</span><span class="cx-route"><b>${esc(local)}</b><small>${esc(otherM.el.querySelector('.ttl').textContent)} · ${esc(remote)}</small></span><span class="cx-depth">${c.kind === 'sig' ? c.amount.toFixed(2) : 'TRIG'}</span>`;
      show.onclick = () => { close(); selectConn(c); focusModule(m); };
      const cut = h('button', 'cx-cut', '✕'); cut.setAttribute('aria-label', 'Unplug cable');
      cut.onclick = () => { disconnect(c); NATIVE.haptic('medium'); buildConnections(m); };
      row.append(show, cut); v.appendChild(row);
    });
  }
  function openConnections(m) { connectionModule = m; open('connections'); }
  /* --- Add: module picker --- */
  function buildAdd() {
    const v = views.add; v.innerHTML = '';
    const names = { sound: 'Sound sources', control: 'Control & modulation', fx: 'Effects', mix: 'Mix & output' };
    const favorites = new Set(storedList('mod_module_favs'));
    const recent = storedList('mod_module_recent');
    const search = h('input', 'add-search');
    search.type = 'search'; search.placeholder = 'Search modules…'; search.autocomplete = 'off'; search.spellcheck = false;
    search.setAttribute('aria-label', 'Search modules');
    v.appendChild(search);
    const empty = h('div', 'add-empty hide', 'No modules match that search.'); v.appendChild(empty);
    const addGroup = (g, types, label) => {
      if (!types.length) return;
      const section = h('section', 'add-sec');
      section.dataset.group = g;
      section.appendChild(h('div', 'add-h', label || names[g] || g));
      const grid = h('div', 'add-grid');
      types.forEach(t => {
        const d = DEFS[t], item = h('div', 'add-item'), b = h('button', 'add-t');
        item.dataset.search = `${d.name} ${d.desc || ''} ${names[g] || g}`.toLowerCase();
        b.style.setProperty('--mc', d.color);
        b.innerHTML = `<span class="g">${d.glyph}</span><span class="n">${esc(d.name)}</span><span class="d">${esc(d.desc || '')}</span>`;
        b.onclick = () => addFromSheet(t);
        const fav = h('button', 'add-fav' + (favorites.has(t) ? ' on' : ''), favorites.has(t) ? '★' : '☆');
        fav.setAttribute('aria-label', `${favorites.has(t) ? 'Remove' : 'Add'} ${d.name} ${favorites.has(t) ? 'from' : 'to'} favorites`);
        fav.onclick = () => {
          favorites.has(t) ? favorites.delete(t) : favorites.add(t);
          storeList('mod_module_favs', ORDER.filter(x => favorites.has(x)));
          buildAdd();
        };
        item.append(b, fav); grid.appendChild(item);
      });
      section.appendChild(grid); v.appendChild(section);
    };
    const quick = [...new Set([...ORDER.filter(t => favorites.has(t)), ...recent])];
    addGroup('quick', quick, favorites.size ? 'Favorites & recent' : 'Recently used');
    PALETTE.forEach(([g, types]) => addGroup(g, types));
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase(); let shown = 0;
      v.querySelectorAll('.add-item').forEach(item => { const on = !q || item.dataset.search.includes(q); item.classList.toggle('hide', !on); if (on) shown++; });
      v.querySelectorAll('.add-sec').forEach(sec => sec.classList.toggle('hide', ![...sec.querySelectorAll('.add-item')].some(x => !x.classList.contains('hide'))));
      empty.classList.toggle('hide', !!shown);
    });
  }
  /** Free spot near the centre of the visible canvas (no overlap with existing modules). */
  function freeSpot(w, hh) {
    const r = stage.getBoundingClientRect();
    const c = s2w(r.left + r.width / 2, r.top + r.height / 2), G = 18;
    const ok = (x, y) => !modules.some(m => x < m.x + m.w + G && x + w + G > m.x && y < m.y + m.hh + G && y + hh + G > m.y);
    const cand = [];
    for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) cand.push([c.x - w / 2 + i * (w * .5 + G), c.y - hh / 2 + j * (hh * .5 + G)]);
    cand.sort((a, b) => Math.hypot(a[0] - (c.x - w / 2), a[1] - (c.y - hh / 2)) - Math.hypot(b[0] - (c.x - w / 2), b[1] - (c.y - hh / 2)));
    return cand.find(([x, y]) => ok(x, y)) || cand[0];
  }
  function addFromSheet(type) {
    const d = DEFS[type];
    storeList('mod_module_recent', [type, ...storedList('mod_module_recent').filter(t => t !== type)].slice(0, 6));
    const r = stage.getBoundingClientRect(), c = s2w(r.left + r.width / 2, r.top + r.height / 2);
    const m = addModule(type, c.x - d.w / 2, c.y - 100);
    if (!m) return;
    close();
    select(m);
    NATIVE.haptic('medium');
    requestAnimationFrame(() => requestAnimationFrame(() => {       // measured now → find a free slot, then bring it into view
      measure(m);
      const [x, y] = freeSpot(m.w, m.hh);
      placeModule(m, Math.round(x), Math.round(y));
      wiresDirty = true;
      focusModule(m, view.z < .7 ? {} : { zoom: view.z });
      if (view.z >= .7) { const r2 = stage.getBoundingClientRect(); tweenView({ z: view.z, x: r2.width / 2 - (m.x + m.w / 2) * view.z, y: r2.height / 2 - (m.y + m.hh / 2) * view.z }, 260); }
    }));
  }

  function open(name) {
    cancelAnimationFrame(hideT);
    closeTransient(true);
    cur = name;
    Object.entries(views).forEach(([k, v]) => v.classList.toggle('hide', k !== name));
    $('#sh-title').textContent = TITLES[name];
    if (name === 'rack') buildRack(); else if (name === 'add') buildAdd(); else if (name === 'connections') buildConnections(connectionModule);
    body.scrollTop = 0;
    el.classList.add('open'); ov.classList.add('open');
    el.setAttribute('aria-hidden', 'false');
    el.style.transform = ''; el.classList.remove('dragging');
    void el.offsetHeight;                               // commit the off-screen position, then animate in
    el.classList.add('show'); ov.classList.add('show');
    setTimeout(() => {
      const target = !UIM.touch && name === 'add' ? views.add.querySelector('.add-search') : $('#sh-x');
      target && target.focus({ preventScroll: true });
    }, 280);
    syncDock();
  }
  function close() {
    if (!cur) return;
    cur = null;
    el.classList.remove('show'); ov.classList.remove('show');
    el.setAttribute('aria-hidden', 'true');
    hideT = setTimeout(() => { el.classList.remove('open'); ov.classList.remove('open'); el.style.transform = ''; }, 280);
    syncDock();
  }
  /* a More-sheet action that opens another panel closes the sheet first */
  views.more.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b && ['bounce', 'plib', 'help', 'perfbtn', 'fit', 'psave', 'pshare', 'clr', 'midi', 'rec'].includes(b.id)) setTimeout(close, 60);
  });
  views.more.addEventListener('change', e => { if (e.target.id === 'presets') setTimeout(close, 120); });
  ov.addEventListener('pointerdown', e => { e.preventDefault(); close(); });
  $('#sh-x').onclick = close;
  return { open, openConnections, close, isOpen: () => !!cur, current: () => cur, el };
})();

/** Close floating panels that must not stack (called when another one opens). */
function closeTransient(keepSheet) {
  pop.close();
  if (!keepSheet && sheet.isOpen()) sheet.close();
  if (masterUI.isOpen()) masterUI.toggle(false);
  perfUI.close();
}

/* --- dock --- */
const dock = $('#dock');
dock.addEventListener('click', e => {
  const b = e.target.closest('[data-dk]'); if (!b) return;
  NATIVE.haptic('select');
  const k = b.dataset.dk;
  if (k === 'rack' || k === 'add' || k === 'more') { sheet.current() === k ? sheet.close() : sheet.open(k); }
  else if (k === 'play') { $('#play').click(); }
  else if (k === 'keys') { sheet.close(); pianoUI.toggle(); }
  else if (k === 'song') { if (sheet.isOpen()) sheet.close(); if (masterUI.isOpen()) masterUI.toggle(false); $('#songbtn').click(); }
  else if (k === 'master') { if (sheet.isOpen()) sheet.close(); perfUI.close(); $('#mastbtn').click(); }
  syncDock();
});
function syncDock() {
  stage.classList.toggle('song-open', songUI.isOpen());
  const on = { rack: sheet.current() === 'rack', add: sheet.current() === 'add', more: sheet.current() === 'more',
               keys: pianoUI.isOpen(), song: songUI.isOpen(), master: masterUI.isOpen() };
  dock.querySelectorAll('[data-dk]').forEach(b => b.classList.toggle('on', !!on[b.dataset.dk]));
  dock.querySelector('[data-dk=master]').classList.toggle('mastered', MASTER.on && !MASTER.compare);
}
/* the middle dock button is the transport, always within thumb reach */
const PLAY_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.2v13.6a1 1 0 0 0 1.5.86l11-6.8a1 1 0 0 0 0-1.72l-11-6.8A1 1 0 0 0 8 5.2z"/></svg>';
const PAUSE_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4.6" height="14" rx="1.3"/><rect x="13.4" y="5" width="4.6" height="14" rx="1.3"/></svg>';
function syncPlayDock() {
  const b = dock.querySelector('[data-dk=play]'), on = transport.playing;
  b.classList.toggle('playing', on);
  b.querySelector('.ic').innerHTML = on ? PAUSE_SVG : PLAY_SVG;
  b.querySelector('.tx').textContent = on ? 'Pause' : 'Play';
}
transport.on('play', syncPlayDock); transport.on('stop', syncPlayDock); syncPlayDock();
new MutationObserver(syncDock).observe($('#songbtn'), { attributes: true, attributeFilter: ['class'] });
new MutationObserver(syncDock).observe($('#mastbtn'), { attributes: true, attributeFilter: ['class'] });

/* ---------------------------------------------------------------- 25.3 popovers */
const pop = (() => {
  const el = $('#pop');
  let anchor = null, closedAt = 0, closedAnchor = null, onClose = null;
  function close() {
    if (el.classList.contains('hide')) return;
    el.classList.add('hide'); el.innerHTML = '';
    closedAt = performance.now(); closedAnchor = anchor;
    const f = onClose; onClose = null; anchor = null;
    if (f) try { f(); } catch (e) {}
  }
  /** build(el) fills the popover; it is placed above/below `anchorEl` and clamped to the screen. */
  function open(anchorEl, build, opts = {}) {
    if (anchorEl && anchorEl === closedAnchor && performance.now() - closedAt < 350) { closedAnchor = null; return false; }   // tap on the anchor toggles
    close();
    anchor = anchorEl; onClose = opts.onClose || null;
    el.innerHTML = ''; el.style.setProperty('--mc', opts.color || 'var(--acc)');
    build(el);
    el.classList.remove('hide');
    const ar = anchorEl.getBoundingClientRect(), pw = el.offsetWidth, ph = el.offsetHeight, M = 8;
    const vw = innerWidth, vh = innerHeight;
    let x = ar.left + ar.width / 2 - pw / 2, y = ar.top - ph - 10;
    if (opts.below || y < M + 40) y = ar.bottom + 10;
    if (y + ph > vh - M) y = Math.max(M, vh - ph - M);
    x = clamp(x, M, vw - pw - M);
    el.style.left = x + 'px'; el.style.top = y + 'px';
    return true;
  }
  document.addEventListener('pointerdown', e => {
    if (el.classList.contains('hide') || el.contains(e.target)) return;
    close();
  }, true);
  window.addEventListener('resize', close);
  return { open, close, el, isOpen: () => !el.classList.contains('hide') };
})();

/* value read-out that floats above a finger while turning a knob */
const knobBubble = (() => {
  const el = $('#bubble');
  return {
    show(p, x, y) {
      el.innerHTML = `<b>${esc(p.m.el.querySelector('.ttl').textContent)} · ${esc(p.label)}</b><span>${esc(fmtv(p, p.effective()))}</span>`;
      el.style.borderColor = p.m.def.color;
      el.classList.remove('hide');
      const w = el.offsetWidth;
      el.style.left = clamp(x, w / 2 + 6, innerWidth - w / 2 - 6) + 'px';
      el.style.top = Math.max(el.offsetHeight + 8, y - 52) + 'px';
    },
    hide() { el.classList.add('hide'); }
  };
})();

/* tap a knob → slider · reset · cable depths */
const knobPopover = (() => {
  function open(p, anchor) {
    if (p.k !== 'knob') return;
    pop.open(anchor, el => {
      const mname = p.m.el.querySelector('.ttl').textContent;
      const head = h('div', 'pp-h');
      const t = ht('span', 'pp-t', mname + ' · ' + p.label), v = ht('span', 'pp-v', '');
      head.append(t, v); el.appendChild(head);
      const r = h('input', 'rg'); r.type = 'range'; r.min = 0; r.max = 1; r.step = 0.001; r.style.setProperty('--mc', p.m.def.color);
      const sync = () => { r.value = p2n(p, p.value); v.textContent = fmtv(p, p.value); };
      let before = p.value;
      r.addEventListener('pointerdown', () => { before = p.value; });
      r.addEventListener('input', () => { p.setValue(n2p(p, +r.value)); v.textContent = fmtv(p, p.value); });
      r.addEventListener('change', () => { recParam(p, before, { merge: false }); before = p.value; });
      sync();
      el.appendChild(r);
      const row = h('div', 'pp-row');
      const rs = h('button', null, '↺ Reset');
      rs.onclick = () => { const b0 = p.value; p.setValue(p.def); recParam(p, b0, { merge: false }); sync(); NATIVE.haptic('light'); };
      row.appendChild(rs);
      if (noteInput._midi) {
        const ml = h('button', null, p.midi ? 'MIDI CC' + p.midi.cc : '🎛 MIDI learn');
        ml.onclick = () => { pop.close(); noteInput.armLearn(p, false); };
        row.appendChild(ml);
      }
      el.appendChild(row);
      /* modulation: one row per cable with its own depth slider */
      if (p.conns.length) {
        el.appendChild(h('div', 'pp-sec', 'modulated by'));
        [...p.conns].forEach(c => {
          const cr = h('div', 'pp-cab');
          const nm = ht('span', 'nm', c.from.m.el.querySelector('.ttl').textContent + ' · ' + c.from.j.label);
          nm.style.color = c.from.m.def.color; nm.onclick = () => { pop.close(); selectConn(c); };
          const d = h('input', 'rg'); d.type = 'range'; d.min = -1; d.max = 1; d.step = 0.001; d.value = c.amount;
          d.style.setProperty('--mc', c.from.m.def.color); d.title = 'depth';
          d.addEventListener('input', () => editDepth(c, +d.value));
          const x = h('button', null, '✕'); x.setAttribute('aria-label', 'remove cable');
          x.onclick = () => { disconnect(c); NATIVE.haptic('medium'); open(p, anchor); };
          cr.append(nm, d, x); el.appendChild(cr);
        });
        el.appendChild(h('div', 'pp-sub', 'Drag the sliders to set how strongly each cable moves this knob (negative = inverted).'));
      } else if (p.mod) {
        el.appendChild(h('div', 'pp-sub', 'To modulate this knob, drag a cable from an output onto it — or tap the output, then tap this knob.'));
      }
    }, { color: p.m.def.color });
  }
  return { open };
})();

/* tap a connected input jack → its cables */
const jackPopover = (() => {
  function open(j) {
    if (!j.conns.length) return;
    pop.open(j.el, el => {
      el.appendChild(h('div', 'pp-h', `<span class="pp-t">${esc(j.m.el.querySelector('.ttl').textContent)} · ${esc(j.label)}</span>`));
      [...j.conns].forEach(c => {
        const cr = h('div', 'pp-cab');
        const nm = ht('span', 'nm', c.from.m.el.querySelector('.ttl').textContent + ' · ' + c.from.j.label);
        nm.style.color = c.from.m.def.color; nm.onclick = () => { pop.close(); selectConn(c); };
        const x = h('button', null, '✕'); x.setAttribute('aria-label', 'unplug cable');
        x.onclick = () => { disconnect(c); NATIVE.haptic('medium'); if (j.conns.length) open(j); else pop.close(); };
        cr.append(nm, x); el.appendChild(cr);
      });
      el.appendChild(h('div', 'pp-sub', 'Tap a name to edit that cable. To re-route one, drag from this jack.'));
    }, { color: j.m.def.color });
  }
  return { open };
})();

/* tap the BPM field → big tempo controls + tap tempo */
const tempoPopover = (() => {
  const taps = [];
  function open() {
    pop.open($('#bpm'), el => {
      el.appendChild(h('div', 'pp-h', '<span class="pp-t">Tempo</span><span class="pp-sub" style="margin:0">BPM</span>'));
      const row = h('div', 'pp-big');
      const inp = h('input'); inp.type = 'text'; inp.setAttribute('inputmode', 'decimal'); inp.value = +transport.bpm.toFixed(1);
      const bump = d => { userTempo(Math.round((transport.bpm + d) * 10) / 10); inp.value = +transport.bpm.toFixed(1); sl.value = transport.bpm; NATIVE.haptic('select'); };
      const mk = (t, d) => { const b = h('button', null, t); b.onclick = () => bump(d); return b; };
      row.append(mk('−', -1), inp, mk('+', 1));
      el.appendChild(row);
      inp.addEventListener('change', () => { userTempo(+inp.value || transport.bpm); inp.value = +transport.bpm.toFixed(1); sl.value = transport.bpm; });
      inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') inp.blur(); });
      const sl = h('input', 'rg'); sl.type = 'range'; sl.min = 60; sl.max = 200; sl.step = 1; sl.value = transport.bpm;
      sl.addEventListener('input', () => { userTempo(+sl.value); inp.value = +transport.bpm.toFixed(1); });
      el.appendChild(sl);
      const r2 = h('div', 'pp-row');
      [['−5', -5], ['−0.1', -0.1], ['+0.1', 0.1], ['+5', 5]].forEach(([t, d]) => { const b = h('button', null, t); b.onclick = () => bump(d); r2.appendChild(b); });
      el.appendChild(r2);
      const tap = h('button', 'pp-tap', 'TAP TEMPO');
      tap.addEventListener('pointerdown', e => {
        e.preventDefault();
        const t = performance.now();
        if (taps.length && t - taps[taps.length - 1] > 2000) taps.length = 0;
        taps.push(t); if (taps.length > 6) taps.shift();
        if (taps.length >= 2) {
          const iv = (taps[taps.length - 1] - taps[0]) / (taps.length - 1);
          userTempo(Math.round(60000 / iv * 10) / 10);
          inp.value = +transport.bpm.toFixed(1); sl.value = transport.bpm;
        }
        NATIVE.haptic('light');
      });
      el.appendChild(tap);
    }, { below: true });
  }
  /* a tap (not a drag) on the field opens it; a vertical drag still nudges the tempo */
  const f = $('#bpm'); let d0 = null;
  f.addEventListener('pointerdown', e => { d0 = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  f.addEventListener('pointerup', e => {
    if (!UIM.compact || !d0) return;
    if (Math.hypot(e.clientX - d0.x, e.clientY - d0.y) < 8 && performance.now() - d0.t < 500) open();
    d0 = null;
  });
  return { open };
})();

/* -------------------------------------------------------------- 25.4 on-screen piano */
const pianoUI = (() => {
  const root = $('#piano'), keysEl = $('#pnkeys');
  const WS = [0, 2, 4, 5, 7, 9, 11], BLK = new Set([0, 1, 3, 4, 5]);   // white-key semitones; which whites have a black key after them
  const NAMES = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
  let base = 48, keyEls = new Map(), geo = null, msgT = 0;
  const down = new Map();                                // pointerId → note
  const isOpen = () => !root.classList.contains('hide');

  function build() {
    keysEl.innerHTML = ''; keyEls = new Map();
    const W = keysEl.clientWidth || (innerWidth - 16), targetW = UIM.land ? 46 : 38;
    const nW = clamp(Math.floor(W / targetW), 7, 22), ww = W / nW, bw = ww * .62;
    geo = { W, ww, bw, nW, whites: [], blacks: [] };
    for (let i = 0; i < nW; i++) {
      const n = base + Math.floor(i / 7) * 12 + WS[i % 7];
      const k = h('div', 'pk-w'); k.style.left = i * ww + 'px'; k.style.width = ww + 'px';
      if (i % 7 === 0) k.appendChild(ht('span', 'pk-l', 'C' + (Math.floor(n / 12) - 1)));
      keysEl.appendChild(k); keyEls.set(n, k); geo.whites.push(n);
    }
    for (let i = 0; i < nW - 1; i++) if (BLK.has(i % 7)) {
      const n = base + Math.floor(i / 7) * 12 + WS[i % 7] + 1;
      const k = h('div', 'pk-b'); k.style.left = (i + 1) * ww - bw / 2 + 'px'; k.style.width = bw + 'px';
      keysEl.appendChild(k); keyEls.set(n, k); geo.blacks.push({ n, x: (i + 1) * ww });
    }
    $('#pnoct').textContent = 'C' + (Math.floor(base / 12) - 1);
  }
  function noteAt(e) {
    const r = keysEl.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (x < 0 || x > r.width || y < 0 || y > r.height) return null;
    if (y < r.height * .62) for (const b of geo.blacks) if (Math.abs(x - b.x) < geo.bw / 2) return { n: b.n, v: clamp(.4 + .6 * y / (r.height * .62), .4, 1) };
    return { n: geo.whites[clamp(Math.floor(x / geo.ww), 0, geo.nW - 1)], v: clamp(.4 + .6 * y / r.height, .4, 1) };
  }
  const light = (n, on) => { const k = keyEls.get(n); if (k) k.classList.toggle('on', on); };
  function press(id, hit) {
    down.set(id, hit.n); light(hit.n, true);
    if (AC && AC.state !== 'running') AC.resume();
    noteInput.on(hit.n, hit.v, null);
  }
  function release(id) {
    const n = down.get(id); if (n == null) return;
    down.delete(id);
    if (![...down.values()].includes(n)) light(n, false);
    noteInput.off(n, null);
  }
  keysEl.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation();
    const hit = noteAt(e); if (!hit) return;
    keysEl.setPointerCapture(e.pointerId);
    press(e.pointerId, hit);
    NATIVE.haptic('light');
  });
  keysEl.addEventListener('pointermove', e => {
    if (!down.has(e.pointerId)) return;
    const hit = noteAt(e);
    if (hit && hit.n !== down.get(e.pointerId)) { release(e.pointerId); press(e.pointerId, hit); }   // glissando
  });
  const up = e => release(e.pointerId);
  keysEl.addEventListener('pointerup', up); keysEl.addEventListener('pointercancel', up); keysEl.addEventListener('lostpointercapture', up);
  root.addEventListener('pointerdown', e => e.stopPropagation());

  function shift(d) { allOff(); base = clamp(base + d * 12, 12, 84); build(); }
  function allOff() { [...down.keys()].forEach(release); }
  $("#pnoctdn").onclick = () => shift(-1);
  $("#pnoctup").onclick = () => shift(1);
  $('#pnx').onclick = () => toggle(false);

  function refreshMsg() {
    const ks = modules.filter(m => m.type === 'keys');
    const listening = ks.filter(m => m.params.listen.value);
    const msg = $('#pnmsg'), add = $('#pnadd');
    add.classList.toggle('hide', !!ks.length);
    if (!ks.length) msg.textContent = 'No KEYS module in the rack';
    else if (!listening.length) msg.textContent = 'KEYS “Listen” is off';
    else if (!listening.some(m => m.outs.some(j => j.conns.length))) msg.textContent = 'Patch KEYS Pitch → OSC, Gate → ENV';
    else msg.textContent = '';
    $('#pnmsgrow').classList.toggle('hide', !msg.textContent);
  }
  $('#pnadd').onclick = () => {
    const r = stage.getBoundingClientRect(), c = s2w(r.left + r.width / 2, r.top + r.height / 3);
    const m = addModule('keys', c.x - 150, c.y);
    if (m) { select(m); focusModule(m); }
    refreshMsg();
  };
  function toggle(force) {
    const want = force != null ? force : !isOpen();
    if (want === isOpen()) return;
    if (want && !UIM.compact) { toast('on-screen piano is for phones & tablets — use K for the computer keyboard'); return; }
    root.classList.toggle('hide', !want);
    if (want) { build(); refreshMsg(); clearInterval(msgT); msgT = setInterval(refreshMsg, 1000); }
    else { allOff(); clearInterval(msgT); }
    syncDock();
    requestAnimationFrame(() => { wiresDirty = true; });
  }
  new ResizeObserver(() => { if (isOpen() && keysEl.clientWidth && Math.abs(keysEl.clientWidth - (geo ? geo.W : 0)) > 2) { allOff(); build(); } }).observe(root);
  return { toggle, isOpen, allOff };
})();

/* ----------------------------------------------------- 25.5 audio session & lifecycle */
const IS_IOS = IS_IOS_UA;
const keepAlive = { el: null, wake: null };
/** Called once, inside the first user gesture, right after the AudioContext is created. */
function audioSessionSetup() {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}     // iOS 16.4+: play through the silent switch
  if (IS_IOS && !keepAlive.el) {
    /* older iOS WebKit / WKWebView: a looping silent <audio> flips the session to "playback" so Web Audio is
       audible with the ring/silent switch on */
    try {
      const n = 800, b = new DataView(new ArrayBuffer(44 + n * 2));
      const w = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
      w(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true);
      b.setUint16(22, 1, true); b.setUint32(24, 8000, true); b.setUint32(28, 16000, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true);
      w(36, 'data'); b.setUint32(40, n * 2, true);
      const a = new Audio(URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' })));
      a.loop = true; a.setAttribute('playsinline', ''); a.volume = 0.01; keepAlive.el = a;
      a.play().catch(() => {});
    } catch (e) { console.warn('[audio] keep-alive failed', e); }
  }
  /* lock-screen / headset transport controls */
  try {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: curPatch || 'MODULAR', artist: 'MODULAR synth' });
      navigator.mediaSession.setActionHandler('play', () => transport.play());
      navigator.mediaSession.setActionHandler('pause', () => transport.stop());
      navigator.mediaSession.setActionHandler('stop', () => transport.stop(true));
    }
  } catch (e) {}
  AC.addEventListener('statechange', audioStateChanged);
}
let audioWarnT = 0;
function audioStateChanged() {
  clearTimeout(audioWarnT);
  const bar = $('#audiobar');
  if (!AC || AC.state === 'running') { bar.classList.add('hide'); return; }
  audioWarnT = setTimeout(() => {                        // interruption (call, Siri, other app) or browser policy
    if (AC.state !== 'running' && document.visibilityState === 'visible' && !exportUI.isBusy()) bar.classList.remove('hide');
  }, 600);
}
function resumeAudio() {
  if (!AC || AC.state === 'running' || exportUI.isBusy()) return;
  AC.resume().then(() => { if (keepAlive.el && keepAlive.el.paused) keepAlive.el.play().catch(() => {}); }).catch(() => {});
}
$('#audiobar').addEventListener('click', resumeAudio);
['pointerup', 'touchend', 'keydown'].forEach(ev => document.addEventListener(ev, resumeAudio, { capture: true, passive: true }));
NATIVE.onAppState(active => {
  if (active) { resumeAudio(); wakeLock(transport.playing); }
  else { pianoUI.allOff(); noteInput.panic(); }
});
/* keep the screen on while the transport runs (a performance instrument must not dim) */
async function wakeLock(on) {
  try {
    if (!on) { if (keepAlive.wake) { await keepAlive.wake.release(); keepAlive.wake = null; } return; }
    if (!('wakeLock' in navigator) || keepAlive.wake || document.visibilityState !== 'visible') return;
    keepAlive.wake = await navigator.wakeLock.request('screen');
    keepAlive.wake.addEventListener('release', () => { keepAlive.wake = null; });
  } catch (e) { /* denied / unsupported: harmless */ }
}
transport.on('play', () => { wakeLock(true); NATIVE.backgroundAudio(true); });
transport.on('stop', () => { wakeLock(false); NATIVE.backgroundAudio(false); });
/* a link / patch file that opens the app */
NATIVE.onUrlOpen(async url => {
  const i = url.indexOf('#p=');
  if (i < 0) return;
  try { const patch = await SHARE.decode(url.slice(i)); if (patch) { curPatch = null; deserialize(patch); toast('loaded shared patch'); } }
  catch (e) { toast('bad share link: ' + e.message); }
});

/* ------------------------------------------------------------ 25.6 gesture helpers */
/* Double-tap → a real `dblclick` (iOS WebKit does not send one when touch-action is none).
   The browser's own dblclick, where it exists, is swallowed so handlers never run twice. */
(() => {
  let down = null, last = { t: 0, x: 0, y: 0, el: null }, synthAt = 0;
  document.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse') return;
    down = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), el: e.target };
  }, true);
  document.addEventListener('pointerup', e => {
    if (e.pointerType === 'mouse' || !down || down.id !== e.pointerId) return;
    const t = performance.now(), d = down; down = null;
    if (t - d.t > 350 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12) { last.t = 0; return; }
    if (t - last.t < 320 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 30 && last.el && last.el.isConnected) {
      synthAt = t; const el = last.el; last.t = 0;
      el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, composed: true, clientX: e.clientX, clientY: e.clientY, view: window }));
    } else last = { t, x: e.clientX, y: e.clientY, el: d.el };
  }, true);
  document.addEventListener('dblclick', e => {
    if (e.isTrusted && performance.now() - synthAt < 700) { e.stopImmediatePropagation(); e.preventDefault(); }
  }, true);
})();

/** Swipe a panel away: drag `handle` down (or right in landscape) past a threshold / with speed. */
function dragDismiss(handle, panel, close, { landscape = () => UIM.land, base = '' } = {}) {
  handle.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    const land = landscape(), p0 = land ? e.clientX : e.clientY, t0 = performance.now();
    let d = 0;
    handle.setPointerCapture(e.pointerId);
    panel.classList.add('dragging');
    const mv = ev => {
      d = Math.max(0, (land ? ev.clientX : ev.clientY) - p0);
      panel.style.transform = land ? `translateX(${d}px)` : `${base} translateY(${d}px)`;
    };
    const up = ev => {
      handle.removeEventListener('pointermove', mv); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up);
      panel.classList.remove('dragging');
      const v = d / Math.max(1, performance.now() - t0);
      panel.style.transform = '';
      if (ev.type === 'pointerup' && (d > 110 || (d > 30 && v > .5))) close();
    };
    handle.addEventListener('pointermove', mv); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
  });
}
dragDismiss($('#sh-grab'), $('#sheet'), () => sheet.close(), { base: 'translateX(-50%)' });
dragDismiss(document.querySelector('#sheet .sh-head'), $('#sheet'), () => sheet.close(), { base: 'translateX(-50%)' });
{ /* mastering panel: grab handle + swipe down (compact) */
  const g = h('div', 'mp-grab', '<i></i>'); $('#mastp').prepend(g);
  dragDismiss(g, $('#mastp'), () => { masterUI.toggle(false); syncDock(); });
}
/* tap the dimmed backdrop to close a dialog (not the splash / confirm dialogs) */
[['libov', () => $('#libov').classList.add('hide')], ['helpov', () => $('#helpov').classList.add('hide')], ['expov', () => exportUI.close()]]
  .forEach(([id, fn]) => { const o = document.getElementById(id); o.addEventListener('pointerdown', e => { if (e.target === o) fn(); }); });

/* ------------------------------------------------------------- 25.7 wiring it up */
function applyLayout() {
  mobileLayout.apply(UIM.compact);
  if (!UIM.compact) { sheet.close(); pianoUI.toggle(false); pop.close(); viewUI.selectMode && setSelectMode(false); }
  showInsp();
  wiresDirty = true;
  syncDock();
}
applyLayout();
let layoutFirst = true;
UIM.listeners.push(() => {
  applyLayout();
  if (!viewUI.touched && modules.length) setTimeout(() => fitView(), 60);     // a rotated phone refits until the user has framed the view themselves
});
/* once the user frames the view themselves, stop auto-fitting on rotation */
stage.addEventListener('pointerdown', () => { viewUI.touched = true; }, true);
stage.addEventListener('wheel', () => { viewUI.touched = true; }, true);
/* after the song arranger / sheets open or close the stage keeps its size, but the rack may need a relayout */
window.addEventListener('resize', () => { wiresDirty = true; });
/* Esc / Android back button: close the topmost floating thing first. Returns true if something closed. */
function closeTopmost() {
  const hidden = id => $('#' + id).classList.contains('hide');
  if (!hidden('dlg')) { $('#dlgno').click(); return true; }
  if (pop.isOpen()) { pop.close(); return true; }
  if (patchArm.active()) { patchArm.cancel(); return true; }
  if (sheet.isOpen()) { sheet.close(); return true; }
  if (!hidden('expov')) { if (exportUI.isBusy()) return true; exportUI.close(); return true; }
  if (!hidden('libov')) { $('#libov').classList.add('hide'); return true; }
  if (!hidden('helpov')) { $('#helpov').classList.add('hide'); return true; }
  if (masterUI.isOpen()) { masterUI.toggle(false); syncDock(); return true; }
  if (perfUI.isOpen && perfUI.isOpen()) { perfUI.close(); return true; }
  if (songUI.isOpen()) { songUI.close(); syncDock(); return true; }
  if (pianoUI.isOpen()) { pianoUI.toggle(false); return true; }
  if (selSet.size || selConn) { select(null); return true; }
  return false;
}
window.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !UIM.compact) return;        // (desktop keeps its own Esc handling)
  pop.close(); if (sheet.isOpen()) sheet.close(); patchArm.cancel();
  if (pianoUI.isOpen()) pianoUI.toggle(false);
}, true);
{ const A = NATIVE.plug('App');                           // Android hardware back button
  if (A && A.addListener) A.addListener('backButton', () => { if (!closeTopmost() && A.minimizeApp) A.minimizeApp(); }); }
/* installable PWA: offline-capable after the first visit (http/https only; never inside the native shell) */
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && !NATIVE.isNative) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
/* hint once, the first time a touch user reaches the canvas */
setTimeout(() => {
  if (!UIM.touch) return;
  try { if (localStorage.getItem('mod_hint1')) return; localStorage.setItem('mod_hint1', '1'); } catch (e) {}
  if ($('#splash').classList.contains('hide')) toast('Tip: double-tap a module to zoom in on it');
}, 9000);

showInsp();
/* Start visuals only after every ordered subsystem has initialized. Keeping this
   bootstrap at the end avoids yielding between external classic scripts. */
requestAnimationFrame(frame);
