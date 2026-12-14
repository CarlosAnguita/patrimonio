// Service worker: la app funciona sin conexión. HTML y prices.json: red primero; resto: caché primero.
const CACHE = 'patrimonio-v1';
const FILES = ['./', './index.html', './logic.js', './model.js', './manifest.json', './icon-192.png', './icon-512.png', './icon.svg', './apple-touch-icon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url); if (url.origin !== location.origin) return;
  const fresh = e.request.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/') || url.pathname.endsWith('prices.json') || url.pathname.endsWith('.js');
  const key = url.pathname.endsWith('prices.json') ? new Request('./prices.json') : e.request;
  if (fresh) {
    e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(res => { if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)); } return res; }).catch(() => caches.match(key, { ignoreSearch: true }).then(h => h || caches.match('./index.html'))));
    return;
  }
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(res => { if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return res; })));
});
