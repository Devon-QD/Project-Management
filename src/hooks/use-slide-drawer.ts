"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { motionAllowed } from "@/lib/layout/motion-pref";

/** Matches pm-drawer-in / pm-drawer-out in globals.css. */
export const DRAWER_SLIDE_MS = 220;

/*
 * A keyed drawer that swaps tasks unmounts and remounts in the same commit.
 * The new one then appears in place instead of sliding in again.
 */
const clock = { lastUnmount: Number.NEGATIVE_INFINITY };
const SWAP_WINDOW_MS = 120;

/**
 * Slide-in / slide-out for a fixed right-hand drawer (the `.pm-drawer` rules
 * in globals.css). Spread `panelProps` on the drawer's root element (keep the
 * same root element while loading so the slide plays once) and call
 * `requestClose` from its Close button: the drawer slides out, then
 * `onClose` runs. Under reduced motion `onClose` runs straight away.
 */
export function useSlideDrawer(onClose: () => void) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [closing, setClosing] = useState(false);
  const closed = useRef(false);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // StrictMode (dev) unmounts and remounts the same drawer at once; refs
  // survive that, so a remount of this instance is never taken as a swap.
  const remounted = useRef(false);

  useLayoutEffect(() => {
    if (
      !remounted.current &&
      ref.current &&
      performance.now() - clock.lastUnmount < SWAP_WINDOW_MS
    ) {
      ref.current.dataset.enter = "instant";
    }
    return () => {
      remounted.current = true;
      clock.lastUnmount = performance.now();
    };
  }, []);

  const finish = useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    onCloseRef.current();
  }, []);

  // Fallback in case animationend never fires (hidden tab, interrupted).
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(finish, DRAWER_SLIDE_MS + 80);
    return () => window.clearTimeout(timer);
  }, [closing, finish]);

  const requestClose = useCallback(() => {
    if (!motionAllowed()) {
      finish();
      return;
    }
    setClosing(true);
  }, [finish]);

  const onAnimationEnd = useCallback(
    (e: React.AnimationEvent<HTMLElement>) => {
      if (closing && e.target === e.currentTarget) finish();
    },
    [closing, finish]
  );

  return {
    closing,
    requestClose,
    panelProps: {
      ref,
      "data-state": closing ? "closing" : "open",
      onAnimationEnd,
    },
  } as const;
}
