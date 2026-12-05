import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { formatDate, formatIsoDate } from "@/lib/format";
import { hasPermission } from "@/lib/permissions/check";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import { cn } from "@/lib/utils";
import { requireSession } from "@/modules/auth/actions";
import { defaultPeriod } from "@/modules/reports/build";
import { plainMentions } from "@/modules/mentions/plain";
import { ReportDocument } from "@/modules/reports/report-document";
import { ReportSchedulePanel } from "@/modules/reports/report-schedule-panel";
import { ReportTextEditor } from "@/modules/reports/report-text-editor";
import { ReportRunPending } from "@/modules/reports/report-run-pending";
import { resolveLiveReportRun } from "@/modules/reports/resolve-run";
import { ReportGenerateForm, ReportRunActions } from "@/modules/reports/report-toolbar";
import { projectTeamEmails } from "@/modules/reports/runner";
import { listRuns, listSchedules } from "@/modules/reports/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ run?: string }>;
};

export default async function ProjectReportsPage({ params, searchParams }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "reports.view");
  const { id } = await params;
  const { run: runParam } = await searchParams;
  const project = await requireProjectOrNotFound(id);

  // After generate, another cluster worker may still have stale report_runs in
  // RAM. Force SQL on miss so we do not enter ReportRunPending's refresh loop.
  const liveRun = runParam ? await resolveLiveReportRun(runParam) : null;

  const runs = listRuns(id);
  const requested =
    liveRun && liveRun.project_id === id
      ? liveRun
      : runParam
        ? runs.find((r) => r.id === runParam && r.project_id === id) ?? null
        : null;
  const selected = requested ?? (runParam ? null : runs.find((r) => r.data) ?? null);
  const canManage = hasPermission(session, "reports.manage");
  const schedule = listSchedules(id).find(
    (s) => s.kind === "project_report" || s.kind === "weekly_progress"
  );
  const period = defaultPeriod();

  return (
    <PageShell width="wide">
      <PageHeader
        title="Project report"
        description="Live snapshot of the project: FIDIC payments, IPC, variations, EOT, securities and claims, plus schedule, cost and procurement when those tables have data. Empty sections are omitted."
      />

      <Card dense>
        <ReportGenerateForm
          projectId={id}
          projectStart={project.start_date}
          defaultFrom={period.from}
          defaultTo={period.to}
        />
      </Card>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 space-y-3">
          {selected?.data ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-muted-foreground text-sm">
                  Snapshot generated {formatDate(selected.created_at, { withTime: true })} AST
                  {selected.regenerated_from ? " (regenerated)" : ""}
                </p>
                <ReportRunActions projectId={id} runId={selected.id} canRegenerate data={selected.data} />
              </div>
              <ReportDocument
                data={selected.data}
                mode="screen"
                meta={{
                  runId: selected.id,
                  narrative: plainMentions(selected.narrative),
                  notes: plainMentions(selected.notes),
                  textUpdatedAt: selected.text_updated_at ?? null,
                  textUpdatedBy: selected.text_updated_by ?? null,
                }}
                csvHref={(table) => `/api/reports/runs/${selected.id}/csv?table=${table}`}
                narrativeEditor={
                  <ReportTextEditor
                    key={selected.id}
                    runId={selected.id}
                    projectId={id}
                    initialNarrative={selected.narrative ?? ""}
                    initialNotes={selected.notes ?? ""}
                    updatedAt={selected.text_updated_at ?? null}
                    updatedBy={selected.text_updated_by ?? null}
                    canEdit={canManage}
                  />
                }
              />
            </>
          ) : selected ? (
            <Card dense>
              <CardHeader>
                <div>
                  <CardTitle>{selected.title}</CardTitle>
                  <CardDescription>
                    Legacy report from {formatDate(selected.created_at, { withTime: true })} AST. It
                    predates the full project report and is shown read-only in a sandbox. Generate a
                    new report for current figures.
                  </CardDescription>
                </div>
              </CardHeader>
              <iframe
                title="Legacy report"
                srcDoc={selected.html}
                sandbox=""
                referrerPolicy="no-referrer"
                className="h-96 w-full border bg-white"
              />
            </Card>
          ) : runParam ? (
            <Card dense>
              <ReportRunPending runId={runParam} />
            </Card>
          ) : (
            <Card dense>
              <p className="text-muted-foreground text-sm">
                No reports yet. Choose a period and select <strong>Generate report</strong>.
              </p>
            </Card>
          )}
        </div>

        <aside className="space-y-4">
          <Card dense>
            <CardHeader>
              <CardTitle>Saved reports</CardTitle>
            </CardHeader>
            {runs.length ? (
              <ul className="-mx-1 max-h-[28rem] overflow-y-auto text-sm">
                {runs.map((r) => (
                  <li key={r.id}>
                    <Link
                      href={`/projects/${id}/reports?run=${r.id}`}
                      className={cn(
                        "hover:bg-muted/60 block border-l-2 px-2 py-1.5",
                        r.id === (selected?.id ?? runParam)
                          ? "border-primary bg-muted/50 font-semibold"
                          : "border-transparent"
                      )}
                      aria-current={r.id === (selected?.id ?? runParam) ? "page" : undefined}
                    >
                      <span className="block">
                        {formatDate(r.created_at, { withTime: true })}
                      </span>
                      <span className="text-muted-foreground block text-xs">
                        {r.data && r.period_start
                          ? `${formatIsoDate(r.period_start)} – ${formatIsoDate(r.period_end)}${r.schedule_id ? " · weekly e-mail" : ""}`
                          : `Legacy · ${r.kind.replace(/_/g, " ")}`}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">None yet.</p>
            )}
          </Card>
          <Card dense>
            <CardHeader>
              <CardTitle>Weekly e-mail</CardTitle>
            </CardHeader>
            <ReportSchedulePanel
              projectId={id}
              enabled={Boolean(schedule?.enabled)}
              lastRunAt={schedule?.last_run_at ?? null}
              team={projectTeamEmails(id)}
              canManage={canManage}
            />
          </Card>
        </aside>
      </div>
    </PageShell>
  );
}
