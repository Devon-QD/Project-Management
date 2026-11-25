import { ArrowDownRight, ArrowUpRight } from "lucide-react";

import { cn } from "@/lib/utils";

type KpiTileProps = {
  label: string;
  value: React.ReactNode;
  comparison?: string;
  trend?: "up" | "down" | "flat";
  health?: "on_track" | "at_risk" | "delayed";
  href?: string;
  className?: string;
};

const EDGE: Record<NonNullable<KpiTileProps["health"]>, string> = {
  on_track: "border-l-health-on-track",
  at_risk: "border-l-health-at-risk",
  delayed: "border-l-health-delayed",
};

export function KpiTile({
  label,
  value,
  comparison,
  trend,
  health = "on_track",
  className,
}: KpiTileProps) {
  return (
    <div
      className={cn(
        "border-border bg-card rounded-xl border border-l-4 p-4 shadow-sm",
        EDGE[health],
        className
      )}
    >
      <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
        {label}
      </p>
      <p className="font-heading text-foreground mt-2 text-3xl font-bold tabular-nums">
        {value}
      </p>
      {(comparison || trend) && (
        <p className="text-muted-foreground mt-2 flex items-center gap-1 text-xs">
          {trend === "up" && (
            <ArrowUpRight
              className="text-health-on-track size-3.5"
              aria-hidden
            />
          )}
          {trend === "down" && (
            <ArrowDownRight
              className="text-health-delayed size-3.5"
              aria-hidden
            />
          )}
          {comparison}
        </p>
      )}
    </div>
  );
}
