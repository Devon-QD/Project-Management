"use client";

import type { LucideIcon } from "lucide-react";

import { sectionTitleMatches } from "@/components/layout/project-section";
import { useProjectWorkspaceChrome } from "@/components/layout/project-workspace-chrome";
import { PageBreadcrumbs, type PageCrumb } from "@/components/page-breadcrumbs";
import { PageHeaderTitle } from "@/components/page-header-title";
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
  /** Override auto path→nav icon. Pass `null` to hide. */
  icon?: LucideIcon | null;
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
  icon,
  className,
}: PageHeaderProps) {
  const chrome = useProjectWorkspaceChrome();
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

  if (chrome) {
    const restatesSection = sectionTitleMatches(title, chrome.section);
    const actionsEl = actions ? (
      <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
    ) : null;
    if (restatesSection && !themedNav && !description && !actionsEl) {
      return null;
    }
    return (
      <div
        data-slot="page-header"
        className={cn("flex flex-col gap-2", className)}
      >
        {themedNav}
        {!restatesSection || actionsEl ? (
          <div className="flex items-start justify-between gap-4">
            {restatesSection ? (
              <span className="sr-only">{title}</span>
            ) : (
              <h2 className="text-foreground min-w-0 text-base font-semibold tracking-tight">
                {title}
              </h2>
            )}
            {actionsEl}
          </div>
        ) : (
          <span className="sr-only">{title}</span>
        )}
        {description ? (
          <p className="text-muted-foreground max-w-2xl text-sm">{description}</p>
        ) : null}
      </div>
    );
  }

  return (
    <div
      data-slot="page-header"
      className={cn("flex flex-col gap-3", className)}
    >
      {themedNav}
      <div className="flex items-start justify-between gap-4">
        <PageHeaderTitle title={title} icon={icon} />
        {actions ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {actions}
          </div>
        ) : null}
      </div>
      {description ? (
        <p className="text-muted-foreground max-w-2xl text-sm">{description}</p>
      ) : null}
    </div>
  );
}

export type { PageCrumb };
export { PageHeaderTitle } from "@/components/page-header-title";
