"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  dataTableCompactClass,
  dataTableEmptyClass,
  dataTableHeadClass,
  dataTableRowClass,
  dataTableTdClass,
  dataTableThClass,
} from "@/components/data-table-styles";
import { PlanBar } from "@/components/plan-bar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  matchesPortfolioFilter,
  togglePortfolioFilter,
  type PortfolioFilter,
} from "@/lib/dashboard/kpis";
import { HEALTH, type HealthKey } from "@/lib/design-tokens";
import { formatDayMonth } from "@/lib/format";
import { cn } from "@/lib/utils";
import { deleteProjectsAction } from "@/modules/projects/actions";
import { ProjectsRowMenu } from "@/modules/projects/projects-row-menu";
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
  /** Where the plan says today should be, 0–100; null without tasks. */
  planned: number | null;
  /** "5 days late" beside the finish; empty = say the health instead. */
  finishNote: string;
  /** The main reason behind its health. */
  note: string;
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

const HEALTH_TEXT: Record<HealthKey, string> = {
  on_track: "text-health-on-track",
  at_risk: "text-health-at-risk",
  delayed: "text-health-delayed",
  no_data: "text-muted-foreground",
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
  fields = [],
  today = "",
}: {
  rows: ProjectsListRow[];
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
  // Trouble first; one plain list when every project is in the same group.
  const trouble = (r: ProjectsListRow) => r.health === "at_risk" || r.health === "delayed";
  const groups = [
    { title: "Need attention", rows: visible.filter(trouble) },
    { title: "Running to plan", rows: visible.filter((r) => r.health === "on_track") },
    { title: "Nothing planned yet", rows: visible.filter((r) => r.health === "no_data") },
  ].filter((g) => g.rows.length);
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
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter projects" data-testid="portfolio-kpis">
        {(
          [
            ["all", "portfolio-filter-all", "All", rows.length],
            ["on_track", "portfolio-filter-on-track", "On track", onTrack],
            ["at_risk", "portfolio-filter-at-risk", "At risk", atRisk],
            ["overdue", "portfolio-filter-overdue", "With overdue tasks", rows.filter((r) => r.overdueCount > 0).length],
          ] as const
        ).map(([key, testId, label, n]) => (
          <button
            key={key}
            type="button"
            data-testid={testId}
            data-active={filter === key ? "true" : undefined}
            aria-pressed={filter === key}
            onClick={() => toggle(key)}
            className={cn(
              "h-8 rounded-lg border px-3 text-sm transition-colors",
              filter === key ? "border-primary bg-primary/10 font-semibold" : "bg-card hover:bg-muted"
            )}
          >
            {label} <span className="tabular-nums">{n}</span>
          </button>
        ))}
      </div>

      {filter ? (
        <p
          className="text-muted-foreground text-xs"
          data-testid="portfolio-filter-status"
        >
          Showing {FILTER_STATUS[filter]} · {visible.length} of {rows.length}.
          Click it again to clear.
        </p>
      ) : null}

      <Card className="overflow-x-auto">
        {someSelected ? (
          <div
            className="border-border flex items-center justify-between gap-3 border-b px-4 py-2.5"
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
              <th className={`${dataTableThClass} w-10 px-3 max-md:pr-0`}>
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
              <th className={dataTableThClass}>Project</th>
              <th className={cn(dataTableThClass, "max-md:px-0")}>
                Progress<span className="max-md:sr-only"> against plan</span>
              </th>
              <th className={cn(dataTableThClass, "max-md:hidden")}>Finish</th>
              <th className={cn(dataTableThClass, "max-md:hidden")}>What to know</th>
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
                <td colSpan={6 + fields.length} className={dataTableEmptyClass}>
                  {rows.length === 0
                    ? "No projects yet. Use New project to start from a template or Custom / blank."
                    : "No projects match this filter."}
                </td>
              </tr>
            ) : (
              groups.map((g) => (
                <Fragment key={g.title}>
                {groups.length > 1 ? (
                  <tr className="border-border border-b">
                    <th
                      scope="rowgroup"
                      colSpan={6 + fields.length}
                      className="bg-muted/60 px-4 py-2 text-left text-sm font-semibold"
                    >
                      {g.title}{" "}
                      <span className="text-muted-foreground font-normal tabular-nums">{g.rows.length}</span>
                    </th>
                  </tr>
                ) : null}
                {g.rows.map((p) => (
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
                    className={`${dataTableTdClass} w-10 px-3 max-md:pr-0`}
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
                  <td className={dataTableTdClass}>
                    <Link
                      href={`/projects/${p.id}`}
                      className="font-medium underline-offset-2 hover:underline"
                    >
                      {p.name}
                    </Link>
                    <span className="text-muted-foreground flex items-center gap-2 text-xs">
                      {p.code}
                      <span
                        className={p.status === "active" ? "sr-only" : undefined}
                        data-testid="projects-row-status"
                      >
                        <StatusChip status={p.status} />
                      </span>
                    </span>
                    <span className={cn("mt-1 block text-xs md:hidden", HEALTH_TEXT[p.health])}>
                      {p.end_date ? `${formatDayMonth(p.end_date)}, ` : ""}
                      {p.finishNote || HEALTH[p.health].label}
                    </span>
                  </td>
                  <td
                    className={`${dataTableTdClass} min-w-[8.5rem] max-md:px-0 md:min-w-[13rem] md:pr-6`}
                    data-testid="projects-row-progress-cell"
                  >
                    <span className="flex max-w-[17rem]" data-testid="projects-row-progress">
                      <PlanBar value={p.pctComplete} planned={p.planned} label={`${p.code} completion`} />
                    </span>
                  </td>
                  <td
                    className={`${dataTableTdClass} whitespace-nowrap max-md:hidden`}
                    data-testid="projects-row-dates"
                    title={`${formatDayMonth(p.start_date)} → ${formatDayMonth(p.end_date)}`}
                  >
                    {p.end_date ? formatDayMonth(p.end_date) : "—"}
                    <span className={cn("block text-xs", HEALTH_TEXT[p.health])} data-health={p.health}>
                      {p.finishNote || HEALTH[p.health].label}
                    </span>
                  </td>
                  <td className={`${dataTableTdClass} max-w-[22rem] min-w-[12rem] max-md:hidden`}>{p.note}</td>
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
                ))}
                </Fragment>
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
