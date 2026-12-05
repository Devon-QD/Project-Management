"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Briefcase,
  ClipboardList,
  GanttChart,
  Map,
  Package,
  PanelLeft,
  PanelLeftClose,
  Settings,
  Users,
} from "lucide-react";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { EdgeLogo } from "@/components/brand/edge-logo";
import {
  APP_NAME,
  APP_TAGLINE,
  APP_VERSION,
  COMPANY_NAME,
  COMPANY_URL,
  COPYRIGHT_YEAR,
} from "@/lib/constants";
import { cn } from "@/lib/utils";

import "./sidebar.css";

const WORKSPACE_NAV = [
  { href: "/projects", label: "Projects", icon: Briefcase },
  { href: "/roadmap", label: "Roadmap", icon: Map },
  { href: "/masters", label: "Masters", icon: GanttChart },
  { href: "/my-work", label: "My work", icon: ClipboardList },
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
};

function isNavActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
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
}: {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  active: boolean;
  collapsed: boolean;
}) {
  return (
    <Tooltip disabled={!collapsed}>
      <TooltipTrigger
        render={
          <span className="flex min-w-0">
            <Link
              prefetch
              href={href}
              title={collapsed ? undefined : label}
              data-active={active ? "true" : undefined}
              className={cn(
                /* No left accent rail — wash + text only (coord prefs). */
                "pm-sidebar-link flex min-w-0 flex-1 items-center gap-3.5 overflow-hidden rounded-md py-3 pr-3.5 pl-[13px] text-sm font-medium whitespace-nowrap",
                active
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "text-sidebar-foreground/90 hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground"
              )}
              aria-label={collapsed ? label : undefined}
            >
              <Icon className="pm-sidebar-link__icon size-5 shrink-0" aria-hidden />
              <span className="pm-sidebar-fade pm-sidebar-link__label">
                {label}
              </span>
            </Link>
          </span>
        }
      />
      <TooltipContent side="right" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

/* Collapse animates (sidebar.css): everything stays mounted, so icons hold
 * their place while labels fade and the width eases. */
export function Sidebar({
  collapsed = false,
  className,
  brandName,
  onToggleCollapsed,
  soft = false,
}: SidebarProps) {
  const title = brandName?.trim() || APP_NAME;
  const pathname = usePathname();

  return (
    <aside
      className={cn(
        "pm-sidebar text-sidebar-foreground border-sidebar-border flex h-full flex-col overflow-hidden rounded-xl border",
        collapsed ? "pm-sidebar--collapsed w-[72px]" : "w-72",
        soft && "pm-sidebar--soft",
        className
      )}
    >
      <div className="pm-sidebar-header border-sidebar-border relative shrink-0 border-b">
        <EdgeLogo
          className="pm-sidebar-mark pm-sidebar-header__logo size-7"
          title={APP_NAME}
        />
        <span
          className="pm-sidebar-fade pm-sidebar-header__title font-heading truncate text-lg font-bold tracking-tight"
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
              <kbd className="text-muted-foreground ml-1.5 rounded-md border px-1 text-[10px]">
                Ctrl+[
              </kbd>
            </TooltipContent>
          </Tooltip>
        ) : null}
      </div>

      <nav
        className="flex flex-1 flex-col gap-1.5 overflow-x-hidden overflow-y-auto px-3 py-4"
        aria-label="Main"
      >
        <div className="pm-sidebar-fade pm-sidebar-section">
          <p className="pm-sidebar-section-label px-3.5 pb-1 text-[10px] font-semibold whitespace-nowrap uppercase">
            Workspace
          </p>
        </div>

        {WORKSPACE_NAV.map((item) => (
          <NavItem
            key={item.href}
            {...item}
            active={isNavActive(pathname, item.href)}
            collapsed={collapsed}
          />
        ))}

        {/* Scale / Extend live on /settings cards — one hub link only. */}
        <div className="border-sidebar-border mt-auto flex flex-col gap-1.5 border-t pt-4">
          <div className="pm-sidebar-fade pm-sidebar-section">
            <p className="pm-sidebar-section-label px-3.5 pt-3 pb-1 text-[10px] font-semibold whitespace-nowrap uppercase">
              System
            </p>
          </div>
          <NavItem
            href="/settings"
            label="Settings"
            icon={Settings}
            active={isNavActive(pathname, "/settings")}
            collapsed={collapsed}
          />
        </div>
      </nav>

      <div
        className="pm-sidebar-footer border-sidebar-border text-sidebar-foreground/65 relative h-16 shrink-0 border-t text-center text-[11px] leading-relaxed"
        data-testid="sidebar-footer"
      >
        <div className="pm-sidebar-fade pm-sidebar-footer__layer">
          <a
            href={COMPANY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-sidebar-foreground block underline-offset-2 hover:underline"
          >
            A product of {COMPANY_NAME}
          </a>
          <Link
            href="/changelog"
            className="hover:text-sidebar-foreground block tabular-nums underline-offset-2 hover:underline"
            data-testid="sidebar-version"
            title="What's new"
          >
            {APP_NAME} v{APP_VERSION} · © {COPYRIGHT_YEAR}
          </Link>
        </div>
        <Link
          href="/changelog"
          className="pm-sidebar-fade-in pm-sidebar-footer__layer hover:text-sidebar-foreground tabular-nums underline-offset-2 hover:underline"
          title={`What's new · ${APP_NAME} v${APP_VERSION} · ${COMPANY_NAME}`}
        >
          v{APP_VERSION}
        </Link>
      </div>
    </aside>
  );
}
