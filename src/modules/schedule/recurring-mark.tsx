import { Repeat } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * The small "repeats" marker beside a recurring task (the series summary)
 * or one of its occurrences, on the Gantt and in Tasks.
 */
export function RecurringMark({
  occurrence = false,
  className,
}: {
  /** An occurrence rather than the series itself. */
  occurrence?: boolean;
  className?: string;
}) {
  const label = occurrence ? "Occurrence of a recurring task" : "Recurring task";
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-testid={occurrence ? "recurring-occurrence-mark" : "recurring-mark"}
      className={cn("text-muted-foreground inline-flex shrink-0 items-center", className)}
    >
      <Repeat aria-hidden className="size-3" />
    </span>
  );
}
