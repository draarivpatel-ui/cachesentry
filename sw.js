/* CacheSentry — sw.js
 * Service worker for offline-first support.
 * Caches all app shell resources on install. No external requests.
 */

var CACHE_NAME = 'cachesentry-v2';
var CACHE_PREFIX = 'cachesentry-';
var APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './src/policies.js',
  './src/workloads.js',
  './src/simulate.js',
  './src/app.js',
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(APP_SHELL);
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (names) {
      return Promise.all(
        names.filter(function (n) {
          return n !== CACHE_NAME && n.indexOf(CACHE_PREFIX) === 0;
        }).map(function (n) { return caches.delete(n); })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', function (event) {
  // Only handle same-origin GET requests; never proxy external URLs
  if (event.request.method !== 'GET') return;
  var url = new URL(event.request.url);
  if (url.origin !== location.origin) return;

  event.respondWith(
    caches.match(event.request).then(function (cached) {
      if (cached) return cached;
      return fetch(event.request).then(function (resp) {
        // Cache same-origin responses for offline use
        if (resp.ok) {
          var clone = resp.clone();
          caches.open(CACHE_NAME).then(function (cache) { cache.put(event.request, clone); });
        }
        return resp;
      });
    })
  );
});
