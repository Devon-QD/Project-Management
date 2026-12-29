import Link from "next/link";

import { KpiTile } from "@/components/kpi-tile";
import { HomeTabs } from "@/components/home-tabs";
import { PageShell } from "@/components/page-shell";
import { PlanBar } from "@/components/plan-bar";
import { plannedTaskPct } from "@/lib/schedule/plan-tone";
import { buttonVariants } from "@/components/ui/button";
import { densePadClass, floatSurfaceClass } from "@/components/ui/card";
import { formatIsoDate, formatMoney } from "@/lib/format";
import { mentionsToPlain } from "@/lib/mentions/tokens";
import { tzDateIso } from "@/lib/schedule/progress";
import { cn } from "@/lib/utils";
import { reloadLiveSessionLists } from "@/lib/live/session-lists";
import { filterVisibleProjects } from "@/lib/permissions/project-acl";
import { requireSession } from "@/modules/auth/actions";
import { listProjects } from "@/modules/projects/store";
import { isAtRisk } from "@/modules/tasks/at-risk";
import { AtRiskBadge } from "@/modules/tasks/at-risk-badge";
import { FinishText } from "@/modules/tasks/due-badge";
import { parseDueFilter } from "@/modules/tasks/overdue";
import { NotificationOpenLink } from "@/modules/notifications/notification-open-link";
import { loadMyWork } from "@/modules/work/my-work";
import { statusLabel } from "@/lib/status-label";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { searchParams: Promise<{ due?: string; risk?: string }> };

const FILTERS = [
  { key: null, label: "Queue" },
  { key: "attention", label: "Needs attention" },
  { key: "due_soon", label: "Due soon" },
  { key: "overdue", label: "Overdue" },
  { key: "seriously_overdue", label: "Seriously overdue" },
] as const;

function hrefFor(due: string | null, risk: string | null = null) {
  const p = new URLSearchParams();
  if (due) p.set("due", due);
  if (risk) p.set("risk", risk);
  const q = p.toString();
  return q ? `/my-work?${q}` : "/my-work";
}

export default async function MyWorkPage({ searchParams }: Props) {
  const session = await requireSession();
  const sp = await searchParams;
  const filter = parseDueFilter(sp.due);
  const riskFilter = sp.risk === "at_risk" ? "at_risk" : null;
  const today = tzDateIso();
  await reloadLiveSessionLists();
  const projects = new Map(
    filterVisibleProjects(session, listProjects()).map((p) => [p.id, p])
  );
  const work = loadMyWork(
    {
      id: session.sub,
      full_name: session.full_name,
      role_name: session.role_name,
      role_names: session.role_names,
    },
    today,
    filter,
    riskFilter,
    session
  );

  return (
    <PageShell>
      <h1 className="text-xl font-semibold tracking-tight">My work</h1>
      <HomeTabs active="work" />
      <div
        className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
        data-testid="my-work-page"
        data-user-id={session.sub}
        data-user-name={session.full_name}
      >
        <Link href={hrefFor(null)} className="min-w-0">
          <KpiTile
            label="Open tasks"
            value={work.counts.openTasks}
            testId="my-work-kpi-open"
          />
        </Link>
        <Link href={hrefFor("overdue")} className="min-w-0">
          <KpiTile
            label="Overdue"
            value={work.counts.overdue}
            testId="my-work-kpi-overdue"
          />
        </Link>
        <Link href={hrefFor("due_soon")} className="min-w-0">
          <KpiTile
            label="Due soon"
            value={work.counts.dueSoon}
            testId="my-work-kpi-due-soon"
          />
        </Link>
        <Link href={hrefFor(null, "at_risk")} className="min-w-0">
          <KpiTile
            label="At risk"
            value={work.counts.atRisk}
            health={work.counts.atRisk > 0 ? "at_risk" : "on_track"}
            testId="my-work-kpi-at-risk"
          />
        </Link>
        <Link href="/procurement/approvals" className="min-w-0">
          <KpiTile
            label="Awaiting my approval"
            value={work.counts.awaitingApproval}
            testId="my-work-kpi-approvals"
          />
        </Link>
        <Link href="/inbox" className="min-w-0">
          <KpiTile
            label="Unread"
            value={work.counts.unread}
            testId="my-work-kpi-unread"
          />
        </Link>
      </div>

      {work.empty ? (
        <div
          className={cn(floatSurfaceClass, densePadClass)}
          data-testid="my-work-empty"
        >
          <p className="text-sm font-medium">Nothing assigned to you</p>
          <p className="text-muted-foreground mt-1 text-sm">
            When a task, purchase request, approval, punch item, or notification
            is yours, it will show up here. Projects, procurement, and admin
            pages are unchanged.
          </p>
        </div>
      ) : (
        <>
          <section className="space-y-2" data-testid="my-work-tasks">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">Tasks</h2>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {FILTERS.map((f) => (
                  <Link
                    key={f.label}
                    href={hrefFor(f.key)}
                    aria-current={filter === f.key && !riskFilter ? "page" : undefined}
                    className={buttonVariants({
                      variant: filter === f.key && !riskFilter ? "default" : "outline",
                      size: "sm",
                    })}
                  >
                    {f.label}
                  </Link>
                ))}
                <Link
                  href={hrefFor(null, "at_risk")}
                  aria-current={riskFilter ? "page" : undefined}
                  className={buttonVariants({
                    variant: riskFilter ? "default" : "outline",
                    size: "sm",
                  })}
                >
                  At risk
                </Link>
              </div>
            </div>
            <ul className="bg-card divide-y rounded-xl border">
              {work.tasks.length === 0 ? (
                <li className="text-muted-foreground p-4 text-sm">
                  {filter ? "No tasks match this filter." : "No open tasks assigned to you."}
                </li>
              ) : (
                work.tasks.slice(0, 80).map(({ task: t, due, bic }) => (
                  <li
                    key={t.id}
                    data-testid="my-work-task"
                    data-due-state={due.state}
                    data-at-risk={isAtRisk(t) ? "1" : undefined}
                    data-assignee={t.assignee_id ?? ""}
                    data-ball-in-court={bic.id ?? ""}
                    className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm"
                  >
                    <div className="min-w-0 flex-1 basis-64">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/projects/${t.project_id}/tasks?task=${t.id}`}
                          className="font-medium hover:underline"
                        >
                          {t.title}
                        </Link>
                        {isAtRisk(t) ? <AtRiskBadge compact /> : null}
                      </div>
                      <div className="text-muted-foreground text-xs">
                        {projects.get(t.project_id)?.name ?? t.project_id} · {statusLabel(t.status)} · ball in court:{" "}
                        <span className="text-foreground">
                          {bic.id === session.sub ? "You" : (bic.name ?? "Unassigned")}
                        </span>
                      </div>
                    </div>
                    <span className="w-44">
                      <PlanBar value={t.progress} planned={plannedTaskPct(t, today)} label={`Progress of ${t.title}`} />
                    </span>
                    <span className="w-28 text-right tabular-nums">
                      <FinishText due={due} end={t.end_date} />
                    </span>
                  </li>
                ))
              )}
            </ul>
          </section>

          {work.prs.length > 0 || work.approvals.length > 0 ? (
            <section className="space-y-2" data-testid="my-work-procurement">
              <h2 className="text-base font-semibold">Procurement</h2>
              <ul className="bg-card divide-y rounded-xl border">
                {work.prs.map((pr) => (
                  <li key={pr.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                    <div className="min-w-0">
                      <Link
                        href="/procurement/requests"
                        className="font-medium hover:underline"
                      >
                        {pr.title}
                      </Link>
                      <div className="text-muted-foreground text-xs">
                        {projects.get(pr.project_id)?.name ?? pr.project_id} · PR ·{" "}
                        {statusLabel(pr.status)}
                      </div>
                    </div>
                  </li>
                ))}
                {work.approvals.map(({ approval, po }) => (
                  <li
                    key={approval.id}
                    className="flex items-center justify-between gap-3 p-3 text-sm"
                  >
                    <div className="min-w-0">
                      <Link
                        href="/procurement/approvals"
                        className="font-medium hover:underline"
                      >
                        {po?.number ?? "Purchase order"} awaiting your approval
                      </Link>
                      <div className="text-muted-foreground text-xs">
                        {po
                          ? (projects.get(po.project_id)?.name ?? po.project_id)
                          : "Procurement"}{" "}
                        · {approval.assignee_role} · {formatMoney(approval.amount_base)}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {work.punch.length > 0 ||
          work.inspections.length > 0 ||
          work.rfis.length > 0 ||
          work.submittals.length > 0 ||
          work.dailyLogs.length > 0 ? (
            <section className="space-y-2" data-testid="my-work-field">
              <h2 className="text-base font-semibold">Field</h2>
              <ul className="bg-card divide-y rounded-xl border">
                {work.rfis.map((r) => (
                  <li key={r.id} className="p-3 text-sm" data-testid="my-work-rfi">
                    <Link
                      href={`/projects/${r.project_id}/control?tab=rfis#rfi-${r.id}`}
                      className="font-medium hover:underline"
                    >
                      {r.number} {r.subject}
                    </Link>
                    <div className="text-muted-foreground text-xs">
                      {projects.get(r.project_id)?.name ?? r.project_id} · RFI ·
                      ball in court: You
                      {r.due_date ? ` · due ${formatIsoDate(r.due_date)}` : ""}
                    </div>
                  </li>
                ))}
                {work.submittals.map((s) => (
                  <li
                    key={s.id}
                    className="p-3 text-sm"
                    data-testid="my-work-submittal"
                  >
                    <Link
                      href={`/projects/${s.project_id}/control?tab=submittals`}
                      className="font-medium hover:underline"
                    >
                      {s.number} {s.title}
                    </Link>
                    <div className="text-muted-foreground text-xs">
                      {projects.get(s.project_id)?.name ?? s.project_id} ·
                      submittal · ball in court: You
                      {s.due_date ? ` · due ${formatIsoDate(s.due_date)}` : ""}
                    </div>
                  </li>
                ))}
                {work.punch.map((p) => (
                  <li key={p.id} className="p-3 text-sm">
                    <Link
                      href={`/projects/${p.project_id}/control?tab=punch`}
                      className="font-medium hover:underline"
                    >
                      {p.title}
                    </Link>
                    <div className="text-muted-foreground text-xs">
                      {projects.get(p.project_id)?.name ?? p.project_id} · punch ·{" "}
                      {statusLabel(p.status)}
                      {p.location ? ` · ${p.location}` : ""}
                    </div>
                  </li>
                ))}
                {work.inspections.map((i) => (
                  <li key={i.id} className="p-3 text-sm">
                    <Link
                      href={`/projects/${i.project_id}/control?tab=inspections`}
                      className="font-medium hover:underline"
                    >
                      {i.title}
                    </Link>
                    <div className="text-muted-foreground text-xs">
                      {projects.get(i.project_id)?.name ?? i.project_id} · inspection ·{" "}
                      {i.result}
                    </div>
                  </li>
                ))}
                {work.dailyLogs.map((log) => (
                  <li key={log.id} className="p-3 text-sm">
                    <Link
                      href={`/projects/${log.project_id}/field/daily-logs`}
                      className="font-medium hover:underline"
                    >
                      Daily log {formatIsoDate(log.log_date)}
                    </Link>
                    <div className="text-muted-foreground text-xs">
                      {projects.get(log.project_id)?.name ?? log.project_id} ·{" "}
                      {log.weather}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {work.notifications.length > 0 ? (
            <section className="space-y-2" data-testid="my-work-notifications">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold">Notifications</h2>
                <Link href="/inbox" className="text-muted-foreground text-xs underline">
                  Inbox
                </Link>
              </div>
              <ul className="bg-card divide-y rounded-xl border">
                {work.notifications.slice(0, 8).map((n) => (
                  <li
                    key={n.id}
                    className="p-3 text-sm"
                    data-testid="my-work-notification"
                    data-read={n.read_at ? "1" : "0"}
                  >
                    <NotificationOpenLink
                      id={n.id}
                      href={n.href || "/inbox"}
                      event_key={n.event_key}
                      project_id={n.project_id}
                      entity_type={n.entity_type}
                      entity_id={n.entity_id}
                      parent_id={n.parent_id}
                      readAt={n.read_at}
                      testId="my-work-notification-open"
                    >
                      {n.title}
                    </NotificationOpenLink>
                    {n.body ? (
                      <div className="text-muted-foreground line-clamp-2 text-xs">
                        {mentionsToPlain(n.body)}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </PageShell>
  );
}
