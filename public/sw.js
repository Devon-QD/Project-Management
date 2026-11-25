/* PM-TU service worker — local Phase 5 stub.
 *
 * Retires immediately: clear caches + unregister. Do not client.navigate
 * (that raced with PwaRegister reload). HTML is always network-fetched
 * while this worker is briefly alive.
 */
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
      await self.registration.unregister();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(fetch(event.request));
});
