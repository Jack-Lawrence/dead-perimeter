// Keeps the last complete version for playing without a signal, and always tries for the newest one.
// The page lists the files it needs (web/pack.py), each named after its contents, so only what changed is downloaded.
// A new page is kept once all of its files are here, or as soon as it has been played.
const CACHE = 'dead-perimeter-2', PATIENCE = 4000, ANSWER = 1500, QUIET = 12000;
const HOME = new URL('./', location).href, EXTRAS = ['manifest.webmanifest', 'icon-180.png', 'icon-512.png', 'icon-round-512.png'];
const full = path => new URL(path, HOME).href;
const listed = html => {
  const line = /<script type="application\/json" id="parts">(.*?)<\/script>/.exec(html);
  if (!line) throw new Error('Not the game');       // a sign-in page, say
  const parts = JSON.parse(line[1]), form = 'DecompressionStream' in self ? 0 : 1;
  return { game: full(parts.game[form]), rest: [...Object.values(parts.letters || {}).map(both => both[form]), ...Object.values(parts.sounds)].map(full) };
};
// Hotels and trains answer everything with their own sign-in page. Kept under the name of a sound, it would stay for good.
const real = r => r.ok && r.status === 200 && !/html/.test(r.headers.get('content-type'));
const wait = ms => new Promise(done => setTimeout(done, ms));
// Fetches a file, and gives up on a signal that has gone quiet. Whoever asks for the same file meanwhile waits for this
// one, so without an end to it they would wait for good.
async function whole(url) {
  const stop = new AbortController();
  let timer = 0;
  const listen = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), QUIET); };
  listen();
  try {
    const r = await fetch(url, { signal: stop.signal });
    if (!real(r)) throw new Error(url);
    const reader = r.body.getReader(), pieces = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pieces.push(value);
      listen();
    }
    return new Response(new Blob(pieces), { headers: { 'Content-Type': r.headers.get('content-type') || 'application/octet-stream' } });
  } finally { clearTimeout(timer); }
}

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
  await cache.put(url, await whole(url));
})());

// Looks for the newest page. `ready`: it can start. `done`: all of it is kept, and what it doesn't need is gone, unless
// a page is already up (`shown`), as that may be an older one still using its own files.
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
  // With no room left for a new version it's played straight off the network, rather than the old one for ever
  const ready = keep(game).catch(e => { if (!e || e.name !== 'QuotaExceededError') throw e; }), copy = page.clone(), begun = page.clone();
  ready.catch(() => {});
  const done = keep(game).then(async () => {
    for (const url of rest) await keep(url);       // one after another, so the game's own requests aren't held up
    await Promise.all(EXTRAS.map(async name => { const r = await fetch(full(name), { cache: 'no-cache' }); if (real(r)) await cache.put(full(name), r); }));
    await cache.put(HOME, copy);
    // The version before may be on screen, and still wants the music of stages it hasn't got to. Its files go next time.
    if (!before) await tidy();
  });
  done.catch(() => {});
  return { page, ready, done, begun: async () => { if (await cache.match(game)) await cache.put(HOME, begun); } };
}

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(newest(true).then(n => n.done));      // this page may be from before the version that's kept
});
self.addEventListener('activate', e => e.waitUntil((async () => {
  await caches.delete('dead-perimeter');        // where versions in one big file were kept
  await self.clients.claim();
})()));

self.addEventListener('message', e => { if (e.data === 'look') e.waitUntil(newest(true).then(n => n.done).catch(() => {})); });

async function open(e) {
  let cache, saved;
  try { cache = await caches.open(CACHE); saved = await cache.match(HOME); } catch {}       // a browser may refuse to keep anything
  if (!saved) {       // straight off the network, and kept once the page has asked for its own files
    e.waitUntil(wait(PATIENCE).then(() => newest(true)).then(n => n.done).catch(() => {}));
    return fetch(e.request);
  }
  const found = newest();
  e.waitUntil(found.then(n => n.done).catch(() => {}));       // kept even if the old one is shown meanwhile
  // A weak signal shouldn't keep you waiting: a moment for an answer, and longer only if there's something new on its way
  const after = ms => new Promise(done => setTimeout(done, ms, saved));
  const shown = await Promise.race([found.then(async n => { await n.ready; return n; }).catch(() => saved), after(PATIENCE),
    after(ANSWER).then(async () => await Promise.race([found.then(() => true, () => true), after(0)]) === true ? after(PATIENCE) : saved)]);
  if (shown === saved) return saved;
  // Once a version has been played, no older one may open: it would drop from the save whatever it doesn't know. So this is
  // the one that's kept from here on, even if some of its music never gets here.
  if (shown.begun) e.waitUntil(shown.begun().catch(() => {}));
  return shown.page;
}
async function get(e) {
  const url = e.request.url;
  let cache, saved;
  try {
    cache = await caches.open(CACHE);
    if (coming.has(url)) await coming.get(url).catch(() => {});
    saved = await cache.match(url);
  } catch {}
  if (saved && real(saved)) return saved;
  const r = await fetch(e.request);
  if (cache && real(r)) e.waitUntil(store(url, cache.put(url, r.clone())).catch(() => {}));
  return r;
}
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url), path = url.origin + url.pathname;
  if (e.request.method !== 'GET' || !path.startsWith(HOME)) return;
  const name = path.slice(HOME.length);
  if (e.request.mode === 'navigate') { if (name === '' || name === 'index.html') e.respondWith(open(e)); }
  else if (EXTRAS.includes(name) || /^(game|sounds\/\w+|letters\/\w+)-\w+\.(wasm|wasm\.gz|mp3|font|font\.gz)$/.test(name)) e.respondWith(get(e));
});
