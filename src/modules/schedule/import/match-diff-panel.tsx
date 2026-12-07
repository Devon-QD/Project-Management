"use client";

import { useMemo, useState } from "react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  ScheduleDiffChange,
  ScheduleDiffKind,
  ScheduleImportDiff,
} from "@/modules/schedule/import/diff";
import {
  fieldValueLabel,
  isChangeSelectable,
  protectionLabel,
  selectionHasDestructive,
} from "@/modules/schedule/import/match-diff-types";

const KIND_ORDER: ScheduleDiffKind[] = [
  "added",
  "modified",
  "removed",
  "unchanged",
];

const KIND_CLASS: Record<ScheduleDiffKind, string> = {
  added: "border-health-on-track/40 bg-health-on-track/10 text-health-on-track",
  modified: "border-info/40 bg-info/10 text-info",
  removed: "border-destructive/40 bg-destructive/10 text-destructive",
  unchanged: "border-border bg-muted/40 text-muted-foreground",
};

const KIND_LABEL: Record<ScheduleDiffKind, string> = {
  added: "Added",
  modified: "Modified",
  removed: "Removed",
  unchanged: "Unchanged",
};

type Props = {
  diff: ScheduleImportDiff | null;
  status: "idle" | "loading" | "ready" | "error" | "pending";
  error?: string | null;
  acceptedIds: Set<string>;
  onAcceptedChange: (next: Set<string>) => void;
  confirmRemovals: boolean;
  onConfirmRemovalsChange: (v: boolean) => void;
  onRetry?: () => void;
  sideBySide?: boolean;
};

export function MatchDiffPanel({
  diff,
  status,
  error,
  acceptedIds,
  onAcceptedChange,
  confirmRemovals,
  onConfirmRemovalsChange,
  onRetry,
  sideBySide = true,
}: Props) {
  const [filter, setFilter] = useState<ScheduleDiffKind | "all" | "pending">(
    "pending"
  );
  const [removalDialog, setRemovalDialog] = useState(false);

  const actionable = useMemo(
    () => diff?.changes.filter(isChangeSelectable) ?? [],
    [diff]
  );

  const visible = useMemo(() => {
    if (!diff) return [];
    let rows = [...diff.changes];
    if (filter === "pending") {
      rows = rows.filter((c) => c.kind !== "unchanged");
    } else if (filter !== "all") {
      rows = rows.filter((c) => c.kind === filter);
    }
    rows.sort(
      (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)
    );
    return rows;
  }, [diff, filter]);

  const hasDestructivePending =
    diff != null && selectionHasDestructive(diff, acceptedIds);

  function toggle(id: string, checked: boolean) {
    const next = new Set(acceptedIds);
    if (checked) next.add(id);
    else next.delete(id);
    onAcceptedChange(next);
  }

  function acceptGroup(kind: ScheduleDiffKind) {
    if (!diff) return;
    const next = new Set(acceptedIds);
    for (const c of diff.changes) {
      // Tasks made in this app are removed only when ticked one by one (1.49.0).
      if (c.kind === kind && isChangeSelectable(c) && !c.appCreated) next.add(c.id);
    }
    onAcceptedChange(next);
  }

  function rejectGroup(kind: ScheduleDiffKind) {
    if (!diff) return;
    const next = new Set(acceptedIds);
    for (const c of diff.changes) {
      if (c.kind === kind) next.delete(c.id);
    }
    onAcceptedChange(next);
  }

  if (status === "loading") {
    return (
      <div
        className="space-y-2 border p-3"
        data-msp-match-diff-skeleton
        aria-busy="true"
      >
        <Skeleton className="h-4 w-48 rounded-md" />
        <Skeleton className="h-8 w-full rounded-md" />
        <Skeleton className="h-8 w-full rounded-md" />
        <Skeleton className="h-8 w-5/6 rounded-md" />
      </div>
    );
  }

  if (status === "error") {
    return (
      <ErrorState
        title="Couldn’t build compare"
        description={
          error ??
          "Match compare failed. You can still use full match import, or retry."
        }
        onRetry={onRetry}
        className="py-8"
      />
    );
  }

  if (status === "pending" || status === "idle") {
    return (
      <div
        className="border-border bg-muted/30 space-y-2 border border-dashed p-4 text-sm"
        data-msp-match-diff-pending
      >
        <h3 className="font-semibold">Selective compare</h3>
        <p className="text-muted-foreground text-xs">
          Choose match mode and open Preview to load added / modified / removed
          changes. Append and replace stay on the simple path.
        </p>
      </div>
    );
  }

  if (!diff || diff.changes.length === 0) {
    return (
      <EmptyState
        title="No differences"
        description="The file matches the live schedule for comparable fields."
        className="rounded-md py-10"
      />
    );
  }

  const s = diff.summary;

  return (
    <div className="space-y-3" data-msp-match-diff data-ready="true">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Compare & select changes</h3>
          <p className="text-muted-foreground text-xs">
            {s.added} added · {s.modified} modified · {s.removed} removed ·{" "}
            {s.unchanged} unchanged
            {s.protectedUpdates
              ? ` · ${s.protectedUpdates} protected updates`
              : ""}
            {s.removalsNeedingConfirm
              ? ` · ${s.removalsNeedingConfirm} removals need confirm`
              : ""}
          </p>
          <p className="text-muted-foreground text-xs" data-msp-diff-match-keys>
            {s.matchedById ?? 0} matched by task ID · {s.matchedByWbs ?? 0} by WBS ·{" "}
            {diff.progressFrom === "app"
              ? "progress kept from this app (the file's % complete is ignored)"
              : "progress taken from the file"}
          </p>
          {diff.idsKnown === false ? (
            <p className="text-xs text-amber-700 dark:text-amber-400" data-msp-diff-ids-unknown>
              None of this file&apos;s task IDs are in the project, so tasks were paired by WBS. Check renamed
              tasks before applying. If the programme was rebuilt in a new file, Replace may suit better.
            </p>
          ) : null}
          {s.appCreatedKept ? (
            <p className="text-muted-foreground text-xs" data-msp-diff-app-kept>
              {s.appCreatedKept} task{s.appCreatedKept === 1 ? "" : "s"} made in this app {s.appCreatedKept === 1 ? "is" : "are"}{" "}
              not in the file. {s.appCreatedKept === 1 ? "It stays" : "They stay"} unless you tick{" "}
              {s.appCreatedKept === 1 ? "it" : "them"}.
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 rounded-md text-xs"
            data-msp-diff-accept-all
            onClick={() =>
              onAcceptedChange(
                new Set(
                  actionable
                    // Tasks made in this app stay unless ticked one by one (1.49.0).
                    .filter((c) => !(c.kind === "removed" && c.appCreated))
                    .map((c) => c.id)
                )
              )
            }
          >
            Accept all
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 rounded-md text-xs"
            data-msp-diff-reject-all
            onClick={() => onAcceptedChange(new Set())}
          >
            Reject all
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1 text-xs" data-msp-diff-filters>
        {(
          [
            ["pending", "Changes"],
            ["added", "Added"],
            ["modified", "Modified"],
            ["removed", "Removed"],
            ["unchanged", "Unchanged"],
            ["all", "All"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`border px-2 py-1 ${
              filter === key
                ? "border-primary bg-primary/10 font-medium"
                : "border-border text-muted-foreground"
            }`}
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        {(["added", "modified", "removed"] as const).map((kind) => (
          <span key={kind} className="inline-flex items-center gap-1">
            <button
              type="button"
              className="text-primary underline-offset-2 hover:underline"
              onClick={() => acceptGroup(kind)}
            >
              Accept {KIND_LABEL[kind].toLowerCase()}
            </button>
            <span className="text-muted-foreground">/</span>
            <button
              type="button"
              className="text-muted-foreground underline-offset-2 hover:underline"
              onClick={() => rejectGroup(kind)}
            >
              reject
            </button>
          </span>
        ))}
      </div>

      {visible.length === 0 ? (
        <EmptyState
          title="Nothing in this filter"
          description="Try another filter or accept/reject group."
          className="rounded-md py-8"
        />
      ) : (
        <div className="max-h-64 overflow-auto border" data-msp-diff-list>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-muted sticky top-0 border-b">
                <th className="w-8 p-1">
                  <span className="sr-only">Accept</span>
                </th>
                <th className="p-1">Change</th>
                <th className="p-1">WBS</th>
                <th className="p-1">Task</th>
                <th className="p-1">
                  {sideBySide ? "Current → File" : "Fields"}
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <DiffRow
                  key={row.id}
                  row={row}
                  accepted={acceptedIds.has(row.id)}
                  sideBySide={sideBySide}
                  onToggle={toggle}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {hasDestructivePending ? (
        <div
          className="border-destructive/40 space-y-2 border p-3"
          data-msp-diff-removals
        >
          <p className="text-destructive text-xs font-semibold">
            Selected removals soft-delete live tasks. Confirm before apply.
          </p>
          <label className="flex items-start gap-2 text-xs">
            <input
              type="checkbox"
              className="accent-primary mt-0.5 size-4"
              checked={confirmRemovals}
              data-msp-diff-confirm-removals
              onChange={(e) => {
                if (e.target.checked) setRemovalDialog(true);
                else onConfirmRemovalsChange(false);
              }}
            />
            I understand selected removals will be soft-deleted from this
            project.
          </label>
        </div>
      ) : null}

      <ConfirmDialog
        open={removalDialog}
        onOpenChange={(open) => {
          setRemovalDialog(open);
        }}
        title="Confirm task removals"
        description="Accepted removals soft-delete matching live tasks (except locked / contract / time-bar). Undo last import only covers the previous import batch."
        confirmLabel="Confirm removals"
        destructive
        onConfirm={() => {
          onConfirmRemovalsChange(true);
          setRemovalDialog(false);
        }}
      />
    </div>
  );
}

function DiffRow({
  row,
  accepted,
  sideBySide,
  onToggle,
}: {
  row: ScheduleDiffChange;
  accepted: boolean;
  sideBySide: boolean;
  onToggle: (id: string, checked: boolean) => void;
}) {
  const disabled = !isChangeSelectable(row);
  return (
    <tr
      className="border-b align-top"
      data-diff-kind={row.kind}
      data-diff-id={row.id}
      data-protected={
        row.skipScheduleUpdate || row.blockRemoval ? "true" : undefined
      }
    >
      <td className="p-1">
        <input
          type="checkbox"
          className="accent-primary size-4"
          checked={accepted}
          disabled={disabled}
          aria-label={`Accept ${row.name}`}
          onChange={(e) => onToggle(row.id, e.target.checked)}
        />
      </td>
      <td className="p-1">
        <span
          className={`inline-block border px-1.5 py-0.5 text-[10px] font-medium tracking-wide uppercase ${KIND_CLASS[row.kind]}`}
        >
          {KIND_LABEL[row.kind]}
        </span>
        {row.kind === "removed" ? (
          <span className="text-destructive ml-1 text-[10px] font-medium">
            removal
          </span>
        ) : null}
        {row.skipScheduleUpdate || row.blockRemoval ? (
          <span className="text-health-at-risk ml-1 text-[10px]">
            protected
          </span>
        ) : null}
      </td>
      <td className="p-1 tabular-nums">{row.wbs || "—"}</td>
      <td className="p-1">
        <div>{row.name}</div>
        {row.protection.length ? (
          <p className="text-muted-foreground mt-0.5 text-[10px]">
            {row.protection.map(protectionLabel).join(" · ")}
          </p>
        ) : null}
        {row.matchKey ? (
          <p className="text-muted-foreground text-[10px]">
            matched by {row.matchKey === "import_uid" ? "task ID" : "WBS"}
          </p>
        ) : null}
        {row.checkSame ? (
          <p className="text-[10px] text-amber-700 dark:text-amber-400" data-diff-check-same>
            Paired by WBS and renamed: check it is the same task before ticking.
          </p>
        ) : null}
        {row.appCreated ? (
          <p className="text-muted-foreground text-[10px]" data-diff-app-created>
            Made in this app: kept unless you tick it.
          </p>
        ) : null}
      </td>
      <td className="p-1">
        {row.kind === "unchanged" ? (
          <span className="text-muted-foreground">—</span>
        ) : row.fields.length === 0 ? (
          <span className="text-muted-foreground">
            {row.kind === "added"
              ? "New task from file"
              : row.kind === "removed"
                ? "Not in file"
                : "—"}
          </span>
        ) : (
          <ul className="space-y-0.5">
            {row.fields.map((f) => (
              <li key={f.field} className="font-mono">
                <span className="text-muted-foreground">{f.field}:</span>{" "}
                {sideBySide ? (
                  <>
                    <span className="text-destructive/80">
                      {fieldValueLabel(f.before)}
                    </span>
                    {" → "}
                    <span className="text-health-on-track">
                      {fieldValueLabel(f.after)}
                    </span>
                  </>
                ) : (
                  <span>
                    {fieldValueLabel(f.before)} → {fieldValueLabel(f.after)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </td>
    </tr>
  );
}
