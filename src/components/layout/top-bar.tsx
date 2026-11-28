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
  className?: string;
};

const controlClass =
  "text-muted-foreground hover:bg-muted/70 hover:text-foreground rounded-none";

const profileBadgeClass =
  "pm-profile-badge rounded-none border border-border bg-card/90 p-0 text-foreground hover:bg-card";

export function TopBar({ user, onMenuClick, className }: TopBarProps) {
  return (
    <header
      data-slot="top-bar"
      className={cn(
        "border-border bg-card/70 flex h-16 shrink-0 items-center gap-3 border-b px-5 backdrop-blur-xl",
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
        <Menu className="size-5" />
      </Button>

      <div className="ml-auto flex items-center">
        <HeaderSearch />
        <div
          data-slot="top-bar-account"
          className="ml-3 flex items-center gap-1.5 sm:ml-4"
        >
          <NotificationBell controlClass={controlClass} />
          <ProfileMenu
            key={`${user.email}:${user.fullName}`}
            user={user}
            controlClass={profileBadgeClass}
          />
        </div>
      </div>
    </header>
  );
}
