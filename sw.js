// Auto-generated Service Worker for 100% offline Scanwords PWA
const CACHE_NAME = "scanwords-pwa-ac211b121a9d";
const PRECACHE_URLS = [
  "./",
  "./assets/generator.worker-D-WaAfnS.js",
  "./assets/index-BcfhxM9B.js",
  "./assets/index-WQdBFLV5.css",
  "./assets/lexicon/ru_scanwords_v1.tsv",
  "./assets/packs/01_mini_warmup.scw.json",
  "./assets/packs/02_classic_paper.scw.json",
  "./assets/packs/03_large_tablet.scw.json",
  "./assets/packs/04_giant_erudite.scw.json",
  "./assets/packs/index.json",
  "./icons/apple-touch-icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon.svg",
  "./index.html",
  "./manifest.webmanifest"
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      // Cache all app shell, worker, icons, lexicon (7,141 words), and all 70 starter puzzles
      await cache.addAll(PRECACHE_URLS);
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('scanwords-pwa-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;

      return fetch(req)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return response;
        })
        .catch(() => {
          if (req.mode === 'navigate') {
            return caches.match('./index.html').then((r) => r || caches.match('./'));
          }
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        });
    })
  );
});
