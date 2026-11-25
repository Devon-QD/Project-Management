"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Briefcase,
  ClipboardList,
  HardHat,
  LayoutDashboard,
  Package,
  Settings,
  Users,
} from "lucide-react";

import { APP_NAME } from "@/lib/constants";
import { cn } from "@/lib/utils";

import "./sidebar.css";

const WORKSPACE_NAV = [
  { href: "/", label: "Portfolio", icon: LayoutDashboard },
  { href: "/projects", label: "Projects", icon: Briefcase },
  { href: "/my-work", label: "My work", icon: ClipboardList },
  { href: "/procurement", label: "Procurement", icon: Package },
  { href: "/directory", label: "Directory", icon: Users },
] as const;

type SidebarProps = {
  collapsed?: boolean;
  className?: string;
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
}: SidebarProps) {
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
    return (
      <Link prefetch
        href={href}
        title={label}
        data-active={active ? "true" : undefined}
        className={linkClass(active)}
      >
        <Icon className="pm-sidebar-link__icon size-5 shrink-0" aria-hidden />
        {!collapsed && <span>{label}</span>}
      </Link>
    );
  }

  return (
    <aside
      className={cn(
        "pm-sidebar text-sidebar-foreground border-sidebar-border flex h-full flex-col rounded-none border",
        collapsed ? "w-[72px]" : "w-60",
        className
      )}
    >
      <div
        className={cn(
          "border-sidebar-border flex h-16 shrink-0 items-center gap-3 border-b px-5",
          collapsed && "justify-center px-2"
        )}
      >
        <div className="bg-sidebar-primary text-sidebar-primary-foreground flex size-9 shrink-0 items-center justify-center rounded-none">
          <HardHat className="size-5" aria-hidden />
        </div>
        {!collapsed && (
          <span className="font-heading text-lg font-bold tracking-tight">
            {APP_NAME}
          </span>
        )}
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

      <p
        className={cn(
          "border-sidebar-border text-sidebar-foreground/45 shrink-0 border-t px-5 py-4 text-[11px]",
          collapsed && "px-2 text-center"
        )}
      >
        {collapsed ? "6" : "Phase 6 complete"}
      </p>
    </aside>
  );
}
