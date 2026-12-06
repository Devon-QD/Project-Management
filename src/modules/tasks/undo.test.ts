import { beforeEach, describe, expect, it, vi } from "vitest";

const session = {
  sub: "user-1",
  email: "pm@example.com",
  full_name: "Pat Manager",
  org_id: "org-1",
  role_name: "Project Manager",
  status: "active",
};

const { audit, denied, deniedKeys } = vi.hoisted(() => ({
  audit: [] as Record<string, unknown>[],
  denied: { value: false },
  deniedKeys: new Set<string>(),
}));

vi.mock("@/modules/auth/actions", () => ({
  requireSession: async () => session,
}));
vi.mock("@/lib/permissions/check", () => ({
  requirePermission: async (_s: unknown, key: string) => {
    if (denied.value || deniedKeys.has(key)) throw new Error(`Permission denied: ${key}`);
  },
}));
vi.mock("@/lib/audit/log", () => ({
  logAudit: async (row: Record<string, unknown>) => {
    audit.push(row);
  },
}));
vi.mock("@/lib/events/emit", () => ({
  emitEvent: async () => {},
}));
vi.mock("@/modules/notifications/engine", () => ({
  notifyTaskUpdated: async () => {},
}));
vi.mock("@/modules/mentions/service", () => ({
  processMentions: async () => [],
}));
vi.mock("@/lib/auth/local-users", () => ({
  listLocalUsers: () => [
    {
      id: "user-2",
      org_id: "org-1",
      email: "site@example.com",
      full_name: "Site One",
      status: "active",
    },
  ],
}));

import { createProjectFromWizard } from "@/modules/projects/store";
import {
  changeTaskDatesAction,
  createTaskAction,
  deleteTaskAction,
  restoreTaskAction,
  setAssigneeAction,
  updateTaskAction,
} from "@/modules/tasks/actions";
import {
  canSafelyDeleteTask,
  createTask,
  deleteBlockReason,
  getTask,
  getTaskIncludingDeleted,
  listTasks,
  updateTask,
} from "@/modules/tasks/store";
import {
  invertUndo,
  pushUndoEntry,
  UNDO_LIMIT,
  type TaskUndoEntry,
} from "@/modules/tasks/undo";

function form(fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

function newProject() {
  return createProjectFromWizard({
    org_id: "org-1",
    name: "Undo test project",
    creator: { id: "user-1", name: "Pat Manager" },
  }).project;
}

async function seedTask(title = "Site setup") {
  const project = newProject();
  const res = await createTaskAction(
    form({
      project_id: project.id,
      title,
      start_date: "2026-12-01",
      end_date: "2026-12-08",
    })
  );
  if (!res.ok) throw new Error("setup failed");
  return res.task;
}

function versions(...tasks: { id: string; version: number }[]) {
  return new Map(tasks.map((t) => [t.id, t.version]));
}

describe("pushUndoEntry", () => {
  it("keeps the last N entries", () => {
    const stack: TaskUndoEntry[] = [];
    let next = stack;
    for (let i = 0; i < UNDO_LIMIT + 3; i += 1) {
      next = pushUndoEntry(next, {
        kind: "create",
        label: `Created · ${i}`,
        taskId: `t-${i}`,
      });
    }
    expect(next).toHaveLength(UNDO_LIMIT);
    expect(next[0]?.label).toBe("Created · 3");
    expect(next.at(-1)?.label).toBe(`Created · ${UNDO_LIMIT + 2}`);
  });
});

describe("delete / restore", () => {
  beforeEach(() => {
    audit.length = 0;
    denied.value = false;
    deniedKeys.clear();
  });

  it("soft-deletes a live task and restores it", async () => {
    const task = await seedTask();
    expect(canSafelyDeleteTask(task.id)).toBe(true);
    const del = await deleteTaskAction({ taskId: task.id, version: task.version });
    expect(del.ok).toBe(true);
    expect(getTask(task.id)).toBeNull();
    expect(getTaskIncludingDeleted(task.id)?.deleted_at).toBeTruthy();

    const restored = await restoreTaskAction({ taskId: task.id });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(getTask(task.id)?.id).toBe(task.id);
    expect(restored.task.deleted_at).toBeNull();
  });

  it("refuses children, locked, time-bar and contract tasks", async () => {
    const project = newProject();
    const parent = createTask({
      org_id: "org-1",
      project_id: project.id,
      title: "Parent",
    });
    createTask({
      org_id: "org-1",
      project_id: project.id,
      title: "Child",
      parent_id: parent.id,
    });
    expect(deleteBlockReason(parent.id)).toBe("has_children");

    const locked = createTask({
      org_id: "org-1",
      project_id: project.id,
      title: "Locked",
    });
    updateTask(locked.id, { date_locked: true });
    expect(deleteBlockReason(locked.id)).toBe("date_locked");

    const bar = createTask({
      org_id: "org-1",
      project_id: project.id,
      title: "Time bar",
    });
    updateTask(bar.id, { is_time_bar: true });
    expect(deleteBlockReason(bar.id)).toBe("time_bar");

    const contract = createTask({
      org_id: "org-1",
      project_id: project.id,
      title: "FIDIC notice",
    });
    updateTask(contract.id, { contract_id: "c1", auto_generated: true });
    expect(deleteBlockReason(contract.id)).toBe("contract");
    expect(canSafelyDeleteTask(contract.id)).toBe(false);
  });
});

describe("invertUndo via existing actions", () => {
  beforeEach(() => {
    audit.length = 0;
    denied.value = false;
    deniedKeys.clear();
  });

  it("restores dates through changeTaskDatesAction", async () => {
    const task = await seedTask("Pour slab");
    const previous = { start_date: task.start_date, end_date: task.end_date };
    const moved = await changeTaskDatesAction({
      taskId: task.id,
      version: task.version,
      start_date: "2026-12-10",
      end_date: "2026-12-17",
      reason: "Crane delay",
      source: "gantt",
    });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;

    const undone = await invertUndo(
      {
        kind: "dates",
        label: "Dates · Pour slab",
        source: "gantt",
        items: [
          {
            taskId: task.id,
            start_date: previous.start_date,
            end_date: previous.end_date,
          },
        ],
      },
      versions(moved.task)
    );
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(undone.upsert[0]).toMatchObject({
      start_date: "2026-12-01",
      end_date: "2026-12-08",
    });
    expect(getTask(task.id)?.start_date).toBe("2026-12-01");
  });

  it("restores status and board moves through updateTaskAction", async () => {
    const task = await seedTask();
    const moved = await updateTaskAction({
      taskId: task.id,
      version: task.version,
      status: "in_progress",
    });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;

    const undone = await invertUndo(
      {
        kind: "move",
        label: `Moved · ${task.title}`,
        taskId: task.id,
        status: "todo",
        progress: 0,
      },
      versions(moved.task)
    );
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(undone.upsert[0]).toMatchObject({ status: "todo", progress: 0 });
  });

  it("restores assignee through setAssigneeAction", async () => {
    const task = await seedTask();
    const assigned = await setAssigneeAction({
      taskId: task.id,
      version: task.version,
      userId: "user-2",
    });
    expect(assigned.ok).toBe(true);
    if (!assigned.ok) return;
    expect(assigned.task.assignee_name).toBe("Site One");

    const undone = await invertUndo(
      {
        kind: "assignee",
        label: `Assignee · ${task.title}`,
        taskId: task.id,
        field: "assignee",
        userId: null,
      },
      versions(assigned.task)
    );
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(undone.upsert[0]?.assignee_id).toBeNull();
  });

  it("undoes create by deleting and undoes delete by restoring", async () => {
    const task = await seedTask("Temp fence");
    const afterCreate = await invertUndo(
      { kind: "create", label: "Created · Temp fence", taskId: task.id },
      versions(task)
    );
    expect(afterCreate.ok).toBe(true);
    if (!afterCreate.ok) return;
    expect(afterCreate.removeIds).toEqual([task.id]);
    expect(getTask(task.id)).toBeNull();
    expect(listTasks(task.project_id).some((t) => t.id === task.id)).toBe(false);

    const afterDelete = await invertUndo(
      { kind: "delete", label: "Deleted · Temp fence", taskId: task.id },
      new Map()
    );
    expect(afterDelete.ok).toBe(true);
    if (!afterDelete.ok) return;
    expect(afterDelete.upsert[0]?.id).toBe(task.id);
    expect(getTask(task.id)?.deleted_at).toBeNull();
  });

  it("undoes and redoes a save in the Gantt table (1.33)", async () => {
    const task = await seedTask("Kerbs");
    const { applyGridEditsAction } = await import("@/modules/schedule/grid-actions");
    const saved = await applyGridEditsAction({
      projectId: task.project_id,
      ops: [{ op: "title", taskId: task.id, title: "Kerbs and channels" }],
    });
    if (!saved.ok) throw new Error(saved.message);
    const entry: TaskUndoEntry = { kind: "grid", label: "rename", projectId: task.project_id, ops: saved.undo };
    const undone = await invertUndo(entry, new Map());
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(getTask(task.id)?.title).toBe("Kerbs");
    expect(undone.message).toBe("Undid rename");
    expect(undone.redo?.kind).toBe("grid");
    const redone = await invertUndo(undone.redo!, new Map(), "Redid");
    expect(redone.ok).toBe(true);
    expect(getTask(task.id)?.title).toBe("Kerbs and channels");
    expect(redone.ok && redone.message).toBe("Redid rename");
  });
});
