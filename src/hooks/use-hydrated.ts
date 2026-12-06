"use client";

import { useSyncExternalStore } from "react";

const noSubscribe = () => () => {};

/**
 * False in the server HTML and while that HTML is being hydrated; true once
 * this component is live (and on every render that is not a hydration, such
 * as after a client-side navigation).
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false
  );
}
