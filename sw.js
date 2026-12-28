const CACHE_NAME = 'zeittrack-offline-v4';
const APP_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './storage.js',
  './de-datetime.js',
  './pauschale.js',
  './export.js',
  './pdf-export.js',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // API-Aufrufe nicht aus dem Cache bedienen
  if (url.pathname.startsWith('/api/')) return;

  // Offline-first für App-Dateien (Query-String wie ?v=4 ignorieren)
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) {
        // Im Hintergrund aktualisieren, falls Internet/Server da ist
        fetch(req)
          .then((res) => {
            if (res && res.ok && res.type === 'basic') {
              caches.open(CACHE_NAME).then((cache) => cache.put(req, res.clone()));
            }
          })
          .catch(() => {});
        return cached;
      }
      return fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html'));
    })
  );
});
