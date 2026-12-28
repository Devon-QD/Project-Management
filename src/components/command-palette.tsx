"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Briefcase,
  Building2,
  ClipboardList,
  GanttChart,
  Map,
  Package,
  Search,
  Settings,
  User,
  Users,
  House,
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
import type { SearchHit } from "@/lib/search/index";

const ACTIONS = [
  {
    href: "/projects",
    label: "Go to projects",
    icon: Briefcase,
    keywords: "project portfolio home dashboard",
  },
  {
    href: "/portfolio",
    label: "Go to portfolio",
    icon: Briefcase,
    keywords: "portfolio directors cost forecast claims approvals late",
  },
  {
    href: "/roadmap",
    label: "Go to roadmap",
    icon: Map,
    keywords: "roadmap now next later quarterly horizons portfolio",
  },
  {
    href: "/masters",
    label: "Go to masters",
    icon: GanttChart,
    keywords: "master schedule gantt programme portfolio",
  },
  {
    href: "/",
    label: "Go to home",
    icon: House,
    keywords: "home today start",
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
    keywords: "companies contacts chag",
  },
  {
    href: "/inbox",
    label: "Go to inbox",
    icon: Search,
    keywords: "notifications",
  },
  {
    href: "/settings",
    label: "Go to settings",
    icon: Settings,
    keywords: "admin hub email scale extend",
  },
  {
    href: "/settings/email",
    label: "Go to email settings",
    icon: Settings,
    keywords: "smtp resend",
  },
] as const;

type CommandPaletteProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

function hitIcon(type: SearchHit["type"]) {
  switch (type) {
    case "project":
      return Briefcase;
    case "master":
      return GanttChart;
    case "company":
      return Building2;
    case "contact":
    case "user":
      return User;
    case "task":
      return ClipboardList;
    default:
      return Search;
  }
}

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);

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
    if (!open) {
      setQuery("");
      setHits([]);
    }
  }, [open]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setHits([]);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        .then((r) => r.json())
        .then((data: { hits?: SearchHit[] }) => setHits(data.hits ?? []))
        .catch(() => undefined);
    }, 150);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [query]);

  const actions = useMemo(() => {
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
            placeholder="Search projects, directory, tasks…"
            className="border-0 shadow-none focus-visible:ring-0"
            aria-label="Command search"
          />
        </div>
        <ul className="max-h-72 overflow-y-auto p-2" role="listbox">
          {hits.map((hit) => {
            const Icon = hitIcon(hit.type);
            return (
              <li key={`${hit.type}-${hit.id}`}>
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  className={cn(
                    "pm-btn--bare motion-safe hover:bg-muted flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm"
                  )}
                  onClick={() => {
                    onOpenChange(false);
                    router.push(hit.href);
                  }}
                >
                  <Icon className="text-muted-foreground size-4" aria-hidden />
                  <span className="flex flex-col">
                    <span>{hit.label}</span>
                    <span className="text-muted-foreground text-xs">
                      {hit.type}
                      {hit.subtitle ? ` · ${hit.subtitle}` : ""}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
          {actions.map((action) => {
            const Icon = action.icon;
            return (
              <li key={action.href}>
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  className={cn(
                    "pm-btn--bare motion-safe hover:bg-muted flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm"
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
          {hits.length === 0 && actions.length === 0 ? (
            <li className="text-muted-foreground px-3 py-6 text-center text-sm">
              No matches
            </li>
          ) : null}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
