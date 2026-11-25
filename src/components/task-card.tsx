import { PriorityFlag } from "@/components/priority-flag";
import { StatusPill } from "@/components/status-pill";
import {
  densePadClass,
  floatHoverClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import type { PriorityKey, StatusKey } from "@/lib/design-tokens";
import { cn } from "@/lib/utils";

type TaskCardProps = {
  title: string;
  status?: StatusKey;
  priority?: PriorityKey;
  meta?: React.ReactNode;
  className?: string;
  onClick?: () => void;
};

export function TaskCard({
  title,
  status,
  priority,
  meta,
  className,
  onClick,
}: TaskCardProps) {
  const Comp = onClick ? "button" : "div";

  return (
    <Comp
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={cn(
        floatSurfaceClass,
        densePadClass,
        floatHoverClass,
        "w-full text-left",
        className
      )}
    >
      <p className="text-foreground text-sm font-medium">{title}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {status ? <StatusPill status={status} /> : null}
        {priority ? <PriorityFlag priority={priority} /> : null}
      </div>
      {meta ? (
        <div className="text-muted-foreground mt-2 text-xs">{meta}</div>
      ) : null}
    </Comp>
  );
}
