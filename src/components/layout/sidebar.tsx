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
import { EdgeLogoTile } from "@/components/brand/edge-logo";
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

export function Sidebar({
  collapsed = false,
  className,
  brandName,
  onToggleCollapsed,
}: SidebarProps) {
  const title = brandName?.trim() || APP_NAME;
  const pathname = usePathname();

  function linkClass(active: boolean) {
    return cn(
      /* No left accent rail — wash + text only (coord prefs). */
      "pm-sidebar-link flex items-center gap-3.5 rounded-none px-3.5 py-3 text-sm font-medium",
      active
        ? "bg-sidebar-accent text-sidebar-accent-foreground"
        : "text-sidebar-foreground/90 hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground",
      collapsed && "justify-center px-2"
    );
  }

  function NavItem({
    href,
    label,
    icon: Icon,
  }: {
    href: string;
    label: string;
    icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  }) {
    const active = isNavActive(pathname, href);
    const link = (
      <Link
        prefetch
        href={href}
        title={collapsed ? undefined : label}
        data-active={active ? "true" : undefined}
        className={linkClass(active)}
        aria-label={collapsed ? label : undefined}
      >
        <Icon className="pm-sidebar-link__icon size-5 shrink-0" aria-hidden />
        {!collapsed && <span>{label}</span>}
      </Link>
    );

    if (!collapsed) return link;

    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <span className="flex w-full justify-center">{link}</span>
          }
        />
        <TooltipContent side="right" sideOffset={8}>
          {label}
        </TooltipContent>
      </Tooltip>
    );
  }

  return (
    <aside
      className={cn(
        "pm-sidebar text-sidebar-foreground border-sidebar-border flex h-full flex-col rounded-none border",
        collapsed ? "pm-sidebar--collapsed w-[72px]" : "w-72",
        className
      )}
    >
      <div
        className={cn(
          "border-sidebar-border flex shrink-0 items-center gap-3 border-b px-5",
          collapsed
            ? "flex-col gap-2 px-2 py-3"
            : "h-16 border-b"
        )}
      >
        <EdgeLogoTile size="sm" className="pm-sidebar-mark" title={APP_NAME} />
        {!collapsed && (
          <span
            className="min-w-0 flex-1 truncate font-heading text-lg font-bold tracking-tight"
            data-testid="sidebar-brand"
            title={APP_TAGLINE}
          >
            {title}
          </span>
        )}
        {onToggleCollapsed ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="pm-sidebar-collapse"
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
              <kbd className="text-muted-foreground ml-1.5 rounded-sm border px-1 text-[10px]">
                Ctrl+[
              </kbd>
            </TooltipContent>
          </Tooltip>
        ) : null}
      </div>

      <nav
        className={cn(
          "flex flex-1 flex-col gap-1.5 overflow-y-auto px-3 py-4",
          collapsed && "px-2"
        )}
        aria-label="Main"
      >
        {!collapsed ? (
          <p className="pm-sidebar-section-label mb-1 px-3.5 text-[10px] font-semibold uppercase">
            Workspace
          </p>
        ) : null}

        {WORKSPACE_NAV.map((item) => (
          <NavItem key={item.href} {...item} />
        ))}

        {/* Scale / Extend live on /settings cards — one hub link only. */}
        <div
          className={cn(
            "mt-auto flex flex-col gap-1.5 pt-4",
            !collapsed && "border-sidebar-border border-t"
          )}
        >
          {!collapsed ? (
            <p className="pm-sidebar-section-label mt-3 mb-1 px-3.5 text-[10px] font-semibold uppercase">
              System
            </p>
          ) : (
            <div className="border-sidebar-border mx-auto mb-1 h-px w-6 border-t" />
          )}
          <NavItem href="/settings" label="Settings" icon={Settings} />
        </div>
      </nav>

      <div
        className={cn(
          "pm-sidebar-footer border-sidebar-border text-sidebar-foreground/65 shrink-0 border-t px-4 py-3.5 text-center text-[11px] leading-relaxed",
          collapsed && "px-1"
        )}
        data-testid="sidebar-footer"
      >
        {collapsed ? (
          <span className="whitespace-nowrap tabular-nums" title={`${APP_NAME} v${APP_VERSION} · ${COMPANY_NAME}`}>
            v{APP_VERSION}
          </span>
        ) : (
          <>
            <a
              href={COMPANY_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-sidebar-foreground block underline-offset-2 hover:underline"
            >
              A product of {COMPANY_NAME}
            </a>
            <span className="block tabular-nums" data-testid="sidebar-version">
              {APP_NAME} v{APP_VERSION} · © {COPYRIGHT_YEAR}
            </span>
          </>
        )}
      </div>
    </aside>
  );
}
