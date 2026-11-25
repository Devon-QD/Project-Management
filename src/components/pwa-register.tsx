"use client";

import { useEffect } from "react";

const PURGE_KEY = "pm-tu-sw-purged-v3";

async function purgeServiceWorkersAndCaches() {
  if (!("serviceWorker" in navigator)) return { hadController: false };
  const hadController = Boolean(navigator.serviceWorker.controller);
  const regs = await navigator.serviceWorker.getRegistrations();
  await Promise.all(regs.map((r) => r.unregister()));
  if ("caches" in window) {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  }
  return { hadController: hadController || regs.length > 0 };
}

/**
 * Local/demo: never keep a service worker. Aggressively unregister + clear
 * Cache Storage so portfolio `/` cannot stay stuck on a stale shell
 * (private window must not be required).
 */
export function PwaRegister() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;

    let cancelled = false;
    void (async () => {
      try {
        const { hadController } = await purgeServiceWorkersAndCaches();
        if (cancelled) return;
        // One controlled reload so the tab drops the old SW client claim.
        if (hadController && !sessionStorage.getItem(PURGE_KEY)) {
          sessionStorage.setItem(PURGE_KEY, "1");
          window.location.reload();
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
