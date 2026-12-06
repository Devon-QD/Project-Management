import { beforeEach, describe, expect, it, vi } from "vitest";

const { audits, required } = vi.hoisted(() => ({
  audits: [] as { action: string; entity_id?: string; after_data?: unknown }[],
  required: [] as string[],
}));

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
  requirePermission: async (_s: unknown, key: string) => {
    required.push(key);
  },
}));
vi.mock("@/lib/audit/log", () => ({
  logAudit: async (row: { action: string; entity_id?: string; after_data?: unknown }) => {
    audits.push(row);
  },
}));
vi.mock("@/lib/events/emit", () => ({ emitEvent: async () => undefined }));
vi.mock("@/modules/notifications/engine", () => ({ notifyTaskUpdated: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/persistence/sync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/persistence/sync")>();
  return { ...actual, flushPersistence: async () => undefined, reloadSqlCollections: async () => undefined };
});

import { countWorkingDays } from "@/lib/working-days";
import { createProjectFromWizard, setDefaultScheduleMode } from "@/modules/projects/store";
import { createBaseline } from "@/modules/schedule/baselines";
import { applyGridEditsAction, type GridOp } from "@/modules/schedule/grid-actions";
import { taskWorkCalendar } from "@/modules/schedule/import/store";
import { getTask, getTaskIncludingDeleted, listDateChanges, listTasks } from "@/modules/tasks/store";

function project(name = "Grid entry") {
  return createProjectFromWizard({
    org_id: "org-1",
    name,
    creator: { id: "user-1", name: "Pat Manager" },
  }).project;
}

function byTitle(projectId: string, title: string) {
  const t = listTasks(projectId).find((x) => x.title === title);
  if (!t) throw new Error(`no task ${title}`);
  return t;
}

function workDays(projectId: string, title: string) {
  const t = byTitle(projectId, title);
  return countWorkingDays(t.start_date!.slice(0, 10), t.end_date!.slice(0, 10), taskWorkCalendar(projectId, null));
}

/** Excavate 3d from Mon 1 Mar 2027, Footings 2d after it, Slab 1w after Footings + 1d. */
async function programme(projectId: string) {
  const ops: GridOp[] = [
    { op: "create", key: "k1", title: "Excavate", parentId: null, beforeId: null, duration: "3", start: "2027-03-01" },
    { op: "create", key: "k2", title: "Footings", parentId: null, beforeId: null, duration: "2d", predecessors: "1" },
    { op: "create", key: "k3", title: "Slab", parentId: null, beforeId: null, duration: "1w", predecessors: "2FS+1d" },
  ];
  const res = await applyGridEditsAction({ projectId, ops });
  if (!res.ok) throw new Error(res.message);
  return res;
}

beforeEach(() => {
  audits.length = 0;
  required.length = 0;
});

describe("applyGridEditsAction: typing a programme", () => {
  it("creates rows with durations, outline numbers and links in one save", async () => {
    const p = project();
    const res = await programme(p.id);
    expect(res.applied).toBe(3);
    expect(Object.keys(res.created)).toEqual(["k1", "k2", "k3"]);
    expect(required).toEqual(expect.arrayContaining(["tasks.edit", "tasks.create"]));

    const ex = byTitle(p.id, "Excavate");
    expect(ex).toMatchObject({ start_date: "2027-03-01", end_date: "2027-03-03", wbs_code: "1" });
    expect(byTitle(p.id, "Footings").wbs_code).toBe("2");
    expect(byTitle(p.id, "Slab").wbs_code).toBe("3");
    expect(workDays(p.id, "Footings")).toBe(2);
    expect(workDays(p.id, "Slab")).toBe(5);
    expect(byTitle(p.id, "Footings").dependencies).toEqual([
      expect.objectContaining({ depends_on_task_id: ex.id, type: "FS", lag_days: 0 }),
    ]);
    expect(byTitle(p.id, "Slab").dependencies).toEqual([
      expect.objectContaining({ depends_on_task_id: byTitle(p.id, "Footings").id, type: "FS", lag_days: 1 }),
    ]);
    expect(audits.filter((a) => a.action === "create")).toHaveLength(3);
  });

  it("schedules new rows after their predecessors when new tasks are automatic", async () => {
    const p = project("Automatic grid");
    setDefaultScheduleMode(p.id, "auto");
    await programme(p.id);
    expect(byTitle(p.id, "Footings").schedule_mode).toBe("auto");
    // Excavate Mon 1 – Wed 3 Mar; Footings Thu 4 – Fri 5; Slab one day later, Tue 9 – Mon 15.
    expect(byTitle(p.id, "Footings")).toMatchObject({ start_date: "2027-03-04", end_date: "2027-03-05" });
    expect(byTitle(p.id, "Slab").start_date).toBe("2027-03-09");
  });

  it("undoes a save exactly and redoes it", async () => {
    const p = project();
    const res = await programme(p.id);
    const undo = await applyGridEditsAction({ projectId: p.id, ops: res.undo, reason: "Undo" });
    expect(undo.ok).toBe(true);
    expect(listTasks(p.id)).toHaveLength(0);
    if (!undo.ok) return;
    const redo = await applyGridEditsAction({ projectId: p.id, ops: undo.undo, reason: "Redo" });
    expect(redo.ok).toBe(true);
    expect(listTasks(p.id).map((t) => [t.title, t.wbs_code]).sort()).toEqual([
      ["Excavate", "1"],
      ["Footings", "2"],
      ["Slab", "3"],
    ]);
  });

  it("edits durations, dates, names and predecessors cell by cell", async () => {
    const p = project();
    await programme(p.id);
    const ex = byTitle(p.id, "Excavate");
    const slab = byTitle(p.id, "Slab");
    const res = await applyGridEditsAction({
      projectId: p.id,
      ops: [
        { op: "duration", taskId: ex.id, text: "5d" },
        { op: "start", taskId: slab.id, text: "Mon 15 Mar 2027" },
        { op: "title", taskId: slab.id, title: "Ground slab" },
        { op: "predecessors", taskId: slab.id, text: "1SS+2d" },
      ],
    });
    expect(res).toMatchObject({ ok: true, applied: 4 });
    expect(getTask(ex.id)).toMatchObject({ start_date: "2027-03-01", end_date: "2027-03-05" });
    // The duration stays when the start moves: 5 working days from Mon 15 Mar.
    expect(getTask(slab.id)).toMatchObject({ title: "Ground slab", start_date: "2027-03-15", end_date: "2027-03-19" });
    expect(getTask(slab.id)!.dependencies).toEqual([
      expect.objectContaining({ depends_on_task_id: ex.id, type: "SS", lag_days: 2 }),
    ]);
    // No baseline yet: moves are logged as draft changes, no reason asked.
    expect(listDateChanges(ex.id)[0]).toMatchObject({ reason: "Changed before the first baseline", source: "gantt" });
  });

  it("makes a milestone of a zero duration", async () => {
    const p = project();
    await programme(p.id);
    const slab = byTitle(p.id, "Slab");
    const res = await applyGridEditsAction({ projectId: p.id, ops: [{ op: "duration", taskId: slab.id, text: "0" }] });
    expect(res.ok).toBe(true);
    const t = getTask(slab.id)!;
    expect(t.milestone).toBe(true);
    expect(t.start_date).toBe(t.end_date);
  });

  it("asks once for a reason after the first baseline", async () => {
    const p = project();
    await programme(p.id);
    createBaseline(p.id, "Tender", listTasks(p.id));
    const ex = byTitle(p.id, "Excavate");
    const foot = byTitle(p.id, "Footings");
    const ops: GridOp[] = [
      { op: "duration", taskId: ex.id, text: "4" },
      { op: "duration", taskId: foot.id, text: "3" },
      // A brand-new row in the same batch needs no reason.
      { op: "create", key: "n", title: "Backfill", parentId: null, beforeId: null, duration: "1" },
    ];
    const asked = await applyGridEditsAction({ projectId: p.id, ops });
    expect(asked).toMatchObject({ ok: false, error: "reason_required" });
    expect(getTask(ex.id)!.end_date).toBe("2027-03-03");
    expect(listTasks(p.id).some((t) => t.title === "Backfill")).toBe(false);

    const saved = await applyGridEditsAction({ projectId: p.id, ops, reason: "Rock at 1.2 m" });
    expect(saved).toMatchObject({ ok: true, applied: 3 });
    expect(getTask(ex.id)!.end_date).toBe("2027-03-04");
    expect(listDateChanges(foot.id)[0]!.reason).toBe("Rock at 1.2 m");

    // Renaming needs no reason, baseline or not.
    const renamed = await applyGridEditsAction({ projectId: p.id, ops: [{ op: "title", taskId: ex.id, title: "Bulk dig" }] });
    expect(renamed.ok).toBe(true);
  });

  it("indents and outdents as Project does, renumbering the outline", async () => {
    const p = project();
    await programme(p.id);
    const foot = byTitle(p.id, "Footings");
    const slab = byTitle(p.id, "Slab");
    const ex = byTitle(p.id, "Excavate");
    const ind = await applyGridEditsAction({
      projectId: p.id,
      ops: [
        { op: "indent", taskId: foot.id },
        { op: "indent", taskId: slab.id },
      ],
    });
    expect(ind.ok).toBe(true);
    expect(getTask(foot.id)).toMatchObject({ parent_id: ex.id, wbs_code: "1.1" });
    expect(getTask(slab.id)).toMatchObject({ parent_id: ex.id, wbs_code: "1.2" });

    // Outdenting Footings takes Slab (below it in the group) as its subtask.
    const out = await applyGridEditsAction({ projectId: p.id, ops: [{ op: "outdent", taskId: foot.id }] });
    expect(out.ok).toBe(true);
    expect(getTask(foot.id)).toMatchObject({ parent_id: null, wbs_code: "2" });
    expect(getTask(slab.id)).toMatchObject({ parent_id: foot.id, wbs_code: "2.1" });

    // The first task can't go under anything.
    const none = await applyGridEditsAction({ projectId: p.id, ops: [{ op: "indent", taskId: ex.id }] });
    expect(none).toMatchObject({ ok: false, error: "invalid" });

    // Undo the outdent: back under Excavate, numbers as they were.
    if (!out.ok) return;
    const back = await applyGridEditsAction({ projectId: p.id, ops: out.undo, reason: "Undo" });
    expect(back.ok).toBe(true);
    expect(getTask(foot.id)).toMatchObject({ parent_id: ex.id, wbs_code: "1.1" });
    expect(getTask(slab.id)).toMatchObject({ parent_id: ex.id, wbs_code: "1.2" });
  });

  it("inserts a row above another and renumbers the rows below", async () => {
    const p = project();
    await programme(p.id);
    const foot = byTitle(p.id, "Footings");
    const res = await applyGridEditsAction({
      projectId: p.id,
      ops: [{ op: "create", key: "i", title: "Blinding", parentId: null, beforeId: foot.id }],
    });
    expect(res.ok).toBe(true);
    expect(byTitle(p.id, "Blinding").wbs_code).toBe("2");
    expect(byTitle(p.id, "Footings").wbs_code).toBe("3");
    expect(byTitle(p.id, "Slab").wbs_code).toBe("4");
    // Without a start, the new row starts with the row above it.
    expect(byTitle(p.id, "Blinding").start_date).toBe(byTitle(p.id, "Excavate").start_date);
  });

  it("deletes a row and undo brings it back", async () => {
    const p = project();
    await programme(p.id);
    const foot = byTitle(p.id, "Footings");
    const del = await applyGridEditsAction({ projectId: p.id, ops: [{ op: "delete", taskId: foot.id }] });
    expect(del.ok).toBe(true);
    expect(required).toContain("tasks.delete");
    expect(getTask(foot.id) ?? null).toBeNull();
    expect(byTitle(p.id, "Slab").wbs_code).toBe("2");
    if (!del.ok) return;
    const back = await applyGridEditsAction({ projectId: p.id, ops: del.undo, reason: "Undo" });
    expect(back.ok).toBe(true);
    expect(getTaskIncludingDeleted(foot.id)?.deleted_at ?? null).toBeNull();
    expect(byTitle(p.id, "Slab").wbs_code).toBe("3");
  });

  it("links bars dragged together, once", async () => {
    const p = project();
    await programme(p.id);
    const ex = byTitle(p.id, "Excavate");
    const slab = byTitle(p.id, "Slab");
    const res = await applyGridEditsAction({ projectId: p.id, ops: [{ op: "add-link", taskId: slab.id, predId: ex.id }] });
    expect(res.ok).toBe(true);
    expect(getTask(slab.id)!.dependencies!.map((d) => d.depends_on_task_id)).toContain(ex.id);
    expect(getTask(slab.id)!.dependencies).toHaveLength(2);
    const again = await applyGridEditsAction({ projectId: p.id, ops: [{ op: "add-link", taskId: slab.id, predId: ex.id }] });
    expect(again).toMatchObject({ ok: false, message: expect.stringContaining("already comes after") });
  });

  it("refuses loops, unknown WBS numbers and unreadable durations, keeping what saved before", async () => {
    const p = project();
    await programme(p.id);
    const ex = byTitle(p.id, "Excavate");
    const loop = await applyGridEditsAction({ projectId: p.id, ops: [{ op: "predecessors", taskId: ex.id, text: "3" }] });
    expect(loop).toMatchObject({ ok: false, error: "invalid", message: expect.stringContaining("loop") });
    const unknown = await applyGridEditsAction({ projectId: p.id, ops: [{ op: "predecessors", taskId: ex.id, text: "9" }] });
    expect(unknown).toMatchObject({ ok: false, message: expect.stringContaining("WBS 9") });

    const partial = await applyGridEditsAction({
      projectId: p.id,
      ops: [
        { op: "title", taskId: ex.id, title: "Dig" },
        { op: "duration", taskId: ex.id, text: "3 days please" },
      ],
    });
    expect(partial).toMatchObject({ ok: false, error: "partial", applied: 1, at: 1 });
    expect(getTask(ex.id)!.title).toBe("Dig");
    if (partial.ok) return;
    expect(partial.undo).toEqual([{ op: "set-title", taskId: ex.id, title: "Excavate" }]);
  });

  it("refuses summaries' dates and tasks of other projects", async () => {
    const p = project();
    await programme(p.id);
    const ex = byTitle(p.id, "Excavate");
    const foot = byTitle(p.id, "Footings");
    await applyGridEditsAction({ projectId: p.id, ops: [{ op: "indent", taskId: foot.id }] });
    const sum = await applyGridEditsAction({ projectId: p.id, ops: [{ op: "duration", taskId: ex.id, text: "9" }] });
    expect(sum).toMatchObject({ ok: false, message: expect.stringContaining("summary") });

    const other = project("Other");
    const cross = await applyGridEditsAction({ projectId: other.id, ops: [{ op: "title", taskId: ex.id, title: "x" }] });
    expect(cross).toMatchObject({ ok: false, error: "not_found" });
  });
});
