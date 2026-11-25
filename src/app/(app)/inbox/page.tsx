import { PageHeader } from "@/components/page-header";
import { requireSession } from "@/modules/auth/actions";
import { listInboxAction } from "@/modules/notifications/actions";
import { InboxClient } from "@/modules/notifications/inbox-client";

export default async function InboxPage() {
  await requireSession();
  const data = await listInboxAction();

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Inbox"
        description={`${data.unread} unread notification(s)`}
      />
      <InboxClient initial={data.items} initialUnread={data.unread} />
    </div>
  );
}
