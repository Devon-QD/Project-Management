import { notFound } from "next/navigation";

import { projectKpis, sCurvePoints } from "@/lib/dashboard/kpis";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { getProject } from "@/modules/projects/store";
import { listTasks } from "@/modules/tasks/store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectDashboardPage({ params }: Props) {
  const session = await requireSession();
  await requirePermission(session, "projects.view");
  const { id } = await params;
  const project = getProject(id);
  if (!project) notFound();
  const tasks = listTasks(id);
  const kpis = projectKpis(tasks);
  const curve = sCurvePoints(tasks);

  return (
    <div className="flex flex-col gap-6 p-6">
      <h2 className="text-lg font-semibold">Project dashboard</h2>
      <div className="grid gap-4 sm:grid-cols-4">
        <Kpi label="% complete" value={`${kpis.pctComplete}%`} />
        <Kpi label="Health" value={kpis.health} />
        <Kpi label="In progress" value={String(kpis.inProgressCount)} />
        <Kpi label="Blocked" value={String(kpis.blockedCount)} />
      </div>

      <section>
        <h3 className="mb-3 text-sm font-semibold">S-curve (planned vs actual)</h3>
        <div className="flex h-40 items-end gap-1 rounded-md border p-3">
          {curve.length === 0 ? (
            <p className="text-muted-foreground text-sm">No schedule data yet.</p>
          ) : (
            curve.map((pt) => (
              <div key={pt.date} className="flex flex-1 flex-col items-center gap-1">
                <div className="flex w-full flex-1 items-end gap-0.5">
                  <div
                    className="bg-muted-foreground/30 w-1/2 rounded-t"
                    style={{ height: `${pt.planned}%` }}
                    title={`Planned ${pt.planned}%`}
                  />
                  <div
                    className="bg-primary w-1/2 rounded-t"
                    style={{ height: `${pt.actual}%` }}
                    title={`Actual ${pt.actual}%`}
                  />
                </div>
                <span className="text-muted-foreground text-[9px]">
                  {pt.date.slice(5)}
                </span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border p-4">
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="font-heading text-2xl font-bold capitalize">{value}</div>
    </div>
  );
}
