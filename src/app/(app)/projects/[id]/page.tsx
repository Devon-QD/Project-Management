import Link from "next/link";
import { notFound } from "next/navigation";

import { PageShell } from "@/components/page-shell";
import { PlanBar } from "@/components/plan-bar";
import { buttonVariants } from "@/components/ui/button";
import { projectKpis, sCurvePoints } from "@/lib/dashboard/kpis";
import { baselineDatesFor } from "@/modules/schedule/baselines";
import { formatDayMonth, formatMoney } from "@/lib/format";
import { hasPermission } from "@/lib/permissions/check";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { canWriteProject } from "@/lib/permissions/project-acl";
import { outlookReason, projectOutlook } from "@/lib/schedule/outlook";
import {
  isoDay,
  overdueTasks,
  plannedPctAt,
  scheduleLeaves,
  tzDateIso,
} from "@/lib/schedule/progress";
import { cn } from "@/lib/utils";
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
import { listTasks } from "@/modules/tasks/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

const panel = "bg-card min-w-0 rounded-xl border p-5";
const HOLDING = 4;
const COMING = 5;

const TONE = {
  good: "text-foreground",
  slipping: "text-health-at-risk",
  late: "text-health-delayed",
  none: "text-muted-foreground",
} as const;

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
  const counts = dueCounts(tasks, today);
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
  const planned = tasks.length ? plannedPctAt(tasks, isoDay(today), baseline ?? undefined) : null;
  const outlook = projectOutlook(tasks, today, { done: kpis.pctComplete, planned });
  const leaves = scheduleLeaves(tasks);
  const waitingFor = new Map<string, number>();
  for (const t of leaves) {
    if (t.status === "done" || t.progress >= 100) continue;
    for (const d of t.dependencies ?? []) {
      waitingFor.set(d.depends_on_task_id, (waitingFor.get(d.depends_on_task_id) ?? 0) + 1);
    }
  }
  const overdue = overdueTasks(tasks, today)
    .map((t) => ({ task: t, due: (t.baseline_due || t.end_date)! }))
    .sort((a, b) => a.due.localeCompare(b.due));
  const coming = leaves
    .filter((t) => t.start_date && t.start_date >= today && t.status === "todo")
    .sort((a, b) => a.start_date!.localeCompare(b.start_date!))
    .slice(0, COMING);
  const canRecover =
    canWriteProject(session, id) &&
    hasPermission(session, "schedule.view", { projectId: id }) &&
    hasPermission(session, "tasks.edit", { projectId: id });
  const workforce = [...logs]
    .sort((a, b) => a.log_date.localeCompare(b.log_date))
    .slice(-14)
    .map((l) => ({ date: l.log_date, people: l.workforce }));

  return (
    <PageShell>
      <div className="flex flex-wrap items-end justify-between gap-4 pt-2" data-testid="project-outlook">
        <div className="min-w-0 max-w-3xl">
          <h2 className={cn("text-xl font-semibold tracking-tight sm:text-[1.75rem] sm:leading-9", TONE[outlook.tone])}>
            {outlook.headline}
          </h2>
          <p
            className="text-muted-foreground mt-1"
            data-testid="health-reasons"
            title={kpis.healthReasons.join("; ")}
          >
            {outlookReason({ ...kpis, planned })}
          </p>
        </div>
        {canRecover && (outlook.tone === "late" || outlook.tone === "slipping") ? (
          <Link href={`/projects/${id}/schedule?recover=1`} className={buttonVariants({ size: "sm" })}>
            See ways to recover
          </Link>
        ) : null}
      </div>

      <dl className="grid min-w-0 grid-cols-2 gap-x-6 gap-y-6 border-y py-5 lg:grid-cols-4 lg:gap-x-8">
        <div className="min-w-0">
          <dt className="text-muted-foreground text-sm">Work done</dt>
          <dd>
            <span
              className="mt-1 mb-2.5 block text-xl font-semibold tabular-nums"
              title={`Weighted by duration: ${kpis.pctCompleteExact.toFixed(1)}%`}
            >
              {kpis.pctComplete}%
            </span>
            <PlanBar value={kpis.pctComplete} planned={planned} label="Work done" showValue={false} />
            <span className="text-muted-foreground mt-2.5 block text-sm">
              {planned == null ? "" : `Plan says ${Math.round(planned)}%. `}
              {kpis.doneCount} of {kpis.taskCount} tasks done
            </span>
          </dd>
        </div>
        {money ? (
          <div className="min-w-0">
            <dt className="text-muted-foreground text-sm">Spent</dt>
            <dd>
              <Link href={`/projects/${id}/budget`} className="group block">
                <span className="mt-1 mb-2.5 block text-xl font-semibold tabular-nums group-hover:underline">
                  {formatMoney(money.actual, "TTD", { compact: true })}
                </span>
                {money.revised > 0 ? (
                  <PlanBar
                    value={(money.actual / money.revised) * 100}
                    planned={kpis.pctComplete}
                    plannedLabel="work done is"
                    overIsBad
                    label="Budget spent"
                    showValue={false}
                  />
                ) : null}
                <span className="text-muted-foreground mt-2.5 block text-sm">
                  {money.revised > 0
                    ? `${Math.round((money.actual / money.revised) * 100)}% of ${formatMoney(money.revised, "TTD", { compact: true })}`
                    : "No budget entered yet"}
                </span>
              </Link>
            </dd>
          </div>
        ) : null}
        <div className="min-w-0">
          <dt className="text-muted-foreground text-sm">Behind plan</dt>
          <dd>
            <Link href={`/projects/${id}/tasks?due=behind_plan`} className="group block">
              <span
                className={cn(
                  "mt-1 mb-1 block text-xl font-semibold tabular-nums group-hover:underline",
                  overdue.length > 0 && "text-health-delayed"
                )}
              >
                {overdue.length} task{overdue.length === 1 ? "" : "s"}
              </span>
              <span className="text-muted-foreground block text-sm">
                {[
                  counts.late ? `${counts.late} need a status update` : null,
                  counts.waiting ? `${counts.waiting} waiting on earlier tasks` : null,
                  `${counts.due_soon} due soon`,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </span>
            </Link>
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground text-sm">On site</dt>
          <dd>
            <span className="mt-1 mb-1 block text-xl font-semibold tabular-nums">
              {latestLog ? `${latestLog.workforce} ${latestLog.workforce === 1 ? "person" : "people"}` : "No diary yet"}
            </span>
            <span className="text-muted-foreground block text-sm">
              {latestLog ? (
                `${formatDayMonth(latestLog.log_date)}, ${latestLog.weather}${
                  latestLog.temperature_c != null ? `, ${latestLog.temperature_c}°C` : ""
                }`
              ) : (
                <Link href={`/projects/${id}/field/daily-logs`} className="hover:underline">
                  Fill in the site diary
                </Link>
              )}
            </span>
          </dd>
        </div>
      </dl>

      <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-5">
        <section className={panel}>
          <h2 className="mb-3 flex items-baseline justify-between text-base font-semibold">
            Progress against plan
            <Link href={`/projects/${id}/schedule`} className="text-primary dark:text-brand text-sm font-medium hover:underline">
              Open plan
            </Link>
          </h2>
          <ProgressCurve points={sCurvePoints(tasks, baseline)} today={today} />
        </section>
        <ContractHealthTile projectId={id} health={contractHealth(id)} />
        <section className={panel}>
          <h2 className="mb-3 text-base font-semibold">People on site</h2>
          <WorkforceBars days={workforce} />
        </section>
        </div>
        <div className="grid min-w-0 gap-5">
          <section className={panel} data-testid="holding-it-up">
            <h2 className="mb-2 text-base font-semibold">What is holding it up</h2>
            {overdue.length ? (
              <ul className="-mx-2 text-sm">
                {overdue.slice(0, HOLDING).map(({ task: t, due }) => {
                  const n = waitingFor.get(t.id) ?? 0;
                  return (
                    <li key={t.id}>
                      <Link
                        href={`/projects/${id}/tasks?task=${t.id}`}
                        prefetch={false}
                        className="hover:bg-muted block rounded-lg px-2 py-2"
                      >
                        <span className="font-medium">{t.title}</span>, {t.progress}% done
                        <span className="text-muted-foreground block">
                          {[
                            t.ball_in_court_name ?? t.assignee_name ?? "Nobody assigned",
                            `was due ${formatDayMonth(due)}`,
                            n ? `${n} task${n === 1 ? "" : "s"} waiting` : null,
                          ]
                            .filter(Boolean)
                            .join(", ")}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">Nothing is late.</p>
            )}
          </section>
          <section className={panel} data-testid="coming-up">
            <h2 className="mb-2 text-base font-semibold">Coming up</h2>
            {coming.length ? (
              <ul className="-mx-2 text-sm">
                {coming.map((t) => (
                  <li key={t.id}>
                    <Link
                      href={`/projects/${id}/tasks?task=${t.id}`}
                      prefetch={false}
                      className="hover:bg-muted flex gap-4 rounded-lg px-2 py-1.5"
                    >
                      <span className="text-muted-foreground w-24 shrink-0 whitespace-nowrap tabular-nums">{formatDayMonth(t.start_date)}</span>
                      <span className="min-w-0 truncate">{t.title}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">No tasks are due to start.</p>
            )}
          </section>
        </div>
      </div>

      <div className="grid min-w-0 items-start gap-5 lg:grid-cols-2">
        <section className={panel}>
          <h2 className="mb-2 text-base font-semibold">Details</h2>
          <p className="text-muted-foreground mb-3 text-sm">{description || "No description."}</p>
          <dl className="grid gap-2 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Target start</dt>
              <dd>{formatDayMonth(project.start_date)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Target finish</dt>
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
          <h2 className="mb-3 text-base font-semibold">Site map</h2>
          <SiteMap pin={resolveSitePin(project)} settingsHref={`/projects/${id}/settings`} />
        </section>
      </div>

      <section className={panel}>
        <h2 className="mb-3 flex items-baseline justify-between text-base font-semibold">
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
