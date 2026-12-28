"use client";


import { PersonDot } from "@/components/person-dot";
import { useMentionDirectory } from "@/components/mentions/mention-directory";
import { usePendingAction } from "@/hooks/use-pending-action";
import { setAssigneeAction, setBallInCourtAction } from "@/modules/tasks/actions";
import { ballInCourt } from "@/modules/tasks/overdue";
import { useRecordTaskUndo } from "@/modules/tasks/task-undo";
import type { Task } from "@/modules/tasks/store";

/** "Who must act now" label: explicit holder, else assignee. */
export function BallInCourtText({ task }: { task: Task }) {
  const { byId } = useMentionDirectory();
  const bic = ballInCourt(task);
  if (!bic.id) return <span className="text-muted-foreground">Unassigned</span>;
  const name = byId.get(bic.id)?.name ?? bic.name ?? "Unknown";
  return (
    <span title={bic.explicit ? "Ball in court" : "Ball in court (assignee)"}>
      {name}
    </span>
  );
}

/** The same person as two letters. */
export function BallInCourtDot({ task, className }: { task: Task; className?: string }) {
  const { byId } = useMentionDirectory();
  const bic = ballInCourt(task);
  if (!bic.id) return null;
  return <PersonDot name={byId.get(bic.id)?.name ?? bic.name ?? "Unknown"} className={className} />;
}

export function BallInCourtSelect({
  task,
  disabled,
  onSaved,
  onError,
}: {
  task: Task;
  disabled?: boolean;
  onSaved: (task: Task) => void;
  onError: (message: string) => void;
}) {
  const { users } = useMentionDirectory();
  const [pending, run] = usePendingAction();
  const recordUndo = useRecordTaskUndo();
  const assigneeName = task.assignee_name ?? "Unassigned";
  return (
    <select
      aria-label="Ball in court"
      className="border-input bg-background h-8 w-full rounded-md border px-2 text-sm"
      value={task.ball_in_court_id ?? ""}
      disabled={disabled || pending}
      onChange={(e) => {
        const userId = e.target.value || null;
        const previous = task.ball_in_court_id ?? null;
        run(async () => {
          const res = await setBallInCourtAction({
            taskId: task.id,
            version: task.version,
            userId,
          });
          if (!res.ok) {
            onError(res.message);
            if (res.task) onSaved(res.task);
            return;
          }
          recordUndo({
            kind: "assignee",
            label: `Assignee · ${task.title}`,
            taskId: task.id,
            field: "ball_in_court",
            userId: previous,
          });
          onSaved(res.task);
        });
      }}
    >
      <option value="">Assignee ({assigneeName})</option>
      {users
        .filter((u) => u.active || u.id === task.ball_in_court_id)
        .map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}
    </select>
  );
}

export function AssigneeSelect({
  task,
  disabled,
  onSaved,
  onError,
}: {
  task: Task;
  disabled?: boolean;
  onSaved: (task: Task) => void;
  onError: (message: string) => void;
}) {
  const { users } = useMentionDirectory();
  const [pending, run] = usePendingAction();
  const recordUndo = useRecordTaskUndo();
  return (
    <select
      aria-label="Assignee"
      className="border-input bg-background h-8 w-full rounded-md border px-2 text-sm"
      value={task.assignee_id ?? ""}
      disabled={disabled || pending}
      onChange={(e) => {
        const userId = e.target.value || null;
        const previous = task.assignee_id ?? null;
        run(async () => {
          const res = await setAssigneeAction({
            taskId: task.id,
            version: task.version,
            userId,
          });
          if (!res.ok) {
            onError(res.message);
            if (res.task) onSaved(res.task);
            return;
          }
          recordUndo({
            kind: "assignee",
            label: `Assignee · ${task.title}`,
            taskId: task.id,
            field: "assignee",
            userId: previous,
          });
          onSaved(res.task);
        });
      }}
    >
      <option value="">Unassigned</option>
      {users
        .filter((u) => u.active || u.id === task.assignee_id)
        .map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}
    </select>
  );
}
