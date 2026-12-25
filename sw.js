// Keeps the last complete version for playing without a signal, and always tries for the newest one.
// The page lists the files it needs (web/pack.py), each named after its contents, so only what changed is downloaded.
// A new page is only kept once all of its files are here, so what's kept always works.
const CACHE = 'dead-perimeter-2', PATIENCE = 4000;
const HOME = new URL('./', location).href, EXTRAS = ['manifest.webmanifest', 'icon-180.png', 'icon-512.png'];
const full = path => new URL(path, HOME).href;
const listed = html => {
  const line = /<script type="application\/json" id="parts">(.*?)<\/script>/.exec(html);
  if (!line) throw new Error('Not the game');       // a sign-in page, say
  const parts = JSON.parse(line[1]);
  return { game: full(parts.game['DecompressionStream' in self ? 0 : 1]), sounds: Object.values(parts.sounds).map(full) };
};

const coming = new Map();       // so nothing is fetched twice at once
const store = (url, getting) => {
  const done = getting.finally(() => coming.delete(url));
  coming.set(url, done);
  done.catch(() => {});
  return done;
};
const keep = url => coming.get(url) || store(url, (async () => {
  const cache = await caches.open(CACHE);
  if (await cache.match(url)) return;
  const r = await caches.match(url) || await fetch(url);
  if (!r.ok) throw new Error(url);
  await cache.put(url, r);
})());

// Looks for the newest page. `ready`: it can start. `done`: all of it is kept, and what it doesn't need is gone.
async function newest() {
  const page = await fetch(HOME, { cache: 'no-cache' });
  if (!page.ok) throw new Error('No answer');
  const html = await page.clone().text(), { game, sounds } = listed(html);
  const cache = await caches.open(CACHE), saved = await cache.match(HOME);
  if (saved && await saved.text() === html) return { page, ready: null, done: null };
  const ready = keep(game), copy = page.clone();
  const done = ready.then(async () => {
    await Promise.all(sounds.map(keep));
    await Promise.all(EXTRAS.map(async name => { const r = await fetch(full(name), { cache: 'no-cache' }); if (r.ok) await cache.put(full(name), r); }));
    await cache.put(HOME, copy);
    const needed = new Set([HOME, game, ...sounds, ...EXTRAS.map(full)]);
    for (const old of await cache.keys()) if (!needed.has(old.url)) await cache.delete(old);
  });
  done.catch(() => {});
  return { page, ready, done };
}

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(newest().then(n => n.done));
});
self.addEventListener('activate', e => e.waitUntil((async () => {
  await caches.delete('dead-perimeter');        // where versions in one big file were kept
  await self.clients.claim();
})()));

async function open(e) {
  const cache = await caches.open(CACHE), saved = await cache.match(HOME);
  const found = newest();
  e.waitUntil(found.then(n => n.done).catch(() => {}));       // kept even if the old one is shown meanwhile
  if (!saved) return fetch(e.request);
  const slow = new Promise(done => setTimeout(done, PATIENCE, saved));      // a weak signal shouldn't keep you waiting
  return Promise.race([found.then(async n => { await n.ready; return n.page; }).catch(() => saved), slow]);
}
async function get(e) {
  const url = e.request.url, cache = await caches.open(CACHE);
  if (coming.has(url)) await coming.get(url).catch(() => {});
  const saved = await cache.match(url);
  if (saved) return saved;
  const r = await fetch(e.request);
  if (r.ok && r.status === 200) e.waitUntil(store(url, cache.put(url, r.clone())).catch(() => {}));
  return r;
}
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url), path = url.origin + url.pathname;
  if (e.request.method !== 'GET' || !path.startsWith(HOME)) return;
  const name = path.slice(HOME.length);
  if (e.request.mode === 'navigate') { if (name === '' || name === 'index.html') e.respondWith(open(e)); }
  else if (EXTRAS.includes(name) || /^(game|sounds\/\w+)-\w+\.(wasm|wasm\.gz|mp3)$/.test(name)) e.respondWith(get(e));
});
