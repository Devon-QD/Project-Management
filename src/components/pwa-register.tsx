"use client";

import { useEffect } from "react";

/** Registers the Phase 5 service worker when supported. */
export function PwaRegister() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.register("/sw.js").catch(() => {
      /* local stub — ignore SW failures */
    });
  }, []);
  return null;
}
