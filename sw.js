// Keeps the last complete version for playing without a signal, and always tries for the newest one.
// The page lists the files it needs (web/pack.py), each named after its contents, so only what changed is downloaded.
// A new page is only kept once all of its files are here, so what's kept always works.
const CACHE = 'dead-perimeter-2', PATIENCE = 4000, ANSWER = 1500;
const HOME = new URL('./', location).href, EXTRAS = ['manifest.webmanifest', 'icon-180.png', 'icon-512.png', 'icon-round-512.png'];
const full = path => new URL(path, HOME).href;
const listed = html => {
  const line = /<script type="application\/json" id="parts">(.*?)<\/script>/.exec(html);
  if (!line) throw new Error('Not the game');       // a sign-in page, say
  const parts = JSON.parse(line[1]), form = 'DecompressionStream' in self ? 0 : 1;
  return { game: full(parts.game[form]), rest: [...Object.values(parts.sounds), ...Object.values(parts.letters || {}).map(both => both[form])].map(full) };
};
// Hotels and trains answer everything with their own sign-in page. Kept under the name of a sound, it would stay for good.
const real = r => r.ok && r.status === 200 && !/html/.test(r.headers.get('content-type'));

const coming = new Map();       // so nothing is fetched twice at once
const store = (url, getting) => {
  const done = getting.finally(() => coming.delete(url));
  coming.set(url, done);
  done.catch(() => {});
  return done;
};
const keep = url => coming.get(url) || store(url, (async () => {
  const cache = await caches.open(CACHE);
  const had = await cache.match(url);
  if (had && real(had)) return;
  const r = await fetch(url);
  if (!real(r)) throw new Error(url);
  await cache.put(url, r);
})());

// Looks for the newest page. `ready`: it can start. `done`: all of it is kept, and what it doesn't need is gone, unless
// the page that asked is already up (`shown`), as that may be an older one still using its own files.
async function newest(shown) {
  const page = await fetch(HOME, { cache: 'no-cache' });
  if (!page.ok) throw new Error('No answer');
  const html = await page.clone().text(), { game, rest } = listed(html);
  const cache = await caches.open(CACHE), saved = await cache.match(HOME), before = saved && await saved.text();
  const needed = new Set([HOME, game, ...rest, ...EXTRAS.map(full)]), here = new Set((await cache.keys()).map(r => r.url));
  const tidy = async () => { for (const old of await cache.keys()) if (!needed.has(old.url)) await cache.delete(old); };
  if (before === html) {        // nothing new, though a file may have been lost, or be left over from the version before
    const done = Promise.all([...needed].filter(url => !here.has(url)).map(keep)).then(() => { if (!shown) return tidy(); });
    done.catch(() => {});
    return { page, ready: here.has(game) ? null : keep(game), done };
  }
  const ready = keep(game), copy = page.clone();
  const done = ready.then(async () => {
    for (const url of rest) await keep(url);       // one after another, so the game's own requests aren't held up
    await Promise.all(EXTRAS.map(async name => { const r = await fetch(full(name), { cache: 'no-cache' }); if (real(r)) await cache.put(full(name), r); }));
    await cache.put(HOME, copy);
    // The version before may be on screen, and still wants the music of stages it hasn't got to. Its files go next time.
    if (!before) await tidy();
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

self.addEventListener('message', e => { if (e.data === 'look') e.waitUntil(newest(true).then(n => n.done).catch(() => {})); });

async function open(e) {
  const cache = await caches.open(CACHE), saved = await cache.match(HOME);
  const found = newest();
  e.waitUntil(found.then(n => n.done).catch(() => {}));       // kept even if the old one is shown meanwhile
  if (!saved) return fetch(e.request);
  // A weak signal shouldn't keep you waiting: a moment for an answer, and longer only if there's something new on its way
  const after = ms => new Promise(done => setTimeout(done, ms, saved));
  return Promise.race([found.then(async n => { await n.ready; return n.page; }).catch(() => saved), after(PATIENCE),
    after(ANSWER).then(async () => await Promise.race([found.then(() => true, () => true), after(0)]) === true ? after(PATIENCE) : saved)]);
}
async function get(e) {
  const url = e.request.url, cache = await caches.open(CACHE);
  if (coming.has(url)) await coming.get(url).catch(() => {});
  const saved = await cache.match(url);
  if (saved && real(saved)) return saved;
  const r = await fetch(e.request);
  if (real(r)) e.waitUntil(store(url, cache.put(url, r.clone())).catch(() => {}));
  return r;
}
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url), path = url.origin + url.pathname;
  if (e.request.method !== 'GET' || !path.startsWith(HOME)) return;
  const name = path.slice(HOME.length);
  if (e.request.mode === 'navigate') { if (name === '' || name === 'index.html') e.respondWith(open(e)); }
  else if (EXTRAS.includes(name) || /^(game|sounds\/\w+|letters\/\w+)-\w+\.(wasm|wasm\.gz|mp3|font|font\.gz)$/.test(name)) e.respondWith(get(e));
});
