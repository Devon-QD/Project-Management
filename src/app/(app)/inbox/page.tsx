import { HomeTabs } from "@/components/home-tabs";
import { PageShell } from "@/components/page-shell";
import { reloadLiveSessionLists } from "@/lib/live/session-lists";
import { requireSession } from "@/modules/auth/actions";
import { getNeedsInputAction } from "@/modules/inbox/actions";
import { NeedsInputClient } from "@/modules/inbox/needs-input-client";
import { listInboxAction } from "@/modules/notifications/actions";
import { InboxClient } from "@/modules/notifications/inbox-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Tab = "needs-input" | "all";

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

  return (
    <PageShell>
      <h1 className="text-xl font-semibold tracking-tight">
        {tab === "needs-input" ? "Waiting on you" : "Notifications"}
      </h1>
      <HomeTabs
        active={tab === "needs-input" ? "waiting" : "notifications"}
        counts={{ waiting: needs.summary.total, notifications: data.unread }}
      />
      {tab === "needs-input" ? (
        <NeedsInputClient initial={needs} />
      ) : (
        <InboxClient initial={data.items} initialUnread={data.unread} />
      )}
    </PageShell>
  );
}
