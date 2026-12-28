"use client";

import Link from "next/link";
import { useMemo } from "react";

import { PlanBar } from "@/components/plan-bar";
import { StatusChip } from "@/components/status-chip";
import { useVirtualRows } from "@/hooks/use-virtual-rows";
import { formatDateRange } from "@/lib/format";
import { plannedTaskPct } from "@/lib/schedule/plan-tone";
import { cn } from "@/lib/utils";
import { isAtRisk } from "@/modules/tasks/at-risk";
import { AtRiskBadge } from "@/modules/tasks/at-risk-badge";
import { BallInCourtText } from "@/modules/tasks/ball-in-court";
import { FinishText } from "@/modules/tasks/due-badge";
import type { DueInfo } from "@/modules/tasks/overdue";
import type { Task } from "@/modules/tasks/store";

/**
 * The task table is 1,400 pixels wide; on a phone each task is a card with
 * what matters on site. Tapping it opens the task, where everything is edited.
 */
export function TaskListPhone({
  rows,
  hrefFor,
  empty,
  today,
}: {
  today?: string;
  rows: { task: Task; depth: number; due: DueInfo }[];
  hrefFor: (id: string) => string;
  empty: string;
}) {
  const keys = useMemo(() => rows.map((r) => r.task.id), [rows]);
  const view = useVirtualRows<HTMLUListElement>({ keys, estimate: 112 });
  if (!rows.length) return <p className="text-muted-foreground py-4 text-sm">{empty}</p>;
  return (
    <ul ref={view.listRef} data-testid="task-list-phone">
      {view.padTop > 0 ? <li aria-hidden style={{ height: view.padTop }} /> : null}
      {rows.slice(view.start, view.end).map(({ task: t, depth, due }) => (
        <li key={t.id} ref={view.measure(t.id)} className="pb-2">
          <Link
            href={hrefFor(t.id)}
            scroll={false}
            className={cn(
              "bg-card block rounded-xl border p-3.5 text-sm"
            )}
            style={{ marginLeft: Math.min(depth, 3) * 8 }}
          >
            <span className="flex items-start justify-between gap-2">
              <span className="min-w-0 font-medium break-words">
                {t.wbs_code ? (
                  <span className="text-muted-foreground mr-1.5 text-xs tabular-nums">{t.wbs_code}</span>
                ) : null}
                {t.title}
              </span>
            </span>
            <PlanBar
              className="mt-2"
              value={t.progress}
              planned={today ? plannedTaskPct(t, today) : null}
              label={`Progress of ${t.title}`}
            />
            <span className="text-muted-foreground mt-1 block text-xs">
              {formatDateRange(t.start_date, t.end_date)} · <BallInCourtText task={t} />
            </span>
            <span className="mt-2 flex flex-wrap items-center gap-1.5">
              <StatusChip status={t.status} />
              {due.state === "overdue" || due.state === "seriously_overdue" || due.state === "due_soon" ? (
                <FinishText due={due} end={t.end_date} />
              ) : null}
              {isAtRisk(t) ? <AtRiskBadge compact /> : null}
            </span>
          </Link>
        </li>
      ))}
      {view.padBottom > 0 ? <li aria-hidden style={{ height: view.padBottom }} /> : null}
    </ul>
  );
}
