import Link from "next/link";
import { notFound } from "next/navigation";

import { KpiTile } from "@/components/kpi-tile";
import { PageShell } from "@/components/page-shell";
import { projectKpis, sCurvePoints } from "@/lib/dashboard/kpis";
import { baselineDatesFor } from "@/modules/schedule/baselines";
import { formatDayMonth, formatMoney } from "@/lib/format";
import { hasPermission } from "@/lib/permissions/check";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { tzDateIso } from "@/lib/schedule/progress";
import { requireSession } from "@/modules/auth/actions";
import { projectLedger } from "@/modules/budget/ledger";
import { ContractHealthTile } from "@/modules/contracts/contract-health-tile";
import { contractHealth } from "@/modules/contracts/health";
import { ensureContractLibrary } from "@/modules/contracts/library";
import { computeProjectFieldValues } from "@/modules/custom-fields/compute";
import { fieldCellView } from "@/modules/custom-fields/display";
import { FieldCell } from "@/modules/custom-fields/indicator-icon";
import { fieldDefsFor } from "@/modules/custom-fields/store";
import { listDailyLogs } from "@/modules/field/daily-logs";
import { listPhotos } from "@/modules/field/photos";
import { getProjectWorkspaceAction } from "@/modules/projects/actions";
import { ProgressCurve, WorkforceBars } from "@/modules/projects/dashboard-charts";
import { procurementEnabled } from "@/modules/projects/procurement-module";
import { SiteMap } from "@/modules/projects/site-map";
import { resolveSitePin } from "@/modules/projects/site-pin";
import { isBlankTemplateHintDescription } from "@/modules/projects/store";
import { dueCounts } from "@/modules/tasks/overdue";
import { OverdueTile } from "@/modules/tasks/overdue-tile";
import { listTasks } from "@/modules/tasks/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

const panel = "bg-card min-w-0 rounded-lg border p-4";

export default async function ProjectOverviewPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view");
  const { id } = await params;
  const data = await getProjectWorkspaceAction(id);
  if (!data) notFound();
  const { project, members } = data;
  const tasks = listTasks(id);
  const baseline = baselineDatesFor(tasks);
  const today = tzDateIso();
  const kpis = projectKpis(tasks, baseline);
  const logs = listDailyLogs(id);
  const photos = listPhotos(id);
  const latestLog = logs[0] ?? null;
  ensureContractLibrary();
  const money = hasPermission(session, "budget.view", { projectId: id })
    ? projectLedger(id).totals
    : null;
  // Every project field: typed-in values and formulas worked out now.
  const fieldDefs = fieldDefsFor("project");
  const fieldValues =
    computeProjectFieldValues([project], () => tasks, { defs: fieldDefs, today })[project.id] ?? {};
  // Blank-template picker hint was historically copied onto imports — hide it.
  const description = isBlankTemplateHintDescription(project.description)
    ? ""
    : project.description;
  const workforce = [...logs]
    .sort((a, b) => a.log_date.localeCompare(b.log_date))
    .slice(-14)
    .map((l) => ({ date: l.log_date, people: l.workforce }));

  return (
    <PageShell>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile
          label="Complete"
          value={
            <span title={`Weighted by duration: ${kpis.pctCompleteExact.toFixed(1)}%`}>
              {`${kpis.pctComplete}%`}
            </span>
          }
          comparison={`${kpis.doneCount} of ${kpis.taskCount} tasks done · ${kpis.inProgressCount} in progress`}
        />
        <OverdueTile
          counts={dueCounts(tasks, today)}
          href={`/projects/${id}/tasks?due=behind_plan`}
        />
        {money ? (
          <Link href={`/projects/${id}/budget`} className="block min-w-0">
            <KpiTile
              className="h-full"
              label="Spent of budget"
              health={
                money.revised > 0
                  ? money.actual > money.revised
                    ? "delayed"
                    : "on_track"
                  : undefined
              }
              value={money.revised > 0 ? `${Math.round((money.actual / money.revised) * 100)}%` : "—"}
              comparison={
                money.revised > 0
                  ? `${formatMoney(money.actual, "TTD", { compact: true })} of ${formatMoney(money.revised, "TTD", { compact: true })}`
                  : "No budget entered yet"
              }
            />
          </Link>
        ) : (
          <KpiTile label="Blocked" value={String(kpis.blockedCount)} />
        )}
        <ContractHealthTile projectId={id} health={contractHealth(id)} />
      </div>

      {kpis.healthReasons.length ? (
        <section className={panel} data-testid="health-reasons">
          <h2 className="mb-1 text-sm font-semibold">Why it has this rating</h2>
          <ul className="list-disc space-y-0.5 pl-5 text-sm">
            {kpis.healthReasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="grid min-w-0 gap-4 lg:grid-cols-3">
        <section className={`${panel} lg:col-span-2`}>
          <h2 className="mb-3 text-sm font-semibold">Progress (S-curve)</h2>
          <ProgressCurve points={sCurvePoints(tasks, baseline)} today={today} />
        </section>
        <section className={panel}>
          <h2 className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 text-sm font-semibold">
            People on site
            {latestLog ? (
              <span className="text-muted-foreground text-xs font-normal">
                {formatDayMonth(latestLog.log_date)} · {latestLog.weather}
                {latestLog.temperature_c != null ? ` · ${latestLog.temperature_c}°C` : ""}
              </span>
            ) : null}
          </h2>
          <WorkforceBars days={workforce} />
        </section>
      </div>

      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <section className={panel}>
          <h2 className="mb-2 text-sm font-semibold">Details</h2>
          <p className="text-muted-foreground mb-3 text-sm">{description || "No description."}</p>
          <dl className="grid gap-2 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Start</dt>
              <dd>{formatDayMonth(project.start_date)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">End</dt>
              <dd>{formatDayMonth(project.end_date)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Team</dt>
              <dd>
                <Link href={`/projects/${id}/team`} className="text-primary underline">
                  {members.length} {members.length === 1 ? "person" : "people"}
                </Link>
              </dd>
            </div>
            {procurementEnabled(project) ? (
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Procurement</dt>
                <dd>
                  <Link href={`/projects/${id}/procurement`} className="text-primary underline">
                    Open
                  </Link>
                </dd>
              </div>
            ) : null}
            {fieldDefs.map((f) => {
              const view = fieldCellView(f, fieldValues[f.key], today);
              return (
                <div key={f.id} className="flex justify-between gap-4" data-field-key={f.key}>
                  <dt className="text-muted-foreground" title={f.formula ? `${f.label} = ${f.formula}` : undefined}>
                    {f.label}
                  </dt>
                  <dd className="flex items-center gap-1.5">
                    {view.text || view.icon ? <FieldCell view={view} testId={`project-field-${f.key}`} /> : "—"}
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
        <section className={panel}>
          <h2 className="mb-3 text-sm font-semibold">Site map</h2>
          <SiteMap pin={resolveSitePin(project)} settingsHref={`/projects/${id}/settings`} />
        </section>
      </div>

      <section className={panel}>
        <h2 className="mb-3 flex items-baseline justify-between text-sm font-semibold">
          Latest photos
          <Link href={`/projects/${id}/field/photos`} className="text-primary text-xs font-normal underline">
            {photos.length ? "See all" : "Add photos"}
          </Link>
        </h2>
        {photos.length ? (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {photos.slice(0, 4).map((p) => (
              <li key={p.id} className="min-w-0 text-xs">
                {p.file_id ? (
                  // eslint-disable-next-line @next/next/no-img-element -- auth-gated API image
                  <img
                    src={p.url}
                    alt={p.caption}
                    loading="lazy"
                    className="bg-muted mb-1 aspect-4/3 w-full rounded-md object-cover"
                  />
                ) : (
                  <div className="bg-muted mb-1 aspect-4/3 w-full rounded-md" />
                )}
                <span className="line-clamp-2">{p.caption}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">No photos yet.</p>
        )}
      </section>
    </PageShell>
  );
}
