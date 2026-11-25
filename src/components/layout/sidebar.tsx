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

const NAV = [
  { href: "/", label: "Portfolio", icon: LayoutDashboard },
  { href: "/projects", label: "Projects", icon: Briefcase },
  { href: "/my-work", label: "My work", icon: ClipboardList },
  { href: "/procurement", label: "Procurement", icon: Package },
  { href: "/directory", label: "Directory", icon: Users },
  { href: "/settings/scale", label: "Scale", icon: Settings },
  { href: "/settings/extend", label: "Extend", icon: Settings },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

type SidebarProps = {
  collapsed?: boolean;
  className?: string;
};

export function Sidebar({ collapsed = false, className }: SidebarProps) {
  const pathname = usePathname();

  return (
    <aside
      className={cn(
        "bg-sidebar text-sidebar-foreground flex h-full flex-col",
        collapsed ? "w-[72px]" : "w-60",
        className
      )}
    >
      <div
        className={cn(
          "border-sidebar-border flex h-14 items-center gap-2 border-b px-4",
          collapsed && "justify-center px-2"
        )}
      >
        <div className="bg-sidebar-primary text-sidebar-primary-foreground flex size-9 items-center justify-center rounded-lg">
          <HardHat className="size-5" aria-hidden />
        </div>
        {!collapsed && (
          <span className="font-heading text-lg font-bold tracking-tight">
            {APP_NAME}
          </span>
        )}
      </div>

      <nav className="flex-1 space-y-1 p-2" aria-label="Main">
        {NAV.map(({ href, label, icon: Icon }) => {
          const active =
            href === "/" ? pathname === "/" : pathname.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              title={label}
              className={cn(
                "motion-safe flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium",
                active
                  ? "border-sidebar-primary bg-sidebar-accent text-sidebar-accent-foreground border-l-[3px]"
                  : "text-sidebar-foreground/90 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground border-l-[3px] border-transparent",
                collapsed && "justify-center px-2"
              )}
            >
              <Icon className="size-5 shrink-0" aria-hidden />
              {!collapsed && <span>{label}</span>}
            </Link>
          );
        })}
      </nav>

      <p
        className={cn(
          "border-sidebar-border text-sidebar-foreground/50 border-t p-3 text-[11px]",
          collapsed && "text-center"
        )}
      >
        {collapsed ? "6" : "Phase 6 complete"}
      </p>
    </aside>
  );
}
