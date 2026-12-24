'use strict';
/**
 * Krikbuzz Live service worker (Bonus PWA).
 * - App shell: cache-first so the scorecard UI opens offline.
 * - API reads (matches / balls / leaderboard / insights / summary):
 *   network-first, falling back to the last cached scorecard offline.
 * - Writes and WebSocket traffic are never cached.
 */
const SHELL_CACHE = 'krikbuzz-shell-v11-1';
const DATA_CACHE = 'krikbuzz-data-v11-1';
const SHELL = ['/', '/index.html', '/style.css', '/app.js', '/manifest.json', '/icon.svg', '/icon-maskable.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => ![SHELL_CACHE, DATA_CACHE].includes(k)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    // Network-first: live data when online, last scorecard when offline.
    event.respondWith(fetch(event.request).then((res) => {
      const copy = res.clone();
      caches.open(DATA_CACHE).then((c) => c.put(event.request, copy));
      return res;
    }).catch(() => caches.match(event.request).then((hit) => hit || new Response(
      JSON.stringify({ error: 'offline', message: 'You are offline; showing the last cached scorecard.' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }))));
    return;
  }
  event.respondWith(caches.match(event.request).then((hit) => hit || fetch(event.request).then((res) => {
    const copy = res.clone();
    caches.open(SHELL_CACHE).then((c) => c.put(event.request, copy));
    return res;
  })));
});
