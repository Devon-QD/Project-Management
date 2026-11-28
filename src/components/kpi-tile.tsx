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
  /** Kept for callers; health is shown via badges/trends, not a left rail. */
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
      "bg-muted/55 ring-foreground/25 shadow-[0_2px_4px_rgba(24,24,27,0.1),0_14px_32px_rgba(24,24,27,0.14)] ring-2 ring-inset",
    className
  );

  const inner = (
    <>
      <p
        title={label}
        className="text-muted-foreground line-clamp-2 text-[11px] font-bold tracking-[0.08em] break-words uppercase"
      >
        {label}
      </p>
      <FitText
        title={valueTitle}
        className="font-heading text-foreground mt-2 text-3xl font-extrabold tracking-tight tabular-nums sm:text-4xl"
      >
        {value}
      </FitText>
      {(comparison || trend) && (
        <div className="text-muted-foreground mt-2.5 flex max-w-full min-w-0 items-start gap-1.5 overflow-hidden text-xs font-semibold">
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
