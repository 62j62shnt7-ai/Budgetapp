/* ==========================================================================
   Budget Control — Service Worker (v2.1)
   Network-first strategy for app shell assets, excludes external API queries.
   ========================================================================== */

const CACHE_NAME = 'budget-control-dev';
const APP_SHELL = /* build-shell */ [];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(APP_SHELL.map(path => new URL(path, self.registration.scope).href));
    await self.skipWaiting();
  })());
});

// Allow the page (executeAppRefresh) to promote a waiting worker immediately.
self.addEventListener('message', (event) => {
  if (event.data && event.data.action === 'skipWaiting') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys
          .filter((key) => key.startsWith('budget-control-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  // Cache Google Fonts (fonts.googleapis.com & fonts.gstatic.com) with stale-while-revalidate / cache-first
  const isGoogleFont = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';

  // Do not cache external data APIs (Google Drive, GIS, GitHub, live currency/gold rates) or non-http protocols
  if (
    (!isGoogleFont && url.origin !== self.location.origin) ||
    url.hostname.includes('googleapis.com') ||
    url.hostname.includes('google.com') ||
    url.hostname.includes('github.com') ||
    url.hostname.includes('githubusercontent.com') ||
    url.hostname.includes('open.er-api.com') ||
    url.hostname.includes('goldprice.org') ||
    url.hostname.includes('gold-api.com') ||
    !event.request.url.startsWith('http')
  ) {
    return;
  }

  // Network-first for navigation / HTML documents to guarantee users get latest app build
  if (event.request.mode === 'navigate' || event.request.destination === 'document') {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return networkResponse;
        })
        .catch(async () => {
          const cached = await caches.match(event.request);
          if (cached) return cached;
          const scope = self.registration?.scope || '/';
          const fallback =
            (await caches.match(scope)) ||
            (await caches.match(`${scope}index.html`)) ||
            (await caches.match('/'));
          if (fallback) return fallback;
          return new Response('Offline - Budget Control', {
            status: 503,
            statusText: 'Service Unavailable',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        })
    );
    return;
  }

  // Stale-while-revalidate for static assets
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      const fetchPromise = fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && (networkResponse.status === 200 || networkResponse.type === 'opaque')) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return networkResponse;
        })
        .catch(() => {
          if (cachedResponse) return cachedResponse;
          return new Response('Offline - asset unavailable', {
            status: 503,
            statusText: 'Service Unavailable',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        });

      return cachedResponse || fetchPromise;
    })
  );
});
