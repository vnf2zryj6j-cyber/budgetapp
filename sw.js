// Service worker: bewaart de app-bestanden zodat hij offline werkt.
// Verhoog VERSION bij elke nieuwe versie, dan haalt de telefoon de update op.
const VERSION = 'v2';
const FILES = ['./', 'index.html', 'styles.css', 'manifest.webmanifest',
  'dist/app.js', 'dist/calc.js', 'dist/store.js', 'dist/defaults.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Eerst netwerk (zodat updates direct binnenkomen), bij geen verbinding de opgeslagen versie.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request).then(r => {
      const copy = r.clone();
      caches.open(VERSION).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
