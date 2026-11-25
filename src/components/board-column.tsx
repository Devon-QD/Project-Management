import { micaLaneClass } from "@/components/ui/card";
import { cn } from "@/lib/utils";

type BoardColumnProps = {
  title: string;
  count?: number;
  children: React.ReactNode;
  className?: string;
  headerAction?: React.ReactNode;
};

/** Dense board lane — recessed mica; cards inside float. */
export function BoardColumn({
  title,
  count,
  children,
  className,
  headerAction,
}: BoardColumnProps) {
  return (
    <section
      className={cn(micaLaneClass, "flex w-72 shrink-0 flex-col p-2", className)}
    >
      <header className="flex items-center justify-between gap-2 px-2 py-2">
        <div className="flex items-center gap-2">
          <h3 className="text-foreground text-sm font-semibold">{title}</h3>
          {typeof count === "number" ? (
            <span className="bg-background/80 text-muted-foreground rounded px-2 py-0.5 text-xs tabular-nums">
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
