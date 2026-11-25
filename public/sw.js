/* PM-TU service worker — offline draft shell (local Phase 5 stub) */
const CACHE = "pm-tu-shell-v1";
const PRECACHE = ["/", "/manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  event.respondWith(
    caches.match(req).then((hit) => {
      return (
        hit ||
        fetch(req)
          .then((res) => {
            const copy = res.clone();
            if (res.ok && req.url.startsWith(self.location.origin)) {
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          })
          .catch(() => caches.match("/") || Response.error())
      );
    })
  );
});

self.addEventListener("push", (event) => {
  const data = event.data ? event.data.json() : { title: "PM-TU", body: "Alert" };
  event.waitUntil(
    self.registration.showNotification(data.title || "PM-TU", {
      body: data.body || "",
      icon: "/icon-192.png",
    })
  );
});
