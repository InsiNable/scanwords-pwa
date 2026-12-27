import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pwaRoot = path.resolve(__dirname, '..');
const distDir = path.join(pwaRoot, 'dist');

function walkFiles(dir, baseDir) {
  const result = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      result.push(...walkFiles(full, baseDir));
    } else if (entry.isFile()) {
      const rel = './' + path.relative(baseDir, full).split(path.sep).join('/');
      if (rel !== './sw.js') {
        result.push(rel);
      }
    }
  }
  return result.sort();
}

const files = walkFiles(distDir, distDir);
const hash = crypto.createHash('sha256');
for (const rel of files) {
  hash.update(rel);
  hash.update(fs.readFileSync(path.join(distDir, rel.slice(2))));
}
const versionHash = hash.digest('hex').slice(0, 12);
const cacheName = `scanwords-pwa-${versionHash}`;

// Always include root './' alongside './index.html' so both navigation URLs work offline
const precacheUrls = ['./', ...files];

const swSource = `// Auto-generated Service Worker for 100% offline Scanwords PWA
const CACHE_NAME = ${JSON.stringify(cacheName)};
const PRECACHE_URLS = ${JSON.stringify(precacheUrls, null, 2)};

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
`;

fs.writeFileSync(path.join(distDir, 'sw.js'), swSource, 'utf8');
console.log(`[build-sw] Generated dist/sw.js (${cacheName}) precaching ${precacheUrls.length} files.`);
