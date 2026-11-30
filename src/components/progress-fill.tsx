import {
  PROGRESS_FILL_CLASS,
  PROGRESS_LABEL,
  PROGRESS_TRACK_CLASS,
} from "@/lib/progress-styles";
import { cn } from "@/lib/utils";

export type ProgressFillTone =
  "default" | "success" | "warning" | "danger" | "info";

type ProgressFillProps = {
  value: number;
  /** Semantic fill color (health / status). */
  tone?: ProgressFillTone;
  className?: string;
  /** Show numeric % (default true). */
  showLabel?: boolean;
  /**
   * @deprecated Track height is shared via PROGRESS_TRACK_H — size no longer
   * changes the bar. Kept so existing call sites keep compiling.
   */
  size?: "sm" | "md" | "lg";
  /** stack = label above bar (KPI); inline = bar + % in one row (tables / cards). */
  layout?: "stack" | "inline";
  label?: string;
  /**
   * Soft opacity breathe on the fill only (overdue rows). Honors
   * prefers-reduced-motion via globals.
   */
  breathe?: boolean;
  /** Narrow cells (Gantt %): smaller label, fits beside a short bar. */
  compact?: boolean;
};

const TONE_CLASS: Record<ProgressFillTone, string> = {
  default: "bg-primary",
  success: "bg-health-on-track",
  warning: "bg-health-at-risk",
  danger: "bg-health-delayed",
  info: "bg-info",
};

function clampPct(value: number) {
  if (Number.isNaN(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

/**
 * Shared progress fill — one track height, square edges, bold %, soft grey
 * hover shadow. Uses ProgressFill tokens (`@/lib/progress-styles`).
 */
export function ProgressFill({
  value,
  tone = "default",
  className,
  showLabel = true,
  layout = "stack",
  label,
  breathe = false,
  compact = false,
}: ProgressFillProps) {
  const pct = clampPct(value);
  const barName = label ?? `Progress ${pct}%`;
  const bar = (
    <div
      className={PROGRESS_TRACK_CLASS}
      role="progressbar"
      aria-label={barName}
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className={cn(
          PROGRESS_FILL_CLASS,
          TONE_CLASS[tone],
          breathe && "progress-fill-breathe"
        )}
        style={{ width: `${pct}%` }}
      />
    </div>
  );

  // Explicit % after the meter — never rely on flex leftover space.
  const pctLabel = (
    <span
      className={cn(
        "text-foreground shrink-0 whitespace-nowrap tabular-nums",
        compact
          ? "text-[11px] font-bold leading-none"
          : PROGRESS_LABEL
      )}
    >
      {pct}%
    </span>
  );

  if (layout === "inline") {
    // Stay inside the parent cell — never spill into the next column.
    return (
      <div
        className={cn(
          "flex w-full min-w-0 max-w-full items-center overflow-hidden",
          compact ? "gap-1" : "gap-2",
          className
        )}
        role="group"
        aria-label={label ?? `Progress ${pct}%`}
      >
        <div className={cn("min-w-0 flex-1", compact ? "max-w-[2.75rem]" : "max-w-[3.5rem]")}>
          {bar}
        </div>
        {showLabel ? pctLabel : null}
      </div>
    );
  }

  return (
    <div
      className={cn("flex max-w-full min-w-0 flex-col gap-1.5", className)}
      role="group"
      aria-label={label ?? `Progress ${pct}%`}
    >
      {showLabel ? (
        <div
          className={cn(
            "text-foreground flex items-center justify-between gap-2",
            PROGRESS_LABEL
          )}
        >
          {label ? (
            <span className="text-muted-foreground truncate font-bold">
              {label}
            </span>
          ) : (
            <span />
          )}
          {pctLabel}
        </div>
      ) : null}
      {bar}
    </div>
  );
}

/** Map project/task health keys to ProgressFill tone. */
export function healthTone(
  health:
    "green" | "amber" | "red" | "on_track" | "at_risk" | "delayed" | string
): ProgressFillTone {
  if (health === "green" || health === "on_track") return "success";
  if (health === "amber" || health === "at_risk") return "warning";
  if (health === "red" || health === "delayed") return "danger";
  return "default";
}

/** Map KPI RAG keys to HealthBadge token keys ("na" = no tasks to rate). */
export function kpiHealthToKey(
  health: "green" | "amber" | "red" | "na" | string
): "on_track" | "at_risk" | "delayed" | "no_data" {
  if (health === "green" || health === "on_track") return "on_track";
  if (health === "amber" || health === "at_risk") return "at_risk";
  if (health === "na" || health === "no_data") return "no_data";
  return "delayed";
}

/** @deprecated Prefer ProgressFill — kept for any transitional imports. */
export const ProgressBar = ProgressFill;
