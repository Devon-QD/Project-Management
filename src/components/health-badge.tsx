import { AlertTriangle, CheckCircle2, MinusCircle, XCircle } from "lucide-react";

import { HEALTH, type HealthKey } from "@/lib/design-tokens";
import { cn } from "@/lib/utils";

const ICONS = {
  on_track: CheckCircle2,
  at_risk: AlertTriangle,
  delayed: XCircle,
  no_data: MinusCircle,
} as const;

/** Ink + a light tint of the same colour; text stays ≥4.5:1 on the tint. */
const TEXT_CLASS: Record<HealthKey, string> = {
  on_track: "text-health-on-track bg-health-on-track/10",
  at_risk: "text-health-at-risk bg-health-at-risk/10",
  delayed: "text-health-delayed bg-health-delayed/10",
  no_data: "text-muted-foreground bg-muted",
};

type HealthBadgeProps = {
  health: HealthKey;
  className?: string;
};

/**
 * Health as alert-colored words + icon in a softly tinted pill (1.9.0).
 * Color is on both icon and label so meaning is not color-only (SPEC §6.7).
 */
export function HealthBadge({ health, className }: HealthBadgeProps) {
  const meta = HEALTH[health];
  const Icon = ICONS[health];

  return (
    <span
      className={cn(
        // Match table/list row body (`text-sm`), not header (`text-xs`).
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-sm font-semibold whitespace-nowrap",
        TEXT_CLASS[health],
        className
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span>{meta.label}</span>
    </span>
  );
}
