import { cn } from "@/lib/utils";

type ChartCardProps = {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
};

/** Chart container — chart libraries are lazy-loaded by feature modules later. */
export function ChartCard({
  title,
  description,
  actions,
  children,
  className,
}: ChartCardProps) {
  return (
    <section
      className={cn(
        "border-border bg-card rounded-xl border p-4 shadow-sm",
        className
      )}
    >
      <header className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="font-heading text-foreground text-base font-semibold">
            {title}
          </h3>
          {description ? (
            <p className="text-muted-foreground mt-0.5 text-xs">
              {description}
            </p>
          ) : null}
        </div>
        {actions}
      </header>
      <div className="min-h-40">{children}</div>
    </section>
  );
}
