"use client";

import { useCallback, useEffect, useState } from "react";

import {
  readSidebarCollapsed,
  writeSidebarCollapsed,
} from "@/lib/layout/sidebar-pref";

export function useSidebarCollapsed() {
  const [collapsed, setCollapsed] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setCollapsed(readSidebarCollapsed());
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    writeSidebarCollapsed(collapsed);
  }, [collapsed, hydrated]);

  const toggle = useCallback(() => {
    setCollapsed((c) => !c);
  }, []);

  return { collapsed, toggle, hydrated };
}