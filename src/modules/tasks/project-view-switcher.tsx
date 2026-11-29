"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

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

/**
 * Monday.com-style view tabs under project chrome (Tasks / Schedule family).
 * Preserves ?task= (and other filter stub params) across views.
 */
export function ProjectViewSwitcher({ projectId, availability }: Props) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  if (!isProjectWorkViewPath(pathname)) return null;

  const active = matchProjectView(pathname)?.id ?? null;
  const taskId = searchParams.get("task");
  const due = searchParams.get("due");
  const assignee = searchParams.get("assignee");

  return (
    <div
      data-testid="project-view-switcher"
      className="border-border/70 flex flex-col gap-2 border-t pt-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <nav
          aria-label="Project views"
          className="flex max-w-full flex-wrap gap-1"
        >
          {PROJECT_VIEWS.map((view) => {
            const ready = availability[view.id];
            const isActive = active === view.id;
            if (!ready) {
              return (
                <span
                  key={view.id}
                  data-testid={`project-view-${view.id}`}
                  data-available="false"
                  title="Coming soon"
                  aria-disabled="true"
                  className={cn(
                    "text-muted-foreground/50 cursor-not-allowed rounded-none px-2.5 py-1.5 text-sm whitespace-nowrap",
                    "border border-transparent"
                  )}
                >
                  {view.label}
                </span>
              );
            }
            const href = projectViewHref(
              projectId,
              ready.suffix,
              searchParams
            );
            return (
              <Link
                key={view.id}
                href={href}
                prefetch
                data-testid={`project-view-${view.id}`}
                data-available="true"
                data-active={isActive ? "true" : undefined}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "motion-safe rounded-none border px-2.5 py-1.5 text-sm whitespace-nowrap transition-colors duration-150",
                  isActive
                    ? "border-foreground bg-foreground text-background font-medium"
                    : "border-transparent text-muted-foreground hover:border-foreground/25 hover:text-foreground"
                )}
              >
                <NavLinkLabel>{view.label}</NavLinkLabel>
              </Link>
            );
          })}
        </nav>
        <ProjectViewFilterStub
          taskId={taskId}
          due={due}
          assignee={assignee}
        />
      </div>
    </div>
  );
}

function ProjectViewFilterStub({
  taskId,
  due,
  assignee,
}: {
  taskId: string | null;
  due: string | null;
  assignee: string | null;
}) {
  const chips: { key: string; label: string }[] = [
    { key: "scope", label: "This project" },
  ];
  if (due) chips.push({ key: "due", label: `Due · ${due}` });
  if (assignee) chips.push({ key: "assignee", label: "Assignee filter" });
  if (taskId) chips.push({ key: "task", label: "Task open" });

  return (
    <div
      data-testid="project-view-filter-stub"
      className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs"
      title="Filters are project-scoped; shared query params carry across views"
    >
      {chips.map((c) => (
        <span
          key={c.key}
          className="border-border/80 bg-muted/40 rounded-none border px-1.5 py-0.5"
        >
          {c.label}
        </span>
      ))}
    </div>
  );
}

/** Exported for tests — active id from pathname. */
export function activeProjectViewId(
  pathname: string
): ProjectViewId | null {
  return matchProjectView(pathname)?.id ?? null;
}
