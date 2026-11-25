import { Circle } from "lucide-react";

import { STATUS, type StatusKey } from "@/lib/design-tokens";
import { cn } from "@/lib/utils";

type StatusPillProps = {
  status: StatusKey;
  className?: string;
};

/**
 * Pill label uses high-contrast ink; status color is on the icon + border
 * so meaning is not color-only (SPEC §6.7) and meets WCAG AA.
 */
export function StatusPill({ status, className }: StatusPillProps) {
  const meta = STATUS[status];

  return (
    <span
      className={cn(
        "bg-card text-foreground inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold",
        className
      )}
      style={{ boxShadow: `inset 0 0 0 1px ${meta.color}` }}
    >
      <Circle
        className="size-2.5 fill-current"
        style={{ color: meta.color }}
        aria-hidden
      />
      <span>{meta.label}</span>
    </span>
  );
}
