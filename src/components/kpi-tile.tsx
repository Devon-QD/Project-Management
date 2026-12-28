"use client";

import { ArrowDownRight, ArrowUpRight } from "lucide-react";

import { FitText } from "@/components/fit-text";
import {
  densePadClass,
  floatHoverClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";

type KpiTileProps = {
  label: string;
  value: React.ReactNode;
  /** Text or ProgressFill / other node under the value. */
  comparison?: React.ReactNode;
  trend?: "up" | "down" | "flat";
  /** At risk and delayed put a coloured dot before the label. */
  health?: "on_track" | "at_risk" | "delayed";
  href?: string;
  className?: string;
  /** Filter / toggle click. Renders as a square button. */
  onClick?: () => void;
  pressed?: boolean;
  testId?: string;
  ariaLabel?: string;
};

/**
 * Bold KPI indicator — large tabular value on a float surface.
 * Shares radius / elevation / dense pad / soft hover with table + board + settings cards.
 * Figures and labels stay inside the card (scale, then wrap, then truncate).
 */
export function KpiTile({
  label,
  value,
  comparison,
  trend,
  health,
  onClick,
  pressed = false,
  testId,
  ariaLabel,
  className,
}: KpiTileProps) {
  const valueTitle =
    typeof value === "string" || typeof value === "number"
      ? String(value)
      : undefined;

  const classNames = cn(
    floatSurfaceClass,
    densePadClass,
    floatHoverClass,
    "min-w-0 overflow-hidden",
    onClick && "w-full cursor-pointer text-left",
    pressed &&
      "bg-primary/[0.04] ring-primary/55 ring-2 ring-inset",
    className
  );

  const inner = (
    <>
      <p
        title={label}
        className="text-muted-foreground flex items-center gap-2 text-sm break-words"
      >
        {health === "at_risk" || health === "delayed" ? (
          <span
            aria-hidden
            className={cn(
              "size-2 shrink-0 rounded-full",
              health === "at_risk" ? "bg-status-at-risk" : "bg-status-blocked"
            )}
          />
        ) : null}
        <span className="line-clamp-2">{label}</span>
      </p>
      <FitText
        title={valueTitle}
        className="font-heading text-foreground mt-1 text-xl font-semibold tracking-tight tabular-nums"
      >
        {value}
      </FitText>
      {(comparison || trend) && (
        <div className="text-muted-foreground mt-1.5 flex max-w-full min-w-0 items-start gap-1.5 overflow-hidden text-xs">
          {trend === "up" && (
            <ArrowUpRight
              className="text-health-on-track size-4 shrink-0"
              aria-hidden
            />
          )}
          {trend === "down" && (
            <ArrowDownRight
              className="text-health-delayed size-4 shrink-0"
              aria-hidden
            />
          )}
          {typeof comparison === "string" ? (
            <span
              className="line-clamp-2 min-w-0 break-words"
              title={comparison}
            >
              {comparison}
            </span>
          ) : (
            <div className="w-full min-w-0 overflow-hidden">{comparison}</div>
          )}
        </div>
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        data-slot="kpi-tile"
        data-testid={testId}
        data-active={pressed ? "true" : undefined}
        aria-pressed={pressed}
        aria-label={ariaLabel}
        onClick={onClick}
        className={classNames}
      >
        {inner}
      </button>
    );
  }

  return (
    <div data-slot="kpi-tile" data-testid={testId} className={classNames}>
      {inner}
    </div>
  );
}
