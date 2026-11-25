"use client";

import Link from "next/link";
import { Bell, Menu, Search } from "lucide-react";

import {
  ProfileMenu,
  type ProfileMenuUser,
} from "@/components/layout/profile-menu";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import "./top-bar.css";

type TopBarProps = {
  user: ProfileMenuUser;
  onMenuClick?: () => void;
  onSearchClick?: () => void;
  className?: string;
};

const controlClass =
  "pm-topbar-control text-muted-foreground hover:bg-muted/70 hover:text-foreground rounded-lg";

export function TopBar({
  user,
  onMenuClick,
  onSearchClick,
  className,
}: TopBarProps) {
  return (
    <header
      className={cn(
        "pm-topbar border-border bg-card/70 flex h-16 shrink-0 items-center gap-3 border-b px-5 backdrop-blur-xl",
        className
      )}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className={cn(controlClass, "md:hidden")}
        onClick={onMenuClick}
        aria-label="Open navigation"
      >
        <Menu className="pm-topbar-control__icon size-5" />
      </Button>

      <button
        type="button"
        onClick={onSearchClick}
        className="pm-topbar-search border-input bg-canvas/80 text-muted-foreground hover:border-border hover:bg-muted/50 hover:text-foreground focus-visible:border-ring focus-visible:ring-ring/40 relative hidden h-10 min-w-0 flex-1 items-center rounded-lg border px-3.5 text-left text-sm focus-visible:ring-3 focus-visible:outline-none md:flex md:max-w-md"
        aria-label="Open command palette"
      >
        <Search
          className="pm-topbar-search__icon mr-2.5 size-4 shrink-0"
          aria-hidden
        />
        <span className="truncate">Search or jump… (Ctrl+K)</span>
      </button>

      <div className="ml-auto flex items-center gap-1.5">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn(controlClass, "md:hidden")}
          onClick={onSearchClick}
          aria-label="Search"
        >
          <Search className="pm-topbar-control__icon size-5" />
        </Button>

        <Button
          variant="ghost"
          size="icon"
          className={controlClass}
          aria-label="Notifications"
          nativeButton={false}
          render={<Link href="/inbox" prefetch />}
        >
          <Bell className="pm-topbar-control__icon size-5" />
        </Button>

        <ProfileMenu user={user} controlClass={controlClass} />
      </div>
    </header>
  );
}
