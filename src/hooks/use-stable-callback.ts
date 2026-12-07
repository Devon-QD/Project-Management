"use client";

import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * A function whose identity never changes but that always runs the latest
 * `fn` (1.46.0). Lets a parent hand callbacks to memoised children (the
 * task panel's editors) without every redraw of the parent redrawing them.
 * Call it from event handlers and effects, not during render.
 */
export function useStableCallback<A extends unknown[], R>(
  fn: (...args: A) => R
): (...args: A) => R {
  const ref = useRef(fn);
  useLayoutEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}
