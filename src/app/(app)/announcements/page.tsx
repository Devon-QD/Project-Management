import { PageHeader } from "@/components/page-header";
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
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Announcements"
        description="Org-wide notices, digests and in-record alerts."
      />
      <AnnouncementsClient
        initial={items}
        canManage={session.role_name === "Admin"}
        sendDigest={sendProcurementDigestAction}
      />
    </div>
  );
}
