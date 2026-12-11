/* eslint-disable no-restricted-globals */
/* Service Worker for FWMS Progressive Web App (Play Store TWA & Installable Mobile App) */

const APP_SHELL_CACHE = 'fwms-shell-v1';
const ASSETS_CACHE = 'fwms-assets-v1';
const BASE_PATH = '/csefaculty';

const PRECACHE_URLS = [
  `${BASE_PATH}/`,
  `${BASE_PATH}/index.html`,
  `${BASE_PATH}/manifest.json`,
  `${BASE_PATH}/offline.html`,
  `${BASE_PATH}/favicon.ico`,
  `${BASE_PATH}/logo.webp`,
  `${BASE_PATH}/icons/favicon-32.png`,
  `${BASE_PATH}/icons/favicon-96.png`,
  `${BASE_PATH}/icons/icon-192.png`,
  `${BASE_PATH}/icons/icon-512.png`,
  `${BASE_PATH}/icons/icon-maskable-192.png`,
  `${BASE_PATH}/icons/icon-maskable-512.png`,
  `${BASE_PATH}/icons/apple-touch-icon.png`,
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_SHELL_CACHE).then((cache) =>
      Promise.allSettled(
        PRECACHE_URLS.map((url) => cache.add(new Request(url, { cache: 'reload' })))
      )
    )
  );
});

self.addEventListener('activate', (event) => {
  const expected = new Set([APP_SHELL_CACHE, ASSETS_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => !expected.has(key)).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never intercept cross-origin requests or backend API routes
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith('/api') ||
    url.pathname.startsWith('/deva') ||
    url.pathname.startsWith(`${BASE_PATH}/api`) ||
    url.pathname.startsWith(`${BASE_PATH}/deva`) ||
    url.pathname.startsWith('/.well-known/')
  ) {
    return;
  }

  // Navigation requests: Network-first, fall back to cached app shell or offline page
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(APP_SHELL_CACHE).then((cache) => cache.put(`${BASE_PATH}/index.html`, copy));
          }
          return response;
        })
        .catch(async () => {
          const cachedIndex = await caches.match(`${BASE_PATH}/index.html`);
          if (cachedIndex) return cachedIndex;
          const offlineFallback = await caches.match(`${BASE_PATH}/offline.html`);
          return offlineFallback || Response.error();
        })
    );
    return;
  }

  // Hashed static bundles, icons & images: Cache-first + background refresh
  const isStaticAsset =
    url.pathname.startsWith(`${BASE_PATH}/static/`) ||
    url.pathname.startsWith(`${BASE_PATH}/icons/`) ||
    url.pathname.endsWith('.webp') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.woff2');

  if (isStaticAsset) {
    event.respondWith(
      caches.open(ASSETS_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (response && response.ok) {
              cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => null);

        return cached || (await networkPromise) || Response.error();
      })
    );
  }
});
