"use client";

import { ChangedDot } from "@/modules/notifications/changed-dot";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  useDeferredValue,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import { Can } from "@/components/can";
import { useVirtualRows } from "@/hooks/use-virtual-rows";
import { ProgressFill } from "@/components/progress-fill";
import { Button, buttonVariants } from "@/components/ui/button";
import { canEditTaskAs } from "@/lib/permissions/ui-scope";
import { useProjectAcl } from "@/modules/projects/project-acl-context";
import { scheduleLeaves } from "@/lib/schedule/progress";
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
  isBehindPlan,
  matchesDueFilter,
  parseDueFilter,
  varianceDays,
  type DueFilter,
} from "@/modules/tasks/overdue";
import { DependenciesEditor, WaitingOnLine } from "@/modules/tasks/dependency-ui";
import { formatLink, waitingOnLabel } from "@/modules/tasks/dependencies";
import { TaskDateEditor } from "@/modules/tasks/task-date-editor";
import { TaskDrawer } from "@/modules/tasks/task-drawer-lazy";
import {
  TaskUndoControls,
  TaskUndoProvider,
  applyTaskUndoResult,
} from "@/modules/tasks/task-undo";
import { orderTasksTree, type Task } from "@/modules/tasks/store";
import { taskHasWords, taskQueryWords } from "@/modules/tasks/task-picker";
import type { PackedTasks } from "@/modules/tasks/task-sync";
import { useLiveTaskList } from "@/modules/tasks/use-live-task-list";
import { FromNoteChip, type TaskNoteLink } from "@/modules/notes/from-note-chip";
import { RecurringMark } from "@/modules/schedule/recurring-mark";
import { formatIsoDate } from "@/lib/format";
import { useNarrowScreen } from "@/hooks/use-narrow-screen";
import { TaskListPhone } from "@/modules/tasks/task-list-phone";
import { StatusChip } from "@/components/status-chip";

type Props = {
  projectId: string;
  /** Packed rows from the page (1.47.0), or plain tasks. */
  initialTasks: Task[] | PackedTasks;
  role: string;
  actorId: string;
  /** YYYY-MM-DD in America/Port_of_Spain. */
  today: string;
  /** Tasks made from meeting notes, by task id (1.14.0). */
  noteLinks?: Record<string, TaskNoteLink>;
};

type SortKey = "wbs" | "due_state" | "due_date" | "variance";

const FILTERS: { key: DueFilter | null; label: string }[] = [
  { key: null, label: "All" },
  { key: "attention", label: "Needs attention" },
  { key: "due_soon", label: "Due soon" },
  { key: "behind_plan", label: "Behind plan" },
  { key: "overdue", label: "Past finish date" },
  { key: "seriously_overdue", label: "Seriously overdue" },
];

const SORTS: { key: SortKey; label: string }[] = [
  { key: "wbs", label: "WBS order" },
  { key: "due_state", label: "Overdue first" },
  { key: "due_date", label: "Due date" },
  { key: "variance", label: "Variance" },
];

export function TaskTable({ projectId, initialTasks, role, actorId, today, noteLinks }: Props) {
  const [tasks, setTasks] = useLiveTaskList(projectId, initialTasks, { ownsRefresh: true });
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
        noteLinks={noteLinks}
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
  noteLinks,
}: {
  projectId: string;
  tasks: Task[];
  setTasks: Dispatch<SetStateAction<Task[]>>;
  role: string;
  actorId: string;
  today: string;
  noteLinks?: Record<string, TaskNoteLink>;
}) {
  const router = useRouter();
  const narrow = useNarrowScreen();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [adding, setAdding] = useState(false);
  const [editingDates, setEditingDates] = useState<string | null>(null);
  const [editingDeps, setEditingDeps] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const findDeferred = useDeferredValue(find);
  const findKey = taskQueryWords(findDeferred).join(" ");
  const { canWrite } = useProjectAcl();
  /** One lookup for every row (1.47.0): a search per row took seconds on 5,000 tasks. */
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const filter = parseDueFilter(searchParams.get("due"));
  const sort = (SORTS.find((s) => s.key === searchParams.get("sort"))?.key ??
    (filter ? "due_state" : "wbs")) as SortKey;

  const counts = useMemo(() => dueCounts(tasks, today), [tasks, today]);
  const rows = useMemo(() => {
    const leaves = new Set(scheduleLeaves(tasks).map((t) => t.id));
    const tree = orderTasksTree(tasks).map((r, i) => ({
      ...r,
      wbsIndex: i,
      due: dueInfo(r.task, today),
      behindPlan: leaves.has(r.task.id) && isBehindPlan(r.task, today),
      variance: varianceDays(r.task),
    }));
    const words = findKey ? findKey.split(" ") : [];
    const filtered = tree.filter(
      (r) => matchesDueFilter(r.due.state, filter, r.behindPlan) && taskHasWords(r.task, words)
    );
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
  }, [tasks, today, filter, sort, findKey]);
  const rowKeys = useMemo(() => rows.map((r) => r.task.id), [rows]);
  // Long lists draw only the rows near the screen (1.47.0).
  const view = useVirtualRows<HTMLTableSectionElement>({ keys: rowKeys, estimate: 64 });

  const selectedId = searchParams.get("task");
  const selected = selectedId && byId.has(selectedId) ? selectedId : null;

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

  /** A recurring series changed: its tasks in, removed occurrences out. */
  function mergeSeries(changed: Task[], removedIds: string[]) {
    const gone = new Set(removedIds);
    const byId = new Map(changed.map((t) => [t.id, t]));
    setTasks((list) => {
      const known = new Set(list.map((t) => t.id));
      return [
        ...list.filter((t) => !gone.has(t.id)).map((t) => byId.get(t.id) ?? t),
        ...changed.filter((t) => !known.has(t.id)),
      ];
    });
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
          <TaskUndoControls />
        </div>
        <Can permission="tasks.create" role={role}>
          {adding ? null : (
            <Button
              type="button"
              size="sm"
              className="rounded-md"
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
                  : f.key === "behind_plan"
                    ? counts.behind_plan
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
        <input
          type="search"
          aria-label="Find a task"
          placeholder="Find a task (name or WBS)"
          value={find}
          onChange={(e) => setFind(e.target.value)}
          className="border-input bg-background h-7 w-full rounded-md sm:ml-auto sm:w-56 border px-2 text-xs"
        />
        <label className="flex items-center gap-1.5">
          <span className="text-muted-foreground font-medium">Sort</span>
          <select
            aria-label="Sort tasks"
            value={sort}
            onChange={(e) => setParam("sort", e.target.value)}
            className="border-input bg-background h-7 rounded-md border px-2 text-xs"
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
      {narrow ? (
        <TaskListPhone
          rows={rows}
          hrefFor={taskHref}
          empty={
            tasks.length === 0
              ? "No tasks yet. Use “New task” to add the first one."
              : "No tasks match this filter."
          }
        />
      ) : (
      <div className="overflow-x-auto">
        {/* The fixed columns come to 73.5rem; the min width keeps 16rem for
            the task name, and narrow windows (or the notes pane) scroll. */}
        <table className="w-full min-w-[89.5rem] table-fixed text-left text-sm">
          <colgroup>
            <col className="w-[4.5rem]" />
            <col />
            <col className="w-[7.5rem]" />
            <col className="w-[11rem]" />
            <col className="w-[13rem]" />
            <col className="w-[12rem]" />
            <col className="w-[6.5rem]" />
            <col className="w-[3.5rem]" />
            <col className="w-[7rem]" />
            <col className="w-[8.5rem]" />
          </colgroup>
          <thead>
            <tr className="border-b">
              <th className="py-3 pr-3">WBS</th>
              <th className="py-3 pr-3">Task</th>
              <th className="py-3 pr-3">Status</th>
              <th className="py-3 pr-3">Due state</th>
              <th className="py-3 pr-3">Dates</th>
              <th className="py-3 pr-3">Predecessors</th>
              <th className="py-3 pr-3">Baseline due</th>
              <th className="py-3 pr-3">Var.</th>
              <th className="py-3 pr-3">Ball in court</th>
              <th className="py-3 pr-4 whitespace-nowrap">%</th>
            </tr>
          </thead>
          <tbody ref={view.listRef}>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={10} className="text-muted-foreground py-4">
                  {tasks.length === 0
                    ? "No tasks yet. Use “New task” to add the first one."
                    : "No tasks match this filter."}
                </td>
              </tr>
            ) : null}
            {view.padTop > 0 ? (
              <tr aria-hidden="true" data-virtual-pad="top">
                <td colSpan={10} style={{ height: view.padTop, padding: 0, border: 0 }} />
              </tr>
            ) : null}
            {rows.slice(view.start, view.end).map(({ task: t, depth, due, variance }) => (
              <tr
                key={t.id}
                ref={view.measure(t.id)}
                data-due-state={due.state}
                data-at-risk={isAtRisk(t) ? "1" : undefined}
                className={cn("border-b align-middle", dueRowClass(due))}
              >
                <td
                  className="text-muted-foreground py-3 pr-3 font-mono text-xs"
                  data-wbs={t.wbs_code ?? ""}
                >
                  {t.wbs_code || "—"}
                </td>
                <td
                  className={cn(
                    "py-3 pr-3",
                    due.state !== "none" && due.state !== "due_soon" && "border-l-destructive border-l-4 pl-2"
                  )}
                  style={depth ? { paddingLeft: depth * 16 } : undefined}
                >
                  <Link
                    href={taskHref(t.id)}
                    scroll={false}
                    className="hover:underline line-clamp-2 break-words"
                    title={t.title}
                  >
                    {depth > 0 ? "↳ " : ""}
                    <ChangedDot taskId={t.id} className="mr-1.5 align-middle" />
                    {t.title}
                    {t.recurrence_id ? (
                      <RecurringMark occurrence={t.occurrence_index != null} className="ml-1 align-middle" />
                    ) : null}
                  </Link>
                  {noteLinks?.[t.id] ? (
                    <FromNoteChip projectId={projectId} link={noteLinks[t.id]!} />
                  ) : null}
                </td>
                <td className="py-3 pr-3">
                  <span className="inline-flex flex-wrap items-center gap-1">
                    <StatusChip status={t.status} />
                    {isAtRisk(t) ? <AtRiskBadge compact /> : null}
                  </span>
                  <WaitingOnLine text={waitingOnLabel(t, byId, today)} className="block max-w-48" />
                </td>
                <td className="py-3 pr-3">
                  <DueBadge info={due} compact />
                </td>
                <td className="py-3 pr-3 text-xs">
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
                        {formatIsoDate(t.start_date)} → {formatIsoDate(t.end_date)}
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
                <td className="py-3 pr-3 text-xs">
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
                    <span className="flex max-w-full flex-col gap-0.5">
                      {(t.dependencies ?? []).length
                        ? t.dependencies.map((d) => {
                            const title = byId.get(d.depends_on_task_id)?.title ?? "?";
                            return (
                              <span
                                key={d.depends_on_task_id}
                                className="truncate"
                                title={`${title} ${formatLink(d)}`}
                              >
                                {title}{" "}
                                <span className="text-muted-foreground">{formatLink(d)}</span>
                              </span>
                            );
                          })
                        : <span className="text-muted-foreground">—</span>}
                      {canWrite && canEditTaskAs(role, actorId, t) ? (
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-foreground w-fit underline"
                          onClick={() => setEditingDeps(t.id)}
                        >
                          Edit
                        </button>
                      ) : null}
                    </span>
                  )}
                </td>
                <td className="py-3 pr-3 text-xs whitespace-nowrap">
                  {formatIsoDate(t.baseline_due)}
                </td>
                <td className="py-3 pr-3 text-xs">
                  <VarianceText days={variance} />
                </td>
                <td className="max-w-0 py-3 pr-3 text-xs">
                  <div className="truncate">
                    <BallInCourtText task={t} />
                  </div>
                </td>
                <td className="py-3 pr-4 whitespace-nowrap">
                  <ProgressFill
                    value={t.progress}
                    layout="inline"
                    breathe={
                      due.state === "overdue" || due.state === "seriously_overdue"
                    }
                    label={
                      t.qty_planned && t.qty_planned > 0
                        ? `${t.qty_measured ?? 0}/${t.qty_planned} ${t.qty_unit ?? ""}`.trim()
                        : `Progress ${t.progress}%`
                    }
                  />
                </td>
              </tr>
            ))}
            {view.padBottom > 0 ? (
              <tr aria-hidden="true" data-virtual-pad="bottom">
                <td colSpan={10} style={{ height: view.padBottom, padding: 0, border: 0 }} />
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      )}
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
          onSeriesChanged={mergeSeries}
          onOpenTask={(id) => setParam("task", id)}
        />
      ) : null}
    </div>
  );
}
