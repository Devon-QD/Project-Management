"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

import { createNavNudge, NAV_START_EVENT } from "@/components/layout/nav-nudge";

/**
 * Thin top bar while an in-app navigation is in flight.
 * Inline styles only — avoids fighting the UI-shell globals.css owner.
 */
export function NavProgress() {
  const pathname = usePathname();
  const search = useSearchParams();
  const key = `${pathname}?${search?.toString() ?? ""}`;
  const [pending, setPending] = useState(false);
  const keyRef = useRef(key);
  const [, setNudges] = useState(0);
  const nudge = useRef<ReturnType<typeof createNavNudge> | null>(null);

  useEffect(() => {
    if (keyRef.current !== key) {
      keyRef.current = key;
      setPending(false);
      nudge.current?.stop();
    }
  }, [key]);

  useEffect(() => {
    const n = createNavNudge(() => setNudges((count) => count + 1));
    nudge.current = n;
    window.addEventListener(NAV_START_EVENT, n.start);
    return () => {
      window.removeEventListener(NAV_START_EVENT, n.start);
      n.stop();
    };
  }, []);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      if (event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.("a");
      if (!anchor) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#")) return;
      let url: URL;
      try {
        url = new URL(href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (
        url.pathname === window.location.pathname &&
        url.search === window.location.search
      ) {
        return;
      }
      setPending(true);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  return (
    <div
      aria-hidden
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        height: 2,
        zIndex: 70,
        pointerEvents: "none",
        background: "var(--primary, #1a3a2a)",
        transformOrigin: "left center",
        transform: pending ? "scaleX(0.72)" : "scaleX(0)",
        opacity: pending ? 1 : 0,
        transition: pending
          ? "transform 6s cubic-bezier(0.15, 0.05, 0, 1)"
          : "transform 180ms ease, opacity 180ms ease",
      }}
    />
  );
}
