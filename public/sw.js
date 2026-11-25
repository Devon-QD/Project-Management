/* PM-TU service worker — local Phase 5 stub.
 *
 * Retires immediately: clear caches + unregister. Do not claim clients and
 * do not client.navigate (that races soft-nav / PwaRegister). HTML and RSC
 * payloads are always network-fetched while this worker is briefly alive.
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
      // Intentionally no clients.claim() — claiming stalls in-flight soft-nav.
    })()
  );
});

self.addEventListener("fetch", (event) => {
  // Never respond — let the browser hit the network directly so a briefly
  // alive registration cannot serialize RSC / soft-nav fetches.
  if (event.request.method !== "GET") return;
});
