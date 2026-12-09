"use client";

import { cn } from "@/lib/utils";
import { CHANGED_DOT_CLASS, useTaskChanged } from "@/modules/notifications/changed-tasks-store";

/** A dot beside a task someone else changed since I last looked (1.54.0). */
export function ChangedDot({ taskId, className }: { taskId: string; className?: string }) {
  const changed = useTaskChanged(taskId);
  if (!changed) return null;
  return (
    <span
      data-testid="task-changed-dot"
      title="Changed since your last visit"
      className={cn(CHANGED_DOT_CLASS, className)}
    >
      <span className="sr-only">Changed since your last visit</span>
    </span>
  );
}
