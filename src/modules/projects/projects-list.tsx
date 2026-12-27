"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/confirm-dialog";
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
import { ProgressFill, healthTone } from "@/components/progress-fill";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  matchesPortfolioFilter,
  togglePortfolioFilter,
  type PortfolioFilter,
} from "@/lib/dashboard/kpis";
import type { HealthKey } from "@/lib/design-tokens";
import { formatDateRange } from "@/lib/format";
import { cn } from "@/lib/utils";
import { deleteProjectsAction } from "@/modules/projects/actions";
import { ProjectsRowMenu } from "@/modules/projects/projects-row-menu";
import type { DueCounts } from "@/modules/tasks/overdue";
import { OverdueTile } from "@/modules/tasks/overdue-tile";
import type { CustomFieldDef } from "@/lib/formula/fields";
import type { WireValue } from "@/lib/formula/indicators";
import { fieldCellView } from "@/modules/custom-fields/display";
import { FieldCell } from "@/modules/custom-fields/indicator-icon";
import { StatusChip } from "@/components/status-chip";

export type ProjectsListRow = {
  id: string;
  code: string;
  name: string;
  status: string;
  health: HealthKey;
  overdueCount: number;
  pctComplete: number;
  pctCompleteExact: number;
  start_date: string | null;
  end_date: string | null;
  canDelete: boolean;
  /** Project field values (1.22), worked out on the server. */
  fields?: Record<string, WireValue>;
};

/** A project field shown as a portfolio column. */
export type ProjectsListField = CustomFieldDef;

const FILTER_STATUS: Record<PortfolioFilter, string> = {
  all: "all projects",
  on_track: "on-track projects",
  at_risk: "at-risk projects",
  overdue: "projects with overdue tasks",
};

function healthRag(health: HealthKey) {
  if (health === "on_track") return "green" as const;
  if (health === "at_risk") return "amber" as const;
  if (health === "no_data") return "na" as const;
  return "red" as const;
}

const checkboxClass =
  "border-input size-4 shrink-0 rounded-md border accent-primary";

export function ProjectsList({
  rows,
  due,
  fields = [],
  today = "",
}: {
  rows: ProjectsListRow[];
  due: DueCounts;
  /** Project-scope custom fields, as extra columns before the actions. */
  fields?: ProjectsListField[];
  today?: string;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const selectAllRef = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<PortfolioFilter | null>(null);

  const onTrack = rows.filter((r) => r.health === "on_track").length;
  const atRisk = rows.filter(
    (r) => r.health === "at_risk" || r.health === "delayed"
  ).length;
  const visible = rows.filter((r) =>
    matchesPortfolioFilter(
      { health: healthRag(r.health), overdueCount: r.overdueCount },
      filter
    )
  );
  const toggle = (key: PortfolioFilter) => {
    setFilter((cur) => togglePortfolioFilter(cur, key));
  };

  const deletableIds = useMemo(
    () => rows.filter((r) => r.canDelete).map((r) => r.id),
    [rows]
  );

  useEffect(() => {
    const allowed = new Set(deletableIds);
    setSelected((prev) => {
      const next = new Set([...prev].filter((id) => allowed.has(id)));
      if (next.size === prev.size) return prev;
      return next;
    });
  }, [deletableIds]);

  const selectedRows = rows.filter((r) => selected.has(r.id));
  const allSelected =
    deletableIds.length > 0 && deletableIds.every((id) => selected.has(id));
  const someSelected = selected.size > 0;

  useEffect(() => {
    const el = selectAllRef.current;
    if (!el) return;
    el.indeterminate = someSelected && !allSelected;
  }, [someSelected, allSelected]);

  const openProject = (id: string) => {
    router.push(`/projects/${id}`);
  };

  function toggleOne(id: string, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function toggleAll(checked: boolean) {
    setSelected(checked ? new Set(deletableIds) : new Set());
  }

  function onConfirmBulk() {
    const ids = [...selected];
    if (!ids.length) return;
    setError(null);
    startTransition(async () => {
      const result = await deleteProjectsAction(ids);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setConfirmOpen(false);
      setSelected(new Set());
      window.location.assign("/projects");
    });
  }

  const count = selectedRows.length;
  const confirmTitle =
    count === 1 ? "Delete project?" : `Delete ${count} projects?`;
  const confirmLabel = pending
    ? "Deleting…"
    : count === 1
      ? "Delete project"
      : `Delete ${count} projects`;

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
        {someSelected ? (
          <div
            className="border-border mb-2 flex items-center justify-between gap-3 border-b pb-2"
            data-testid="projects-bulk-bar"
            data-row-action
          >
            <p className="text-sm font-medium">{count} selected</p>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => {
                setError(null);
                setConfirmOpen(true);
              }}
              data-testid="bulk-delete-projects"
            >
              Delete selected
            </Button>
          </div>
        ) : null}
        <table className={dataTableCompactClass}>
          <thead className={dataTableHeadClass}>
            <tr>
              <th className={`${dataTableThClass} w-10 px-3`}>
                {deletableIds.length > 0 ? (
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    className={checkboxClass}
                    checked={allSelected}
                    onChange={(e) => toggleAll(e.target.checked)}
                    aria-label="Select all projects"
                    data-testid="projects-select-all"
                  />
                ) : (
                  <span className="sr-only">Select</span>
                )}
              </th>
              <th className={dataTableThClass}>Code</th>
              <th className={dataTableThClass}>Name</th>
              <th className={dataTableThClass}>% Complete</th>
              <th className={dataTableThClass}>Status</th>
              <th className={dataTableThClass}>Health</th>
              <th className={dataTableThClass}>Dates</th>
              {fields.map((f) => (
                <th
                  key={f.key}
                  className={dataTableThClass}
                  title={f.formula ? `${f.label} = ${f.formula}` : undefined}
                  data-testid={`projects-field-head-${f.key}`}
                >
                  {f.label}
                </th>
              ))}
              <th className={dataTableThClass}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td colSpan={8 + fields.length} className={dataTableEmptyClass}>
                  {rows.length === 0
                    ? "No projects yet. Use New project to start from a template or Custom / blank."
                    : "No projects match this filter."}
                </td>
              </tr>
            ) : (
              visible.map((p) => (
                <tr
                  key={p.id}
                  data-testid="projects-list-row"
                  data-project-id={p.id}
                  data-project-code={p.code}
                  className={cn(dataTableRowClass, "cursor-pointer")}
                  onClick={(e) => {
                    if (
                      (e.target as HTMLElement).closest(
                        "a,button,input,[data-row-action]"
                      )
                    )
                      return;
                    if (window.getSelection()?.toString()) return;
                    openProject(p.id);
                  }}
                >
                  <td
                    className={`${dataTableTdClass} w-10 px-3`}
                    data-row-action
                    onClick={(e) => e.stopPropagation()}
                  >
                    {p.canDelete ? (
                      <input
                        type="checkbox"
                        className={checkboxClass}
                        checked={selected.has(p.id)}
                        onChange={(e) => toggleOne(p.id, e.target.checked)}
                        aria-label={`Select ${p.code} ${p.name}`}
                        data-testid="projects-row-checkbox"
                      />
                    ) : (
                      <span className="sr-only">Cannot delete</span>
                    )}
                  </td>
                  <td className={`${dataTableTdClass} text-muted-foreground font-medium whitespace-nowrap tabular-nums`}>
                    {p.code}
                  </td>
                  <td className={dataTableTdClass}>
                    <Link
                      href={`/projects/${p.id}`}
                      className="font-medium underline-offset-2 hover:underline"
                    >
                      {p.name}
                    </Link>
                  </td>
                  <td
                    className={`${dataTableTdClass} min-w-[13rem] pr-6`}
                    data-testid="projects-row-progress-cell"
                  >
                    <span
                      title={`Duration-weighted: ${p.pctCompleteExact.toFixed(1)}%`}
                      className="inline-flex w-full max-w-[13rem]"
                      data-testid="projects-row-progress"
                    >
                      <ProgressFill
                        value={p.pctComplete}
                        tone={healthTone(p.health)}
                        layout="inline"
                        label={`${p.code} completion`}
                        className="w-full"
                      />
                    </span>
                  </td>
                  <td
                    className={`${dataTableTdClass} capitalize`}
                    data-testid="projects-row-status"
                  ><StatusChip status={p.status} /></td>
                  <td className={dataTableTdClass}>
                    <HealthBadge health={p.health} />
                  </td>
                  <td
                    className={`${dataTableTdClass} text-muted-foreground whitespace-nowrap`}
                    data-testid="projects-row-dates"
                    title={`${p.start_date ?? "—"} → ${p.end_date ?? "—"}`}
                  >
                    {formatDateRange(p.start_date, p.end_date)}
                  </td>
                  {fields.map((f) => (
                    <td key={f.key} className={`${dataTableTdClass} whitespace-nowrap`}>
                      <FieldCell
                        view={fieldCellView(f, p.fields?.[f.key], today)}
                        testId={`projects-field-${f.key}-${p.code}`}
                      />
                    </td>
                  ))}
                  <td
                    className={`${dataTableTdClass} text-right`}
                    data-row-action
                  >
                    <ProjectsRowMenu
                      projectId={p.id}
                      projectCode={p.code}
                      projectName={p.name}
                      canDelete={p.canDelete}
                    />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </Card>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={confirmTitle}
        description="Selected projects will be removed from the project list. This cannot be undone from the UI."
        confirmLabel={confirmLabel}
        destructive
        loading={pending}
        onConfirm={onConfirmBulk}
      >
        <ul
          className="max-h-40 overflow-auto text-sm"
          data-testid="bulk-delete-project-names"
        >
          {selectedRows.map((r) => (
            <li key={r.id}>
              {r.code} — {r.name}
            </li>
          ))}
        </ul>
      </ConfirmDialog>
      {error ? (
        <p className="text-destructive mt-2 text-xs" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}
