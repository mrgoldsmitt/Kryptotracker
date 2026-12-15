const CACHE_NAME = 'kryptotracker-v2.0.0';

const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/manifest-light.json',
  '/favicon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-light-192.png',
  '/icon-light-512.png',
  '/offline.html',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => Promise.allSettled(PRECACHE_URLS.map((u) => cache.add(u))))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = event.request.url;

  // Never cache API, WebSocket, or non-GET requests
  if (
    event.request.method !== 'GET' ||
    url.includes('/api/') ||
    url.includes('/ws/') ||
    url.endsWith('.map')
  ) {
    return;
  }

  // Navigation requests: network first, fallback to cached shell or offline.html
  if (event.request.mode === 'navigate' || event.request.destination === 'document') {
    event.respondWith(
      (async () => {
        try {
          const networkResp = await fetch(event.request);
          if (networkResp && networkResp.ok) {
            const cache = await caches.open(CACHE_NAME);
            cache.put(event.request, networkResp.clone());
            return networkResp;
          }
        } catch {
          // offline
        }
        const cached = await caches.match(event.request);
        if (cached) return cached;
        return (await caches.match('/offline.html')) || Response.error();
      })()
    );
    return;
  }

  // Static assets: network first, fallback to cache
  event.respondWith(
    (async () => {
      try {
        const networkResp = await fetch(event.request);
        if (networkResp && networkResp.ok && url.startsWith(self.location.origin)) {
          const cache = await caches.open(CACHE_NAME);
          cache.put(event.request, networkResp.clone());
        }
        return networkResp;
      } catch {
        const cached = await caches.match(event.request);
        return cached || Response.error();
      }
    })()
  );
});
