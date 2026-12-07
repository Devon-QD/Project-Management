import { beforeEach, describe, expect, it, vi } from "vitest";

const session = {
  sub: "user-1",
  email: "pm@example.com",
  full_name: "Pat Manager",
  org_id: "org-1",
  role_name: "Project Manager",
  status: "active",
};

const { audit, events, denied, deniedKeys } = vi.hoisted(() => ({
  audit: [] as Record<string, unknown>[],
  events: [] as Record<string, unknown>[],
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
  emitEvent: async (row: Record<string, unknown>) => {
    events.push(row);
  },
}));
vi.mock("@/modules/notifications/engine", () => ({
  notifyTaskUpdated: async () => {},
}));
vi.mock("@/modules/mentions/service", () => ({
  processMentions: async () => [],
}));

import { createProjectFromWizard } from "@/modules/projects/store";
import { createBaseline } from "@/modules/schedule/baselines";
import {
  changeTaskDatesAction,
  clearOverdueFlagAction,
  createTaskAction,
  markOverdueAction,
  setTaskDependenciesAction,
  shiftSuccessorsAction,
  syncProjectTasksAction,
  updateTaskAction,
} from "@/modules/tasks/actions";
import { mergeTaskBuckets, taskBucket, taskBucketHashes } from "@/modules/tasks/task-sync";
import { createTask, getTask, listDateChanges, listTasks, updateTask } from "@/modules/tasks/store";

function form(fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

function newProject() {
  return createProjectFromWizard({
    org_id: "org-1",
    name: "Blank test project",
    creator: { id: "user-1", name: "Pat Manager" },
  }).project;
}

describe("createTaskAction", () => {
  beforeEach(() => {
    audit.length = 0;
    events.length = 0;
    denied.value = false;
  });

  it("adds a task and a subtask to a blank project", async () => {
    const project = newProject();
    const parent = await createTaskAction(
      form({ project_id: project.id, title: "Site setup", priority: "high" })
    );
    expect(parent.ok).toBe(true);
    if (!parent.ok) return;

    const child = await createTaskAction(
      form({
        project_id: project.id,
        title: "Install hoarding",
        parent_id: parent.task.id,
        start_date: "2026-12-01",
        end_date: "2026-12-05",
      })
    );
    expect(child.ok).toBe(true);
    if (!child.ok) return;
    expect(parent.task.wbs_code).toBe("1");
    expect(child.task).toMatchObject({
      parent_id: parent.task.id,
      wbs_code: "1.1",
      start_date: "2026-12-01",
      end_date: "2026-12-05",
      status: "todo",
      progress: 0,
    });
    expect(listTasks(project.id)).toHaveLength(2);
    expect(events.map((e) => e.event_key)).toEqual([
      "task.created",
      "task.created",
    ]);
    expect(
      audit.every((a) => a.action === "create" && a.entity_type === "task")
    ).toBe(true);
  });

  it("rejects a parent from another project", async () => {
    const a = newProject();
    const b = newProject();
    const res = await createTaskAction(form({ project_id: a.id, title: "A1" }));
    if (!res.ok) throw new Error("setup failed");
    const bad = await createTaskAction(
      form({ project_id: b.id, title: "B1", parent_id: res.task.id })
    );
    expect(bad).toEqual({
      ok: false,
      error: "Parent task must belong to this project.",
    });
    expect(listTasks(b.id)).toHaveLength(0);
  });

  it("rejects a missing title and unknown project", async () => {
    const project = newProject();
    expect(
      (await createTaskAction(form({ project_id: project.id, title: "" }))).ok
    ).toBe(false);
    const unknown = await createTaskAction(
      form({ project_id: "00000000-0000-4000-8000-00000000ffff", title: "X" })
    );
    expect(unknown).toEqual({ ok: false, error: "Project not found." });
  });

  it("requires tasks.create", async () => {
    denied.value = true;
    const project = newProject();
    await expect(
      createTaskAction(form({ project_id: project.id, title: "Nope" }))
    ).rejects.toThrow("tasks.create");
  });
});

describe("updateTaskAction progress", () => {
  beforeEach(() => {
    audit.length = 0;
    events.length = 0;
    denied.value = false;
  });

  async function seedTask() {
    const project = newProject();
    const res = await createTaskAction(
      form({ project_id: project.id, title: "T" })
    );
    if (!res.ok) throw new Error("setup failed");
    audit.length = 0;
    events.length = 0;
    return res.task;
  }

  it.each([150, -5, 12.5])("rejects progress %s", async (progress) => {
    const task = await seedTask();
    const res = await updateTaskAction({
      taskId: task.id,
      version: task.version,
      progress,
    });
    expect(res.ok).toBe(false);
    expect(task.progress).toBe(0);
    expect(task.version).toBe(1);
  });

  it("saves a valid change", async () => {
    const task = await seedTask();
    const res = await updateTaskAction({
      taskId: task.id,
      version: 1,
      progress: 60,
    });
    expect(res.ok && res.task.progress).toBe(60);
    expect(task.version).toBe(2);
    expect(audit[0]?.changed_fields).toEqual(["progress"]);
  });

  it("skips a no-op save without bumping version or auditing", async () => {
    const task = await seedTask();
    const res = await updateTaskAction({
      taskId: task.id,
      version: 1,
      progress: 0,
    });
    expect(res).toMatchObject({ ok: true, unchanged: true });
    expect(task.version).toBe(1);
    expect(audit).toHaveLength(0);
    expect(events).toHaveLength(0);
  });
});

describe("changeTaskDatesAction", () => {
  beforeEach(() => {
    audit.length = 0;
    events.length = 0;
    denied.value = false;
  });

  it("sets baseline on create and keeps it when dates move", async () => {
    const project = newProject();
    const res = await createTaskAction(
      form({
        project_id: project.id,
        title: "Pour slab",
        start_date: "2026-12-01",
        end_date: "2026-12-05",
      })
    );
    if (!res.ok) throw new Error("setup failed");
    expect(res.task).toMatchObject({
      baseline_start: "2026-12-01",
      baseline_due: "2026-12-05",
    });

    // A reason is asked for once the plan has a baseline (1.33).
    createBaseline(project.id, "Contract programme", listTasks(project.id));
    const originalVersion = res.task.version;
    const noReason = await changeTaskDatesAction({
      taskId: res.task.id,
      version: originalVersion,
      start_date: "2026-12-03",
      end_date: "2026-12-09",
    });
    expect(noReason).toMatchObject({ ok: false, error: "reason_required" });

    const moved = await changeTaskDatesAction({
      taskId: res.task.id,
      version: originalVersion,
      start_date: "2026-12-03",
      end_date: "2026-12-09",
      reason: "Concrete supplier delay",
      source: "table",
    });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.task).toMatchObject({
      start_date: "2026-12-03",
      end_date: "2026-12-09",
      baseline_start: "2026-12-01",
      baseline_due: "2026-12-05",
    });
    const stale = await changeTaskDatesAction({
      taskId: res.task.id,
      version: originalVersion,
      start_date: "2026-12-10",
      end_date: "2026-12-20",
      reason: "Other session",
      source: "gantt",
    });
    expect(stale).toMatchObject({ ok: false, error: "conflict" });
    expect(getTask(res.task.id)?.start_date).toBe("2026-12-03");
    expect(getTask(res.task.id)?.end_date).toBe("2026-12-09");
    const history = listDateChanges(res.task.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      old_due: "2026-12-05",
      new_due: "2026-12-09",
      reason: "Concrete supplier delay",
      source: "table",
      changed_by: "user-1",
    });
    const entry = audit.find((a) => a.action === "dates_changed");
    expect(entry?.changed_fields).toEqual(["start_date", "end_date"]);
    expect(events.map((e) => e.event_key)).toContain("task.dates_changed");
  });

  it("moves dates without a reason until the project has a baseline", async () => {
    const project = newProject();
    const res = await createTaskAction(
      form({ project_id: project.id, title: "Draft task", start_date: "2027-03-01", end_date: "2027-03-05" })
    );
    if (!res.ok) throw new Error("setup failed");
    const moved = await changeTaskDatesAction({
      taskId: res.task.id,
      version: res.task.version,
      start_date: "2027-03-08",
      end_date: "2027-03-12",
    });
    expect(moved.ok).toBe(true);
    expect(listDateChanges(res.task.id)[0]).toMatchObject({
      new_start: "2027-03-08",
      reason: "Changed before the first baseline",
    });
  });

  it("sets baseline from first-set dates without asking for a reason", async () => {
    const project = newProject();
    const t = createTask({ org_id: "org-1", project_id: project.id, title: "Undated" });
    updateTask(t.id, {
      start_date: null,
      end_date: null,
      baseline_start: null,
      baseline_due: null,
    });
    const res = await changeTaskDatesAction({
      taskId: t.id,
      version: t.version,
      start_date: "2027-01-04",
      end_date: "2027-01-08",
    });
    expect(res.ok && res.task.baseline_due).toBe("2027-01-08");
  });

  it("refuses locked tasks, bad ranges and missing permission", async () => {
    const project = newProject();
    const t = createTask({ org_id: "org-1", project_id: project.id, title: "Time bar" });
    updateTask(t.id, { date_locked: true });
    const locked = await changeTaskDatesAction({
      taskId: t.id,
      version: t.version,
      start_date: "2027-01-01",
      end_date: "2027-01-02",
      reason: "x",
    });
    expect(locked).toMatchObject({ ok: false, error: "date_locked" });

    const t2 = createTask({ org_id: "org-1", project_id: project.id, title: "Range" });
    const bad = await changeTaskDatesAction({
      taskId: t2.id,
      version: t2.version,
      start_date: "2027-01-05",
      end_date: "2027-01-01",
      reason: "x",
    });
    expect(bad.ok).toBe(false);

    denied.value = true;
    await expect(
      changeTaskDatesAction({
        taskId: t2.id,
        version: t2.version,
        start_date: "2027-01-01",
        end_date: "2027-01-02",
        reason: "x",
      })
    ).rejects.toThrow("tasks.edit");
  });
});

describe("dependencies, override and overdue flag", () => {
  beforeEach(() => {
    audit.length = 0;
    events.length = 0;
    denied.value = false;
    deniedKeys.clear();
  });

  function chain() {
    const project = newProject();
    const mk = (title: string, start: string, end: string) =>
      createTask({
        org_id: "org-1",
        project_id: project.id,
        title,
        start_date: start,
        end_date: end,
      });
    return {
      project,
      a: mk("Excavate", "2026-12-01", "2026-12-05"),
      b: mk("Footings", "2026-12-06", "2026-12-08"),
      c: mk("Walls", "2026-12-09", "2026-12-12"),
    };
  }

  it("saves typed links, refuses loops and cross-project links", async () => {
    const { a, b, c } = chain();
    const ab = await setTaskDependenciesAction({
      taskId: b.id,
      version: b.version,
      dependencies: [{ depends_on_task_id: a.id, type: "SS", lag_days: 2 }],
    });
    expect(ab.ok).toBe(true);
    if (!ab.ok) return;
    expect(ab.task.dependencies).toEqual([
      expect.objectContaining({ depends_on_task_id: a.id, type: "SS", lag_days: 2 }),
    ]);
    expect(audit.some((r) => r.action === "dependencies_changed")).toBe(true);

    await setTaskDependenciesAction({
      taskId: c.id,
      version: c.version,
      dependencies: [{ depends_on_task_id: b.id, type: "FS", lag_days: 0 }],
    });
    const fresh = getTask(a.id)!;
    const loop = await setTaskDependenciesAction({
      taskId: a.id,
      version: fresh.version,
      dependencies: [{ depends_on_task_id: c.id, type: "FS", lag_days: 0 }],
    });
    expect(loop).toMatchObject({ ok: false, error: "cycle" });

    const other = chain();
    const cross = await setTaskDependenciesAction({
      taskId: other.a.id,
      version: other.a.version,
      dependencies: [{ depends_on_task_id: a.id, type: "FS", lag_days: 0 }],
    });
    expect(cross.ok).toBe(false);
  });

  it("holds In progress until predecessors finish; PM override needs tasks.manage and is audited", async () => {
    const { a, b } = chain();
    const linked = await setTaskDependenciesAction({
      taskId: b.id,
      version: b.version,
      dependencies: [{ depends_on_task_id: a.id, type: "FS", lag_days: 0 }],
    });
    if (!linked.ok) throw new Error("setup failed");

    const held = await updateTaskAction({
      taskId: b.id,
      version: linked.task.version,
      status: "in_progress",
    });
    expect(held).toMatchObject({ ok: false, error: "waiting" });
    if (held.ok) return;
    expect(held.message).toContain("Waiting on: Excavate");

    deniedKeys.add("tasks.manage");
    const denied = await updateTaskAction({
      taskId: b.id,
      version: linked.task.version,
      status: "in_progress",
      override_reason: "Crew available early",
    });
    expect(denied).toMatchObject({ ok: false, error: "override_denied" });

    deniedKeys.clear();
    const forced = await updateTaskAction({
      taskId: b.id,
      version: linked.task.version,
      status: "in_progress",
      override_reason: "Crew available early",
    });
    expect(forced.ok).toBe(true);
    expect(audit.find((r) => r.action === "dependency_override")).toMatchObject({
      entity_id: b.id,
    });
  });

  it("offers and applies successor shifts with the reason in date history", async () => {
    const { a, b, c } = chain();
    const lb = await setTaskDependenciesAction({
      taskId: b.id,
      version: b.version,
      dependencies: [{ depends_on_task_id: a.id, type: "FS", lag_days: 0 }],
    });
    const lc = await setTaskDependenciesAction({
      taskId: c.id,
      version: c.version,
      dependencies: [{ depends_on_task_id: b.id, type: "FS", lag_days: 0 }],
    });
    if (!lb.ok || !lc.ok) throw new Error("setup failed");
    updateTask(c.id, { date_locked: true });

    const slip = await changeTaskDatesAction({
      taskId: a.id,
      version: a.version,
      start_date: "2026-12-01",
      end_date: "2026-12-09",
      reason: "Rock found",
    });
    expect(slip.ok).toBe(true);
    if (!slip.ok) return;
    expect(slip.successorShifts.map((s) => [s.title, s.to.start, s.locked])).toEqual([
      ["Footings", "2026-12-10", false],
      ["Walls", "2026-12-13", true],
    ]);

    const shifted = await shiftSuccessorsAction({ taskId: a.id, reason: "Rock found" });
    expect(shifted).toMatchObject({ ok: true });
    if (!shifted.ok) return;
    expect(shifted.moved.map((t) => t.title)).toEqual(["Footings"]);
    expect(shifted.skipped).toHaveLength(1);
    expect(getTask(c.id)!.start_date).toBe("2026-12-09");
    const hist = listDateChanges(b.id)[0]!;
    expect(hist).toMatchObject({ source: "dependency", new_start: "2026-12-10" });
    expect(hist.reason).toContain("Rock found");
  });

  it("marks overdue with a reason and clears on date change or manually", async () => {
    const { a } = chain();
    const flagged = await markOverdueAction({ taskId: a.id, version: a.version, reason: "No mobilisation" });
    expect(flagged.ok).toBe(true);
    if (!flagged.ok) return;
    expect(flagged.task.overdue_flag_reason).toBe("No mobilisation");
    expect(audit.some((r) => r.action === "overdue_flagged")).toBe(true);

    const cleared = await clearOverdueFlagAction({ taskId: a.id, version: flagged.task.version });
    expect(cleared.ok && cleared.task.overdue_flag_reason).toBeFalsy();

    const again = await markOverdueAction({
      taskId: a.id,
      version: getTask(a.id)!.version,
      reason: "Still idle",
    });
    if (!again.ok) throw new Error("flag failed");
    const moved = await changeTaskDatesAction({
      taskId: a.id,
      version: again.task.version,
      start_date: "2026-12-02",
      end_date: "2026-12-06",
      reason: "Re-planned",
    });
    expect(moved.ok && moved.task.overdue_flag_reason).toBeFalsy();

    const blank = await markOverdueAction({ taskId: a.id, version: getTask(a.id)!.version, reason: " " });
    expect(blank.ok).toBe(false);
  });
});

describe("syncProjectTasksAction (1.47.0)", () => {
  beforeEach(() => {
    denied.value = false;
    deniedKeys.clear();
  });

  it("sends only the tasks of the buckets that changed", async () => {
    const project = newProject();
    const made: string[] = [];
    for (let i = 0; i < 40; i++) {
      const res = await createTaskAction(form({ project_id: project.id, title: `Sync ${i}` }));
      if (!res.ok) throw new Error("setup failed");
      made.push(res.task.id);
    }
    // The browser's copy, as it arrived (store rows change in place).
    const client = structuredClone(listTasks(project.id));
    expect(await syncProjectTasksAction(project.id, taskBucketHashes(client))).toEqual({
      buckets: [],
      rows: [],
    });

    const id = made[3]!;
    const saved = await updateTaskAction({ taskId: id, version: getTask(id)!.version, progress: 40 });
    expect(saved.ok).toBe(true);
    const res = await syncProjectTasksAction(project.id, taskBucketHashes(client));
    expect(res.buckets).toEqual([taskBucket(id)]);
    expect(res.rows.length).toBeLessThan(5);
    expect(res.rows.find((t) => t.id === id)?.progress).toBe(40);
    const merged = mergeTaskBuckets(client, res.buckets, res.rows);
    expect(taskBucketHashes(merged)).toEqual(taskBucketHashes(listTasks(project.id)));

    // Nothing usable from the browser: the whole list.
    const all = await syncProjectTasksAction(project.id, "nope");
    expect(all.rows).toHaveLength(listTasks(project.id).length);
  });

  it("requires tasks.view", async () => {
    const project = newProject();
    deniedKeys.add("tasks.view");
    await expect(syncProjectTasksAction(project.id, [])).rejects.toThrow(/tasks.view/);
  });
});
