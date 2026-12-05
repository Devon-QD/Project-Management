import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { reloadLiveSessionLists } from "@/lib/live/session-lists";
import { cn } from "@/lib/utils";
import { requireSession } from "@/modules/auth/actions";
import { getNeedsInputAction } from "@/modules/inbox/actions";
import { NeedsInputClient } from "@/modules/inbox/needs-input-client";
import { listInboxAction } from "@/modules/notifications/actions";
import { InboxClient } from "@/modules/notifications/inbox-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Tab = "needs-input" | "all";

const TABS: { key: Tab; label: string; href: string }[] = [
  { key: "needs-input", label: "Needs my input", href: "/inbox?tab=needs-input" },
  { key: "all", label: "All notifications", href: "/inbox" },
];

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  await requireSession();
  await reloadLiveSessionLists();
  const raw = (await searchParams).tab;
  const tab: Tab = (Array.isArray(raw) ? raw[0] : raw) === "needs-input" ? "needs-input" : "all";
  const [data, needs] = await Promise.all([listInboxAction(), getNeedsInputAction()]);
  const counts: Record<Tab, number> = { "needs-input": needs.summary.total, all: data.unread };

  return (
    <PageShell>
      <PageHeader
        title="Inbox"
        description={`${needs.summary.total} need${needs.summary.total === 1 ? "s" : ""} your input · ${data.unread} unread notification(s)`}
      />
      <nav aria-label="Inbox views" className="bg-surface inline-flex w-fit rounded-full p-0.5">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={t.href}
            scroll={false}
            prefetch={false}
            aria-current={tab === t.key ? "page" : undefined}
            data-testid={`inbox-tab-${t.key}`}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition-colors",
              tab === t.key
                ? "bg-elevated text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {t.label}
            <span
              className={cn(
                "inline-flex min-w-5 justify-center rounded-full px-1.5 text-xs tabular-nums",
                counts[t.key]
                  ? t.key === "needs-input" && needs.summary.overdue
                    ? "bg-status-blocked text-white"
                    : "bg-primary text-primary-foreground"
                  : "text-muted-foreground"
              )}
            >
              {counts[t.key]}
            </span>
          </Link>
        ))}
      </nav>
      {tab === "needs-input" ? (
        <NeedsInputClient initial={needs} />
      ) : (
        <InboxClient initial={data.items} initialUnread={data.unread} />
      )}
    </PageShell>
  );
}
