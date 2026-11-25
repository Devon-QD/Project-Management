"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Briefcase,
  ClipboardList,
  LayoutDashboard,
  Package,
  Settings,
  Users,
} from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const ACTIONS = [
  {
    href: "/",
    label: "Go to portfolio",
    icon: LayoutDashboard,
    keywords: "home dashboard",
  },
  {
    href: "/projects",
    label: "Go to projects",
    icon: Briefcase,
    keywords: "project",
  },
  {
    href: "/my-work",
    label: "Go to my work",
    icon: ClipboardList,
    keywords: "tasks",
  },
  {
    href: "/procurement",
    label: "Go to procurement",
    icon: Package,
    keywords: "po purchase",
  },
  {
    href: "/directory",
    label: "Go to directory",
    icon: Users,
    keywords: "companies contacts",
  },
  {
    href: "/settings",
    label: "Go to settings",
    icon: Settings,
    keywords: "prefs",
  },
] as const;

type CommandPaletteProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const router = useRouter();
  const [query, setQuery] = useState("");

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ACTIONS;
    return ACTIONS.filter(
      (a) => a.label.toLowerCase().includes(q) || a.keywords.includes(q)
    );
  }, [query]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="gap-0 overflow-hidden p-0 sm:max-w-lg"
        showCloseButton={false}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>Command palette</DialogTitle>
          <DialogDescription>Search and jump to pages</DialogDescription>
        </DialogHeader>
        <div className="border-border border-b p-3">
          <Input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type a command or search…"
            className="border-0 shadow-none focus-visible:ring-0"
            aria-label="Command search"
          />
        </div>
        <ul className="max-h-72 overflow-y-auto p-2" role="listbox">
          {results.length === 0 && (
            <li className="text-muted-foreground px-3 py-6 text-center text-sm">
              No matches
            </li>
          )}
          {results.map((action) => {
            const Icon = action.icon;
            return (
              <li key={action.href}>
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  className={cn(
                    "motion-safe hover:bg-muted flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm"
                  )}
                  onClick={() => {
                    onOpenChange(false);
                    router.push(action.href);
                  }}
                >
                  <Icon className="text-muted-foreground size-4" aria-hidden />
                  {action.label}
                </button>
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
