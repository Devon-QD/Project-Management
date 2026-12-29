"use client";

import { useMemo, useState } from "react";

import { formatIsoDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { usePendingAction } from "@/hooks/use-pending-action";
import { elapsedWorkingEstimate } from "@/lib/schedule/part-day";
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
  predecessorLoopIds,
  waitingOnLabel,
} from "@/modules/tasks/dependencies";
import type { DependencyType, Task, TaskDependency } from "@/modules/tasks/store";
import { TaskPicker } from "@/modules/tasks/task-picker";

const fieldClass = "border-input bg-background h-8 rounded-md border px-2 text-sm";

/**
 * A link's lag as edited: whole days, hours (1.25, `lag_unit` "h"), or
 * elapsed days or hours (1.36, "ed"/"eh": `lag_hours` is clock hours).
 */
export type LagValue = { lag_days: number; lag_unit?: "h" | "ed" | "eh" | null; lag_hours?: number | null };

/** A link's lag fields for saving: hours only when given in hours or elapsed time. */
export function lagFields(d: { lag_days?: number | null; lag_unit?: string | null; lag_hours?: number | null }): LagValue {
  const days = Number.isFinite(d.lag_days) ? Math.trunc(d.lag_days as number) : 0;
  const u = d.lag_unit;
  if ((u === "h" || u === "ed" || u === "eh") && typeof d.lag_hours === "number" && Number.isFinite(d.lag_hours)) {
    return { lag_days: days, lag_unit: u, lag_hours: d.lag_hours };
  }
  return { lag_days: days };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Lag box: whole days, or with part-day scheduling (1.25) days or hours
 * ("4" + h is a 4 hour lag). A lag already in hours shows in hours. Elapsed
 * days and hours (1.36, "ed", "eh") count clock time, weekends and nights
 * included.
 */
export function LagInput({
  value,
  onChange,
  label,
  partDay,
  hoursPerDay = 8,
  disabled,
  className,
}: {
  value: LagValue;
  onChange: (v: LagValue) => void;
  /** aria-label of the number box for its unit. */
  label: (unit: "days" | "hours") => string;
  partDay?: boolean;
  hoursPerDay?: number;
  disabled?: boolean;
  className?: string;
}) {
  const unit = value.lag_unit === "h" || value.lag_unit === "ed" || value.lag_unit === "eh" ? value.lag_unit : "d";
  const hours = unit === "h" || unit === "eh";
  const hpd = hoursPerDay > 0 ? hoursPerDay : 8;
  const shown =
    unit === "h" || unit === "eh"
      ? (value.lag_hours ?? 0)
      : unit === "ed"
        ? round2((value.lag_hours ?? 0) / 24)
        : value.lag_days;
  /** The value in a unit, from a number typed in it. */
  const inUnit = (u: string, n: number): LagValue =>
    u === "h"
      ? { lag_days: Math.round(n / hpd), lag_unit: "h", lag_hours: round2(n) }
      : u === "ed"
        ? { lag_days: elapsedWorkingEstimate(n * 24), lag_unit: "ed", lag_hours: round2(n * 24) }
        : u === "eh"
          ? { lag_days: elapsedWorkingEstimate(n), lag_unit: "eh", lag_hours: round2(n) }
          : { lag_days: Math.trunc(n) };
  return (
    <>
      <input
        type="number"
        aria-label={label(hours ? "hours" : "days")}
        min={hours ? -8760 : -365}
        max={hours ? 8760 : 365}
        step={hours ? 0.5 : 1}
        value={shown}
        disabled={disabled}
        onChange={(e) => onChange(inUnit(unit, Number(e.target.value) || 0))}
        className={className}
      />
      <select
        aria-label={`${label("days").replace(/ days\b/, "")} unit`}
        value={unit}
        disabled={disabled}
        onChange={(e) => onChange(inUnit(e.target.value, shown))}
        className={cn(className, "w-auto px-1")}
        title="d: working days · h: working hours · ed, eh: elapsed days and hours, weekends and nights included"
      >
        <option value="d">d</option>
        {partDay || unit === "h" ? <option value="h">h</option> : null}
        <option value="ed">ed</option>
        <option value="eh">eh</option>
      </select>
    </>
  );
}

/**
 * "Waiting on: X (FS, must finish first)" — empty when nothing holds the task.
 * Lists pass `byId` (one lookup for every row); building it from `tasks` per
 * row took 2 seconds a redraw on 5,000 tasks (1.47.0).
 */
export function WaitingOnText({
  task,
  tasks,
  byId,
  today,
  className,
}: {
  task: Task;
  tasks?: Task[];
  byId?: Map<string, Task>;
  today: string;
  className?: string;
}) {
  const text = useMemo(() => {
    if (task.status !== "todo" && task.status !== "blocked") return null;
    return waitingOnLabel(task, byId ?? new Map((tasks ?? []).map((t) => [t.id, t])), today);
  }, [task, tasks, byId, today]);
  if (!text) return null;
  return <WaitingOnLine text={text} className={className} />;
}

export function WaitingOnLine({ text, className }: { text: string | null; className?: string }) {
  if (!text) return null;
  return (
    <span className={cn("text-health-at-risk text-xs font-semibold", className)}>
      Waiting on: {text}
    </span>
  );
}

/** Preview + confirm moving successors after a predecessor slipped. */
export function SuccessorShiftPrompt({
  taskId,
  shifts,
  defaultReason = "",
  reasonRequired = true,
  onDone,
}: {
  taskId: string;
  shifts: SuccessorShiftPreview[];
  defaultReason?: string;
  /** False before the project's first baseline: the reason is optional (1.33). */
  reasonRequired?: boolean;
  onDone: (moved: Task[]) => void;
}) {
  const [reason, setReason] = useState(defaultReason);
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = usePendingAction();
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
                <span className="whitespace-nowrap">{formatIsoDate(s.from.start)} →</span>{" "}
                <span className="whitespace-nowrap">{formatIsoDate(s.from.end)}</span>
              </td>
              <td className="py-1 pr-2 font-semibold">
                {s.locked ? (
                  <span className="text-muted-foreground">Locked — not moved</span>
                ) : (
                  <>
                    <span className="whitespace-nowrap">{formatIsoDate(s.to.start)} →</span>{" "}
                    <span className="whitespace-nowrap">{formatIsoDate(s.to.end)}</span>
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
            placeholder={
              reasonRequired
                ? "Reason (saved in each task's date history)"
                : "Reason (optional until the first baseline)"
            }
            className={fieldClass}
          />
          {error ? <p role="alert" className="text-destructive">{error}</p> : null}
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              className="rounded-md"
              disabled={pending || (reasonRequired && !reason.trim())}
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

type Row = { depends_on_task_id: string; type: DependencyType } & LagValue;

function toRows(deps: TaskDependency[]): Row[] {
  return deps.map((d) => ({
    depends_on_task_id: d.depends_on_task_id,
    type: d.type ?? "FS",
    ...lagFields(d),
  }));
}

/** Predecessor picker: type FS/SS/FF/SF + lag; options that would loop are disabled. */
export function DependenciesEditor({
  task,
  tasks,
  canEdit,
  onSaved,
  compact,
  partDay,
  hoursPerDay,
}: {
  task: Task;
  tasks: Task[];
  canEdit: boolean;
  onSaved: (task: Task) => void;
  compact?: boolean;
  /** Part-day scheduling (1.25): lags may be in hours. */
  partDay?: boolean;
  hoursPerDay?: number;
}) {
  const [rows, setRows] = useState<Row[]>(() => toRows(task.dependencies ?? []));
  const [adding, setAdding] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, run] = usePendingAction();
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
  // One pass for the whole list (was one whole-project walk per option).
  const loops = useMemo(() => predecessorLoopIds(graph, task.id), [graph, task.id]);
  const options = useMemo(() => {
    const linked = new Set(rows.map((r) => r.depends_on_task_id));
    return tasks.filter((t) => t.id !== task.id && !linked.has(t.id));
  }, [tasks, task.id, rows]);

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
                <LagInput
                  value={r}
                  label={(unit) => `Lag ${unit}`}
                  partDay={partDay}
                  hoursPerDay={hoursPerDay}
                  onChange={(v) =>
                    setRows((list) =>
                      list.map((x, j) =>
                        j === i
                          ? { depends_on_task_id: x.depends_on_task_id, type: x.type, ...v }
                          : x
                      )
                    )
                  }
                  className={cn(fieldClass, "h-7 w-16 text-xs")}
                />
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
        <TaskPicker
          label="Add predecessor"
          placeholder="Add predecessor…"
          tasks={options}
          value={adding}
          onChange={setAdding}
          unavailable={(t) => (loops.has(t.id) ? "would create a loop" : null)}
          className="flex-1"
        />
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
