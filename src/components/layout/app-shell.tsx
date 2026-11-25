"use client";

import dynamic from "next/dynamic";
import { Suspense, useState } from "react";

import { NavProgress } from "@/components/layout/nav-progress";
import type { ProfileMenuUser } from "@/components/layout/profile-menu";
import { Sidebar } from "@/components/layout/sidebar";
import { TopBar } from "@/components/layout/top-bar";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

const CommandPalette = dynamic(
  () =>
    import("@/components/command-palette").then((m) => m.CommandPalette),
  { ssr: false }
);

type AppShellProps = {
  children: React.ReactNode;
  user: ProfileMenuUser;
  className?: string;
};

export function AppShell({ children, user, className }: AppShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  return (
    <div className="bg-canvas flex h-dvh overflow-hidden">
      <Suspense fallback={null}>
        <NavProgress />
      </Suspense>

      <div className="hidden md:block">
        <Sidebar />
      </div>

      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent
          side="left"
          className="bg-sidebar text-sidebar-foreground w-60 border-0 p-0"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>Navigation</SheetTitle>
          </SheetHeader>
          <Sidebar className="w-full" />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          user={user}
          onMenuClick={() => setMobileNavOpen(true)}
          onSearchClick={() => setPaletteOpen(true)}
        />
        <main
          className={cn("flex-1 overflow-y-auto", className)}
          id="main-content"
        >
          {children}
        </main>
      </div>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  );
}
