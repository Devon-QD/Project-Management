import { statusLabel, statusTone, type StatusTone } from "@/lib/status-label";
import { cn } from "@/lib/utils";

/** Colour sits on a dot beside the word, so it never carries meaning alone. */
const DOT: Record<StatusTone, string> = {
  neutral: "bg-status-not-started",
  active: "bg-status-in-progress",
  waiting: "bg-status-on-hold",
  good: "bg-status-complete",
  bad: "bg-status-delayed",
};

export function StatusChip({
  status,
  label,
  className,
}: {
  status: string | null | undefined;
  /** Overrides the shared wording where a screen needs its own. */
  label?: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "border-input text-foreground inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        className
      )}
      data-status={status ?? undefined}
    >
      <span
        className={cn("size-2 shrink-0 rounded-full", DOT[statusTone(status)])}
        aria-hidden
      />
      {label ?? statusLabel(status)}
    </span>
  );
}
