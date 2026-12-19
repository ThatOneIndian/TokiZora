// Keeps the last version of the app that loaded, so it also opens without a connection.
// The calendar itself is in localStorage and never passes through here.
// On tokizora.hoshizora.app the app is at /app/ and / is the welcome page; in the desktop build and
// the e2e server the app is at / too. Each page is kept under its own path.
const CACHE = 'tokizora-shell-v2';
const FIXED = ['/manifest.json', '/favicon.svg', '/fonts/outfit.woff', '/fonts/cormorant-garamond.woff', '/wasm/tokizora_wasm_bg.wasm'];

const scriptsIn = (html) => [...html.matchAll(/src="(\/_expo\/[^"]+)"/g)].map((m) => m[1]);

/** Saves a page under its path. For the app, also its scripts, dropping scripts of older versions. */
async function savePage(path, response) {
  const cache = await caches.open(CACHE);
  const scripts = scriptsIn(await response.clone().text());
  if (scripts.length === 0) {
    await cache.put(path, response);
    return;
  }
  const missing = [];
  for (const src of scripts) {
    if (!(await cache.match(src))) missing.push(src);
  }
  await cache.addAll(missing);
  await cache.put(path, response);
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/_expo/') && !scripts.includes(pathname)) await cache.delete(request);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(FIXED);
      const app = await fetch('/app/', { cache: 'reload' }).catch(() => null);
      if (app && app.ok && scriptsIn(await app.clone().text()).length > 0) await savePage('/app/', app);
      await savePage('/', await fetch('/', { cache: 'reload' }));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).then(
        (response) => {
          if (response.ok && !response.redirected) {
            event.waitUntil(savePage(url.pathname, response.clone()).catch(() => undefined));
          }
          return response;
        },
        async () =>
          (await caches.match(url.pathname)) ??
          (url.pathname.startsWith('/app') ? await caches.match('/app/') : undefined) ??
          (await caches.match('/')) ??
          Response.error(),
      ),
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cached = await caches.match(request);
      // These never change under the same name.
      if (cached && /^\/(_expo|fonts)\//.test(url.pathname)) return cached;
      try {
        const response = await fetch(request);
        if (response.ok && FIXED.includes(url.pathname)) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(url.pathname, copy)));
        }
        return response;
      } catch {
        return cached ?? Response.error();
      }
    })(),
  );
});
