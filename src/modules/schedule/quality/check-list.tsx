"use client";

import { ChevronRight } from "lucide-react";
import { useState } from "react";

import { cn } from "@/lib/utils";
import {
  SCHEDULE_CHECK_META,
  type CheckResult,
  type CheckStatus,
  type ScheduleCheckId,
  type ScheduleCheckReport,
} from "@/modules/schedule/quality/types";

export const fmtCheckDate = (iso: string | null) =>
  iso
    ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "—";

const STATUS_TEXT: Record<CheckStatus, string> = { pass: "Pass", fail: "Fail", na: "N/A" };

export function CheckStatusChip({ status, className }: { status: CheckStatus; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex min-w-11 justify-center rounded-sm px-1.5 py-0.5 text-[11px] font-semibold",
        status === "pass" && "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
        status === "fail" && "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
        status === "na" && "bg-muted text-muted-foreground",
        className
      )}
      data-check-status={status}
    >
      {STATUS_TEXT[status]}
    </span>
  );
}

/** "11 of 12 checks pass · 2 don't apply". */
export function checksHeadline(r: Pick<ScheduleCheckReport, "passed" | "failed" | "na">): string {
  const applicable = r.passed + r.failed;
  return `${r.passed} of ${applicable} checks pass${r.na ? ` · ${r.na} don't apply` : ""}`;
}

function statusDateNote(r: ScheduleCheckReport): string {
  const from =
    r.statusDateFrom === "project"
      ? "the project's status date"
      : r.statusDateFrom === "update"
        ? "the update's data date"
        : "today: the project has no status date";
  return `Status date ${fmtCheckDate(r.statusDate)} (${from})`;
}

function CheckRow({
  c,
  before,
  onReveal,
}: {
  c: CheckResult;
  before?: { status: CheckStatus; result: string };
  onReveal?: (taskId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const meta = SCHEDULE_CHECK_META[c.id];
  const changed = before && before.status !== c.status;
  return (
    <li className="border-t first:border-t-0" data-check={c.id}>
      <button
        type="button"
        className="hover:bg-muted/50 grid w-full grid-cols-[1.5rem_1fr_auto] items-center gap-2 px-2 py-1.5 text-left @xl:grid-cols-[1.5rem_1fr_9rem_7rem_auto]"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="text-muted-foreground text-xs tabular-nums">{c.no}</span>
        <span className="flex min-w-0 items-center gap-1 text-sm">
          <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} aria-hidden />
          <span className="truncate">{c.name}</span>
        </span>
        <span className="hidden text-xs tabular-nums @xl:block">{c.result}</span>
        <span className="text-muted-foreground hidden text-xs @xl:block">{c.target}</span>
        <span className="flex shrink-0 items-center gap-1">
          {changed ? (
            <span className="text-muted-foreground text-[11px]" title={`Before the update: ${before!.result}`}>
              <CheckStatusChip status={before!.status} className="opacity-60" /> →
            </span>
          ) : null}
          <CheckStatusChip status={c.status} />
        </span>
      </button>
      {open ? (
        <div className="space-y-2 px-2 pb-2.5 pl-8 text-xs" data-check-detail>
          <p className="@xl:hidden">
            <span className="font-medium">{c.result}</span> <span className="text-muted-foreground">(target {c.target})</span>
          </p>
          <p className="text-muted-foreground">{meta.explain}</p>
          {c.note ? <p>{c.note}</p> : null}
          {before && changed ? (
            <p className="text-muted-foreground">Before the update: {before.result}</p>
          ) : null}
          {c.tasks.length ? (
            <ul className="divide-y rounded-sm border">
              {c.tasks.map((t, i) => (
                <li key={`${t.id}-${i}`} className="flex flex-wrap items-baseline gap-x-2 px-2 py-1">
                  {onReveal ? (
                    <button
                      type="button"
                      className="text-left font-medium hover:underline"
                      onClick={() => onReveal(t.id)}
                      title="Show on the Gantt"
                    >
                      {t.wbs ? <span className="text-muted-foreground font-normal">{t.wbs} </span> : null}
                      {t.name}
                    </button>
                  ) : (
                    <span className="font-medium">
                      {t.wbs ? <span className="text-muted-foreground font-normal">{t.wbs} </span> : null}
                      {t.name}
                    </span>
                  )}
                  <span className="text-muted-foreground">{t.detail}</span>
                </li>
              ))}
              {c.more ? <li className="text-muted-foreground px-2 py-1">and {c.more} more</li> : null}
            </ul>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** The 14 checks as a list; a row opens to say why and which tasks. */
export function CheckList({
  report,
  before,
  onReveal,
  showHeader = true,
}: {
  report: ScheduleCheckReport;
  /** The same checks before an update: a changed status shows "before → now". */
  before?: { id: ScheduleCheckId; status: CheckStatus; result: string }[] | null;
  onReveal?: (taskId: string) => void;
  showHeader?: boolean;
}) {
  const beforeById = new Map((before ?? []).map((b) => [b.id, b]));
  // Sized by its own width: a narrow drawer on a wide screen gets the compact rows.
  return (
    <div className="@container space-y-2" data-schedule-checks>
      {showHeader ? (
        <div className="text-xs">
          <p className="text-sm font-semibold" data-checks-headline>
            {checksHeadline(report)}
          </p>
          <p className="text-muted-foreground">
            {statusDateNote(report)} · {report.tasks} tasks ({report.incomplete} unfinished) · {report.links} links ·{" "}
            {report.critical} critical
            {report.baselineName ? ` · compared with ${report.baselineName}` : " · no saved baseline"}
          </p>
        </div>
      ) : null}
      <ul className="rounded-md border">
        <li className="text-muted-foreground hidden grid-cols-[1.5rem_1fr_9rem_7rem_auto] gap-2 px-2 py-1 text-[11px] @xl:grid">
          <span>#</span>
          <span>Check</span>
          <span>Result</span>
          <span>Target</span>
          <span />
        </li>
        {report.checks.map((c) => (
          <CheckRow key={c.id} c={c} before={beforeById.get(c.id)} onReveal={onReveal} />
        ))}
      </ul>
    </div>
  );
}
