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
 * Project tabs, on the name's own row (they wrap under it below `lg`). A
 * group with several pages opens them on a second row.
 */
export function ProjectSubNav({ groups, overviewHref }: ProjectSubNavProps) {
  const pathname = usePathname();
  const activeGroup = activeProjectGroup(pathname, groups, overviewHref);
  const pages = activeGroup && activeGroup.items.length > 1 ? activeGroup.items : [];

  return (
    <nav aria-label="Project" className="contents text-sm">
      <ul className="-mb-px flex max-w-full gap-5 self-end overflow-x-auto order-3 max-lg:w-full lg:order-2">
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
                  "pm-tap block border-b-2 py-3.5 text-sm whitespace-nowrap transition-colors max-lg:py-2.5",
                  active
                    ? "border-primary text-foreground font-semibold"
                    : "text-muted-foreground hover:text-foreground border-transparent"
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
          className="order-4 -mx-4 flex w-[calc(100%+2rem)] gap-1 overflow-x-auto border-t px-4 py-2 sm:-mx-6 sm:w-[calc(100%+3rem)] sm:px-6"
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
                    "pm-tap block rounded-md px-3 py-1.5 text-sm whitespace-nowrap transition-colors",
                    active
                      ? "bg-muted text-foreground font-semibold"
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
