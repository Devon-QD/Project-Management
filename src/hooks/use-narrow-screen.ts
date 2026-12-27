"use client";

import { useSyncExternalStore } from "react";

/** Phones and narrow panes, below Tailwind's `md`. False on the server. */
const QUERY = "(max-width: 767px)";

const list = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(QUERY)
    : null;

export function useNarrowScreen(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = list();
      mq?.addEventListener("change", onChange);
      return () => mq?.removeEventListener("change", onChange);
    },
    () => list()?.matches ?? false,
    () => false
  );
}
