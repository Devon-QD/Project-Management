"use client";

import { useTheme } from "next-themes";
import { useEffect, useState } from "react";

export function useThemeToggle() {
  const { theme, setTheme, resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const current = (resolvedTheme ?? theme ?? "light") as "light" | "dark";

  return {
    mounted,
    theme: current,
    toggle: () => setTheme(current === "dark" ? "light" : "dark"),
    setTheme: (value: "light" | "dark") => setTheme(value),
  };
}
