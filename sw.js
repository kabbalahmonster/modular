/* MODULAR service worker — makes the installed web app work offline.
 *
 *   • The app shell (index.html, manifest, icons) is pre-cached on install.
 *   • Navigations are "network first, cache fallback": you always get the newest
 *     index.html when online, and the last good copy when offline.
 *   • Other same-origin files are network-first with cache fallback, avoiding a new
 *     index.html being paired with stale JS/CSS after a deployment.
 * The build injects a content revision into CACHE. This file is NOT used inside the
 * native (Capacitor) wrapper — the app is already bundled there. */
const CACHE = 'modular-/*BUILD_REV*/';
/* `npm run build` expands this list with every ordered source asset. */
const SHELL = [/*BUILD_ASSETS*/];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('modular-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(res => {
      const copy = res.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); return res;
    }).catch(() => caches.match('./index.html')));
    return;
  }
  e.respondWith(fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req)));
});
