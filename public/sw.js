/* PM-TU service worker — offline draft shell (local Phase 5 stub).
 * Never cache-first HTML navigations: / is dynamic (portfolio list) and
 * must reflect in-memory creates. Cache only static shell assets. */
const CACHE = "pm-tu-shell-v2";
const PRECACHE = ["/manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isHtmlNavigation(req) {
  if (req.mode === "navigate") return true;
  const accept = req.headers.get("accept") || "";
  return accept.includes("text/html");
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  // Always network for HTML / RSC navigations — portfolio + lists are live.
  if (isHtmlNavigation(req)) {
    event.respondWith(
      fetch(req).catch(() => caches.match("/manifest.webmanifest"))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((hit) => {
      return (
        hit ||
        fetch(req)
          .then((res) => {
            const copy = res.clone();
            const url = new URL(req.url);
            const staticAsset =
              url.pathname.startsWith("/_next/static/") ||
              url.pathname === "/manifest.webmanifest" ||
              /\.(png|svg|ico|webp|woff2?)$/.test(url.pathname);
            if (res.ok && staticAsset) {
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          })
          .catch(() => caches.match(req) || Response.error())
      );
    })
  );
});

self.addEventListener("push", (event) => {
  const data = event.data
    ? event.data.json()
    : { title: "PM-TU", body: "Alert" };
  event.waitUntil(
    self.registration.showNotification(data.title || "PM-TU", {
      body: data.body || "",
      icon: "/icon-192.png",
    })
  );
});
