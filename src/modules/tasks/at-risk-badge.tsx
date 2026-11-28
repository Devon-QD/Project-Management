import { cn } from "@/lib/utils";

/** Same live-task flag everywhere: Gantt, tasks, My Work, reports. */
export function AtRiskBadge({
  compact,
  className,
}: {
  compact?: boolean;
  className?: string;
}) {
  return (
    <span
      data-testid="at-risk-badge"
      title="At risk — late delivery; dates unchanged"
      className={cn(
        "inline-flex items-center gap-1 rounded-none border border-health-at-risk bg-health-at-risk/10 px-1.5 py-0.5 text-[11px] leading-none font-bold whitespace-nowrap text-health-at-risk",
        className
      )}
    >
      {compact ? "At risk" : "At risk · late delivery"}
    </span>
  );
}
