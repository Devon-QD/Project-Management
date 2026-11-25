import { cn } from "@/lib/utils";

type BoardColumnProps = {
  title: string;
  count?: number;
  children: React.ReactNode;
  className?: string;
  headerAction?: React.ReactNode;
};

export function BoardColumn({
  title,
  count,
  children,
  className,
  headerAction,
}: BoardColumnProps) {
  return (
    <section
      className={cn(
        "bg-muted/50 flex w-72 shrink-0 flex-col rounded-xl p-2",
        className
      )}
    >
      <header className="flex items-center justify-between gap-2 px-2 py-2">
        <div className="flex items-center gap-2">
          <h3 className="text-foreground text-sm font-semibold">{title}</h3>
          {typeof count === "number" ? (
            <span className="bg-card text-muted-foreground rounded-full px-2 py-0.5 text-xs tabular-nums">
              {count}
            </span>
          ) : null}
        </div>
        {headerAction}
      </header>
      <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-1">
        {children}
      </div>
    </section>
  );
}
