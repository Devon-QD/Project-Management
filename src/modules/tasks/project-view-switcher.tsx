"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NavLinkLabel } from "@/components/layout/nav-link-label";
import { cn } from "@/lib/utils";
import {
  PROJECT_VIEWS,
  isProjectWorkViewPath,
  matchProjectView,
  projectViewHref,
  type ProjectViewAvailability,
  type ProjectViewId,
} from "@/modules/tasks/project-views";

type Props = {
  projectId: string;
  availability: ProjectViewAvailability;
};

/** Always on the row; the others open from More. */
const MAIN_VIEWS: ReadonlySet<ProjectViewId> = new Set(["table", "board", "gantt", "workload"]);

/**
 * The Plan tab's views (table, board, Gantt…), at the left of its toolbar.
 * Preserves ?task= (and other filter stub params) across views.
 */
export function ProjectViewSwitcher({ projectId, availability }: Props) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  if (!isProjectWorkViewPath(pathname)) return null;

  const active = matchProjectView(pathname)?.id ?? null;
  const more = PROJECT_VIEWS.filter(
    (v) => availability[v.id] && !MAIN_VIEWS.has(v.id) && v.id !== active
  );

  return (
    <nav
      aria-label="Project views"
      data-testid="project-view-switcher"
      className="bg-muted flex max-w-full shrink-0 gap-0.5 overflow-x-auto rounded-lg p-0.5"
    >
      {PROJECT_VIEWS.map((view) => {
        const ready = availability[view.id];
        if (!ready || !(MAIN_VIEWS.has(view.id) || view.id === active)) return null;
        const isActive = active === view.id;
        return (
          <Link
            key={view.id}
            href={projectViewHref(projectId, ready.suffix, searchParams)}
            data-testid={`project-view-${view.id}`}
            data-active={isActive ? "true" : undefined}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "rounded-md px-2.5 py-1 text-sm whitespace-nowrap transition-colors",
              isActive
                ? "bg-card text-foreground dark:bg-foreground/15 font-semibold shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <NavLinkLabel>{view.label}</NavLinkLabel>
          </Link>
        );
      })}
      {more.length ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                data-testid="project-view-more"
                className="text-muted-foreground hover:text-foreground flex items-center gap-1 rounded-md px-2.5 py-1 text-sm transition-colors"
              />
            }
          >
            More
            <ChevronDown className="size-3.5" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-40">
            {more.map((view) => (
              <DropdownMenuItem
                key={view.id}
                data-testid={`project-view-${view.id}`}
                render={
                  <Link
                    href={projectViewHref(projectId, availability[view.id]!.suffix, searchParams)}
                  />
                }
              >
                {view.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </nav>
  );
}

/** Exported for tests — active id from pathname. */
export function activeProjectViewId(
  pathname: string
): ProjectViewId | null {
  return matchProjectView(pathname)?.id ?? null;
}
