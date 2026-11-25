import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { scaleBundleAction } from "@/modules/scale/actions";
import { ScaleClient } from "@/modules/scale/scale-client";

export default async function ScaleSettingsPage() {
  const session = await requireSession();
  await requirePermission(session, "projects.view");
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
