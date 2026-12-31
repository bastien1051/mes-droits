const CACHE = "mes-droits-v7";
const SHELL = ["/", "/index.html", "/app.css", "/app.js", "/shared/calculators.js", "/manifest.webmanifest", "/icons/icon.svg", "/icons/icon-192.png", "/data/situations.json", "/data/values.json", "/fonts/fraunces-latin-700-normal.woff2", "/fonts/source-sans-3-latin-400-normal.woff2"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET") return;
  if (url.pathname.startsWith("/api/")) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(event.request);
      try {
        const fresh = await fetch(event.request);
        if (fresh.ok && (url.pathname.startsWith("/corpus/") || url.pathname.startsWith("/data/") || SHELL.includes(url.pathname))) {
          cache.put(event.request, fresh.clone());
        }
        return fresh;
      } catch (err) {
        if (cached) return cached;
        throw err;
      }
    }),
  );
});
