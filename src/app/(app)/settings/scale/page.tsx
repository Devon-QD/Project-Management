import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { PageHeader } from "@/components/page-header";
import { requireSession } from "@/modules/auth/actions";
import { scaleBundleAction } from "@/modules/scale/actions";
import { ScaleClient } from "@/modules/scale/scale-client";

export default async function ScaleSettingsPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view", "/settings");
  const data = await scaleBundleAction();

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Scale & integrate"
        description="PWA, imports, calendar, accounting, custom reports, compliance, safety, payment apps, FX feed, API & webhooks."
      />
      <ScaleClient initial={data} role={session.role_name} />
    </div>
  );
}
