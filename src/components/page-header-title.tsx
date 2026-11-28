"use client";

import { usePathname } from "next/navigation";
import type { LucideIcon } from "lucide-react";

import {
  navIconForPath,
  pageHeaderIconClass,
  pageHeaderTitleClass,
} from "@/components/layout/nav-icons";
import { cn } from "@/lib/utils";

type PageHeaderTitleProps = {
  title: string;
  /** Override auto path lookup. Pass `null` to hide the icon. */
  icon?: LucideIcon | null;
  className?: string;
};

/**
 * Page name with the matching AppShell nav icon immediately before it.
 * Icon size follows the heading font (`1em`); gap is shared across pages.
 */
export function PageHeaderTitle({
  title,
  icon,
  className,
}: PageHeaderTitleProps) {
  const pathname = usePathname();
  const Icon = icon === undefined ? navIconForPath(pathname) : icon;

  return (
    <h1 className={cn(pageHeaderTitleClass, className)}>
      {Icon ? (
        <Icon
          data-slot="page-header-icon"
          className={pageHeaderIconClass}
          aria-hidden
        />
      ) : null}
      <span data-slot="page-header-name" className="min-w-0">
        {title}
      </span>
    </h1>
  );
}
