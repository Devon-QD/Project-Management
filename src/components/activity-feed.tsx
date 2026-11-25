import { DateText } from "@/components/date-text";
import { cn } from "@/lib/utils";

export type ActivityItem = {
  id: string;
  actor: string;
  summary: string;
  at: string | Date;
};

type ActivityFeedProps = {
  items: ActivityItem[];
  className?: string;
};

export function ActivityFeed({ items, className }: ActivityFeedProps) {
  if (items.length === 0) {
    return <p className="text-muted-foreground text-sm">No activity yet.</p>;
  }

  return (
    <ol className={cn("space-y-4", className)}>
      {items.map((item) => (
        <li key={item.id} className="flex gap-3">
          <div
            className="bg-primary mt-1.5 size-2 shrink-0 rounded-full"
            aria-hidden
          />
          <div className="min-w-0">
            <p className="text-foreground text-sm">
              <span className="font-semibold">{item.actor}</span> {item.summary}
            </p>
            <DateText
              value={item.at}
              withTime
              className="text-muted-foreground text-xs"
            />
          </div>
        </li>
      ))}
    </ol>
  );
}
