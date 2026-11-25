import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import Link from "next/link";

import { HealthBadge } from "@/components/health-badge";
import { KpiTile } from "@/components/kpi-tile";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import {
  ProgressFill,
  healthTone,
  kpiHealthToKey,
} from "@/components/progress-fill";
import { Card } from "@/components/ui/card";
import { portfolioSummary } from "@/lib/dashboard/kpis";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import { listProjects } from "@/modules/projects/store";
import { listTasks } from "@/modules/tasks/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;

import {
  dataTableCompactClass,
  dataTableEmptyClass,
  dataTableHeadClass,
  dataTableRowClass,
  dataTableTdClass,
  dataTableThClass,
} from "@/components/data-table-styles";

export default async function PortfolioPage() {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view");
  const projects = listProjects();
  const tasksByProject = new Map(
    projects.map((p) => [p.id, listTasks(p.id)] as const)
  );
  const rows = portfolioSummary(projects, tasksByProject);
  const onTrack = rows.filter((r) => r.health === "green").length;
  const atRisk = rows.filter((r) => r.health !== "green").length;

  return (
    <PageShell>
      <PageHeader
        title="Portfolio"
        description="Schedule health across projects."
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <KpiTile label="Projects" value={rows.length} />
        <KpiTile label="On track" value={onTrack} health="on_track" />
        <KpiTile
          label="At risk"
          value={atRisk}
          health={atRisk > 0 ? "at_risk" : "on_track"}
        />
      </div>

      <Card dense interactive className="overflow-x-auto">
        <table className={dataTableCompactClass}>
          <thead className={dataTableHeadClass}>
            <tr>
              <th className={dataTableThClass}>Project</th>
              <th className={dataTableThClass}>% Complete</th>
              <th className={dataTableThClass}>Health</th>
              <th className={dataTableThClass}>Tasks</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={4} className={dataTableEmptyClass}>
                  No projects yet — create one from a template.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className={dataTableRowClass}>
                  <td className={dataTableTdClass}>
                    <Link href={`/projects/${r.id}`} className="hover:underline">
                      {r.code} · {r.name}
                    </Link>
                  </td>
                  <td className={dataTableTdClass}>
                    <ProgressFill
                      value={r.pctComplete}
                      tone={healthTone(r.health)}
                      layout="inline"
                      className="w-44"
                    />
                  </td>
                  <td className={dataTableTdClass}>
                    <HealthBadge health={kpiHealthToKey(r.health)} />
                  </td>
                  <td className={dataTableTdClass}>
                    {r.doneCount}/{r.taskCount}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </Card>
    </PageShell>
  );
}
