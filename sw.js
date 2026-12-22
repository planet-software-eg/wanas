/* وَنس service worker
   Purpose: make the site installable (Chrome needs a fetch handler) and give
   the installed app a small offline screen.
   It never caches the app shell, the JS/CSS bundle or any API response, so a
   new deploy is served fresh and nothing shows stale content. The only cached
   file is offline.html, used when the network is down. */

const CACHE = "wanas-offline-v2";
const OFFLINE_URL = "./offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(CACHE);
        await cache.add(new Request(OFFLINE_URL, { cache: "reload" }));
      } catch (err) {
        /* offline page is a nicety; installation must not fail because of it */
      }
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      /* Only clean up our own caches: Cache Storage is shared with every other app
         on this origin (planet-software-eg.github.io), so deleting unrelated keys
         would break sibling apps. */
      await Promise.all(keys.filter((k) => k.startsWith("wanas-") && k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch (err) {
    return;
  }
  if (url.origin !== self.location.origin) return;

  /* Page loads: always network first; offline screen only if the network fails. */
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          return await fetch(req);
        } catch (err) {
          const cache = await caches.open(CACHE);
          const cached = await cache.match(OFFLINE_URL);
          if (cached) return cached;
          throw err;
        }
      })()
    );
    return;
  }

  /* Everything else (bundles, images, API calls) goes straight to the network. */
});
