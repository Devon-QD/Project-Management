import { Plus } from "lucide-react";
import Link from "next/link";

import { HomeTabs } from "@/components/home-tabs";
import { PageShell } from "@/components/page-shell";
import { PlanBar } from "@/components/plan-bar";
import { kpiHealthToKey } from "@/components/progress-fill";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { projectKpis } from "@/lib/dashboard/kpis";
import { HEALTH, type HealthKey } from "@/lib/design-tokens";
import { formatDate } from "@/lib/format";
import { homeHeadline } from "@/lib/home-headline";
import { reloadLiveSessionLists } from "@/lib/live/session-lists";
import { mentionsToPlain } from "@/lib/mentions/tokens";
import { hasPermission } from "@/lib/permissions/check";
import { filterVisibleProjects } from "@/lib/permissions/project-acl";
import { plannedTaskPct } from "@/lib/schedule/plan-tone";
import { isoDay, plannedPctAt, tzDateIso } from "@/lib/schedule/progress";
import { cn } from "@/lib/utils";
import { requireSession } from "@/modules/auth/actions";
import { getNeedsInputAction } from "@/modules/inbox/actions";
import { NeedsInputClient } from "@/modules/inbox/needs-input-client";
import { NotificationOpenLink } from "@/modules/notifications/notification-open-link";
import { isActivePortfolioProject } from "@/modules/projects/complete";
import { listProjects } from "@/modules/projects/store";
import { baselineDatesFor } from "@/modules/schedule/baselines";
import { FinishText } from "@/modules/tasks/due-badge";
import { listTasks } from "@/modules/tasks/store";
import { loadMyWork } from "@/modules/work/my-work";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const TASKS = 7;
const PROJECTS = 6;
const NEWS = 5;

const HEALTH_TEXT: Record<HealthKey, string> = {
  on_track: "text-health-on-track",
  at_risk: "text-health-at-risk",
  delayed: "text-health-delayed",
  no_data: "text-muted-foreground",
};

function Panel({
  title,
  link,
  children,
}: {
  title: string;
  link?: { href: string; label: string };
  children: React.ReactNode;
}) {
  return (
    <Card>
      <div className="flex items-baseline justify-between gap-3 px-5 pt-4 pb-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {link ? (
          <Link href={link.href} className="text-primary dark:text-brand text-sm font-medium hover:underline">
            {link.label}
          </Link>
        ) : null}
      </div>
      {children}
    </Card>
  );
}

/** Home (1.56.0): what waits on you, your work, your projects and the news. */
export default async function HomePage() {
  const session = await requireSession();
  await reloadLiveSessionLists();
  const today = tzDateIso();
  const needs = await getNeedsInputAction();
  const work = loadMyWork(
    {
      id: session.sub,
      full_name: session.full_name,
      role_name: session.role_name,
      role_names: session.role_names,
    },
    today,
    null,
    null,
    session
  );
  const visible = hasPermission(session, "projects.view")
    ? filterVisibleProjects(session, listProjects()).filter(isActivePortfolioProject)
    : [];
  const names = new Map(visible.map((p) => [p.id, p.name]));
  // The projects you have work on come first.
  const mine = new Set(work.tasks.map((t) => t.task.project_id));
  const projects = [...visible]
    .sort((a, b) => Number(mine.has(b.id)) - Number(mine.has(a.id)))
    .slice(0, PROJECTS)
    .map((p) => {
      const tasks = listTasks(p.id);
      const baseline = baselineDatesFor(tasks);
      const kpis = projectKpis(tasks, baseline, today);
      return {
        id: p.id,
        name: p.name,
        health: kpiHealthToKey(kpis.health),
        done: kpis.pctComplete,
        planned: tasks.length ? plannedPctAt(tasks, isoDay(today), baseline ?? undefined) : null,
      };
    });

  return (
    <PageShell className="max-w-[80rem]">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-muted-foreground text-sm">
            {new Intl.DateTimeFormat("en-GB", {
              weekday: "long",
              day: "numeric",
              month: "long",
              timeZone: "UTC",
            }).format(new Date(`${today}T00:00:00Z`))}
          </p>
          <h1 className="text-xl font-semibold tracking-tight sm:text-[1.75rem]" data-testid="home-headline">
            {homeHeadline(needs.summary.total, work.counts.overdue)}
          </h1>
        </div>
        {hasPermission(session, "projects.create") ? (
          <Link href="/projects/new" className={buttonVariants({ size: "sm" })}>
            <Plus className="size-3.5" aria-hidden />
            New project
          </Link>
        ) : null}
      </div>
      <HomeTabs
        active="home"
        counts={{
          work: work.counts.openTasks,
          waiting: needs.summary.total,
          notifications: work.counts.unread,
        }}
      />

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]">
        <div className="grid gap-5">
          <Panel
            title="Waiting on you"
            link={needs.summary.total > 5 ? { href: "/inbox?tab=needs-input", label: `See all ${needs.summary.total}` } : undefined}
          >
            <NeedsInputClient initial={needs} limit={5} />
          </Panel>
          <Panel
            title="Your work"
            link={{ href: "/my-work", label: work.tasks.length > TASKS ? `See all ${work.tasks.length}` : "See all" }}
          >
            {work.tasks.length ? (
              <ul className="px-2 pb-2" data-testid="home-work">
                {work.tasks.slice(0, TASKS).map(({ task: t, due }) => (
                  <li key={t.id}>
                    <Link
                      href={`/projects/${t.project_id}/tasks?task=${t.id}`}
                      prefetch={false}
                      className="hover:bg-muted flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg px-3 py-2.5 text-sm"
                    >
                      <span className="min-w-0 flex-1 basis-56">
                        <span className="font-medium">{t.title}</span>{" "}
                        <span className="text-muted-foreground">{names.get(t.project_id) ?? ""}</span>
                      </span>
                      <span className="w-44">
                        <PlanBar value={t.progress} planned={plannedTaskPct(t, today)} label={`Progress of ${t.title}`} />
                      </span>
                      <span className="w-28 text-right tabular-nums">
                        <FinishText due={due} end={t.end_date} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground px-5 pb-5 text-sm">
                No open tasks are assigned to you. Tasks you are given show here, latest first.
              </p>
            )}
          </Panel>
        </div>

        <div className="grid gap-5">
          {projects.length ? (
            <Panel title="Your projects" link={{ href: "/projects", label: "All projects" }}>
              <ul className="px-2 pb-1">
                {projects.map((p) => (
                  <li key={p.id}>
                    <Link href={`/projects/${p.id}`} prefetch={false} className="hover:bg-muted block rounded-lg px-3 py-2.5 text-sm">
                      <span className="mb-2 flex items-baseline justify-between gap-3">
                        <span className="min-w-0 truncate font-medium">{p.name}</span>
                        <span className={cn("shrink-0 font-medium", HEALTH_TEXT[p.health])}>{HEALTH[p.health].label}</span>
                      </span>
                      <PlanBar value={p.done} planned={p.planned} label={`Progress of ${p.name}`} showValue={false} />
                    </Link>
                  </li>
                ))}
              </ul>
              <p className="text-muted-foreground px-5 pb-4 text-xs">The upright mark is where the plan says today should be.</p>
            </Panel>
          ) : null}
          <Panel title="News for you" link={{ href: "/inbox", label: "All notifications" }}>
            {work.notifications.length ? (
              <ul className="space-y-3 px-5 pb-5 text-sm">
                {work.notifications.slice(0, NEWS).map((n) => (
                  <li key={n.id}>
                    <NotificationOpenLink
                      id={n.id}
                      href={n.href || "/inbox"}
                      event_key={n.event_key}
                      project_id={n.project_id}
                      entity_type={n.entity_type}
                      entity_id={n.entity_id}
                      parent_id={n.parent_id}
                      readAt={n.read_at}
                      testId="home-notification-open"
                    >
                      {n.title}
                    </NotificationOpenLink>
                    {n.body ? <p className="text-muted-foreground line-clamp-2">{mentionsToPlain(n.body)}</p> : null}
                    <p className="text-muted-foreground text-xs">{formatDate(n.created_at, { withTime: true })}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground px-5 pb-5 text-sm">Nothing new since you last looked.</p>
            )}
          </Panel>
        </div>
      </div>
    </PageShell>
  );
}
