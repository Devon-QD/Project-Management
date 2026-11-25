import { Flag } from "lucide-react";

import { PRIORITY, type PriorityKey } from "@/lib/design-tokens";
import { cn } from "@/lib/utils";

type PriorityFlagProps = {
  priority: PriorityKey;
  className?: string;
  showLabel?: boolean;
};

export function PriorityFlag({
  priority,
  className,
  showLabel = true,
}: PriorityFlagProps) {
  const meta = PRIORITY[priority];

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-xs font-medium",
        className
      )}
      style={{ color: meta.color }}
    >
      <Flag className="size-3.5 fill-current" aria-hidden />
      {showLabel ? (
        <span>{meta.label}</span>
      ) : (
        <span className="sr-only">{meta.label}</span>
      )}
    </span>
  );
}
