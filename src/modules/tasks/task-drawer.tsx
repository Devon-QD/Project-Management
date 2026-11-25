"use client";

import { useEffect, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  addCommentAction,
  getTaskDrawerAction,
  updateTaskAction,
} from "@/modules/tasks/actions";
import type { Task, TaskComment } from "@/modules/tasks/store";

type Props = {
  taskId: string;
  role: string;
  onClose: () => void;
  onUpdated: (task: Task) => void;
};

export function TaskDrawer({ taskId, role, onClose, onUpdated }: Props) {
  const [task, setTask] = useState<Task | null>(null);
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [body, setBody] = useState("");
  const [checkText, setCheckText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    start(async () => {
      const data = await getTaskDrawerAction(taskId);
      if (data) {
        setTask(data.task);
        setComments(data.comments);
      }
    });
  }, [taskId]);

  if (!task) {
    return (
      <div className="bg-background fixed inset-y-0 right-0 z-40 w-full max-w-md border-l p-6 shadow-lg">
        Loading…
      </div>
    );
  }

  const canEdit = role !== "Viewer";

  return (
    <div className="bg-background fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l shadow-lg">
      <div className="flex items-start justify-between border-b p-4">
        <div>
          <h2 className="font-heading text-lg font-semibold">{task.title}</h2>
          <p className="text-muted-foreground text-xs">
            v{task.version} · {task.status}
          </p>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto p-4">
        {error ? <p className="text-destructive text-sm">{error}</p> : null}

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Progress</h3>
          <Input
            type="number"
            min={0}
            max={100}
            defaultValue={task.progress}
            disabled={!canEdit || pending}
            onBlur={(e) => {
              const progress = Number(e.target.value);
              start(async () => {
                const res = await updateTaskAction({
                  taskId: task.id,
                  version: task.version,
                  progress,
                });
                if (!res.ok) {
                  setError(res.message ?? res.error);
                  if (res.task) setTask(res.task);
                  return;
                }
                setTask(res.task);
                onUpdated(res.task);
              });
            }}
          />
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Checklist</h3>
          <ul className="space-y-1 text-sm">
            {task.checklist.map((item) => (
              <li key={item.id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={item.done}
                  disabled={!canEdit}
                  onChange={() => {
                    const checklist = task.checklist.map((c) =>
                      c.id === item.id ? { ...c, done: !c.done } : c
                    );
                    start(async () => {
                      const res = await updateTaskAction({
                        taskId: task.id,
                        version: task.version,
                        checklist,
                      });
                      if (res.ok) {
                        setTask(res.task);
                        onUpdated(res.task);
                      } else {
                        setError(res.message ?? res.error);
                      }
                    });
                  }}
                />
                <span className={item.done ? "line-through opacity-60" : ""}>
                  {item.text}
                </span>
              </li>
            ))}
          </ul>
          {canEdit ? (
            <div className="flex gap-2">
              <Input
                value={checkText}
                onChange={(e) => setCheckText(e.target.value)}
                placeholder="Add item"
              />
              <Button
                type="button"
                size="sm"
                disabled={!checkText.trim()}
                onClick={() => {
                  const checklist = [
                    ...task.checklist,
                    {
                      id: crypto.randomUUID(),
                      text: checkText.trim(),
                      done: false,
                    },
                  ];
                  setCheckText("");
                  start(async () => {
                    const res = await updateTaskAction({
                      taskId: task.id,
                      version: task.version,
                      checklist,
                    });
                    if (res.ok) {
                      setTask(res.task);
                      onUpdated(res.task);
                    }
                  });
                }}
              >
                Add
              </Button>
            </div>
          ) : null}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Comments</h3>
          <ul className="space-y-2 text-sm">
            {comments.map((c) => (
              <li key={c.id} className="border-b pb-2">
                <div className="font-medium">{c.author_name}</div>
                <div>{c.body}</div>
                {c.mentions.length ? (
                  <div className="text-muted-foreground text-xs">
                    Mentions: {c.mentions.join(", ")}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          {canEdit ? (
            <form
              className="grid gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await addCommentAction(fd);
                  if (res.ok) {
                    setComments((c) => [...c, res.comment]);
                    setBody("");
                  }
                })
              }
            >
              <input type="hidden" name="task_id" value={task.id} />
              <textarea
                name="body"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="border-input bg-background min-h-20 rounded-md border p-2 text-sm"
                placeholder="Comment — use @name to mention"
                required
              />
              <Button type="submit" size="sm" disabled={pending}>
                Post
              </Button>
            </form>
          ) : null}
        </section>
      </div>
    </div>
  );
}
