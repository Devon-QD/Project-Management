"use client";

import Link from "next/link";

import { KpiTile } from "@/components/kpi-tile";
import { cn } from "@/lib/utils";
import type { DueCounts } from "@/modules/tasks/overdue";

/**
 * Overdue KPI tile; links to a task list, or filters the parent list.
 * The figure is tasks behind plan (planned finish passed, not done), so it
 * holds steady when a schedule update moves work left (1.51). Tasks whose
 * current finish has passed are shown as needing a status update.
 */
export function OverdueTile({
  counts,
  href,
  onClick,
  pressed,
  testId,
  className,
}: {
  counts: DueCounts;
  href?: string;
  onClick?: () => void;
  pressed?: boolean;
  testId?: string;
  className?: string;
}) {
  const late = counts.behind_plan;
  const stale = counts.late;
  const asFilter = Boolean(onClick);
  const tile = (
    <KpiTile
      label="Overdue tasks"
      health={late > 0 ? "delayed" : "on_track"}
      className="h-full"
      value={
        <span className={late > 0 ? "text-health-delayed" : undefined}>
          {late}
        </span>
      }
      comparison={
        <span>
          {late > 0 ? <span>behind plan · </span> : null}
          {stale > 0 ? (
            <span className="text-health-at-risk font-bold" data-testid="overdue-needs-update">
              {stale} need a status update ·{" "}
            </span>
          ) : null}
          {counts.blocked > 0 ? (
            <span className="text-health-at-risk font-bold">
              {counts.blocked} blocked ·{" "}
            </span>
          ) : null}
          {counts.waiting > 0 ? <span>{counts.waiting} waiting on earlier tasks · </span> : null}
          {counts.due_soon} due soon
          {href && !asFilter ? " · View list →" : null}
        </span>
      }
      onClick={onClick}
      pressed={pressed}
      testId={testId}
      ariaLabel={
        asFilter
          ? `${late} tasks behind plan. ${pressed ? "Clear filter" : "Filter projects with overdue tasks"}`
          : undefined
      }
    />
  );

  if (href && !asFilter) {
    return (
      <Link
        href={href}
        aria-label={`${late} tasks behind plan — open filtered task list`}
        className={cn(
          "focus-visible:ring-ring block min-w-0 focus-visible:ring-2 focus-visible:outline-none",
          className
        )}
      >
        {tile}
      </Link>
    );
  }

  return className ? <div className={cn("min-w-0", className)}>{tile}</div> : tile;
}
