"use client";

import { Plus } from "lucide-react";
import { ProjectToolbar } from "@/components/layout/project-toolbar";
import { BallInCourtDot } from "@/modules/tasks/ball-in-court";
import { PlanBar } from "@/components/plan-bar";
import { plannedTaskPct } from "@/lib/schedule/plan-tone";
import {
  useDeferredValue,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";

import { Can } from "@/components/can";
import { useVirtualRows } from "@/hooks/use-virtual-rows";
import { micaLaneClass } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { usePendingAction } from "@/hooks/use-pending-action";
import { formatDateRange } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useProjectAcl } from "@/modules/projects/project-acl-context";
import { isStaleBuildError } from "@/components/update/stale-build";
import { updateTaskAction } from "@/modules/tasks/actions";
import { isAtRisk } from "@/modules/tasks/at-risk";
import { AtRiskBadge } from "@/modules/tasks/at-risk-badge";
import { DueBadge } from "@/modules/tasks/due-badge";
import { waitingOnLabel } from "@/modules/tasks/dependencies";
import { dueInfo } from "@/modules/tasks/overdue";
import { OverridePrompt, WaitingOnLine } from "@/modules/tasks/dependency-ui";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { canEditTaskAs } from "@/lib/permissions/ui-scope";
import { withSummaryDates } from "@/lib/schedule/summary-dates";
import { TaskDateEditor } from "@/modules/tasks/task-date-editor";
import { NewTaskForm } from "@/modules/tasks/new-task-form";
import { TaskDrawer } from "@/modules/tasks/task-drawer-lazy";
import {
  TaskUndoControls,
  TaskUndoProvider,
  applyTaskUndoResult,
  useRecordTaskUndo,
} from "@/modules/tasks/task-undo";
import type { Task, TaskStatus } from "@/modules/tasks/store";
import { taskHasWords, taskQueryWords } from "@/modules/tasks/task-picker";
import type { PackedTasks } from "@/modules/tasks/task-sync";
import { useLiveTaskList } from "@/modules/tasks/use-live-task-list";

const COLUMNS: { key: TaskStatus; label: string }[] = [
  { key: "todo", label: "To do" },
  { key: "in_progress", label: "In progress" },
  { key: "blocked", label: "Blocked" },
  { key: "done", label: "Done" },
];

const BOARD_STATUS = new Set<TaskStatus>(COLUMNS.map((c) => c.key));

function boardColumn(status: Task["status"] | null | undefined): TaskStatus {
  return status && BOARD_STATUS.has(status) ? status : "todo";
}

type Props = {
  projectId: string;
  /** Packed rows from the page (1.47.0), or plain tasks. */
  initialTasks: Task[] | PackedTasks;
  role: string;
  actorId: string;
  /** YYYY-MM-DD in America/Port_of_Spain. */
  today: string;
};

export function TaskBoard({ projectId, initialTasks, role, actorId, today }: Props) {
  const [tasks, setTasks] = useLiveTaskList(projectId, initialTasks, { ownsRefresh: true });
  return (
    <TaskUndoProvider
      tasks={tasks}
      onApply={(result) => setTasks((list) => applyTaskUndoResult(list, result))}
    >
      <TaskBoardInner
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

function TaskBoardInner({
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
  const [selected, setSelected] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<TaskStatus | null>(null);
  const { canWrite } = useProjectAcl();
  const [editingDates, setEditingDates] = useState<string | null>(null);
  const [pending, start] = usePendingAction();
  const [held, setHeld] = useState<{ taskId: string; status: TaskStatus; message: string } | null>(null);
  const canOverride = roleHasPermission(role, "tasks.manage");
  const recordUndo = useRecordTaskUndo();
  const [find, setFind] = useState("");
  const findDeferred = useDeferredValue(find);
  const findKey = taskQueryWords(findDeferred).join(" ");
  /** One lookup for every card (1.47.0): a search per card took seconds on 5,000 tasks. */
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  function addTask(task: Task) {
    setTasks((list) => [...list, task]);
    setMessage(`Added ${task.title}`);
  }

  const byStatus = useMemo(() => {
    const words = findKey ? findKey.split(" ") : [];
    const map: Record<string, Task[]> = {};
    for (const c of COLUMNS) map[c.key] = [];
    // Summaries show the days their tasks run.
    for (const t of withSummaryDates(tasks)) {
      if (t.status === "cancelled" || t.status === "na") continue;
      if (!taskHasWords(t, words)) continue;
      map[boardColumn(t.status)]!.push(t);
    }
    return map;
  }, [tasks, findKey]);

  function move(task: Task, status: TaskStatus, override_reason?: string) {
    // Show the move at once; the server reply confirms or puts it back.
    const progress = status === "done" ? 100 : task.progress;
    setTasks((list) => list.map((t) => (t.id === task.id ? { ...t, status, progress } : t)));
    start(async () => {
      let res: Awaited<ReturnType<typeof updateTaskAction>>;
      try {
        res = await updateTaskAction({
          taskId: task.id,
          version: task.version,
          status,
          progress,
          override_reason,
        });
      } catch (err) {
        setTasks((list) => list.map((t) => (t.id === task.id ? task : t)));
        setMessage(
          isStaleBuildError(err)
            ? "A new version is available. Refresh the page, then try again."
            : "Couldn't save that move. Check your connection and try again."
        );
        return;
      }
      if (!res.ok) {
        if (res.error === "waiting" || res.error === "override_denied") {
          setHeld({ taskId: task.id, status, message: res.message ?? "Waiting on predecessors" });
        } else {
          setMessage(res.message ?? res.error);
        }
        const back = res.task ?? task;
        setTasks((list) => list.map((t) => (t.id === back.id ? back : t)));
        return;
      }
      setHeld(null);
      recordUndo({
        kind: "move",
        label: `Moved · ${task.title}`,
        taskId: task.id,
        status: task.status,
        progress: task.progress,
      });
      setTasks((list) => list.map((t) => (t.id === res.task.id ? res.task : t)));
      setMessage(`Updated ${res.task.title}`);
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <ProjectToolbar>
        <p className="text-muted-foreground hidden text-sm xl:block">
          Drag a card to change its status.
        </p>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <TaskUndoControls />
          <input
            type="search"
            aria-label="Find a task"
            placeholder="Find a task"
            value={find}
            onChange={(e) => setFind(e.target.value)}
            className="border-input bg-card h-8 w-40 rounded-lg border px-3 text-sm"
          />
          <Can permission="tasks.create" role={role}>
            <Button type="button" size="sm" disabled={adding} onClick={() => setAdding(true)}>
              <Plus className="size-3.5" aria-hidden />
              Add task
            </Button>
          </Can>
        </div>
      </ProjectToolbar>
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
      {message ? <p className="text-sm" role="status">{message}</p> : null}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {COLUMNS.map((col) => (
          <section
            key={col.key}
            aria-label={col.label}
            data-column={col.key}
            className={cn(
              micaLaneClass,
              "min-h-48 p-3",
              over === col.key && "ring-ring ring-2 ring-inset"
            )}
            onDragOver={(e) => {
              if (!dragging || boardColumn(byId.get(dragging)?.status) === col.key) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (over !== col.key) setOver(col.key);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              const task = dragging ? byId.get(dragging) : null;
              setOver(null);
              setDragging(null);
              if (task && boardColumn(task.status) !== col.key) move(task, col.key);
            }}
          >
            <h3 className="mb-3 flex items-center justify-between text-sm font-semibold">
              {col.label}
              <span className="text-muted-foreground font-normal tabular-nums">
                {byStatus[col.key]?.length ?? 0}
              </span>
            </h3>
            <BoardColumnList
              items={byStatus[col.key] ?? []}
              render={(task, measure) => {
                const due = dueInfo(task, today);
                const mayMove =
                  canWrite && !pending && canEditTaskAs(role, actorId, task);
                return (
                <li
                  key={task.id}
                  ref={measure}
                  className={cn("pb-2", dragging === task.id && "opacity-50")}
                  draggable={mayMove && editingDates !== task.id}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", task.title);
                    setDragging(task.id);
                  }}
                  onDragEnd={() => {
                    setDragging(null);
                    setOver(null);
                  }}
                  data-due-state={due.state}
                  data-at-risk={isAtRisk(task) ? "1" : undefined}
                >
                  <button
                    type="button"
                    className={cn(
                      "bg-card hover:bg-muted/50 w-full rounded-lg border border-border p-3 text-left text-sm"
                    )}
                    onClick={() => setSelected(task.id)}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 font-medium break-words">
                        {task.wbs_code ? (
                          <span className="text-muted-foreground mr-1 text-xs tabular-nums">
                            {task.wbs_code}
                          </span>
                        ) : null}
                        {task.title}
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <DueBadge info={due} compact />
                        {isAtRisk(task) ? <AtRiskBadge compact /> : null}
                      </span>
                    </div>
                    {task.parent_id ? (
                      <div className="text-muted-foreground text-xs">
                        ↳ {byId.get(task.parent_id)?.title ?? "Subtask"}
                      </div>
                    ) : null}
                    <div className="text-muted-foreground text-xs">
                      {formatDateRange(task.start_date, task.end_date)}
                    </div>
                    <div className="mt-2 flex items-center gap-3">
                      <PlanBar
                        value={task.progress}
                        planned={plannedTaskPct(task, today)}
                        label={`Progress of ${task.title}`}
                      />
                      <BallInCourtDot task={task} />
                    </div>
                    <WaitingOnLine text={waitingOnLabel(task, byId, today)} className="mt-1 block" />
                  </button>
                  {held?.taskId === task.id ? (
                    <div className="mt-1">
                      <OverridePrompt
                        message={held.message}
                        canOverride={canOverride}
                        pending={pending}
                        onOverride={(reason) => move(task, held.status, reason)}
                        onCancel={() => setHeld(null)}
                      />
                    </div>
                  ) : null}
                  <Can
                    permission="tasks.edit"
                    role={role}
                    scopeNeeded={canEditTaskAs(role, actorId, task) ? "own" : "project"}
                  >
                    {editingDates === task.id ? (
                      <div className="bg-background mt-1 border p-2">
                        <TaskDateEditor
                          task={task}
                          source="board"
                          compact
                          onSaved={(next) => {
                            setTasks((list) => list.map((t) => (t.id === next.id ? next : t)));
                            setMessage(`Updated dates for ${next.title}`);
                          }}
                          onSuccessorsMoved={(moved) => {
                            const byId = new Map(moved.map((m) => [m.id, m]));
                            setTasks((list) => list.map((t) => byId.get(t.id) ?? t));
                            setMessage(`Shifted ${moved.length} successor(s)`);
                          }}
                          onDone={() => setEditingDates(null)}
                          onCancel={() => setEditingDates(null)}
                        />
                      </div>
                    ) : null}
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <select
                        aria-label={`Status of ${task.title}`}
                        disabled={pending}
                        value={boardColumn(task.status)}
                        onChange={(e) => move(task, e.target.value as TaskStatus)}
                        className="border-input bg-card h-7 rounded-md border px-1.5 text-xs"
                      >
                        {COLUMNS.map((c) => (
                          <option key={c.key} value={c.key}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                      {!task.date_locked && editingDates !== task.id ? (
                        <button
                          type="button"
                          className="pm-tap text-muted-foreground hover:text-foreground text-xs underline"
                          onClick={() => setEditingDates(task.id)}
                        >
                          Edit dates
                        </button>
                      ) : null}
                    </div>
                  </Can>
                </li>
                );
              }}
            />
          </section>
        ))}
      </div>
      {selected ? (
        <TaskDrawer
          taskId={selected}
          role={role}
          actorId={actorId}
          today={today}
          projectTasks={tasks}
          onClose={() => setSelected(null)}
          onUpdated={(task) =>
            setTasks((list) => list.map((t) => (t.id === task.id ? task : t)))
          }
          onCreated={addTask}
          onDeleted={(task) => {
            setTasks((list) => list.filter((t) => t.id !== task.id));
            setSelected(null);
            setMessage(`Deleted ${task.title}`);
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * One board column. Long columns draw only the cards near the screen
 * (1.47.0); each card's spacing is padding, so measured heights include it.
 */
function BoardColumnList({
  items,
  render,
}: {
  items: Task[];
  render: (task: Task, measure: (el: HTMLElement | null) => void) => ReactNode;
}) {
  const keys = useMemo(() => items.map((t) => t.id), [items]);
  const view = useVirtualRows<HTMLUListElement>({ keys, estimate: 150, threshold: 120 });
  return (
    <ul ref={view.listRef}>
      {view.padTop > 0 ? <li aria-hidden="true" data-virtual-pad="top" style={{ height: view.padTop }} /> : null}
      {items.slice(view.start, view.end).map((task) => render(task, view.measure(task.id)))}
      {view.padBottom > 0 ? (
        <li aria-hidden="true" data-virtual-pad="bottom" style={{ height: view.padBottom }} />
      ) : null}
    </ul>
  );
}
