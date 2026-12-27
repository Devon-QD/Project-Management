import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { tzDateIso } from "@/lib/schedule/progress";
import { formatDateRange, formatDayMonth } from "@/lib/format";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import { FieldSiteNav } from "@/modules/field/field-site-nav";
import { lookAhead, projectCalendar } from "@/modules/field/calendar";
import { lookaheadWindow } from "@/modules/schedule/lookahead";
import { AtRiskBadge } from "@/modules/tasks/at-risk-badge";
import { statusLabel } from "@/lib/status-label";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function FieldCalendarPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "schedule.view");
  const { id } = await params;
  await requireProjectOrNotFound(id);
  const asOf = tzDateIso();
  const window = lookaheadWindow(asOf);
  const events = projectCalendar(id);
  const ahead = lookAhead(id, asOf);

  return (
    <PageShell>
      <PageHeader
        title="Next 3 weeks"
        description="Work coming up, then every dated task and diary."
      />
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">3-week look-ahead</h2>
        <p className="text-muted-foreground text-sm" data-testid="field-lookahead-window">
          {formatDateRange(window.from, window.to)}
        </p>
        <ul
          className="divide-y rounded-lg border text-sm"
          data-testid="field-lookahead"
        >
          {ahead.length === 0 ? (
            <li className="text-muted-foreground p-3">Nothing in the next 21 days.</li>
          ) : (
            ahead.map((e) => (
              <li
                key={e.id}
                className="flex justify-between gap-3 p-3"
                data-testid={`lookahead-task-${e.id}`}
                data-at-risk={e.at_risk ? "1" : undefined}
              >
                <span className="inline-flex flex-wrap items-center gap-2">
                  {e.title}
                  {e.at_risk ? <AtRiskBadge compact /> : null}
                </span>
                <span className="text-muted-foreground">
                  {formatDayMonth(e.date)} · {statusLabel(e.status)}
                </span>
              </li>
            ))
          )}
        </ul>
      </section>
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Calendar</h2>
        <ul className="divide-y rounded-lg border text-sm">
          {events.map((e) => (
            <li key={e.id} className="flex justify-between p-3">
              <span>{e.title}</span>
              <span className="text-muted-foreground text-xs">
                {formatDayMonth(e.date)} · {e.kind}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <FieldSiteNav projectId={id} active="calendar" />
    </PageShell>
  );
}
