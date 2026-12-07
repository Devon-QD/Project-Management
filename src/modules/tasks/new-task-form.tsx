"use client";

import { useMemo, useState } from "react";

import { MentionTextarea } from "@/components/mentions/mention-textarea";
import { Button } from "@/components/ui/button";
import {
  CardFooter,
  densePadClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { usePendingAction } from "@/hooks/use-pending-action";
import { cn } from "@/lib/utils";
import { createTaskAction } from "@/modules/tasks/actions";
import { TASK_PRIORITIES } from "@/modules/tasks/schemas";
import { useRecordTaskUndo } from "@/modules/tasks/task-undo";
import { orderTasksTree, type Task } from "@/modules/tasks/store";
import { TaskPicker } from "@/modules/tasks/task-picker";

const fieldClass =
  "border-input bg-background h-8 rounded-md border px-2 text-sm";

type Props = {
  projectId: string;
  tasks: Task[];
  /** Locks the parent select to this task (used by "Add subtask"). */
  parentId?: string;
  onCreated: (task: Task) => void;
  onCancel: () => void;
};

export function NewTaskForm({
  projectId,
  tasks,
  parentId,
  onCreated,
  onCancel,
}: Props) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = usePendingAction();
  const recordUndo = useRecordTaskUndo();
  const today = new Date().toISOString().slice(0, 10);
  const parent = parentId ? tasks.find((t) => t.id === parentId) : null;
  const [pickedParent, setPickedParent] = useState("");
  /** Schedule order for the parent picker (type to search, 1.47.0). */
  const ordered = useMemo(
    () => (parentId ? [] : orderTasksTree(tasks).map((r) => r.task)),
    [tasks, parentId]
  );

  return (
    <form
      aria-label={parentId ? "New subtask" : "New task"}
      className={cn(
        floatSurfaceClass,
        densePadClass,
        "grid gap-3 rounded-lg sm:grid-cols-2"
      )}
      action={(fd) =>
        start(async () => {
          setError(null);
          const res = await createTaskAction(fd);
          if (!res.ok) {
            setError(res.error);
            return;
          }
          recordUndo({
            kind: "create",
            label: `Created · ${res.task.title}`,
            taskId: res.task.id,
          });
          onCreated(res.task);
        })
      }
    >
      <input type="hidden" name="project_id" value={projectId} />
      <label className="flex flex-col gap-1 text-xs sm:col-span-2">
        <span className="text-muted-foreground font-medium">
          {parentId ? "Subtask title" : "Task title"}
        </span>
        <input
          name="title"
          required
          maxLength={200}
          autoFocus
          placeholder="e.g. Install site hoarding"
          className={fieldClass}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs sm:col-span-2">
        <span className="text-muted-foreground font-medium">
          Description (optional)
        </span>
        <MentionTextarea
          name="description"
          projectId={projectId}
          rows={2}
          maxLength={4000}
          placeholder="Details — type @ to mention someone"
          className="bg-background"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-muted-foreground font-medium">Priority</span>
        <select name="priority" defaultValue="medium" className={fieldClass}>
          {TASK_PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {p[0]!.toUpperCase() + p.slice(1)}
            </option>
          ))}
        </select>
      </label>
      {parentId ? (
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground font-medium">Parent task</span>
          <input type="hidden" name="parent_id" value={parentId} />
          <span className={`${fieldClass} bg-muted/40 flex items-center`}>
            {parent?.title ?? "Selected task"}
          </span>
        </label>
      ) : (
        <div className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground font-medium" aria-hidden="true">
            Parent task
          </span>
          <input type="hidden" name="parent_id" value={pickedParent} />
          {/* Type to search: a drop-down of every task took seconds to open on big projects (1.47.0). */}
          <TaskPicker
            label="Parent task"
            tasks={ordered}
            value={pickedParent}
            onChange={setPickedParent}
            noneLabel="— None (top level) —"
          />
        </div>
      )}
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-muted-foreground font-medium">Start</span>
        <input
          name="start_date"
          type="date"
          defaultValue={parent?.start_date ?? today}
          className={fieldClass}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-muted-foreground font-medium">
          End (default start + 7 days)
        </span>
        <input name="end_date" type="date" className={fieldClass} />
      </label>
      {error ? (
        <p role="alert" className="text-destructive text-sm sm:col-span-2">
          {error}
        </p>
      ) : null}
      <CardFooter className="mt-0 sm:col-span-2">
        <Button
          type="submit"
          size="sm"
          className="rounded-md"
          disabled={pending}
        >
          {pending ? "Adding…" : parentId ? "Add subtask" : "Add task"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="rounded-md"
          onClick={onCancel}
          disabled={pending}
        >
          Cancel
        </Button>
      </CardFooter>
    </form>
  );
}
