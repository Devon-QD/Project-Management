"use client";

import { useMemo, useState, useTransition } from "react";

import { Can } from "@/components/can";
import { updateTaskAction } from "@/modules/tasks/actions";
import { TaskDrawer } from "@/modules/tasks/task-drawer";
import type { Task, TaskStatus } from "@/modules/tasks/store";

const COLUMNS: { key: TaskStatus; label: string }[] = [
  { key: "todo", label: "To do" },
  { key: "in_progress", label: "In progress" },
  { key: "blocked", label: "Blocked" },
  { key: "done", label: "Done" },
];

type Props = {
  projectId: string;
  initialTasks: Task[];
  canEdit: boolean;
  role: string;
};

export function TaskBoard({ projectId, initialTasks, role }: Props) {
  const [tasks, setTasks] = useState(initialTasks);
  const [selected, setSelected] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const byStatus = useMemo(() => {
    const map: Record<string, Task[]> = {};
    for (const c of COLUMNS) map[c.key] = [];
    for (const t of tasks) {
      (map[t.status] ?? (map[t.status] = [])).push(t);
    }
    return map;
  }, [tasks]);

  function move(task: Task, status: TaskStatus) {
    start(async () => {
      const res = await updateTaskAction({
        taskId: task.id,
        version: task.version,
        status,
        progress: status === "done" ? 100 : task.progress,
      });
      if (!res.ok) {
        setMessage(res.message ?? res.error);
        if (res.task) {
          setTasks((list) => list.map((t) => (t.id === res.task!.id ? res.task! : t)));
        }
        return;
      }
      setTasks((list) => list.map((t) => (t.id === res.task.id ? res.task : t)));
      setMessage(`Updated ${res.task.title}`);
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground text-xs">Project {projectId}</p>
      {message ? <p className="text-sm">{message}</p> : null}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {COLUMNS.map((col) => (
          <div key={col.key} className="bg-muted/30 min-h-48 rounded-lg p-3">
            <h3 className="mb-3 text-sm font-semibold">{col.label}</h3>
            <ul className="space-y-2">
              {(byStatus[col.key] ?? []).map((task) => (
                <li key={task.id}>
                  <button
                    type="button"
                    className="bg-background hover:bg-muted/50 w-full rounded-md border p-3 text-left text-sm"
                    onClick={() => setSelected(task.id)}
                  >
                    <div className="font-medium">{task.title}</div>
                    <div className="text-muted-foreground text-xs">
                      {task.progress}% · v{task.version}
                    </div>
                  </button>
                  <Can permission="tasks.edit" role={role}>
                    <div className="mt-1 flex flex-wrap gap-1">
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
              ))}
            </ul>
          </div>
        ))}
      </div>
      {selected ? (
        <TaskDrawer
          taskId={selected}
          role={role}
          onClose={() => setSelected(null)}
          onUpdated={(task) =>
            setTasks((list) => list.map((t) => (t.id === task.id ? task : t)))
          }
        />
      ) : null}
    </div>
  );
}
