"use client";

import { useSearchParams } from "next/navigation";
import { useEffect } from "react";

/**
 * Deep links carry `?highlight=<element id>`; scroll that element into view
 * and flash it once it renders (drawers load their content asynchronously).
 */
export function HighlightTarget() {
  const target = useSearchParams().get("highlight");

  useEffect(() => {
    if (!target) return;
    let tries = 0;
    let clear: ReturnType<typeof setTimeout> | undefined;
    const timer = setInterval(() => {
      const el = document.getElementById(target);
      if (!el && ++tries < 60) return;
      clearInterval(timer);
      if (!el) return;
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
      el.focus({ preventScroll: true });
      el.classList.remove("mention-highlight");
      void el.offsetWidth;
      el.classList.add("mention-highlight");
      clear = setTimeout(() => el.classList.remove("mention-highlight"), 6000);
    }, 150);
    return () => {
      clearInterval(timer);
      if (clear) clearTimeout(clear);
    };
  }, [target]);

  return null;
}
