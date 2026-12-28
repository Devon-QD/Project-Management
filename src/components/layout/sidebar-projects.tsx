"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { HEALTH } from "@/lib/design-tokens";
import { readShortcuts, SHORTCUTS_EVENT } from "@/lib/layout/project-shortcuts";
import { cn } from "@/lib/utils";
import {
  projectShortcutsAction,
  type ProjectShortcut,
} from "@/modules/projects/shortcut-actions";

/** Pinned projects, or the ones opened last until something is pinned. */
export function SidebarProjects({ userId }: { userId: string | null }) {
  const pathname = usePathname();
  const [title, setTitle] = useState("");
  const [items, setItems] = useState<ProjectShortcut[]>([]);

  useEffect(() => {
    let seq = 0;
    const load = async () => {
      const mine = ++seq;
      const { pinned, recent } = readShortcuts(userId);
      const ids = pinned.length ? pinned : recent;
      try {
        const next = ids.length ? await projectShortcutsAction(ids) : [];
        if (mine !== seq) return;
        setTitle(pinned.length ? "Pinned projects" : "Recent projects");
        setItems(next);
      } catch {
        /* offline: keep what is shown */
      }
    };
    void load();
    const onChange = () => void load();
    window.addEventListener(SHORTCUTS_EVENT, onChange);
    return () => {
      seq = -1;
      window.removeEventListener(SHORTCUTS_EVENT, onChange);
    };
  }, [userId]);

  if (!items.length) return null;
  return (
    <div className="pm-sidebar-fade pm-sidebar-section mt-5" data-testid="sidebar-projects">
      <div>
        <p className="pm-sidebar-section-label px-[15px] pb-1 text-xs font-medium whitespace-nowrap">
          {title}
        </p>
        <ul className="flex flex-col gap-0.5">
          {items.map((p) => {
            const href = `/projects/${p.id}`;
            const active = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <li key={p.id}>
                <Link
                  href={href}
                  prefetch={false}
                  title={`${p.name}: ${HEALTH[p.health].label}`}
                  data-active={active ? "true" : undefined}
                  className={cn(
                    "pm-sidebar-link flex h-9 min-w-0 items-center gap-[17px] rounded-lg pr-3 pl-5 text-sm",
                    !active && "hover:bg-sidebar-accent/60"
                  )}
                >
                  <span className="pm-sidebar-project-dot" data-health={p.health} aria-hidden />
                  <span className="truncate">{p.name}</span>
                  <span className="sr-only">, {HEALTH[p.health].label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
