/* =============================================================================
 * 1 · TINY HELPERS
 * -----------------------------------------------------------------------------
 * Deliberately terse, used everywhere. `h()` is our element factory and `$()` is
 * a querySelector shorthand.
 * ==========================================================================*/

/** Create an element. h('div','cls','<b>markup</b>')
 *  SECURITY: `html` is parsed as markup. Never pass patch/file/link data here —
 *  use ht() (text) or esc() for anything that did not come from this source file. */
const h = (tag, cls, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
};

/** Create an element whose content is plain TEXT (safe for user/file data). */
const ht = (tag, cls, text) => {
  const e = h(tag, cls);
  if (text != null) e.textContent = String(text);
  return e;
};

/** Escape a value for interpolation into an HTML template string. */
const esc = v => String(v).replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** document.querySelector shorthand */
const $ = sel => document.querySelector(sel);

/** Constrain v to [a,b] */
const clamp = (v, a, b) => (v < a ? a : (v > b ? b : v));

/** Linear interpolation */
const lerp = (a, b, t) => a + (b - a) * t;

/** Random float in [b,a) — note the reversed argument order: rnd(max,min) */
const rnd = (a = 1, b = 0) => b + Math.random() * (a - b);

/** Transient message in the bottom-centre of the screen */
function toast(text) {
  const e = ht('div', 'tmsg', text);               // plain text: messages may contain file names
  $('#toast').appendChild(e);
  setTimeout(() => {
    e.style.transition = '.3s';
    e.style.opacity = 0;
    setTimeout(() => e.remove(), 320);
  }, 1500);
}

/* Right-click is repurposed throughout the app (cut cable, unplug jack,
   remove modulation), so the native context menu is disabled globally. */
window.addEventListener('contextmenu', e => e.preventDefault());

/* -----------------------------------------------------------------------------
 * 1.5 · DEVICE / LAYOUT MODE  (full mobile layer: SECTION 25)
 * -----------------------------------------------------------------------------
 *   UIM.touch    primary pointer is coarse (phone, tablet)
 *   UIM.compact  narrow/short viewport  → app layout (bar + dock + sheets)
 *   UIM.land     compact + landscape phone → dock becomes a left rail
 * Computed here (before any module is built) so the very first paint and every
 * later `if (UIM.compact)` agree. `?ui=touch` / `?ui=desktop` forces a mode (testing).
 * --------------------------------------------------------------------------- */
const UIM = { touch: false, compact: false, land: false, native: false, listeners: [] };
function uimCompute() {
  const q = new URLSearchParams(location.search).get('ui');
  const coarse = matchMedia('(pointer:coarse)').matches;
  const w = innerWidth, hh = innerHeight;
  let touch = coarse, compact = w < 1100 || hh < 480 || (coarse && w < 1500);
  if (q === 'desktop') { touch = false; compact = false; }
  if (q === 'touch' || q === 'compact') { touch = true; compact = true; }
  return { touch, compact, land: compact && w > hh && hh < 520 };
}
function uimApply() {
  const n = uimCompute(), was = { ...UIM };
  Object.assign(UIM, n);
  const c = document.documentElement.classList;
  c.toggle('touch', n.touch); c.toggle('compact', n.compact); c.toggle('land', n.land);
  if (was.compact !== n.compact || was.land !== n.land || was.touch !== n.touch) UIM.listeners.forEach(f => { try { f(n, was); } catch (e) { console.error(e); } });
}
uimApply();
['resize', 'orientationchange'].forEach(ev => window.addEventListener(ev, () => setTimeout(uimApply, ev === 'resize' ? 0 : 250)));

/* -----------------------------------------------------------------------------
 * 1.6 · IN-APP DIALOGS — replace window.confirm / window.prompt
 * (blocking browser dialogs are ugly on phones, suppressed in some webviews and
 *  can lose the audio session; these are promise based and keyboard friendly)
 *   await uiConfirm('Delete it?')                → true / false
 *   await uiPrompt('Name:', 'default')           → string | null
 * --------------------------------------------------------------------------- */
function uiDialog(msg, { input = false, value = '', ok = 'OK', cancel = 'Cancel', danger = false, readonly = false } = {}) {
  return new Promise(res => {
    const ov = $('#dlg'), inp = $('#dlgin'), bo = $('#dlgok'), bc = $('#dlgno');
    $('#dlgmsg').textContent = msg;
    inp.style.display = input ? '' : 'none'; inp.value = value; inp.readOnly = !!readonly;
    bo.textContent = ok; bc.textContent = cancel; bo.classList.toggle('danger', danger);
    bc.style.display = cancel ? '' : 'none';
    ov.classList.remove('hide');
    const done = v => {
      ov.classList.add('hide');
      bo.onclick = bc.onclick = ov.onkeydown = null;
      res(v);
    };
    bo.onclick = () => done(input ? inp.value : true);
    bc.onclick = () => done(input ? null : false);
    ov.onkeydown = e => {
      e.stopPropagation();
      if (e.key === 'Escape') done(input ? null : false);
      else if (e.key === 'Enter' && (input || document.activeElement === bo)) { e.preventDefault(); done(input ? inp.value : true); }
    };
    setTimeout(() => { if (input) { inp.focus(); inp.select(); } else bo.focus(); }, 30);
  });
}
/** Small inline SVG icons (unicode symbols such as ⧉ are missing from several phone fonts). */
const ICON = {
  focus: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  dup:   '<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8"/>',
  dice:  '<rect x="4" y="4" width="16" height="16" rx="3.5"/><circle cx="9" cy="9" r="1.2" fill="currentColor"/><circle cx="15" cy="9" r="1.2" fill="currentColor"/><circle cx="9" cy="15" r="1.2" fill="currentColor"/><circle cx="15" cy="15" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10.5 11v5M13.5 11v5"/>',
  prev:  '<path d="M15 5l-7 7 7 7"/>', next: '<path d="M9 5l7 7-7 7"/>',
  swap:  '<path d="M8 5v14M8 5L4.5 8.5M8 5l3.5 3.5M16 19V5M16 19l-3.5-3.5M16 19l3.5-3.5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  fit:   '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/><rect x="8.5" y="8.5" width="7" height="7" rx="1.5"/>',
  plus:  '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
  sel:   '<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 3"/><path d="M9 12l2.2 2.2L15.5 10"/>'
};
const icon = n => `<svg class="ic-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;
const uiConfirm = (msg, o) => uiDialog(msg, { ...o });
const uiPrompt  = (msg, value, o) => uiDialog(msg, { input: true, value: value == null ? '' : value, ...o });

/* -----------------------------------------------------------------------------
 * 1.7 · NATIVE BRIDGE  (Capacitor wrapper ⇄ plain browser)
 * -----------------------------------------------------------------------------
 * The same file runs as a website, an installed PWA and inside a Capacitor shell.
 * Everything platform specific goes through NATIVE so the rest of the app never
 * asks "am I native?". Capacitor plugins are reached with Capacitor.registerPlugin
 * (no bundler needed); every call is optional and falls back to a web API.
 *
 *   NATIVE.isNative / .platform      'ios' | 'android' | 'web'
 *   NATIVE.haptic('light'|'medium'|'heavy'|'select'|'success')
 *   NATIVE.saveFile(blob, name)      share sheet / Files on phones, <a download> on desktop
 *   NATIVE.share({title,url,text})   system share sheet
 *   NATIVE.onAppState(fn)            fn(isActive) when the app goes to / returns from background
 *   NATIVE.onUrlOpen(fn)             fn(url) when a link / file opens the app
 *   NATIVE.shareBase                 public URL used for share links (window.MODULAR_CONFIG.shareBase)
 * --------------------------------------------------------------------------- */
const NATIVE = (() => {
  const C = window.Capacitor;
  const isNative = !!(C && typeof C.isNativePlatform === 'function' && C.isNativePlatform());
  const platform = isNative && C.getPlatform ? C.getPlatform() : 'web';
  const cfg = window.MODULAR_CONFIG || {};
  const plugs = {};
  const plug = name => {
    if (!isNative) return null;
    if (!(name in plugs)) { try { plugs[name] = C.registerPlugin(name); } catch (e) { plugs[name] = null; } }
    return plugs[name];
  };
  const quiet = p => { if (p && p.catch) p.catch(() => {}); };
  let lastHap = 0;
  const blobToBase64 = blob => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] || '');
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
  const api = {
    isNative, platform, plug,
    shareBase: cfg.shareBase || '',
    haptic(kind = 'light') {
      const t = performance.now();
      if (t - lastHap < 35) return;                      // never machine-gun the motor
      lastHap = t;
      const H = plug('Haptics');
      if (H) {
        if (kind === 'select')       quiet(H.selectionChanged && H.selectionChanged());
        else if (kind === 'success') quiet(H.notification && H.notification({ type: 'SUCCESS' }));
        else quiet(H.impact && H.impact({ style: kind.toUpperCase() }));
      } else if (navigator.vibrate && UIM.touch) {
        try { navigator.vibrate(kind === 'heavy' ? 18 : kind === 'medium' ? 12 : 7); } catch (e) {}
      }
    },
    async share({ title, url, text, files }) {
      const S = plug('Share');
      if (S) { await S.share({ title, url, text, dialogTitle: title }); return true; }
      if (navigator.share) { await navigator.share({ title, url, text, files }); return true; }
      return false;
    },
    /** Returns 'shared' | 'downloaded' | 'cancelled'. */
    async saveFile(blob, name) {
      if (isNative) {
        const FS = plug('Filesystem'), S = plug('Share');
        if (FS && S) {
          try {
            const r = await FS.writeFile({ path: name, data: await blobToBase64(blob), directory: 'CACHE', recursive: true });
            await S.share({ title: name, url: r.uri, dialogTitle: 'Save or share ' + name });
            return 'shared';
          } catch (e) {
            if (/cancel|dismiss/i.test(String(e && (e.message || e)))) return 'cancelled';
            console.warn('[native] save failed, falling back to a download', e);
          }
        }
      } else if (UIM.touch && navigator.canShare && typeof File === 'function') {
        try {
          const f = new File([blob], name, { type: blob.type || 'application/octet-stream' });
          const active = navigator.userActivation ? navigator.userActivation.isActive : true;
          if (active && navigator.canShare({ files: [f] })) {
            await navigator.share({ files: [f], title: name });
            return 'shared';
          }
        } catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name; a.rel = 'noopener';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 8000);
      return 'downloaded';
    },
    onAppState(fn) {
      const A = plug('App');
      if (A && A.addListener) quiet(A.addListener('appStateChange', s => fn(!!s.isActive)));
      document.addEventListener('visibilitychange', () => fn(document.visibilityState === 'visible'));
    },
    onUrlOpen(fn) {
      const A = plug('App');
      if (A && A.addListener) quiet(A.addListener('appUrlOpen', e => fn(e.url)));
    },
    backgroundAudio(on) {
      const B = platform === 'android' && plug('BackgroundAudio');
      if (B) quiet(on ? B.start() : B.stop());
    }
  };
  return api;
})();
document.documentElement.classList.toggle('native', NATIVE.isNative);
document.documentElement.classList.add('plat-' + NATIVE.platform);
UIM.native = NATIVE.isNative;
