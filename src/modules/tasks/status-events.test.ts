import { describe, expect, it, vi } from "vitest";

vi.mock("@/modules/auth/actions", () => ({
  requireSession: async () => ({
    sub: "user-1",
    email: "pm@example.com",
    full_name: "Pat Manager",
    org_id: "org-1",
    role_name: "Project Manager",
    status: "active",
  }),
}));
vi.mock("@/lib/permissions/check", () => ({
  requirePermission: async () => undefined,
}));
vi.mock("@/lib/audit/log", () => ({
  logAudit: async () => undefined,
}));
vi.mock("@/lib/events/emit", () => ({
  emitEvent: async () => undefined,
}));
vi.mock("@/modules/notifications/engine", () => ({
  notifyTaskUpdated: async () => undefined,
}));
vi.mock("@/modules/mentions/service", () => ({
  processMentions: async () => [],
}));

import { createProjectFromWizard } from "@/modules/projects/store";
import { updateTaskAction } from "@/modules/tasks/actions";
import {
  backfillStatusChangedAt,
  backfillTaskStatusEvents,
  createTask,
  listStatusEvents,
  recordTaskStatusChange,
  updateTask,
} from "@/modules/tasks/store";

function newProject() {
  return createProjectFromWizard({
    org_id: "org-1",
    name: "Status events project",
    creator: { id: "user-1", name: "Pat Manager" },
  }).project;
}

describe("task status events", () => {
  it("createTask emits null → initial status", () => {
    const project = newProject();
    const task = createTask({
      org_id: "org-1",
      project_id: project.id,
      title: "Mobilise",
      actor: { id: "user-1", name: "Pat Manager" },
    });
    const events = listStatusEvents(task.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      from_status: null,
      to_status: "todo",
      changed_by: "user-1",
      changed_by_name: "Pat Manager",
      task_id: task.id,
      project_id: project.id,
    });
  });

  it("updateTask records only real status transitions", () => {
    const project = newProject();
    const task = createTask({
      org_id: "org-1",
      project_id: project.id,
      title: "Pour",
    });
    expect(listStatusEvents(task.id)).toHaveLength(1);

    updateTask(task.id, { progress: 40 }, undefined, {
      actor: { id: "user-1", name: "Pat Manager" },
    });
    expect(listStatusEvents(task.id)).toHaveLength(1);

    updateTask(task.id, { status: "in_progress" }, undefined, {
      actor: { id: "user-1", name: "Pat Manager" },
    });
    const events = listStatusEvents(task.id);
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({
      from_status: "todo",
      to_status: "in_progress",
      changed_by: "user-1",
    });

    updateTask(task.id, { status: "in_progress" });
    expect(listStatusEvents(task.id)).toHaveLength(2);
  });

  it("updateTaskAction status change creates an event with actor", async () => {
    const project = newProject();
    const task = createTask({
      org_id: "org-1",
      project_id: project.id,
      title: "Board move",
    });
    const beforeCount = listStatusEvents(task.id).length;

    const res = await updateTaskAction({
      taskId: task.id,
      version: task.version,
      status: "done",
      progress: 100,
    });
    expect(res.ok).toBe(true);
    const events = listStatusEvents(task.id);
    expect(events.length).toBe(beforeCount + 1);
    expect(events.at(-1)).toMatchObject({
      from_status: "todo",
      to_status: "done",
      changed_by: "user-1",
      changed_by_name: "Pat Manager",
    });
  });

  it("recordTaskStatusChange is a no-op when from === to", () => {
    const project = newProject();
    const task = createTask({
      org_id: "org-1",
      project_id: project.id,
      title: "Same",
    });
    const n = listStatusEvents(task.id).length;
    expect(
      recordTaskStatusChange({
        task,
        from_status: "todo",
        to_status: "todo",
        actor: { id: "u", name: "U" },
      })
    ).toBeNull();
    expect(listStatusEvents(task.id)).toHaveLength(n);
  });

  it("backfillStatusChangedAt prefers actual_finish when done", () => {
    expect(
      backfillStatusChangedAt({
        status: "done",
        actual_finish: "2026-01-15",
        updated_at: "2026-02-01T00:00:00.000Z",
      })
    ).toBe("2026-01-15T12:00:00.000Z");
    expect(
      backfillStatusChangedAt({
        status: "todo",
        actual_finish: null,
        updated_at: "2026-02-01T00:00:00.000Z",
      })
    ).toBe("2026-02-01T00:00:00.000Z");
  });

  it("backfill is idempotent after seed flag", () => {
    backfillTaskStatusEvents({ force: true });
    expect(backfillTaskStatusEvents().inserted).toBe(0);
  });
});
