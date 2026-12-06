import { beforeEach, describe, expect, it, vi } from "vitest";

const { audits, required } = vi.hoisted(() => ({
  audits: [] as { action: string; entity_id?: string; changed_fields?: string[] }[],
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
  logAudit: async (row: { action: string; entity_id?: string; changed_fields?: string[] }) => {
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

import { createProjectFromWizard, getProject } from "@/modules/projects/store";
import { applyGridEditsAction, type GridOp } from "@/modules/schedule/grid-actions";
import { projectStatusDate } from "@/modules/schedule/part-day-server";
import { listTaskSegments } from "@/modules/schedule/segments-store";
import { setStatusDateAction, updateProjectAction } from "@/modules/schedule/update-project-actions";
import { listTasks, updateTask } from "@/modules/tasks/store";

function project(name: string) {
  return createProjectFromWizard({ org_id: "org-1", name, creator: { id: "user-1", name: "Pat Manager" } }).project;
}

const byTitle = (projectId: string, title: string) => {
  const t = listTasks(projectId).find((x) => x.title === title);
  if (!t) throw new Error(`no task ${title}`);
  return t;
};

/** Excavate Mon 1 – Wed 3 Mar 2027; Footings Thu 4 – Fri 5; Slab Tue 9 – Mon 15. */
async function programme(projectId: string) {
  const ops: GridOp[] = [
    { op: "create", key: "k1", title: "Excavate", parentId: null, beforeId: null, duration: "3", start: "2027-03-01" },
    { op: "create", key: "k2", title: "Footings", parentId: null, beforeId: null, duration: "2d", start: "2027-03-04", predecessors: "1" },
    { op: "create", key: "k3", title: "Slab", parentId: null, beforeId: null, duration: "1w", start: "2027-03-09", predecessors: "2FS+1d" },
  ];
  const res = await applyGridEditsAction({ projectId, ops });
  if (!res.ok) throw new Error(res.message);
}

beforeEach(() => {
  audits.length = 0;
  required.length = 0;
});

describe("status date", () => {
  it("is set, used as the project's status date, and cleared", async () => {
    const p = project("Status date");
    const set = await setStatusDateAction({ projectId: p.id, date: "2027-03-05" });
    expect(set).toMatchObject({ ok: true, statusDate: "2027-03-05" });
    expect(required).toContain("schedule.manage");
    expect(getProject(p.id)?.status_date).toBe("2027-03-05");
    expect(projectStatusDate(p.id)).toBe("2027-03-05");
    expect(audits.at(-1)?.changed_fields).toEqual(["status_date"]);
    await setStatusDateAction({ projectId: p.id, date: null });
    expect(getProject(p.id)?.status_date).toBeNull();
    expect(await setStatusDateAction({ projectId: p.id, date: "5 March" })).toMatchObject({ ok: false });
  });
});

describe("Update Project", () => {
  it("previews, then completes work through the status date in one undoable save", async () => {
    const p = project("Update complete");
    await programme(p.id);
    const preview = await updateProjectAction({ projectId: p.id, statusDate: "2027-03-04", mode: "complete" });
    expect(preview.ok && "changes" in preview ? preview.changes.map((c) => [c.title, c.progress?.to]) : null).toEqual([
      ["Excavate", 100],
      ["Footings", 50],
    ]);
    // Nothing saved by a preview.
    expect(byTitle(p.id, "Excavate").progress ?? 0).toBe(0);
    expect(getProject(p.id)?.status_date ?? null).toBeNull();

    const res = await updateProjectAction({ projectId: p.id, statusDate: "2027-03-04", mode: "complete", apply: true });
    expect(res.ok && "applied" in res && res.result.ok).toBe(true);
    if (!res.ok || !("applied" in res) || !res.result.ok) return;
    expect(getProject(p.id)?.status_date).toBe("2027-03-04");
    expect(byTitle(p.id, "Excavate")).toMatchObject({
      progress: 100,
      status: "done",
      actual_start: "2027-03-01",
      actual_finish: "2027-03-03",
    });
    expect(byTitle(p.id, "Footings")).toMatchObject({ progress: 50, status: "in_progress", actual_start: "2027-03-04" });

    const undo = await applyGridEditsAction({ projectId: p.id, ops: res.result.undo, reason: "Undo" });
    expect(undo.ok).toBe(true);
    expect(byTitle(p.id, "Excavate")).toMatchObject({ progress: 0, status: "todo", actual_start: null, actual_finish: null });
    expect(byTitle(p.id, "Footings")).toMatchObject({ progress: 0, status: "todo", actual_start: null });
  });

  it("splits a task behind and moves one not started, and undo puts both back", async () => {
    const p = project("Update reschedule");
    await programme(p.id);
    const footings = byTitle(p.id, "Footings");
    // Half done (Thu 4 Mar), so by Mon 8 Mar one day is left: it resumes Tue 9.
    updateTask(footings.id, { progress: 50, status: "in_progress", actual_start: "2027-03-04" });
    const res = await updateProjectAction({ projectId: p.id, statusDate: "2027-03-08", mode: "reschedule", apply: true });
    expect(res.ok && "applied" in res && res.result.ok).toBe(true);
    if (!res.ok || !("applied" in res) || !res.result.ok) return;
    expect(byTitle(p.id, "Footings")).toMatchObject({ start_date: "2027-03-04", end_date: "2027-03-09" });
    expect(listTaskSegments(footings.id).map((s) => [s.start, s.finish])).toEqual([
      ["2027-03-04", "2027-03-04"],
      ["2027-03-09", "2027-03-09"],
    ]);
    // Slab should have started Tue 9 Mar: not due by Mon 8, so it stays.
    expect(byTitle(p.id, "Slab").start_date).toBe("2027-03-09");

    const undo = await applyGridEditsAction({ projectId: p.id, ops: res.result.undo, reason: "Undo" });
    expect(undo.ok).toBe(true);
    expect(byTitle(p.id, "Footings")).toMatchObject({ start_date: "2027-03-04", end_date: "2027-03-05" });
    expect(listTaskSegments(footings.id)).toEqual([]);
  });

  it("gives an automatic task that should have started a Start no earlier than", async () => {
    const p = project("Update automatic");
    await programme(p.id);
    const slab = byTitle(p.id, "Slab");
    updateTask(slab.id, { schedule_mode: "auto" });
    const res = await updateProjectAction({ projectId: p.id, statusDate: "2027-03-10", mode: "reschedule", apply: true });
    expect(res.ok && "applied" in res && res.result.ok).toBe(true);
    expect(byTitle(p.id, "Slab")).toMatchObject({ constraint_type: "SNET", constraint_date: "2027-03-11" });
    // Footings (manual, not started) is assumed to do its 2 days after the
    // status date, Thu 11 – Fri 12; with its 1-day lag Slab starts Tue 16.
    expect(byTitle(p.id, "Slab").start_date).toBe("2027-03-16");
  });
});
