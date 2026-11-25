"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { NavLinkLabel } from "@/components/layout/nav-link-label";
import { cn } from "@/lib/utils";

export type ProjectSubNavItem = {
  href: string;
  label: string;
};

type ProjectSubNavProps = {
  items: ProjectSubNavItem[];
  /** Exact pathname for the Overview tab (e.g. `/projects/:id`). */
  overviewHref: string;
};

function isTabActive(pathname: string, href: string, overviewHref: string) {
  if (href === overviewHref) {
    return pathname === overviewHref;
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** In-page project secondary nav — not a second left rail. */
export function ProjectSubNav({ items, overviewHref }: ProjectSubNavProps) {
  const pathname = usePathname();

  return (
    <nav
      className="flex gap-4 overflow-x-auto text-sm"
      aria-label="Project"
    >
      {items.map((t) => {
        const active = isTabActive(pathname, t.href, overviewHref);
        return (
          <Link
            key={t.href}
            href={t.href}
            prefetch
            data-active={active ? "true" : undefined}
            aria-current={active ? "page" : undefined}
            className={cn(
              "border-b-2 pb-2 whitespace-nowrap transition-colors",
              active
                ? "border-foreground text-foreground font-medium"
                : "text-muted-foreground hover:text-foreground border-transparent hover:border-foreground/40"
            )}
          >
            <NavLinkLabel>{t.label}</NavLinkLabel>
          </Link>
        );
      })}
    </nav>
  );
}
