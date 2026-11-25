import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react";

import { HEALTH, type HealthKey } from "@/lib/design-tokens";
import { cn } from "@/lib/utils";

const ICONS = {
  on_track: CheckCircle2,
  at_risk: AlertTriangle,
  delayed: XCircle,
} as const;

type HealthBadgeProps = {
  health: HealthKey;
  className?: string;
};

export function HealthBadge({ health, className }: HealthBadgeProps) {
  const meta = HEALTH[health];
  const Icon = ICONS[health];

  return (
    <span
      className={cn(
        "dark:bg-card inline-flex items-center gap-1.5 rounded-full border border-transparent bg-white/90 px-2.5 py-0.5 text-xs font-semibold",
        className
      )}
      style={{
        color: meta.color,
        boxShadow: `inset 0 0 0 1px ${meta.color}33`,
      }}
    >
      <Icon className="size-3.5" aria-hidden />
      <span>{meta.label}</span>
    </span>
  );
}
