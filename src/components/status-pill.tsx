import { Circle } from "lucide-react";

import { STATUS, type StatusKey } from "@/lib/design-tokens";
import { cn } from "@/lib/utils";

type StatusPillProps = {
  status: StatusKey;
  className?: string;
};

export function StatusPill({ status, className }: StatusPillProps) {
  const meta = STATUS[status];

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium text-white",
        className
      )}
      style={{ backgroundColor: meta.color }}
    >
      <Circle className="size-2.5 fill-current" aria-hidden />
      <span>{meta.label}</span>
    </span>
  );
}
