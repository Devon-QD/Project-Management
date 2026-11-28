"use client";

import { Search } from "lucide-react";

import { useSearchPalette } from "@/components/layout/search-palette-context";
import { cn } from "@/lib/utils";

import "./header-search.css";

/**
 * Global search trigger. Flush in the top bar, immediately before the bell.
 */
export function HeaderSearch() {
  const { openPalette } = useSearchPalette();

  return (
    <button
      type="button"
      data-slot="header-search"
      onClick={openPalette}
      aria-label="Open command palette"
      aria-haspopup="dialog"
      className={cn(
        "pm-header-search border-border text-muted-foreground hover:text-foreground",
        "focus-visible:border-ring focus-visible:ring-ring/40",
        "inline-flex h-8 shrink-0 items-center rounded-none border print:hidden",
        "w-8 justify-center md:h-10 md:w-72 md:justify-start md:px-3.5 md:text-left md:text-sm",
        "focus-visible:ring-3 focus-visible:outline-none"
      )}
    >
      <Search
        className="pm-header-search__icon size-4 shrink-0 md:mr-2.5"
        aria-hidden
      />
      <span className="hidden min-w-0 flex-1 truncate md:inline">
        Search or jump…
      </span>
      <kbd className="border-border bg-muted/60 text-muted-foreground ml-2 hidden rounded-none border px-1.5 py-0.5 font-sans text-[10px] font-medium md:inline">
        Ctrl+K
      </kbd>
    </button>
  );
}
