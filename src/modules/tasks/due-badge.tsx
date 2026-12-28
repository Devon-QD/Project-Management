import { formatIsoDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DUE_STATE_LABEL, type DueInfo } from "@/modules/tasks/overdue";

const BADGE_CLASS = {
  due_soon: "text-health-at-risk",
  overdue: "text-health-delayed",
  seriously_overdue: "text-health-delayed",
} as const;

export function DueBadge({
  info,
  className,
  compact,
}: {
  info: DueInfo;
  className?: string;
  /** Narrow cells: "Late 12d" / "Due 2d" instead of the full label. */
  compact?: boolean;
}) {
  if (info.state === "none") return null;
  const detail =
    info.state === "due_soon"
      ? info.daysLeft === 0
        ? "today"
        : `${info.daysLeft}d`
      : info.flagged && info.daysLate === 0
        ? "flagged"
        : `${info.daysLate}d late${info.flagged ? " · flagged" : ""}`;
  return (
    <span
      data-due-state={info.state}
      title={DUE_STATE_LABEL[info.state]}
      className={cn(
        "inline-flex items-center gap-1 text-xs font-semibold whitespace-nowrap tabular-nums",
        BADGE_CLASS[info.state],
        className
      )}
    >
      {compact ? (
        info.state === "due_soon"
          ? `Due ${detail}`
          : info.daysLate
            ? `Late ${info.daysLate}d`
            : "Flagged"
      ) : (
        <>
          {DUE_STATE_LABEL[info.state]}
          <span className="font-semibold opacity-90">· {detail}</span>
        </>
      )}
    </span>
  );
}

export function VarianceText({ days, className }: { days: number | null; className?: string }) {
  if (days === null) return <span className={cn("text-muted-foreground", className)}>—</span>;
  return (
    <span
      className={cn(
        "font-semibold tabular-nums",
        days > 0 ? "text-destructive" : days < 0 ? "text-health-on-track" : "text-muted-foreground",
        className
      )}
      title={days > 0 ? `${days} day(s) later than baseline` : days < 0 ? `${-days} day(s) ahead of baseline` : "On baseline"}
    >
      {days > 0 ? `+${days}d` : `${days}d`}
    </span>
  );
}

/** Finish in one phrase: the date, or how late or how soon. */
export function FinishText({ due, end }: { due: DueInfo; end: string | null }) {
  const date = formatIsoDate(end);
  if (due.state === "none") return <span className="text-muted-foreground">{date}</span>;
  if (due.state === "due_soon") {
    return (
      <span className="text-health-at-risk font-medium" title={`Due ${date}`}>
        {due.daysLeft === 0 ? "Due today" : due.daysLeft === 1 ? "Due tomorrow" : `Due in ${due.daysLeft} days`}
      </span>
    );
  }
  return (
    <span className="text-health-delayed font-semibold" title={`Was due ${date}`}>
      {due.daysLate ? `${due.daysLate} day${due.daysLate === 1 ? "" : "s"} late` : "Flagged late"}
    </span>
  );
}
