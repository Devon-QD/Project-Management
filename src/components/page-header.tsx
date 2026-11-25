import { PageBreadcrumbs, type PageCrumb } from "@/components/page-breadcrumbs";
import { cn } from "@/lib/utils";

type PageHeaderProps = {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  /** @deprecated Prefer `crumbs` + `backHref` for themed sub-page nav. */
  breadcrumbs?: React.ReactNode;
  /** Parent path — square frosted back arrow. */
  backHref?: string;
  backLabel?: string;
  /** Crumb trail rendered above the title. */
  crumbs?: PageCrumb[];
  className?: string;
};

export function PageHeader({
  title,
  description,
  actions,
  breadcrumbs,
  backHref,
  backLabel,
  crumbs,
  className,
}: PageHeaderProps) {
  const themedNav =
    backHref || (crumbs && crumbs.length > 0) ? (
      <PageBreadcrumbs
        backHref={backHref}
        backLabel={backLabel}
        crumbs={crumbs}
      />
    ) : (
      breadcrumbs
    );

  return (
    <div
      data-slot="page-header"
      className={cn(
        "flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between",
        className
      )}
    >
      <div className="min-w-0 space-y-1">
        {themedNav}
        <h1 className="font-heading text-foreground text-2xl font-bold tracking-tight sm:text-3xl">
          {title}
        </h1>
        {description ? (
          <p className="text-muted-foreground max-w-2xl text-sm">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      ) : null}
    </div>
  );
}

export type { PageCrumb };
