import { DateText } from "@/components/date-text";
import { cn } from "@/lib/utils";

export type TimelineEvent = {
  id: string;
  title: string;
  at: string | Date;
  description?: string;
};

type TimelineProps = {
  events: TimelineEvent[];
  className?: string;
};

export function Timeline({ events, className }: TimelineProps) {
  if (events.length === 0) {
    return <p className="text-muted-foreground text-sm">No timeline events.</p>;
  }

  return (
    <ol
      className={cn(
        "border-border relative space-y-0 border-l-2 pl-6",
        className
      )}
    >
      {events.map((event) => (
        <li key={event.id} className="relative pb-6 last:pb-0">
          <span
            className="border-card bg-accent absolute top-1.5 -left-[1.9rem] size-3 rounded-full border-2"
            aria-hidden
          />
          <DateText
            value={event.at}
            className="text-muted-foreground text-xs font-medium"
          />
          <p className="text-foreground mt-0.5 text-sm font-semibold">
            {event.title}
          </p>
          {event.description ? (
            <p className="text-muted-foreground mt-1 text-sm">
              {event.description}
            </p>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
