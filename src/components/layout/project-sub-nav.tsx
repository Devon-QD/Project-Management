"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { NavLinkLabel } from "@/components/layout/nav-link-label";
import {
  activeProjectGroup,
  isTabActive,
  type ProjectNavGroup,
} from "@/components/layout/project-section";
import { cn } from "@/lib/utils";

type ProjectSubNavProps = {
  groups: readonly ProjectNavGroup[];
  /** Exact pathname for the Overview tab (e.g. `/projects/:id`). */
  overviewHref: string;
};

const testId = (label: string) =>
  `project-tab-${label.toLowerCase().replace(/\s+/g, "-")}`;

/**
 * In-page project secondary nav — not a second left rail. Seven or eight
 * groups on one row; a group with several pages opens them on a second row.
 */
export function ProjectSubNav({ groups, overviewHref }: ProjectSubNavProps) {
  const pathname = usePathname();
  const activeGroup = activeProjectGroup(pathname, groups, overviewHref);
  const pages = activeGroup && activeGroup.items.length > 1 ? activeGroup.items : [];

  return (
    <nav aria-label="Project" className="text-sm">
      <ul className="flex gap-4 overflow-x-auto">
        {groups.map((g) => {
          const active = g === activeGroup;
          const first = g.items[0]!;
          return (
            <li key={g.label} className="shrink-0">
              <Link
                href={first.href}
                data-testid={testId(g.label)}
                data-active={active ? "true" : undefined}
                aria-current={active ? (pages.length ? "true" : "page") : undefined}
                className={cn(
                  "pm-tap block border-b-2 pb-2 whitespace-nowrap transition-colors",
                  active
                    ? "border-foreground text-foreground font-medium"
                    : "text-muted-foreground hover:text-foreground border-transparent hover:border-foreground/40"
                )}
              >
                <NavLinkLabel>{g.label}</NavLinkLabel>
              </Link>
            </li>
          );
        })}
      </ul>
      {pages.length ? (
        <ul
          className="flex gap-1.5 overflow-x-auto py-2"
          aria-label={activeGroup!.label}
          data-testid="project-tab-pages"
        >
          {pages.map((p) => {
            const active = isTabActive(pathname, p.href, overviewHref);
            return (
              <li key={p.href} className="shrink-0">
                <Link
                  href={p.href}
                  data-testid={`${testId(p.label)}-page`}
                  data-active={active ? "true" : undefined}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "pm-tap block rounded-md px-2.5 py-1 whitespace-nowrap transition-colors",
                    active
                      ? "bg-muted text-foreground font-medium"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  <NavLinkLabel>{p.label}</NavLinkLabel>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
    </nav>
  );
}
