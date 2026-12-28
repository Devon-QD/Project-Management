"use client";

import { Menu } from "lucide-react";

import { HeaderSearch } from "@/components/header-search";
import { NotificationBell } from "@/components/layout/notification-bell";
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
  /** The bell and account menu mount here only while the rail is hidden. */
  showAccount?: boolean;
  className?: string;
};

const controlClass =
  "text-muted-foreground hover:bg-muted/70 hover:text-foreground rounded-md";

const profileBadgeClass =
  "pm-profile-badge rounded-md border border-border bg-card/90 p-0 text-foreground hover:bg-card";

export function TopBar({ user, onMenuClick, showAccount = true, className }: TopBarProps) {
  return (
    <header
      data-slot="top-bar"
      className={cn(
        "border-border bg-card flex h-14 shrink-0 items-center gap-3 border-b px-4 md:hidden",
        className
      )}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className={controlClass}
        onClick={onMenuClick}
        aria-label="Open navigation"
      >
        <Menu className="size-5" />
      </Button>

      <div className="ml-auto flex items-center">
        <HeaderSearch />
        <div
          data-slot="top-bar-account"
          className="ml-3 flex items-center gap-1.5 sm:ml-4"
        >
          {showAccount ? (
            <>
              <NotificationBell controlClass={controlClass} />
              <ProfileMenu
                key={`${user.email}:${user.fullName}`}
                user={user}
                controlClass={profileBadgeClass}
              />
            </>
          ) : null}
        </div>
      </div>
    </header>
  );
}
