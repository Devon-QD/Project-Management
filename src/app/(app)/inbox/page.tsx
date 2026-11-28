import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { reloadLiveSessionLists } from "@/lib/live/session-lists";
import { requireSession } from "@/modules/auth/actions";
import { listInboxAction } from "@/modules/notifications/actions";
import { InboxClient } from "@/modules/notifications/inbox-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export default async function InboxPage() {
  await requireSession();
  await reloadLiveSessionLists();
  const data = await listInboxAction();

  return (
    <PageShell>
      <PageHeader
        title="Inbox"
        description={`${data.unread} unread notification(s)`}
      />
      <InboxClient initial={data.items} initialUnread={data.unread} />
    </PageShell>
  );
}
