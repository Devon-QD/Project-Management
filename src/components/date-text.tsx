import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

type DateTextProps = {
  value: Date | string | null | undefined;
  withTime?: boolean;
  className?: string;
};

export function DateText({ value, withTime, className }: DateTextProps) {
  return (
    <time
      className={cn("tabular-nums", className)}
      dateTime={
        value
          ? typeof value === "string"
            ? value
            : value.toISOString()
          : undefined
      }
    >
      {formatDate(value, { withTime })}
    </time>
  );
}
