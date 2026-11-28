import Link from "next/link";

import type { IncompleteProjectTask } from "@/modules/projects/complete";
import { STATUS_LABEL } from "@/modules/schedule/gantt-model";

const PREVIEW = 8;

type Props = {
  projectId: string;
  tasks: IncompleteProjectTask[];
  count?: number;
};

export function IncompleteTasksList({ projectId, tasks, count }: Props) {
  const total = count ?? tasks.length;
  if (total <= 0) return null;
  const shown = tasks.slice(0, PREVIEW);
  const more = Math.max(0, total - shown.length);
  return (
    <div
      className="border-destructive/40 bg-destructive/5 space-y-2 rounded-none border p-3 text-sm"
      data-testid="complete-incomplete-tasks"
    >
      <p data-testid="complete-incomplete-count">
        Cannot mark complete until all live tasks are done.{" "}
        <span className="font-medium">{total}</span> remaining.
      </p>
      <ul className="space-y-1 text-xs">
        {shown.map((task) => (
          <li key={task.id} className="truncate">
            {task.wbs_code ? `${task.wbs_code} ` : null}
            {task.title}
            {" · "}
            {task.progress}% · {STATUS_LABEL[task.status] ?? task.status}
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <p className="text-muted-foreground text-xs">+{more} more</p>
      ) : null}
      <Link
        href={`/projects/${projectId}/tasks`}
        className="text-xs underline-offset-2 hover:underline"
      >
        Open tasks
      </Link>
    </div>
  );
}
