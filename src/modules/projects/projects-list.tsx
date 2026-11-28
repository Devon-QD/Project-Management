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
import { ProgressFill, healthTone } from "@/components/progress-fill";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { HealthKey } from "@/lib/design-tokens";
import { cn } from "@/lib/utils";
import { deleteProjectsAction } from "@/modules/projects/actions";
import { ProjectsRowMenu } from "@/modules/projects/projects-row-menu";

export type ProjectsListRow = {
  id: string;
  code: string;
  name: string;
  status: string;
  health: HealthKey;
  pctComplete: number;
  pctCompleteExact: number;
  start_date: string | null;
  end_date: string | null;
  canDelete: boolean;
};

const checkboxClass =
  "border-input size-4 shrink-0 rounded-none border accent-primary";

export function ProjectsList({ rows }: { rows: ProjectsListRow[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const selectAllRef = useRef<HTMLInputElement>(null);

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
              <th className={dataTableThClass}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8} className={dataTableEmptyClass}>
                  No projects yet. Use New project to start from a template or
                  Custom / blank.
                </td>
              </tr>
            ) : (
              rows.map((p) => (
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
                  <td className={`${dataTableTdClass} font-mono text-xs`}>
                    {p.code}
                  </td>
                  <td className={dataTableTdClass}>
                    <Link
                      href={`/projects/${p.id}`}
                      className="underline-offset-2 hover:underline"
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
                  >
                    {p.status.replace("_", " ")}
                  </td>
                  <td className={dataTableTdClass}>
                    <HealthBadge health={p.health} />
                  </td>
                  <td
                    className={`${dataTableTdClass} text-xs`}
                    data-testid="projects-row-dates"
                  >
                    {p.start_date ?? "—"} → {p.end_date ?? "—"}
                  </td>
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
        description="Selected projects will be removed from the portfolio and project list. This cannot be undone from the UI."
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
