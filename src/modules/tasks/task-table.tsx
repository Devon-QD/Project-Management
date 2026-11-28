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

import { Can } from "@/components/can";
import { ProgressFill } from "@/components/progress-fill";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { LineItemMenu } from "@/components/line-item-menu";
import { Button, buttonVariants } from "@/components/ui/button";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { canEditTaskAs } from "@/lib/permissions/ui-scope";
import { useProjectAcl } from "@/modules/projects/project-acl-context";
import { cn } from "@/lib/utils";
import { BallInCourtText } from "@/modules/tasks/ball-in-court";
import { isAtRisk } from "@/modules/tasks/at-risk";
import { AtRiskBadge } from "@/modules/tasks/at-risk-badge";
import { DueBadge, VarianceText, dueRowClass } from "@/modules/tasks/due-badge";
import { NewTaskForm } from "@/modules/tasks/new-task-form";
import {
  DUE_STATE_RANK,
  dueCounts,
  dueInfo,
  matchesDueFilter,
  parseDueFilter,
  varianceDays,
  type DueFilter,
} from "@/modules/tasks/overdue";
import { DependenciesEditor, WaitingOnText } from "@/modules/tasks/dependency-ui";
import { formatLink } from "@/modules/tasks/dependencies";
import { TaskDateEditor } from "@/modules/tasks/task-date-editor";
import { TaskDrawer } from "@/modules/tasks/task-drawer";
import {
  TaskUndoControls,
  TaskUndoProvider,
  applyTaskUndoResult,
} from "@/modules/tasks/task-undo";
import { deleteTaskAction } from "@/modules/tasks/actions";
import { orderTasksTree, type Task } from "@/modules/tasks/store";
import { useLiveTaskList } from "@/modules/tasks/use-live-task-list";

type Props = {
  projectId: string;
  initialTasks: Task[];
  role: string;
  actorId: string;
  /** YYYY-MM-DD in America/Port_of_Spain. */
  today: string;
};

type SortKey = "wbs" | "due_state" | "due_date" | "variance";

const FILTERS: { key: DueFilter | null; label: string }[] = [
  { key: null, label: "All" },
  { key: "attention", label: "Needs attention" },
  { key: "due_soon", label: "Due soon" },
  { key: "overdue", label: "Overdue" },
  { key: "seriously_overdue", label: "Seriously overdue" },
];

const SORTS: { key: SortKey; label: string }[] = [
  { key: "wbs", label: "WBS order" },
  { key: "due_state", label: "Overdue first" },
  { key: "due_date", label: "Due date" },
  { key: "variance", label: "Variance" },
];

export function TaskTable({ projectId, initialTasks, role, actorId, today }: Props) {
  const [tasks, setTasks] = useLiveTaskList(projectId, initialTasks);
  return (
    <TaskUndoProvider
      tasks={tasks}
      onApply={(result) => setTasks((list) => applyTaskUndoResult(list, result))}
    >
      <TaskTableInner
        projectId={projectId}
        tasks={tasks}
        setTasks={setTasks}
        role={role}
        actorId={actorId}
        today={today}
      />
    </TaskUndoProvider>
  );
}

function TaskTableInner({
  projectId,
  tasks,
  setTasks,
  role,
  actorId,
  today,
}: {
  projectId: string;
  tasks: Task[];
  setTasks: Dispatch<SetStateAction<Task[]>>;
  role: string;
  actorId: string;
  today: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [adding, setAdding] = useState(false);
  const [editingDates, setEditingDates] = useState<string | null>(null);
  const [editingDeps, setEditingDeps] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [blockReason, setBlockReason] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { canWrite } = useProjectAcl();
  const canDeleteTasks = canWrite && roleHasPermission(role, "tasks.delete");
  const confirmTask = tasks.find((t) => t.id === confirmId) ?? null;

  const filter = parseDueFilter(searchParams.get("due"));
  const sort = (SORTS.find((s) => s.key === searchParams.get("sort"))?.key ??
    (filter ? "due_state" : "wbs")) as SortKey;

  const counts = useMemo(() => dueCounts(tasks, today), [tasks, today]);
  const rows = useMemo(() => {
    const tree = orderTasksTree(tasks).map((r, i) => ({
      ...r,
      wbsIndex: i,
      due: dueInfo(r.task, today),
      variance: varianceDays(r.task),
    }));
    const filtered = tree.filter((r) => matchesDueFilter(r.due.state, filter));
    if (sort === "wbs") return filtered;
    const flat = filtered.map((r) => ({ ...r, depth: 0 }));
    return flat.sort((a, b) => {
      if (sort === "due_state") {
        return (
          DUE_STATE_RANK[a.due.state] - DUE_STATE_RANK[b.due.state] ||
          b.due.daysLate - a.due.daysLate ||
          (a.task.end_date ?? "9999").localeCompare(b.task.end_date ?? "9999")
        );
      }
      if (sort === "due_date") {
        return (a.task.end_date ?? "9999").localeCompare(b.task.end_date ?? "9999");
      }
      return (b.variance ?? -Infinity) - (a.variance ?? -Infinity);
    });
  }, [tasks, today, filter, sort]);

  const selectedId = searchParams.get("task");
  const selected =
    selectedId && tasks.some((t) => t.id === selectedId) ? selectedId : null;

  function setParam(key: string, value: string | null) {
    const next = new URLSearchParams(searchParams.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  function replaceTask(task: Task) {
    setTasks((list) => list.map((t) => (t.id === task.id ? task : t)));
  }

  function addTask(task: Task) {
    setTasks((list) => [...list, task]);
    setMessage(`Added ${task.title}`);
  }

  const taskHref = (id: string) => {
    const next = new URLSearchParams(searchParams.toString());
    next.set("task", id);
    return `/projects/${projectId}/tasks?${next.toString()}`;
  };

  return (
    <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="font-semibold">Table</span>
          <Link
            href={`/projects/${projectId}/tasks/board`}
            className="text-muted-foreground underline"
          >
            Board
          </Link>
          <TaskUndoControls />
        </div>
        <Can permission="tasks.create" role={role}>
          {adding ? null : (
            <Button
              type="button"
              size="sm"
              className="rounded-none"
              onClick={() => setAdding(true)}
            >
              New task
            </Button>
          )}
        </Can>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs" role="group" aria-label="Due filter">
        {FILTERS.map((f) => {
          const n =
            f.key === null
              ? tasks.length
              : f.key === "attention"
                ? counts.late + counts.due_soon
                : f.key === "overdue"
                  ? counts.late
                  : counts[f.key];
          const active = filter === f.key;
          return (
            <button
              key={f.label}
              type="button"
              aria-pressed={active}
              onClick={() => setParam("due", f.key)}
              className={cn(
                buttonVariants({
                  variant: active ? "default" : "outline",
                  size: "sm",
                }),
                !active &&
                  f.key &&
                  f.key !== "due_soon" &&
                  n > 0 &&
                  "border-destructive text-destructive"
              )}
            >
              {f.label} · {n}
            </button>
          );
        })}
        <label className="ml-auto flex items-center gap-1.5">
          <span className="text-muted-foreground font-medium">Sort</span>
          <select
            aria-label="Sort tasks"
            value={sort}
            onChange={(e) => setParam("sort", e.target.value)}
            className="border-input bg-background h-7 rounded-none border px-2 text-xs"
          >
            {SORTS.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {adding ? (
        <NewTaskForm
          projectId={projectId}
          tasks={tasks}
          onCreated={(task) => {
            setAdding(false);
            addTask(task);
          }}
          onCancel={() => setAdding(false)}
        />
      ) : null}
      {message ? <p className="text-sm">{message}</p> : null}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b">
              <th className="py-2 pr-3">WBS</th>
              <th className="py-2 pr-3">Task</th>
              <th className="py-2 pr-3">Status</th>
              <th className="py-2 pr-3">Due state</th>
              <th className="py-2 pr-3">Dates</th>
              <th className="py-2 pr-3">Predecessors</th>
              <th className="py-2 pr-3">Baseline due</th>
              <th className="py-2 pr-3">Var.</th>
              <th className="py-2 pr-3">Ball in court</th>
              <th className="py-2 pr-3">%</th>
              <th className="py-2 pr-3">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={11} className="text-muted-foreground py-4">
                  {tasks.length === 0
                    ? "No tasks yet. Use “New task” to add the first one."
                    : "No tasks match this filter."}
                </td>
              </tr>
            ) : null}
            {rows.map(({ task: t, depth, due, variance }) => (
              <tr
                key={t.id}
                data-due-state={due.state}
                data-at-risk={isAtRisk(t) ? "1" : undefined}
                className={cn("border-b align-top", dueRowClass(due))}
              >
                <td
                  className="text-muted-foreground py-2 pr-3 font-mono text-xs"
                  data-wbs={t.wbs_code ?? ""}
                >
                  {t.wbs_code || "—"}
                </td>
                <td
                  className={cn(
                    "py-2 pr-3",
                    due.state !== "none" && due.state !== "due_soon" && "border-l-destructive border-l-4 pl-2"
                  )}
                  style={depth ? { paddingLeft: depth * 16 } : undefined}
                >
                  <Link href={taskHref(t.id)} scroll={false} className="hover:underline">
                    {depth > 0 ? "↳ " : ""}
                    {t.title}
                  </Link>
                </td>
                <td className="py-2 pr-3">
                  <span className="inline-flex flex-wrap items-center gap-1">
                    {t.status}
                    {isAtRisk(t) ? <AtRiskBadge compact /> : null}
                  </span>
                  <WaitingOnText task={t} tasks={tasks} today={today} className="block max-w-48" />
                </td>
                <td className="py-2 pr-3">
                  <DueBadge info={due} />
                </td>
                <td className="py-2 pr-3 text-xs">
                  {editingDates === t.id ? (
                    <TaskDateEditor
                      task={t}
                      source="table"
                      compact
                      onSaved={(next) => {
                        replaceTask(next);
                        setMessage(`Updated dates for ${next.title}`);
                      }}
                      onSuccessorsMoved={(moved) => {
                        moved.forEach(replaceTask);
                        setMessage(`Shifted ${moved.length} successor(s)`);
                      }}
                      onDone={() => setEditingDates(null)}
                      onCancel={() => setEditingDates(null)}
                    />
                  ) : (
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <span className="whitespace-nowrap">
                        {t.start_date ?? "—"} → {t.end_date ?? "—"}
                      </span>
                      {canWrite && canEditTaskAs(role, actorId, t) && !t.date_locked ? (
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-foreground underline"
                          onClick={() => setEditingDates(t.id)}
                        >
                          Edit
                        </button>
                      ) : null}
                    </span>
                  )}
                </td>
                <td className="py-2 pr-3 text-xs">
                  {editingDeps === t.id ? (
                    <div className="grid gap-1">
                      <DependenciesEditor
                        key={`${t.id}-${t.version}`}
                        task={t}
                        tasks={tasks}
                        canEdit={canWrite && canEditTaskAs(role, actorId, t)}
                        compact
                        onSaved={(next) => {
                          replaceTask(next);
                          setEditingDeps(null);
                          setMessage(`Updated predecessors for ${next.title}`);
                        }}
                      />
                      <button
                        type="button"
                        className="text-muted-foreground w-fit underline"
                        onClick={() => setEditingDeps(null)}
                      >
                        Close
                      </button>
                    </div>
                  ) : (
                    <span className="inline-flex flex-wrap items-center gap-x-2">
                      {(t.dependencies ?? []).length
                        ? t.dependencies.map((d) => (
                            <span key={d.depends_on_task_id} className="whitespace-nowrap">
                              {tasks.find((x) => x.id === d.depends_on_task_id)?.title ?? "?"}{" "}
                              <span className="text-muted-foreground">{formatLink(d)}</span>
                            </span>
                          ))
                        : <span className="text-muted-foreground">—</span>}
                      {canWrite && canEditTaskAs(role, actorId, t) ? (
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-foreground underline"
                          onClick={() => setEditingDeps(t.id)}
                        >
                          Edit
                        </button>
                      ) : null}
                    </span>
                  )}
                </td>
                <td className="py-2 pr-3 text-xs whitespace-nowrap">
                  {t.baseline_due ?? "—"}
                </td>
                <td className="py-2 pr-3 text-xs">
                  <VarianceText days={variance} />
                </td>
                <td className="py-2 pr-3 text-xs">
                  <BallInCourtText task={t} />
                </td>
                <td className="py-2 pr-3 min-w-28">
                  <ProgressFill
                    value={t.progress}
                    layout="inline"
                    label={
                      t.qty_planned && t.qty_planned > 0
                        ? `${t.qty_measured ?? 0}/${t.qty_planned} ${t.qty_unit ?? ""}`.trim()
                        : `Progress ${t.progress}%`
                    }
                  />
                </td>
                <td className="py-2 pr-3" data-row-action>
                  <LineItemMenu
                    label={t.title}
                    testId="task-row-menu"
                    canEdit={canWrite && canEditTaskAs(role, actorId, t)}
                    onEdit={() => setParam("task", t.id)}
                    canDelete={canDeleteTasks}
                    deleteDisabled={pending}
                    onDelete={() => {
                      const blocked = tasks.some((x) => x.parent_id === t.id)
                        ? "Remove subtasks first."
                        : t.date_locked || t.is_time_bar
                          ? "Locked or time-bar tasks cannot be deleted."
                          : t.contract_id || t.auto_generated
                            ? "Contract-generated tasks cannot be deleted from here."
                            : null;
                      if (blocked) setBlockReason(blocked);
                      else setConfirmId(t.id);
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ConfirmDialog
        open={Boolean(confirmTask)}
        onOpenChange={(open) => {
          if (!open) setConfirmId(null);
        }}
        title="Delete task?"
        description={
          confirmTask
            ? `“${confirmTask.title}” will be removed from the schedule. This cannot be undone from the UI.`
            : undefined
        }
        confirmLabel={pending ? "Deleting…" : "Delete"}
        destructive
        loading={pending}
        onConfirm={() => {
          if (!confirmTask) return;
          const snapshot = confirmTask;
          start(async () => {
            const res = await deleteTaskAction({
              taskId: snapshot.id,
              version: snapshot.version,
            });
            if (!res.ok) {
              setConfirmId(null);
              setBlockReason(res.message ?? res.error);
              return;
            }
            setConfirmId(null);
            setTasks((list) => list.filter((t) => t.id !== snapshot.id));
            if (selectedId === snapshot.id) setParam("task", null);
            setMessage(`Deleted ${snapshot.title}`);
          });
        }}
      />
      <ConfirmDialog
        open={Boolean(blockReason)}
        onOpenChange={(open) => {
          if (!open) setBlockReason(null);
        }}
        title="Can't delete"
        description={blockReason ?? undefined}
        confirmLabel="OK"
        onConfirm={() => setBlockReason(null)}
      />
      {selected ? (
        <TaskDrawer
          key={selected}
          taskId={selected}
          role={role}
          actorId={actorId}
          today={today}
          projectTasks={tasks}
          onClose={() => setParam("task", null)}
          onUpdated={replaceTask}
          onCreated={addTask}
          onDeleted={(task) => {
            setTasks((list) => list.filter((t) => t.id !== task.id));
            setParam("task", null);
            setMessage(`Deleted ${task.title}`);
          }}
        />
      ) : null}
    </div>
  );
}
