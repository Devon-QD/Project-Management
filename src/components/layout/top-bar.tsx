"use client";

import Link from "next/link";
import { Bell, LogOut, Menu, Moon, Search, Sun } from "lucide-react";

import { Button } from "@/components/ui/button";
import { logoutAction } from "@/modules/auth/actions";
import { useThemeToggle } from "@/hooks/use-theme-toggle";
import { cn } from "@/lib/utils";

type TopBarProps = {
  onMenuClick?: () => void;
  onSearchClick?: () => void;
  className?: string;
};

export function TopBar({ onMenuClick, onSearchClick, className }: TopBarProps) {
  const { mounted, theme, toggle } = useThemeToggle();

  return (
    <header
      className={cn(
        "border-border bg-card flex h-14 items-center gap-3 border-b px-4",
        className
      )}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="md:hidden"
        onClick={onMenuClick}
        aria-label="Open navigation"
      >
        <Menu className="size-5" />
      </Button>

      <button
        type="button"
        onClick={onSearchClick}
        className="border-input bg-canvas text-muted-foreground relative hidden h-8 min-w-0 flex-1 items-center rounded-lg border px-3 text-left text-sm md:flex md:max-w-md"
        aria-label="Open command palette"
      >
        <Search className="mr-2 size-4 shrink-0" aria-hidden />
        <span className="truncate">Search or jump… (Ctrl+K)</span>
      </button>

      <div className="ml-auto flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="md:hidden"
          onClick={onSearchClick}
          aria-label="Search"
        >
          <Search className="size-5" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={toggle}
          aria-label={
            mounted && theme === "dark"
              ? "Switch to light mode"
              : "Switch to dark mode"
          }
        >
          {mounted && theme === "dark" ? (
            <Sun className="size-5" />
          ) : (
            <Moon className="size-5" />
          )}
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Notifications"
          render={<Link href="/inbox" />}
        >
          <Bell className="size-5" />
        </Button>

        <form action={logoutAction}>
          <Button type="submit" variant="ghost" size="icon" aria-label="Sign out">
            <LogOut className="size-5" />
          </Button>
        </form>
      </div>
    </header>
  );
}
