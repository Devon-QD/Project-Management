"use client";

import { useEffect } from "react";

import { markReleaseSeen } from "@/hooks/use-unseen-release";

/** Opening What's new clears the "new version" dot in the profile menu. */
export function MarkReleaseSeen() {
  useEffect(() => {
    markReleaseSeen();
  }, []);
  return null;
}
