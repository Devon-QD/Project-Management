import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";

import { projectKpis, sCurvePoints } from "@/lib/dashboard/kpis";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import { listDailyLogs } from "@/modules/field/daily-logs";
import { listPhotos } from "@/modules/field/photos";
import { getProject } from "@/modules/projects/store";
import { listTasks } from "@/modules/tasks/store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectDashboardPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view");
  const { id } = await params;
  const project = getProject(id);
  if (!project) notFound();
  const tasks = listTasks(id);
  const kpis = projectKpis(tasks);
  const curve = sCurvePoints(tasks);
  const logs = listDailyLogs(id);
  const photos = listPhotos(id);
  const workforce = logs[0]?.workforce ?? 0;

  return (
    <div className="flex flex-col gap-6 p-6">
      <h2 className="text-lg font-semibold">Project dashboard</h2>
      <div className="grid gap-4 sm:grid-cols-4">
        <Kpi label="% complete" value={`${kpis.pctComplete}%`} />
        <Kpi label="Health" value={kpis.health} />
        <Kpi label="Workforce (latest)" value={String(workforce)} />
        <Kpi label="Blocked" value={String(kpis.blockedCount)} />
      </div>

      <section>
        <h3 className="mb-3 text-sm font-semibold">Workforce (recent logs)</h3>
        <div className="flex h-32 items-end gap-1 rounded-md border p-3">
          {logs.length === 0 ? (
            <p className="text-muted-foreground text-sm">No logs yet.</p>
          ) : (
            [...logs].reverse().slice(-14).map((l) => (
              <div key={l.id} className="flex flex-1 flex-col items-center gap-1">
                <div
                  className="bg-primary w-full max-w-[18px] rounded-t"
                  style={{
                    height: `${Math.min(100, (l.workforce / 30) * 100)}%`,
                  }}
                  title={`${l.log_date}: ${l.workforce}`}
                />
                <span className="text-muted-foreground text-[9px]">
                  {l.log_date.slice(5)}
                </span>
              </div>
            ))
          )}
        </div>
      </section>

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
                  />
                  <div
                    className="bg-primary w-1/2 rounded-t"
                    style={{ height: `${pt.actual}%` }}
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

      <section className="grid gap-4 lg:grid-cols-2">
        <div>
          <h3 className="mb-3 text-sm font-semibold">Photos</h3>
          <div className="grid grid-cols-2 gap-2">
            {photos.slice(0, 4).map((p) => (
              <div key={p.id} className="rounded-md border p-2 text-xs">
                <div className="bg-muted mb-1 flex h-16 items-center justify-center rounded">
                  Photo
                </div>
                {p.caption}
              </div>
            ))}
            {photos.length === 0 ? (
              <p className="text-muted-foreground text-sm">No photos yet.</p>
            ) : null}
          </div>
        </div>
        <div>
          <h3 className="mb-3 text-sm font-semibold">Map</h3>
          <div className="bg-muted/40 flex h-40 flex-col items-center justify-center rounded-md border text-sm">
            <p className="font-medium">Chaguaramas · T&T</p>
            <p className="text-muted-foreground text-xs">
              10.683°N, 61.633°W (site pin stub)
            </p>
            {photos[0]?.lat != null ? (
              <p className="text-muted-foreground mt-2 text-xs">
                Latest photo GPS: {photos[0].lat}, {photos[0].lng}
              </p>
            ) : null}
          </div>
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
