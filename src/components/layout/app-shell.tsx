"use client";

import { Suspense, useEffect, useState } from "react";

import { LiveRefresh } from "@/components/live/live-refresh";
import { NavProgress } from "@/components/layout/nav-progress";
import type { ProfileMenuUser } from "@/components/layout/profile-menu";
import { SearchPaletteProvider } from "@/components/layout/search-palette-context";
import { Sidebar } from "@/components/layout/sidebar";
import { TopBar } from "@/components/layout/top-bar";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useSidebarCollapsed } from "@/hooks/use-sidebar-collapsed";
import { cn } from "@/lib/utils";

type AppShellProps = {
  children: React.ReactNode;
  user: ProfileMenuUser;
  /** Sidebar header label from org settings. */
  brandName?: string;
  actorId?: string | null;
  /** Neutral sidebar rail (the Amber theme) instead of tinted glass. */
  softRail?: boolean;
  /** Admins: newer version available (Settings dot). */
  updateVersion?: string | null;
  className?: string;
};

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

export function AppShell({
  children,
  user,
  brandName,
  actorId,
  softRail = false,
  updateVersion = null,
  className,
}: AppShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const { collapsed, toggle } = useSidebarCollapsed();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "[" || !(event.metaKey || event.ctrlKey)) return;
      if (isTypingTarget(event.target)) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggle]);

  return (
    <SearchPaletteProvider>
      <div className="bg-canvas flex h-dvh overflow-hidden">
        <a
          href="#main-content"
          className="bg-card text-foreground sr-only rounded-md border px-4 py-2 text-sm focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50"
        >
          Skip to the page
        </a>
        <Suspense fallback={null}>
          <NavProgress />
        </Suspense>
        <LiveRefresh actorId={actorId} />

        <div className="pm-sidebar-dock hidden md:block">
          <Sidebar
            brandName={brandName}
            soft={softRail}
            collapsed={collapsed}
            onToggleCollapsed={toggle}
            updateVersion={updateVersion}
          />
        </div>

        <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
          <SheetContent
            side="left"
            className="bg-sidebar text-sidebar-foreground w-72 border-0 p-0"
          >
            <SheetHeader className="sr-only">
              <SheetTitle>Navigation</SheetTitle>
            </SheetHeader>
            <Sidebar
              className="w-full"
              brandName={brandName}
              soft={softRail}
              updateVersion={updateVersion}
            />
          </SheetContent>
        </Sheet>

        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar user={user} onMenuClick={() => setMobileNavOpen(true)} />
          <main
            className={cn("pm-page-slot flex-1 overflow-y-auto", className)}
            id="main-content"
            tabIndex={-1}
          >
            {children}
          </main>
        </div>
      </div>
    </SearchPaletteProvider>
  );
}
