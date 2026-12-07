"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  useMemo,
  useState,
  useTransition,
  type Dispatch,
  type SetStateAction,
} from "react";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { canEditTaskAs } from "@/lib/permissions/ui-scope";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { cn } from "@/lib/utils";
import type { WorkCalendar } from "@/lib/working-days";
import { useProjectAcl } from "@/modules/projects/project-acl-context";
import { setAssigneeAction } from "@/modules/tasks/actions";
import { AtRiskBadge } from "@/modules/tasks/at-risk-badge";
import { isAtRisk } from "@/modules/tasks/at-risk";
import { TaskDrawer } from "@/modules/tasks/task-drawer-lazy";
import {
  TaskUndoControls,
  TaskUndoProvider,
  applyTaskUndoResult,
  useRecordTaskUndo,
} from "@/modules/tasks/task-undo";
import type { Task } from "@/modules/tasks/store";
import type { PackedTasks } from "@/modules/tasks/task-sync";
import { useLiveTaskList, useRefreshForUnknown } from "@/modules/tasks/use-live-task-list";
import {
  UNASSIGNED_PERSON_ID,
  aggregateWorkload,
  buildWorkloadPeriods,
  buildWorkloadPeople,
  getWorkloadCell,
  shiftWorkloadAnchor,
  type WorkloadBand,
  type WorkloadCell,
  type WorkloadGrain,
  type WorkloadPersonInput,
} from "@/modules/tasks/workload";

export type WorkloadPersonSeed = {
  user_id: string;
  user_name: string;
  weekly_capacity_hours: number | null;
};

type Props = {
  projectId: string;
  /** Packed rows from the page (1.47.0), or plain tasks. */
  initialTasks: Task[] | PackedTasks;
  people: WorkloadPersonSeed[];
  role: string;
  actorId: string;
  today: string;
  /** Project calendar for capacity day counts + default hours/day. */
  hoursPerDay: number;
  workCalendar: WorkCalendar | null;
  /** Optional per-task calendar override (calendar_id → calendar). */
  calendarsById: Record<string, WorkCalendar>;
  calendarHoursById: Record<string, number>;
};

const GRAINS: { key: WorkloadGrain; label: string; count: number }[] = [
  { key: "week", label: "Weeks", count: 8 },
  { key: "month", label: "Months", count: 6 },
  { key: "quarter", label: "Quarters", count: 4 },
];

const BAND_CLASS: Record<WorkloadBand, string> = {
  empty: "bg-muted/40 text-muted-foreground",
  // Tints stay at 15% or less so the label keeps AA contrast (1.9.0).
  under: "bg-health-on-track/15 text-health-on-track border-health-on-track/30",
  ok: "bg-health-at-risk/15 text-health-at-risk border-health-at-risk/40",
  over: "bg-health-delayed/15 text-health-delayed border-health-delayed/40",
  uncapped: "bg-muted/60 text-foreground border-border",
};

function fmtHours(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export function WorkloadView(props: Props) {
  // Keeps its rows up to date itself: a save to a task skips the page refresh (1.48.0).
  const [tasks, setTasks] = useLiveTaskList(props.projectId, props.initialTasks, {
    ownsRefresh: true,
  });
  // Someone from outside the team takes a task: the page fetches their capacity.
  const assignees = useMemo(() => tasks.map((t) => t.assignee_id), [tasks]);
  const seeded = useMemo(() => new Set(props.people.map((p) => p.user_id)), [props.people]);
  useRefreshForUnknown(assignees, seeded);
  return (
    <TaskUndoProvider
      tasks={tasks}
      onApply={(result) => setTasks((list) => applyTaskUndoResult(list, result))}
    >
      <WorkloadViewInner {...props} tasks={tasks} setTasks={setTasks} />
    </TaskUndoProvider>
  );
}

function WorkloadViewInner({
  projectId,
  tasks,
  setTasks,
  people: peopleSeed,
  role,
  actorId,
  today,
  hoursPerDay,
  workCalendar,
  calendarsById,
  calendarHoursById,
}: Props & {
  tasks: Task[];
  setTasks: Dispatch<SetStateAction<Task[]>>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const selected = searchParams.get("task");
  const grainParam = searchParams.get("grain");
  const { canWrite } = useProjectAcl();
  const canEditBase = canWrite && roleHasPermission(role, "tasks.edit");
  const recordUndo = useRecordTaskUndo();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [grain, setGrain] = useState<WorkloadGrain>(() =>
    grainParam === "week" ||
    grainParam === "month" ||
    grainParam === "quarter"
      ? grainParam
      : "week"
  );
  const [anchor, setAnchor] = useState(today);
  const [active, setActive] = useState<{
    personId: string;
    periodId: string;
  } | null>(null);
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const grainMeta = GRAINS.find((g) => g.key === grain) ?? GRAINS[0]!;

  const capacities = useMemo(() => {
    const m = new Map<string, number | null | undefined>();
    for (const p of peopleSeed) m.set(p.user_id, p.weekly_capacity_hours);
    return m;
  }, [peopleSeed]);

  const people: WorkloadPersonInput[] = useMemo(
    () =>
      buildWorkloadPeople(
        peopleSeed.map((p) => ({
          user_id: p.user_id,
          user_name: p.user_name,
        })),
        tasks,
        capacities
      ),
    [peopleSeed, tasks, capacities]
  );

  /** One lookup for drops and the cell list (1.47.0). */
  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const nameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of people) m.set(p.id, p.name);
    return m;
  }, [people]);

  const periods = useMemo(
    () =>
      buildWorkloadPeriods({
        anchor,
        grain,
        count: grainMeta.count,
      }),
    [anchor, grain, grainMeta.count]
  );

  const matrix = useMemo(
    () =>
      aggregateWorkload({
        tasks,
        people,
        periods,
        hoursPerDayFor: (t) =>
          t.calendar_id && calendarHoursById[t.calendar_id] != null
            ? calendarHoursById[t.calendar_id]!
            : hoursPerDay,
        calendarFor: (t) =>
          t.calendar_id && calendarsById[t.calendar_id]
            ? calendarsById[t.calendar_id]!
            : workCalendar,
        capacityCalendar: workCalendar,
      }),
    [
      tasks,
      people,
      periods,
      hoursPerDay,
      workCalendar,
      calendarsById,
      calendarHoursById,
    ]
  );

  const activeCell: WorkloadCell | null = active
    ? getWorkloadCell(matrix, active.personId, active.periodId) ?? null
    : null;

  const datedCount = tasks.filter(
    (t) =>
      t.start_date &&
      t.status !== "cancelled" &&
      t.status !== "na"
  ).length;

  function openTask(taskId: string) {
    const next = new URLSearchParams(searchParams.toString());
    next.set("task", taskId);
    router.push(`${pathname}?${next.toString()}`, { scroll: false });
  }

  function closeTask() {
    const next = new URLSearchParams(searchParams.toString());
    next.delete("task");
    const q = next.toString();
    router.push(q ? `${pathname}?${q}` : pathname, { scroll: false });
  }

  function canEditTask(task: Task) {
    return canEditBase && canEditTaskAs(role, actorId, task);
  }

  function reassign(task: Task, userId: string | null) {
    if (!canEditTask(task)) return;
    if ((task.assignee_id ?? null) === userId) return;
    const previous = task.assignee_id ?? null;
    const name =
      userId == null
        ? null
        : nameById.get(userId) ??
          peopleSeed.find((p) => p.user_id === userId)?.user_name ??
          null;
    setTasks((list) =>
      list.map((t) =>
        t.id === task.id
          ? {
              ...t,
              assignee_id: userId,
              assignee_name: name,
              version: t.version,
            }
          : t
      )
    );
    start(async () => {
      const res = await setAssigneeAction({
        taskId: task.id,
        version: task.version,
        userId,
      });
      if (!res.ok) {
        setMessage(res.message ?? "Could not reassign");
        if (res.task) {
          setTasks((list) =>
            list.map((t) => (t.id === res.task!.id ? res.task! : t))
          );
        } else {
          setTasks((list) =>
            list.map((t) =>
              t.id === task.id
                ? {
                    ...t,
                    assignee_id: previous,
                    assignee_name: task.assignee_name,
                  }
                : t
            )
          );
        }
        return;
      }
      recordUndo({
        kind: "assignee",
        label: `Assignee · ${task.title}`,
        taskId: task.id,
        field: "assignee",
        userId: previous,
      });
      setTasks((list) =>
        list.map((t) => (t.id === res.task.id ? res.task : t))
      );
      setMessage(
        `Assigned ${res.task.title} → ${res.task.assignee_name ?? "Unassigned"}`
      );
    });
  }

  return (
    <div className="flex flex-col gap-4" data-testid="workload-view">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <h2 className="font-semibold">Workload</h2>
          <TaskUndoControls />
        </div>
        <p className="text-muted-foreground max-w-lg text-xs">
          People × {grainMeta.label.toLowerCase()} on the same tasks (not the
          MSP resource overallocation heatmap). Load ={" "}
          <code className="text-[10px]">estimate_hours</code>, or duration ×{" "}
          {hoursPerDay}h/day when estimate is empty. Capacity from{" "}
          <code className="text-[10px]">weekly_capacity_hours</code> (default
          40).
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div
          className="flex flex-wrap gap-1"
          role="group"
          aria-label="Period grain"
        >
          {GRAINS.map((g) => (
            <Button
              key={g.key}
              type="button"
              size="sm"
              variant={grain === g.key ? "default" : "outline"}
              className="rounded-md"
              data-testid={`workload-grain-${g.key}`}
              onClick={() => {
                setGrain(g.key);
                setActive(null);
              }}
            >
              {g.label}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="rounded-md"
            aria-label="Previous period"
            onClick={() => {
              setAnchor((a) => shiftWorkloadAnchor(a, grain, -1));
              setActive(null);
            }}
          >
            ←
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="rounded-md"
            onClick={() => {
              setAnchor(today);
              setActive(null);
            }}
          >
            Today
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="rounded-md"
            aria-label="Next period"
            onClick={() => {
              setAnchor((a) => shiftWorkloadAnchor(a, grain, 1));
              setActive(null);
            }}
          >
            →
          </Button>
        </div>
        <div className="text-muted-foreground ml-auto flex flex-wrap gap-3 text-[11px]">
          <span className="inline-flex items-center gap-1">
            <span className={cn("size-2.5 border", BAND_CLASS.under)} />
            &lt;70%
          </span>
          <span className="inline-flex items-center gap-1">
            <span className={cn("size-2.5 border", BAND_CLASS.ok)} />
            70–100%
          </span>
          <span className="inline-flex items-center gap-1">
            <span className={cn("size-2.5 border", BAND_CLASS.over)} />
            &gt;100%
          </span>
        </div>
      </div>

      {message ? (
        <p className="text-sm" role="status">
          {message}
        </p>
      ) : null}

      {datedCount === 0 ? (
        <EmptyState
          title="No dated tasks"
          description="Add start/due dates (and optional estimate hours) on tasks to see people × period load."
          action={
            <Link
              href={`/projects/${projectId}/tasks`}
              className="text-sm underline"
            >
              Open table
            </Link>
          }
        />
      ) : (
        <div className="border-border overflow-x-auto border">
          <table
            className="w-full min-w-[640px] border-collapse text-sm"
            data-testid="workload-grid"
          >
            <thead>
              <tr className="bg-muted/30">
                <th className="border-border sticky left-0 z-10 bg-background border-b border-r px-3 py-2 text-left font-medium">
                  Person
                </th>
                {periods.map((p) => (
                  <th
                    key={p.id}
                    className="border-border border-b px-2 py-2 text-center font-medium whitespace-nowrap"
                  >
                    {p.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {people.map((person) => {
                const isDrop =
                  dropTarget === person.id &&
                  dragTaskId != null &&
                  canEditBase;
                return (
                  <tr
                    key={person.id}
                    data-testid={`workload-row-${person.id}`}
                    data-drop-active={isDrop ? "1" : undefined}
                    className={cn(isDrop && "bg-primary/5")}
                    onDragOver={(e) => {
                      if (!canEditBase || !dragTaskId) return;
                      e.preventDefault();
                      setDropTarget(person.id);
                    }}
                    onDragLeave={() => {
                      setDropTarget((cur) =>
                        cur === person.id ? null : cur
                      );
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDropTarget(null);
                      const id =
                        e.dataTransfer.getData("text/task-id") || dragTaskId;
                      setDragTaskId(null);
                      if (!id || !canEditBase) return;
                      const task = taskById.get(id);
                      if (!task) return;
                      const nextId =
                        person.id === UNASSIGNED_PERSON_ID
                          ? null
                          : person.id;
                      reassign(task, nextId);
                    }}
                  >
                    <th
                      scope="row"
                      className="border-border sticky left-0 z-10 bg-background border-b border-r px-3 py-2 text-left font-normal"
                    >
                      <div className="flex flex-col gap-0.5">
                        <span className="font-medium">{person.name}</span>
                        {person.id !== UNASSIGNED_PERSON_ID ? (
                          <span className="text-muted-foreground text-[10px] tabular-nums">
                            {person.weekly_capacity_hours ?? 40}h / week
                          </span>
                        ) : (
                          <span className="text-muted-foreground text-[10px]">
                            No capacity
                          </span>
                        )}
                      </div>
                    </th>
                    {periods.map((period) => {
                      const cell = getWorkloadCell(
                        matrix,
                        person.id,
                        period.id
                      )!;
                      const isActive =
                        active?.personId === person.id &&
                        active?.periodId === period.id;
                      const title =
                        cell.pct != null
                          ? `${fmtHours(cell.loadHours)}h · ${cell.pct}% of ${fmtHours(cell.capacityHours ?? 0)}h`
                          : cell.loadHours > 0
                            ? `${fmtHours(cell.loadHours)}h (uncapped)`
                            : "No load";
                      return (
                        <td
                          key={period.id}
                          className="border-border border-b p-1"
                        >
                          <button
                            type="button"
                            title={title}
                            data-testid={`workload-cell-${person.id}-${period.id}`}
                            data-band={cell.band}
                            aria-pressed={isActive}
                            className={cn(
                              "flex h-14 w-full min-w-[4.5rem] flex-col items-center justify-center gap-0.5 border px-1 text-xs tabular-nums transition-colors",
                              BAND_CLASS[cell.band],
                              isActive && "ring-foreground ring-2 ring-offset-1"
                            )}
                            onClick={() =>
                              setActive(
                                isActive
                                  ? null
                                  : {
                                      personId: person.id,
                                      periodId: period.id,
                                    }
                              )
                            }
                          >
                            <span className="font-semibold">
                              {cell.loadHours > 0
                                ? `${fmtHours(cell.loadHours)}h`
                                : "—"}
                            </span>
                            {cell.pct != null && cell.loadHours > 0 ? (
                              <span className="opacity-80">{cell.pct}%</span>
                            ) : null}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {activeCell ? (
        <div
          className="border-border bg-card border p-4"
          data-testid="workload-cell-detail"
          role="region"
          aria-label="Contributing tasks"
        >
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold">
              {nameById.get(activeCell.personId) ?? "Person"} ·{" "}
              {periods.find((p) => p.id === activeCell.periodId)?.label}
            </h3>
            <p className="text-muted-foreground text-xs">
              {fmtHours(activeCell.loadHours)}h
              {activeCell.pct != null
                ? ` · ${activeCell.pct}% of ${fmtHours(activeCell.capacityHours ?? 0)}h capacity`
                : null}
              {canEditBase
                ? " · Drag a task onto a person row to reassign"
                : null}
            </p>
          </div>
          {activeCell.tasks.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              No tasks contribute load in this period.
            </p>
          ) : (
            <ul className="divide-border divide-y">
              {activeCell.tasks.map((t) => {
                const full = taskById.get(t.taskId);
                const draggable = Boolean(full && canEditTask(full));
                return (
                  <li
                    key={t.taskId}
                    className="flex flex-wrap items-center gap-2 py-2 text-sm"
                    draggable={draggable}
                    onDragStart={(e) => {
                      if (!full || !draggable) return;
                      e.dataTransfer.setData("text/task-id", t.taskId);
                      e.dataTransfer.effectAllowed = "move";
                      setDragTaskId(t.taskId);
                    }}
                    onDragEnd={() => {
                      setDragTaskId(null);
                      setDropTarget(null);
                    }}
                  >
                    <button
                      type="button"
                      className="hover:text-foreground min-w-0 flex-1 text-left font-medium underline-offset-2 hover:underline"
                      onClick={() => openTask(t.taskId)}
                    >
                      {t.wbs_code ? (
                        <span className="text-muted-foreground mr-1 font-mono text-xs tabular-nums">
                          {t.wbs_code}
                        </span>
                      ) : null}
                      {t.title}
                    </button>
                    {full && isAtRisk(full) ? <AtRiskBadge /> : null}
                    <span className="text-muted-foreground tabular-nums">
                      {fmtHours(t.hours)}h
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {pending ? (
            <p className="text-muted-foreground mt-2 text-xs">Saving…</p>
          ) : null}
        </div>
      ) : null}

      {selected ? (
        <TaskDrawer
          taskId={selected}
          role={role}
          actorId={actorId}
          today={today}
          projectTasks={tasks}
          onClose={closeTask}
          onUpdated={(task) =>
            setTasks((list) =>
              list.map((t) => (t.id === task.id ? task : t))
            )
          }
          onCreated={(task) => setTasks((list) => [...list, task])}
          onDeleted={(task) => {
            setTasks((list) => list.filter((t) => t.id !== task.id));
            closeTask();
            setMessage(`Deleted ${task.title}`);
          }}
        />
      ) : null}
    </div>
  );
}
