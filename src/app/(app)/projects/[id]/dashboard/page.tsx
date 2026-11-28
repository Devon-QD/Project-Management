import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import { KpiTile } from "@/components/kpi-tile";
import { PageShell } from "@/components/page-shell";
import { projectKpis, sCurvePoints } from "@/lib/dashboard/kpis";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import { listDailyLogs } from "@/modules/field/daily-logs";
import { listPhotos } from "@/modules/field/photos";
import { SiteMap } from "@/modules/projects/site-map";
import { resolveSitePin } from "@/modules/projects/site-pin";
import { tzDateIso } from "@/lib/schedule/progress";
import { dueCounts } from "@/modules/tasks/overdue";
import { OverdueTile } from "@/modules/tasks/overdue-tile";
import { listTasks } from "@/modules/tasks/store";
import { contractHealth } from "@/modules/contracts/health";
import { ContractHealthTile } from "@/modules/contracts/contract-health-tile";
import { ensureContractLibrary } from "@/modules/contracts/library";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectDashboardPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view");
  const { id } = await params;
  const project = await requireProjectOrNotFound(id);
  const tasks = listTasks(id);
  const kpis = projectKpis(tasks);
  const curve = sCurvePoints(tasks);
  const logs = listDailyLogs(id);
  const photos = listPhotos(id);
  const workforce = logs[0]?.workforce ?? 0;
  ensureContractLibrary();
  const cHealth = contractHealth(id);

  return (
    <PageShell>
      <h2 className="text-lg font-semibold">Project dashboard</h2>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <KpiTile
          label="% complete"
          value={
            <span
              title={`Duration-weighted: ${kpis.pctCompleteExact.toFixed(1)}%`}
            >
              {`${kpis.pctComplete}%`}
            </span>
          }
        />
        <KpiTile
          label="Workforce (latest)"
          value={String(workforce)}
          comparison={
            logs[0] ? (
              <span className="text-muted-foreground text-xs">
                {logs[0].weather}
                {logs[0].temperature_c != null
                  ? ` · ${logs[0].temperature_c}°C`
                  : ""}
              </span>
            ) : null
          }
        />
        <KpiTile label="Blocked" value={String(kpis.blockedCount)} />
        <OverdueTile
          counts={dueCounts(tasks, tzDateIso())}
          href={`/projects/${id}/tasks?due=overdue`}
        />
        <ContractHealthTile projectId={id} health={cHealth} />
      </div>

      <section>
        <h3 className="mb-3 text-sm font-semibold">Workforce (site diary)</h3>
        <div className="flex h-32 items-end gap-1 rounded-none border p-3">
          {logs.length === 0 ? (
            <p className="text-muted-foreground text-sm">No logs yet.</p>
          ) : (
            [...logs]
              .reverse()
              .slice(-14)
              .map((l) => (
                <div
                  key={l.id}
                  className="flex flex-1 flex-col items-center gap-1"
                >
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
        <h3 className="mb-3 text-sm font-semibold">
          S-curve (planned vs actual, duration-weighted)
        </h3>
        <div className="flex h-40 items-end gap-1 rounded-none border p-3">
          {curve.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              No schedule data yet.
            </p>
          ) : (
            curve.map((pt) => (
              <div
                key={pt.date}
                className="flex flex-1 flex-col items-center gap-1"
              >
                <div className="flex w-full flex-1 items-end gap-0.5">
                  <div
                    className="bg-muted-foreground/30 w-1/2 rounded-t"
                    style={{ height: `${pt.planned}%` }}
                  />
                  <div
                    className="bg-primary w-1/2 rounded-t"
                    style={{ height: `${pt.actual ?? 0}%` }}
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
              <div key={p.id} className="rounded-none border p-2 text-xs">
                {p.file_id ? (
                  // eslint-disable-next-line @next/next/no-img-element -- auth-gated API image
                  <img
                    src={p.url}
                    alt={p.caption}
                    loading="lazy"
                    className="bg-muted mb-1 h-16 w-full object-cover"
                  />
                ) : (
                  <div className="bg-muted mb-1 flex h-16 items-center justify-center rounded">
                    Photo
                  </div>
                )}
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
          <SiteMap
            pin={resolveSitePin(project)}
            settingsHref={`/projects/${id}/settings`}
          />
          {photos[0]?.lat != null ? (
            <p className="text-muted-foreground mt-2 text-xs">
              Latest photo GPS: {photos[0].lat}, {photos[0].lng}
            </p>
          ) : null}
        </div>
      </section>
    </PageShell>
  );
}
