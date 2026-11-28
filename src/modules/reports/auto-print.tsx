"use client";

import { useEffect } from "react";

/** Opens the browser print dialog once fonts and images have loaded. */
export function AutoPrint() {
  useEffect(() => {
    const go = () => window.setTimeout(() => window.print(), 150);
    if (document.readyState === "complete") void document.fonts.ready.then(go);
    else window.addEventListener("load", go, { once: true });
  }, []);
  return null;
}
