"use client";

import { useTheme } from "next-themes";
import { useEffect, useState } from "react";

/** What the person picked in Profile → Theme. */
export type ThemePreference = "light" | "dark" | "system";

export function parseThemePreference(raw: string | null | undefined): ThemePreference {
  return raw === "dark" || raw === "system" ? raw : "light";
}

export function useThemeToggle() {
  const { theme, setTheme, resolvedTheme, systemTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const current = (resolvedTheme ?? theme ?? "light") as "light" | "dark";

  return {
    mounted,
    /** The theme on screen right now (System resolved). */
    theme: current,
    /** The stored choice: Light, Dark or System. */
    preference: parseThemePreference(theme),
    /** The device's own scheme, for the System label. */
    systemTheme: (systemTheme ?? "light") as "light" | "dark",
    toggle: () => setTheme(current === "dark" ? "light" : "dark"),
    setTheme: (value: ThemePreference) => setTheme(value),
  };
}
