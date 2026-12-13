// Keeps the last version of the app that loaded, so it also opens without a connection.
// The calendar itself is in localStorage and never passes through here.
const CACHE = 'tokizora-shell-v1';
const FIXED = ['/manifest.json', '/favicon.svg', '/fonts/outfit.woff', '/fonts/cormorant-garamond.woff', '/wasm/tokizora_wasm_bg.wasm'];

const scriptsIn = (html) => [...html.matchAll(/src="(\/_expo\/[^"]+)"/g)].map((m) => m[1]);

/** Saves a page with its scripts, and drops scripts of older versions. */
async function saveShell(response) {
  const cache = await caches.open(CACHE);
  const scripts = scriptsIn(await response.clone().text());
  const missing = [];
  for (const src of scripts) {
    if (!(await cache.match(src))) missing.push(src);
  }
  await cache.addAll(missing);
  await cache.put('/', response);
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
      await saveShell(await fetch('/', { cache: 'reload' }));
      await self.skipWaiting();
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
          if (response.ok) event.waitUntil(saveShell(response.clone()).catch(() => undefined));
          return response;
        },
        async () => (await caches.match('/')) ?? Response.error(),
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
