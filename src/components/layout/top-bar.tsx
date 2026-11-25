"use client";

import { Bell, Menu, Moon, Search, Sun } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
        className="relative hidden min-w-0 flex-1 md:block md:max-w-md"
        aria-label="Open command palette"
      >
        <Search
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
          aria-hidden
        />
        <Input
          readOnly
          tabIndex={-1}
          placeholder="Search or jump… (Ctrl+K)"
          className="bg-canvas cursor-pointer pl-9"
        />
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
        >
          <Bell className="size-5" />
        </Button>

        <div
          className="bg-secondary text-secondary-foreground ml-1 flex size-8 items-center justify-center rounded-full text-xs font-semibold"
          aria-hidden
        >
          PM
        </div>
      </div>
    </header>
  );
}
