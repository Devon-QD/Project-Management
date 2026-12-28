import {
  Briefcase,
  ClipboardList,
  GanttChart,
  Inbox,
  Map,
  Megaphone,
  Package,
  ScrollText,
  Settings,
  User,
  Users,
  type LucideIcon,
} from "lucide-react";

/**
 * Left-nav href → icon. Mirrors WORKSPACE_NAV + Settings in sidebar.tsx.
 * Do not restyle the sidebar from here — header reuse only.
 */
export const LEFT_NAV_ICONS = [
  { href: "/projects", icon: Briefcase },
  { href: "/roadmap", icon: Map },
  { href: "/masters", icon: GanttChart },
  { href: "/my-work", icon: ClipboardList },
  { href: "/inbox", icon: Inbox },
  { href: "/procurement", icon: Package },
  { href: "/directory", icon: Users },
  { href: "/settings", icon: Settings },
] as const satisfies ReadonlyArray<{ href: string; icon: LucideIcon }>;

/**
 * AppShell pages that live in chrome (top bar / palette) rather than the rail.
 * Same header size/gap as left-nav pages.
 */
const CHROME_NAV_ICONS = [
  { href: "/portfolio", icon: Briefcase },
  { href: "/announcements", icon: Megaphone },
  { href: "/account", icon: User },
  { href: "/changelog", icon: ScrollText },
] as const satisfies ReadonlyArray<{ href: string; icon: LucideIcon }>;

/** Title row: icon scales with heading font; gap is fixed across pages. */
export const pageHeaderTitleClass =
  "font-heading text-foreground flex items-center gap-3 text-xl font-semibold tracking-tight sm:text-[1.75rem] sm:leading-9";

export const pageHeaderIconClass = "size-[1em] shrink-0";

export function isNavHrefActive(pathname: string, href: string): boolean {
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

function iconFromList(
  pathname: string,
  items: ReadonlyArray<{ href: string; icon: LucideIcon }>
): LucideIcon | null {
  const match = items.find((item) => isNavHrefActive(pathname, item.href));
  return match?.icon ?? null;
}

/** Icon the left nav would show as active for this path, else chrome fallback. */
export function navIconForPath(pathname: string): LucideIcon | null {
  return (
    iconFromList(pathname, LEFT_NAV_ICONS) ??
    iconFromList(pathname, CHROME_NAV_ICONS)
  );
}
