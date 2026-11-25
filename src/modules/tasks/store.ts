import { randomUUID } from "node:crypto";

export type TaskStatus =
  | "todo"
  | "in_progress"
  | "blocked"
  | "done"
  | "cancelled";

export type TaskPriority = "low" | "medium" | "high" | "critical";

export type Task = {
  id: string;
  org_id: string;
  project_id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignee_id: string | null;
  assignee_name: string | null;
  start_date: string | null;
  end_date: string | null;
  progress: number;
  parent_id: string | null;
  depends_on: string[];
  checklist: { id: string; text: string; done: boolean }[];
  version: number;
  deleted_at: string | null;
  updated_at: string;
};

export type TaskComment = {
  id: string;
  task_id: string;
  author_id: string;
  author_name: string;
  body: string;
  mentions: string[];
  created_at: string;
};

const tasks: Task[] = [];
const comments: TaskComment[] = [];

function addDays(isoDate: string | null, days: number) {
  const base = isoDate ? new Date(isoDate) : new Date();
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

export function createTask(input: {
  org_id: string;
  project_id: string;
  title: string;
  description?: string;
  priority?: TaskPriority;
}) {
  const row: Task = {
    id: randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    title: input.title,
    description: input.description ?? "",
    status: "todo",
    priority: input.priority ?? "medium",
    assignee_id: null,
    assignee_name: null,
    start_date: new Date().toISOString().slice(0, 10),
    end_date: addDays(null, 7),
    progress: 0,
    parent_id: null,
    depends_on: [],
    checklist: [],
    version: 1,
    deleted_at: null,
    updated_at: new Date().toISOString(),
  };
  tasks.push(row);
  return row;
}

export function createTasksFromTemplate(input: {
  org_id: string;
  project_id: string;
  tasks: { title: string; duration_days: number }[];
  start_date: string | null;
}) {
  let cursor = 0;
  const created: Task[] = [];
  for (const t of input.tasks) {
    const start = addDays(input.start_date, cursor);
    const end = addDays(start, t.duration_days);
    const row: Task = {
      id: randomUUID(),
      org_id: input.org_id,
      project_id: input.project_id,
      title: t.title,
      description: "",
      status: "todo",
      priority: "medium",
      assignee_id: null,
      assignee_name: null,
      start_date: start,
      end_date: end,
      progress: 0,
      parent_id: null,
      depends_on: created.length
        ? [created[created.length - 1]!.id]
        : [],
      checklist: [],
      version: 1,
      deleted_at: null,
      updated_at: new Date().toISOString(),
    };
    tasks.push(row);
    created.push(row);
    cursor += t.duration_days;
  }
  return created;
}

export function listTasks(projectId: string) {
  return tasks.filter((t) => t.project_id === projectId && !t.deleted_at);
}

export function listAllTasks() {
  return tasks.filter((t) => !t.deleted_at);
}

export function getTask(id: string) {
  return tasks.find((t) => t.id === id && !t.deleted_at) ?? null;
}

export function updateTask(
  id: string,
  patch: Partial<Task>,
  expectedVersion?: number
): { ok: true; task: Task } | { ok: false; error: string; task?: Task } {
  const task = getTask(id);
  if (!task) return { ok: false, error: "not_found" };
  if (expectedVersion != null && task.version !== expectedVersion) {
    return { ok: false, error: "conflict", task };
  }
  const cleaned = Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined)
  ) as Partial<Task>;
  Object.assign(task, cleaned, {
    version: task.version + 1,
    updated_at: new Date().toISOString(),
  });
  return { ok: true, task };
}

export function addComment(input: {
  task_id: string;
  author_id: string;
  author_name: string;
  body: string;
}) {
  const mentions = Array.from(
    input.body.matchAll(/@([A-Za-z0-9._-]+)/g),
    (m) => m[1]!
  );
  const row: TaskComment = {
    id: randomUUID(),
    task_id: input.task_id,
    author_id: input.author_id,
    author_name: input.author_name,
    body: input.body,
    mentions,
    created_at: new Date().toISOString(),
  };
  comments.push(row);
  return row;
}

export function listComments(taskId: string) {
  return comments.filter((c) => c.task_id === taskId);
}

export function _seedTasks(rows: Task[]) {
  tasks.push(...rows);
}
