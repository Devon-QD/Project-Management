import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { requireSession } from "@/modules/auth/actions";
import {
  listAnnouncementsAction,
  sendProcurementDigestAction,
} from "@/modules/announcements/actions";
import { AnnouncementsClient } from "@/modules/announcements/announcements-client";

export default async function AnnouncementsPage() {
  const session = await requireSession();
  const items = await listAnnouncementsAction();

  return (
    <PageShell>
      <PageHeader
        title="Announcements"
        description="Org-wide notices, digests and in-record alerts."
      />
      <AnnouncementsClient
        initial={items}
        canManage={session.role_name === "Admin"}
        sendDigest={sendProcurementDigestAction}
      />
    </PageShell>
  );
}
