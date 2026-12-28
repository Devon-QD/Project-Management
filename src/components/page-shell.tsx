import {
  PageBreadcrumbs,
  type PageCrumb,
} from "@/components/page-breadcrumbs";
import { cn } from "@/lib/utils";

/** Shared horizontal + vertical page padding (header + content align). */
export const pageShellPadClass = "px-4 py-5 sm:px-6 sm:py-6";

/** Header-only pad (project workspace chrome) — same horizontal rhythm. */
export const pageShellHeaderPadClass = "px-4 pt-4 sm:px-6 sm:pt-5";

const WIDTH: Record<"default" | "narrow" | "wide" | "full", string> = {
  /** Project lists, dashboards, settings hub */
  default: "max-w-[100rem]",
  /** Forms, email settings, portals */
  narrow: "max-w-3xl",
  /** Dense boards / wide tables */
  wide: "max-w-[100rem]",
  /** Bleed to the floating main panel edge */
  full: "max-w-none",
};

const RHYTHM: Record<"default" | "dense" | "loose", string> = {
  default: "gap-6",
  dense: "gap-4",
  loose: "gap-8",
};

type PageShellProps = {
  children: React.ReactNode;
  className?: string;
  width?: keyof typeof WIDTH;
  /** Vertical section spacing between children. */
  rhythm?: keyof typeof RHYTHM;
  /**
   * When true, omit outer padding (parent already pads — e.g. rare nested shells).
   * Prefer leaving this false; project tabs use matching header pad instead.
   */
  unpadded?: boolean;
  /**
   * Sub-page back target. Prefer pairing with PageHeader for title+crumbs;
   * use shell-level nav when the page has no PageHeader (or project chrome).
   */
  backHref?: string;
  backLabel?: string;
  crumbs?: PageCrumb[];
};

/**
 * Shared page frame: max-width, padding, section rhythm, optional sub-page nav.
 * Use instead of ad-hoc `flex flex-col gap-6 p-6` / `space-y-6 p-6` / `gap-8 p-6`.
 */
export function PageShell({
  children,
  className,
  width = "default",
  rhythm = "default",
  unpadded = false,
  backHref,
  backLabel,
  crumbs,
}: PageShellProps) {
  const shellNav =
    backHref || (crumbs && crumbs.length > 0) ? (
      <PageBreadcrumbs
        backHref={backHref}
        backLabel={backLabel}
        crumbs={crumbs}
      />
    ) : null;

  return (
    <div
      data-slot="page-shell"
      className={cn(
        "mx-auto flex w-full flex-col",
        WIDTH[width],
        RHYTHM[rhythm],
        !unpadded && pageShellPadClass,
        // className last so callers can switch to grid / override rhythm
        className
      )}
    >
      {shellNav}
      {children}
    </div>
  );
}

export type { PageCrumb };
