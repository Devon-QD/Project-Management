import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import { lookAhead, projectCalendar } from "@/modules/field/calendar";
import { getProject } from "@/modules/projects/store";

type Props = { params: Promise<{ id: string }> };

export default async function FieldCalendarPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "schedule.view");
  const { id } = await params;
  if (!getProject(id)) notFound();
  const events = projectCalendar(id);
  const ahead = lookAhead(id);

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Calendar & look-ahead"
        description="Task dates, daily logs, and 3-week look-ahead."
      />
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">3-week look-ahead</h2>
        <ul className="divide-y rounded-md border text-sm">
          {ahead.length === 0 ? (
            <li className="text-muted-foreground p-3">Nothing due in 21 days.</li>
          ) : (
            ahead.map((e) => (
              <li key={e.id} className="flex justify-between p-3">
                <span>{e.title}</span>
                <span className="text-muted-foreground">
                  {e.date} · {e.status}
                </span>
              </li>
            ))
          )}
        </ul>
      </section>
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Calendar</h2>
        <ul className="divide-y rounded-md border text-sm">
          {events.map((e) => (
            <li key={e.id} className="flex justify-between p-3">
              <span>{e.title}</span>
              <span className="text-muted-foreground text-xs">
                {e.date} · {e.kind}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
