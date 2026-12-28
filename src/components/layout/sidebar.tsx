"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Briefcase,
  GanttChart,
  House,
  Map,
  Package,
  PanelLeft,
  PanelLeftClose,
  Search,
  Settings,
  Users,
} from "lucide-react";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { EdgeLogo } from "@/components/brand/edge-logo";
import { SidebarProjects } from "@/components/layout/sidebar-projects";
import { useSearchPalette } from "@/components/layout/search-palette-context";
import { useInboxCounts } from "@/components/layout/inbox-counts";
import { badgeLabel } from "@/modules/inbox/needs-input";
import {
  APP_NAME,
  APP_TAGLINE,
  APP_VERSION,
  COMPANY_NAME,
} from "@/lib/constants";
import { cn } from "@/lib/utils";

import "./sidebar.css";

const WORKSPACE_NAV = [
  // Home (1.56.0) joins My work and Inbox; the badge counts what needs you.
  { href: "/", label: "Home", icon: House },
  { href: "/projects", label: "Projects", icon: Briefcase },
  { href: "/roadmap", label: "Roadmap", icon: Map },
  { href: "/masters", label: "Masters", icon: GanttChart },
  { href: "/procurement", label: "Procurement", icon: Package },
  { href: "/directory", label: "Directory", icon: Users },
] as const;

type SidebarProps = {
  collapsed?: boolean;
  className?: string;
  /** Organisation display name — falls back to EdgeProjects when empty. */
  brandName?: string;
  /** Desktop dock only — mobile sheet stays expanded. */
  onToggleCollapsed?: () => void;
  /** Neutral rail with dark text in light mode (Amber theme). */
  soft?: boolean;
  /** Admins: a newer version is out (1.53.0); a dot on Settings. */
  updateVersion?: string | null;
  /** Signed-in user: pinned and recent projects are kept per person. */
  userId?: string | null;
  /** Account menu and bell, at the foot of the rail on wide screens. */
  account?: React.ReactNode;
};

function isNavActive(pathname: string, href: string) {
  if (href === "/") {
    return (
      pathname === "/" ||
      pathname.startsWith("/my-work") ||
      pathname.startsWith("/inbox")
    );
  }
  if (href === "/settings") {
    return (
      pathname === "/settings" ||
      pathname.startsWith("/settings/") ||
      pathname === "/admin" ||
      pathname.startsWith("/admin/")
    );
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

/* Module scope on purpose: a component declared inside Sidebar would get a
 * new identity each render, remounting every link and skipping the fades. */
function NavItem({
  href,
  label,
  icon: Icon,
  active,
  collapsed,
  linkHref,
  badge,
  hint,
}: {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  active: boolean;
  collapsed: boolean;
  /** Where the link goes when it differs from `href` (the active match). */
  linkHref?: string;
  /** Count bubble: beside the label, or on the icon when collapsed. */
  badge?: React.ReactNode;
  /** Extra words for the tooltip / accessible name ("3 need your input"). */
  hint?: string | null;
}) {
  const named = hint ? `${label}, ${hint}` : label;
  return (
    <Tooltip disabled={!collapsed}>
      <TooltipTrigger
        render={
          <span className="flex min-w-0">
            <Link
              href={linkHref ?? href}
              title={collapsed ? undefined : hint ? named : label}
              data-active={active ? "true" : undefined}
              className={cn(
                /* No left accent rail — wash + text only (coord prefs). */
                "pm-sidebar-link relative flex min-w-0 flex-1 items-center h-10 gap-3 overflow-hidden rounded-lg pr-3 pl-[15px] text-sm font-medium whitespace-nowrap",
                !active && "hover:bg-sidebar-accent/60"
              )}
              aria-label={collapsed || hint ? named : undefined}
            >
              <Icon className="pm-sidebar-link__icon size-[18px] shrink-0" aria-hidden />
              <span className="pm-sidebar-fade pm-sidebar-link__label">
                {label}
              </span>
              {badge}
            </Link>
          </span>
        }
      />
      <TooltipContent side="right" sideOffset={8}>
        {named}
      </TooltipContent>
    </Tooltip>
  );
}

/** Live "needs my input" count on the Inbox link (1.12.0). */
function useInboxBadge() {
  const counts = useInboxCounts();
  const n = counts?.needsInput ?? 0;
  const label = badgeLabel(n);
  const [bump, setBump] = useState(0);
  const prev = useRef<number | null>(null);
  useEffect(() => {
    if (prev.current !== null && n > prev.current) setBump((b) => b + 1);
    prev.current = n;
  }, [n]);
  const hint = n
    ? `${n} need${n === 1 ? "s" : ""} your input${counts?.overdue ? `, ${counts.overdue} overdue` : ""}`
    : null;
  const badge = label ? (
    <span
      key={bump}
      data-testid="sidebar-inbox-badge"
      data-count={n}
      data-overdue={counts?.overdue ? "" : undefined}
      data-bump={bump ? "" : undefined}
      aria-hidden
      className="pm-inbox-badge"
    >
      {label}
    </span>
  ) : null;
  return { badge, hint };
}

/* Collapse animates (sidebar.css): everything stays mounted, so icons hold
 * their place while labels fade and the width eases. */
export function Sidebar({
  collapsed = false,
  className,
  brandName,
  onToggleCollapsed,
  soft = false,
  updateVersion = null,
  userId = null,
  account,
}: SidebarProps) {
  const title = brandName?.trim() || APP_NAME;
  const pathname = usePathname();
  const inbox = useInboxBadge();
  const { openPalette } = useSearchPalette();

  return (
    <aside
      className={cn(
        "pm-sidebar text-sidebar-foreground flex h-full flex-col overflow-hidden",
        collapsed ? "pm-sidebar--collapsed w-[72px]" : "w-60",
        soft && "pm-sidebar--soft",
        className
      )}
    >
      <div className="pm-sidebar-header relative shrink-0">
        <EdgeLogo
          className="pm-sidebar-mark pm-sidebar-header__logo size-7"
          title={APP_NAME}
        />
        <span
          className="pm-sidebar-fade pm-sidebar-header__title font-heading truncate text-base font-bold tracking-tight"
          data-testid="sidebar-brand"
          title={APP_TAGLINE}
        >
          {title}
        </span>
        {onToggleCollapsed ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="pm-sidebar-collapse pm-sidebar-header__toggle"
                  onClick={onToggleCollapsed}
                  aria-label={
                    collapsed ? "Expand sidebar (Ctrl+[)" : "Collapse sidebar (Ctrl+[)"
                  }
                  aria-expanded={!collapsed}
                >
                  {collapsed ? (
                    <PanelLeft className="size-3.5" aria-hidden />
                  ) : (
                    <PanelLeftClose className="size-3.5" aria-hidden />
                  )}
                </button>
              }
            />
            <TooltipContent side="right" sideOffset={8}>
              {collapsed ? "Expand sidebar" : "Collapse sidebar"}
              <kbd className="text-muted-foreground ml-1.5 rounded-md border px-1 text-xs">
                Ctrl+[
              </kbd>
            </TooltipContent>
          </Tooltip>
        ) : null}
      </div>

      <nav
        className="flex flex-1 flex-col gap-0.5 overflow-x-hidden overflow-y-auto px-3 pb-3"
        aria-label="Main"
      >
        <button
          type="button"
          data-slot="header-search"
          onClick={openPalette}
          aria-label="Open command palette"
          aria-haspopup="dialog"
          className="pm-sidebar-search relative mb-2 flex h-10 shrink-0 items-center gap-3 overflow-hidden rounded-lg pr-3 pl-[15px] text-left text-sm whitespace-nowrap"
        >
          <Search className="size-[18px] shrink-0" aria-hidden />
          <span className="pm-sidebar-fade flex-1">Search or jump</span>
          <kbd className="pm-sidebar-fade font-sans text-xs">Ctrl K</kbd>
        </button>

        {WORKSPACE_NAV.map((item) => (
          <NavItem
            key={item.href}
            {...item}
            active={isNavActive(pathname, item.href)}
            collapsed={collapsed}
            {...(item.href === "/"
              ? {
                  badge: inbox.badge,
                  hint: inbox.hint,
                }
              : {})}
          />
        ))}

        <SidebarProjects userId={userId} />

        {/* Scale / Extend live on /settings cards — one hub link only. */}
        <div className="mt-auto flex flex-col pt-4">
          <NavItem
            href="/settings"
            label="Settings"
            icon={Settings}
            active={isNavActive(pathname, "/settings")}
            collapsed={collapsed}
            {...(updateVersion
              ? {
                  linkHref: "/settings/updates",
                  hint: `update ${updateVersion} available`,
                  badge: (
                    <span
                      className="pm-inbox-badge pm-update-dot"
                      data-testid="sidebar-update-dot"
                      aria-hidden
                    />
                  ),
                }
              : {})}
          />
        </div>
      </nav>

      {account}

      <div
        className="pm-sidebar-footer relative h-9 shrink-0 text-center text-xs"
        data-testid="sidebar-footer"
      >
        <div className="pm-sidebar-fade pm-sidebar-footer__layer flex items-center gap-1.5">
          <Link
            href="/changelog"
            className="tabular-nums underline-offset-2 hover:underline"
            data-testid="sidebar-version"
            title={`What's new in ${APP_NAME} · ${COMPANY_NAME}`}
          >
            Version {APP_VERSION}
          </Link>
        </div>
        <Link
          href="/changelog"
          className="pm-sidebar-fade-in pm-sidebar-footer__layer tabular-nums underline-offset-2 hover:underline"
          title={`What's new · ${APP_NAME} v${APP_VERSION} · ${COMPANY_NAME}`}
        >
          v{APP_VERSION}
        </Link>
      </div>
    </aside>
  );
}
