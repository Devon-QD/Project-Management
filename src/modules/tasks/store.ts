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

/**
 * Share task memory across RSC + server-action bundles (see projects store).
 */
type TasksMemory = {
  tasks: Task[];
  comments: TaskComment[];
};

const TASKS_KEY = "__pmTuTasks";
const TASKS_SYMBOL = Symbol.for("pm-tu.tasks");

type TasksGlobal = typeof globalThis & {
  [TASKS_KEY]?: TasksMemory;
  [TASKS_SYMBOL]?: TasksMemory;
};

function tasksMemory(): TasksMemory {
  const g = globalThis as TasksGlobal;
  const existing = g[TASKS_SYMBOL] ?? g[TASKS_KEY];
  if (existing) {
    g[TASKS_SYMBOL] = existing;
    g[TASKS_KEY] = existing;
    return existing;
  }
  const mem: TasksMemory = { tasks: [], comments: [] };
  g[TASKS_SYMBOL] = mem;
  g[TASKS_KEY] = mem;
  return mem;
}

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
  parent_id?: string | null;
  start_date?: string | null;
  end_date?: string | null;
}) {
  const parentId = input.parent_id ?? null;
  if (parentId) {
    const parent = getTask(parentId);
    if (!parent || parent.project_id !== input.project_id) {
      throw new Error("invalid_parent");
    }
  }
  const start =
    input.start_date ?? new Date().toISOString().slice(0, 10);
  const end = input.end_date ?? addDays(start, 7);
  const row: Task = {
    id: crypto.randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    title: input.title.trim(),
    description: input.description ?? "",
    status: "todo",
    priority: input.priority ?? "medium",
    assignee_id: null,
    assignee_name: null,
    start_date: start,
    end_date: end,
    progress: 0,
    parent_id: parentId,
    depends_on: [],
    checklist: [],
    version: 1,
    deleted_at: null,
    updated_at: new Date().toISOString(),
  };
  tasksMemory().tasks.push(row);
  return row;
}

/** Depth-first WBS order for nested tasks. Orphans (missing parent) stay at root. */
export function orderTasksTree(
  rows: Task[]
): { task: Task; depth: number }[] {
  const byParent = new Map<string | null, Task[]>();
  for (const t of rows) {
    const key = t.parent_id;
    const list = byParent.get(key) ?? [];
    list.push(t);
    byParent.set(key, list);
  }
  const out: { task: Task; depth: number }[] = [];
  const seen = new Set<string>();
  function walk(parentId: string | null, depth: number) {
    for (const t of byParent.get(parentId) ?? []) {
      out.push({ task: t, depth });
      seen.add(t.id);
      walk(t.id, depth + 1);
    }
  }
  walk(null, 0);
  for (const t of rows) {
    if (!seen.has(t.id)) out.push({ task: t, depth: 0 });
  }
  return out;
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
      id: crypto.randomUUID(),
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
    tasksMemory().tasks.push(row);
    created.push(row);
    cursor += t.duration_days;
  }
  return created;
}

export function listTasks(projectId: string) {
  return tasksMemory().tasks.filter(
    (t) => t.project_id === projectId && !t.deleted_at
  );
}

export function listAllTasks() {
  return tasksMemory().tasks.filter((t) => !t.deleted_at);
}

export function getTask(id: string) {
  return (
    tasksMemory().tasks.find((t) => t.id === id && !t.deleted_at) ?? null
  );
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
    id: crypto.randomUUID(),
    task_id: input.task_id,
    author_id: input.author_id,
    author_name: input.author_name,
    body: input.body,
    mentions,
    created_at: new Date().toISOString(),
  };
  tasksMemory().comments.push(row);
  return row;
}

export function listComments(taskId: string) {
  return tasksMemory().comments.filter((c) => c.task_id === taskId);
}

/** Keep denormalized assignee/author labels in sync when an admin renames a user. */
export function renameUserDisplayNamesInTasks(
  userId: string,
  full_name: string
) {
  let updated = 0;
  const mem = tasksMemory();
  for (const task of mem.tasks) {
    if (task.assignee_id === userId && task.assignee_name !== full_name) {
      task.assignee_name = full_name;
      updated += 1;
    }
  }
  for (const comment of mem.comments) {
    if (comment.author_id === userId && comment.author_name !== full_name) {
      comment.author_name = full_name;
      updated += 1;
    }
  }
  return updated;
}

export function _seedTasks(rows: Task[]) {
  tasksMemory().tasks.push(...rows);
}
