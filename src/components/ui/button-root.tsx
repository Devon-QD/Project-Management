"use client";

import { Button as ButtonPrimitive } from "@base-ui/react/button";

import { useHydrated } from "@/hooks/use-hydrated";

/**
 * The base-ui button, marked aria-disabled until its part of the page is
 * hydrated (1.45.2). The server HTML shows a button before React has
 * attached its click handler, and a click in that gap is lost: on a busy
 * host the schedule's Resources button did nothing and a test then waited
 * 4 minutes for the drawer. Screen readers and Playwright (which waits for
 * "enabled") now see it as not ready yet. Nothing changes on screen, and a
 * form's submit button still submits natively.
 */
export function ButtonRoot(props: ButtonPrimitive.Props) {
  const hydrated = useHydrated();
  return hydrated ? (
    <ButtonPrimitive {...props} />
  ) : (
    <ButtonPrimitive {...props} aria-disabled />
  );
}
