"use client";

import { useMemo, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  setTaskDependenciesAction,
  shiftSuccessorsAction,
  type SuccessorShiftPreview,
} from "@/modules/tasks/actions";
import {
  DEPENDENCY_LABEL,
  DEPENDENCY_TYPES,
  formatLink,
  waitingOn,
  wouldCreateCycle,
} from "@/modules/tasks/dependencies";
import type { DependencyType, Task, TaskDependency } from "@/modules/tasks/store";

const fieldClass = "border-input bg-background h-8 rounded-md border px-2 text-sm";

/** "Waiting on: X (FS, must finish first)" — empty when nothing holds the task. */
export function WaitingOnText({
  task,
  tasks,
  today,
  className,
}: {
  task: Task;
  tasks: Task[];
  today: string;
  className?: string;
}) {
  const waits = useMemo(() => {
    if (task.status !== "todo" && task.status !== "blocked") return [];
    return waitingOn(task, new Map(tasks.map((t) => [t.id, t])), today, "in_progress");
  }, [task, tasks, today]);
  if (!waits.length) return null;
  return (
    <span className={cn("text-health-at-risk text-xs font-semibold", className)}>
      Waiting on: {waits.map((w) => `${w.task.title} (${w.type})`).join(", ")}
    </span>
  );
}

/** Preview + confirm moving successors after a predecessor slipped. */
export function SuccessorShiftPrompt({
  taskId,
  shifts,
  defaultReason = "",
  onDone,
}: {
  taskId: string;
  shifts: SuccessorShiftPreview[];
  defaultReason?: string;
  onDone: (moved: Task[]) => void;
}) {
  const [reason, setReason] = useState(defaultReason);
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const movable = shifts.filter((s) => !s.locked);
  return (
    <div className="border-health-at-risk bg-health-at-risk/5 grid gap-2 border p-3 text-xs" role="region" aria-label="Shift successors">
      <p className="font-semibold">
        {movable.length} successor{movable.length === 1 ? "" : "s"} now start too early. Shift them?
      </p>
      <table className="w-full text-left">
        <thead>
          <tr className="text-muted-foreground">
            <th className="pr-2 font-medium">Task</th>
            <th className="pr-2 font-medium">Now</th>
            <th className="pr-2 font-medium">Proposed</th>
          </tr>
        </thead>
        <tbody>
          {shifts.map((s) => (
            <tr key={s.id} className="border-t">
              <td className="py-1 pr-2">
                {s.title}
                <span className="text-muted-foreground"> · after {s.via}</span>
              </td>
              {/* Each date stays whole; a range may wrap after its arrow in a narrow drawer. */}
              <td className="py-1 pr-2">
                <span className="whitespace-nowrap">{s.from.start ?? "—"} →</span>{" "}
                <span className="whitespace-nowrap">{s.from.end ?? "—"}</span>
              </td>
              <td className="py-1 pr-2 font-semibold">
                {s.locked ? (
                  <span className="text-muted-foreground">Locked — not moved</span>
                ) : (
                  <>
                    <span className="whitespace-nowrap">{s.to.start} →</span>{" "}
                    <span className="whitespace-nowrap">{s.to.end}</span>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {movable.length ? (
        <>
          <input
            type="text"
            aria-label="Reason for shifting successors"
            value={reason}
            maxLength={400}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason (saved in each task's date history)"
            className={fieldClass}
          />
          {error ? <p role="alert" className="text-destructive">{error}</p> : null}
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              className="rounded-md"
              disabled={pending || !reason.trim()}
              onClick={() =>
                run(async () => {
                  const res = await shiftSuccessorsAction({ taskId, reason });
                  if (!res.ok) {
                    setError(res.message);
                    return;
                  }
                  onDone(res.moved);
                })
              }
            >
              {pending ? "Shifting…" : `Shift ${movable.length} successor${movable.length === 1 ? "" : "s"}`}
            </Button>
            <Button type="button" size="sm" variant="outline" className="rounded-md" onClick={() => onDone([])}>
              Leave as is
            </Button>
          </div>
        </>
      ) : (
        <Button type="button" size="sm" variant="outline" className="w-fit rounded-md" onClick={() => onDone([])}>
          OK
        </Button>
      )}
    </div>
  );
}

type Row = { depends_on_task_id: string; type: DependencyType; lag_days: number };

function toRows(deps: TaskDependency[]): Row[] {
  return deps.map((d) => ({
    depends_on_task_id: d.depends_on_task_id,
    type: d.type ?? "FS",
    lag_days: d.lag_days ?? 0,
  }));
}

/** Predecessor picker: type FS/SS/FF/SF + lag; options that would loop are disabled. */
export function DependenciesEditor({
  task,
  tasks,
  canEdit,
  onSaved,
  compact,
}: {
  task: Task;
  tasks: Task[];
  canEdit: boolean;
  onSaved: (task: Task) => void;
  compact?: boolean;
}) {
  const [rows, setRows] = useState<Row[]>(() => toRows(task.dependencies ?? []));
  const [adding, setAdding] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const dirty = JSON.stringify(rows) !== JSON.stringify(toRows(task.dependencies ?? []));

  const graph = useMemo(
    () =>
      tasks.map((t) =>
        t.id === task.id
          ? { id: t.id, dependencies: rows.map((r) => ({ ...r })) as TaskDependency[] }
          : t
      ),
    [tasks, task.id, rows]
  );
  const options = tasks.filter(
    (t) => t.id !== task.id && !rows.some((r) => r.depends_on_task_id === t.id)
  );

  if (!canEdit) {
    return (
      <p className="text-sm">
        {(task.dependencies ?? []).length
          ? task.dependencies
              .map((d) => `${byId.get(d.depends_on_task_id)?.title ?? "?"} (${formatLink(d)})`)
              .join(", ")
          : "None"}
      </p>
    );
  }

  return (
    <div className={cn("grid gap-2", compact && "min-w-[22rem]")} onClick={(e) => e.stopPropagation()}>
      {rows.length ? (
        <ul className="grid gap-1.5">
          {rows.map((r, i) => (
            <li key={r.depends_on_task_id} className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="min-w-0 flex-1 truncate font-medium">
                {byId.get(r.depends_on_task_id)?.title ?? "Missing task"}
              </span>
              <select
                aria-label="Link type"
                value={r.type}
                title={DEPENDENCY_LABEL[r.type]}
                onChange={(e) =>
                  setRows((list) =>
                    list.map((x, j) => (j === i ? { ...x, type: e.target.value as DependencyType } : x))
                  )
                }
                className={cn(fieldClass, "h-7 text-xs")}
              >
                {DEPENDENCY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t} · {DEPENDENCY_LABEL[t]}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1">
                <span className="text-muted-foreground">Lag</span>
                <input
                  type="number"
                  aria-label="Lag days"
                  min={-365}
                  max={365}
                  step={1}
                  value={r.lag_days}
                  onChange={(e) =>
                    setRows((list) =>
                      list.map((x, j) =>
                        j === i ? { ...x, lag_days: Math.trunc(Number(e.target.value) || 0) } : x
                      )
                    )
                  }
                  className={cn(fieldClass, "h-7 w-16 text-xs")}
                />
                <span className="text-muted-foreground">d</span>
              </label>
              <button
                type="button"
                className="text-destructive underline"
                onClick={() => setRows((list) => list.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-xs">No predecessors.</p>
      )}
      <div className="flex gap-1.5">
        <select
          aria-label="Add predecessor"
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          className={cn(fieldClass, "min-w-0 flex-1 text-xs")}
        >
          <option value="">Add predecessor…</option>
          {options.map((t) => {
            const loops = wouldCreateCycle(graph, task.id, t.id);
            return (
              <option key={t.id} value={t.id} disabled={loops}>
                {t.title}
                {loops ? " (would create a loop)" : ""}
              </option>
            );
          })}
        </select>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="rounded-md"
          disabled={!adding}
          onClick={() => {
            setRows((list) => [...list, { depends_on_task_id: adding, type: "FS", lag_days: 0 }]);
            setAdding("");
          }}
        >
          Add
        </Button>
      </div>
      {error ? <p role="alert" className="text-destructive text-xs">{error}</p> : null}
      {notice ? <p className="text-xs">{notice}</p> : null}
      {dirty ? (
        <Button
          type="button"
          size="sm"
          className="w-fit rounded-md"
          disabled={pending}
          onClick={() =>
            run(async () => {
              const res = await setTaskDependenciesAction({
                taskId: task.id,
                version: task.version,
                dependencies: rows,
              });
              if (!res.ok) {
                setError(res.message);
                return;
              }
              setError(null);
              setNotice("Predecessors saved.");
              onSaved(res.task);
            })
          }
        >
          {pending ? "Saving…" : "Save predecessors"}
        </Button>
      ) : null}
    </div>
  );
}

/** Shown when a status change is held by predecessors; PMs may override with a reason. */
export function OverridePrompt({
  message,
  canOverride,
  pending,
  onOverride,
  onCancel,
}: {
  message: string;
  canOverride: boolean;
  pending?: boolean;
  onOverride: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <div className="border-health-at-risk bg-health-at-risk/5 grid gap-2 border p-2 text-xs" role="alert">
      <p className="font-semibold">{message}</p>
      {canOverride ? (
        <>
          <input
            type="text"
            aria-label="Override reason"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            placeholder="PM override reason (audited)"
            className={fieldClass}
          />
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="destructive"
              className="rounded-md"
              disabled={pending || !reason.trim()}
              onClick={() => onOverride(reason.trim())}
            >
              Override and continue
            </Button>
            <Button type="button" size="sm" variant="outline" className="rounded-md" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">Ask a project manager to override.</span>
          <Button type="button" size="sm" variant="outline" className="rounded-md" onClick={onCancel}>
            OK
          </Button>
        </div>
      )}
    </div>
  );
}
