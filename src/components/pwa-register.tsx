"use client";

import { useEffect } from "react";

/**
 * Local/demo: never keep a service worker. Unregister + clear Cache Storage
 * so portfolio `/` cannot stay stuck on a stale shell.
 *
 * Do not hard-reload here — a forced reload races soft-nav and makes the
 * first authenticated paint feel stuck. The early `<head>` purge script plus
 * `public/sw.js` self-unregister already drop controllers without a reload.
 */
export function PwaRegister() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;

    let cancelled = false;
    void (async () => {
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        if (cancelled) return;
        await Promise.all(regs.map((r) => r.unregister()));
        if ("caches" in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
      } catch {
        /* ignore */
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  return null;
}
