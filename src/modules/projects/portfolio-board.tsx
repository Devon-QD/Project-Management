"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import {
  dataTableCompactClass,
  dataTableEmptyClass,
  dataTableHeadClass,
  dataTableRowClass,
  dataTableTdClass,
  dataTableThClass,
} from "@/components/data-table-styles";
import { HealthBadge } from "@/components/health-badge";
import { KpiTile } from "@/components/kpi-tile";
import {
  ProgressFill,
  healthTone,
  kpiHealthToKey,
} from "@/components/progress-fill";
import { Card } from "@/components/ui/card";
import {
  matchesPortfolioFilter,
  togglePortfolioFilter,
  type PortfolioFilter,
} from "@/lib/dashboard/kpis";
import { cn } from "@/lib/utils";
import type { HealthKeyRag } from "@/lib/schedule/progress";
import type { DueCounts } from "@/modules/tasks/overdue";
import { OverdueTile } from "@/modules/tasks/overdue-tile";

export type PortfolioBoardRow = {
  id: string;
  code: string;
  name: string;
  health: HealthKeyRag;
  pctComplete: number;
  pctCompleteExact: number;
  doneCount: number;
  taskCount: number;
  overdueCount: number;
};

const FILTER_STATUS: Record<PortfolioFilter, string> = {
  all: "all projects",
  on_track: "on-track projects",
  at_risk: "at-risk projects",
  overdue: "projects with overdue tasks",
};

export function PortfolioBoard({
  rows,
  due,
}: {
  rows: PortfolioBoardRow[];
  due: DueCounts;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<PortfolioFilter | null>(null);
  const onTrack = rows.filter((r) => r.health === "green").length;
  const atRisk = rows.filter(
    (r) => r.health === "amber" || r.health === "red"
  ).length;
  const visible = rows.filter((r) => matchesPortfolioFilter(r, filter));

  const toggle = (key: PortfolioFilter) => {
    setFilter((cur) => togglePortfolioFilter(cur, key));
  };

  const openProject = (id: string) => {
    router.push(`/projects/${id}`);
  };

  return (
    <>
      <div
        className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-4"
        data-testid="portfolio-kpis"
      >
        <KpiTile
          label="Projects"
          value={rows.length}
          testId="portfolio-filter-all"
          pressed={filter === "all"}
          onClick={() => toggle("all")}
          ariaLabel={`Projects: ${rows.length}. ${filter === "all" ? "Clear filter" : "Show all projects"}`}
        />
        <KpiTile
          label="On track"
          value={onTrack}
          health="on_track"
          testId="portfolio-filter-on-track"
          pressed={filter === "on_track"}
          onClick={() => toggle("on_track")}
          ariaLabel={`On track: ${onTrack}. ${filter === "on_track" ? "Clear filter" : "Filter on-track projects"}`}
        />
        <KpiTile
          label="At risk"
          value={atRisk}
          health={atRisk > 0 ? "at_risk" : "on_track"}
          testId="portfolio-filter-at-risk"
          pressed={filter === "at_risk"}
          onClick={() => toggle("at_risk")}
          ariaLabel={`At risk: ${atRisk}. ${filter === "at_risk" ? "Clear filter" : "Filter at-risk projects"}`}
        />
        <OverdueTile
          counts={due}
          testId="portfolio-filter-overdue"
          pressed={filter === "overdue"}
          onClick={() => toggle("overdue")}
        />
      </div>

      {filter ? (
        <p
          className="text-muted-foreground text-xs"
          data-testid="portfolio-filter-status"
        >
          Showing {FILTER_STATUS[filter]} · {visible.length} of {rows.length}.
          Click the card again to clear.
        </p>
      ) : null}

      <Card dense interactive className="overflow-x-auto">
        <table className={dataTableCompactClass}>
          <caption className="sr-only">
            {filter
              ? `Showing ${visible.length} of ${rows.length} projects`
              : `${rows.length} projects`}
          </caption>
          <thead className={dataTableHeadClass}>
            <tr>
              <th className={dataTableThClass}>Project</th>
              <th className={dataTableThClass}>% Complete</th>
              <th className={dataTableThClass}>Health</th>
              <th
                className={dataTableThClass}
                title="Leaf task count (done / total) — differs from duration-weighted % when long activities are in progress"
              >
                Leaf tasks
              </th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td colSpan={4} className={dataTableEmptyClass}>
                  {rows.length === 0
                    ? "No projects yet — start with New project."
                    : "No projects match this filter."}
                </td>
              </tr>
            ) : (
              visible.map((r) => (
                <tr
                  key={r.id}
                  data-testid="portfolio-project-row"
                  data-project-id={r.id}
                  className={cn(dataTableRowClass, "cursor-pointer")}
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest("a,button")) return;
                    if (window.getSelection()?.toString()) return;
                    openProject(r.id);
                  }}
                >
                  <td className={dataTableTdClass}>
                    <Link
                      href={`/projects/${r.id}`}
                      className="hover:underline"
                    >
                      {r.code} · {r.name}
                    </Link>
                  </td>
                  <td className={dataTableTdClass}>
                    <span
                      title={`Duration-weighted: ${r.pctCompleteExact.toFixed(1)}%`}
                      className="inline-flex"
                    >
                      <ProgressFill
                        value={r.pctComplete}
                        tone={healthTone(r.health)}
                        layout="inline"
                        label={`${r.code} completion`}
                        className="w-44"
                      />
                    </span>
                  </td>
                  <td className={dataTableTdClass}>
                    <HealthBadge health={kpiHealthToKey(r.health)} />
                  </td>
                  <td
                    className={dataTableTdClass}
                    title={`${r.doneCount} of ${r.taskCount} leaf tasks complete (unweighted count; bar is ${r.pctCompleteExact.toFixed(1)}% duration-weighted)`}
                  >
                    {r.doneCount}/{r.taskCount}
                    <span className="text-muted-foreground ml-1 text-[10px] font-semibold uppercase">
                      leaf
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </Card>
    </>
  );
}
