import { ArrowDownRight, ArrowUpRight } from "lucide-react";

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
};

/**
 * Bold KPI indicator — large tabular value on a float surface.
 * Shares radius / elevation / dense pad / soft hover with table + board + settings cards.
 */
export function KpiTile({
  label,
  value,
  comparison,
  trend,
  className,
}: KpiTileProps) {
  return (
    <div
      data-slot="kpi-tile"
      className={cn(
        floatSurfaceClass,
        densePadClass,
        floatHoverClass,
        className
      )}
    >
      <p className="text-muted-foreground text-[11px] font-bold tracking-[0.08em] uppercase">
        {label}
      </p>
      <div className="font-heading text-foreground mt-2 text-3xl font-extrabold tracking-tight tabular-nums sm:text-4xl">
        {value}
      </div>
      {(comparison || trend) && (
        <div className="text-muted-foreground mt-2.5 flex items-center gap-1.5 text-xs font-semibold">
          {trend === "up" && (
            <ArrowUpRight
              className="text-health-on-track size-4"
              aria-hidden
            />
          )}
          {trend === "down" && (
            <ArrowDownRight
              className="text-health-delayed size-4"
              aria-hidden
            />
          )}
          {comparison}
        </div>
      )}
    </div>
  );
}
