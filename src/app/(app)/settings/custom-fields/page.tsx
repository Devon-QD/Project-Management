import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { tzDateIso } from "@/lib/schedule/progress";
import { requireSession } from "@/modules/auth/actions";
import { listFieldDefsAction } from "@/modules/custom-fields/actions";
import { FieldsAdmin } from "@/modules/custom-fields/fields-admin";

export default async function CustomFieldsPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "schedule.view", "/settings");
  const { defs, canManage } = await listFieldDefsAction();

  return (
    <PageShell>
      <PageHeader
        title="Custom fields"
        description="Your own task and project fields: typed in, or worked out by a formula, with optional coloured indicators."
      />
      <FieldsAdmin initialDefs={defs} canManage={canManage} today={tzDateIso()} />
    </PageShell>
  );
}
