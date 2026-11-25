import Link from "next/link";
import { ArrowLeft, ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";

export type PageCrumb = {
  label: string;
  href?: string;
};

type PageBreadcrumbsProps = {
  /** Parent path for the square frosted back control. */
  backHref?: string;
  /** Accessible label for the back control (defaults to previous crumb or "Back"). */
  backLabel?: string;
  crumbs?: PageCrumb[];
  className?: string;
};

/**
 * Sub-page trail: square frosted back arrow + crumb links.
 * Light: soft green hover (primary). Dark: neutral zinc hover. Matches float cards.
 */
export function PageBreadcrumbs({
  backHref,
  backLabel,
  crumbs = [],
  className,
}: PageBreadcrumbsProps) {
  if (!backHref && crumbs.length === 0) return null;

  const resolvedBackLabel =
    backLabel ??
    [...crumbs].reverse().find((c) => c.href)?.label ??
    "Back";

  return (
    <nav
      data-slot="page-breadcrumbs"
      aria-label="Breadcrumb"
      className={cn("flex flex-wrap items-center gap-2", className)}
    >
      {backHref ? (
        <Link
          href={backHref}
          aria-label={resolvedBackLabel}
          title={resolvedBackLabel}
          className={cn(
            "pm-crumb-back inline-flex size-8 shrink-0 items-center justify-center",
            "rounded-none border border-border",
            "bg-card/80 text-muted-foreground shadow-[0_1px_2px_rgba(24,24,27,0.06),0_4px_12px_rgba(24,24,27,0.06)]",
            "backdrop-blur-[20px]",
            "transition-[color,border-color,background-color,box-shadow,transform] duration-[180ms] ease-out",
            "hover:bg-muted/40 hover:text-primary hover:border-primary/35",
            "hover:shadow-[0_2px_4px_rgba(24,24,27,0.08),0_8px_18px_rgba(24,24,27,0.1)]",
            "active:scale-[0.97]",
            "focus-visible:ring-ring outline-none focus-visible:ring-2",
            "dark:hover:text-zinc-300 dark:hover:border-zinc-500/50"
          )}
        >
          <ArrowLeft className="size-3.5" aria-hidden />
        </Link>
      ) : null}

      {crumbs.length > 0 ? (
        <ol className="flex min-w-0 flex-wrap items-center gap-1 text-xs font-medium tracking-wide">
          {crumbs.map((crumb, index) => {
            const isLast = index === crumbs.length - 1;
            return (
              <li key={`${crumb.label}-${index}`} className="flex items-center gap-1">
                {index > 0 ? (
                  <ChevronRight
                    className="text-muted-foreground/50 size-3 shrink-0"
                    aria-hidden
                  />
                ) : null}
                {crumb.href && !isLast ? (
                  <Link
                    href={crumb.href}
                    className={cn(
                      "text-muted-foreground rounded-none px-1 py-0.5",
                      "transition-colors duration-[180ms] ease-out",
                      "hover:text-primary dark:hover:text-zinc-200"
                    )}
                  >
                    {crumb.label}
                  </Link>
                ) : (
                  <span
                    className={cn(
                      "rounded-none px-1 py-0.5",
                      isLast
                        ? "text-foreground"
                        : "text-muted-foreground"
                    )}
                    aria-current={isLast ? "page" : undefined}
                  >
                    {crumb.label}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      ) : null}
    </nav>
  );
}
