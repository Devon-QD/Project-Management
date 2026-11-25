"use client";

import { useEffect } from "react";

/** Registers the Phase 5 service worker when supported.
 * Skip on localhost so portfolio / project lists always hit the live server
 * (old sw.js cache-first'd `/` and hid newly created projects). */
export function PwaRegister() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    const host = window.location.hostname;
    const local =
      host === "localhost" || host === "127.0.0.1" || host === "[::1]";
    if (local) {
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => {});
      return;
    }
    void navigator.serviceWorker.register("/sw.js").catch(() => {
      /* local stub — ignore SW failures */
    });
  }, []);
  return null;
}
