import { cn } from "@/lib/utils";
import { planTone } from "@/lib/schedule/plan-tone";

const FILL = {
  on_plan: "bg-primary dark:bg-brand",
  slipping: "bg-status-at-risk",
  late: "bg-status-blocked",
} as const;

/**
 * Progress against the plan (1.56.0): the fill is what is done, the upright
 * mark is where the plan says today should be. Teal on plan, amber behind,
 * red well behind.
 */
export function PlanBar({
  value,
  planned,
  label,
  plannedLabel = "plan says",
  overIsBad = false,
  showValue = true,
  className,
}: {
  value: number;
  /** Null when there are no dates to plan from: no mark, plain colour. */
  planned: number | null;
  /** What the bar measures, for screen readers. */
  label: string;
  /** Words for the mark, when it is not the plan. */
  plannedLabel?: string;
  /** Spending: past the mark is the bad side. */
  overIsBad?: boolean;
  showValue?: boolean;
  className?: string;
}) {
  const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
  const done = clamp(value);
  const plan = planned == null ? null : clamp(planned);
  const words = plan == null ? `${done}%` : `${done}%, ${plannedLabel} ${plan}%`;
  const tone = overIsBad && plan != null ? planTone(plan, done) : planTone(done, plan);
  return (
    <div className={cn("flex w-full min-w-0 items-center gap-3", className)}>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={done}
        aria-valuetext={words}
        title={words}
        className="bg-foreground/10 relative h-1.5 min-w-0 flex-1 rounded-full"
      >
        <div
          className={cn("h-full rounded-full", FILL[tone])}
          style={{ width: `${done}%` }}
        />
        {plan == null ? null : (
          <span
            aria-hidden
            data-plan-mark={plan}
            className="bg-foreground absolute -top-1 h-3.5 w-0.5 -translate-x-1/2"
            style={{ left: `${plan}%` }}
          />
        )}
      </div>
      {showValue ? (
        <span className="w-10 shrink-0 text-right text-sm tabular-nums">{done}%</span>
      ) : null}
    </div>
  );
}
