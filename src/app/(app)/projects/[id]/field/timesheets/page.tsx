import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { tzDateIso } from "@/lib/schedule/progress";
import { requireSession } from "@/modules/auth/actions";
import { FieldSiteNav } from "@/modules/field/field-site-nav";
import { timesheetWeekAction } from "@/modules/field/timesheet-actions";
import { TimesheetsClient } from "@/modules/field/timesheets-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ week?: string }>;
};

export default async function TimesheetsPage({ params, searchParams }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "field.view");
  const { id } = await params;
  const { week } = await searchParams;
  await requireProjectOrNotFound(id);
  const today = tzDateIso(new Date());
  const data = await timesheetWeekAction(id, week ?? today);

  return (
    <PageShell width="wide">
      <PageHeader
        title="Labour & plant timesheets"
        description="Hours by worker, crew and plant item each day — against tasks, with cost and approval."
      />
      <TimesheetsClient
        key={data.from}
        projectId={id}
        from={data.from}
        to={data.to}
        today={today}
        rows={data.rows}
        tasks={data.tasks}
        canCreate={data.canCreate}
        canApprove={data.canApprove}
        costCodes={data.costCodes}
        lastCostCode={data.lastCostCode}
      />
      <FieldSiteNav projectId={id} active="hours" />
    </PageShell>
  );
}
