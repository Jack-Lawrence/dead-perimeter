// Always tries for the newest version, and falls back to the last one downloaded when there's no signal
const CACHE = 'dead-perimeter';
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(['./', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png'])));
});
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request, { cache: 'no-cache' });
    e.waitUntil(fresh.then(r => r.ok && cache.put(e.request, r.clone())).catch(() => {}));      // kept even if the old one was shown meanwhile
    if (!saved) return fresh;
    const slow = new Promise(done => setTimeout(done, 6000, saved));      // a weak signal shouldn't keep you waiting
    fresh.catch(() => {});
    return Promise.race([fresh.then(r => r.ok ? r : saved).catch(() => saved), slow]);      // nor should a sign-in page or a server that's down
  })());
});
