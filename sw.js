// Service worker: la app funciona sin conexión y se actualiza sola.
// Todo lo propio (HTML, JS, prices.json): red primero (sin caché HTTP) y caché si no hay conexión.
const CACHE = 'patrimonio-v7';
const FILES = ['./', './index.html', './logic.js', './model.js', './sync.js', './analysis.js', './manifest.json', './icon-192.png', './icon-512.png', './icon.svg', './apple-touch-icon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('message', e => { if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url); if (url.origin !== location.origin) return;
  const key = url.pathname.endsWith('prices.json') ? new Request('./prices.json') : (e.request.mode === 'navigate' ? new Request('./index.html') : e.request);
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(res => { if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)); } return res; })
    .catch(() => caches.match(key, { ignoreSearch: true }).then(h => h || (e.request.mode === 'navigate' ? caches.match('./index.html') : undefined))));
});
