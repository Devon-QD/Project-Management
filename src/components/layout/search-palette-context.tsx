"use client";

import dynamic from "next/dynamic";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

const CommandPalette = dynamic(
  () =>
    import("@/components/command-palette").then((m) => m.CommandPalette),
  { ssr: false }
);

type SearchPaletteApi = {
  open: boolean;
  setOpen: (open: boolean) => void;
  openPalette: () => void;
};

const SearchPaletteContext = createContext<SearchPaletteApi | null>(null);

export function SearchPaletteProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const openPalette = useCallback(() => setOpen(true), []);
  const value = useMemo(
    () => ({ open, setOpen, openPalette }),
    [open, openPalette]
  );
  return (
    <SearchPaletteContext.Provider value={value}>
      {children}
      <CommandPalette open={open} onOpenChange={setOpen} />
    </SearchPaletteContext.Provider>
  );
}

export function useSearchPalette(): SearchPaletteApi {
  const ctx = useContext(SearchPaletteContext);
  if (!ctx) {
    throw new Error("useSearchPalette must be used within SearchPaletteProvider");
  }
  return ctx;
}
