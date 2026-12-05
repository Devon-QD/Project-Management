import { cn } from "@/lib/utils";

/**
 * Same live-task flag everywhere: Gantt, tasks, My Work, reports. A late
 * delivery sets it, and since 1.11.0 so does an At risk / Blocked status
 * pulse; pass `reason` when the caller knows which.
 */
export function AtRiskBadge({
  compact,
  reason,
  className,
}: {
  compact?: boolean;
  reason?: string;
  className?: string;
}) {
  return (
    <span
      data-testid="at-risk-badge"
      title={
        reason
          ? `At risk — ${reason}; dates unchanged`
          : "At risk — flagged by a late delivery or a status pulse; dates unchanged"
      }
      className={cn(
        "inline-flex items-center gap-1 rounded-full border border-health-at-risk bg-health-at-risk/10 px-2 py-0.5 text-[11px] leading-none font-bold whitespace-nowrap text-health-at-risk",
        className
      )}
    >
      {compact || !reason ? "At risk" : `At risk · ${reason}`}
    </span>
  );
}
