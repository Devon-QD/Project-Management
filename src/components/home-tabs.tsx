import Link from "next/link";

import { cn } from "@/lib/utils";

const TABS = [
  { key: "home", label: "Today", href: "/" },
  { key: "work", label: "All my work", href: "/my-work" },
  { key: "waiting", label: "Waiting on you", href: "/inbox?tab=needs-input" },
  { key: "notifications", label: "Notifications", href: "/inbox" },
] as const;

export type HomeTab = (typeof TABS)[number]["key"];

/** Home, My work and Inbox read as one place (1.56.0). */
export function HomeTabs({
  active,
  counts = {},
}: {
  active: HomeTab;
  counts?: Partial<Record<HomeTab, number>>;
}) {
  return (
    <nav aria-label="Home" className="-mb-px flex gap-6 overflow-x-auto border-b text-sm">
      {TABS.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          prefetch={false}
          aria-current={active === t.key ? "page" : undefined}
          data-testid={
            t.key === "waiting" ? "inbox-tab-needs-input" : t.key === "notifications" ? "inbox-tab-all" : `home-tab-${t.key}`
          }
          className={cn(
            "border-b-2 py-2.5 whitespace-nowrap transition-colors",
            active === t.key
              ? "border-primary font-semibold"
              : "text-muted-foreground hover:text-foreground border-transparent"
          )}
        >
          {t.label}
          {counts[t.key] != null ? (
            <span className="text-muted-foreground ml-1.5 font-normal tabular-nums">{counts[t.key]}</span>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}
