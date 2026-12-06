"use client";

import { useMemo, useState, type Dispatch, type SetStateAction } from "react";

import { Can } from "@/components/can";
import { micaLaneClass } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { usePendingAction } from "@/hooks/use-pending-action";
import { cn } from "@/lib/utils";
import { isStaleBuildError } from "@/components/update/stale-build";
import { updateTaskAction } from "@/modules/tasks/actions";
import { BallInCourtText } from "@/modules/tasks/ball-in-court";
import { isAtRisk } from "@/modules/tasks/at-risk";
import { AtRiskBadge } from "@/modules/tasks/at-risk-badge";
import { DueBadge, dueRowClass } from "@/modules/tasks/due-badge";
import { dueInfo } from "@/modules/tasks/overdue";
import { OverridePrompt, WaitingOnText } from "@/modules/tasks/dependency-ui";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { canEditTaskAs } from "@/lib/permissions/ui-scope";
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
  initialTasks: Task[];
  role: string;
  actorId: string;
  /** YYYY-MM-DD in America/Port_of_Spain. */
  today: string;
};

export function TaskBoard({ projectId, initialTasks, role, actorId, today }: Props) {
  const [tasks, setTasks] = useLiveTaskList(projectId, initialTasks);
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
  const [editingDates, setEditingDates] = useState<string | null>(null);
  const [pending, start] = usePendingAction();
  const [held, setHeld] = useState<{ taskId: string; status: TaskStatus; message: string } | null>(null);
  const canOverride = roleHasPermission(role, "tasks.manage");
  const recordUndo = useRecordTaskUndo();

  function addTask(task: Task) {
    setTasks((list) => [...list, task]);
    setMessage(`Added ${task.title}`);
  }

  const byStatus = useMemo(() => {
    const map: Record<string, Task[]> = {};
    for (const c of COLUMNS) map[c.key] = [];
    for (const t of tasks) {
      if (t.status === "cancelled" || t.status === "na") continue;
      map[boardColumn(t.status)]!.push(t);
    }
    return map;
  }, [tasks]);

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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground text-xs">Project {projectId}</p>
        <div className="flex flex-wrap items-center gap-2">
          <TaskUndoControls />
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
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {COLUMNS.map((col) => (
          <div key={col.key} className={cn(micaLaneClass, "min-h-48 p-3")}>
            <h3 className="mb-3 text-sm font-semibold">{col.label}</h3>
            <ul className="space-y-2">
              {(byStatus[col.key] ?? []).map((task) => {
                const due = dueInfo(task, today);
                const late = due.state === "overdue" || due.state === "seriously_overdue";
                return (
                <li key={task.id} data-due-state={due.state} data-at-risk={isAtRisk(task) ? "1" : undefined}>
                  <button
                    type="button"
                    className={cn(
                      "bg-card hover:bg-muted/50 w-full rounded-md border border-border p-3 text-left text-sm shadow-[0_1px_2px_rgba(24,24,27,0.06)]",
                      late && "border-destructive border-l-4",
                      dueRowClass(due)
                    )}
                    onClick={() => setSelected(task.id)}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium">
                        {task.wbs_code ? (
                          <span className="text-muted-foreground mr-1 font-mono text-xs tabular-nums">
                            {task.wbs_code}
                          </span>
                        ) : null}
                        {task.title}
                      </span>
                      <span className="flex flex-col items-end gap-1">
                        <DueBadge info={due} />
                        {isAtRisk(task) ? <AtRiskBadge compact /> : null}
                      </span>
                    </div>
                    {task.parent_id ? (
                      <div className="text-muted-foreground text-xs">
                        ↳ {tasks.find((t) => t.id === task.parent_id)?.title ?? "Subtask"}
                      </div>
                    ) : null}
                    <div className="text-muted-foreground text-xs">
                      {task.start_date ?? "—"} → {task.end_date ?? "—"}
                    </div>
                    <div className="text-muted-foreground text-xs">
                      Ball in court: <BallInCourtText task={task} />
                    </div>
                    <div className="text-muted-foreground text-xs">
                      {task.progress}% · v{task.version}
                    </div>
                    <WaitingOnText task={task} tasks={tasks} today={today} className="mt-1 block" />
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
                    <div className="mt-1 flex flex-wrap gap-1">
                      {!task.date_locked && editingDates !== task.id ? (
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-foreground text-[10px] underline"
                          onClick={() => setEditingDates(task.id)}
                        >
                          Edit dates
                        </button>
                      ) : null}
                      {COLUMNS.filter((c) => c.key !== task.status).map((c) => (
                        <button
                          key={c.key}
                          type="button"
                          disabled={pending}
                          className="text-muted-foreground hover:text-foreground text-[10px] underline"
                          onClick={() => move(task, c.key)}
                        >
                          → {c.label}
                        </button>
                      ))}
                    </div>
                  </Can>
                </li>
                );
              })}
            </ul>
          </div>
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
