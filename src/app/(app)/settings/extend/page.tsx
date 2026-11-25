import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { extendBundleAction } from "@/modules/extend/actions";
import { ExtendClient } from "@/modules/extend/extend-client";

export default async function ExtendSettingsPage() {
  const session = await requireSession();
  await requirePermission(session, "projects.view");
  const data = await extendBundleAction();

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Extend"
        description="Portals, WhatsApp/SMS/Teams/Slack stubs, BI views, AI summaries, native-app decision."
      />
      <ExtendClient initial={data} role={session.role_name} />
    </div>
  );
}
