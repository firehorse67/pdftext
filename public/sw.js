// Replaced at build time (see precacheManifestPlugin in vite.config.ts) with every hashed
// asset in dist/ and a version derived from them, so each build installs a fresh cache
// without manual CACHE_VERSION bumps, and every tool works offline after the first visit.
const BUILD_MANIFEST = /*__PRECACHE_MANIFEST__*/ { version: 'dev', assets: [] };
const CACHE_VERSION = `pdftext-offline-${BUILD_MANIFEST.version}`;
// The local server sends `Vary: Origin`, and module imports carry an Origin header that the
// precache requests did not, so cached files would never match without ignoreVary.
const MATCH_OPTIONS = { ignoreVary: true };
const APP_SHELL = [
  // Page addresses, not their .html files: Cloudflare redirects /index.html to /, and a
  // redirected response can't be used to open a page.
  '/',
  '/pdf-notes',
  '/manifest.webmanifest',
  '/manifest-viewer.webmanifest',
  '/favicon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-viewer.svg',
  '/icon-viewer-192.png',
  '/icon-viewer-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll([...APP_SHELL, ...BUILD_MANIFEST.assets]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_VERSION).map((oldKey) => caches.delete(oldKey)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.pathname.startsWith('/__open__/')) return;

  const isSameOrigin = url.origin === self.location.origin;
  // OCR engine/language files and pdf.js decoders, cMaps and fonts (large or numerous, rarely
  // change): cached on first use, not at install.
  const isLazyAsset =
    isSameOrigin &&
    ['/ocr/', '/pdfjs/', '/fonts/'].some((prefix) => url.pathname.startsWith(prefix));

  if (!isSameOrigin) return;

  // Navigation requests fall back to the cached page so client-side routes work offline
  // (pdf-notes.html carries the PDF Viewer manifest).
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          // Only store real pages: when a Cloudflare Access sign-in has expired, the response
          // is a redirect to the sign-in page, which the browser follows.
          if (response.status === 200 && !response.redirected) {
            const clone = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() =>
          caches.match(url.pathname.startsWith('/pdf-notes') ? '/pdf-notes' : '/', MATCH_OPTIONS),
        ),
    );
    return;
  }

  // Hashed build assets never change, so serve them cache-first (they were precached at install).
  if (isSameOrigin && url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(event.request, MATCH_OPTIONS).then(
        (cached) =>
          cached ||
          fetch(event.request).then((response) => {
            if (response && response.status === 200) {
              const clone = response.clone();
              caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, clone));
            }
            return response;
          }),
      ),
    );
    return;
  }

  // Network-first for other same-origin app files so local updates take effect immediately,
  // falling back to cache offline; cache-first for the large OCR files.
  if (isLazyAsset) {
    event.respondWith(
      caches.match(event.request, MATCH_OPTIONS).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, clone));
          }
          return response;
        });
      }),
    );
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request, MATCH_OPTIONS)),
  );
});
